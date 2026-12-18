import base64
import io
import os
import subprocess
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from unittest import mock

from PIL import Image

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from backend.media_cli import MediaCLI, VideoInfo
from backend.media_workspace import (
    MediaWorkspace,
    PathSecurityError,
    ResourceNotFoundError,
    encode_jpeg_white,
    resolve_tela_dir,
)


def make_rgba_png(path: Path) -> None:
    """Create a 16x16 image with transparent corners and an opaque red center."""
    img = Image.new("RGBA", (16, 16), (0, 0, 0, 0))
    for x in range(4, 12):
        for y in range(4, 12):
            img.putpixel((x, y), (220, 20, 20, 255))
    path.parent.mkdir(parents=True, exist_ok=True)
    img.save(path, "PNG")


class FakeMediaCLI(MediaCLI):
    def __init__(self, *, probe_ok: bool = True, sample_ok: bool = True) -> None:
        super().__init__()
        self.probe_ok = probe_ok
        self.sample_ok = sample_ok
        self.calls: list[list[str]] = []
        self.frame_ok = True

    def probe_has_stream(self, path: Path | str) -> bool:
        return self.probe_ok

    def probe_video(self, path: Path | str) -> VideoInfo:
        return VideoInfo(duration=4.0, has_audio=True, width=640, height=360)

    def sample_frames(self, path: Path | str, fractions=(0.12, 0.5, 0.88)) -> list[str]:
        return ["ZmFrZQ=="] * 3 if self.sample_ok else ["", "", ""]

    def exec_tool(self, args, timeout: float = 60.0) -> bytes:
        self.calls.append([str(a) for a in args])
        dst = Path(str(args[-1]))
        if self.frame_ok:
            dst.parent.mkdir(parents=True, exist_ok=True)
            dst.write_bytes(b"png")
        return b""


class MediaWorkspaceTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.root = Path(self._tmp.name)
        self.here = self.root / "TelaCanvas"
        self.here.mkdir()
        self.tela = self.root / "Tela"
        (self.tela / "outputs" / "videos").mkdir(parents=True)
        (self.tela / "outputs" / "images").mkdir(parents=True)
        (self.root / "MieTela" / "projects").mkdir(parents=True)
        (self.root / "SeedVR2" / "output" / "seedvr2").mkdir(parents=True)
        self.lib_root = self.root / "Assets"
        self.lib_root.mkdir()
        self.cli = FakeMediaCLI()
        self.ws = MediaWorkspace(self.here, self.root, tela_dir=self.tela, cli=self.cli)

    def test_resolve_scene_assets_checks_used_refs_paths_and_types(self) -> None:
        uploads = self.tela / "outputs" / "uploads"
        uploads.mkdir(parents=True, exist_ok=True)
        image = uploads / "scene_ref.png"
        make_rgba_png(image)
        doc = {"backplate": {"refId": "r1"}, "objects": []}
        self.assertEqual(self.ws.resolve_scene_assets(doc, {"r1": {"path": str(image)}}), {"r1": str(image.resolve())})
        with self.assertRaises(ValueError):
            self.ws.resolve_scene_assets(doc, {})
        outside = self.root / "outside.png"
        make_rgba_png(outside)
        with self.assertRaises(ValueError):
            self.ws.resolve_scene_assets(doc, {"r1": {"path": str(outside)}})
        text = uploads / "note.txt"
        text.write_text("x", encoding="utf8")
        with self.assertRaises(ValueError):
            self.ws.resolve_scene_assets(doc, {"r1": {"path": str(text)}})
        with self.assertRaises(ValueError):
            self.ws.resolve_scene_assets(doc, {"r1": {"path": str(image)}, "r2": {"path": str(image)}})

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def test_resolve_tela_dir_prefers_tela_then_cu134(self) -> None:
        cu = self.root / "tela-cu134"
        (cu / "studio").mkdir(parents=True)
        (cu / "bin").mkdir(parents=True)
        (cu / "studio" / "app.py").write_text("#", encoding="utf8")
        (cu / "bin" / "tela.exe").write_bytes(b"exe")
        self.assertEqual(resolve_tela_dir(self.root), cu.resolve())

        (self.tela / "studio").mkdir(parents=True)
        (self.tela / "bin").mkdir(parents=True)
        (self.tela / "studio" / "app.py").write_text("#", encoding="utf8")
        (self.tela / "bin" / "tela.exe").write_bytes(b"exe")
        self.assertEqual(resolve_tela_dir(self.root), self.tela.resolve())

    def test_path_containment_blocks_traversal_unc_ads_and_junctions(self) -> None:
        for rel in ("..\\secret.png", "../secret.png", "child\\..\\secret.png"):
            with self.subTest(rel=rel), self.assertRaises(PathSecurityError):
                self.ws.assert_inside_root(self.lib_root, rel)
        with self.assertRaises(PathSecurityError):
            self.ws.assert_inside_root(self.lib_root, "\\\\server\\share\\a.png")
        with self.assertRaises(PathSecurityError):
            self.ws.assert_inside_root(self.lib_root, "pic.png:hiddenstream")

        # Simulate Windows directory junction escape via mocked os.path.isjunction.
        sub = self.lib_root / "linkdir"
        sub.mkdir()
        target = sub / "photo.png"
        make_rgba_png(target)
        with mock.patch("backend.media_workspace._is_junction", side_effect=lambda p: p.name == "linkdir"):
            with self.assertRaises(PathSecurityError):
                self.ws.assert_inside_root(self.lib_root, target)
            # Also blocked through stage_media and resolve_generated_source!
            self.ws.add_root(self.lib_root)
            with self.assertRaises(ValueError):
                self.ws.stage_media(str(target))

        # Test real Windows junction if mklink /J is available.
        if sys.platform == "win32":
            outside = self.root / "OutsideSecret"
            outside.mkdir()
            make_rgba_png(outside / "leak.png")
            junc = self.lib_root / "real_junc"
            res = subprocess.run(
                ["cmd", "/c", "mklink", "/J", str(junc), str(outside)],
                capture_output=True,
            )
            if res.returncode == 0:
                try:
                    with self.assertRaises(PathSecurityError):
                        self.ws.assert_inside_root(self.lib_root, junc / "leak.png")
                    self.ws.add_root(self.lib_root)
                    with self.assertRaises(ValueError):
                        self.ws.stage_media(str(junc / "leak.png"))
                finally:
                    os.rmdir(junc)

    def test_vault_move_atomically_invalidates_library_cache_and_tracks_moves(self) -> None:
        img = self.lib_root / "hero.png"
        make_rgba_png(img)
        self.ws.add_root(self.lib_root)
        self.ws.mkdir(str(self.lib_root), "", "scenes")

        # Invalid folder names rejected
        for bad in ("", ".hidden", "trail.", "a/b", "CON", "nul"):
            with self.assertRaises(ValueError):
                self.ws.mkdir(str(self.lib_root), "", bad)

        # Windows reserved device names rejected for generated output filenames
        for bad_sub in ("CON.srt", "nul.ass", "LPT1.srt"):
            with self.assertRaises(ValueError):
                self.ws.subtitle_dest("deadbeef1234", "srt", bad_sub)
        for bad_frame in ("CON.png", "aux.png"):
            with self.assertRaises(ValueError):
                self.ws._frame_name(bad_frame)
        for bad_audio in ("NUL.wav", "COM1.mp3"):
            with self.assertRaises(ValueError):
                self.ws._audio_name(bad_audio)

        before = self.ws.search_library(str(self.lib_root))
        self.assertEqual(before["total"], 1)
        old_url = before["items"][0]["url"]

        # Move file via vault -> cache MUST be invalidated immediately!
        self.ws.move_file(str(self.lib_root), "scenes", "hero.png")
        with self.assertRaises(ResourceNotFoundError):
            self.ws.resolve_library_file(old_url)

        after = self.ws.search_library(str(self.lib_root))
        self.assertEqual(after["total"], 1)
        self.assertEqual(after["items"][0]["rel"], str(Path("scenes") / "hero.png"))
        resolved, _ = self.ws.resolve_library_file(after["items"][0]["url"])
        self.assertEqual(resolved, (self.lib_root / "scenes" / "hero.png").resolve())

        moves = self.ws.moves_map()
        self.assertIn(str(img), moves)
        self.assertEqual(moves[str(img)][0], str((self.lib_root / "scenes" / "hero.png").resolve()))

    def test_library_link_sources_persist_and_validate(self) -> None:
        img = self.lib_root / "sourced.png"
        make_rgba_png(img)
        self.assertEqual(self.ws.library_links, [])
        self.assertEqual(
            self.ws.add_library_link("https://example.com/ref"),
            ["https://example.com/ref"],
        )
        self.assertEqual(
            self.ws.add_library_link("https://example.com/ref"),
            ["https://example.com/ref"],
        )
        self.assertEqual(
            self.ws.add_library_link("http://127.0.0.1:8080/source"),
            ["https://example.com/ref", "http://127.0.0.1:8080/source"],
        )
        self.ws.add_root(self.lib_root)
        for item in (
            self.ws.search_library(str(self.lib_root))["items"][0],
            self.ws.browse_folder(str(self.lib_root))["items"][0],
        ):
            self.assertNotIn("sourceUrl", item)
        reloaded = MediaWorkspace(self.here, self.root, tela_dir=self.tela, cli=self.cli)
        self.assertEqual(
            reloaded.library_links,
            ["https://example.com/ref", "http://127.0.0.1:8080/source"],
        )
        for bad in ("javascript:alert(1)", "data:text/plain,x", "file:///C:/a.txt", "notaurl"):
            with self.assertRaises(ValueError):
                self.ws.add_library_link(bad)
        with self.assertRaises(ValueError):
            self.ws.add_library_link("")
        self.assertEqual(
            self.ws.remove_library_link("https://example.com/ref"),
            ["http://127.0.0.1:8080/source"],
        )
        self.assertEqual(
            self.ws.remove_library_link("https://example.com/missing"),
            ["http://127.0.0.1:8080/source"],
        )
        reloaded_after_remove = MediaWorkspace(
            self.here, self.root, tela_dir=self.tela, cli=self.cli
        )
        self.assertEqual(reloaded_after_remove.library_links, ["http://127.0.0.1:8080/source"])

    def test_stage_media_reuses_ascii_output_copies_external_and_checks_ffprobe(self) -> None:
        in_out = self.tela / "outputs" / "images" / "ascii_ok.png"
        make_rgba_png(in_out)
        self.assertEqual(Path(self.ws.stage_media(str(in_out))), in_out.resolve())

        ext_img = self.lib_root / "中文素材.png"
        make_rgba_png(ext_img)
        self.ws.add_root(self.lib_root)
        staged = Path(self.ws.stage_media(str(ext_img)))
        self.assertTrue(staged.is_file())
        self.assertEqual(staged.parent, (self.tela / "outputs" / "uploads").resolve())
        self.assertTrue(staged.name.startswith("canvas_"))

        # Server-owned whitebox uploads are a safe staging source for the
        # whitebox node workflow (modeling refPaths), copied into Tela uploads.
        wb_upload = self.ws.here / "whitebox" / "uploads" / "asset_test000001" / "source.png"
        make_rgba_png(wb_upload)
        wb_staged = Path(self.ws.stage_media(str(wb_upload)))
        self.assertTrue(wb_staged.is_file())
        self.assertEqual(wb_staged.parent, (self.tela / "outputs" / "uploads").resolve())
        self.assertTrue(wb_staged.name.startswith("canvas_"))
        # Arbitrary files elsewhere under TelaCanvas remain rejected.
        rogue = self.ws.here / "rogue.png"
        make_rgba_png(rogue)
        with self.assertRaises(ValueError):
            self.ws.stage_media(str(rogue))

        # Unregistered directory rejected
        outside = self.root / "rogue.png"
        make_rgba_png(outside)
        with self.assertRaises(ValueError):
            self.ws.stage_media(str(outside))

        # ffprobe failure rejected
        self.cli.probe_ok = False
        with self.assertRaises(ValueError):
            self.ws.stage_media(str(in_out))

    def test_export_frame_clamps_ratio_and_writes_png(self) -> None:
        dst = self.ws.frames_dir / "nested" / "frame_tail.png"
        out = self.cli.export_frame("shot.mp4", 0.98, dst)
        self.assertEqual(out, dst)
        self.assertTrue(dst.is_file())
        args = self.cli.calls[-1]
        self.assertEqual(args[0], "ffmpeg")
        self.assertIn("-frames:v", args)
        self.assertEqual(args[args.index("-frames:v") + 1], "1")
        self.assertEqual(args[args.index("-ss") + 1], "3.920")
        self.assertEqual(args[-1], str(dst))

        # at > 1 is clamped to duration - 0.05 so ffmpeg still finds a frame.
        self.cli.export_frame("shot.mp4", 2.0, self.ws.frames_dir / "frame_over.png")
        self.assertEqual(self.cli.calls[-1][self.cli.calls[-1].index("-ss") + 1], "3.950")

        # Negative ratio clamps to the first frame.
        self.cli.export_frame("shot.mp4", -1.0, self.ws.frames_dir / "frame_first.png")
        self.assertEqual(self.cli.calls[-1][self.cli.calls[-1].index("-ss") + 1], "0.000")

        with self.assertRaises(ValueError):
            self.cli.export_frame("shot.mp4", float("nan"), self.ws.frames_dir / "frame_nan.png")

        # ffmpeg exiting without writing a file surfaces a clear error.
        self.cli.frame_ok = False
        with self.assertRaises(ValueError):
            self.cli.export_frame("shot.mp4", 0.98, self.ws.frames_dir / "frame_missing.png")

    def test_frames_dir_sits_under_outputs_and_frame_names_stay_contained(self) -> None:
        self.assertEqual(self.ws.frames_dir, (self.tela / "outputs" / "frames").resolve())
        self.assertTrue(self.ws.frames_dir.is_relative_to(self.ws.outputs_dir))

        vid = self.tela / "outputs" / "videos" / "shot.mp4"
        vid.write_bytes(b"mp4")
        same = self.ws.frame_dest(vid.resolve(), 0.98)
        self.assertEqual(same.parent, self.ws.frames_dir)
        self.assertRegex(same.name, r"^frame_[0-9a-f]{12}\.png$")
        self.assertEqual(same, self.ws.frame_dest(vid.resolve(), 0.98))
        self.assertNotEqual(same, self.ws.frame_dest(vid.resolve(), 0.5))

        # frames/ is covered by outputs_dir, so stage_media copies it into ASCII uploads.
        frame = self.ws.frame_dest(vid.resolve(), 0.98)
        make_rgba_png(frame)
        self.assertEqual(self.ws.resolve_frame_file(frame.name), frame.resolve())
        staged = Path(self.ws.stage_media(str(frame)))
        self.assertEqual(staged.parent, (self.tela / "outputs" / "uploads").resolve())
        self.assertTrue(staged.name.startswith("canvas_"))

        for bad in ("..\\evil.png", "../evil.png", "/etc/evil.png", "evil.jpg"):
            with self.assertRaises(ValueError):
                self.ws.resolve_frame_file(bad)
            with self.assertRaises(ValueError):
                self.ws.frame_dest(vid.resolve(), 0.98, bad)
        # A blank name falls back to the content-hash name instead of failing.
        self.assertRegex(
            self.ws.frame_dest(vid.resolve(), 0.98, "").name, r"^frame_[0-9a-f]{12}\.png$"
        )
        with self.assertRaises(ResourceNotFoundError):
            self.ws.resolve_frame_file("frame_000000000000.png")

    def test_scene_files_resolve_only_generated_reference_names(self) -> None:
        self.ws.scenes_dir.mkdir(parents=True, exist_ok=True)
        for name in (
            "scene_0123456789.blend",
            "scene_0123456789.json",
            "scene_0123456789_first.png",
            "scene_0123456789_last.png",
            "scene_0123456789_guide.mp4",
        ):
            (self.ws.scenes_dir / name).write_bytes(b"data")
        for name in (
            "scene_0123456789_first.png",
            "scene_0123456789_last.png",
            "scene_0123456789_guide.mp4",
        ):
            self.assertEqual(self.ws.resolve_scene_file(name), (self.ws.scenes_dir / name).resolve())
        for bad in (
            "..\\secret.png", "../secret.png", "/etc/secret.png",
            "scene_0123456789.json", "scene_0123456789.blend", "evil.png",
        ):
            with self.assertRaises(ValueError):
                self.ws.resolve_scene_file(bad)
        with self.assertRaises(ResourceNotFoundError):
            self.ws.resolve_scene_file("scene_0000000000_guide.mp4")

    def test_trash_archive_restore_and_mie_mp4_only(self) -> None:
        vid = self.tela / "outputs" / "videos" / "shot1.mp4"
        vid.write_bytes(b"mp4data")
        self.ws.archive_or_restore({"path": str(vid)})
        self.assertFalse(vid.exists())
        cat = self.ws.production_catalog()
        self.assertEqual(len(cat["trash"]), 1)
        trash_id = cat["trash"][0]["id"]

        # Restore back
        self.ws.archive_or_restore({"restore": trash_id})
        self.assertTrue(vid.is_file())
        self.assertEqual(len(self.ws.production_catalog()["trash"]), 0)

        # Mie non-mp4 rejected
        mie_png = self.root / "MieTela" / "projects" / "ref.png"
        make_rgba_png(mie_png)
        with self.assertRaises(ValueError):
            self.ws.resolve_generated_source(mie_png)

    def test_trash_bulk_purge_tombstones_and_preview_url(self) -> None:
        outputs = self.tela / "outputs" / "videos"
        first = outputs / "bulk_a.mp4"
        second = outputs / "bulk_b.mp4"
        first.write_bytes(b"a")
        second.write_bytes(b"b")

        moved = self.ws.archive_or_restore({"items": [str(first), str(second)]})
        self.assertEqual(len(moved["moved"]), 2)
        self.assertFalse(first.exists())

        trash = self.ws.production_catalog()["trash"]
        self.assertEqual({item["name"] for item in trash}, {"bulk_a.mp4", "bulk_b.mp4"})
        entry = next(item for item in trash if item["name"] == "bulk_a.mp4")
        self.assertEqual(entry["url"], f"/prod/trashfile/{entry['id']}.mp4")
        self.assertEqual(self.ws.resolve_trash_file(entry["id"] + ".mp4").read_bytes(), b"a")
        with self.assertRaises(ValueError):
            self.ws.resolve_trash_file("../bulk_a.mp4")

        # Purge removes the payload but leaves a tombstone so history can show it.
        purged = self.ws.archive_or_restore({"purge": [entry["id"], "not-a-key"]})
        self.assertEqual(purged["purged"][0]["id"], entry["id"])
        self.assertEqual(purged["errors"][0]["id"], "not-a-key")
        self.assertFalse((self.ws.trash_dir / (entry["id"] + ".mp4")).exists())
        self.assertIn(str(first), self.ws.production_catalog()["purged"])

        # Restoring the rest is bulk too, and repopulates the original path.
        rest = self.ws.archive_or_restore(
            {"restore": [item["id"] for item in trash if item["id"] != entry["id"]]}
        )
        self.assertEqual(len(rest["restored"]), 1)
        self.assertTrue(second.is_file())
        self.assertEqual(self.ws.production_catalog()["trash"], [])

    def test_trash_archive_marks_missing_files_as_purged(self) -> None:
        gone = self.tela / "outputs" / "videos" / "gone.mp4"
        moved = self.ws.archive_or_restore({"items": [str(gone)]})
        self.assertEqual(moved["moved"], [])
        self.assertTrue(moved["missing"][0]["missing"])
        self.assertIn(str(gone), self.ws.production_catalog()["purged"])

    def test_thumbnail_and_story_material_composite_alpha_to_white(self) -> None:
        img = self.lib_root / "alpha.png"
        make_rgba_png(img)
        self.ws.add_root(self.lib_root)

        jpeg_bytes = encode_jpeg_white(img, (16, 16), quality=95)
        with Image.open(io.BytesIO(jpeg_bytes)) as out_im:
            # Corner pixel was transparent (0,0,0,0) -> must now be white (~255,255,255)
            r, g, b = out_im.getpixel((0, 0))
            self.assertGreater(r, 240)
            self.assertGreater(g, 240)
            self.assertGreater(b, 240)

        vid = self.lib_root / "clip.mp4"
        vid.write_bytes(b"mp4")
        aud = self.lib_root / "bgm.wav"
        aud.write_bytes(b"wav")

        frames, labels = self.ws.prepare_story_material(
            [
                {"path": str(img), "note": "角色服装"},
                {"path": str(vid), "note": "动作参考"},
                {"path": str(aud), "note": "轻快钢琴"},
            ]
        )
        self.assertEqual(len(frames), 4)
        self.assertEqual(len(labels), 3)
        self.assertIn("静态图 1", labels[0])
        self.assertIn("图 2 至 4", labels[1])
        self.assertIn("不得声称听过", labels[2])
        # Decode returned base64 JPEG to verify validity
        raw = base64.b64decode(frames[0])
        self.assertTrue(raw.startswith(b"\xff\xd8"))

    def test_resolve_library_file_refreshes_on_miss_and_catalog_quotes_special_chars(
        self,
    ) -> None:
        self.ws.add_root(self.lib_root)
        # Prime cache when root is empty
        self.assertEqual(self.ws.search_library(str(self.lib_root))["total"], 0)
        # Add a new file externally and browse it
        added = self.lib_root / "fresh.png"
        make_rgba_png(added)
        browsed = self.ws.browse_folder(str(self.lib_root))
        self.assertEqual(browsed["total"], 1)
        url = browsed["items"][0]["url"]
        # Must refresh cache on miss instead of raising 404
        resolved, item = self.ws.resolve_library_file(url)
        self.assertEqual(resolved, added.resolve())
        self.assertEqual(item["name"], "fresh.png")

        # Filenames with '#' and spaces must be percent-encoded in catalog URLs
        self.ws.exports_dir.mkdir(parents=True, exist_ok=True)
        special = self.ws.exports_dir / "cut #1 final.mp4"
        special.write_bytes(b"mp4")
        cat = self.ws.production_catalog()
        urls = [entry["url"] for entry in cat["items"]]
        self.assertTrue(
            any("cut%20%231%20final.mp4" in u for u in urls),
            f"Expected encoded filename in {urls}",
        )

    def test_add_root_rejects_unc_non_dir_symlink_and_junction(self) -> None:
        with self.assertRaises(PathSecurityError):
            self.ws.add_root("\\\\server\\share\\media")
        with self.assertRaises(ValueError):
            self.ws.add_root(self.root / "does_not_exist")
        plain_file = self.root / "plain.txt"
        plain_file.write_text("hi", encoding="utf8")
        with self.assertRaises(ValueError):
            self.ws.add_root(plain_file)

        junc_dir = self.root / "fake_junc"
        junc_dir.mkdir()
        with mock.patch("backend.media_workspace._is_junction", side_effect=lambda p: p.name == "fake_junc"):
            with self.assertRaises(PathSecurityError):
                self.ws.add_root(junc_dir)
            child = junc_dir / "nested"
            child.mkdir()
            with self.assertRaises(PathSecurityError):
                self.ws.add_root(child)

        if sys.platform == "win32":
            outside = self.root / "RealOutside"
            outside.mkdir()
            real_junc = self.root / "RealJuncRoot"
            res = subprocess.run(
                ["cmd", "/c", "mklink", "/J", str(real_junc), str(outside)],
                capture_output=True,
            )
            if res.returncode == 0:
                try:
                    with self.assertRaises(PathSecurityError):
                        self.ws.add_root(real_junc)
                finally:
                    os.rmdir(real_junc)

    def test_concurrent_scan_respects_generation_and_corrupt_moves_jsonl_is_skipped(self) -> None:
        img = self.lib_root / "race.png"
        make_rgba_png(img)
        self.ws.add_root(self.lib_root)
        # Atomic save must not leave temporary files behind
        self.assertEqual(list(self.here.glob(".libraries-*.tmp")), [])
        self.ws.mkdir(str(self.lib_root), "", "dest")

        entered_scan = threading.Event()
        allow_scan_finish = threading.Event()
        orig_scan = self.ws.scan_root

        def slow_scan(root: Path):
            items = orig_scan(root)
            entered_scan.set()
            allow_scan_finish.wait(timeout=5)
            return items

        old_items: list[dict[str, str]] = []

        def run_search():
            res = self.ws.search_library(str(self.lib_root), refresh=True)
            old_items.extend(res["items"])

        with mock.patch.object(self.ws, "scan_root", side_effect=slow_scan):
            t = threading.Thread(target=run_search)
            t.start()
            self.assertTrue(entered_scan.wait(timeout=5))
            # Move file concurrently while scan_root is in-flight!
            self.ws.move_file(str(self.lib_root), "dest", "race.png")
            allow_scan_finish.set()
            t.join(timeout=5)

        # Stale scan result must NOT have poisoned self._cache!
        self.assertEqual(len(old_items), 1)
        stale_url = old_items[0]["url"]
        with self.assertRaises(ResourceNotFoundError):
            self.ws.resolve_library_file(stale_url)

        # Corrupt lines in vault-moves.jsonl must not break moves_map()
        with self.ws.audit_file.open("a", encoding="utf8") as f:
            f.write("{broken json\n")
            f.write('{"not": "a list"}\n')
            f.write('["only-one"]\n')
            f.write("[1, 2]\n")
        moves = self.ws.moves_map()
        self.assertIn(str(img), moves)
        self.assertEqual(moves[str(img)][0], str((self.lib_root / "dest" / "race.png").resolve()))


if __name__ == "__main__":
    unittest.main()
