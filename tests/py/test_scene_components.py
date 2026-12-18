import copy
import json
import unittest
from pathlib import Path

from backend.scene_components import (
    SCENE_COMPONENTS,
    default_component_size,
    normalize_scene_component,
)
from backend.scene_document import validate_scene_document


REPO = Path(__file__).resolve().parents[2]


def fixture():
    return json.loads((REPO / "tests" / "fixtures" / "scene-components.json").read_text(encoding="utf8"))


def base_doc():
    return {
        "version": 3,
        "objects": [
            {
                "id": "ground", "name": "地面", "role": "environment", "shape": "box",
                "center": [0, 0, -0.1], "size": [10, 8, 0.2], "yaw": 0, "color": "#8f9aa6",
            },
            {
                "id": "lamp", "name": "路灯", "role": "prop", "shape": "component",
                "component": {"type": "streetlamp"}, "center": [2, 1, 2.25],
                "size": [1.1, 0.4, 4.5], "yaw": 0, "color": "#c9a76a",
            },
        ],
        "camera": {
            "lens_mm": 35,
            "start": {"position": [5, -9, 6], "target": [0, 0, 1]},
            "end": {"position": [4, -7, 5], "target": [0, 0, 1]},
            "motion": "push_in", "easing": "ease_in_out",
        },
    }


class SceneComponentTests(unittest.TestCase):
    def test_catalog_matches_shared_fixture(self):
        data = fixture()
        expected = data["components"]
        self.assertEqual(list(SCENE_COMPONENTS), [item["id"] for item in expected])
        for item in expected:
            definition = SCENE_COMPONENTS[item["id"]]
            self.assertEqual(definition["default_size"], item["defaultSize"])
            defaults = {key: spec["default"] for key, spec in definition["params"].items()}
            self.assertEqual(defaults, item["defaultParams"])
            self.assertEqual(default_component_size(item["id"]), item["defaultSize"])

    def test_normalize_defaults_and_rejects_bad_params(self):
        out = normalize_scene_component({"type": "stairs"})
        self.assertEqual(out["params"], {"steps": 6})
        self.assertEqual(normalize_scene_component({"type": "stairs", "params": {"steps": 12}})["params"]["steps"], 12)
        for bad in (
            {"type": "unknown"},
            {"type": "stairs", "params": {"steps": 2}},
            {"type": "stairs", "params": {"steps": 13}},
            {"type": "stairs", "params": {"steps": 3.5}},
            {"type": "stairs", "params": {"steps": True}},
            {"type": "stairs", "params": {"nope": 1}},
            {"type": "tree", "params": {"crown": "flat"}},
            {"type": "door", "params": []},
        ):
            with self.subTest(bad=bad):
                with self.assertRaises(ValueError):
                    normalize_scene_component(bad)

    def test_scene_document_validates_and_normalizes_component(self):
        out = validate_scene_document(copy.deepcopy(base_doc()))
        self.assertEqual(out["objects"][1]["component"], {"type": "streetlamp", "params": {}})
        bad = copy.deepcopy(base_doc())
        bad["objects"][1]["component"] = {"type": "nope"}
        with self.assertRaisesRegex(ValueError, "场景数据无效"):
            validate_scene_document(bad)
        bad = copy.deepcopy(base_doc())
        bad["objects"][1]["component"] = {"type": "streetlamp", "params": {"x": 1}}
        with self.assertRaisesRegex(ValueError, "场景数据无效"):
            validate_scene_document(bad)
        bad = copy.deepcopy(base_doc())
        bad["objects"][1].pop("component")
        with self.assertRaisesRegex(ValueError, "场景数据无效"):
            validate_scene_document(bad)


if __name__ == "__main__":
    unittest.main()
