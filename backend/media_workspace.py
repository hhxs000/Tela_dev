"""Consolidated MediaWorkspace deep module: path security, library index, vault moves, staging, trash & thumbnails."""

from __future__ import annotations

import base64
import csv
import hashlib
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import uuid
from datetime import datetime
from pathlib import Path, PureWindowsPath
from typing import Callable, Iterable
from urllib.parse import quote, urlsplit

from PIL import Image, ImageOps, UnidentifiedImageError

from backend.atomic_io import atomic_copy_file, sha256_file
from backend.media_cli import MediaCLI

MEDIA_TYPES: dict[str, str] = {
    ext: kind
    for kind, exts in {
        "image": "png jpg jpeg webp bmp",
        "video": "mp4 mov mkv avi webm",
        "audio": "wav mp3 m4a flac ogg",
    }.items()
    for ext in exts.split()
}

GENERATED_SUFFIXES = frozenset(
    {".png", ".jpg", ".jpeg", ".webp", ".mp4", ".webm", ".mov", ".mkv"}
)

FRAME_NAME_PATTERN = re.compile(r"[A-Za-z0-9_.-]+\.png")
SCENE_FILE_PATTERN = re.compile(r"scene_[0-9a-f]{10}(?:_(?:guide|first|last))?\.(?:mp4|png)")
AUDIO_SUFFIXES = frozenset({"wav", "mp3", "m4a", "flac", "ogg"})
SUBTITLE_SUFFIXES = frozenset({"srt", "ass"})
AUDIO_CONTENT_TYPES: dict[str, str] = {
    "wav": "audio/wav",
    "mp3": "audio/mpeg",
    "m4a": "audio/mp4",
    "flac": "audio/flac",
    "ogg": "audio/ogg",
}
SUBTITLE_CONTENT_TYPES: dict[str, str] = {"srt": "text/plain", "ass": "text/x-ssa"}
EXPORT_MOVIE_BUCKET = "剪辑成片"
SEED_MOVIE_BUCKET = "SeedVR2"
AUDIO_NAME_PATTERN = re.compile(r"[A-Za-z0-9_.-]+\.(?:wav|mp3|m4a|flac|ogg)", re.IGNORECASE)
SUBTITLE_NAME_PATTERN = re.compile(r"[A-Za-z0-9_.-]+\.(?:srt|ass)", re.IGNORECASE)

HIDDEN_FLAGS = getattr(subprocess, "CREATE_NO_WINDOW", 0)
_INVALID_FOLDER_CHARS = re.compile(r'[\\/:*?"<>|\x00-\x1f]')
MAX_SOURCE_URL = 2000


def normalize_library_source(raw: object) -> str:
    value = str(raw or "").strip()
    if not value:
        return ""
    if len(value) > MAX_SOURCE_URL:
        raise ValueError("来源网址过长")
    parts = urlsplit(value)
    if parts.scheme not in ("http", "https") or not parts.hostname:
        raise ValueError("来源网址只支持 http:// 或 https://")
    return value


class PathSecurityError(PermissionError):
    """Raised when a path escapes its allowed root or uses unsafe links/streams."""


class ResourceNotFoundError(FileNotFoundError):
    """Raised when a requested root, folder, or media file does not exist."""


def _is_junction(path: Path) -> bool:
    checker = getattr(os.path, "isjunction", None)
    if checker is None:
        return False
    try:
        return bool(checker(path))
    except OSError:
        return False


def _is_reserved_name(name: str) -> bool:
    checker = getattr(os.path, "isreserved", None)
    if checker is not None:
        try:
            return bool(checker(name))
        except OSError:
            return False
    stem = name.split(".")[0].upper()
    return stem in {
        "CON",
        "PRN",
        "AUX",
        "NUL",
        *(f"COM{i}" for i in range(1, 10)),
        *(f"LPT{i}" for i in range(1, 10)),
    }


def resolve_tela_dir(base_root: Path | str | None = None) -> Path:
    """Resolve the active Tela Studio directory, preferring Tela/ then tela-cu134/."""
    r = Path(base_root).resolve() if base_root else Path(__file__).resolve().parents[2]
    for name in ("Tela", "tela-cu134"):
        cand = r / name
        if (cand / "studio" / "app.py").is_file() and (cand / "bin" / "tela.exe").is_file():
            return cand
    return r / "Tela"


def path_key(path: Path | str) -> str:
    return hashlib.sha256(str(path).encode("utf8")).hexdigest()[:24]


def media_digest(path: Path) -> str:
    """A re-export can preserve both size and timestamps, so hash the actual bytes."""
    return sha256_file(path)


def _default_choose_folder() -> str:
    script = (
        "import tkinter as t;from tkinter import filedialog;"
        "r=t.Tk();r.withdraw();r.attributes('-topmost',True);"
        "print(filedialog.askdirectory(title='选择要接入的素材文件夹',parent=r));r.destroy()"
    )
    return (
        subprocess.check_output(
            [sys.executable, "-X", "utf8", "-c", script],
            creationflags=HIDDEN_FLAGS,
        )
        .decode()
        .strip()
    )


def encode_jpeg_white(path: Path, max_size: tuple[int, int], quality: int = 85) -> bytes:
    """EXIF-transpose and composite alpha onto white background before JPEG encoding."""
    out = io.BytesIO()
    with Image.open(path) as im:
        im = ImageOps.exif_transpose(im)
        im.thumbnail(max_size)
        rgba = im.convert("RGBA")
        rgb = Image.new("RGB", rgba.size, "white")
        rgb.paste(rgba, mask=rgba.getchannel("A"))
        rgb.save(out, "JPEG", quality=quality)
    return out.getvalue()


class MediaWorkspace:
    """Single owner of local roots, path containment, indexing, moves, staging, trash & media prep."""

    def __init__(
        self,
        here: Path,
        root: Path | None = None,
        *,
        tela_dir: Path | None = None,
        cli: MediaCLI | None = None,
        choose_folder_fn: Callable[[], str] | None = None,
    ) -> None:
        self.here = Path(here).resolve()
        self.root = Path(root).resolve() if root else self.here.parent
        self.tela_dir = Path(tela_dir).resolve() if tela_dir else resolve_tela_dir(self.root)
        self.outputs_dir = (self.tela_dir / "outputs").resolve()
        self.exports_dir = self.outputs_dir / "edits"
        self.frames_dir = self.outputs_dir / "frames"
        self.audio_dir = self.outputs_dir / "audio"
        self.subtitles_dir = self.outputs_dir / "subtitles"
        self.seed_dir = (self.root / "SeedVR2").resolve()
        self.seed_input_dir = self.seed_dir / "input"
        self.seed_output_dir = self.seed_dir / "output" / "seedvr2"
        self.mie_projects_dir = (self.root / "MieTela" / "projects").resolve()
        self.trash_dir = self.here / "回收区"
        self.scenes_dir = self.here / "场景"
        self.config_file = self.here / "libraries.json"
        self.links_file = self.here / "library-links.json"
        self.audit_file = self.here / "vault-moves.jsonl"
        self.legacy_moves_csv = self.here / "moves.csv"
        self.cli = cli or MediaCLI()
        self._choose_folder = choose_folder_fn or _default_choose_folder
        self._lock = threading.RLock()
        self._roots: list[str] = self._load_roots()
        self._links: list[str] = self._load_links()
        self._cache: dict[str, dict[str, dict[str, str]]] = {}
        self._cache_gen: dict[str, int] = {}

    def _load_roots(self) -> list[str]:
        if not self.config_file.exists():
            return []
        try:
            data = json.loads(self.config_file.read_text(encoding="utf-8-sig"))
            return [str(x) for x in data] if isinstance(data, list) else []
        except (OSError, ValueError):
            return []

    def _save_roots(self) -> None:
        self.config_file.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(
            mode="w",
            encoding="utf8",
            dir=self.config_file.parent,
            prefix=".libraries-",
            suffix=".tmp",
            delete=False,
        ) as tf:
            tmp_path = Path(tf.name)
            tf.write(json.dumps(self._roots, ensure_ascii=False))
        try:
            os.replace(tmp_path, self.config_file)
        finally:
            tmp_path.unlink(missing_ok=True)

    def _load_links(self) -> list[str]:
        if not self.links_file.exists():
            return []
        try:
            data = json.loads(self.links_file.read_text(encoding="utf-8-sig"))
        except (OSError, ValueError):
            return []
        if not isinstance(data, list):
            return []
        links: list[str] = []
        for raw in data:
            if not isinstance(raw, str):
                continue
            try:
                url = normalize_library_source(raw)
            except ValueError:
                continue
            if url and url not in links:
                links.append(url)
        return links

    def _save_links(self) -> None:
        self.links_file.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(
            mode="w",
            encoding="utf8",
            dir=self.links_file.parent,
            prefix=".library-links-",
            suffix=".tmp",
            delete=False,
        ) as tf:
            tmp_path = Path(tf.name)
            tf.write(json.dumps(self._links, ensure_ascii=False))
        try:
            os.replace(tmp_path, self.links_file)
        finally:
            tmp_path.unlink(missing_ok=True)

    @property
    def roots(self) -> list[str]:
        with self._lock:
            return list(self._roots)

    @property
    def library_links(self) -> list[str]:
        with self._lock:
            return list(self._links)

    @property
    def generated_roots(self) -> list[Path]:
        return [
            *(self.outputs_dir / sub for sub in ("videos", "images", "swaps", "upscales", "edits")),
            self.seed_output_dir,
            self.mie_projects_dir,
        ]

    # ---------- Unified Path Containment Security ----------

    def assert_inside_root(self, root: Path, rel_or_path: str | Path) -> Path:
        """Ensure target stays strictly inside root without .., UNC, ADS (:), symlinks, or junctions."""
        raw_str = str(rel_or_path)
        if raw_str.startswith(("\\\\", "//")):
            raise PathSecurityError("不允许 UNC 路径")
        root_resolved = root.resolve()
        candidate = Path(raw_str)
        if not candidate.is_absolute():
            if ":" in raw_str:
                raise PathSecurityError("路径包含非法字符")
            target = root_resolved / candidate
        else:
            target = candidate

        # A Windows project can be opened on a host where "\" is a literal.
        if ".." in target.parts or ".." in PureWindowsPath(raw_str).parts:
            raise PathSecurityError("路径包含上级跳转")

        matched_base: Path | None = None
        for base in (root_resolved, root):
            if target.is_relative_to(base):
                matched_base = base
                break
        if matched_base is None:
            raise PathSecurityError("路径超出允许目录")

        rel = target.relative_to(matched_base)
        if ":" in str(rel):
            raise PathSecurityError("不允许 NTFS 备用数据流")

        cur = matched_base
        for part in rel.parts:
            cur = cur / part
            if cur.is_symlink() or _is_junction(cur):
                raise PathSecurityError("不允许符号链接或目录联接")

        resolved = target.resolve()
        if not resolved.is_relative_to(root_resolved):
            raise PathSecurityError("解析后的路径超出允许目录")
        return target

    def resolve_in_allowed(self, raw: str | Path, allowed_roots: Iterable[Path]) -> Path:
        """Resolve an absolute local path strictly inside one of allowed_roots."""
        raw_str = str(raw or "")
        if not raw_str or raw_str.startswith(("\\\\", "//")):
            raise PathSecurityError("只支持已接入的本地路径")
        candidate = Path(raw_str)
        if not candidate.is_absolute() or ".." in candidate.parts:
            raise PathSecurityError("路径无效")
        for allowed in allowed_roots:
            try:
                safe = self.assert_inside_root(allowed, candidate)
                return safe.resolve()
            except PathSecurityError:
                continue
        raise PathSecurityError("路径不在允许的目录范围内")

    def invalidate_cache_for_path(self, path: Path) -> None:
        resolved = path.resolve()
        with self._lock:
            for r in self._roots:
                root_path = Path(r).resolve()
                if resolved.is_relative_to(root_path):
                    for key in {path_key(root_path), path_key(r)}:
                        self._cache.pop(key, None)
                        self._cache_gen[key] = self._cache_gen.get(key, 0) + 1

    def invalidate_root_cache(self, root: str | Path) -> None:
        resolved = Path(root).resolve()
        with self._lock:
            for key in {path_key(root), path_key(resolved)}:
                self._cache.pop(key, None)
                self._cache_gen[key] = self._cache_gen.get(key, 0) + 1

    # ---------- Library Roots, Scan, Search & File Serving ----------

    def add_root(self, folder: str | Path) -> list[str]:
        raw_str = str(folder or "").strip()
        if not raw_str:
            raise ValueError("素材目录不能为空")
        if raw_str.startswith(("\\\\", "//")):
            raise PathSecurityError("不允许 UNC 路径")
        candidate = Path(raw_str)
        if ".." in candidate.parts:
            raise PathSecurityError("路径包含上级跳转")
        abs_path = candidate if candidate.is_absolute() else (Path.cwd() / candidate)
        tail_parts = abs_path.parts[1:] if abs_path.anchor else abs_path.parts
        if any(":" in part for part in tail_parts):
            raise PathSecurityError("不允许 NTFS 备用数据流")
        cur = Path(abs_path.anchor) if abs_path.anchor else Path()
        for part in tail_parts:
            cur = cur / part
            if cur.is_symlink() or _is_junction(cur):
                raise PathSecurityError("不允许符号链接或目录联接")
        resolved = abs_path.resolve()
        if resolved.is_symlink() or _is_junction(resolved):
            raise PathSecurityError("不允许符号链接或目录联接")
        if not resolved.is_dir():
            raise ValueError("素材目录不存在或不是有效目录")
        p = str(resolved)
        with self._lock:
            if p not in self._roots:
                self._roots.append(p)
                self._save_roots()
            return list(self._roots)

    def pick_and_add_root(self) -> list[str]:
        chosen = self._choose_folder()
        if chosen:
            return self.add_root(chosen)
        return self.roots

    def remove_root(self, folder: str) -> list[str]:
        with self._lock:
            if folder in self._roots:
                self._roots.remove(folder)
                self.invalidate_root_cache(folder)
                self._save_roots()
            return list(self._roots)

    def _require_registered_root(self, root_str: str | None) -> Path:
        with self._lock:
            registered = bool(root_str and root_str in self._roots)
        if not registered:
            raise PathSecurityError("未接入该素材目录")
        root = Path(str(root_str)).resolve()
        if not root.is_dir():
            raise ResourceNotFoundError("素材目录不可用，请检查磁盘")
        return root

    def scan_root(self, root: Path) -> list[dict[str, str]]:
        if not root.is_dir():
            raise ResourceNotFoundError("素材目录不可用，请检查磁盘")
        rk = path_key(root)
        items: list[dict[str, str]] = []
        for folder, dirs, files in os.walk(root):
            dirs[:] = sorted(
                d
                for d in dirs
                if not d.startswith(".")
                and not _is_junction(Path(folder) / d)
                and not (Path(folder) / d).is_symlink()
            )
            for name in sorted(files):
                p = Path(folder) / name
                ext = p.suffix[1:].lower()
                if ext not in MEDIA_TYPES or p.is_symlink():
                    continue
                items.append(
                    {
                        "name": name,
                        "path": str(p),
                        "rel": str(p.relative_to(root)),
                        "kind": MEDIA_TYPES[ext],
                        "url": f"/lib/file/{rk}/{path_key(p)}.{ext}",
                    }
                )
        return items

    def _get_index(self, root: Path, refresh: bool = False) -> dict[str, dict[str, str]]:
        k = path_key(root)
        with self._lock:
            if not refresh and k in self._cache:
                return dict(self._cache[k])
            gen = self._cache_gen.get(k, 0)
        scanned = {item["url"]: item for item in self.scan_root(root)}
        with self._lock:
            if self._cache_gen.get(k, 0) == gen:
                self._cache[k] = scanned
        return scanned

    def search_library(
        self,
        root_str: str | None,
        *,
        q: str = "",
        kind: str = "",
        skip: int = 0,
        refresh: bool = False,
    ) -> dict[str, object]:
        root = self._require_registered_root(root_str)
        index = self._get_index(root, refresh=refresh)
        terms = q.casefold().split()
        filtered = [
            item
            for item in index.values()
            if (not kind or item["kind"] == kind)
            and all(term in item["rel"].casefold() for term in terms)
        ]
        offset = max(0, int(skip))
        return {
            "items": filtered[offset : offset + 36],
            "total": len(filtered),
        }

    def add_library_link(self, raw_url: object) -> list[str]:
        url = normalize_library_source(raw_url)
        if not url:
            raise ValueError("素材来源网址不能为空")
        with self._lock:
            if url not in self._links:
                self._links.append(url)
                self._save_links()
            return list(self._links)

    def remove_library_link(self, raw_url: object) -> list[str]:
        url = normalize_library_source(raw_url)
        with self._lock:
            if url in self._links:
                self._links.remove(url)
                self._save_links()
            return list(self._links)

    def resolve_library_file(self, url_path: str) -> tuple[Path, dict[str, str]]:
        for r_str in self.roots:
            root = Path(r_str).resolve()
            rk = path_key(root)
            prefix = f"/lib/file/{rk}/"
            if url_path.startswith(prefix):
                index = self._get_index(root, refresh=False)
                item = index.get(url_path)
                if not item:
                    index = self._get_index(root, refresh=True)
                    item = index.get(url_path)
                if not item:
                    raise ResourceNotFoundError("素材未找到")
                safe = self.assert_inside_root(root, item["path"])
                resolved = safe.resolve()
                if not resolved.is_file():
                    self.invalidate_root_cache(root)
                    raise ResourceNotFoundError("素材未找到")
                return resolved, item
        raise ResourceNotFoundError("素材未找到")

    def thumbnail(self, path: Path) -> bytes:
        try:
            return encode_jpeg_white(path, (360, 260), quality=85)
        except UnidentifiedImageError as exc:
            raise ValueError("图片文件损坏或无法生成缩略图") from exc

    # ---------- Vault Tree, Browse, Mkdir, Move & Move Repair ----------

    def list_folders(self, root_str: str | None) -> list[str]:
        root = self._require_registered_root(root_str)
        result: list[str] = []
        for folder, dirs, _ in os.walk(root):
            dirs[:] = [
                d
                for d in dirs
                if not d.startswith(".")
                and not _is_junction(Path(folder) / d)
                and not (Path(folder) / d).is_symlink()
            ]
            result.extend(str((Path(folder) / d).relative_to(root)) for d in dirs)
        return result

    def browse_folder(
        self,
        root_str: str | None,
        *,
        folder: str = "",
        kind: str = "",
        skip: int = 0,
    ) -> dict[str, object]:
        root = self._require_registered_root(root_str)
        target_dir = self.assert_inside_root(root, folder)
        if not target_dir.is_dir():
            raise ResourceNotFoundError("目录不存在")
        rk = path_key(root)
        items: list[dict[str, str]] = []
        for p in sorted(target_dir.iterdir(), key=lambda x: x.name.casefold()):
            ext = p.suffix[1:].lower()
            if ext not in MEDIA_TYPES or p.is_symlink() or not p.is_file():
                continue
            if kind and MEDIA_TYPES[ext] != kind:
                continue
            items.append(
                {
                    "name": p.name,
                    "path": str(p),
                    "rel": str(p.relative_to(root)),
                    "kind": MEDIA_TYPES[ext],
                    "url": f"/lib/file/{rk}/{path_key(p)}.{ext}",
                }
            )
        start = max(0, int(skip))
        return {
            "items": items[start : start + 36],
            "total": len(items),
        }

    def mkdir(self, root_str: str | None, folder: str, name: str) -> Path:
        root = self._require_registered_root(root_str)
        dest = self.assert_inside_root(root, folder)
        if not dest.is_dir():
            raise ValueError("目标文件夹不存在")
        clean = (name or "").strip()
        if (
            not clean
            or clean.startswith(".")
            or clean.endswith(".")
            or _INVALID_FOLDER_CHARS.search(clean)
            or _is_reserved_name(clean)
        ):
            raise ValueError("文件夹名称无效")
        new_dir = self.assert_inside_root(root, dest / clean)
        new_dir.mkdir()
        return new_dir

    def move_file(self, root_str: str | None, folder: str, file_rel: str) -> tuple[Path, Path]:
        with self._lock:
            root = self._require_registered_root(root_str)
            dest = self.assert_inside_root(root, folder)
            if not dest.is_dir():
                raise ValueError("目标文件夹不存在")
            src = self.assert_inside_root(root, file_rel)
            if not src.is_file() or src.suffix[1:].lower() not in MEDIA_TYPES:
                raise ValueError("无法移动此文件")
            target = self.assert_inside_root(root, dest / src.name)
            if target.exists():
                raise FileExistsError("目标已存在同名文件或目录，未覆盖")
            with self.audit_file.open("a", encoding="utf8") as log:
                src.rename(target)
                log.write(json.dumps([str(src), str(target)], ensure_ascii=False) + "\n")
            # Atomically sync in-memory index cache and bump generation for this root.
            self.invalidate_root_cache(root)
            return src, target

    def moves_map(self) -> dict[str, list[str]]:
        records: list[list[str]] = []
        with self._lock:
            roots_snapshot = list(self._roots)
            if self.legacy_moves_csv.exists():
                try:
                    with self.legacy_moves_csv.open(encoding="utf-8-sig") as f:
                        for row in csv.DictReader(f):
                            old_v = row.get("old")
                            new_v = row.get("new")
                            if isinstance(old_v, str) and isinstance(new_v, str) and old_v and new_v:
                                records.append([old_v, new_v])
                except (OSError, csv.Error):
                    pass
            if self.audit_file.exists():
                try:
                    lines = self.audit_file.read_text(encoding="utf8", errors="replace").splitlines()
                except OSError:
                    lines = []
                for line in lines:
                    text = line.strip()
                    if not text:
                        continue
                    try:
                        pair = json.loads(text)
                    except ValueError:
                        continue
                    if (
                        isinstance(pair, list)
                        and len(pair) == 2
                        and all(isinstance(x, str) and x for x in pair)
                    ):
                        records.append(pair)
        mapping: dict[str, str] = {}
        for old, new in records:
            for k, val in list(mapping.items()):
                if val == old:
                    mapping[k] = new
            mapping[old] = new
        out: dict[str, list[str]] = {}
        for old, new in mapping.items():
            if old == new:
                continue
            new_path = Path(new)
            old_path = Path(old)
            for r_str in roots_snapshot:
                root = Path(r_str).resolve()
                try:
                    safe_new = self.assert_inside_root(root, new_path)
                except PathSecurityError:
                    continue
                if not old_path.exists() and safe_new.is_file():
                    out[old] = [
                        str(safe_new),
                        f"/lib/file/{path_key(root)}/{path_key(safe_new)}{safe_new.suffix.lower()}",
                    ]
                    break
        return out

    # ---------- Staging, Seed Input/Output & Generated Source Containment ----------

    def _media_allowed_roots(self) -> list[Path]:
        return [
            *(Path(x).resolve() for x in self.roots),
            self.outputs_dir,
            self.seed_dir / "output",
            self.mie_projects_dir,
        ]

    def resolve_scene_assets(self, document: dict, raw_assets: object) -> dict[str, str]:
        """Validate the image refs used by a backplate/billboard and return refId -> path."""
        used: set[str] = set()
        backplate = document.get("backplate")
        if isinstance(backplate, dict) and isinstance(backplate.get("refId"), str):
            used.add(backplate["refId"])
        for obj in document.get("objects") or []:
            if isinstance(obj, dict) and obj.get("shape") == "billboard":
                used.add(str(obj.get("imageRef") or ""))
        if not used:
            return {}
        if not isinstance(raw_assets, dict):
            raise ValueError("缺少场景参考图资源")
        if set(raw_assets) != used:
            extra = sorted(set(raw_assets) - used)
            missing = sorted(used - set(raw_assets))
            detail = extra[0] if extra else (missing[0] if missing else "")
            raise ValueError(f"场景资源与引用的图片不一致：{detail}")
        allowed = self._media_allowed_roots()
        resolved: dict[str, str] = {}
        for ref_id in sorted(used):
            item = raw_assets.get(ref_id)
            if not isinstance(item, dict) or not isinstance(item.get("path"), str) or not item["path"].strip():
                raise ValueError(f"参考图 {ref_id} 的资源路径无效")
            raw_path = item["path"]
            try:
                path = self.resolve_in_allowed(raw_path, allowed)
            except PathSecurityError as exc:
                raise ValueError("场景参考图不存在或不在已接入的目录中：" + Path(raw_path).name) from exc
            if not path.is_file() or MEDIA_TYPES.get(path.suffix[1:].lower()) != "image":
                raise ValueError("场景参考图必须是已接入的本地图片：" + path.name)
            resolved[ref_id] = str(path)
        return resolved

    def stage_media(self, raw: str) -> str:
        """Validate, copy into ASCII Tela uploads if needed, and ffprobe-verify."""
        try:
            # Whitebox uploads/artifacts live in TelaCanvas/whitebox (outside
            # the user library roots). They are server-owned files referenced
            # by the whitebox node workflow (modeling refPaths, review/finalize)
            # and must be stageable into Tela uploads like any other input.
            allowed = [*self._media_allowed_roots(), (self.here / "whitebox").resolve()]
            src = self.resolve_in_allowed(raw, allowed)
        except PathSecurityError:
            raise ValueError("素材不存在或不在已接入的目录中：" + Path(str(raw)).name)
        if not src.is_file() or src.suffix[1:].lower() not in MEDIA_TYPES:
            raise ValueError("素材不存在或不在已接入的目录中：" + src.name)
        if (
            str(src).isascii()
            and src.parent.parent == self.outputs_dir
            and src.parent.name in ("images", "videos", "swaps", "upscales", "uploads")
        ):
            dest = src
        else:
            digest = media_digest(src)
            dest = self.outputs_dir / "uploads" / ("canvas_" + digest[:32] + src.suffix.lower())
            if not dest.exists() or dest.stat().st_size != src.stat().st_size:
                atomic_copy_file(src, dest)
        if not self.cli.probe_has_stream(dest):
            raise ValueError("无法解码参考素材，请检查文件：" + src.name)
        return str(dest)

    def resolve_seed_input(self, raw: str) -> Path:
        allowed = [
            *(Path(x).resolve() for x in self.roots),
            self.seed_input_dir,
            self.seed_dir / "output",
            self.outputs_dir,
            self.mie_projects_dir,
        ]
        try:
            src = self.resolve_in_allowed(raw, allowed)
        except PathSecurityError:
            raise ValueError("请接入一个有效的视频文件")
        if not src.is_file() or MEDIA_TYPES.get(src.suffix[1:].lower()) != "video":
            raise ValueError("请接入一个有效的视频文件")
        return src

    def resolve_seed_output(self, filename: str) -> Path:
        clean = Path(filename).name
        if clean != filename or not clean.lower().endswith(".mp4"):
            raise ResourceNotFoundError("视频未找到")
        try:
            target = self.assert_inside_root(self.seed_output_dir, clean)
        except PathSecurityError:
            raise ResourceNotFoundError("视频未找到")
        if target.resolve().parent != self.seed_output_dir.resolve() or not target.is_file():
            raise ResourceNotFoundError("视频未找到")
        return target

    def resolve_generated_source(self, raw: str | Path, *, exists: bool = True) -> Path:
        try:
            path = self.resolve_in_allowed(raw, self.generated_roots)
        except PathSecurityError:
            raise ValueError("只支持生成目录内的成品")
        if path.suffix.lower() not in GENERATED_SUFFIXES:
            raise ValueError("只支持生成目录内的成品")
        if path.is_relative_to(self.mie_projects_dir) and path.suffix.lower() != ".mp4":
            raise ValueError("仅支持 Mie 成片")
        if exists and not path.is_file():
            raise ValueError("文件不存在或已经移入回收区")
        return path

    def resolve_movie_file(self, bucket: str, filename: str) -> Path:
        if bucket == SEED_MOVIE_BUCKET:
            folder = self.seed_output_dir
        elif bucket == EXPORT_MOVIE_BUCKET:
            folder = self.exports_dir
        else:
            raise ValueError("无效视频")
        clean = Path(filename).name
        if clean != filename or not clean.lower().endswith(".mp4"):
            raise ValueError("无效视频")
        path = self.resolve_generated_source(folder / clean, exists=False)
        if path.parent != folder.resolve():
            raise ValueError("无效视频")
        if not path.is_file():
            raise ResourceNotFoundError("视频文件不存在")
        return path

    @staticmethod
    def movie_url(filename: str, *, bucket: str = EXPORT_MOVIE_BUCKET) -> str:
        return f"/prod/movie/{bucket}/{quote(filename, safe='')}"

    @staticmethod
    def frame_url(filename: str) -> str:
        return "/prod/frame/" + quote(filename, safe="")

    @staticmethod
    def audio_url(filename: str) -> str:
        return "/prod/audio/" + quote(filename, safe="")

    @staticmethod
    def subtitle_url(filename: str) -> str:
        return "/prod/subtitle/" + quote(filename, safe="")

    @staticmethod
    def seed_output_url(filename: str) -> str:
        return "/seed/output/" + quote(filename, safe="")

    @staticmethod
    def audio_content_type(path: Path) -> str:
        return AUDIO_CONTENT_TYPES.get(path.suffix.lower().lstrip("."), "application/octet-stream")

    @staticmethod
    def subtitle_content_type(path: Path) -> str:
        return SUBTITLE_CONTENT_TYPES.get(path.suffix.lower().lstrip("."), "text/plain")

    def resolve_subtitle_input(self, raw: object) -> Path | None:
        text = str(raw or "").strip()
        if not text:
            return None
        candidate = Path(text)
        if candidate.is_absolute():
            if candidate.parent.resolve() != self.subtitles_dir.resolve():
                raise ValueError("字幕不在允许目录")
            return self.resolve_subtitle_file(candidate.name)
        return self.resolve_subtitle_file(text)

    @staticmethod
    def _safe_artifact_name(pattern: re.Pattern[str], name: object, error_message: str) -> str:
        clean = str(name or "")
        if not pattern.fullmatch(clean) or Path(clean).name != clean or _is_reserved_name(clean):
            raise ValueError(error_message)
        return clean

    @classmethod
    def _frame_name(cls, name: object) -> str:
        return cls._safe_artifact_name(FRAME_NAME_PATTERN, name, "无效帧文件名")

    def frame_dest(self, src: Path, at: float, name: str | None = None) -> Path:
        """Deterministic PNG path under frames_dir, reused for the same source and ratio."""
        if name:
            clean = self._frame_name(name)
        else:
            digest = path_key(f"{src}|{at:.6f}|{media_digest(src)}")[:12]
            clean = f"frame_{digest}.png"
        return self.frames_dir / clean

    def resolve_frame_file(self, filename: str) -> Path:
        clean = self._frame_name(filename)
        resolved = (self.frames_dir / clean).resolve()
        if resolved.parent != self.frames_dir or not resolved.is_file():
            raise ResourceNotFoundError("帧文件不存在")
        return resolved

    def resolve_scene_file(self, filename: str) -> Path:
        clean = self._safe_artifact_name(SCENE_FILE_PATTERN, filename, "无效场景文件名")
        folder = self.scenes_dir.resolve()
        candidate = folder / clean
        resolved = candidate.resolve()
        if (
            resolved.parent != folder
            or candidate.is_symlink()
            or not resolved.is_file()
        ):
            raise ResourceNotFoundError("场景文件不存在")
        return resolved

    @classmethod
    def _audio_name(cls, name: object) -> str:
        return cls._safe_artifact_name(AUDIO_NAME_PATTERN, name, "无效音频文件名")

    @classmethod
    def _subtitle_name(cls, name: object) -> str:
        return cls._safe_artifact_name(SUBTITLE_NAME_PATTERN, name, "无效字幕文件名")

    def resolve_audio_source(self, raw: str | Path) -> Path:
        """Validate an existing audio file inside the allowed media roots (no staging copy)."""
        try:
            src = self.resolve_in_allowed(raw, self._media_allowed_roots())
        except PathSecurityError:
            raise ValueError("音频不在允许目录：" + Path(str(raw)).name)
        if not src.is_file() or src.suffix.lower().lstrip(".") not in AUDIO_SUFFIXES:
            raise ValueError("仅支持 wav/mp3/m4a/flac/ogg 音频")
        return src

    def audio_dest(self, digest: str, ext: str, name: str | None = None) -> Path:
        """Deterministic audio path under audio_dir, reused for identical content."""
        clean_ext = str(ext or "").lower().lstrip(".")
        if clean_ext not in AUDIO_SUFFIXES:
            raise ValueError("仅支持 wav/mp3/m4a/flac/ogg 音频")
        clean = self._audio_name(name) if name else f"line_{str(digest)[:12]}.{clean_ext}"
        return self.audio_dir / clean

    def resolve_audio_file(self, filename: str) -> Path:
        clean = self._audio_name(filename)
        resolved = (self.audio_dir / clean).resolve()
        if resolved.parent != self.audio_dir or not resolved.is_file():
            raise ResourceNotFoundError("音频文件不存在")
        return resolved

    def subtitle_dest(self, digest: str, ext: str, name: str | None = None) -> Path:
        """Deterministic subtitle path under subtitles_dir, reused for identical content."""
        clean_ext = str(ext or "").lower().lstrip(".")
        if clean_ext not in SUBTITLE_SUFFIXES:
            raise ValueError("格式仅支持 srt/ass")
        clean = self._subtitle_name(name) if name else f"sub_{str(digest)[:12]}.{clean_ext}"
        return self.subtitles_dir / clean

    def resolve_subtitle_file(self, filename: str) -> Path:
        clean = self._subtitle_name(filename)
        resolved = (self.subtitles_dir / clean).resolve()
        if resolved.parent != self.subtitles_dir or not resolved.is_file():
            raise ResourceNotFoundError("字幕文件不存在")
        return resolved

    # ---------- Trash Archive & Production Catalog ----------

    def _trash_id(self, raw: object) -> str:
        key = str(raw)
        if not re.fullmatch(r"[a-f0-9]{32}", key):
            raise ValueError("无效记录")
        return key

    # Older archives stored the bare original path; newer ones store a JSON
    # record with the task and source that produced it. Read both.
    def _trash_meta(self, meta: Path) -> dict[str, object]:
        try:
            raw = meta.read_text(encoding="utf-8").strip()
        except OSError:
            raise ValueError("无效记录")
        if raw.startswith("{"):
            try:
                data = json.loads(raw)
            except ValueError:
                data = {}
            return {
                "path": str(data.get("path") or ""),
                "taskId": str(data.get("taskId") or data.get("task") or ""),
                "source": str(data.get("source") or ""),
            }
        return {"path": raw, "taskId": "", "source": ""}

    def _write_trash_meta(self, meta: Path, data: dict[str, object]) -> None:
        meta.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")

    def _trash_payload(self, meta: Path, original: str) -> Path:
        return meta.with_suffix(Path(original).suffix)

    @property
    def _purged_file(self) -> Path:
        return self.trash_dir / ".purged.json"

    def _read_purged(self) -> list[str]:
        try:
            data = json.loads(self._purged_file.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return []
        return [str(x) for x in data] if isinstance(data, list) else []

    # Permanently deleted files leave a tombstone so history rows can show the
    # asset as gone instead of silently dropping it.
    def _add_purged(self, paths: list[str]) -> None:
        existing = self._read_purged()
        seen = {str(p).replace("\\", "/").lower() for p in existing}
        changed = False
        for raw in paths:
            path = str(raw or "")
            key = path.replace("\\", "/").lower()
            if path and key not in seen:
                existing.append(path)
                seen.add(key)
                changed = True
        if not changed:
            return
        self.trash_dir.mkdir(exist_ok=True)
        tmp = self._purged_file.with_suffix(".tmp")
        tmp.write_text(json.dumps(existing, ensure_ascii=False), encoding="utf-8")
        os.replace(tmp, self._purged_file)

    def _restore_trash(self, raw: object) -> dict[str, object]:
        key_str = self._trash_id(raw)
        meta = self.trash_dir / (key_str + ".json")
        if not meta.is_file():
            raise ValueError("无效记录")
        info = self._trash_meta(meta)
        original = str(info["path"])
        dest = self.resolve_generated_source(original, exists=False)
        if dest.exists():
            raise ValueError("原位置已有文件，未覆盖")
        payload_file = self._trash_payload(meta, original)
        if not payload_file.is_file():
            raise ValueError("回收区文件不存在")
        dest.parent.mkdir(parents=True, exist_ok=True)
        payload_file.rename(dest)
        meta.unlink()
        self.invalidate_cache_for_path(dest)
        return {"id": key_str, **info}

    def _purge_trash(self, raw: object) -> dict[str, object]:
        key_str = self._trash_id(raw)
        meta = self.trash_dir / (key_str + ".json")
        if not meta.is_file():
            raise ValueError("无效记录")
        info = self._trash_meta(meta)
        original = str(info["path"])
        payload_file = self._trash_payload(meta, original)
        if payload_file.is_file():
            payload_file.unlink()
        else:
            for candidate in self.trash_dir.glob(key_str + ".*"):
                if candidate.is_file() and candidate.suffix.lower() != ".json":
                    candidate.unlink(missing_ok=True)
        meta.unlink(missing_ok=True)
        if original:
            self._add_purged([original])
        return {"id": key_str, **info}

    def _archive_trash(self, item: object) -> dict[str, object]:
        if isinstance(item, str):
            raw_path, task_id, source = item, "", ""
        elif isinstance(item, dict):
            raw_path = str(item.get("path") or "")
            task_id = str(item.get("taskId") or item.get("task") or "")
            source = str(item.get("source") or "")
        else:
            raise ValueError("无效记录")
        src = self.resolve_generated_source(raw_path, exists=False)
        info = {"path": str(src), "taskId": task_id, "source": source}
        if not src.is_file():
            self._add_purged([str(src)])
            return {**info, "missing": True}
        meta = self.trash_dir / (uuid.uuid4().hex + ".json")
        self._write_trash_meta(meta, info)
        try:
            src.rename(self._trash_payload(meta, str(src)))
        except Exception:
            meta.unlink(missing_ok=True)
            raise
        self.invalidate_cache_for_path(src)
        return {**info, "id": meta.stem}

    def archive_or_restore(self, payload: dict[str, object]) -> dict[str, object]:
        with self._lock:
            self.trash_dir.mkdir(exist_ok=True)
            if "purge" in payload:
                keys = payload["purge"]
                if not isinstance(keys, list):
                    return {"purged": [self._purge_trash(keys)]}
                purged: list[dict[str, object]] = []
                errors: list[dict[str, object]] = []
                for key in keys:
                    try:
                        purged.append(self._purge_trash(key))
                    except Exception as exc:  # noqa: BLE001 — one bad key must not block the rest
                        errors.append({"id": key, "error": str(exc)})
                return {"purged": purged, "errors": errors}
            if "restore" in payload:
                keys = payload["restore"]
                if not isinstance(keys, list):
                    return {"restored": [self._restore_trash(keys)]}
                restored: list[dict[str, object]] = []
                errors: list[dict[str, object]] = []
                for key in keys:
                    try:
                        restored.append(self._restore_trash(key))
                    except Exception as exc:  # noqa: BLE001
                        errors.append({"id": key, "error": str(exc)})
                return {"restored": restored, "errors": errors}
            if "items" in payload:
                items = payload.get("items")
                if not isinstance(items, list) or not items:
                    raise ValueError("无效记录")
                moved: list[dict[str, object]] = []
                missing: list[dict[str, object]] = []
                errors: list[dict[str, object]] = []
                for item in items:
                    try:
                        result = self._archive_trash(item)
                    except Exception as exc:  # noqa: BLE001
                        errors.append({
                            "path": item.get("path") if isinstance(item, dict) else str(item),
                            "error": str(exc),
                        })
                        continue
                    (missing if result.get("missing") else moved).append(result)
                return {"moved": moved, "missing": missing, "errors": errors}
            result = self._archive_trash({
                "path": payload.get("path") or "",
                "taskId": payload.get("taskId") or "",
                "source": payload.get("source") or "",
            })
            return {} if not result.get("missing") else {"missing": [result]}

    def production_catalog(self) -> dict[str, object]:
        items: list[dict[str, str]] = []
        for folder, label in ((self.seed_output_dir, SEED_MOVIE_BUCKET), (self.exports_dir, EXPORT_MOVIE_BUCKET)):
            if not folder.exists():
                continue
            for p in folder.glob("*.mp4"):
                if p.is_file() and not p.name.startswith(".") and not p.is_symlink():
                    items.append(
                        {
                            "path": str(p),
                            "time": datetime.fromtimestamp(p.stat().st_mtime).isoformat(),
                            "label": f"{label} · {p.stem}",
                            "url": self.movie_url(p.name, bucket=label),
                        }
                    )
        trash_items: list[dict[str, str]] = []
        for meta in (self.trash_dir.glob("*.json") if self.trash_dir.exists() else ()):
            if meta.name.startswith(".") or not meta.is_file():
                continue
            try:
                info = self._trash_meta(meta)
            except ValueError:
                continue
            original = str(info["path"])
            payload_file = self._trash_payload(meta, original)
            trash_items.append(
                {
                    "id": meta.stem,
                    **info,
                    "name": Path(original).name,
                    "ext": payload_file.suffix.lower(),
                    "url": self.trash_url(meta.stem, payload_file.suffix) if payload_file.is_file() else "",
                }
            )
        trash_items.sort(key=lambda item: str(item.get("name") or ""))
        return {"items": items, "trash": trash_items, "purged": self._read_purged()}

    # Trash previews go through /prod so the browser never sees a raw path.
    def resolve_trash_file(self, key: str) -> Path:
        clean = Path(key).name
        if clean != key or not re.fullmatch(r"[a-f0-9]{32}\.[a-z0-9]+", clean, re.IGNORECASE):
            raise ValueError("无效记录")
        file = self.trash_dir / clean.lower()
        if not file.is_file():
            file = self.trash_dir / clean
        if not file.is_file():
            raise ValueError("回收区文件不存在")
        return file

    @staticmethod
    def trash_url(key: str, suffix: str) -> str:
        return "/prod/trashfile/" + quote(f"{key}{suffix}".lower(), safe="")

    # ---------- Story Reference Material Preparation ----------

    def prepare_story_material(
        self, refs: object
    ) -> tuple[list[str], list[str]]:
        if not isinstance(refs, list) or len(refs) > 12:
            raise ValueError("每次最多分析 12 份参考")
        allowed = [
            *(Path(x).resolve() for x in self.roots),
            self.outputs_dir,
            self.seed_output_dir,
            self.mie_projects_dir,
        ]
        frames: list[str] = []
        labels: list[str] = []
        for idx, ref in enumerate(refs, 1):
            if not isinstance(ref, dict) or not ref.get("path"):
                raise ValueError(f"参考 {idx} 不可用，请检查素材库连接及文件位置")
            raw_path = str(ref["path"])
            if raw_path.startswith(("\\\\", "//")) or not Path(raw_path).is_absolute():
                raise ValueError("只支持已接入的本地素材")
            try:
                path = self.resolve_in_allowed(raw_path, allowed)
            except PathSecurityError:
                raise ValueError(f"参考 {idx} 不可用，请检查素材库连接及文件位置")
            kind = MEDIA_TYPES.get(path.suffix.lower().lstrip("."))
            if not kind or not path.is_file():
                raise ValueError(f"参考 {idx} 不可用，请检查素材库连接及文件位置")
            note = str(ref.get("note") or "综合参考")[:500]
            if kind == "video":
                if len(frames) + 3 > 12:
                    raise ValueError("视觉参考超出 12 帧，请减少图片或视频")
                pics = self.cli.sample_frames(path)
                if not all(pics):
                    raise ValueError(f"参考 {idx} 抽帧失败")
                labels.append(
                    f"参考 {idx}，视频，图 {len(frames) + 1} 至 {len(frames) + 3} "
                    f"依次为 12%、50%、88% 抽帧，未分析音频。用途：{note}"
                )
                frames.extend(pics)
            elif kind == "image":
                if len(frames) >= 12:
                    raise ValueError("视觉参考超出 12 帧，请减少图片或视频")
                encoded = base64.b64encode(
                    encode_jpeg_white(path, (768, 768), quality=87)
                ).decode()
                frames.append(encoded)
                labels.append(f"参考 {idx}，静态图 {len(frames)}。用途：{note}")
            else:
                labels.append(
                    f"参考 {idx}，音频，只能依据用户备注，不得声称听过。备注：{note}"
                )
        return frames, labels
