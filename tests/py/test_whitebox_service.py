from __future__ import annotations

import json
import tempfile
import threading
import unittest
from pathlib import Path
from types import SimpleNamespace

from backend.whitebox_service import (
    WhiteboxNotFoundError,
    WhiteboxService,
    whitebox_dimensions,
)
from backend.whitebox_store import WhiteboxStore
from backend.whitebox_video import WhiteboxVideoCancelled

DIMS = {"width": 960, "height": 544, "fps": 24, "seconds": 5.0, "frames": 120}


class FakeBrain:
    available = True

    def __init__(self, *, authors=None, reviews=None, author_hook=None, review_hook=None):
        self.authors = list(authors or [{"summary": "卧室白模", "script": "import bpy\n# valid program"}])
        self.reviews = list(reviews or [{"verdict": "pass", "summary": "可用", "issues": [], "revision_instruction": ""}])
        self.author_calls: list[dict] = []
        self.review_calls: list[dict] = []
        self.author_hook = author_hook
        self.review_hook = review_hook

    def describe(self):
        return {"available": True, "model": "fake"}

    def author(self, description, **kwargs):
        self.author_calls.append({"description": description, **kwargs})
        if self.author_hook:
            self.author_hook()
        nxt = self.authors.pop(0)
        if isinstance(nxt, Exception):
            raise nxt
        return nxt

    def review(self, description, images, *, summary=""):
        self.review_calls.append({"description": description, "images": [Path(x) for x in images], "summary": summary})
        if self.review_hook:
            self.review_hook()
        nxt = self.reviews.pop(0)
        if isinstance(nxt, Exception):
            raise nxt
        return nxt


class FakeBlender:
    available = True

    def __init__(self, *, build_error=None, render_error=None):
        self.builds: list[dict] = []
        self.renders: list[dict] = []
        self.build_error = build_error
        self.render_error = render_error

    def build_from_script(self, script, attempt_dir, spec, **kwargs):
        self.builds.append({"script": script, "dir": Path(attempt_dir), "spec": dict(spec), **kwargs})
        if self.build_error:
            raise self.build_error
        Path(attempt_dir).mkdir(parents=True, exist_ok=True)
        (Path(attempt_dir) / "scene.blend").write_bytes(b"BLEND")
        return {"blend": "scene.blend", "log": "logs/build.log"}

    def render(self, blend_path, attempt_dir, spec, **kwargs):
        self.renders.append({"blend": Path(blend_path), "dir": Path(attempt_dir), "spec": dict(spec), **kwargs})
        if self.render_error:
            raise self.render_error
        renders = Path(attempt_dir) / "renders"
        renders.mkdir(parents=True, exist_ok=True)
        for name in ("first.png", "mid.png", "last.png"):
            (renders / name).write_bytes(b"PNGDATA-" + name.encode())
        (renders / "guide.mp4").write_bytes(b"GUIDE")
        (renders / "render.json").write_text(json.dumps({"engine": "BLENDER_WORKBENCH", "meshCount": 4, "camera": "CAM"}), encoding="utf8")
        return {
            "blend": "scene.blend",
            "first": "renders/first.png",
            "mid": "renders/mid.png",
            "last": "renders/last.png",
            "guide": "renders/guide.mp4",
            "meta": "renders/render.json",
            "width": spec["width"],
            "height": spec["height"],
            "fps": spec["fps"],
            "frames": spec["frames"],
            "duration": spec["seconds"],
            "hasAudio": False,
            "engine": "BLENDER_WORKBENCH",
            "blenderVersion": "test",
        }


class FakeVideo:
    def __init__(self, *, error=None, cancel=False, call_submit=True):
        self.calls: list[dict] = []
        self.error = error
        self.cancel = cancel
        self.call_submit = call_submit

    def health(self):
        return {"available": True, "version": "mock"}

    def generate(self, **kwargs):
        self.calls.append(kwargs)
        if self.call_submit and kwargs.get("on_submit"):
            kwargs["on_submit"]("studio-job-1")
        if self.cancel:
            raise WhiteboxVideoCancelled("已取消")
        if self.error:
            raise self.error
        output = Path(kwargs["output_path"])
        output.parent.mkdir(parents=True, exist_ok=True)
        output.write_bytes(b"FINAL-MP4")
        return {
            "providerJobId": "studio-job-1",
            "file": str(output),
            "width": 928,
            "height": 544,
            "fps": 24.0,
            "nbFrames": 124,
            "seconds": 5.166667,
            "hasAudio": False,
        }


class WhiteboxServiceTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name) / "whitebox"
        self.store = WhiteboxStore(self.root)
        self.brain = FakeBrain()
        self.blender = FakeBlender()
        self.video = FakeVideo()
        self.service = self.make_service()

    def tearDown(self) -> None:
        self.service.shutdown()
        self.tmp.cleanup()

    def make_service(self, **overrides):
        kwargs = dict(
            store=self.store,
            brain=self.brain,
            blender=self.blender,
            video=self.video,
            start_worker=False,
        )
        kwargs.update(overrides)
        return WhiteboxService(**kwargs)

    def test_submit_and_success_persist_every_artifact_relatively(self) -> None:
        ref = self.store.add_asset("ref.png", b"IMAGEDATA")
        job = self.service.submit_generation(
            {"description": "一位女性从卧室门口走到床边", "refAssetIds": [ref["id"]], "shot": {"key": "s1", "label": "镜1"}}
        )
        self.assertEqual(job["status"], "queued")
        self.assertEqual(job["source"]["width"], 960)
        self.assertEqual(job["source"]["height"], 544)
        self.assertEqual(job["source"]["seconds"], 5.0)
        self.assertEqual(job["limits"]["maxAttempts"], 4)
        self.assertEqual(job["source"]["refs"][0]["id"], ref["id"])
        self.service.run_job(job["id"])

        saved = self.store.load(job["id"])
        self.assertEqual(saved["status"], "succeeded")
        self.assertEqual(saved["stage"], "done")
        self.assertEqual(len(saved["attempts"]), 1)
        attempt = saved["attempts"][0]
        self.assertEqual(attempt["n"], 1)
        self.assertEqual(attempt["status"], "kept")
        self.assertEqual(attempt["review"]["verdict"], "pass")
        self.assertEqual(attempt["render"]["first"], "renders/first.png")
        self.assertFalse(Path(attempt["render"]["first"]).is_absolute())
        self.assertEqual(saved["video"]["status"], "done")
        self.assertEqual(saved["video"]["file"], "final/final.mp4")
        self.assertEqual(saved["video"]["providerJobId"], "studio-job-1")
        self.assertTrue((self.store.job_dir(job["id"]) / "attempt-01" / "script.py").is_file())
        self.assertTrue((self.store.job_dir(job["id"]) / "attempt-01" / "renders" / "first.png").is_file())
        self.assertTrue((self.store.job_dir(job["id"]) / "final" / "final.mp4").is_file())

        stages = [event.get("stage") for event in saved["events"]]
        for stage in ("author", "build", "render", "review", "generate_video", "done"):
            self.assertIn(stage, stages)
        author = self.brain.author_calls[0]
        self.assertEqual(author["reference_paths"], [self.store.asset_path(ref["id"])])
        self.assertEqual(author["width"], 960)
        self.assertEqual(author["frames"], 120)
        self.assertEqual([p.name for p in self.brain.review_calls[0]["images"]], ["first.png", "mid.png", "last.png"])
        video = self.video.calls[0]
        self.assertEqual(video["refs"], [self.store.asset_path(ref["id"])])
        self.assertEqual(video["guide"].name, "guide.mp4")
        self.assertEqual(video["first_frame"].name, "first.png")
        self.assertEqual(video["seconds"], 5.0)
        self.assertIn("卧室", video["prompt"])
        self.assertIn("灰模底稿只当作空间布局", video["prompt"])
        self.assertIn("写实真人实拍", video["prompt"])
        # No secret or absolute path is stored in the job record.
        serialized = json.dumps(saved, ensure_ascii=False)
        self.assertNotIn(str(self.root), serialized)

    def test_revision_keeps_both_attempts_and_passes_feedback(self) -> None:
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
        job = self.service.submit_generation({"description": "卧室"})
        self.service.run_job(job["id"])
        saved = self.store.load(job["id"])
        self.assertEqual(saved["status"], "succeeded")
        self.assertEqual([a["status"] for a in saved["attempts"]], ["rejected", "kept"])
        self.assertEqual((self.store.job_dir(job["id"]) / "attempt-01/script.py").read_text("utf8"), "FIRST_SCRIPT")
        self.assertEqual((self.store.job_dir(job["id"]) / "attempt-02/script.py").read_text("utf8"), "SECOND_SCRIPT")
        second = self.brain.author_calls[1]
        self.assertEqual(second["previous_script"], "FIRST_SCRIPT")
        self.assertIn("床悬空", second["feedback"])
        self.assertIn("把床放地面", second["feedback"])
        self.assertEqual(len(second["previous_images"]), 3)
        self.assertEqual(second["previous_images"][0].name, "first.png")
        self.assertEqual(second["previous_images"][0].parent.name, "renders")
        self.assertEqual(second["previous_images"][0].parent.parent.name, "attempt-01")

    def test_all_failed_attempts_preserve_errors_and_do_not_call_video(self) -> None:
        self.brain = FakeBrain(authors=[RuntimeError("模型返回坏JSON")])
        self.blender = FakeBlender(build_error=RuntimeError("Blender 崩了"))
        # Second author never receives invalid exception as an author result.
        self.brain.authors = [RuntimeError("模型返回坏JSON"), {"summary": "x", "script": "BAD"}]
        self.service = self.make_service(brain=self.brain, blender=self.blender, max_attempts=2)
        job = self.service.submit_generation({"description": "卧室"})
        self.service.run_job(job["id"])
        saved = self.store.load(job["id"])
        self.assertEqual(saved["status"], "failed")
        self.assertEqual(saved["stage"], "failed")
        self.assertEqual(len(saved["attempts"]), 2)
        self.assertIn("模型返回坏JSON", saved["attempts"][0]["error"])
        self.assertIn("Blender 崩了", saved["attempts"][1]["error"])
        self.assertEqual(saved["video"]["status"], "idle")
        self.assertEqual(self.video.calls, [])
        self.assertIsNone(self.brain.author_calls[1]["previous_script"])
        self.assertIn("模型返回坏JSON", self.brain.author_calls[1]["feedback"])

    def test_budget_reached_fails_without_starting_attempt(self) -> None:
        self.service = self.make_service(model_budget_sec=0.0)
        job = self.service.submit_generation({"description": "预算测试"})
        self.service.run_job(job["id"])
        saved = self.store.load(job["id"])
        self.assertEqual(saved["status"], "failed")
        self.assertEqual(saved["attempts"], [])
        self.assertIn("上限", saved["error"])
        self.assertEqual(self.brain.author_calls, [])

    def test_cancel_during_authoring_stops_before_blender(self) -> None:
        job_box: dict = {}

        def hook():
            self.service.cancel(job_box["id"])

        self.brain = FakeBrain(author_hook=hook)
        self.service = self.make_service(brain=self.brain)
        job = self.service.submit_generation({"description": "取消测试"})
        job_box["id"] = job["id"]
        self.service.run_job(job["id"])
        saved = self.store.load(job["id"])
        self.assertEqual(saved["status"], "cancelled")
        self.assertEqual(saved["stage"], "cancelled")
        self.assertEqual(saved["attempts"][0]["status"], "cancelled")
        self.assertEqual(self.blender.builds, [])
        self.assertEqual(self.video.calls, [])

    def test_cancel_during_final_video_marks_cancelled_and_keeps_whitebox(self) -> None:
        self.video = FakeVideo(cancel=True)
        self.service = self.make_service(video=self.video)
        job = self.service.submit_generation({"description": "视频取消"})
        self.service.run_job(job["id"])
        saved = self.store.load(job["id"])
        self.assertEqual(saved["status"], "cancelled")
        self.assertEqual(saved["attempts"][0]["status"], "kept")
        self.assertEqual(saved["video"]["status"], "cancelled")
        self.assertEqual(saved["video"]["providerJobId"], "studio-job-1")

    def test_video_failure_keeps_whitebox_attempt_and_reports_stage(self) -> None:
        self.video = FakeVideo(error=RuntimeError("Studio 显存不足"))
        self.service = self.make_service(video=self.video)
        job = self.service.submit_generation({"description": "视频失败"})
        self.service.run_job(job["id"])
        saved = self.store.load(job["id"])
        self.assertEqual(saved["status"], "failed")
        self.assertEqual(saved["stage"], "generate_video")
        self.assertEqual(saved["attempts"][0]["status"], "kept")
        self.assertEqual(saved["video"]["status"], "failed")
        self.assertIn("显存不足", saved["video"]["error"])

    def test_retry_video_reuses_kept_whitebox_without_rerunning_ai_or_blender(self) -> None:
        self.video = FakeVideo(error=RuntimeError("预检冲突"))
        self.service = self.make_service(video=self.video)
        job = self.service.submit_generation({"description": "视频阶段重试"})
        self.service.run_job(job["id"])
        failed = self.store.load(job["id"])
        self.assertEqual(failed["stage"], "generate_video")
        self.assertEqual(len(self.brain.author_calls), 1)
        self.assertEqual(len(self.blender.renders), 1)

        self.video = FakeVideo()
        self.service.video = self.video
        queued = self.service.retry_video(job["id"])
        self.assertEqual(queued["status"], "queued")
        self.assertEqual(queued["stage"], "generate_video")
        self.service.run_video_job(job["id"])
        saved = self.store.load(job["id"])
        self.assertEqual(saved["status"], "succeeded")
        self.assertEqual(saved["stage"], "done")
        self.assertEqual(len(saved["attempts"]), 1)
        self.assertEqual(len(self.brain.author_calls), 1)
        self.assertEqual(len(self.blender.renders), 1)
        self.assertEqual(len(self.video.calls), 1)
        self.assertEqual(saved["video"]["status"], "done")

    def test_import_skips_author_and_retry_creates_independent_job(self) -> None:
        blend = self.store.add_asset("edited.blend", b"BLENDERFILE")
        first = self.service.submit_import({"blendAssetId": blend["id"], "description": "改过的白模"})
        self.service.run_job(first["id"])
        saved = self.store.load(first["id"])
        self.assertEqual(saved["status"], "succeeded")
        self.assertEqual(saved["source"]["mode"], "import")
        self.assertEqual(saved["attempts"][0]["status"], "kept")
        self.assertEqual(self.brain.author_calls, [])
        self.assertEqual(len(self.blender.builds), 0)
        self.assertEqual(len(self.blender.renders), 1)
        self.assertEqual(self.video.calls[0]["first_frame"].name, "first.png")
        copy = self.store.job_dir(first["id"]) / "attempt-01" / "scene.blend"
        self.assertEqual(copy.read_bytes(), b"BLENDERFILE")

        second = self.service.retry(first["id"])
        self.assertNotEqual(second["id"], first["id"])
        self.assertEqual(second["source"]["blendAssetId"], blend["id"])
        self.assertEqual(self.store.load(first["id"])["status"], "succeeded")
        self.assertEqual(self.store.load(second["id"])["status"], "queued")

        # An active failure task can be cancelled and then explicitly deleted;
        # its artifacts disappear while the other job stays untouched.
        self.service.cancel(second["id"])
        self.service.run_job(second["id"])
        self.service.delete(second["id"])
        self.assertFalse(self.store.job_dir(second["id"]).exists())
        self.assertTrue(self.store.job_dir(first["id"]).exists())

    def test_delete_running_refused_and_bad_inputs_validation(self) -> None:
        self.blender.build_error = RuntimeError("x")
        self.brain.authors = [{"summary": "x", "script": "SCRIPT"}, {"summary": "x", "script": "SCRIPT"}, {"summary": "x", "script": "SCRIPT"}, {"summary": "x", "script": "SCRIPT"}]
        self.service = self.make_service(model_budget_sec=0.0)
        queued = self.service.submit_generation({"description": "queued"})
        with self.assertRaises(ValueError):
            self.service.delete(queued["id"])
        with self.assertRaises(ValueError):
            self.service.submit_generation({"description": "  "})
        with self.assertRaises(ValueError):
            self.service.submit_generation({"description": "x", "aspect": "huge"})
        img = self.store.add_asset("a.png", b"x")
        blend = self.store.add_asset("a.blend", b"x")
        with self.assertRaises(ValueError):
            self.service.submit_generation({"description": "x", "refAssetIds": [blend["id"]]})
        with self.assertRaises(ValueError):
            self.service.submit_import({"blendAssetId": img["id"]})
        with self.assertRaises(ValueError):
            self.service.submit_generation({"description": "x", "refAssetIds": [img["id"]] * 10})
        with self.assertRaises(WhiteboxNotFoundError):
            self.service.get("wb_0000000000")

    def test_dimensions_follow_aspect_and_health_reports_deps(self) -> None:
        self.assertEqual(whitebox_dimensions("16:9"), (960, 544))
        self.assertEqual(whitebox_dimensions("9:16"), (544, 960))
        self.assertEqual(whitebox_dimensions("1:1"), (736, 736))
        self.assertEqual(whitebox_dimensions("4:3"), (768, 576))
        self.assertEqual(whitebox_dimensions("3:4"), (576, 768))
        health = self.service.health()
        self.assertTrue(health["brain"]["available"])
        self.assertTrue(health["blender"])
        self.assertTrue(health["studio"]["available"])

    def test_from_workspace_keeps_durable_media_outside_scene_sweeper_root(self) -> None:
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        base = Path(tmp.name)
        workspace = SimpleNamespace(
            scenes_dir=base / "场景",
            here=base / "TelaCanvas",
            tela_dir=base / "Tela",
        )
        service = WhiteboxService.from_workspace(workspace, start_worker=False)
        self.addCleanup(service.shutdown)
        self.assertEqual(service.store.root, (base / "TelaCanvas" / "whitebox").resolve())
        self.assertFalse((workspace.scenes_dir / "whitebox").exists())


if __name__ == "__main__":
    unittest.main()
