from __future__ import annotations

import json
import re
import tempfile
import unittest
from pathlib import Path

from backend.whitebox_store import WhiteboxStore


class WhiteboxStoreTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name) / "whitebox"
        self.store = WhiteboxStore(self.root)

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def test_asset_add_classifies_and_never_uses_raw_name_as_path(self) -> None:
        image = self.store.add_asset(r"..\evil 图.png", b"png-bytes")
        self.assertRegex(image["id"], r"^asset_[0-9a-f]{10}$")
        self.assertEqual(image["kind"], "image")
        self.assertEqual(image["bytes"], 9)
        self.assertTrue(image["sha256"])
        self.assertEqual(image["name"], "evil 图.png")
        self.assertNotIn("..", image["relPath"])
        self.assertTrue(self.store.asset_path(image["id"]).is_file())
        self.assertEqual(self.store.asset_path(image["id"]).read_bytes(), b"png-bytes")

        blend = self.store.add_asset("room.BLEND", b"blend-bytes")
        self.assertEqual(blend["kind"], "blend")
        self.assertTrue(self.store.asset_path(blend["id"]).is_file())

    def test_asset_rejects_empty_unknown_and_oversize(self) -> None:
        with self.assertRaises(ValueError):
            self.store.add_asset("empty.png", b"")
        with self.assertRaises(ValueError):
            self.store.add_asset("notes.txt", b"x")
        small = WhiteboxStore(self.root, max_asset_bytes=3)
        with self.assertRaises(ValueError):
            small.add_asset("big.png", b"1234")

    def test_job_roundtrip_listing_and_atomic_json(self) -> None:
        first = self.store.create_job({"description": "卧室"}, {"maxAttempts": 4})
        second = self.store.create_job({"description": "客厅"}, {"maxAttempts": 4})
        self.assertRegex(first["id"], r"^wb_[0-9a-f]{10}$")
        self.assertEqual(first["status"], "queued")
        self.assertEqual(first["attempts"], [])
        self.assertEqual(first["video"]["status"], "idle")
        self.assertEqual(first["createdAt"], first["updatedAt"])

        first["status"] = "running"
        first["stage"] = "author"
        saved = self.store.save(first)
        self.assertTrue(saved["updatedAt"] >= first["createdAt"])
        self.assertEqual(self.store.load(first["id"])["stage"], "author")
        self.assertEqual([j["id"] for j in self.store.list()], [second["id"], first["id"]])
        self.assertEqual(len(self.store.list(limit=1)), 1)

        job_dir = self.store.job_dir(first["id"])
        self.assertEqual(json.loads((job_dir / "job.json").read_text("utf8"))["id"], first["id"])
        self.assertFalse(list(job_dir.glob("*.tmp")))
        with self.assertRaises(ValueError):
            first["status"] = "invented"
            self.store.save(first)

    def test_recover_interrupted_marks_only_active_jobs_failed(self) -> None:
        active = self.store.create_job({"description": "进行中"}, {})
        done = self.store.create_job({"description": "已完成"}, {})
        done["status"] = "succeeded"
        self.store.save(done)
        reopened = WhiteboxStore(self.root)
        loaded = reopened.load(active["id"])
        self.assertEqual(loaded["status"], "failed")
        self.assertEqual(loaded["stage"], "interrupted")
        self.assertEqual(loaded["error"], "服务重启中断")
        self.assertTrue(loaded["events"])
        self.assertEqual(reopened.load(done["id"])["status"], "succeeded")

    def test_contained_file_resolution_and_delete_scope(self) -> None:
        job = self.store.create_job({"description": "x"}, {})
        attempt = self.store.job_dir(job["id"]) / "attempt-01"
        (attempt / "renders").mkdir(parents=True)
        image = attempt / "renders" / "first.png"
        image.write_bytes(b"png")
        self.assertEqual(self.store.resolve_file(job["id"], "attempt-01/renders/first.png"), image)
        for unsafe in ("../job.json", "attempt-01/../../job.json", "/abs/path.png", "C:/x.png", "attempt-01/./x"):
            with self.assertRaises(ValueError):
                self.store.resolve_file(job["id"], unsafe)

        other = self.store.create_job({"description": "y"}, {})
        self.store.delete(job["id"])
        self.assertFalse(self.store.job_dir(job["id"]).exists())
        self.assertTrue(self.store.job_dir(other["id"]).exists())
        with self.assertRaises(ValueError):
            self.store.load(job["id"])
        with self.assertRaises(ValueError):
            self.store.load("../outside")


if __name__ == "__main__":
    unittest.main()
