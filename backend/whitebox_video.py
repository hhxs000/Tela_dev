"""Bridge from a rendered whitebox attempt to the existing local Tela video queue."""

from __future__ import annotations

import json
import math
import os
import secrets
import shutil
import subprocess
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Callable

from backend.whitebox_blender import WhiteboxBlenderError, probe_video_info

MAX_EXTRA_REFS = 9


class WhiteboxVideoError(RuntimeError):
    pass


class WhiteboxVideoCancelled(WhiteboxVideoError):
    pass


def _multipart_file(data: bytes, filename: str, boundary: str) -> bytes:
    safe = filename.replace('"', "_").replace("\r", "_").replace("\n", "_")
    return (
        f"--{boundary}\r\n"
        f'Content-Disposition: form-data; name="file"; filename="{safe}"\r\n'
        "Content-Type: application/octet-stream\r\n\r\n"
    ).encode("utf8") + data + f"\r\n--{boundary}--\r\n".encode("utf8")


class StudioVideoGateway:
    def __init__(
        self,
        studio_url: str = "http://127.0.0.1:17860",
        *,
        poll_interval: float = 0.5,
        probe_fn: Callable[[Path], dict] | None = None,
        strip_audio_fn: Callable[[Path], None] | None = None,
        sleep_fn: Callable[[float], None] = time.sleep,
        now_fn: Callable[[], float] = time.monotonic,
    ) -> None:
        self.studio_url = str(studio_url).rstrip("/")
        self.poll_interval = float(poll_interval)
        self._probe_fn = probe_fn or probe_video_info
        self._strip_audio_fn = strip_audio_fn or self._default_strip_audio
        self._sleep = sleep_fn
        self._now = now_fn

    def _raw(self, method: str, path: str, data: bytes | None, headers: dict, timeout: float) -> tuple[int, bytes]:
        request = urllib.request.Request(
            self.studio_url + path,
            data=data,
            method=method,
            headers=headers,
        )
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        try:
            with opener.open(request, timeout=timeout) as response:
                return int(response.status), response.read()
        except urllib.error.HTTPError as error:
            return int(error.code), error.read() if hasattr(error, "read") else b""
        except Exception as error:
            raise WhiteboxVideoError(f"无法连接本机 Studio（{path}）：{type(error).__name__}") from None

    def _json(self, method: str, path: str, payload: object | None = None, *, timeout: float = 60.0) -> dict:
        data = None if payload is None else json.dumps(payload, ensure_ascii=False).encode("utf8")
        headers = {"Accept": "application/json"}
        if data is not None:
            headers["Content-Type"] = "application/json"
        status, body = self._raw(method, path, data, headers, timeout)
        text = body.decode("utf8", "replace")
        if status >= 400:
            raise WhiteboxVideoError(f"Studio {path} 返回 {status}：{text[-500:]}")
        try:
            decoded = json.loads(text)
        except ValueError:
            raise WhiteboxVideoError(f"Studio {path} 返回的不是 JSON") from None
        if not isinstance(decoded, dict):
            raise WhiteboxVideoError(f"Studio {path} 返回格式无效")
        return decoded

    def health(self, timeout: float = 2.0) -> dict:
        try:
            data = self._json("GET", "/api/status", timeout=timeout)
            return {"available": True, "version": str(data.get("version") or "")}
        except WhiteboxVideoError:
            return {"available": False, "version": ""}

    def _upload_file(self, path: Path) -> str:
        try:
            data = path.read_bytes()
        except OSError as error:
            raise WhiteboxVideoError(f"无法读取待上传素材 {path.name}：{error}") from None
        if not data:
            raise WhiteboxVideoError(f"待上传素材为空：{path.name}")
        boundary = "----TelaWhitebox" + secrets.token_hex(8)
        body = _multipart_file(data, path.name, boundary)
        headers = {
            "Accept": "application/json",
            "Content-Type": f"multipart/form-data; boundary={boundary}",
        }
        status, raw = self._raw("POST", "/api/upload", body, headers, 120.0)
        text = raw.decode("utf8", "replace")
        if status >= 400:
            raise WhiteboxVideoError(f"Studio 上传素材失败（{status}）：{text[-300:]}")
        try:
            decoded = json.loads(text)
            uploaded = str(decoded.get("path") or "")
        except (ValueError, AttributeError):
            uploaded = ""
        if not uploaded:
            raise WhiteboxVideoError("Studio 上传没有返回本地路径")
        return uploaded

    def _default_strip_audio(self, path: Path) -> None:
        ffmpeg = shutil.which("ffmpeg")
        if not ffmpeg:
            raise WhiteboxVideoError("成片含音轨且未找到 FFmpeg，无法保证无声成片")
        tmp = path.with_name(path.stem + ".silent.mp4")
        try:
            result = subprocess.run(
                [ffmpeg, "-y", "-v", "error", "-i", str(path), "-an", "-c:v", "copy", str(tmp)],
                capture_output=True,
                timeout=180,
            )
        except (OSError, subprocess.SubprocessError) as error:
            raise WhiteboxVideoError(f"去除成片音轨失败：{error}") from None
        if result.returncode != 0 or not tmp.is_file():
            tmp.unlink(missing_ok=True)
            raise WhiteboxVideoError("去除成片音轨失败")
        os.replace(tmp, path)

    def _cancel_provider(self, provider_job_id: str) -> None:
        try:
            snapshot = self._json("GET", "/api/task", timeout=5.0)
            queue = snapshot.get("queue") if isinstance(snapshot.get("queue"), dict) else {}
            active = queue.get("active") if isinstance(queue.get("active"), dict) else {}
            if str(active.get("id") or "") == provider_job_id:
                self._json("POST", "/api/task/cancel", {}, timeout=5.0)
                return
            pending = queue.get("pending") if isinstance(queue.get("pending"), list) else []
            if any(isinstance(item, dict) and str(item.get("id") or "") == provider_job_id for item in pending):
                self._json("DELETE", "/api/queue/" + urllib.parse.quote(provider_job_id, safe=""), timeout=5.0)
        except Exception:
            # Best effort only: never take down another worker when unsure.
            pass

    def _copy_result(self, task: dict, output_path: Path) -> None:
        result = task.get("result") if isinstance(task.get("result"), dict) else {}
        local = str(result.get("path") or task.get("output_path") or "")
        output_path.parent.mkdir(parents=True, exist_ok=True)
        part = output_path.with_name(output_path.name + ".part")
        if local and Path(local).is_file():
            shutil.copy2(local, part)
        else:
            url = str(result.get("url") or task.get("result_url") or task.get("orig_url") or "")
            if not url:
                raise WhiteboxVideoError("Studio 已完成但未返回可读取的成片路径")
            full = url if url.startswith("http://") or url.startswith("https://") else self.studio_url + url
            request = urllib.request.Request(full, method="GET")
            opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
            try:
                with opener.open(request, timeout=120) as response:
                    part.write_bytes(response.read())
            except Exception as error:
                part.unlink(missing_ok=True)
                raise WhiteboxVideoError(f"下载 Studio 成片失败：{type(error).__name__}") from None
        if not part.is_file() or part.stat().st_size <= 0:
            part.unlink(missing_ok=True)
            raise WhiteboxVideoError("Studio 成片为空或不存在")
        os.replace(part, output_path)

    def generate(
        self,
        *,
        prompt: str,
        first_frame: Path,
        last_frame: Path,
        guide: Path,
        refs: list[Path],
        aspect: str,
        mp: str,
        seconds: float,
        output_path: Path,
        job_key: str,
        on_submit: Callable[[str], None] | None = None,
        cancel_event: threading.Event | None = None,
        timeout: float = 1800.0,
    ) -> dict:
        def cancelled() -> bool:
            return cancel_event is not None and cancel_event.is_set()

        if cancelled():
            raise WhiteboxVideoCancelled("已取消")
        if not prompt.strip():
            raise WhiteboxVideoError("视频提示词为空")
        if len(refs) > MAX_EXTRA_REFS:
            raise WhiteboxVideoError(f"参考图最多 {MAX_EXTRA_REFS} 张")
        # The local H3 Ref2VA "shots" route treats the guide video as a video
        # reference and reproduces the greybox almost verbatim (verified on the
        # real host). Whole-frame video inpaint is the route that actually turns
        # the whitebox into live-action pixels while keeping its layout/motion.
        paths = [Path(guide), *[Path(item) for item in refs]]
        for path in paths:
            if not path.is_file() or path.stat().st_size <= 0:
                raise WhiteboxVideoError(f"缺少待提交素材：{path.name}")
        uploaded: list[str] = []
        for path in paths:
            if cancelled():
                raise WhiteboxVideoCancelled("已取消")
            uploaded.append(self._upload_file(path))
        guide_remote, *refs_remote = uploaded
        payload: dict = {
            "prompt": prompt,
            "seconds": float(seconds),
            "aspect": str(aspect or "16:9"),
            # The 6GB device cannot hold the 0.5MP inpaint pass. A custom
            # 640x360 request (actual 640x352/5.0s) was validated on the real
            # machine; it is deliberately independent of the preview mp patch.
            "mp": "custom",
            "size": "640x360",
            "video_submode": "inpaint",
            "canvas_path": guide_remote,
            "denoise": 0.95,
            "ref_items": refs_remote,
            "audio_mode": "none",
            "batch_count": 1,
            "seed": -1,
        }
        if cancelled():
            raise WhiteboxVideoCancelled("已取消")
        def preview_once() -> dict:
            result = self._json("POST", "/api/preview-cmd", {"task": "video", "params": payload}, timeout=120.0)
            readiness = result.get("readiness") if isinstance(result.get("readiness"), dict) else {}
            conflicts = result.get("conflicts") if isinstance(result.get("conflicts"), list) else []
            if readiness.get("ready") is not True:
                reasons = readiness.get("reasons") or []
                detail = "；".join(str(item) for item in reasons if str(item).strip()) or "预检未就绪"
                raise WhiteboxVideoError("视频预检未通过：" + detail[:600])
            # Studio reports some low-VRAM constraints as non-hard warnings
            # with a deterministic fix_patch. Apply those patches once instead
            # of rejecting a generation the installed service says is ready.
            hard = [
                item for item in conflicts
                if isinstance(item, dict) and (item.get("hard") is True or str(item.get("severity") or "").lower() in {"error", "fatal"})
            ]
            if hard:
                detail = "；".join(str(item.get("message") or item) for item in hard)
                raise WhiteboxVideoError("视频预检存在硬冲突：" + detail[:600])
            return result

        preview = preview_once()
        fixable = [
            item for item in (preview.get("conflicts") or [])
            if isinstance(item, dict) and isinstance(item.get("fix_patch"), dict) and item["fix_patch"]
        ]
        if fixable:
            patched = False
            for item in fixable:
                for key, value in item["fix_patch"].items():
                    if key in {"mp", "size", "aspect", "seconds", "steps", "gpu_limit", "spark_mode", "window_mode", "audio_mode", "denoise"}:
                        if payload.get(key) != value:
                            payload[key] = value
                            patched = True
            if patched:
                preview_once()
        if cancelled():
            raise WhiteboxVideoCancelled("已取消")
        response = self._json("POST", "/api/generate/video", payload, timeout=120.0)
        tasks = response.get("tasks") if isinstance(response.get("tasks"), list) else []
        provider_job = str((tasks[0] if tasks and isinstance(tasks[0], dict) else {}).get("id") or "")
        if not provider_job:
            raise WhiteboxVideoError("Studio 未返回视频任务编号")
        if on_submit is not None:
            on_submit(provider_job)

        deadline = self._now() + max(0.01, float(timeout))
        task: dict = {}
        while True:
            if cancelled():
                self._cancel_provider(provider_job)
                raise WhiteboxVideoCancelled("已取消")
            if self._now() > deadline:
                self._cancel_provider(provider_job)
                raise WhiteboxVideoError("本机视频生成超过等待上限")
            envelope = self._json(
                "GET", "/api/history/" + urllib.parse.quote(provider_job, safe=""), timeout=30.0
            )
            current = envelope.get("task") if isinstance(envelope.get("task"), dict) else {}
            state = str(current.get("status") or "").lower()
            if state in {"done", "completed", "succeeded"}:
                task = current
                break
            if state in {"failed", "error", "canceled", "cancelled"}:
                detail = str(current.get("error") or current.get("progress_text") or state)[:600]
                raise WhiteboxVideoError("本机视频生成失败：" + detail)
            self._sleep(min(self.poll_interval, max(0.01, deadline - self._now())))

        output = Path(output_path)
        self._copy_result(task, output)
        try:
            info = self._probe_fn(output)
        except (WhiteboxBlenderError, OSError, ValueError) as error:
            raise WhiteboxVideoError(f"成片无法解码或探测：{error}") from None
        duration = float(info.get("duration") or 0.0)
        low, high = seconds - 0.2, seconds + 0.35
        if duration < low or duration > high:
            raise WhiteboxVideoError(f"成片时长不符合请求：{duration:.3f} 秒（期望约 {seconds:g} 秒）")
        try:
            if int(info.get("width") or 0) <= 0 or int(info.get("height") or 0) <= 0:
                raise ValueError
            if int(info.get("nb_frames") or 0) <= 0:
                raise ValueError
        except (TypeError, ValueError):
            raise WhiteboxVideoError("成片缺少有效视频流或帧") from None
        if bool(info.get("has_audio")):
            self._strip_audio_fn(output)
            try:
                rechecked = self._probe_fn(output)
            except Exception as error:
                raise WhiteboxVideoError(f"去音轨后无法重新验证成片：{error}") from None
            if bool(rechecked.get("has_audio")):
                raise WhiteboxVideoError("成片仍包含音轨，无法交付无声版本")
            info = rechecked
        return {
            "providerJobId": provider_job,
            "file": str(output),
            "width": int(info.get("width") or 0),
            "height": int(info.get("height") or 0),
            "fps": float(info.get("fps") or 0.0),
            "nbFrames": int(info.get("nb_frames") or 0),
            "seconds": float(info.get("duration") or 0.0),
            "hasAudio": bool(info.get("has_audio")),
        }
