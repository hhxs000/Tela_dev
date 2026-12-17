import asyncio
import json
import os
import socket
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

from aiohttp import web
from aiohttp.test_utils import TestClient, TestServer
from PIL import Image

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from backend.engine_adapters import EngineRouter, SeedVR2Gateway, StudioGateway, WorkGate
from backend.media_cli import MediaCLI, VideoInfo
from backend.media_workspace import MediaWorkspace
from backend.process_supervisor import ProcessSupervisor
from backend.render_planner import RenderPlanner
from backend.server import CanvasHost
from backend.setup_manager import SetupManager
from backend.system_probe import GIB, SystemProbe


def _write_png(path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    Image.new("RGBA", (8, 8), (10, 20, 30, 128)).save(path, "PNG")


class MockCLI(MediaCLI):
    def probe_has_stream(self, path):
        return True

    def probe_video(self, path):
        return VideoInfo(duration=3.0, has_audio=True, width=640, height=360)

    def sample_frames(self, path, fractions=(0.12, 0.5, 0.88)):
        return ["ZmFrZQ=="] * 3

    def run_ffmpeg(self, args, timeout=3600.0):
        Path(args[-1]).write_bytes(b"mp4")
        return b""

    def export_frame(self, path, at, dst):
        Path(dst).parent.mkdir(parents=True, exist_ok=True)
        _write_png(Path(dst))
        return Path(dst)

    def build_blender_scene(self, boxes, scenes_dir):
        scenes_dir.mkdir(parents=True, exist_ok=True)
        out = scenes_dir / "scene_test.blend"
        out.write_bytes(b"blend")
        return out

    def build_scene_document(self, document, scenes_dir):
        scenes_dir.mkdir(parents=True, exist_ok=True)
        stem = "scene_aaaaaaaaaa"
        spec = scenes_dir / f"{stem}.json"
        spec.write_text(json.dumps(document), encoding="utf8")
        blend = scenes_dir / f"{stem}.blend"
        blend.write_bytes(b"blend")
        return blend

    def render_scene_reference(self, document, shot, scenes_dir, timeout=600.0):
        scenes_dir.mkdir(parents=True, exist_ok=True)
        stem = "scene_bbbbbbbbbb"
        files = {
            "spec": scenes_dir / f"{stem}.json",
            "blend": scenes_dir / f"{stem}.blend",
            "first": scenes_dir / f"{stem}_first.png",
            "last": scenes_dir / f"{stem}_last.png",
            "guide": scenes_dir / f"{stem}_guide.mp4",
            "meta": scenes_dir / f"{stem}_render.json",
        }
        files["spec"].write_text(json.dumps({**document, "shot": shot}), encoding="utf8")
        for key in ("blend", "first", "last", "guide", "meta"):
            files[key].write_bytes(b"stub")
        return files


class CanvasHostIntegrationTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self) -> None:
        os.environ["TELA_TEST_FAST"] = "1"
        self._tmp = tempfile.TemporaryDirectory()
        self.root = Path(self._tmp.name)
        self.here = self.root / "TelaCanvas"
        self.here.mkdir()
        (self.here / "js").mkdir()
        (self.here / "index.html").write_text("<html>ok</html>", encoding="utf8")
        (self.here / "js" / "app.js").write_text("export const ok = 1;", encoding="utf8")
        (self.here / "托管工作手册.md").write_text("手册正文", encoding="utf8")
        (self.here / "seed.json").write_text(
            json.dumps({"1": {"inputs": {}}, "5": {"inputs": {}}, "7": {"inputs": {}}}),
            encoding="utf8",
        )
        self.tela = self.root / "Tela"
        (self.tela / "outputs" / "videos").mkdir(parents=True)
        self.lib_dir = self.root / "MyLib"
        self.lib_dir.mkdir()

        # Start mock upstream Studio + Mie + LLM HTTP server
        self.upstream_calls: list[dict] = []
        mock_up = web.Application()

        async def studio_status(req):
            self.upstream_calls.append(
                {"path": "/api/status", "content_type": req.headers.get("Content-Type")}
            )
            return web.json_response(
                {
                    "version": "0.4.15-mock",
                    "secret_token": "MUST_NOT_LEAK",
                    "config": {"models_dir": str(self.root)},
                    "task": {"running": False},
                    "models": {
                        "catalog": [
                            {"id": "m1", "installed": False, "size_gb": 1},
                        ]
                    },
                    "env": {"tela_exe_ok": True, "cublas_ok": True, "doctor": {"tela_version": "0.5.20"}},
                }
            )

        async def studio_settings(req):
            body = await req.json()
            self.upstream_calls.append({"path": "/api/settings", "body": body})
            cfg_file = self.tela / "studio_config.json"
            cur = json.loads(cfg_file.read_text(encoding="utf8")) if cfg_file.exists() else {}
            cur["llm_api_base"] = body["llm_api_base"]
            cur["llm_model"] = body["llm_model"]
            if body.get("llm_api_key"):
                cur["llm_api_key"] = body["llm_api_key"]
            elif body.get("clear_llm_key"):
                cur.pop("llm_api_key", None)
            cfg_file.write_text(json.dumps(cur), encoding="utf8")
            return web.json_response({"ok": True})

        async def studio_task(req):
            return web.json_response({"running": False, "queue": {"pending_count": 0}})

        async def studio_download(req):
            body = await req.json()
            self.upstream_calls.append({"path": "/api/download-models", "body": body})
            return web.json_response({"started": True, "ids": body["model_ids"]})

        async def studio_native_root(req):
            return web.Response(
                text="<html><head><title>Studio</title></head><body>ok</body></html>",
                content_type="text/html",
            )

        async def mie_graph(req):
            self.upstream_calls.append(
                {"path": req.path, "query": dict(req.query)}
            )
            return web.json_response({"graph_from_http": True, "sid": req.match_info["sid"]})

        async def openai_chat(req):
            self.upstream_calls.append(
                {
                    "path": "/v1/chat/completions",
                    "auth": req.headers.get("Authorization"),
                    "body": await req.json(),
                }
            )
            return web.json_response({"choices": [{"message": {"content": "导演回复"}}]})

        mock_up.router.add_get("/", studio_native_root)
        mock_up.router.add_get("/api/status", studio_status)
        mock_up.router.add_post("/api/settings", studio_settings)
        mock_up.router.add_get("/api/task", studio_task)
        mock_up.router.add_post("/api/download-models", studio_download)
        mock_up.router.add_get("/api/sessions/{sid}/graph", mie_graph)
        mock_up.router.add_post("/v1/chat/completions", openai_chat)

        self.up_server = TestServer(mock_up)
        await self.up_server.start_server()
        up_url = f"http://127.0.0.1:{self.up_server.port}"

        probe = SystemProbe(
            self.here,
            check_output_fn=lambda *a, **kw: b"",
            disk_usage_fn=lambda _: SimpleNamespace(free=40 * GIB),
            port_open_fn=lambda p: p in (17860, 17888, 17891),
            which_fn=lambda name: "C:/bin/tool.exe",
        )
        cli = MockCLI()
        ws = MediaWorkspace(self.here, self.root, tela_dir=self.tela, cli=cli)
        sup = ProcessSupervisor(self.here, self.root, probe=probe)
        setup_mgr = SetupManager(self.here, self.root, probe=probe, supervisor=sup)
        work_gate = WorkGate()
        studio_gw = StudioGateway(
            ws, probe, sup, cli,
            work_gate=work_gate,
            studio_url=up_url,
            comfy_mie_url=up_url,
            comfy_seed_url=up_url,
            ollama_local_url=up_url,
            ollama_writer_chat_url=up_url,
        )
        engine_router = EngineRouter(studio_gw, mie_url=up_url, comfy_url=up_url)
        seed_gw = SeedVR2Gateway(self.here, ws, sup, seed_url=up_url)
        planner = RenderPlanner(ws, cli, free_bytes_fn=probe.free_bytes, available_bytes_fn=lambda: 64 * GIB)

        self.canvas_host = CanvasHost(
            self.here,
            self.root,
            probe=probe,
            cli=cli,
            workspace=ws,
            supervisor=sup,
            setup_manager=setup_mgr,
            work_gate=work_gate,
            studio_gateway=studio_gw,
            engine_router=engine_router,
            seed_gateway=seed_gw,
            render_planner=planner,
            comfy_url=up_url,
            expected_host=None,
            native_host=None,
        )
        self.main_client = TestClient(TestServer(self.canvas_host.create_main_app()))
        await self.main_client.start_server()
        self.origin = f"http://127.0.0.1:{self.main_client.port}"

        self.native_client = TestClient(TestServer(self.canvas_host.create_native_app()))
        await self.native_client.start_server()
        self.native_origin = f"http://127.0.0.1:{self.native_client.port}"

    async def asyncTearDown(self) -> None:
        await self.native_client.close()
        await self.main_client.close()
        await self.up_server.close()
        self._tmp.cleanup()

    def _post_headers(self) -> dict[str, str]:
        return {"Origin": self.origin, "Content-Type": "application/json"}

    async def test_security_guard_blocks_cross_site_and_missing_origin(self) -> None:
        # Cross-site GET blocked
        r1 = await self.main_client.get("/ports", headers={"Sec-Fetch-Site": "cross-site"})
        self.assertEqual(r1.status, 403)
        # Wrong Origin blocked
        r2 = await self.main_client.get("/ports", headers={"Origin": "http://evil.example"})
        self.assertEqual(r2.status, 403)
        # POST without Origin blocked
        r3 = await self.main_client.post("/tools/config", json={})
        self.assertEqual(r3.status, 403)
        # Strict host enforcement works when expected_host is set
        strict_host = CanvasHost(self.here, self.root, expected_host="127.0.0.1:17888")
        strict_client = TestClient(TestServer(strict_host.create_main_app()))
        await strict_client.start_server()
        try:
            r4 = await strict_client.get("/ports")
            self.assertEqual(r4.status, 403)
            # Loopback alias localhost:17888 redirects "/" to canonical origin (127.0.0.1:17888)
            r_root = await strict_client.get(
                "/?foo=1",
                headers={"Host": "localhost:17888"},
                allow_redirects=False,
            )
            self.assertEqual(r_root.status, 302)
            self.assertEqual(r_root.headers.get("Location"), "http://127.0.0.1:17888/?foo=1")
            # API requests with localhost:17888 succeed and enforce matching Origin
            r_ports = await strict_client.get("/ports", headers={"Host": "localhost:17888"})
            self.assertEqual(r_ports.status, 200)
            r_post_ok = await strict_client.post(
                "/tools/config",
                json={},
                headers={"Host": "localhost:17888", "Origin": "http://localhost:17888"},
            )
            self.assertEqual(r_post_ok.status, 200)
            r_post_upper_host = await strict_client.post(
                "/tools/config",
                json={},
                headers={"Host": "LOCALHOST:17888", "Origin": "http://localhost:17888"},
            )
            self.assertEqual(r_post_upper_host.status, 200)
            r_post_no_origin = await strict_client.post(
                "/tools/config",
                json={},
                headers={"Host": "localhost:17888"},
            )
            self.assertEqual(r_post_no_origin.status, 403)
            r_post_cross_origin = await strict_client.post(
                "/tools/config",
                json={},
                headers={"Host": "localhost:17888", "Origin": "http://127.0.0.1:17888"},
            )
            self.assertEqual(r_post_cross_origin.status, 403)
            # Wrong port or non-loopback host stays 403
            r_bad_port = await strict_client.get("/ports", headers={"Host": "localhost:19999"})
            self.assertEqual(r_bad_port.status, 403)
            r_bad_host = await strict_client.get("/ports", headers={"Host": "evil.example:17888"})
            self.assertEqual(r_bad_host.status, 403)
        finally:
            await strict_client.close()

    async def test_static_esm_and_traversal_blocked(self) -> None:
        r_idx = await self.main_client.get("/")
        self.assertEqual(r_idx.status, 200)
        r_js = await self.main_client.get("/js/app.js")
        self.assertEqual(r_js.status, 200)
        self.assertIn("javascript", r_js.content_type)
        r_trav = await self.main_client.get("/js/../server.py")
        self.assertEqual(r_trav.status, 404)

    async def test_prompt_template_library_roundtrip_and_validation(self) -> None:
        r_missing = await self.main_client.get("/prompt-templates")
        self.assertEqual(r_missing.status, 200)
        self.assertEqual(await r_missing.json(), {"templates": None})

        template = {
            "id": "custom.one",
            "name": "我的模板",
            "category": "自定义",
            "target": "image",
            "description": "测试",
            "text": "A quiet watercolor landscape.",
            "builtin": False,
        }
        r_save = await self.main_client.post(
            "/prompt-templates",
            json={"templates": [template]},
            headers=self._post_headers(),
        )
        self.assertEqual(r_save.status, 200)
        self.assertEqual((await r_save.json())["templates"], [template])
        r_load = await self.main_client.get("/prompt-templates")
        self.assertEqual((await r_load.json())["templates"], [template])

        r_bad = await self.main_client.post(
            "/prompt-templates",
            json={"templates": [{**template, "id": "bad id"}]},
            headers=self._post_headers(),
        )
        self.assertEqual(r_bad.status, 400)
        r_shape = await self.main_client.post(
            "/prompt-templates",
            json={"templates": "not-a-list"},
            headers=self._post_headers(),
        )
        self.assertEqual(r_shape.status, 400)
        r_after = await self.main_client.get("/prompt-templates")
        self.assertEqual((await r_after.json())["templates"], [template])

    async def test_lib_and_vault_move_invalidate_cache_in_same_host(self) -> None:
        img = self.lib_dir / "shot.png"
        _write_png(img)
        # H-1: POST /lib/roots must NOT allow unprompted {"add": ...} registration!
        r_add = await self.main_client.post(
            "/lib/roots", json={"add": str(self.lib_dir)}, headers=self._post_headers()
        )
        self.assertEqual(r_add.status, 403)
        self.assertNotIn(str(self.lib_dir.resolve()), self.canvas_host.workspace.roots)

        # Register legitimately via workspace seam (mirrors OS dialog pick)
        self.canvas_host.workspace.add_root(self.lib_dir)

        # Corrupted image ?thumb=1 must return 400 (not 500)
        broken = self.lib_dir / "broken.png"
        broken.write_bytes(b"not-a-valid-png")

        r_search = await self.main_client.get(
            "/lib/search", params={"root": str(self.lib_dir)}
        )
        items = (await r_search.json())["items"]
        shot_item = next(i for i in items if i["name"] == "shot.png")
        broken_item = next(i for i in items if i["name"] == "broken.png")
        old_url = shot_item["url"]

        r_bad_thumb = await self.main_client.get(broken_item["url"] + "?thumb=1")
        self.assertEqual(r_bad_thumb.status, 400)

        # Thumbnail returns JPEG
        r_thumb = await self.main_client.get(old_url + "?thumb=1")
        self.assertEqual(r_thumb.status, 200)
        self.assertEqual(r_thumb.content_type, "image/jpeg")

        # Library-level link sources are independent from asset files.
        r_links = await self.main_client.get("/lib/links")
        self.assertEqual(r_links.status, 200)
        self.assertEqual(await r_links.json(), [])
        r_link_add = await self.main_client.post(
            "/lib/links",
            json={"url": "https://example.com/shot"},
            headers=self._post_headers(),
        )
        self.assertEqual(r_link_add.status, 200)
        self.assertEqual(await r_link_add.json(), ["https://example.com/shot"])
        r_links2 = await self.main_client.get("/lib/links")
        self.assertEqual(await r_links2.json(), ["https://example.com/shot"])
        r_bad_link = await self.main_client.post(
            "/lib/links",
            json={"url": "javascript:alert(1)"},
            headers=self._post_headers(),
        )
        self.assertEqual(r_bad_link.status, 400)
        r_search2 = await self.main_client.get(
            "/lib/search", params={"root": str(self.lib_dir)}
        )
        shot_item2 = next(i for i in (await r_search2.json())["items"] if i["name"] == "shot.png")
        self.assertNotIn("sourceUrl", shot_item2)
        r_link_remove = await self.main_client.post(
            "/lib/links",
            json={"remove": "https://example.com/shot"},
            headers=self._post_headers(),
        )
        self.assertEqual(await r_link_remove.json(), [])

        # Create folder and move via /vault/*
        r_mk = await self.main_client.post(
            "/vault/mkdir",
            json={"root": str(self.lib_dir), "folder": "", "name": "sub"},
            headers=self._post_headers(),
        )
        self.assertEqual(r_mk.status, 200)
        r_mv = await self.main_client.post(
            "/vault/move",
            json={"root": str(self.lib_dir), "folder": "sub", "file": "shot.png"},
            headers=self._post_headers(),
        )
        self.assertEqual(r_mv.status, 200)

        # Old cached URL MUST return 404 immediately!
        r_stale = await self.main_client.get(old_url)
        self.assertEqual(r_stale.status, 404)
        r_after = await self.main_client.get("/lib/search", params={"root": str(self.lib_dir)})
        moved_item = next(i for i in (await r_after.json())["items"] if i["name"] == "shot.png")
        self.assertNotIn("sourceUrl", moved_item)

        # /vault/moves returns repair mapping
        r_moves = await self.main_client.get("/vault/moves")
        moves = await r_moves.json()
        self.assertIn(str(img), moves)

    async def test_thumbnail_revalidates_same_path_without_repeat_decoding(self) -> None:
        image = self.lib_dir / "color.bmp"
        Image.new("RGB", (8, 8), "red").save(image)
        ws = self.canvas_host.workspace
        ws.add_root(self.lib_dir)
        search = await self.main_client.get("/lib/search", params={"root": str(self.lib_dir)})
        url = (await search.json())["items"][0]["url"] + "?thumb=1"
        first = await self.main_client.get(url)
        original = await first.read()
        self.assertEqual(first.status, 200)
        self.assertIn("no-cache", first.headers["Cache-Control"])
        headers = {"If-None-Match": first.headers["ETag"]}
        with mock.patch.object(ws, "thumbnail", wraps=ws.thumbnail) as decode:
            unchanged = await self.main_client.get(url, headers=headers)
            self.assertEqual(unchanged.status, 304)
            self.assertEqual(await unchanged.read(), b"")
            self.assertEqual(unchanged.headers["ETag"], first.headers["ETag"])
            decode.assert_not_called()

        stat = image.stat()
        Image.new("RGB", (8, 8), "blue").save(image)
        os.utime(image, ns=(stat.st_atime_ns, stat.st_mtime_ns))
        updated = await self.main_client.get(url, headers=headers)
        self.assertEqual(updated.status, 200)
        self.assertNotEqual(updated.headers["ETag"], first.headers["ETag"])
        self.assertNotEqual(await updated.read(), original)

    async def test_studio_status_sanitized_and_mie_graph_uses_http(self) -> None:
        r_st = await self.main_client.get("/t/api/status")
        self.assertEqual(r_st.status, 200)
        data = await r_st.json()
        self.assertEqual(data["version"], "0.4.15-mock")
        self.assertNotIn("secret_token", data)
        self.assertEqual(data["modelFree"], 40.0)

        # /graph fetches via HTTP to MieGateway (no sys.path import!)
        r_g = await self.main_client.get("/graph", params={"sid": "s_abc123", "id": "a1", "hd": "false"})
        self.assertEqual(r_g.status, 200)
        gdata = await r_g.json()
        self.assertTrue(gdata["graph_from_http"])
        self.assertEqual(gdata["sid"], "s_abc123")

        # Bad sid rejected
        r_bad = await self.main_client.get("/graph", params={"sid": "../bad", "id": "a1"})
        self.assertEqual(r_bad.status, 400)

    async def test_tools_prod_shared_writers_lock_and_setup_models(self) -> None:
        # Reject insecure HTTP cloud URL
        r_bad_save = await self.main_client.post(
            "/tools/save",
            json={"base": "http://api.example.com/v1", "model": "gpt"},
            headers=self._post_headers(),
        )
        self.assertEqual(r_bad_save.status, 400)

        # Save local mock OpenAI endpoint with key
        up_base = f"http://127.0.0.1:{self.up_server.port}/v1"
        r_save = await self.main_client.post(
            "/tools/save",
            json={"base": up_base, "model": "demo-llm", "key": "secret-k"},
            headers=self._post_headers(),
        )
        self.assertEqual(r_save.status, 200)
        cfg = await r_save.json()
        self.assertTrue(cfg["hasKey"])
        self.assertNotIn("llm_api_key", cfg)

        # Director /prod/ai calls LLM through StudioGateway seam (with Bearer key)
        r_ai = await self.main_client.post(
            "/prod/ai",
            json={
                "base": up_base,
                "model": "demo-llm",
                "instruction": "测试指令",
                "text": "故事",
            },
            headers=self._post_headers(),
        )
        self.assertEqual(r_ai.status, 200)
        self.assertEqual((await r_ai.json())["text"], "导演回复")
        chat_call = next(c for c in self.upstream_calls if c["path"] == "/v1/chat/completions")
        self.assertEqual(chat_call["auth"], "Bearer secret-k")

        # Shared WorkGate blocks /tools/release when active_writers > 0, ai_gate locked, or mix_gate locked!
        self.canvas_host.studio.active_writers = 1
        try:
            r_rel_blocked = await self.main_client.post(
                "/tools/release", json={}, headers=self._post_headers()
            )
            self.assertEqual(r_rel_blocked.status, 400)
        finally:
            self.canvas_host.studio.active_writers = 0

        await self.canvas_host.work_gate.mix.acquire()
        try:
            r_mix_blocked = await self.main_client.post(
                "/tools/release", json={}, headers=self._post_headers()
            )
            self.assertEqual(r_mix_blocked.status, 400)
        finally:
            self.canvas_host.work_gate.mix.release()

        # /setup/models forwards validated IDs to Studio
        r_dl = await self.main_client.post(
            "/setup/models",
            json={"ids": ["m1"], "source": "hf_mirror"},
            headers=self._post_headers(),
        )
        self.assertEqual(r_dl.status, 200)
        self.assertEqual((await r_dl.json())["ids"], ["m1"])

        # /prod/render + /prod/scene
        vid = self.tela / "outputs" / "videos" / "v1.mp4"
        vid.write_bytes(b"mp4")
        r_ren = await self.main_client.post(
            "/prod/render",
            json={"clips": [{"path": str(vid), "start": 0, "end": 2}]},
            headers=self._post_headers(),
        )
        self.assertEqual(r_ren.status, 200)
        movie_url = (await r_ren.json())["url"]
        self.assertTrue(movie_url.startswith("/prod/movie/"))
        r_mov = await self.main_client.get(movie_url)
        self.assertEqual(r_mov.status, 200)
        # Invalid bucket rejected
        r_bad_mov = await self.main_client.get("/prod/movie/Other/x.mp4")
        self.assertEqual(r_bad_mov.status, 400)

        # /seed/graph valid video + non-video rejected + /seed/output traversal blocked
        r_sg = await self.main_client.post(
            "/seed/graph",
            json={"input_path": str(vid), "resolution": 1088},
            headers=self._post_headers(),
        )
        self.assertEqual(r_sg.status, 200)
        self.assertEqual((await r_sg.json())["5"]["inputs"]["resolution"], 1088)
        r_sg_bad = await self.main_client.post(
            "/seed/graph",
            json={"input_path": str(self.root / "outside.mp4")},
            headers=self._post_headers(),
        )
        self.assertEqual(r_sg_bad.status, 400)
        r_so_bad = await self.main_client.get("/seed/output/..%2Fsecret.mp4")
        self.assertEqual(r_so_bad.status, 404)

        r_sc = await self.main_client.post(
            "/prod/scene",
            json={"boxes": [[0, 0, 0, 2, 2, 2]]},
            headers=self._post_headers(),
        )
        self.assertEqual(r_sc.status, 200)
        self.assertTrue((await r_sc.json())["file"].endswith(".blend"))

    async def test_scene_export_render_and_contained_files(self) -> None:
        doc = {
            "version": 2,
            "objects": [
                {
                    "id": "ground", "name": "地面", "role": "environment", "shape": "box",
                    "center": [0, 0, -0.1], "size": [10, 8, 0.2], "yaw": 0, "color": "#8f9aa6",
                }
            ],
            "camera": {
                "lens_mm": 35,
                "start": {"position": [5, -9, 6], "target": [0, 0, 1]},
                "end": {"position": [4, -7, 5], "target": [0, 0, 1]},
                "motion": "push_in", "easing": "linear",
            },
        }
        shot = {"seconds": 5, "fps": 24, "width": 960, "height": 540, "frames": 120}
        r_export = await self.main_client.post(
            "/prod/scene/export", json={"scene": doc}, headers=self._post_headers()
        )
        self.assertEqual(r_export.status, 200)
        exported = await r_export.json()
        self.assertTrue(exported["file"].endswith(".blend"))
        self.assertTrue(exported["spec"].endswith(".json"))
        self.assertTrue(Path(exported["file"]).is_file())

        r_render = await self.main_client.post(
            "/prod/scene/render", json={"scene": doc, "shot": shot}, headers=self._post_headers()
        )
        self.assertEqual(r_render.status, 200)
        rendered = await r_render.json()
        self.assertEqual(rendered["id"], "scene_bbbbbbbbbb")
        self.assertEqual(set(rendered["files"]), {"blend", "spec", "first", "last", "guide", "meta"})
        self.assertEqual(rendered["shot"]["frames"], 120)
        self.assertEqual(rendered["urls"]["guide"], "/prod/scene-file/scene_bbbbbbbbbb_guide.mp4")
        r_guide = await self.main_client.get(rendered["urls"]["guide"])
        self.assertEqual(r_guide.status, 200)
        self.assertEqual(r_guide.headers["Content-Type"], "video/mp4")
        r_first = await self.main_client.get(rendered["urls"]["first"])
        self.assertEqual(r_first.status, 200)
        self.assertEqual(r_first.headers["Content-Type"], "image/png")

        r_bad_doc = await self.main_client.post(
            "/prod/scene/render", json={"scene": {}, "shot": shot}, headers=self._post_headers()
        )
        self.assertEqual(r_bad_doc.status, 400)
        r_bad_shot = await self.main_client.post(
            "/prod/scene/render",
            json={"scene": doc, "shot": {**shot, "fps": 30}},
            headers=self._post_headers(),
        )
        self.assertEqual(r_bad_shot.status, 400)
        r_missing = await self.main_client.get("/prod/scene-file/scene_0000000000_guide.mp4")
        self.assertEqual(r_missing.status, 404)
        r_bad = await self.main_client.get("/prod/scene-file/..%5Csecret.png")
        self.assertEqual(r_bad.status, 400)

    async def test_prod_frame_export_is_idempotent_and_contained(self) -> None:
        vid = self.tela / "outputs" / "videos" / "v1.mp4"
        vid.write_bytes(b"mp4")

        r_ok = await self.main_client.post(
            "/prod/frame", json={"path": str(vid)}, headers=self._post_headers()
        )
        self.assertEqual(r_ok.status, 200)
        body = await r_ok.json()
        frame = Path(body["path"])
        self.assertEqual(frame.parent, (self.tela / "outputs" / "frames").resolve())
        self.assertRegex(frame.name, r"^frame_[0-9a-f]{12}\.png$")
        self.assertEqual(body["url"], "/prod/frame/" + frame.name)
        self.assertTrue(frame.is_file())

        # Same source + same ratio reuses the file instead of re-exporting.
        r_again = await self.main_client.post(
            "/prod/frame", json={"path": str(vid)}, headers=self._post_headers()
        )
        self.assertEqual((await r_again.json())["path"], body["path"])

        # Replacing a source must keep existing frame references intact.
        vid.write_bytes(b"new")
        changed = await self.main_client.post(
            "/prod/frame", json={"path": str(vid)}, headers=self._post_headers()
        )
        self.assertEqual(changed.status, 200)
        self.assertNotEqual((await changed.json())["path"], body["path"])
        self.assertTrue(frame.is_file())

        # A different ratio gets its own frame.
        r_at = await self.main_client.post(
            "/prod/frame", json={"path": str(vid), "at": 0.5}, headers=self._post_headers()
        )
        self.assertEqual(r_at.status, 200)
        self.assertNotEqual((await r_at.json())["path"], body["path"])

        r_png = await self.main_client.get(body["url"])
        self.assertEqual(r_png.status, 200)
        self.assertEqual(r_png.content_type, "image/png")
        self.assertTrue((await r_png.read()).startswith(b"\x89PNG"))

        # Sources outside the generated roots are rejected.
        for bad in ("..\\evil.png", "../evil.png", "/tmp/evil.mp4", str(self.root / "outside.mp4")):
            r_bad = await self.main_client.post(
                "/prod/frame", json={"path": bad}, headers=self._post_headers()
            )
            self.assertEqual(r_bad.status, 400, bad)
        r_nofile = await self.main_client.post(
            "/prod/frame",
            json={"path": str(self.tela / "outputs" / "videos" / "missing.mp4")},
            headers=self._post_headers(),
        )
        self.assertEqual(r_nofile.status, 400)

        # Explicit names must stay inside frames/ and be PNG.
        for bad_name in ("..\\evil.png", "../evil.png", "evil.jpg"):
            r_bad_name = await self.main_client.post(
                "/prod/frame",
                json={"path": str(vid), "name": bad_name},
                headers=self._post_headers(),
            )
            self.assertEqual(r_bad_name.status, 400, bad_name)
        r_bad_at = await self.main_client.post(
            "/prod/frame", json={"path": str(vid), "at": "tail"}, headers=self._post_headers()
        )
        self.assertEqual(r_bad_at.status, 400)

        # GET stays contained.
        for bad_url in ("/prod/frame/..%5Cevil.png", "/prod/frame/evil.jpg"):
            r_trav = await self.main_client.get(bad_url)
            self.assertEqual(r_trav.status, 400, bad_url)
        r_missing = await self.main_client.get("/prod/frame/frame_000000000000.png")
        self.assertEqual(r_missing.status, 404)

    async def test_setup_models_reports_offline_studio_with_actionable_503(self) -> None:
        # Reserve a port, then close it so nothing listens on it (Studio offline).
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            dead_port = sock.getsockname()[1]
        gateway = StudioGateway(
            self.canvas_host.workspace,
            self.canvas_host.probe,
            self.canvas_host.supervisor,
            self.canvas_host.cli,
            studio_url=f"http://127.0.0.1:{dead_port}",
        )
        host = CanvasHost(
            self.here,
            self.root,
            probe=self.canvas_host.probe,
            studio_gateway=gateway,
            expected_host=None,
            native_host=None,
        )
        client = TestClient(TestServer(host.create_main_app()))
        await client.start_server()
        try:
            r = await client.post(
                "/setup/models",
                json={"ids": ["m1"], "source": "auto"},
                headers={
                    "Origin": f"http://127.0.0.1:{client.port}",
                    "Content-Type": "application/json",
                },
            )
            self.assertEqual(r.status, 503)
            detail = (await r.json())["detail"]
            self.assertIn("Tela Studio", detail)
            self.assertIn("环境安装", detail)
        finally:
            await client.close()

    async def test_native_iframe_proxy_injects_theme_modal_and_csp(self) -> None:
        r = await self.native_client.get("/native?mode=models&theme=dark")
        self.assertEqual(r.status, 200)
        text = await r.text()
        self.assertIn("localStorage.setItem('tela.ui.theme','dark')", text)
        self.assertIn("openModal('modelsModal')", text)
        self.assertIn("frame-ancestors", r.headers["Content-Security-Policy"])

        # Non-GET without native origin blocked
        r_forb = await self.native_client.post("/api/settings", json={})
        self.assertEqual(r_forb.status, 403)

        # Unknown path blocked
        r_nf = await self.native_client.get("/etc/passwd")
        self.assertEqual(r_nf.status, 404)

    async def test_get_proxy_omits_fabricated_content_type_and_offline_upstreams_return_503(
        self,
    ) -> None:
        # GET /t/api/status without Content-Type must not fabricate application/octet-stream
        r_st = await self.main_client.get("/t/api/status")
        self.assertEqual(r_st.status, 200)
        status_call = [c for c in self.upstream_calls if c["path"] == "/api/status"][-1]
        self.assertIsNone(status_call["content_type"])

        # Offline Studio on /native returns 503 instead of crashing with 500
        orig_studio = self.canvas_host.studio.studio_url
        orig_seed = self.canvas_host.seed.seed_url
        self.canvas_host.studio.studio_url = "http://127.0.0.1:1"
        self.canvas_host.seed.seed_url = "http://127.0.0.1:1"
        try:
            r_native_off = await self.native_client.get("/native?mode=settings&theme=light")
            self.assertEqual(r_native_off.status, 503)
            self.assertIn("Studio 连接已关闭", await r_native_off.text())

            r_seed_off = await self.main_client.get(
                "/seed/11111111-2222-3333-4444-555555555555"
            )
            self.assertEqual(r_seed_off.status, 503)
            self.assertIn("Seed 服务断开", await r_seed_off.text())
        finally:
            self.canvas_host.studio.studio_url = orig_studio
            self.canvas_host.seed.seed_url = orig_seed

    async def test_native_proxy_blocks_encoded_traversal_non_get_and_non_html(self) -> None:
        # Encoded path traversal blocked (H-2)
        for bad_path in (
            "/static/..%2Fsecret.txt",
            "/outputs/%2e%2e%2fstudio_config.json",
            "/api/%5csecret",
            "/static/..%252fsecret",
        ):
            r = await self.native_client.get(bad_path)
            self.assertEqual(r.status, 404, f"Expected 404 for {bad_path}, got {r.status}")

        # POST /native even with valid native Origin must be rejected (405)
        r_post_native = await self.native_client.post(
            "/native", json={}, headers={"Origin": self.native_origin}
        )
        self.assertEqual(r_post_native.status, 405)

        # Upstream error / non-HTML on /native preserves status & does NOT inject <script>
        err_up = web.Application()

        async def fail(_request):
            return web.json_response({"err": "boom"}, status=502)

        err_up.router.add_get("/", fail)
        err_server = TestServer(err_up)
        await err_server.start_server()
        orig_url = self.canvas_host.studio.studio_url
        self.canvas_host.studio.studio_url = f"http://127.0.0.1:{err_server.port}"
        try:
            r_err = await self.native_client.get("/native?mode=models&theme=dark")
            self.assertEqual(r_err.status, 502)
            body = await r_err.text()
            self.assertNotIn("<script>", body)
            self.assertIn("boom", body)
        finally:
            self.canvas_host.studio.studio_url = orig_url
            await err_server.close()

    async def test_mie_graph_legacy_404_upgrade_hint_and_allowlist_and_template_guard(self) -> None:
        # Redundant /m/api/sessions/{sid}/graph removed from PROXY_ALLOWLIST (H-3)
        r_m_graph = await self.main_client.get("/m/api/sessions/s_abc/graph")
        self.assertEqual(r_m_graph.status, 404)

        # Legacy MieTela returning aiohttp default "404: Not Found" -> upgrade guidance
        legacy_mie = web.Application()
        legacy_server = TestServer(legacy_mie)
        await legacy_server.start_server()
        orig_mie = self.canvas_host.engine_router.mie_url
        self.canvas_host.engine_router.mie_url = f"http://127.0.0.1:{legacy_server.port}"
        try:
            r_old = await self.main_client.get("/graph", params={"sid": "s_abc", "id": "a1"})
            self.assertEqual(r_old.status, 404)
            text = await r_old.text()
            self.assertIn("mie-template/app/server.py", text)
        finally:
            self.canvas_host.engine_router.mie_url = orig_mie
            await legacy_server.close()

        # Verify mie-template/app/server.py session_dir & api_session_graph validation directly
        import importlib.util

        tpl_path = REPO_ROOT / "mie-template" / "app" / "server.py"
        spec = importlib.util.spec_from_file_location("mie_tpl_server_test", tpl_path)
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)

        orig_projects = mod.PROJECTS
        mod.PROJECTS = self.root / "MieProjects"
        mod.PROJECTS.mkdir(parents=True, exist_ok=True)
        try:
            wb = mod.Workbench(mod.DEFAULT_CONFIG.copy())
            # Invalid session IDs rejected
            with self.assertRaises(web.HTTPBadRequest):
                wb.session_dir("../escape")
            with self.assertRaises(web.HTTPBadRequest):
                wb.session_dir("not_s_prefix")
            valid_dir = wb.session_dir("s_valid_1")
            self.assertTrue(valid_dir.is_relative_to(mod.PROJECTS.resolve()))

            # api_session_graph safely handles missing item["params"]
            valid_dir.mkdir(parents=True, exist_ok=True)
            (valid_dir / "session.json").write_text(
                json.dumps({"id": "s_valid_1", "attempts": [{"id": "a1"}]}),
                encoding="utf8",
            )
            called_params: list[dict] = []
            wb.stage1_graph = lambda s, item, params: (called_params.append(params) or {"ok": True})
            fake_req = SimpleNamespace(
                app={"workbench": wb},
                match_info={"session_id": "s_valid_1"},
                query={"id": "a1", "hd": "false"},
            )
            resp = await mod.api_session_graph(fake_req)
            self.assertEqual(resp.status, 200)
            self.assertEqual(called_params, [{}])

            # Bad item_id rejected
            bad_req = SimpleNamespace(
                app={"workbench": wb},
                match_info={"session_id": "s_valid_1"},
                query={"id": "../x", "hd": "false"},
            )
            with self.assertRaises(web.HTTPBadRequest):
                await mod.api_session_graph(bad_req)
        finally:
            mod.PROJECTS = orig_projects

    async def test_route_status_codes_and_director_empty_choices_and_missing_ffprobe(self) -> None:
        # Non-dict JSON to /tools/* returns 400 (not 503)
        r_list = await self.main_client.post(
            "/tools/stage", json=["not-a-dict"], headers=self._post_headers()
        )
        self.assertEqual(r_list.status, 400)

        # GET /seed/run returns 405 (not 400 invalid UUID)
        r_get_seed = await self.main_client.get("/seed/run")
        self.assertEqual(r_get_seed.status, 405)

        # GET /prod/movie/<valid-bucket>/<missing>.mp4 returns 404
        r_miss_mov = await self.main_client.get("/prod/movie/剪辑成片/nonexistent.mp4")
        self.assertEqual(r_miss_mov.status, 404)

        # Missing ffprobe returns clear 400 via /tools/stage (M-7)
        vid = self.tela / "outputs" / "videos" / "clip.mp4"
        vid.write_bytes(b"mp4")
        orig_probe = self.canvas_host.workspace.cli.probe_has_stream
        self.canvas_host.workspace.cli.probe_has_stream = (
            lambda p: (_ for _ in ()).throw(ValueError("未找到 FFmpeg/FFprobe，请先加入系统 PATH"))
        )
        try:
            r_no_ff = await self.main_client.post(
                "/tools/stage", json={"files": [str(vid)]}, headers=self._post_headers()
            )
            self.assertEqual(r_no_ff.status, 400)
            self.assertIn("FFmpeg/FFprobe", (await r_no_ff.json())["detail"])
        finally:
            self.canvas_host.workspace.cli.probe_has_stream = orig_probe

        # Empty choices / None content from LLM returns clean 400 instead of KeyError/AttributeError
        bad_llm = web.Application()
        responses = iter([{"choices": []}, {"choices": [{"message": {"content": None}}]}])

        async def reply(_request):
            return web.json_response(next(responses))

        bad_llm.router.add_post("/v1/chat/completions", reply)
        llm_srv = TestServer(bad_llm)
        await llm_srv.start_server()
        try:
            bad_base = f"http://127.0.0.1:{llm_srv.port}/v1"
            (self.tela / "studio_config.json").write_text(
                json.dumps({"llm_api_base": bad_base, "llm_model": "m"}), encoding="utf8"
            )
            for _ in range(2):
                r_ai = await self.main_client.post(
                    "/prod/ai",
                    json={"base": bad_base, "model": "m", "instruction": "i", "text": "t"},
                    headers=self._post_headers(),
                )
                self.assertEqual(r_ai.status, 400)
                self.assertIn("未返回内容", (await r_ai.json())["detail"])
        finally:
            await llm_srv.close()

    async def test_seedvr2_queue_history_gap_recovers_without_losing_progress(self) -> None:
        job = "11111111-2222-3333-4444-555555555555"
        queue = {"queue_running": [], "queue_pending": [[1, job]]}
        history = {}

        async def read_queue(request):
            return web.json_response(queue)

        async def read_history(request):
            return web.json_response(history)

        app = web.Application()
        app.router.add_get("/queue", read_queue)
        app.router.add_get(f"/history/{job}", read_history)
        async with TestServer(app) as upstream:
            gateway = self.canvas_host.seed
            gateway.seed_url = str(upstream.make_url("")).rstrip("/")
            gateway._set_progress(job, 17)

            async def poll():
                response = await self.main_client.get(f"/seed/{job}")
                self.assertEqual(response.status, 200)
                return await response.json()

            self.assertEqual((await poll())["progress_text"], "排队中")
            queue["queue_running"] = queue.pop("queue_pending")
            self.assertEqual((await poll())["pct"], 17)
            queue["queue_running"] = []
            for record in [None, {}, {"status": {"status_str": "success"}}, {"outputs": []}]:
                if record is not None:
                    history[job] = record
                result = await poll()
                self.assertEqual(result["status"], "unknown")
                self.assertIn("reason", result)
                self.assertEqual(gateway.progress_state[job], 17)

            history[job] = {"outputs": {"7": {"images": [{"filename": "clip.mp4"}]}}}
            result = await poll()
            self.assertEqual(result["status"], "done")
            self.assertEqual(result["url"], "/seed/output/clip.mp4")
            self.assertNotIn(job, gateway.progress_state)
            self.assertNotIn(job, gateway._progress_ts)

            # A partial output must not mask an explicit execution error.
            history[job]["status"] = {"status_str": "error", "messages": [
                ["execution_error", {"exception_message": "显存不足"}],
            ]}
            self.assertEqual(await poll(), {"status": "error", "error": "显存不足"})
            history[job]["status"] = {"messages": [["execution_interrupted", {}]]}
            self.assertEqual((await poll())["status"], "canceled")

    async def test_seedvr2_early_exit_ws_robustness_progress_cap_and_shutdown(self) -> None:
        # Early exit detection fails fast without sleeping 100 times (M-1)
        exited_proc = SimpleNamespace(pid=555, poll=lambda: 1)
        seed_dir = self.root / "SeedVR2"
        seed_dir.mkdir(exist_ok=True)
        (seed_dir / "Start-SeedVR2.ps1").write_text("# exit 1", encoding="utf8")

        sup = ProcessSupervisor(
            self.here,
            self.root,
            probe=SystemProbe(self.here, port_open_fn=lambda _: False),
            popen_fn=lambda *a, **kw: exited_proc,
            process_lookup_fn=lambda pid: SimpleNamespace(create_time=lambda: 1.0, is_running=lambda: False),
        )
        gw = SeedVR2Gateway(
            self.here,
            self.canvas_host.workspace,
            sup,
            seed_url="http://127.0.0.1:1",
            ready_poll_interval=0.01,
            max_progress_entries=2,
        )
        from aiohttp import ClientSession

        async with ClientSession() as session:
            with self.assertRaises(web.HTTPServiceUnavailable) as ctx:
                await gw.ensure_ready(session)
            self.assertIn("提前退出", ctx.exception.text)

        # Progress state capacity cap works
        gw._set_progress("p1", 10)
        gw._set_progress("p2", 20)
        gw._set_progress("p3", 30)
        self.assertLessEqual(len(gw.progress_state), 2)
        self.assertIn("p3", gw.progress_state)

        # WS monitor tolerates malformed payloads, records valid progress, and respects shutdown()
        ws_app = web.Application()
        ws_connected = asyncio.Event()

        async def ws_handler(request):
            ws = web.WebSocketResponse()
            await ws.prepare(request)
            ws_connected.set()
            await ws.send_str("not-json")
            await ws.send_json({"type": "progress", "data": {"max": 10}})  # missing prompt_id
            await ws.send_json({"type": "progress", "data": {"prompt_id": "job-1", "value": 3, "max": 4}})
            try:
                await asyncio.sleep(30)
            except asyncio.CancelledError:
                pass
            return ws

        ws_app.router.add_get("/ws", ws_handler)
        ws_srv = TestServer(ws_app)
        await ws_srv.start_server()
        try:
            ws_gw = SeedVR2Gateway(
                self.here,
                self.canvas_host.workspace,
                sup,
                seed_url=f"http://127.0.0.1:{ws_srv.port}",
                ws_receive_timeout=5.0,
            )
            async with ClientSession() as session:
                task = asyncio.create_task(ws_gw._monitor_ws(session, "cid1"))
                ws_gw._ws_tasks.add(task)
                task.add_done_callback(ws_gw._ws_tasks.discard)
                await asyncio.wait_for(ws_connected.wait(), timeout=2.0)
                for _ in range(30):
                    if "job-1" in ws_gw.progress_state:
                        break
                    await asyncio.sleep(0.02)
                self.assertEqual(ws_gw.progress_state.get("job-1"), 75)
                await ws_gw.shutdown()
                self.assertEqual(len(ws_gw._ws_tasks), 0)
                self.assertTrue(task.done())
        finally:
            await ws_srv.close()

    async def test_run_host_cleans_up_runners_on_startup_failure(self) -> None:
        from backend import server as srv_mod

        cleaned: list[str] = []
        orig_cleanup = web.AppRunner.cleanup

        async def tracked_cleanup(self_runner):
            cleaned.append("cleaned")
            return await orig_cleanup(self_runner)

        call_count = 0

        async def fail_second_site(self_site):
            nonlocal call_count
            call_count += 1
            if call_count == 2:
                raise OSError("port 17891 in use")

        with (
            mock.patch.object(web.AppRunner, "cleanup", tracked_cleanup),
            mock.patch.object(web.TCPSite, "start", fail_second_site),
        ):
            with self.assertRaises(OSError):
                await srv_mod.run_host(main_port=0, native_port=0)
        self.assertEqual(len(cleaned), 2)

    async def test_release_holds_exclusive_work_gate_and_setup_rejects_unhashable_source(self) -> None:
        # 1. Mismatched work_gate + studio_gateway raises explicitly
        other_gate = WorkGate()
        with self.assertRaises(ValueError):
            CanvasHost(
                self.here,
                self.root,
                work_gate=other_gate,
                studio_gateway=self.canvas_host.studio,
            )

        # 2. Unhashable / non-string setup payload fields return 400 (never 500)
        for path, body in (
            ("/setup/install", {"kind": "studio", "source": ["mirror"]}),
            ("/setup/models", {"ids": ["m1"], "source": {"mirror": True}}),
        ):
            r = await self.main_client.post(path, json=body, headers=self._post_headers())
            self.assertEqual(r.status, 400)

        # 3. /tools/release holds WorkGate exclusively across network awaits
        old_delay = self.canvas_host.studio._release_delay
        self.canvas_host.studio._release_delay = 0.25
        try:
            rel_task = asyncio.create_task(
                self.main_client.post("/tools/release", json={}, headers=self._post_headers())
            )
            for _ in range(30):
                if self.canvas_host.work_gate.is_busy():
                    break
                await asyncio.sleep(0.01)
            self.assertTrue(self.canvas_host.work_gate.is_busy())
            r_dup = await self.main_client.post(
                "/tools/release", json={}, headers=self._post_headers()
            )
            self.assertEqual(r_dup.status, 400)
            r_mix = await self.main_client.post(
                "/prod/mix", json={"video": "x.mp4"}, headers=self._post_headers()
            )
            self.assertEqual(r_mix.status, 400)
            r_rel = await rel_task
            self.assertEqual(r_rel.status, 200)
        finally:
            self.canvas_host.studio._release_delay = old_delay
        self.assertFalse(self.canvas_host.work_gate.is_busy())


if __name__ == "__main__":
    unittest.main()
