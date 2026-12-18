"""HTTP surface for the whitebox shot pipeline under /prod/whitebox/*."""

from __future__ import annotations

import copy
import urllib.parse
from pathlib import PurePosixPath

from aiohttp import web

from backend.whitebox_service import WhiteboxNotFoundError, WhiteboxServiceError

MAX_UPLOAD_BYTES = 128 * 1024 * 1024


def _file_url(job_id: str, relative: str) -> str:
    parts = [urllib.parse.quote(part, safe="") for part in str(relative).split("/")]
    return f"/prod/whitebox/file/{job_id}/" + "/".join(parts)


def _attempt_artifacts(job_id: str, attempt: dict) -> dict:
    result: dict[str, str] = {}
    n = int(attempt.get("n") or 0)
    prefix = f"attempt-{n:02d}/"
    render = attempt.get("render") if isinstance(attempt.get("render"), dict) else {}
    for key in ("blend", "first", "last", "mid", "guide", "meta"):
        value = str(render.get(key) or "")
        if value and not value.startswith("/") and ".." not in PurePosixPath(value).parts:
            result[key] = _file_url(job_id, prefix + value)
    script = str(attempt.get("script") or "")
    if script and not script.startswith("/") and ".." not in PurePosixPath(script).parts:
        result["script"] = _file_url(job_id, script)
    return result


def public_job(job: dict) -> dict:
    """Return a browser-safe task snapshot with derived URLs only."""
    out = copy.deepcopy(job)
    job_id = str(out.get("id") or "")
    attempts = out.get("attempts") if isinstance(out.get("attempts"), list) else []
    for attempt in attempts:
        if isinstance(attempt, dict):
            attempt["artifacts"] = _attempt_artifacts(job_id, attempt)
    artifacts: dict[str, str] = {}
    current_n = int(out.get("currentAttempt") or 0)
    current = next((a for a in attempts if isinstance(a, dict) and int(a.get("n") or 0) == current_n), None)
    if current is None:
        with_renders = [a for a in attempts if isinstance(a, dict) and a.get("render")]
        current = with_renders[-1] if with_renders else (attempts[-1] if attempts else None)
    if isinstance(current, dict):
        artifacts.update(_attempt_artifacts(job_id, current))
    video = out.get("video") if isinstance(out.get("video"), dict) else {}
    if video.get("status") == "done" and video.get("file"):
        artifacts["final"] = _file_url(job_id, str(video["file"]))
    out["artifacts"] = artifacts
    return out


class WhiteboxApi:
    def __init__(self, service: WhiteboxService, *, max_upload_bytes: int = MAX_UPLOAD_BYTES) -> None:
        self.service = service
        self.max_upload_bytes = int(max_upload_bytes)

    async def handle(self, request: web.Request) -> web.StreamResponse:
        try:
            return await self._dispatch(request)
        except web.HTTPException:
            raise
        except WhiteboxNotFoundError as error:
            return web.json_response({"detail": str(error) or "任务不存在"}, status=404)
        except ValueError as error:
            return web.json_response({"detail": str(error) or "请求无效"}, status=400)
        except WhiteboxServiceError as error:
            return web.json_response({"detail": str(error) or "白模服务失败"}, status=400)
        except Exception:
            return web.json_response({"detail": "白模服务内部错误"}, status=500)

    async def _json(self, request: web.Request) -> dict:
        try:
            payload = await request.json()
        except Exception:
            raise ValueError("请求体必须是 JSON 对象") from None
        if not isinstance(payload, dict):
            raise ValueError("请求体必须是 JSON 对象")
        return payload

    def _method_not_allowed(self, request: web.Request, allowed: set[str]) -> web.HTTPMethodNotAllowed:
        return web.HTTPMethodNotAllowed(request.method, allowed)

    async def _upload(self, request: web.Request) -> dict:
        try:
            post = await request.post()
        except Exception:
            raise ValueError("上传格式无效") from None
        field = post.get("file")
        if field is None or not hasattr(field, "file"):
            raise ValueError("请提供上传文件字段 file")
        data = field.file.read()
        if len(data) > self.max_upload_bytes:
            raise ValueError("上传文件超过大小上限")
        if not data:
            raise ValueError("上传文件为空")
        record = self.service.add_asset(str(getattr(field, "filename", "") or "upload.bin"), data)
        return {"asset": record}

    async def _dispatch(self, request: web.Request) -> web.StreamResponse:
        tail = str(request.match_info.get("tail") or "").strip("/")
        method = request.method.upper()
        if tail == "health":
            if method != "GET":
                raise self._method_not_allowed(request, {"GET"})
            return web.json_response(self.service.health())
        if tail == "assets":
            if method != "POST":
                raise self._method_not_allowed(request, {"POST"})
            return web.json_response(await self._upload(request))
        if tail == "jobs":
            if method == "GET":
                try:
                    limit = int(request.query.get("limit") or 50)
                except ValueError:
                    limit = 50
                jobs = [public_job(item) for item in self.service.list(max(1, min(limit, 200)))]
                return web.json_response({"jobs": jobs})
            if method == "POST":
                job = self.service.submit_generation(await self._json(request))
                return web.json_response(public_job(job))
            raise self._method_not_allowed(request, {"GET", "POST"})
        if tail == "jobs/import":
            if method != "POST":
                raise self._method_not_allowed(request, {"POST"})
            job = self.service.submit_import(await self._json(request))
            return web.json_response(public_job(job))
        if tail.startswith("jobs/"):
            parts = tail.split("/")
            if len(parts) == 2:
                job_id = parts[1]
                if method == "GET":
                    return web.json_response(public_job(self.service.get(job_id)))
                if method == "DELETE":
                    self.service.delete(job_id)
                    return web.Response(status=204)
                raise self._method_not_allowed(request, {"GET", "DELETE"})
            if len(parts) == 3 and parts[2] in {"cancel", "retry", "retry-video"}:
                job_id, action = parts[1], parts[2]
                if method != "POST":
                    raise self._method_not_allowed(request, {"POST"})
                if action == "cancel":
                    return web.json_response(public_job(self.service.cancel(job_id)))
                if action == "retry-video":
                    return web.json_response(public_job(self.service.retry_video(job_id)))
                return web.json_response(public_job(self.service.retry(job_id)))
        if tail.startswith("file/"):
            if method != "GET":
                raise self._method_not_allowed(request, {"GET"})
            rest = tail[len("file/") :]
            if "/" not in rest:
                raise WhiteboxNotFoundError("文件不存在")
            job_id, relative = rest.split("/", 1)
            path = self.service.artifact_path(job_id, relative)
            if not path.is_file():
                raise WhiteboxNotFoundError("文件不存在")
            response = web.FileResponse(path)
            suffix = path.suffix.lower()
            if suffix == ".blend":
                response.headers["Content-Disposition"] = 'attachment; filename="scene.blend"'
                response.content_type = "application/octet-stream"
            elif suffix == ".mp4":
                response.content_type = "video/mp4"
            elif suffix == ".png":
                response.content_type = "image/png"
            elif suffix == ".json":
                response.content_type = "application/json"
            return response
        raise web.HTTPNotFound(text="白模接口不存在")
