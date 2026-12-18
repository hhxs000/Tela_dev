import json
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

from backend.media_cli import MediaCLI
from backend.scene_document import validate_scene_document, validate_scene_shot


BLENDER = shutil.which("blender")


def demo_motion_scene():
    return validate_scene_document(
        {
            "version": 3,
            "objects": [
                {
                    "id": "ground", "name": "地面", "role": "environment", "shape": "box",
                    "center": [0, 0, -0.1], "size": [10, 8, 0.2], "yaw": 0, "color": "#8f9aa6",
                },
                {
                    "id": "hero", "name": "行人", "role": "mannequin", "shape": "mannequin",
                    "center": [-1, 0, 0.85], "size": [0.6, 0.45, 1.7], "yaw": 0, "color": "#7fb0d0",
                    "motion": {
                        "start": {"center": [-1, 0, 0.85], "yaw": 0},
                        "end": {"center": [1.5, 0.5, 0.85], "yaw": 45},
                        "easing": "linear",
                    },
                },
            ],
            "camera": {
                "lens_mm": 35,
                "start": {"position": [0, -9, 4], "target": [0, 0, 1]},
                "end": {"position": [0, -9, 4], "target": [0, 0, 1]},
                "motion": "static", "easing": "linear",
            },
        }
    )


@unittest.skipUnless(BLENDER and shutil.which("ffprobe") and shutil.which("ffmpeg"), "需要 Blender 与 FFmpeg")
class RealSceneMotionBlenderTests(unittest.TestCase):
    def test_character_motion_is_baked_to_first_and_last_frames(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            shot = validate_scene_shot({"seconds": 1, "fps": 24, "width": 480, "height": 270})
            files = MediaCLI(which_fn=shutil.which).render_scene_reference(demo_motion_scene(), shot, root, timeout=300.0)
            self.assertTrue(files["first"].is_file() and files["first"].stat().st_size > 0)
            self.assertTrue(files["last"].is_file() and files["last"].stat().st_size > 0)
            expr = (
                "import bpy, json\n"
                "scene=bpy.context.scene\n"
                "root=next(o for o in bpy.data.objects if o.type=='EMPTY' and o.name.startswith('MANNEQUIN_'))\n"
                "out={}\n"
                "for f in (1, scene.frame_end):\n"
                "    scene.frame_set(f)\n"
                "    bpy.context.view_layer.update()\n"
                "    p=root.matrix_world.translation\n"
                "    out[str(f)]=[round(p.x,4),round(p.y,4),round(p.z,4)]\n"
                "print('MOTION='+json.dumps(out)+';END='+str(scene.frame_end)+';ANIM='+str(bool(root.animation_data and root.animation_data.action)))\n"
            )
            probe = subprocess.run(
                [BLENDER, "-b", str(files["blend"]), "--disable-autoexec", "--python-exit-code", "1", "--python-expr", expr],
                capture_output=True, timeout=90,
            )
            text = (probe.stdout + probe.stderr).decode("utf8", "replace")
            self.assertEqual(probe.returncode, 0, text[-1000:])
            line = next(line for line in text.splitlines() if line.startswith("MOTION="))
            payload = json.loads(line.split("MOTION=", 1)[1].split(";END=", 1)[0])
            self.assertIn(";END=24;ANIM=True", line)
            self.assertEqual(payload["1"], [-1.0, 0.0, 0.85])
            self.assertEqual(payload["24"], [1.5, 0.5, 0.85])


if __name__ == "__main__":
    unittest.main()
