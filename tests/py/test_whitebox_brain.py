from __future__ import annotations

import base64
import io
import json
import tempfile
import unittest
from pathlib import Path

from PIL import Image

from backend.whitebox_brain import (
    WhiteboxBrain,
    WhiteboxBrainError,
    author_from_text,
    image_data_url,
    parse_json_object,
    review_from_text,
)


def _completion(content: str) -> bytes:
    return json.dumps(
        {"model": "deepseek-flash", "choices": [{"message": {"content": content}}]}, ensure_ascii=False
    ).encode("utf8")


class WhiteboxBrainTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.image = self.root / "ref.png"
        Image.new("RGB", (40, 30), (180, 30, 30)).save(self.image)
        self.calls: list[dict] = []

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def brain(self, content: str, *, status: int = 200, raw: bytes | None = None) -> WhiteboxBrain:
        def request(url, payload, headers, timeout):
            self.calls.append({"url": url, "payload": payload, "headers": headers, "timeout": timeout})
            return status, raw if raw is not None else _completion(content)

        return WhiteboxBrain(
            "https://brain.example/v1",
            "deepseek-flash",
            "secret-key-123",
            request_fn=request,
            timeout=17.0,
        )

    def test_author_builds_multimodal_json_request(self) -> None:
        answer = json.dumps(
            {"summary": "一间有床的卧室", "script": "```python\nimport bpy\n# OLD_SCRIPT_MARKER\n```"},
            ensure_ascii=False,
        )
        brain = self.brain("```json\n" + answer + "\n```")
        result = brain.author(
            "一位女性从卧室门口走到床边停下，镜头缓慢推近",
            reference_paths=[self.image],
            width=960,
            height=544,
            fps=24,
            seconds=5.0,
            frames=120,
        )
        self.assertEqual(result["summary"], "一间有床的卧室")
        self.assertIn("import bpy", result["script"])
        self.assertNotIn("```", result["script"])
        call = self.calls[0]
        self.assertEqual(call["url"], "https://brain.example/v1/chat/completions")
        self.assertEqual(call["headers"]["Authorization"], "Bearer secret-key-123")
        self.assertEqual(call["payload"]["model"], "deepseek-flash")
        self.assertEqual(call["payload"]["max_tokens"], 65536)
        self.assertFalse(call["payload"]["stream"])
        # First authors get normal reasoning; only revisions/reviews are capped.
        self.assertNotIn("thinking", call["payload"])
        self.assertEqual(call["timeout"], 17.0)
        user = call["payload"]["messages"][-1]["content"]
        self.assertIsInstance(user, list)
        self.assertIn("一位女性从卧室门口走到床边停下", user[0]["text"])
        self.assertEqual(user[1]["type"], "image_url")
        self.assertTrue(user[1]["image_url"]["url"].startswith("data:image/jpeg;base64,"))
        self.assertIn("960", json.dumps(call["payload"]["messages"], ensure_ascii=False))

    def test_revision_includes_previous_program_and_feedback(self) -> None:
        brain = self.brain(json.dumps({"summary": "修正版", "script": "import bpy\npass"}))
        brain.author(
            "卧室",
            reference_paths=[],
            width=960,
            height=544,
            fps=24,
            seconds=5,
            frames=120,
            previous_script="PREVIOUS_PROGRAM_XYZ",
            feedback="床的位置悬空，请落地",
            previous_images=[self.image],
        )
        serialized = json.dumps(self.calls[0]["payload"], ensure_ascii=False)
        self.assertIn("PREVIOUS_PROGRAM_XYZ", serialized)
        self.assertIn("床的位置悬空，请落地", serialized)
        self.assertEqual(self.calls[0]["payload"]["reasoning_effort"], "low")
        self.assertEqual(self.calls[0]["payload"]["messages"][-1]["content"][1]["type"], "image_url")

    def test_review_reads_images_and_normalizes_result(self) -> None:
        review = {
            "verdict": "revise",
            "summary": "床可辨认但人物悬空",
            "issues": ["人物脚底离开地面"],
            "revision_instruction": "把人物整体下移到地面",
        }
        brain = self.brain(json.dumps(review, ensure_ascii=False))
        result = brain.review("卧室", images=[self.image, self.image, self.image], summary="初版")
        self.assertEqual(result["verdict"], "revise")
        self.assertEqual(result["issues"], ["人物脚底离开地面"])
        content = self.calls[0]["payload"]["messages"][-1]["content"]
        self.assertEqual([item["type"] for item in content], ["text", "image_url", "image_url", "image_url"])
        self.assertIn("真实渲染", content[0]["text"])

    def test_parse_errors_and_redaction(self) -> None:
        with self.assertRaises(WhiteboxBrainError):
            brain = self.brain("", raw=b'{"choices":[{"message":{"content":""}}]}')
            brain.author("x", reference_paths=[], width=1, height=1, fps=24, seconds=5, frames=120)
        with self.assertRaises(WhiteboxBrainError):
            self.brain("", status=500, raw=b"upstream failed secret-key-123").review("x", images=[])
        with self.assertRaises(ValueError):
            author_from_text("not json")
        with self.assertRaises(ValueError):
            author_from_text(json.dumps({"summary": "no code"}))
        with self.assertRaises(ValueError):
            review_from_text(json.dumps({"verdict": "maybe"}))
        self.assertEqual(parse_json_object("ab {" + '"x": 1' + "} cd"), {"x": 1})

    def test_image_data_url_is_resized_jpeg(self) -> None:
        big = self.root / "big.png"
        Image.new("RGBA", (2400, 1200), (10, 20, 30, 128)).save(big)
        text = image_data_url(big)
        prefix, encoded = text.split(",", 1)
        self.assertEqual(prefix, "data:image/jpeg;base64")
        decoded = Image.open(io.BytesIO(base64.b64decode(encoded)))
        self.assertEqual(decoded.format, "JPEG")
        self.assertLessEqual(max(decoded.size), 1024)

    def test_from_tela_dir_describes_without_leaking_key(self) -> None:
        tela = self.root / "Tela"
        tela.mkdir()
        (tela / "studio_config.json").write_text(
            json.dumps({"llm_api_base": "https://brain.example", "llm_model": "deepseek-flash", "llm_api_key": "topsecret"}),
            encoding="utf8",
        )
        brain = WhiteboxBrain.from_tela_dir(tela)
        self.assertTrue(brain.available)
        described = brain.describe()
        self.assertEqual(described["model"], "deepseek-flash")
        self.assertTrue(described["hasKey"])
        self.assertNotIn("topsecret", json.dumps(described))

        missing = WhiteboxBrain.from_tela_dir(self.root / "other")
        self.assertFalse(missing.available)
        with self.assertRaises(WhiteboxBrainError):
            missing.author("x", reference_paths=[], width=1, height=1, fps=24, seconds=5, frames=120)


if __name__ == "__main__":
    unittest.main()
