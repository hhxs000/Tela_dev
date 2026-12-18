"""HTTP surface for the whitebox shot pipeline under /prod/whitebox/*."""

from __future__ import annotations

import copy
import urllib.parse
from pathlib import Path, PurePosixPath
from typing import Callable

from aiohttp import web

from backend.whitebox_service import WhiteboxNotFoundError, WhiteboxServiceError
from backend.whitebox_store import IMAGE_EXTENSIONS

MAX_UPLOAD_BYTES = 128 * 1024 * 1024
WHITEBOX_OUTPUT_ROLES = ("first", "mid", "last", "guide", "blend")
_MIME_BY_SUFFIX = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".bmp": "image/bmp",
    ".mp4": "video/mp4",
    ".json": "application/json",
    ".blend": "application/octet-stream",
}


def _file_url(job_id: str, relative: str) -> str:
    parts = [urllib.parse.quote(part, safe="") for part in str(relative).split("/")]
    return f"/prod/whitebox/file/{job_id}/" + "/".join(parts)


def _asset_url(asset_id: str) -> str:
    return "/prod/whitebox/asset-file/" + urllib.parse.quote(str(asset_id), safe="")


def _positive_number(value: object) -> float | None:
    try:
        number = float(value)  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return None
    return number if number > 0 else None


def _model_outputs(job: dict, service) -> dict:
    """Structured, typed outputs of a succeeded modeling job (canvas path view)."""
    if service is None:
        return {}
    job_id = str(job.get("id") or "")
    attempts = [
        item
        for item in (job.get("attempts") if isinstance(job.get("attempts"), list) else [])
        if isinstance(item, dict) and isinstance(item.get("render"), dict)
    ]
    current_n = int(job.get("currentAttempt") or 0)
    attempt = next(
        (a for a in attempts if int(a.get("n") or 0) == current_n and a.get("status") == "kept"),
        None,
    )
    if attempt is None:
        attempt = next((a for a in reversed(attempts) if a.get("status") == "kept"), None)
    if attempt is None:
        return {}
    render = attempt["render"]
    n = int(attempt.get("n") or 0)
    if n < 1:
        return {}
    prefix = f"attempt-{n:02d}/"
    outputs: dict[str, dict] = {}
    for role in WHITEBOX_OUTPUT_ROLES:
        value = str(render.get(role) or "")
        if (
            not value
            or value.startswith("/")
            or "\\" in value
            or ":" in value
            or ".." in PurePosixPath(value).parts
        ):
            continue
        relative = prefix + value
        try:
            path = service.artifact_path(job_id, relative)
        except Exception:
            continue
        try:
            if not path.is_file():
                continue
            size = path.stat().st_size
        except OSError:
            continue
        entry: dict = {
            "role": role,
            "path": str(path.resolve()),
            "url": _file_url(job_id, relative),
            "name": path.name,
            "mime": _MIME_BY_SUFFIX.get(path.suffix.lower(), "application/octet-stream"),
            "bytes": size,
        }
        if role == "guide":
            width = _positive_number(render.get("width"))
            height = _positive_number(render.get("height"))
            fps = _positive_number(render.get("fps"))
            frames = _positive_number(render.get("frames"))
            seconds = _positive_number(
                render.get("duration") if render.get("duration") is not None else render.get("seconds")
            )
            if seconds is None and fps and frames:
                seconds = frames / fps
            if width is not None:
                entry["width"] = int(width)
            if height is not None:
                entry["height"] = int(height)
            if fps is not None:
                entry["fps"] = float(fps)
            if frames is not None:
                entry["frames"] = int(frames)
            if seconds is not None:
                entry["seconds"] = round(float(seconds), 6)
        elif role in {"first", "mid", "last"}:
            width = _positive_number(render.get("width"))
            height = _positive_number(render.get("height"))
            if width is not None:
                entry["width"] = int(width)
            if height is not None:
                entry["height"] = int(height)
        outputs[role] = entry
    return outputs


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


def public_job(job: dict, service: WhiteboxService | None = None) -> dict:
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
    if out.get("pipeline") == "modeling":
        out["outputs"] = _model_outputs(out, service) if out.get("status") == "succeeded" else {}
    return out


class WhiteboxApi:
    def __init__(
        self,
        service: WhiteboxService,
        *,
        resolve_media: Callable[[str], str] | None = None,
        max_upload_bytes: int = MAX_UPLOAD_BYTES,
    ) -> None:
        self.service = service
        self.resolve_media = resolve_media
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
        path = self.service.asset_path(record["id"])
        return {"asset": record, "path": str(path), "url": _asset_url(record["id"])}

    def _file_response(self, path: Path) -> web.FileResponse:
        response = web.FileResponse(path)
        suffix = path.suffix.lower()
        mime = _MIME_BY_SUFFIX.get(suffix)
        if mime:
            response.content_type = mime
        if suffix == ".blend":
            response.headers["Content-Disposition"] = 'attachment; filename="scene.blend"'
            response.content_type = "application/octet-stream"
        return response

    def _model_payload(self, payload: dict) -> dict:
        """Resolve requested local reference images into registered assets."""
        out = copy.deepcopy(payload)
        raw_paths = out.pop("refPaths", None)
        if raw_paths is None:
            return out
        if not isinstance(raw_paths, list):
            raise ValueError("参考图列表无效")
        existing = out.get("refAssetIds") or []
        if not isinstance(existing, list):
            raise ValueError("参考图列表无效")
        if len(raw_paths) + len(existing) > 9:
            raise ValueError("参考图最多 9 张")
        ids = [str(item or "") for item in existing if str(item or "")]
        for item in raw_paths:
            if not isinstance(item, str) or not item.strip():
                raise ValueError("参考图路径无效")
            if self.resolve_media is None:
                raise ValueError("未配置本地素材解析器，无法使用参考图路径")
            try:
                resolved = self.resolve_media(item)
            except Exception:
                raise ValueError("参考图不存在或不在已接入的目录中") from None
            path = Path(str(resolved))
            if path.suffix.lower() not in IMAGE_EXTENSIONS:
                raise ValueError("参考图只支持 PNG/JPEG/WebP/BMP 图片")
            if not path.is_file():
                raise ValueError("参考图不存在或不在已接入的目录中")
            try:
                data = path.read_bytes()
            except OSError:
                raise ValueError("参考图无法读取") from None
            record = self.service.add_asset(path.name, data)
            ids.append(record["id"])
        out["refAssetIds"] = ids
        return out

    def _modeling_job(self, job_id: str) -> dict:
        job = self.service.get(job_id)
        if job.get("pipeline") != "modeling":
            raise WhiteboxNotFoundError("任务不存在")
        return job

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
        if tail == "model-jobs":
            if method == "GET":
                try:
                    limit = int(request.query.get("limit") or 50)
                except ValueError:
                    limit = 50
                jobs = [
                    public_job(item, self.service)
                    for item in self.service.list_modeling(max(1, min(limit, 200)))
                ]
                return web.json_response({"jobs": jobs})
            if method == "POST":
                payload = self._model_payload(await self._json(request))
                job = self.service.submit_modeling(payload)
                return web.json_response(public_job(job, self.service))
            raise self._method_not_allowed(request, {"GET", "POST"})
        if tail.startswith("model-jobs/"):
            parts = tail.split("/")
            if len(parts) == 2:
                job_id = parts[1]
                if method == "GET":
                    job = self._modeling_job(job_id)
                    return web.json_response(public_job(job, self.service))
                raise self._method_not_allowed(request, {"GET"})
            if len(parts) == 3 and parts[2] == "cancel":
                if method != "POST":
                    raise self._method_not_allowed(request, {"POST"})
                job = self._modeling_job(parts[1])
                return web.json_response(public_job(self.service.cancel(job["id"]), self.service))
        if tail.startswith("asset-file/"):
            if method != "GET":
                raise self._method_not_allowed(request, {"GET"})
            asset_id = tail[len("asset-file/") :]
            if not asset_id or "/" in asset_id:
                raise WhiteboxNotFoundError("文件不存在")
            try:
                path = self.service.asset_path(asset_id)
            except ValueError:
                raise WhiteboxNotFoundError("文件不存在") from None
            return self._file_response(path)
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
            return self._file_response(path)
        raise web.HTTPNotFound(text="白模接口不存在")
