"""Persistent, path-contained storage for the Blender whitebox pipeline."""

from __future__ import annotations

import copy
import hashlib
import json
import os
import re
import secrets
import shutil
import threading
from datetime import datetime, timezone
from pathlib import Path, PurePosixPath

JOB_ID_RE = re.compile(r"^wb_[0-9a-f]{10}$")
ASSET_ID_RE = re.compile(r"^asset_[0-9a-f]{10}$")
ALLOWED_STATUSES = frozenset({"queued", "running", "succeeded", "failed", "cancelled"})
IMAGE_EXTENSIONS = frozenset({".png", ".jpg", ".jpeg", ".webp", ".bmp"})
BLEND_EXTENSION = ".blend"
DEFAULT_MAX_ASSET_BYTES = 128 * 1024 * 1024


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds")


def _atomic_json(path: Path, value: object) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + f".{secrets.token_hex(4)}.tmp")
    tmp.write_text(json.dumps(value, ensure_ascii=False, indent=2), encoding="utf8")
    os.replace(tmp, path)


def _safe_name(filename: str) -> str:
    # Browser multipart filenames can carry either slash. Never use the raw
    # string for storage; keep a cleaned display name in metadata only.
    name = Path(str(filename or "").replace("\\", "/")).name
    name = "".join(ch if ch >= " " and ch not in '<>:"/\\|?*' else "_" for ch in name).strip(" .")
    return name[:180] or "upload"


def _key(value: object, pattern: re.Pattern[str], label: str) -> str:
    text = str(value or "")
    if not pattern.fullmatch(text):
        raise ValueError(f"{label}无效")
    return text


class WhiteboxStore:
    """The only owner of whitebox files on disk. Callers get relative paths."""

    def __init__(self, root: Path, *, max_asset_bytes: int = DEFAULT_MAX_ASSET_BYTES) -> None:
        self.root = Path(root).resolve()
        self.uploads_dir = self.root / "uploads"
        self.jobs_dir = self.root / "jobs"
        self.max_asset_bytes = max_asset_bytes
        self._lock = threading.RLock()
        self.uploads_dir.mkdir(parents=True, exist_ok=True)
        self.jobs_dir.mkdir(parents=True, exist_ok=True)
        self.recover_interrupted()

    def _job_path(self, job_id: str) -> Path:
        return self.jobs_dir / _key(job_id, JOB_ID_RE, "任务编号") / "job.json"

    def job_dir(self, job_id: str) -> Path:
        return self.jobs_dir / _key(job_id, JOB_ID_RE, "任务编号")

    def _asset_dir(self, asset_id: str) -> Path:
        return self.uploads_dir / _key(asset_id, ASSET_ID_RE, "素材编号")

    def add_asset(self, filename: str, data: bytes) -> dict:
        if not isinstance(data, (bytes, bytearray)) or not data:
            raise ValueError("素材为空")
        if len(data) > self.max_asset_bytes:
            raise ValueError("素材超过大小上限")
        name = _safe_name(filename)
        suffix = Path(name).suffix.lower()
        if suffix in IMAGE_EXTENSIONS:
            kind = "image"
        elif suffix == BLEND_EXTENSION:
            kind = "blend"
        else:
            raise ValueError("只支持图片（PNG/JPEG/WebP/BMP）或 .blend 文件")
        asset_id = "asset_" + secrets.token_hex(5)
        folder = self._asset_dir(asset_id)
        folder.mkdir(parents=True, exist_ok=False)
        stored = folder / f"source{suffix}"
        stored.write_bytes(bytes(data))
        record = {
            "id": asset_id,
            "name": name,
            "kind": kind,
            "bytes": len(data),
            "sha256": hashlib.sha256(data).hexdigest(),
            "relPath": stored.relative_to(self.root).as_posix(),
        }
        _atomic_json(folder / "asset.json", record)
        return copy.deepcopy(record)

    def asset(self, asset_id: str) -> dict:
        folder = self._asset_dir(str(asset_id))
        try:
            record = json.loads((folder / "asset.json").read_text("utf8"))
        except (OSError, ValueError):
            raise ValueError("素材不存在") from None
        if not isinstance(record, dict) or record.get("id") != asset_id:
            raise ValueError("素材记录无效")
        return record

    def asset_path(self, asset_id: str) -> Path:
        return self.asset_path_from_record(self.asset(asset_id))

    def asset_path_from_record(self, record: dict) -> Path:
        aid = _key(record.get("id"), ASSET_ID_RE, "素材编号")
        path = (self.root / str(record.get("relPath") or "")).resolve()
        folder = self._asset_dir(aid).resolve()
        if not path.is_relative_to(folder):
            raise ValueError("素材路径越界")
        return path

    def create_job(self, source: dict, limits: dict, pipeline: str = "shot") -> dict:
        pipeline = str(pipeline or "shot")
        if pipeline not in {"shot", "modeling"}:
            raise ValueError("任务管线无效")
        job_id = "wb_" + secrets.token_hex(5)
        now = _now()
        with self._lock:
            sequence = max((item.get("sequence", 0) for item in self.list(limit=500)), default=0) + 1
            job = {
                "schemaVersion": 1,
                "id": job_id,
                "sequence": sequence,
                "pipeline": pipeline,
                "status": "queued",
                "stage": "queued",
                "source": copy.deepcopy(source),
                "limits": copy.deepcopy(limits),
                "attempts": [],
                "events": [],
                "error": "",
                "createdAt": now,
                "updatedAt": now,
            }
            if pipeline == "shot":
                job["video"] = {"status": "idle"}
            _atomic_json(self._job_path(job_id), job)
        return copy.deepcopy(job)

    def load(self, job_id: str) -> dict:
        with self._lock:
            path = self._job_path(job_id)
            try:
                record = json.loads(path.read_text("utf8"))
            except FileNotFoundError:
                raise ValueError("任务不存在") from None
            except (OSError, ValueError):
                raise ValueError("任务记录损坏") from None
        if not isinstance(record, dict) or record.get("id") != job_id:
            raise ValueError("任务记录无效")
        return record

    def save(self, job: dict) -> dict:
        if not isinstance(job, dict):
            raise ValueError("任务记录无效")
        job_id = _key(job.get("id"), JOB_ID_RE, "任务编号")
        status = job.get("status")
        if status not in ALLOWED_STATUSES:
            raise ValueError("任务状态无效")
        with self._lock:
            job = copy.deepcopy(job)
            job["updatedAt"] = _now()
            _atomic_json(self._job_path(job_id), job)
        return copy.deepcopy(job)

    def list(self, limit: int = 50) -> list[dict]:
        try:
            count = max(1, min(int(limit), 500))
        except (TypeError, ValueError):
            count = 50
        with self._lock:
            entries: list[dict] = []
            for folder in self.jobs_dir.iterdir():
                if not folder.is_dir() or not JOB_ID_RE.fullmatch(folder.name):
                    continue
                try:
                    entries.append(self.load(folder.name))
                except ValueError:
                    continue
        entries.sort(key=lambda j: (j.get("createdAt", ""), j.get("sequence", 0), j.get("id", "")), reverse=True)
        return entries[:count]

    def recover_interrupted(self) -> list[str]:
        recovered: list[str] = []
        with self._lock:
            for job in self.list(limit=500):
                if job.get("status") not in {"queued", "running"}:
                    continue
                job["status"] = "failed"
                job["stage"] = "interrupted"
                job["error"] = "服务重启中断"
                job.setdefault("events", []).append(
                    {"at": _now(), "stage": "interrupted", "status": "failed", "message": "服务重启中断"}
                )
                self.save(job)
                recovered.append(job["id"])
        return recovered

    def delete(self, job_id: str) -> None:
        with self._lock:
            folder = self.job_dir(job_id)
            if not folder.exists():
                raise ValueError("任务不存在")
            shutil.rmtree(folder)

    def resolve_file(self, job_id: str, relative: str) -> Path:
        folder = self.job_dir(job_id).resolve()
        text = str(relative or "")
        if not text or "\\" in text or ":" in text:
            raise ValueError("文件路径无效")
        raw_parts = text.split("/")
        if PurePosixPath(text).is_absolute() or any(part in ("", ".", "..") for part in raw_parts):
            raise ValueError("文件路径无效")
        candidate = (folder / Path(*raw_parts)).resolve()
        if not candidate.is_relative_to(folder):
            raise ValueError("文件路径越界")
        return candidate
