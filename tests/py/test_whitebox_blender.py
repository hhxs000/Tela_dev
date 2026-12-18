from __future__ import annotations

import json
import subprocess
import tempfile
import threading
import unittest
from pathlib import Path

from PIL import Image, ImageDraw

from backend.whitebox_blender import (
    BlenderWorker,
    WhiteboxBlenderError,
    probe_video_info,
)


def _image(path: Path, size: tuple[int, int]) -> None:
    image = Image.new("RGB", size, (120, 120, 120))
    draw = ImageDraw.Draw(image)
    draw.rectangle((8, 8, size[0] - 8, size[1] - 8), outline=(230, 230, 230), width=3)
    draw.line((12, 12, size[0] - 12, size[1] - 12), fill=(30, 30, 30), width=4)
    image.save(path)


class FakeCompleted:
    def __init__(self, returncode: int = 0, stdout: bytes = b"", stderr: bytes = b"") -> None:
        self.returncode = returncode
        self.stdout = stdout
        self.stderr = stderr


class BlenderWorkerTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.work = Path(self.tmp.name) / "attempt-01"
        self.work.mkdir()
        self.spec = {"width": 480, "height": 270, "fps": 24, "seconds": 1.0, "frames": 24}
        self.calls: list[dict] = []

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def test_build_uses_safe_flags_wrapper_and_log(self) -> None:
        def run(args, *, cwd, timeout, cancel_event):
            self.calls.append({"args": args, "cwd": Path(cwd), "timeout": timeout})
            wrapper = Path(args[args.index("--python") + 1])
            wrapper_text = wrapper.read_text("utf8")
            self.assertIn("read_factory_settings", wrapper_text)
            self.assertIn("script.py", wrapper_text)
            (Path(cwd) / "scene.blend").write_bytes(b"BLEND")
            return FakeCompleted(0, b"built ok", b"warning")

        worker = BlenderWorker(blender_exe="blender", run_fn=run)
        result = worker.build_from_script("import bpy\n# marker\n", self.work, self.spec, timeout=12.5)
        self.assertEqual(result, {"blend": "scene.blend", "log": "logs/build.log"})
        self.assertEqual((self.work / "script.py").read_text("utf8"), "import bpy\n# marker\n")
        args = [str(x) for x in self.calls[0]["args"]]
        self.assertEqual(args[0], "blender")
        for flag in ("-b", "--factory-startup", "--disable-autoexec", "--python-exit-code", "1", "--python"):
            self.assertIn(flag, args)
        self.assertEqual(self.calls[0]["timeout"], 12.5)
        self.assertIn("built ok", (self.work / "logs" / "build.log").read_text("utf8"))

    def test_build_failure_keeps_log_and_mentions_tail(self) -> None:
        def run(args, *, cwd, timeout, cancel_event):
            return FakeCompleted(1, b"", b"Traceback: broken geometry")

        worker = BlenderWorker(blender_exe="blender", run_fn=run)
        with self.assertRaises(WhiteboxBlenderError) as raised:
            worker.build_from_script("raise RuntimeError('x')", self.work, self.spec)
        self.assertIn("broken geometry", str(raised.exception))
        self.assertIn("broken geometry", (self.work / "logs" / "build.log").read_text("utf8"))
        self.assertFalse((self.work / "scene.blend").exists())

    def test_build_cancel_before_launch_does_not_call_runner(self) -> None:
        called: list[int] = []

        def run(args, **kwargs):
            called.append(1)
            return FakeCompleted()

        cancel = threading.Event()
        cancel.set()
        worker = BlenderWorker(blender_exe="blender", run_fn=run)
        with self.assertRaises(WhiteboxBlenderError) as raised:
            worker.build_from_script("import bpy", self.work, self.spec, cancel_event=cancel)
        self.assertIn("取消", str(raised.exception))
        self.assertEqual(called, [])

    def _write_render_outputs(self, root: Path, spec: dict, *, meta_overrides: dict | None = None) -> None:
        renders = root / "renders"
        renders.mkdir(parents=True, exist_ok=True)
        for name in ("first.png", "mid.png", "last.png"):
            _image(renders / name, (spec["width"], spec["height"]))
        (renders / "guide.mp4").write_bytes(b"fake mp4")
        info = {
            "engine": "BLENDER_WORKBENCH",
            "camera": "CAM_Whitebox",
            "meshCount": 3,
            "width": spec["width"],
            "height": spec["height"],
            "fps": spec["fps"],
            "frames": spec["frames"],
            "seconds": spec["seconds"],
            "blenderVersion": "5.3.1",
        }
        info.update(meta_overrides or {})
        (renders / "render.json").write_text(json.dumps(info), encoding="utf8")

    def test_render_checks_real_files_and_probe(self) -> None:
        blend = self.work / "scene.blend"
        blend.write_bytes(b"BLEND")
        probed: list[Path] = []

        def run(args, *, cwd, timeout, cancel_event):
            self.calls.append({"args": [str(x) for x in args], "cwd": Path(cwd), "timeout": timeout})
            cfg = json.loads(Path(args[-1]).read_text("utf8"))
            self._write_render_outputs(Path(cfg["outDir"]), cfg["spec"])
            return FakeCompleted(0, b"rendered", b"")

        def probe(path):
            probed.append(Path(path))
            return {
                "codec_name": "h264",
                "width": 480,
                "height": 270,
                "r_frame_rate": 24.0,
                "nb_frames": 24,
                "duration": 1.0,
                "has_audio": False,
            }

        worker = BlenderWorker(blender_exe="blender", run_fn=run, probe_fn=probe)
        result = worker.render(blend, self.work, self.spec, timeout=40)
        self.assertEqual(result["first"], "renders/first.png")
        self.assertEqual(result["last"], "renders/last.png")
        self.assertEqual(result["mid"], "renders/mid.png")
        self.assertEqual(result["guide"], "renders/guide.mp4")
        self.assertEqual(result["meta"], "renders/render.json")
        self.assertEqual(result["blend"], "scene.blend")
        self.assertEqual(result["width"], 480)
        self.assertEqual(result["frames"], 24)
        self.assertEqual(result["engine"], "BLENDER_WORKBENCH")
        self.assertEqual(probed, [self.work / "renders" / "guide.mp4"])
        args = self.calls[0]["args"]
        self.assertIn("whitebox_render.py", " ".join(args))
        self.assertIn("--disable-autoexec", args)

    def test_render_rejects_bad_probe_black_images_and_missing_camera_meta(self) -> None:
        blend = self.work / "scene.blend"
        blend.write_bytes(b"BLEND")
        base_probe = {
            "codec_name": "h264",
            "width": 480,
            "height": 270,
            "r_frame_rate": 24.0,
            "nb_frames": 24,
            "duration": 1.0,
            "has_audio": False,
        }

        def run_bad(args, *, cwd, timeout, cancel_event):
            cfg = json.loads(Path(args[-1]).read_text("utf8"))
            self._write_render_outputs(Path(cfg["outDir"]), cfg["spec"])
            return FakeCompleted(0)

        # A wrong duration must be rejected rather than passed to the video model.
        bad_probe = {**base_probe, "duration": 5.0, "nb_frames": 120}
        worker = BlenderWorker(blender_exe="blender", run_fn=run_bad, probe_fn=lambda p: bad_probe)
        with self.assertRaises(WhiteboxBlenderError):
            worker.render(blend, self.work, self.spec)

        # Audio is also a hard failure for this silent guide.
        worker = BlenderWorker(
            blender_exe="blender", run_fn=run_bad, probe_fn=lambda p: {**base_probe, "has_audio": True}
        )
        with self.assertRaises(WhiteboxBlenderError):
            worker.render(blend, self.work, self.spec)

        # A black frame must not be accepted as a whitebox preview.
        def run_black(args, *, cwd, timeout, cancel_event):
            cfg = json.loads(Path(args[-1]).read_text("utf8"))
            root = Path(cfg["outDir"])
            self._write_render_outputs(root, cfg["spec"])
            for name in ("first.png", "mid.png", "last.png"):
                Image.new("RGB", (480, 270), (0, 0, 0)).save(root / "renders" / name)
            return FakeCompleted(0)

        worker = BlenderWorker(blender_exe="blender", run_fn=run_black, probe_fn=lambda p: base_probe)
        with self.assertRaises(WhiteboxBlenderError):
            worker.render(blend, self.work, self.spec)

        def run_no_mesh(args, *, cwd, timeout, cancel_event):
            cfg = json.loads(Path(args[-1]).read_text("utf8"))
            self._write_render_outputs(Path(cfg["outDir"]), cfg["spec"], meta_overrides={"meshCount": 0})
            return FakeCompleted(0)

        worker = BlenderWorker(blender_exe="blender", run_fn=run_no_mesh, probe_fn=lambda p: base_probe)
        with self.assertRaises(WhiteboxBlenderError):
            worker.render(blend, self.work, self.spec)

    def test_available_reads_real_path_and_missing_is_false(self) -> None:
        self.assertFalse(BlenderWorker(blender_exe="").available)
        self.assertTrue(BlenderWorker(blender_exe="blender").available)

    def test_probe_video_info_parses_ffprobe_json(self) -> None:
        info = {
            "streams": [
                {"codec_type": "video", "codec_name": "h264", "width": 480, "height": 270,
                 "r_frame_rate": "24/1", "avg_frame_rate": "24/1", "nb_frames": "24", "duration": "1.0"},
            ],
            "format": {"duration": "1.0"},
        }

        def run(args, **kwargs):
            return subprocess.CompletedProcess(args, 0, json.dumps(info).encode(), b"")

        result = probe_video_info(Path("x.mp4"), run_fn=run)
        self.assertEqual(result["width"], 480)
        self.assertEqual(result["fps"], 24.0)
        self.assertEqual(result["nb_frames"], 24)
        self.assertFalse(result["has_audio"])
        self.assertEqual(result["codec_name"], "h264")


if __name__ == "__main__":
    unittest.main()
