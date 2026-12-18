from __future__ import annotations

import hashlib
import json
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace

from PIL import Image
from aiohttp import web
from aiohttp.test_utils import TestClient, TestServer

from backend.whitebox_api import WhiteboxApi
from backend.whitebox_blender import probe_video_info
from backend.whitebox_brain import WhiteboxBrainError
from backend.whitebox_color import (
    WhiteboxColorError,
    color_metrics,
    sample_video_frames,
    trim_to_delivery,
)
from backend.whitebox_service import WhiteboxService
from backend.whitebox_store import WhiteboxStore
from tests.py.test_whitebox_service import FakeBlender, FakeBrain, FakeVideo

FFMPEG = shutil.which("ffmpeg")
FFPROBE = shutil.which("ffprobe")


def _sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def make_video(
    path: Path, *, frames: int = 124, audio: bool = False, size: str = "160x96"
) -> Path:
    if not FFMPEG or not FFPROBE:
        raise RuntimeError("ffmpeg/ffprobe unavailable")
    command = [
        FFMPEG,
        "-y",
        "-v",
        "error",
        "-f",
        "lavfi",
        "-i",
        f"testsrc=size={size}:rate=24",
    ]
    if audio:
        command += ["-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000"]
    command += [
        "-frames:v",
        str(frames),
        "-c:v",
        "libx264",
        "-preset",
        "ultrafast",
        "-pix_fmt",
        "yuv420p",
    ]
    if audio:
        command += ["-c:a", "aac", "-shortest"]
    command += [str(path)]
    result = subprocess.run(command, capture_output=True, timeout=120)
    if result.returncode != 0 or not path.is_file():
        raise RuntimeError(result.stderr.decode("utf8", "replace")[-500:])
    return path


class ColorBrain(FakeBrain):
    """Fake brain exposing the Task 2 planning/review methods with call capture."""

    def __init__(self, *, plan=None, color_reviews=None):
        super().__init__()
        self.plan = plan if plan is not None else {
            "color_prompt": "彩色真人实拍：黑长直女孩穿紫色针织外套，真实卧室木地板与自然光。",
            "video_prompt": "从彩色真人首帧继续：女孩走到床边侧身坐下，保持发型服装与房间陈设一致。",
            "raw": "RAW-PLAN-NOT-FOR-BROWSER",
        }
        self.color_reviews = list(
            color_reviews
            or [
                {
                    "verdict": "pass",
                    "issues": ["左腿过渡略僵"],
                    "warnings": ["画面偏暗"],
                    "raw": "RAW-REVIEW-NOT-FOR-BROWSER",
                }
            ]
        )
        self.plan_calls: list[dict] = []
        self.color_calls: list[dict] = []

    def plan_visuals(self, description, reference_paths):
        self.plan_calls.append(
            {"description": description, "reference_paths": [Path(p) for p in reference_paths]}
        )
        if isinstance(self.plan, Exception):
            raise self.plan
        return dict(self.plan)

    def review_color(self, images, *, kind):
        sizes = []
        for path in images:
            with Image.open(path) as opened:
                sizes.append(opened.size)
        self.color_calls.append(
            {
                "images": [Path(p) for p in images],
                "kind": kind,
                "existing": [Path(p).is_file() for p in images],
                "sizes": sizes,
            }
        )
        nxt = self.color_reviews.pop(0)
        if isinstance(nxt, Exception):
            raise nxt
        return dict(nxt)


class ColorToolTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.gray = self.root / "gray.png"
        self.colorful = self.root / "colorful.png"
        Image.new("RGB", (64, 64), (128, 128, 128)).save(self.gray)
        Image.new("RGB", (64, 64), (230, 30, 40)).save(self.colorful)

    def test_color_metrics_are_diagnostics_only_and_separate_gray_from_color(self) -> None:
        gray = color_metrics(self.gray)
        colorful = color_metrics(self.colorful)
        for metrics in (gray, colorful):
            self.assertNotIn("verdict", metrics)
            self.assertIn("mean_saturation", metrics)
            self.assertIn("low_saturation_ratio", metrics)
        self.assertLess(gray["mean_saturation"], 0.05)
        self.assertGreater(gray["low_saturation_ratio"], 0.95)
        self.assertGreater(colorful["mean_saturation"], 0.5)
        self.assertLess(colorful["low_saturation_ratio"], 0.05)
        with self.assertRaises(WhiteboxColorError):
            color_metrics(self.root / "missing.png")

    def test_sample_video_frames_clamps_indices_dedupes_and_records_ffmpeg_args(self) -> None:
        fake_video = self.root / "fake.mp4"
        fake_video.write_bytes(b"not a real video")
        calls: list[list[str]] = []

        class Completed:
            returncode = 0
            stderr = b""

        def run(args, **kwargs):
            calls.append([str(a) for a in args])
            Path(args[-1]).write_bytes(b"PNG-" + str(args[-1]).encode())
            return Completed()

        out = self.root / "frames-long"
        result = sample_video_frames(
            fake_video,
            out,
            probe_fn=lambda path: {"nb_frames": 70},
            run_fn=run,
        )
        self.assertEqual([p.name for p in result], ["frame-0000.png", "frame-0060.png", "frame-0069.png"])
        self.assertEqual(len(calls), 3)
        for index, call in zip((0, 60, 69), calls):
            self.assertIn(f"select=eq(n\\,{index})", call)
            self.assertEqual(call[-1], str(out / f"frame-{index:04d}.png"))
        self.assertTrue(all(p.is_file() for p in result))

        # Very short videos collapse duplicate clamped indices instead of
        # extracting the same frame three times under different names.
        out_short = self.root / "frames-short"
        short = sample_video_frames(
            fake_video,
            out_short,
            frames=(0, 60, 119),
            probe_fn=lambda path: {"nb_frames": 10},
            run_fn=run,
        )
        self.assertEqual([p.name for p in short], ["frame-0000.png", "frame-0009.png"])

        def broken(args, **kwargs):
            return SimpleNamespace(returncode=1, stderr=b"encoder exploded")

        with self.assertRaises(WhiteboxColorError):
            sample_video_frames(
                fake_video,
                self.root / "frames-broken",
                probe_fn=lambda path: {"nb_frames": 70},
                run_fn=broken,
            )
        with self.assertRaises(WhiteboxColorError):
            sample_video_frames(self.root / "nope.mp4", self.root / "frames-missing")

    @unittest.skipUnless(FFMPEG and FFPROBE, "ffmpeg/ffprobe unavailable")
    def test_trim_to_delivery_is_real_120_frame_5s_silent_and_leaves_source_untouched(self) -> None:
        source = make_video(self.root / "native.mp4", frames=124, audio=True)
        source_hash = _sha256(source)
        source_probe = probe_video_info(source)
        self.assertEqual(source_probe["nb_frames"], 124)
        self.assertTrue(source_probe["has_audio"])
        target = self.root / "exports" / "key-a" / "final.mp4"

        report = trim_to_delivery(source, target)
        self.assertEqual(_sha256(source), source_hash)
        self.assertTrue(target.is_file())
        self.assertEqual(Path(report["path"]), target.resolve())
        self.assertEqual(report["frames"], 120)
        self.assertEqual(report["width"], 160)
        self.assertEqual(report["height"], 96)
        self.assertAlmostEqual(report["fps"], 24.0, places=3)
        self.assertAlmostEqual(report["seconds"], 5.0, places=2)
        self.assertFalse(report["hasAudio"])
        self.assertEqual(report["codec"], "h264")
        self.assertEqual(report["pixFmt"], "yuv420p")

        probed = probe_video_info(target)
        self.assertEqual(probed["nb_frames"], 120)
        self.assertEqual(probed["width"], 160)
        self.assertEqual(probed["height"], 96)
        self.assertAlmostEqual(probed["fps"], 24.0, places=3)
        self.assertGreaterEqual(probed["duration"], 4.99)
        self.assertLessEqual(probed["duration"], 5.01)
        self.assertFalse(probed["has_audio"])
        self.assertEqual(probed["codec_name"], "h264")
        self.assertEqual(probed["pix_fmt"], "yuv420p")
        self.assertEqual(list(target.parent.glob("*tmp*")), [])
        # A repeated finalize for the same key is idempotent and never rewrites
        # the existing delivery (a new delivery needs a new key).
        target_hash = _sha256(target)
        target_mtime = target.stat().st_mtime_ns
        again = trim_to_delivery(source, target)
        self.assertEqual(Path(again["path"]), target.resolve())
        self.assertEqual(again["bytes"], report["bytes"])
        self.assertEqual(_sha256(target), target_hash)
        self.assertEqual(target.stat().st_mtime_ns, target_mtime)

    @unittest.skipUnless(FFMPEG and FFPROBE, "ffmpeg/ffprobe unavailable")
    def test_trim_refuses_source_overwrite_short_sources_and_missing_files(self) -> None:
        source = make_video(self.root / "native-short.mp4", frames=124, audio=False)
        before = _sha256(source)
        with self.assertRaises(WhiteboxColorError):
            trim_to_delivery(source, source)
        self.assertEqual(_sha256(source), before)
        existing = self.root / "exports" / "already-there" / "final.mp4"
        existing.parent.mkdir(parents=True, exist_ok=True)
        existing.write_bytes(b"old delivery")
        with self.assertRaises(WhiteboxColorError):
            trim_to_delivery(source, existing)
        self.assertEqual(existing.read_bytes(), b"old delivery")

        short = make_video(self.root / "very-short.mp4", frames=12, audio=False)
        target = self.root / "exports" / "short" / "final.mp4"
        with self.assertRaises(WhiteboxColorError) as caught:
            trim_to_delivery(short, target)
        self.assertIn("帧数不足", str(caught.exception))
        self.assertFalse(target.exists())
        self.assertEqual(list(target.parent.glob("*")) if target.parent.exists() else [], [])

        with self.assertRaises(WhiteboxColorError):
            trim_to_delivery(self.root / "missing.mp4", self.root / "exports" / "x" / "final.mp4")


@unittest.skipUnless(FFMPEG and FFPROBE, "ffmpeg/ffprobe unavailable")
class ColorApiTests(unittest.IsolatedAsyncioTestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls._fixtures = tempfile.TemporaryDirectory()
        cls.fixture_root = Path(cls._fixtures.name)
        cls.native_video = make_video(
            cls.fixture_root / "native.mp4", frames=124, audio=True, size="160x96"
        )

    @classmethod
    def tearDownClass(cls) -> None:
        cls._fixtures.cleanup()

    async def asyncSetUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name) / "whitebox"
        self.media_root = Path(self.tmp.name) / "media"
        self.media_root.mkdir(parents=True)
        Image.new("RGB", (64, 64), (230, 30, 40)).save(self.media_root / "still.png")
        shutil.copy2(self.native_video, self.media_root / "native.mp4")
        self.store = WhiteboxStore(self.root)
        self.brain = ColorBrain()
        self.video = FakeVideo()
        self.service = WhiteboxService(
            self.store, self.brain, FakeBlender(), self.video, start_worker=False
        )
        self.resolver_calls: list[str] = []

        def resolve(raw: str) -> str:
            self.resolver_calls.append(str(raw))
            text = str(raw)
            if "://" in text or ".." in text or Path(text).is_absolute():
                raise ValueError("素材不存在或不在已接入的目录中")
            candidate = (self.media_root / text).resolve()
            if not candidate.is_relative_to(self.media_root.resolve()) or not candidate.is_file():
                raise ValueError("素材不存在或不在已接入的目录中")
            return str(candidate)

        self.api = WhiteboxApi(self.service, resolve_media=resolve, max_upload_bytes=4 * 1024 * 1024)
        app = web.Application(client_max_size=4 * 1024 * 1024)
        app.router.add_route("*", "/prod/whitebox/{tail:.*}", self.api.handle)
        self.client = TestClient(TestServer(app))
        await self.client.start_server()

    async def asyncTearDown(self) -> None:
        self.service.shutdown()
        await self.client.close()
        self.tmp.cleanup()

    async def _modeling_job(self, payload: dict) -> dict:
        created = await self.client.post("/prod/whitebox/model-jobs", json=payload)
        self.assertEqual(created.status, 200, await created.text())
        return await created.json()

    async def test_visual_plan_generates_from_original_inputs_once_and_caches(self) -> None:
        job = await self._modeling_job(
            {"description": "一位女孩从卧室门口慢慢走到床边", "refPaths": ["still.png"]}
        )
        early = await self.client.post(f"/prod/whitebox/model-jobs/{job['id']}/visual-plan", json={})
        self.assertEqual(early.status, 400)
        self.assertEqual(self.brain.plan_calls, [])

        self.service.run_modeling_job(job["id"])
        first = await self.client.post(f"/prod/whitebox/model-jobs/{job['id']}/visual-plan", json={})
        self.assertEqual(first.status, 200, await first.text())
        body = await first.json()
        self.assertEqual(
            body,
            {
                "colorPrompt": self.brain.plan["color_prompt"],
                "videoPrompt": self.brain.plan["video_prompt"],
            },
        )
        self.assertNotIn("raw", body)
        self.assertNotIn("RAW-PLAN", json.dumps(body))
        self.assertEqual(len(self.brain.plan_calls), 1)
        call = self.brain.plan_calls[0]
        self.assertEqual(call["description"], "一位女孩从卧室门口慢慢走到床边")
        ref_id = job["source"]["refs"][0]["id"]
        self.assertEqual(call["reference_paths"], [self.store.asset_path(ref_id)])
        stored = self.service.get(job["id"])
        self.assertEqual(stored["visualPlan"], body)

        second = await self.client.post(f"/prod/whitebox/model-jobs/{job['id']}/visual-plan", json={})
        self.assertEqual(second.status, 200)
        self.assertEqual(await second.json(), body)
        self.assertEqual(len(self.brain.plan_calls), 1)

        # A fresh API over the same store still serves the cached plan without
        # calling the brain again.
        self.brain.plan = RuntimeError("must not be called when cached")
        third = await self.client.post(f"/prod/whitebox/model-jobs/{job['id']}/visual-plan", json={})
        self.assertEqual(third.status, 200)
        self.assertEqual(len(self.brain.plan_calls), 1)

        missing = await self.client.post("/prod/whitebox/model-jobs/wb_0000000000/visual-plan", json={})
        self.assertEqual(missing.status, 404)
        legacy = await (await self.client.post("/prod/whitebox/jobs", json={"description": "旧镜头"})).json()
        legacy_plan = await self.client.post(f"/prod/whitebox/model-jobs/{legacy['id']}/visual-plan", json={})
        self.assertEqual(legacy_plan.status, 404)
        method = await self.client.get(f"/prod/whitebox/model-jobs/{job['id']}/visual-plan")
        self.assertEqual(method.status, 405)

    async def test_visual_plan_rejects_forbidden_or_empty_output_and_does_not_cache_failures(self) -> None:
        job = await self._modeling_job({"description": "彩色真人卧室走位"})
        self.service.run_modeling_job(job["id"])
        self.brain.plan = {
            "color_prompt": "灰模卧室里的女孩，白色素模人偶",
            "video_prompt": "从彩色首帧继续走位",
        }
        bad = await self.client.post(f"/prod/whitebox/model-jobs/{job['id']}/visual-plan", json={})
        self.assertEqual(bad.status, 400)
        self.assertIn("灰模", (await bad.json())["detail"])
        self.assertEqual(len(self.brain.plan_calls), 1)
        self.assertNotIn("visualPlan", self.service.get(job["id"]))

        self.brain.plan = {"color_prompt": "", "video_prompt": ""}
        empty = await self.client.post(f"/prod/whitebox/model-jobs/{job['id']}/visual-plan", json={})
        self.assertEqual(empty.status, 400)
        self.assertEqual(len(self.brain.plan_calls), 2)

        self.brain.plan = WhiteboxBrainError("云端大脑没有返回最终内容")
        failed = await self.client.post(f"/prod/whitebox/model-jobs/{job['id']}/visual-plan", json={})
        self.assertEqual(failed.status, 400)
        self.assertIn("下游提示词生成失败", (await failed.json())["detail"])
        self.assertEqual(len(self.brain.plan_calls), 3)

        self.brain.plan = {
            "color_prompt": "彩色真人实拍：紫色针织外套女孩在真实卧室里。",
            "video_prompt": "从彩色真人首帧继续走到床边，保持服装与房间陈设一致。",
        }
        good = await self.client.post(f"/prod/whitebox/model-jobs/{job['id']}/visual-plan", json={})
        self.assertEqual(good.status, 200, await good.text())
        self.assertEqual(len(self.brain.plan_calls), 4)
        self.assertIn("visualPlan", self.service.get(job["id"]))

    async def test_color_review_still_pass_fail_and_error_states(self) -> None:
        passed = await self.client.post(
            "/prod/whitebox/color-review", json={"kind": "still", "path": "still.png"}
        )
        self.assertEqual(passed.status, 200, await passed.text())
        body = await passed.json()
        self.assertEqual(body["verdict"], "pass")
        self.assertEqual(body["issues"], ["左腿过渡略僵"])
        self.assertEqual(body["warnings"], ["画面偏暗"])
        self.assertNotIn("raw", body)
        self.assertNotIn("RAW-REVIEW", json.dumps(body))
        self.assertNotIn("secret", json.dumps(body).lower())
        self.assertIn("mean_saturation", body["metrics"])
        self.assertEqual(len(self.brain.color_calls), 1)
        call = self.brain.color_calls[0]
        self.assertEqual(call["kind"], "still")
        self.assertEqual(call["images"], [self.media_root / "still.png"])
        self.assertEqual(call["existing"], [True])

        self.brain.color_reviews.append(
            {"verdict": "fail", "issues": ["仍是灰模分面人偶"], "warnings": [], "raw": "RAW"}
        )
        failed = await self.client.post(
            "/prod/whitebox/color-review", json={"kind": "still", "path": "still.png"}
        )
        self.assertEqual(failed.status, 200)
        failed_body = await failed.json()
        self.assertEqual(failed_body["verdict"], "fail")
        self.assertEqual(failed_body["issues"], ["仍是灰模分面人偶"])

        count = len(self.brain.color_calls)
        for payload in (
            {"kind": "video", "path": "still.png"},
            {"kind": "still"},
            {"kind": "still", "path": "../still.png"},
            {"kind": "still", "path": "missing.png"},
        ):
            response = await self.client.post("/prod/whitebox/color-review", json=payload)
            self.assertEqual(response.status, 400, payload)
        self.assertEqual(len(self.brain.color_calls), count)

        self.brain.color_reviews.append({"verdict": "maybe", "issues": []})
        invalid = await self.client.post(
            "/prod/whitebox/color-review", json={"kind": "still", "path": "still.png"}
        )
        self.assertEqual(invalid.status, 400)
        self.assertIn("无效", (await invalid.json())["detail"])
        self.assertEqual(len(self.brain.color_calls), count + 1)

        self.brain.color_reviews.append(WhiteboxBrainError("颜色复核 JSON 无法解析"))
        broken = await self.client.post(
            "/prod/whitebox/color-review", json={"kind": "still", "path": "still.png"}
        )
        self.assertEqual(broken.status, 400)
        self.assertIn("颜色复核失败", (await broken.json())["detail"])
        self.assertNotIn("verdict", await broken.json())

        self.api.resolve_media = None
        no_resolver = await self.client.post(
            "/prod/whitebox/color-review", json={"kind": "still", "path": str(self.media_root / "still.png")}
        )
        self.assertEqual(no_resolver.status, 400)

    async def test_color_review_clip_samples_first_mid_tail_real_frames(self) -> None:
        response = await self.client.post(
            "/prod/whitebox/color-review", json={"kind": "clip", "path": "native.mp4"}
        )
        self.assertEqual(response.status, 200, await response.text())
        body = await response.json()
        self.assertEqual(body["verdict"], "pass")
        self.assertNotIn("raw", body)
        self.assertEqual(len(self.brain.color_calls), 1)
        call = self.brain.color_calls[0]
        self.assertEqual(call["kind"], "clip")
        self.assertEqual([p.name for p in call["images"]], ["frame-0000.png", "frame-0060.png", "frame-0119.png"])
        self.assertEqual(call["existing"], [True, True, True])
        self.assertEqual(call["sizes"], [(160, 96)] * 3)
        self.assertEqual(len(body["metrics"]["frames"]), 3)
        for item in body["metrics"]["frames"]:
            self.assertIn("mean_saturation", item)
        self.assertEqual(self.video.calls, [])

    async def test_finalize_creates_verified_silent_delivery_copy_with_controlled_url(self) -> None:
        source = self.media_root / "native.mp4"
        source_hash = _sha256(source)
        source_probe = probe_video_info(source)
        self.assertEqual(source_probe["nb_frames"], 124)
        self.assertTrue(source_probe["has_audio"])

        response = await self.client.post(
            "/prod/whitebox/finalize", json={"path": "native.mp4", "key": "color_recipe-01"}
        )
        self.assertEqual(response.status, 200, await response.text())
        body = await response.json()
        target = (self.store.root / "exports" / "color_recipe-01" / "final.mp4").resolve()
        self.assertEqual(Path(body["path"]), target)
        self.assertTrue(target.is_file())
        self.assertEqual(body["width"], 160)
        self.assertEqual(body["height"], 96)
        self.assertEqual(body["frames"], 120)
        self.assertEqual(body["fps"], 24.0)
        self.assertAlmostEqual(body["seconds"], 5.0, places=2)
        self.assertFalse(body["hasAudio"])
        self.assertEqual(body["url"], "/prod/whitebox/exports/color_recipe-01/final.mp4")

        served = await self.client.get(body["url"])
        self.assertEqual(served.status, 200)
        self.assertEqual(await served.read(), target.read_bytes())
        self.assertEqual(served.content_type, "video/mp4")
        probed = probe_video_info(target)
        self.assertEqual(probed["nb_frames"], 120)
        self.assertGreaterEqual(probed["duration"], 4.99)
        self.assertLessEqual(probed["duration"], 5.01)
        self.assertFalse(probed["has_audio"])
        self.assertEqual(probed["pix_fmt"], "yuv420p")
        self.assertEqual(probed["codec_name"], "h264")
        self.assertEqual(_sha256(source), source_hash)
        self.assertEqual(probe_video_info(source)["nb_frames"], 124)
        self.assertNotEqual(Path(body["path"]), source)
        delivery_hash = _sha256(target)
        delivery_mtime = target.stat().st_mtime_ns
        again = await self.client.post(
            "/prod/whitebox/finalize", json={"path": "native.mp4", "key": "color_recipe-01"}
        )
        self.assertEqual(again.status, 200, await again.text())
        self.assertEqual(await again.json(), body)
        self.assertEqual(_sha256(target), delivery_hash)
        self.assertEqual(target.stat().st_mtime_ns, delivery_mtime)

        self.assertEqual((await self.client.get("/prod/whitebox/exports/color_recipe-01/nope.mp4")).status, 404)
        self.assertEqual((await self.client.get("/prod/whitebox/exports/unknown/final.mp4")).status, 404)
        self.assertEqual((await self.client.get("/prod/whitebox/exports/bad..key/final.mp4")).status, 404)

        calls_before = len(self.resolver_calls)
        exports_root = self.store.root / "exports"
        for bad_key in ("", "../evil", "a/b", "a b", "中文", "a.b", "x" * 81):
            bad = await self.client.post(
                "/prod/whitebox/finalize", json={"path": "native.mp4", "key": bad_key}
            )
            self.assertEqual(bad.status, 400, bad_key)
        self.assertEqual(len(self.resolver_calls), calls_before)
        self.assertEqual([p.name for p in exports_root.iterdir()], ["color_recipe-01"])

        for payload in (
            {"path": "native.mp4"},
            {"path": "missing.mp4", "key": "missing"},
            {"path": "../native.mp4", "key": "escape"},
            {"path": "still.png", "key": "notavideo"},
        ):
            bad = await self.client.post("/prod/whitebox/finalize", json=payload)
            self.assertEqual(bad.status, 400, payload)
        self.assertFalse((exports_root / "missing").exists())
        self.assertFalse((exports_root / "escape").exists())
        self.assertFalse((exports_root / "notavideo").exists())

        self.api.resolve_media = None
        no_resolver = await self.client.post(
            "/prod/whitebox/finalize",
            json={"path": str(self.media_root / "native.mp4"), "key": "no-resolver"},
        )
        self.assertEqual(no_resolver.status, 400)

    async def test_finalize_rejects_short_video_without_leaving_a_delivery(self) -> None:
        make_video(self.media_root / "short.mp4", frames=12, audio=False)
        response = await self.client.post(
            "/prod/whitebox/finalize", json={"path": "short.mp4", "key": "short"}
        )
        self.assertEqual(response.status, 400)
        self.assertIn("帧数不足", (await response.json())["detail"])
        self.assertFalse((self.store.root / "exports" / "short" / "final.mp4").exists())
        self.assertEqual(
            [p for p in (self.store.root / "exports" / "short").glob("*")] if (self.store.root / "exports" / "short").exists() else [],
            [],
        )


if __name__ == "__main__":
    unittest.main()
