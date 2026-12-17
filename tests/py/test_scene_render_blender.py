import json
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

from backend.media_cli import MediaCLI
from backend.scene_document import validate_scene_document, validate_scene_shot


BLENDER = shutil.which("blender")


def demo_scene():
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
                },
                {
                    "id": "block",
                    "name": "左楼",
                    "role": "environment",
                    "shape": "box",
                    "center": [-3, 1, 1.5],
                    "size": [2, 3, 3],
                    "yaw": 0,
                    "color": "#b7826b",
                },
                {
                    "id": "hero",
                    "name": "人偶",
                    "role": "mannequin",
                    "shape": "mannequin",
                    "center": [1, -1, 0.85],
                    "size": [0.6, 0.45, 1.7],
                    "yaw": 20,
                    "color": "#7fb0d0",
                },
            ],
            "camera": {
                "lens_mm": 35,
                "start": {"position": [5, -9, 6], "target": [0, 0, 1]},
                "end": {"position": [3, -6, 4], "target": [0, 0, 1]},
                "motion": "push_in",
                "easing": "ease_in_out",
            },
        }
    )


@unittest.skipUnless(BLENDER and shutil.which("ffprobe") and shutil.which("ffmpeg"), "需要 Blender 与 FFmpeg")
class RealBlenderSceneTests(unittest.TestCase):
    def test_render_reference_and_reopen_blend(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            shot = validate_scene_shot({"seconds": 1, "fps": 24, "width": 480, "height": 270})
            cli = MediaCLI(which_fn=shutil.which)
            files = cli.render_scene_reference(demo_scene(), shot, root, timeout=300.0)
            for key in ("spec", "blend", "first", "last", "guide", "meta"):
                self.assertTrue(files[key].is_file(), key)
                self.assertGreater(files[key].stat().st_size, 0, key)
            info = cli.probe_video(files["guide"])
            self.assertEqual(info.width, 480)
            self.assertEqual(info.height, 270)
            self.assertAlmostEqual(info.fps, 24.0, places=2)
            self.assertAlmostEqual(info.duration, 1.0, delta=0.05)
            self.assertFalse(info.has_audio)
            self.assertEqual(cli.count_frames(files["guide"]), 24)
            meta = json.loads(files["meta"].read_text(encoding="utf8"))
            self.assertTrue(meta["blender"].startswith("5."))

            expr = (
                "import bpy; s=bpy.context.scene; "
                "print('NAMES='+','.join(o.name for o in bpy.data.objects)); "
                "print('CAM='+str(s.camera is not None)); "
                "print('MATS='+','.join(m.name for m in bpy.data.materials)); "
                "print('RES='+str((s.render.resolution_x,s.render.resolution_y))); "
                "print('RANGE='+str((s.frame_start,s.frame_end))); "
                "print('ANIM='+str(s.camera.animation_data is not None and bool(s.camera.animation_data.action))); "
                "print('ENGINE='+str(s.render.engine))"
            )
            probe = subprocess.run(
                [BLENDER, "-b", str(files["blend"]), "--disable-autoexec", "--python-exit-code", "1", "--python-expr", expr],
                capture_output=True,
                timeout=90,
            )
            text = (probe.stdout + probe.stderr).decode("utf8", "replace")
            self.assertEqual(probe.returncode, 0, text[-500:])
            self.assertIn("CAM=True", text)
            self.assertIn("ANIM=True", text)
            self.assertIn("RES=(480, 270)", text)
            self.assertIn("RANGE=(1, 24)", text)
            self.assertIn("ENV_", text)
            self.assertIn("MANNEQUIN_", text)
            self.assertIn("MAT_8f9aa6", text)


if __name__ == "__main__":
    unittest.main()
