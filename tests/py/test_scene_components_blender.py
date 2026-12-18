import json
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

from backend.media_cli import MediaCLI
from backend.scene_document import validate_scene_document


BLENDER = shutil.which("blender")


def component_doc():
    return validate_scene_document(
        {
            "version": 3,
            "objects": [
                {
                    "id": "lamp", "name": "Lamp", "role": "prop", "shape": "component",
                    "component": {"type": "streetlamp"}, "center": [3, 1, 2.25],
                    "size": [1.1, 0.4, 4.5], "yaw": 0, "color": "#c9a76a",
                },
                {
                    "id": "tree", "name": "Tree", "role": "prop", "shape": "component",
                    "component": {"type": "tree", "params": {"crown": "tall"}},
                    "center": [-3, 1, 1.8], "size": [2.4, 2.4, 3.6], "yaw": 0, "color": "#7d9d86",
                },
                {
                    "id": "bench", "name": "Bench", "role": "prop", "shape": "component",
                    "component": {"type": "bench", "params": {"slats": 4}},
                    "center": [0, -2, 0.425], "size": [1.8, 0.55, 0.85], "yaw": 0, "color": "#c9a76a",
                },
            ],
            "camera": {
                "lens_mm": 35,
                "start": {"position": [6, -10, 6], "target": [0, 0, 1]},
                "end": {"position": [5, -8, 5], "target": [0, 0, 1]},
                "motion": "static", "easing": "ease_in_out",
            },
        }
    )


@unittest.skipUnless(BLENDER, "需要 Blender")
class RealBlenderComponentTests(unittest.TestCase):
    def test_three_components_expand_with_names_materials_and_bboxes(self):
        with tempfile.TemporaryDirectory() as tmp:
            blend = MediaCLI(which_fn=shutil.which).build_scene_document(component_doc(), Path(tmp))
            self.assertTrue(blend.is_file())
            expr = (
                "import bpy, json\n"
                "from mathutils import Vector\n"
                "out = {}\n"
                "for root in bpy.data.objects:\n"
                "    if root.type != 'EMPTY' or not root.children:\n"
                "        continue\n"
                "    pts = [o.matrix_world @ Vector(c) for o in root.children_recursive "
                "if o.type == 'MESH' for c in o.bound_box]\n"
                "    sizes = [max(p[i] for p in pts) - min(p[i] for p in pts) for i in range(3)]\n"
                "    out[root.name] = {'children': [o.name for o in root.children_recursive], "
                "'size': sizes, 'mats': sorted({m.name for o in root.children_recursive "
                "for m in o.data.materials if m})}\n"
                "print('COMPONENTS=' + json.dumps(out, ensure_ascii=True))\n"
            )
            probe = subprocess.run(
                [BLENDER, "-b", str(blend), "--disable-autoexec", "--python-exit-code", "1", "--python-expr", expr],
                capture_output=True, timeout=90,
            )
            text = (probe.stdout + probe.stderr).decode("utf8", "replace")
            self.assertEqual(probe.returncode, 0, text[-1000:])
            line = next(line for line in text.splitlines() if line.startswith("COMPONENTS="))
            data = json.loads(line.split("=", 1)[1])
            self.assertEqual(len(data), 3)
            lamp = data["PROP_01_Lamp"]
            tree = data["PROP_02_Tree"]
            bench = data["PROP_03_Bench"]
            self.assertTrue(any(name.endswith("_pole") for name in lamp["children"]))
            self.assertTrue(any(name.endswith("_crown") for name in tree["children"]))
            self.assertGreaterEqual(sum("_seat_slat_" in name for name in bench["children"]), 4)
            for item, expected in ((lamp, [1.1, 0.4, 4.5]), (tree, [2.4, 2.4, 3.6]), (bench, [1.8, 0.55, 0.85])):
                self.assertEqual(len(item["mats"]), 1)
                for actual, want in zip(item["size"], expected):
                    self.assertLess(abs(actual - want), 0.18, (item, actual, want))


if __name__ == "__main__":
    unittest.main()
