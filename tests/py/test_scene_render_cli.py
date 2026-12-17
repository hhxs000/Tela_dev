import json
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace

from backend.media_cli import MediaCLI
from backend.scene_document import validate_scene_document


def document():
    return validate_scene_document(
        {
            "version": 2,
            "objects": [
                {
                    "id": "ground",
                    "name": "地面",
                    "role": "environment",
                    "shape": "box",
                    "center": [0, 0, -0.1],
                    "size": [10, 8, 0.2],
                    "yaw": 0,
                    "color": "#8f9aa6",
                }
            ],
            "camera": {
                "lens_mm": 35,
                "start": {"position": [5, -9, 6], "target": [0, 0, 1]},
                "end": {"position": [4, -7, 5], "target": [0, 0, 1]},
                "motion": "push_in",
                "easing": "linear",
            },
        }
    )


SHOT = {"seconds": 1.0, "fps": 24, "width": 480, "height": 270, "frames": 24}


class SceneRenderCliTests(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.root = Path(self._tmp.name)
        self.calls = []
        self.mode = "ok"

    def tearDown(self):
        self._tmp.cleanup()

    def runner(self, args, timeout=60.0):
        self.calls.append([str(a) for a in args])
        if "--version" in args:
            return SimpleNamespace(returncode=0, stdout=b"Blender 5.3.1\n", stderr=b"")
        spec = Path(args[-1])
        if self.mode == "fail":
            return SimpleNamespace(returncode=1, stdout=b"", stderr=b"boom")
        stem = spec.stem
        (spec.parent / f"{stem}.blend").write_bytes(b"blend-data")
        if self.mode != "missing":
            (spec.parent / f"{stem}_first.png").write_bytes(b"png")
            (spec.parent / f"{stem}_last.png").write_bytes(b"png")
            (spec.parent / f"{stem}_guide.mp4").write_bytes(b"mp4")
        return SimpleNamespace(returncode=0, stdout=b"", stderr=b"")

    def cli(self):
        return MediaCLI(
            runner=self.runner,
            which_fn=lambda name: "C:/blender.exe" if name == "blender" else None,
        )

    def test_render_scene_reference_outputs_all_files_and_safe_flags(self):
        files = self.cli().render_scene_reference(document(), SHOT, self.root)
        self.assertEqual(set(files), {"spec", "blend", "first", "last", "guide", "meta"})
        self.assertTrue(all(p.is_file() and p.stat().st_size > 0 for p in files.values()))
        render_call = next(c for c in self.calls if "--version" not in c)
        for flag in ("--factory-startup", "--disable-autoexec", "--python-exit-code"):
            self.assertIn(flag, render_call)
        payload = json.loads(files["spec"].read_text(encoding="utf8"))
        self.assertEqual(payload["shot"]["fps"], 24)
        self.assertEqual(payload["objects"][0]["id"], "ground")
        meta = json.loads(files["meta"].read_text(encoding="utf8"))
        self.assertEqual(meta["shot"]["frames"], 24)
        self.assertEqual(meta["blender"], "5.3.1")

    def test_render_failure_and_missing_output_clean_own_files(self):
        for mode, message in (("fail", "处理失败"), ("missing", "未生成完整场景")):
            self.mode = mode
            before = set(self.root.glob("scene_*"))
            with self.assertRaisesRegex(ValueError, message):
                self.cli().render_scene_reference(document(), SHOT, self.root)
            self.assertEqual(set(self.root.glob("scene_*")), before, f"{mode} 清理半成品")

    def test_build_scene_document_writes_blend_without_rendering(self):
        path = self.cli().build_scene_document(document(), self.root)
        self.assertTrue(path.is_file())
        render_call = next(c for c in self.calls if "--version" not in c)
        self.assertIn("--disable-autoexec", render_call)
        self.assertEqual(len(list(self.root.glob("scene_*.json"))), 1)

    def test_missing_blender_is_explicit(self):
        cli = MediaCLI(runner=self.runner, which_fn=lambda name: None)
        with self.assertRaisesRegex(ValueError, "未找到 Blender"):
            cli.render_scene_reference(document(), SHOT, self.root)


if __name__ == "__main__":
    unittest.main()
