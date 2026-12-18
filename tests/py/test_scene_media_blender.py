import json
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

from PIL import Image

from backend.media_cli import MediaCLI
from backend.scene_document import validate_scene_document, validate_scene_shot


BLENDER = shutil.which("blender")


def solid_png(path, color, size=(320, 180)):
    Image.new("RGB", size, color).save(path)


def scene_with_media(scene_img, char_img):
    return {
        "version": 3,
        "objects": [
            {
                "id": "ground", "name": "地面", "role": "environment", "shape": "box",
                "center": [0, 0, -0.1], "size": [10, 8, 0.2], "yaw": 0, "color": "#8f9aa6",
            },
            {
                "id": "hero", "name": "立牌", "role": "mannequin", "shape": "billboard",
                "center": [0, 0, 0.85], "size": [0.8, 0.05, 1.7], "yaw": 0,
                "color": "#7fb0d0", "imageRef": "char",
            },
        ],
        "references": [
            {"id": "scene", "kind": "scene", "label": "场景图", "fileNodeId": "f1", "sendToVideo": False},
            {"id": "char", "kind": "character", "label": "主角", "fileNodeId": "f2", "sendToVideo": True},
        ],
        "backplate": {"refId": "scene"},
        "camera": {
            "lens_mm": 35,
            "start": {"position": [4, -8, 4], "target": [0, 0, 1]},
            "end": {"position": [4, -8, 4], "target": [0, 0, 1]},
            "motion": "static", "easing": "linear",
        },
    }


@unittest.skipUnless(BLENDER and shutil.which("ffprobe") and shutil.which("ffmpeg"), "需要 Blender 与 FFmpeg")
class RealSceneMediaBlenderTests(unittest.TestCase):
    def test_backplate_and_billboard_render_and_reopen(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            scene_img = root / "scene.png"
            char_img = root / "char.png"
            solid_png(scene_img, (220, 30, 30))
            solid_png(char_img, (20, 80, 230))
            doc = scene_with_media(scene_img, char_img)
            assets = {"scene": {"path": str(scene_img)}, "char": {"path": str(char_img)}}
            valid = validate_scene_document(doc, assets)
            payload = {**valid, "assets": {key: item["path"] for key, item in assets.items()}}
            shot = validate_scene_shot({"seconds": 1, "fps": 24, "width": 480, "height": 270})
            files = MediaCLI(which_fn=shutil.which).render_scene_reference(payload, shot, root, timeout=300.0)
            for key in ("blend", "first", "last", "guide"):
                self.assertTrue(files[key].is_file(), key)
                self.assertGreater(files[key].stat().st_size, 0, key)
            image = Image.open(files["first"]).convert("RGB")
            corner = image.getpixel((4, 4))
            self.assertGreater(corner[0], 150, corner)
            self.assertLess(corner[1], 100, corner)
            self.assertLess(corner[2], 100, corner)
            expr = (
                "import bpy; print('NAMES='+','.join(o.name for o in bpy.data.objects)); "
                "print('BILLBOARD='+str(any(o.name.startswith('MANNEQUIN_') and o.type=='MESH' for o in bpy.data.objects))); "
                "print('BACKPLATE='+str(any(o.name=='BACKPLATE_Image' for o in bpy.data.objects))); "
                "print('MATS='+','.join(m.name for m in bpy.data.materials))"
            )
            probe = subprocess.run(
                [BLENDER, "-b", str(files["blend"]), "--disable-autoexec", "--python-exit-code", "1", "--python-expr", expr],
                capture_output=True, timeout=90,
            )
            text = (probe.stdout + probe.stderr).decode("utf8", "replace")
            self.assertEqual(probe.returncode, 0, text[-500:])
            self.assertIn("BACKPLATE=True", text)
            self.assertIn("BILLBOARD=True", text)
            self.assertIn("MAT_BACKPLATE_", text)


if __name__ == "__main__":
    unittest.main()
