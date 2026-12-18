from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace

from aiohttp import FormData, web
from aiohttp.test_utils import TestClient, TestServer

from backend.whitebox_api import WhiteboxApi
from backend.server import CanvasHost
from backend.whitebox_service import WhiteboxService
from backend.whitebox_store import WhiteboxStore


class DummyBrain:
    available = False

    def describe(self):
        return {"available": False, "model": "none"}


class DummyBlender:
    available = False


class DummyVideo:
    def health(self):
        return {"available": False, "version": ""}


class WhiteboxApiTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name) / "whitebox"
        self.store = WhiteboxStore(self.root)
        self.service = WhiteboxService(
            self.store, DummyBrain(), DummyBlender(), DummyVideo(), start_worker=False
        )
        self.api = WhiteboxApi(self.service, max_upload_bytes=1024)
        app = web.Application(client_max_size=2 * 1024 * 1024)
        app.router.add_route("*", "/prod/whitebox/{tail:.*}", self.api.handle)
        self.server = TestServer(app)
        self.client = TestClient(self.server)
        await self.client.start_server()
        self.origin = f"http://127.0.0.1:{self.client.port}"

    async def asyncTearDown(self) -> None:
        self.service.shutdown()
        await self.client.close()
        self.tmp.cleanup()

    async def upload(self, name: str, data: bytes, content_type: str = "image/png") -> dict:
        form = FormData()
        form.add_field("file", data, filename=name, content_type=content_type)
        response = await self.client.post("/prod/whitebox/assets", data=form)
        self.assertEqual(response.status, 200, await response.text())
        return await response.json()

    async def test_upload_create_get_list_and_public_artifacts(self) -> None:
        up = await self.upload("room.png", b"IMAGEDATA")
        self.assertEqual(up["asset"]["kind"], "image")
        created = await self.client.post(
            "/prod/whitebox/jobs",
            json={"description": "卧室，镜头推近", "refAssetIds": [up["asset"]["id"]]},
        )
        self.assertEqual(created.status, 200, await created.text())
        job = await created.json()
        job_id = job["id"]
        self.assertEqual(job["status"], "queued")
        self.assertEqual(job["source"]["refs"][0]["id"], up["asset"]["id"])
        self.assertEqual(job["artifacts"], {})
        listed = await (await self.client.get("/prod/whitebox/jobs?limit=10")).json()
        self.assertEqual([item["id"] for item in listed["jobs"]], [job_id])

        # Give the queued fake job completed artifacts by hand: the public API
        # should compute URLs and never expose absolute directories.
        stored = self.store.load(job_id)
        attempt = self.store.job_dir(job_id) / "attempt-01"
        (attempt / "renders").mkdir(parents=True)
        (attempt / "renders/first.png").write_bytes(b"PNG")
        (attempt / "scene.blend").write_bytes(b"BLEND")
        final = self.store.job_dir(job_id) / "final"
        final.mkdir()
        (final / "final.mp4").write_bytes(b"MP4")
        stored["status"] = "succeeded"
        stored["stage"] = "done"
        stored["currentAttempt"] = 1
        stored["attempts"] = [{
            "n": 1,
            "status": "kept",
            "script": "attempt-01/script.py",
            "render": {
                "blend": "scene.blend", "first": "renders/first.png", "last": "renders/first.png",
                "mid": "renders/first.png", "guide": "renders/first.png", "meta": "renders/render.json",
            },
        }]
        stored["video"] = {"status": "done", "file": "final/final.mp4"}
        self.store.save(stored)

        fetched = await (await self.client.get(f"/prod/whitebox/jobs/{job_id}")).json()
        self.assertEqual(fetched["status"], "succeeded")
        self.assertEqual(fetched["artifacts"]["first"], f"/prod/whitebox/file/{job_id}/attempt-01/renders/first.png")
        self.assertEqual(fetched["artifacts"]["blend"], f"/prod/whitebox/file/{job_id}/attempt-01/scene.blend")
        self.assertEqual(fetched["artifacts"]["final"], f"/prod/whitebox/file/{job_id}/final/final.mp4")
        self.assertNotIn(str(self.root), json.dumps(fetched, ensure_ascii=False))
        self.assertNotIn("llm_api_key", json.dumps(fetched))

        img = await self.client.get(fetched["artifacts"]["first"])
        self.assertEqual(img.status, 200)
        self.assertEqual(await img.read(), b"PNG")
        blend = await self.client.get(fetched["artifacts"]["blend"])
        self.assertEqual(blend.status, 200)
        self.assertIn("attachment", blend.headers.get("Content-Disposition", ""))

    async def test_validation_404_405_and_import(self) -> None:
        bad = await self.client.post("/prod/whitebox/jobs", json={"description": "   "})
        self.assertEqual(bad.status, 400)
        self.assertIn("描述", (await bad.json())["detail"])
        not_json = await self.client.post("/prod/whitebox/jobs", data=b"not json", headers={"Content-Type": "application/json"})
        self.assertEqual(not_json.status, 400)
        missing = await self.client.get("/prod/whitebox/jobs/wb_0000000000")
        self.assertEqual(missing.status, 404)
        method = await self.client.post("/prod/whitebox/health", json={})
        self.assertEqual(method.status, 405)
        unknown = await self.client.get("/prod/whitebox/nope")
        self.assertEqual(unknown.status, 404)

        blend = await self.upload("edited.blend", b"BLENDER", "application/octet-stream")
        created = await self.client.post(
            "/prod/whitebox/jobs/import", json={"blendAssetId": blend["asset"]["id"]}
        )
        self.assertEqual(created.status, 200, await created.text())
        job = await created.json()
        self.assertEqual(job["source"]["mode"], "import")
        self.assertEqual(job["source"]["blendAssetId"], blend["asset"]["id"])

    async def test_cancel_retry_delete_and_path_traversal(self) -> None:
        created = await self.client.post("/prod/whitebox/jobs", json={"description": "要做"})
        job = await created.json()
        cancel = await self.client.post(f"/prod/whitebox/jobs/{job['id']}/cancel", json={})
        self.assertEqual(cancel.status, 200)
        self.assertEqual((await cancel.json())["id"], job["id"])
        active_delete = await self.client.delete(f"/prod/whitebox/jobs/{job['id']}")
        self.assertEqual(active_delete.status, 400)
        retry = await self.client.post(f"/prod/whitebox/jobs/{job['id']}/retry", json={})
        self.assertEqual(retry.status, 200)
        new_job = await retry.json()
        self.assertNotEqual(new_job["id"], job["id"])
        self.assertEqual(self.store.load(job["id"])["id"], job["id"])

        stored = self.store.load(new_job["id"])
        stored["status"] = "cancelled"
        stored["stage"] = "cancelled"
        self.store.save(stored)
        deleted = await self.client.delete(f"/prod/whitebox/jobs/{new_job['id']}")
        self.assertEqual(deleted.status, 204)
        self.assertEqual((await self.client.get(f"/prod/whitebox/jobs/{new_job['id']}")).status, 404)
        traversal = await self.client.get(f"/prod/whitebox/file/{job['id']}/../job.json")
        self.assertIn(traversal.status, (400, 404))

    async def test_health_and_oversize_upload(self) -> None:
        health = await (await self.client.get("/prod/whitebox/health")).json()
        self.assertFalse(health["brain"]["available"])
        self.assertFalse(health["blender"])
        form = FormData()
        form.add_field("file", b"x" * 2000, filename="big.png", content_type="image/png")
        response = await self.client.post("/prod/whitebox/assets", data=form)
        self.assertEqual(response.status, 400)

    async def test_retry_video_route_reuses_kept_attempt(self) -> None:
        job = self.store.create_job({"mode": "generate", "description": "x"}, self.service._limits())
        attempt_dir = self.store.job_dir(job["id"]) / "attempt-01" / "renders"
        attempt_dir.mkdir(parents=True)
        for name in ("first.png", "last.png", "guide.mp4"):
            (attempt_dir / name).write_bytes(b"data")
        job["status"] = "failed"
        job["stage"] = "generate_video"
        job["currentAttempt"] = 1
        job["attempts"] = [{"n": 1, "status": "kept", "render": {"first": "renders/first.png", "last": "renders/last.png", "guide": "renders/guide.mp4"}}]
        self.store.save(job)
        response = await self.client.post(f"/prod/whitebox/jobs/{job['id']}/retry-video", json={})
        self.assertEqual(response.status, 200, await response.text())
        body = await response.json()
        self.assertEqual(body["status"], "queued")
        self.assertEqual(body["stage"], "generate_video")

    async def test_canvas_host_mounts_whitebox_route_without_touching_old_prod(self) -> None:
        (self.root / "index.html").write_text("<html>ok</html>", encoding="utf8")
        host = CanvasHost(
            self.root,
            self.root.parent,
            whitebox=self.service,
            expected_host=None,
            native_host=None,
        )
        app = host.create_main_app()
        client = TestClient(TestServer(app))
        await client.start_server()
        try:
            health = await client.get("/prod/whitebox/health")
            self.assertEqual(health.status, 200)
            self.assertFalse((await health.json())["blender"])
            # The old /prod dispatcher must remain reachable as well.
            capabilities = await client.get("/prod/capabilities")
            self.assertEqual(capabilities.status, 200)
            legacy_dir = self.root / "场景"
            legacy_dir.mkdir()
            legacy_blend = legacy_dir / "scene_abcdef1234.blend"
            legacy_blend.write_bytes(b"OLD-BLEND")
            old = await client.get("/prod/scene-download/scene_abcdef1234.blend")
            self.assertEqual(old.status, 200)
            self.assertIn("attachment", old.headers.get("Content-Disposition", ""))
            self.assertEqual(await old.read(), b"OLD-BLEND")
            self.assertEqual((await client.get("/prod/scene-download/..%5Csecret.blend")).status, 400)
        finally:
            await client.close()
            host.whitebox.shutdown()


if __name__ == "__main__":
    unittest.main()
