from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path
from uuid import uuid4

from aiohttp import FormData, web
from aiohttp.test_utils import TestClient, TestServer

from backend import job_receipts
from backend.server import CanvasHost
from backend.whitebox_api import WhiteboxApi
from backend.whitebox_service import WhiteboxService
from backend.whitebox_store import WhiteboxStore
from tests.py.test_whitebox_service import FakeBlender, FakeBrain, FakeVideo

ROLES = ("first", "mid", "last", "guide", "blend")


class ModelingServiceTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name) / "whitebox"
        self.store = WhiteboxStore(self.root)
        self.brain = FakeBrain()
        self.blender = FakeBlender()
        self.video = FakeVideo()
        self.service = self.make_service()

    def make_service(self, **overrides):
        kwargs = dict(
            store=self.store,
            brain=self.brain,
            blender=self.blender,
            video=self.video,
            start_worker=False,
        )
        kwargs.update(overrides)
        service = WhiteboxService(**kwargs)
        self.addCleanup(service.shutdown)
        return service

    def test_generate_modeling_succeeds_without_ever_calling_video(self) -> None:
        job = self.service.submit_modeling({"description": "卧室走位", "aspect": "16:9"})
        self.assertEqual(job["pipeline"], "modeling")
        self.assertEqual(job["status"], "queued")
        self.assertEqual(job["stage"], "queued")
        self.assertNotIn("video", job)

        self.service.run_modeling_job(job["id"])
        saved = self.store.load(job["id"])
        self.assertEqual(saved["status"], "succeeded")
        self.assertEqual(saved["stage"], "done")
        self.assertEqual(saved["pipeline"], "modeling")
        self.assertEqual(saved["error"], "")
        self.assertEqual(saved["currentAttempt"], 1)
        self.assertEqual([a["status"] for a in saved["attempts"]], ["kept"])
        self.assertNotIn("video", saved)
        self.assertEqual(self.video.calls, [])
        self.assertEqual(len(self.blender.renders), 1)
        self.assertEqual(len(self.brain.author_calls), 1)
        job_dir = self.store.job_dir(job["id"])
        for name in ("attempt-01/script.py", "attempt-01/scene.blend", "attempt-01/renders/first.png",
                     "attempt-01/renders/mid.png", "attempt-01/renders/last.png", "attempt-01/renders/guide.mp4"):
            self.assertTrue((job_dir / name).is_file(), name)
        self.assertFalse((job_dir / "final" / "final.mp4").exists())
        stages = [event.get("stage") for event in saved["events"]]
        self.assertIn("whitebox_ready", stages)
        self.assertEqual(stages[-1], "done")
        self.assertNotIn("generate_video", stages)
        self.assertNotIn("video_queued", stages)

        # A second run of an already finished modeling job is a no-op.
        event_count = len(saved["events"])
        self.service.run_modeling_job(job["id"])
        again = self.store.load(job["id"])
        self.assertEqual(len(again["events"]), event_count)
        self.assertEqual(len(again["attempts"]), 1)
        self.assertEqual(self.video.calls, [])

    def test_import_modeling_renders_without_author_or_video(self) -> None:
        blend = self.store.add_asset("edited.blend", b"BLENDERFILE")
        job = self.service.submit_modeling({"blendAssetId": blend["id"]})
        self.assertEqual(job["pipeline"], "modeling")
        self.assertEqual(job["source"]["mode"], "import")
        self.assertEqual(job["source"]["description"], "导入 .blend 白模")
        self.service.run_modeling_job(job["id"])
        saved = self.store.load(job["id"])
        self.assertEqual(saved["status"], "succeeded")
        self.assertEqual(saved["stage"], "done")
        self.assertEqual([a["status"] for a in saved["attempts"]], ["kept"])
        self.assertEqual(self.brain.author_calls, [])
        self.assertEqual(self.blender.builds, [])
        self.assertEqual(len(self.blender.renders), 1)
        self.assertEqual(self.video.calls, [])
        self.assertNotIn("video", saved)
        copied = self.store.job_dir(job["id"]) / "attempt-01" / "scene.blend"
        self.assertEqual(copied.read_bytes(), b"BLENDERFILE")

    def test_second_round_after_revision_keeps_both_attempts_and_never_calls_video(self) -> None:
        self.brain = FakeBrain(
            authors=[
                {"summary": "第一版", "script": "FIRST_SCRIPT"},
                {"summary": "第二版", "script": "SECOND_SCRIPT"},
            ],
            reviews=[
                {"verdict": "revise", "summary": "略空", "issues": ["床悬空"], "revision_instruction": "把床放地面"},
                {"verdict": "pass", "summary": "可用", "issues": [], "revision_instruction": ""},
            ],
        )
        self.service = self.make_service(brain=self.brain, max_attempts=3)
        job = self.service.submit_modeling({"description": "卧室"})
        self.service.run_modeling_job(job["id"])
        saved = self.store.load(job["id"])
        self.assertEqual(saved["status"], "succeeded")
        self.assertEqual(saved["stage"], "done")
        self.assertEqual([a["status"] for a in saved["attempts"]], ["rejected", "kept"])
        self.assertEqual(saved["currentAttempt"], 2)
        self.assertEqual(len(saved["attempts"]), 2)
        self.assertEqual(len(self.brain.author_calls), 2)
        self.assertEqual(self.video.calls, [])
        self.assertNotIn("video", saved)
        self.assertIn("床悬空", self.brain.author_calls[1]["feedback"])
        self.assertTrue((self.store.job_dir(job["id"]) / "attempt-01/script.py").is_file())
        self.assertTrue((self.store.job_dir(job["id"]) / "attempt-02/script.py").is_file())

    def test_exhausted_rounds_fail_and_preserve_every_attempt(self) -> None:
        revise = {"verdict": "revise", "summary": "不行", "issues": ["比例错"], "revision_instruction": "重做"}
        self.brain = FakeBrain(
            authors=[{"summary": "a", "script": "S1"}, {"summary": "b", "script": "S2"}],
            reviews=[revise, dict(revise)],
        )
        self.service = self.make_service(brain=self.brain, max_attempts=2)
        job = self.service.submit_modeling({"description": "两次都不合格"})
        self.service.run_modeling_job(job["id"])
        saved = self.store.load(job["id"])
        self.assertEqual(saved["status"], "failed")
        self.assertEqual(saved["stage"], "failed")
        self.assertIn("上限", saved["error"])
        self.assertEqual([a["status"] for a in saved["attempts"]], ["rejected", "rejected"])
        self.assertEqual(len(saved["attempts"]), 2)
        self.assertEqual(self.video.calls, [])
        self.assertNotIn("video", saved)
        self.assertFalse((self.store.job_dir(job["id"]) / "final").exists())

    def test_cancel_during_modeling_preserves_partial_attempt_and_skips_video(self) -> None:
        box: dict = {}

        def hook():
            box["service"].cancel(box["id"])

        self.brain = FakeBrain(author_hook=hook)
        self.service = self.make_service(brain=self.brain)
        job = self.service.submit_modeling({"description": "取消建模"})
        box.update(id=job["id"], service=self.service)
        self.service.run_modeling_job(job["id"])
        saved = self.store.load(job["id"])
        self.assertEqual(saved["status"], "cancelled")
        self.assertEqual(saved["stage"], "cancelled")
        self.assertEqual([a["status"] for a in saved["attempts"]], ["cancelled"])
        self.assertEqual(self.blender.builds, [])
        self.assertEqual(self.video.calls, [])
        self.assertNotIn("video", saved)
        # Its event is set; a queued modeling job cancelled before running
        # finalizes cancelled when consumed.
        second = self.service.submit_modeling({"description": "排队取消"})
        self.service.cancel(second["id"])
        self.service.run_modeling_job(second["id"])
        queued_cancelled = self.store.load(second["id"])
        self.assertEqual(queued_cancelled["status"], "cancelled")
        self.assertEqual(queued_cancelled["stage"], "cancelled")
        self.assertEqual(queued_cancelled["attempts"], [])
        self.assertEqual(self.video.calls, [])

    def test_restart_interrupt_marks_modeling_failed_and_never_resumes(self) -> None:
        job = self.service.submit_modeling({"description": "重启中断"})
        stored = self.store.load(job["id"])
        stored["status"] = "running"
        stored["stage"] = "author"
        stored["attempts"] = [{"n": 1, "status": "authoring", "createdAt": "2026-12-18T00:00:00.000+00:00"}]
        self.store.save(stored)
        queued = self.service.submit_modeling({"description": "排队中重启"})

        reopened = WhiteboxStore(self.root)
        interrupted = reopened.load(job["id"])
        self.assertEqual(interrupted["status"], "failed")
        self.assertEqual(interrupted["stage"], "interrupted")
        self.assertIn("重启", interrupted["error"])
        self.assertEqual(interrupted["attempts"], stored["attempts"])
        self.assertEqual(interrupted["pipeline"], "modeling")
        self.assertEqual(reopened.load(queued["id"])["status"], "failed")

        service = self.make_service(store=reopened)
        service.run_modeling_job(job["id"])
        after = reopened.load(job["id"])
        self.assertEqual(after["status"], "failed")
        self.assertEqual(after["attempts"], stored["attempts"])
        self.assertEqual(len(self.brain.author_calls), 0)
        self.assertEqual(self.video.calls, [])

    def test_modeling_listing_is_separate_from_legacy_shot_listing(self) -> None:
        model = self.service.submit_modeling({"description": "新建模"})
        legacy = self.service.submit_generation({"description": "旧镜头"})
        # A legacy on-disk record without the new field is treated as shot.
        raw = self.store.load(legacy["id"])
        raw.pop("pipeline", None)
        self.store.save(raw)

        self.assertEqual([j["id"] for j in self.service.list(50)], [legacy["id"]])
        self.assertEqual([j["id"] for j in self.service.list_modeling()], [model["id"]])
        self.assertEqual(self.service.list_modeling(limit=1)[0]["pipeline"], "modeling")
        self.assertEqual(self.store.load(legacy["id"]).get("pipeline"), None)
        # The store itself still sees every pipeline (used for sequence/recovery).
        ids = {j["id"] for j in self.store.list(limit=500)}
        self.assertEqual(ids, {model["id"], legacy["id"]})

    def test_run_entrypoints_are_pipeline_isolated(self) -> None:
        model = self.service.submit_modeling({"description": "建模入口"})
        # The legacy shot runner must not execute a modeling job into video.
        self.service.run_job(model["id"])
        self.assertEqual(self.store.load(model["id"])["status"], "queued")
        self.assertEqual(self.video.calls, [])
        self.service.run_modeling_job(model["id"])
        self.assertEqual(self.store.load(model["id"])["status"], "succeeded")
        self.assertEqual(self.video.calls, [])

        self.brain = FakeBrain()
        self.video = FakeVideo()
        self.service.brain = self.brain
        self.service.video = self.video
        shot = self.service.submit_generation({"description": "旧镜头入口"})
        # The modeling runner ignores a queued shot job.
        self.service.run_modeling_job(shot["id"])
        self.assertEqual(self.store.load(shot["id"])["status"], "queued")
        self.service.run_job(shot["id"])
        saved = self.store.load(shot["id"])
        self.assertEqual(saved["status"], "succeeded")
        self.assertEqual(len(self.video.calls), 1)
        self.assertEqual(saved["video"]["status"], "done")

    def test_modeling_job_cannot_enter_legacy_retry_video(self) -> None:
        job = self.service.submit_modeling({"description": "不许重试视频"})
        self.service.run_modeling_job(job["id"])
        with self.assertRaises(ValueError):
            self.service.retry_video(job["id"])
        self.assertEqual(self.video.calls, [])
        # retry() keeps the modeling pipeline instead of silently creating a shot.
        retried = self.service.retry(job["id"])
        self.assertEqual(retried["pipeline"], "modeling")
        self.assertEqual(retried["status"], "queued")
        self.assertNotEqual(retried["id"], job["id"])
        self.service.brain = FakeBrain()
        self.service.run_modeling_job(retried["id"])
        self.assertEqual(self.store.load(retried["id"])["status"], "succeeded")
        self.assertEqual(self.video.calls, [])

    def test_modeling_submit_validation(self) -> None:
        with self.assertRaises(ValueError):
            self.service.submit_modeling({"description": "   "})
        with self.assertRaises(ValueError):
            self.service.submit_modeling({"description": "x", "aspect": "huge"})
        image = self.store.add_asset("a.png", b"x")
        with self.assertRaises(ValueError):
            self.service.submit_modeling({"description": "x", "refAssetIds": [image["id"]] * 10})
        with self.assertRaises(ValueError):
            self.service.submit_modeling({"blendAssetId": image["id"]})


class ModelingApiTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name) / "whitebox"
        self.media_root = Path(self.tmp.name) / "media"
        self.media_root.mkdir(parents=True)
        (self.media_root / "ref.png").write_bytes(b"REFIMGDATA")
        (self.media_root / "room.png").write_bytes(b"ROOMDATA")
        (self.media_root / "bad.mp4").write_bytes(b"VIDEO")
        (self.media_root / "bad.blend").write_bytes(b"BLEND")
        self.store = WhiteboxStore(self.root)
        self.brain = FakeBrain()
        self.blender = FakeBlender()
        self.video = FakeVideo()
        self.service = WhiteboxService(
            self.store, self.brain, self.blender, self.video, start_worker=False
        )
        self.resolver_calls: list[str] = []

        def resolve(raw: str) -> str:
            self.resolver_calls.append(str(raw))
            text = str(raw)
            if "://" in text or ".." in text or Path(text).is_absolute():
                raise ValueError("素材不存在或不在已接入的目录中")
            candidate = (self.media_root / text).resolve()
            if not candidate.is_relative_to(self.media_root.resolve()) or not candidate.is_file():
                raise ValueError("素材不存在或不在已接入的目录中：" + Path(text).name)
            return str(candidate)

        self.api = WhiteboxApi(self.service, resolve_media=resolve, max_upload_bytes=1024 * 1024)
        app = web.Application(client_max_size=4 * 1024 * 1024)
        app.router.add_route("*", "/prod/whitebox/{tail:.*}", self.api.handle)
        self.client = TestClient(TestServer(app))
        await self.client.start_server()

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

    async def test_model_job_lifecycle_outputs_and_listing(self) -> None:
        created = await self.client.post(
            "/prod/whitebox/model-jobs",
            json={"description": "紫色外套女孩走到床边", "refPaths": ["ref.png"]},
        )
        self.assertEqual(created.status, 200, await created.text())
        job = await created.json()
        job_id = job["id"]
        self.assertEqual(job["pipeline"], "modeling")
        self.assertEqual(job["status"], "queued")
        self.assertEqual(job["source"]["mode"], "generate")
        self.assertEqual(self.resolver_calls, ["ref.png"])
        ref_id = job["source"]["refs"][0]["id"]
        self.assertEqual(self.store.asset(ref_id)["kind"], "image")
        self.assertEqual(self.store.asset_path(ref_id).read_bytes(), b"REFIMGDATA")
        self.assertNotIn("refPaths", json.dumps(job))
        self.assertEqual(job["outputs"], {})

        listed = await (await self.client.get("/prod/whitebox/model-jobs?limit=10")).json()
        self.assertEqual([item["id"] for item in listed["jobs"]], [job_id])
        legacy = await (await self.client.get("/prod/whitebox/jobs?limit=10")).json()
        self.assertEqual(legacy["jobs"], [])

        queued = await self.client.get(f"/prod/whitebox/model-jobs/{job_id}")
        self.assertEqual(queued.status, 200)
        self.assertEqual((await queued.json())["status"], "queued")

        self.service.run_modeling_job(job_id)
        fetched = await self.client.get(f"/prod/whitebox/model-jobs/{job_id}")
        self.assertEqual(fetched.status, 200)
        body = await fetched.json()
        self.assertEqual(body["status"], "succeeded")
        self.assertEqual(body["stage"], "done")
        self.assertEqual(self.video.calls, [])
        self.assertNotIn("video", body)

        outputs = body["outputs"]
        self.assertEqual(list(outputs.keys()), list(ROLES))
        job_dir = self.store.job_dir(job_id).resolve()
        for role in ROLES:
            entry = outputs[role]
            self.assertEqual(entry["role"], role)
            path = Path(entry["path"])
            self.assertTrue(path.is_absolute(), entry)
            self.assertTrue(path.resolve().is_relative_to(job_dir), entry)
            self.assertTrue(path.is_file(), entry)
            self.assertTrue(entry["url"].startswith(f"/prod/whitebox/file/{job_id}/"), entry)
            self.assertTrue(entry["name"])
            self.assertTrue(entry["mime"])
            self.assertEqual(entry["bytes"], path.stat().st_size)
            served = await self.client.get(entry["url"])
            self.assertEqual(served.status, 200, entry["url"])
            self.assertEqual(await served.read(), path.read_bytes())
        self.assertTrue(Path(outputs["first"]["path"]).as_posix().endswith("attempt-01/renders/first.png"))
        self.assertEqual(outputs["first"]["width"], 960)
        self.assertEqual(outputs["first"]["height"], 544)
        self.assertEqual(outputs["guide"]["frames"], 120)
        self.assertEqual(outputs["guide"]["fps"], 24.0)
        self.assertAlmostEqual(outputs["guide"]["seconds"], 5.0)
        self.assertEqual(outputs["guide"]["mime"], "video/mp4")
        self.assertTrue(Path(outputs["blend"]["path"]).as_posix().endswith("attempt-01/scene.blend"))
        # Legacy artifacts URL dict stays available and agrees with outputs.
        self.assertEqual(body["artifacts"]["first"], outputs["first"]["url"])
        self.assertEqual(body["artifacts"]["blend"], outputs["blend"]["url"])
        self.assertIn("guide", body["artifacts"])

        missing = await self.client.get("/prod/whitebox/model-jobs/wb_0000000000")
        self.assertEqual(missing.status, 404)
        traversal = await self.client.get(f"/prod/whitebox/file/{job_id}/..%2Fjob.json")
        self.assertEqual(traversal.status, 404)

    async def test_model_job_import_cancel_and_validation(self) -> None:
        empty = await self.client.post("/prod/whitebox/model-jobs", json={})
        self.assertEqual(empty.status, 400)
        bad_blend = await self.client.post(
            "/prod/whitebox/model-jobs", json={"blendAssetId": "asset_0000000000"}
        )
        self.assertEqual(bad_blend.status, 400)

        up = await self.upload("edited.blend", b"BLENDERBYTES", "application/octet-stream")
        self.assertTrue(up["url"].startswith("/prod/whitebox/asset-file/"))
        self.assertEqual(up["asset"]["kind"], "blend")
        self.assertEqual(Path(up["path"]).read_bytes(), b"BLENDERBYTES")
        asset_file = await self.client.get(up["url"])
        self.assertEqual(asset_file.status, 200)
        self.assertEqual(await asset_file.read(), b"BLENDERBYTES")
        self.assertIn("attachment", asset_file.headers.get("Content-Disposition", ""))
        self.assertEqual((await self.client.get("/prod/whitebox/asset-file/asset_0000000000")).status, 404)
        self.assertEqual((await self.client.get("/prod/whitebox/asset-file/not-an-id")).status, 404)

        created = await self.client.post(
            "/prod/whitebox/model-jobs", json={"blendAssetId": up["asset"]["id"]}
        )
        self.assertEqual(created.status, 200, await created.text())
        job = await created.json()
        self.assertEqual(job["source"]["mode"], "import")
        self.assertEqual(job["source"]["description"], "导入 .blend 白模")
        self.service.run_modeling_job(job["id"])
        imported = await (await self.client.get(f"/prod/whitebox/model-jobs/{job['id']}")).json()
        self.assertEqual(imported["status"], "succeeded")
        self.assertEqual(set(imported["outputs"]), set(ROLES))
        self.assertEqual(self.brain.author_calls, [])
        self.assertEqual(self.video.calls, [])

        # Cancelling one modeling task leaves the other one unaffected.
        first = await (await self.client.post(
            "/prod/whitebox/model-jobs", json={"description": "第一个取消"}
        )).json()
        second = await (await self.client.post(
            "/prod/whitebox/model-jobs", json={"description": "第二个保留"}
        )).json()
        cancel = await self.client.post(f"/prod/whitebox/model-jobs/{first['id']}/cancel", json={})
        self.assertEqual(cancel.status, 200, await cancel.text())
        self.service.run_modeling_job(first["id"])
        self.service.run_modeling_job(second["id"])
        cancelled = await (await self.client.get(f"/prod/whitebox/model-jobs/{first['id']}")).json()
        kept = await (await self.client.get(f"/prod/whitebox/model-jobs/{second['id']}")).json()
        self.assertEqual(cancelled["status"], "cancelled")
        self.assertEqual(kept["status"], "succeeded")
        self.assertEqual((await self.client.post(
            "/prod/whitebox/model-jobs/wb_0000000000/cancel", json={}
        )).status, 404)

    async def test_upload_returns_registered_asset_path_and_url(self) -> None:
        up = await self.upload("room.png", b"PNGDATA")
        self.assertEqual(up["asset"]["kind"], "image")
        self.assertEqual(up["asset"]["id"][:6], "asset_")
        self.assertEqual(Path(up["path"]), self.store.asset_path(up["asset"]["id"]))
        self.assertTrue(Path(up["path"]).is_file())
        self.assertEqual(up["url"], f"/prod/whitebox/asset-file/{up['asset']['id']}")
        response = await self.client.get(up["url"])
        self.assertEqual(response.status, 200)
        self.assertEqual(await response.read(), b"PNGDATA")
        self.assertEqual(response.content_type, "image/png")

    async def test_ref_paths_validation_before_creating_jobs(self) -> None:
        too_many = await self.client.post(
            "/prod/whitebox/model-jobs",
            json={"description": "太多", "refPaths": ["ref.png"] * 10},
        )
        self.assertEqual(too_many.status, 400)
        self.assertIn("9", (await too_many.json())["detail"])
        self.assertEqual(self.resolver_calls, [])

        not_list = await self.client.post(
            "/prod/whitebox/model-jobs", json={"description": "x", "refPaths": "ref.png"}
        )
        self.assertEqual(not_list.status, 400)
        blank = await self.client.post(
            "/prod/whitebox/model-jobs", json={"description": "x", "refPaths": ["  "]}
        )
        self.assertEqual(blank.status, 400)
        missing = await self.client.post(
            "/prod/whitebox/model-jobs", json={"description": "x", "refPaths": ["missing.png"]}
        )
        self.assertEqual(missing.status, 400)
        escape = await self.client.post(
            "/prod/whitebox/model-jobs", json={"description": "x", "refPaths": ["../secret.png"]}
        )
        self.assertEqual(escape.status, 400)
        video = await self.client.post(
            "/prod/whitebox/model-jobs", json={"description": "x", "refPaths": ["bad.mp4"]}
        )
        self.assertEqual(video.status, 400)
        blend = await self.client.post(
            "/prod/whitebox/model-jobs", json={"description": "x", "refPaths": ["bad.blend"]}
        )
        self.assertEqual(blend.status, 400)

        up = await self.upload("room.png", b"ROOMDATA")
        combined = await self.client.post(
            "/prod/whitebox/model-jobs",
            json={"description": "x", "refPaths": ["ref.png"] * 9, "refAssetIds": [up["asset"]["id"]]},
        )
        self.assertEqual(combined.status, 400)
        self.assertIn("9", (await combined.json())["detail"])

        # No resolver configured means no local path is trusted.
        self.api.resolve_media = None
        no_resolver = await self.client.post(
            "/prod/whitebox/model-jobs", json={"description": "x", "refPaths": ["ref.png"]}
        )
        self.assertEqual(no_resolver.status, 400)
        self.api.resolve_media = lambda raw: str(self.media_root / raw)

        listing = await (await self.client.get("/prod/whitebox/model-jobs")).json()
        self.assertEqual(listing["jobs"], [])
        legacy = await (await self.client.get("/prod/whitebox/jobs")).json()
        self.assertEqual(legacy["jobs"], [])

    async def test_ref_paths_and_ref_asset_ids_can_be_combined(self) -> None:
        up = await self.upload("room.png", b"ROOMDATA")
        created = await self.client.post(
            "/prod/whitebox/model-jobs",
            json={
                "description": "组合参考",
                "refAssetIds": [up["asset"]["id"]],
                "refPaths": ["ref.png"],
            },
        )
        self.assertEqual(created.status, 200, await created.text())
        job = await created.json()
        refs = job["source"]["refs"]
        self.assertEqual(len(refs), 2)
        self.assertEqual(refs[0]["id"], up["asset"]["id"])
        self.assertEqual(self.resolver_calls, ["ref.png"])
        model_ref_id = refs[1]["id"]
        self.assertEqual(self.store.asset_path(model_ref_id).read_bytes(), b"REFIMGDATA")


class ModelingReceiptTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name) / "whitebox"
        self.root.mkdir(parents=True)
        (self.root / "index.html").write_text("<html>ok</html>", encoding="utf8")
        self.store = WhiteboxStore(self.root / "whitebox")
        self.brain = FakeBrain()
        self.blender = FakeBlender()
        self.video = FakeVideo()
        self.service = WhiteboxService(
            self.store, self.brain, self.blender, self.video, start_worker=False
        )
        self.host = CanvasHost(
            self.root,
            self.root.parent,
            whitebox=self.service,
            expected_host=None,
            native_host=None,
        )
        self.client = TestClient(TestServer(self.host.create_main_app()))
        await self.client.start_server()

    async def asyncTearDown(self) -> None:
        await self.client.close()
        self.service.shutdown()
        self.tmp.cleanup()

    def test_submit_route_matches_only_the_model_jobs_submission(self) -> None:
        self.assertIsNotNone(job_receipts.SUBMIT_ROUTE.fullmatch("/prod/whitebox/model-jobs"))
        self.assertIsNone(job_receipts.SUBMIT_ROUTE.fullmatch("/prod/whitebox/model-jobs/wb_0000000000/cancel"))
        self.assertIsNone(job_receipts.SUBMIT_ROUTE.fullmatch("/prod/whitebox/jobs"))

    async def test_receipt_replay_does_not_create_a_second_model_job(self) -> None:
        token = str(uuid4())
        headers = {
            "Origin": str(self.client.make_url("/")).rstrip("/"),
            "X-Tela-Submission": token,
        }
        first = await self.client.post(
            "/prod/whitebox/model-jobs", headers=headers, json={"description": "回执重放"}
        )
        self.assertEqual(first.status, 200, await first.text())
        job = await first.json()
        replay = await self.client.post(
            "/prod/whitebox/model-jobs", headers=headers, json={"description": "回执重放"}
        )
        self.assertEqual(replay.status, 409)
        self.assertEqual([item["id"] for item in self.service.list_modeling()], [job["id"]])
        receipt = await self.client.get(f"/jobs/receipts/{token}")
        self.assertEqual(receipt.headers["Cache-Control"], "no-store")
        self.assertEqual(await receipt.json(), {"state": "accepted", "job": {"id": job["id"]}})
        # The injected whitebox API uses the host's resolver and modeling jobs
        # never reach the legacy shot list or video stage.
        self.assertEqual(self.video.calls, [])
        listed = await (await self.client.get("/prod/whitebox/jobs")).json()
        self.assertEqual(listed["jobs"], [])

    async def test_canvas_host_whitebox_api_receives_workspace_stage_media(self) -> None:
        api = self.host._get_whitebox_api()
        self.assertEqual(getattr(api.resolve_media, "__self__", None), self.host.workspace)
        self.assertEqual(getattr(api.resolve_media, "__name__", ""), "stage_media")


if __name__ == "__main__":
    unittest.main()
