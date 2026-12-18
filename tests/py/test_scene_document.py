import copy
import unittest

from backend.scene_document import validate_scene_document, validate_scene_shot


def valid_doc():
    return {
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
                "id": "hero",
                "name": "人偶",
                "role": "mannequin",
                "shape": "mannequin",
                "center": [0, 0, 0.85],
                "size": [0.6, 0.45, 1.7],
                "yaw": 15,
                "color": "#7fb0d0",
            },
        ],
        "camera": {
            "lens_mm": 35,
            "start": {"position": [5, -9, 6], "target": [0, 0, 1]},
            "end": {"position": [4, -7, 5], "target": [0, 0, 1]},
            "motion": "push_in",
            "easing": "ease_in_out",
        },
    }


class SceneDocumentTests(unittest.TestCase):
    def test_valid_document_normalizes_hex_color(self):
        doc = copy.deepcopy(valid_doc())
        doc["objects"][0]["color"] = "#8F9AA6"
        out = validate_scene_document(doc)
        self.assertEqual(out["objects"][0]["color"], "#8f9aa6")
        self.assertEqual(out["version"], 3)
        self.assertNotIn("shot", out)

    def test_v3_document_and_unknown_version(self):
        doc = copy.deepcopy(valid_doc())
        doc["version"] = 3
        out = validate_scene_document(doc)
        self.assertEqual(out["version"], 3)
        self.assertEqual(out["objects"][0]["id"], "ground")
        for bad_version in (1, 4, "3", True):
            bad = copy.deepcopy(doc)
            bad["version"] = bad_version
            with self.subTest(version=bad_version):
                with self.assertRaisesRegex(ValueError, "场景数据无效"):
                    validate_scene_document(bad)

    def test_rejects_bool_nan_duplicate_and_bad_size(self):
        cases = []
        d = copy.deepcopy(valid_doc())
        d["objects"][0]["center"][0] = True
        cases.append(d)
        d = copy.deepcopy(valid_doc())
        d["objects"][0]["size"][0] = float("nan")
        cases.append(d)
        d = copy.deepcopy(valid_doc())
        d["objects"][1]["id"] = d["objects"][0]["id"]
        cases.append(d)
        d = copy.deepcopy(valid_doc())
        d["objects"][0]["size"][2] = 0
        cases.append(d)
        d = copy.deepcopy(valid_doc())
        d["objects"][0]["role"] = "mannequin"
        cases.append(d)
        for value in cases:
            with self.subTest(value=value):
                with self.assertRaisesRegex(ValueError, "场景数据无效"):
                    validate_scene_document(value)

    def test_rejects_camera_with_position_equal_to_target(self):
        d = copy.deepcopy(valid_doc())
        d["camera"]["end"]["position"] = list(d["camera"]["end"]["target"])
        with self.assertRaises(ValueError):
            validate_scene_document(d)

    def test_references_are_validated(self):
        d = copy.deepcopy(valid_doc())
        d["references"] = [
            {"id": "ref_scene", "kind": "scene", "label": "场景图", "fileNodeId": "f1", "sendToVideo": False},
            {"id": "ref_char", "kind": "character", "label": "小林", "fileNodeId": "f2", "sendToVideo": True},
        ]
        out = validate_scene_document(d)
        self.assertEqual(len(out["references"]), 2)
        self.assertEqual(out["references"][1]["sendToVideo"], True)
        bad = copy.deepcopy(d)
        bad["references"][0]["kind"] = "poster"
        with self.assertRaisesRegex(ValueError, "场景数据无效"):
            validate_scene_document(bad)
        bad = copy.deepcopy(d)
        bad["references"][1]["fileNodeId"] = "f1"
        with self.assertRaisesRegex(ValueError, "场景数据无效"):
            validate_scene_document(bad)
        bad = copy.deepcopy(d)
        bad["references"][0].pop("sendToVideo")
        with self.assertRaisesRegex(ValueError, "场景数据无效"):
            validate_scene_document(bad)

    def test_backplate_billboard_and_assets(self):
        d = copy.deepcopy(valid_doc())
        d["references"] = [
            {"id": "ref_scene", "kind": "scene", "label": "场景图", "fileNodeId": "f1", "sendToVideo": False},
            {"id": "ref_char", "kind": "character", "label": "小林", "fileNodeId": "f2", "sendToVideo": True},
        ]
        d["backplate"] = {"refId": "ref_scene"}
        d["objects"].append(
            {
                "id": "bill", "name": "立牌", "role": "mannequin", "shape": "billboard",
                "center": [0, 0, 0.85], "size": [0.6, 0.05, 1.7], "yaw": 0,
                "color": "#7fb0d0", "imageRef": "ref_char",
            }
        )
        assets = {"ref_scene": {"path": "x.png"}, "ref_char": {"path": "y.png"}}
        out = validate_scene_document(d, assets)
        self.assertEqual(out["backplate"], {"refId": "ref_scene"})
        self.assertEqual(out["objects"][-1]["imageRef"], "ref_char")
        with self.assertRaisesRegex(ValueError, "场景数据无效"):
            validate_scene_document(d)
        with self.assertRaisesRegex(ValueError, "场景数据无效"):
            validate_scene_document(d, {"ref_scene": {"path": "x.png"}})
        bad = copy.deepcopy(d)
        bad["objects"][-1]["imageRef"] = "ref_scene"
        with self.assertRaisesRegex(ValueError, "场景数据无效"):
            validate_scene_document(bad, assets)
        bad = copy.deepcopy(d)
        bad["backplate"] = {"refId": "ref_char"}
        with self.assertRaisesRegex(ValueError, "场景数据无效"):
            validate_scene_document(bad, assets)

    def test_character_motion_is_limited_to_integer_characters_with_both_poses(self):
        d = copy.deepcopy(valid_doc())
        d["objects"][1]["motion"] = {
            "start": {"center": [-2, 0, 0.85], "yaw": 0},
            "end": {"center": [2, 0, 0.85], "yaw": 90},
            "easing": "ease_in_out",
        }
        out = validate_scene_document(d)
        self.assertEqual(out["objects"][1]["motion"]["end"]["yaw"], 90)
        bad = copy.deepcopy(d)
        bad["objects"][0]["motion"] = d["objects"][1]["motion"]
        with self.assertRaisesRegex(ValueError, "场景数据无效"):
            validate_scene_document(bad)
        bad = copy.deepcopy(d)
        del bad["objects"][1]["motion"]["end"]
        with self.assertRaisesRegex(ValueError, "场景数据无效"):
            validate_scene_document(bad)
        bad = copy.deepcopy(d)
        bad["objects"][1]["motion"]["easing"] = "spring"
        with self.assertRaisesRegex(ValueError, "场景数据无效"):
            validate_scene_document(bad)

    def test_shot_limits_and_frames(self):
        shot = validate_scene_shot({"seconds": 5, "fps": 24, "width": 540, "height": 960})
        self.assertEqual(shot["frames"], 120)
        for bad in (
            {"seconds": 5, "fps": 30, "width": 960, "height": 540},
            {"seconds": 5, "fps": 24, "width": 541, "height": 960},
            {"seconds": 31, "fps": 24, "width": 960, "height": 540},
            {"seconds": 0, "fps": 24, "width": 960, "height": 540},
        ):
            with self.subTest(shot=bad):
                with self.assertRaises(ValueError):
                    validate_scene_shot(bad)


if __name__ == "__main__":
    unittest.main()
