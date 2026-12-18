from __future__ import annotations

import asyncio
import json
import shutil
import tempfile
import threading
import unittest
from pathlib import Path

from aiohttp import web
from aiohttp.test_utils import TestServer

from backend.whitebox_video import (
    StudioVideoGateway,
    WhiteboxVideoCancelled,
    WhiteboxVideoError,
)


class StudioVideoGatewayTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.first = self.root / "first.png"
        self.last = self.root / "last.png"
        self.guide = self.root / "guide.mp4"
        self.ref = self.root / "reference.png"
        for path, data in ((self.first, b"FIRST"), (self.last, b"LAST"), (self.guide, b"GUIDE"), (self.ref, b"REF")):
            path.write_bytes(data)
        self.output = self.root / "job" / "final" / "final.mp4"
        self.cloud_result = self.root / "studio_output.mp4"
        self.cloud_result.write_bytes(b"FINAL-VIDEO")
        self.upload_calls: list[dict] = []
        self.preview_payloads: list[dict] = []
        self.generate_payloads: list[dict] = []
        self.history_calls = 0
        self.history_status = "done"
        self.history_task: dict = {"id": "video-job-1", "status": "done", "result": {"path": str(self.cloud_result)}}
        self.ready = True
        self.conflicts: list = []
        self.auto_fix_patch: dict | None = None
        self.active_id = "video-job-1"
        self.cancellations: list[str] = []
        self.submit_count = 0

        async def upload(request: web.Request):
            reader = await request.multipart()
            field = await reader.next()
            name = field.filename
            data = await field.read()
            self.upload_calls.append({"name": name, "data": data})
            return web.json_response({"ok": True, "path": str(self.root / "studio" / name), "url": "/outputs/uploads/" + name})

        async def preview(request: web.Request):
            body = await request.json()
            self.preview_payloads.append(body)
            conflicts = self.conflicts
            params = body.get("params") or {}
            if self.auto_fix_patch and any(params.get(k) != v for k, v in self.auto_fix_patch.items()):
                conflicts = [{
                    "severity": "warn", "hard": False, "message": "参数偏紧",
                    "fix_patch": self.auto_fix_patch, "fix_label": "应用安全修正",
                }]
            return web.json_response({"readiness": {"ready": self.ready, "reasons": ["显存不足"] if not self.ready else []}, "conflicts": conflicts})

        async def generate(request: web.Request):
            body = await request.json()
            self.generate_payloads.append(body)
            self.submit_count += 1
            return web.json_response({"ok": True, "tasks": [{"id": "video-job-1", "status": "queued"}]})

        async def history(request: web.Request):
            self.history_calls += 1
            if self.history_status == "running" and self.history_calls < 3:
                return web.json_response({"ok": True, "task": {"id": "video-job-1", "status": "running"}})
            return web.json_response({"ok": True, "task": self.history_task})

        async def task(request: web.Request):
            return web.json_response({"queue": {"active": {"id": self.active_id} if self.active_id else None, "pending": []}})

        async def cancel(request: web.Request):
            self.cancellations.append("cancel")
            return web.json_response({"ok": True})

        async def queue_delete(request: web.Request):
            self.cancellations.append("delete:" + request.match_info["job_id"])
            return web.json_response({"ok": True})

        async def status(request):
            return web.json_response({"version": "0.4.15"})

        app = web.Application()
        app.router.add_post("/api/upload", upload)
        app.router.add_post("/api/preview-cmd", preview)
        app.router.add_post("/api/generate/video", generate)
        app.router.add_get("/api/history/{job_id}", history)
        app.router.add_get("/api/task", task)
        app.router.add_post("/api/task/cancel", cancel)
        app.router.add_delete("/api/queue/{job_id}", queue_delete)
        app.router.add_get("/api/status", status)
        self.server = TestServer(app)
        await self.server.start_server()
        self.url = f"http://127.0.0.1:{self.server.port}"
        self.probe_info = {
            "codec_name": "h264",
            "width": 640,
            "height": 352,
            "fps": 24.0,
            "nb_frames": 120,
            "duration": 5.0,
            "has_audio": False,
        }
        self.gateway = StudioVideoGateway(
            self.url,
            poll_interval=0.01,
            probe_fn=lambda path: dict(self.probe_info),
        )

    async def asyncTearDown(self) -> None:
        await self.server.close()
        self.tmp.cleanup()

    def args(self, **overrides):
        kwargs = dict(
            prompt="卧室，镜头缓慢推近",
            first_frame=self.first,
            last_frame=self.last,
            guide=self.guide,
            refs=[self.ref],
            aspect="16:9",
            mp="0.5",
            seconds=5.0,
            output_path=self.output,
            job_key="wb_0123456789",
            timeout=30.0,
        )
        kwargs.update(overrides)
        return kwargs

    async def test_uploads_preflights_submits_polls_and_copies_real_output(self) -> None:
        self.history_status = "running"
        submitted: list[str] = []
        result = await asyncio.to_thread(self.gateway.generate, **self.args(on_submit=submitted.append))
        self.assertEqual(submitted, ["video-job-1"])
        self.assertEqual(self.history_calls, 3)
        self.assertEqual(result["providerJobId"], "video-job-1")
        self.assertEqual(Path(result["file"]), self.output)
        self.assertEqual(self.output.read_bytes(), b"FINAL-VIDEO")
        self.assertEqual(result["width"], 640)
        self.assertEqual(result["height"], 352)
        self.assertEqual(result["seconds"], 5.0)
        self.assertFalse(result["hasAudio"])
        self.assertEqual([x["name"] for x in self.upload_calls], ["guide.mp4", "reference.png"])

        payload = self.generate_payloads[0]
        self.assertEqual(payload["video_submode"], "inpaint")
        self.assertEqual(payload["audio_mode"], "none")
        self.assertEqual(payload["seconds"], 5.0)
        self.assertEqual(payload["prompt"], "卧室，镜头缓慢推近")
        self.assertEqual(payload["canvas_path"].split("/")[-1].split("\\")[-1], "guide.mp4")
        self.assertEqual(payload["mp"], "custom")
        self.assertEqual(payload["size"], "640x360")
        self.assertEqual(payload["denoise"], 0.95)
        self.assertNotIn("first_frame", payload)
        self.assertEqual(len(payload["ref_items"]), 1)
        self.assertTrue(payload["ref_items"][0].endswith("reference.png"))
        self.assertEqual(self.preview_payloads[0]["task"], "video")
        self.assertEqual(self.preview_payloads[0]["params"], payload)

    async def test_preflight_not_ready_or_conflict_stops_before_generate(self) -> None:
        self.ready = False
        with self.assertRaises(WhiteboxVideoError) as raised:
            await asyncio.to_thread(self.gateway.generate, **self.args())
        self.assertIn("显存不足", str(raised.exception))
        self.assertEqual(self.submit_count, 0)

        self.ready = True
        self.conflicts = [{"message": "参考冲突", "severity": "error", "hard": True}]
        with self.assertRaises(WhiteboxVideoError):
            await asyncio.to_thread(self.gateway.generate, **self.args())
        self.assertEqual(self.submit_count, 0)

    async def test_soft_vram_conflict_applies_preflight_fix_and_retries_preview(self) -> None:
        self.auto_fix_patch = {"denoise": 0.9}
        result = await asyncio.to_thread(self.gateway.generate, **self.args())
        self.assertEqual(result["providerJobId"], "video-job-1")
        self.assertEqual(len(self.preview_payloads), 2)
        self.assertEqual(self.preview_payloads[0]["params"]["denoise"], 0.95)
        self.assertEqual(self.preview_payloads[1]["params"]["denoise"], 0.9)
        self.assertEqual(self.generate_payloads[0]["denoise"], 0.9)

    async def test_failed_history_and_cancel_only_own_active_task(self) -> None:
        self.history_task = {"id": "video-job-1", "status": "failed", "error": "显存炸了"}
        with self.assertRaises(WhiteboxVideoError) as raised:
            await asyncio.to_thread(self.gateway.generate, **self.args())
        self.assertIn("显存炸了", str(raised.exception))

        # Another Studio job is active: our cancellation must not kill it.
        self.history_task = {"id": "video-job-1", "status": "running"}
        self.active_id = "someone-else"
        stop = threading.Event()
        def on_submit(job_id):
            stop.set()
        with self.assertRaises(WhiteboxVideoCancelled):
            await asyncio.to_thread(self.gateway.generate, **self.args(on_submit=on_submit, cancel_event=stop))
        self.assertEqual(self.cancellations, [])

        # Our own job is active: cancel the Studio worker.
        self.history_calls = 0
        self.active_id = "video-job-1"
        stop2 = threading.Event()
        with self.assertRaises(WhiteboxVideoCancelled):
            await asyncio.to_thread(self.gateway.generate, **self.args(on_submit=lambda job_id: stop2.set(), cancel_event=stop2))
        self.assertEqual(self.cancellations, ["cancel"])

    async def test_audio_present_is_stripped_and_rechecked(self) -> None:
        calls = {"n": 0}
        stripped: list[Path] = []

        def probe(path):
            calls["n"] += 1
            data = dict(self.probe_info)
            data["has_audio"] = calls["n"] == 1
            return data

        def strip(path: Path) -> None:
            stripped.append(path)
            path.write_bytes(b"SILENT-FINAL")

        gateway = StudioVideoGateway(self.url, poll_interval=0.01, probe_fn=probe, strip_audio_fn=strip)
        result = await asyncio.to_thread(gateway.generate, **self.args())
        self.assertEqual(stripped, [self.output])
        self.assertFalse(result["hasAudio"])
        self.assertEqual(result["file"], str(self.output))

    async def test_bad_duration_or_audio_after_strip_rejected(self) -> None:
        bad = dict(self.probe_info, duration=2.0, nb_frames=48)
        gateway = StudioVideoGateway(self.url, poll_interval=0.01, probe_fn=lambda path: bad)
        with self.assertRaises(WhiteboxVideoError) as raised:
            await asyncio.to_thread(gateway.generate, **self.args())
        self.assertIn("时长", str(raised.exception))

    async def test_optional_health_reports_version(self) -> None:
        health = await asyncio.to_thread(self.gateway.health)
        self.assertTrue(health["available"])
        self.assertEqual(health["version"], "0.4.15")


if __name__ == "__main__":
    unittest.main()
