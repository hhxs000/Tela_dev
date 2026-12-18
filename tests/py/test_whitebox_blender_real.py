from __future__ import annotations

import json
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

from backend.whitebox_blender import BlenderWorker

BLENDER = shutil.which("blender")
FFPROBE = shutil.which("ffprobe")


@unittest.skipUnless(BLENDER and FFPROBE, "Blender/ffprobe not on PATH")
class WhiteboxBlenderRealTests(unittest.TestCase):
    def test_real_build_render_and_reopen_contract(self) -> None:
        script = """
import bpy
import math
from mathutils import Vector

# Ground, wall, bed-like object, and a tiny mannequin.
bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 0, -0.05))
ground = bpy.context.object; ground.name = 'Ground'; ground.scale = (5, 5, 0.1)
bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 2.5, 1.3))
wall = bpy.context.object; wall.name = 'Wall_Back'; wall.scale = (5, 0.12, 2.6)
bpy.ops.mesh.primitive_cube_add(size=1, location=(-0.6, 0.5, 0.35))
bed = bpy.context.object; bed.name = 'Bed_Mattress'; bed.scale = (1.8, 2.2, 0.5)
bpy.ops.mesh.primitive_cylinder_add(vertices=16, radius=0.18, depth=1.55, location=(1.1, -0.4, 0.8))
body = bpy.context.object; body.name = 'Character_1_Body'
bpy.ops.mesh.primitive_uv_sphere_add(segments=16, ring_count=8, radius=0.19, location=(1.1, -0.4, 1.68))
head = bpy.context.object; head.name = 'Character_1_Head'

bpy.ops.object.camera_add(location=(4.8, -5.6, 3.2))
cam = bpy.context.object; cam.name = 'CAM_Whitebox'
target = Vector((0, 0.3, 0.8))
cam.rotation_euler = (target - cam.location).to_track_quat('-Z', 'Y').to_euler()
cam.data.lens = 38
bpy.context.scene.camera = cam
cam.keyframe_insert(data_path='location', frame=1)
cam.location = Vector((3.0, -3.6, 2.2))
cam.rotation_euler = (target - cam.location).to_track_quat('-Z', 'Y').to_euler()
cam.keyframe_insert(data_path='location', frame=24)
bpy.context.scene.frame_start = 1
bpy.context.scene.frame_end = 24
bpy.context.scene.render.fps = 24
bpy.context.scene.render.fps_base = 1.0
"""
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        work = Path(tmp.name) / "attempt-01"
        work.mkdir()
        spec = {"width": 320, "height": 180, "fps": 24, "seconds": 1.0, "frames": 24}
        worker = BlenderWorker()
        built = worker.build_from_script(script, work, spec, timeout=90)
        self.assertEqual(built["blend"], "scene.blend")
        self.assertTrue((work / built["blend"]).is_file())
        result = worker.render(work / built["blend"], work, spec, timeout=180)
        self.assertEqual(result["width"], 320)
        self.assertEqual(result["height"], 180)
        self.assertEqual(result["fps"], 24.0)
        self.assertEqual(result["frames"], 24)
        self.assertEqual(result["engine"], "BLENDER_WORKBENCH")
        self.assertFalse(result["hasAudio"])
        self.assertGreater((work / result["first"]).stat().st_size, 400)
        self.assertGreater((work / result["last"]).stat().st_size, 400)
        self.assertNotEqual((work / result["first"]).read_bytes(), (work / result["last"]).read_bytes())
        meta = json.loads((work / result["meta"]).read_text("utf8"))
        self.assertGreaterEqual(meta["meshCount"], 3)
        self.assertEqual(meta["fps"], 24)
        self.assertEqual(meta["frames"], 24)
        # Reopen with a fresh factory Blender: the saved file still has the
        # camera, animation, fps/frame range and our whitebox engine settings.
        probe = (
            "import bpy,json; s=bpy.context.scene; s.frame_set(24); "
            "print('WB_REOPEN='+json.dumps({'camera':bool(s.camera),'fps':s.render.fps,"
            "'end':s.frame_end,'engine':s.render.engine,'meshes':sum(o.type=='MESH' for o in s.objects),"
            "'motion':tuple(round(v,3) for v in bpy.data.objects['CAM_Whitebox'].location)}))"
        )
        reopened = subprocess.run(
            [BLENDER, "-b", str(work / result["blend"]), "--factory-startup", "--disable-autoexec",
             "--python-expr", probe],
            capture_output=True, timeout=90,
        )
        self.assertEqual(reopened.returncode, 0, reopened.stderr.decode("utf8", "replace")[-500:])
        text = reopened.stdout.decode("utf8", "replace")
        line = next(line for line in text.splitlines() if line.startswith("WB_REOPEN="))
        reopened_info = json.loads(line.split("=", 1)[1])
        self.assertTrue(reopened_info["camera"])
        self.assertEqual(reopened_info["fps"], 24)
        self.assertEqual(reopened_info["end"], 24)
        self.assertEqual(reopened_info["engine"], "BLENDER_WORKBENCH")
        self.assertGreaterEqual(reopened_info["meshes"], 3)
        self.assertNotEqual(reopened_info["motion"], [4.8, -5.6, 3.2])


if __name__ == "__main__":
    unittest.main()
