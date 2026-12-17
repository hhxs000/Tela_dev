"""External media CLI adapter (ffprobe, ffmpeg, Blender) behind a mockable seam."""

from __future__ import annotations

import base64
import json
import math
import re
import shutil
import subprocess
import uuid
from dataclasses import dataclass
from pathlib import Path
from typing import Callable, Sequence

HIDDEN_FLAGS = getattr(subprocess, "CREATE_NO_WINDOW", 0)
SCENE_SCRIPT = Path(__file__).resolve().parents[1] / "assets" / "scene_build.py"


def _num(raw: object, default: float = 0.0) -> float:
    try:
        value = float(str(raw))
    except (TypeError, ValueError):
        return default
    return value if math.isfinite(value) else default


def _frame_rate_value(raw: object) -> float:
    num, _, den = str(raw or "").partition("/")
    try:
        n = float(num)
        d = float(den) if den else 1.0
    except (TypeError, ValueError):
        return 0.0
    return n / d if n > 0 and d > 0 else 0.0


@dataclass(frozen=True)
class VideoInfo:
    duration: float
    has_audio: bool
    width: int
    height: int
    fps: float = 0.0
    pix_fmt: str = ""
    sample_rate: int = 0
    channels: int = 0
    video_duration: float = 0.0
    audio_duration: float = 0.0


@dataclass(frozen=True)
class AudioInfo:
    duration: float
    sample_rate: int = 0
    channels: int = 0
    codec: str = ""


def _default_runner(
    args: Sequence[str | Path], timeout: float = 60.0
) -> subprocess.CompletedProcess[bytes]:
    return subprocess.run(
        [str(a) for a in args],
        capture_output=True,
        creationflags=HIDDEN_FLAGS,
        timeout=timeout,
    )


class MediaCLI:
    """Single adapter wrapping ffprobe, ffmpeg, and Blender invocations."""

    def __init__(
        self,
        *,
        runner: Callable[..., subprocess.CompletedProcess[bytes]] | None = None,
        which_fn: Callable[[str], str | None] | None = None,
        scene_script: Path | None = None,
    ) -> None:
        self._runner = runner or _default_runner
        self._which = which_fn or shutil.which
        self.scene_script = Path(scene_script) if scene_script else SCENE_SCRIPT

    def exec_tool(self, args: Sequence[str | Path], timeout: float = 60.0) -> bytes:
        rc, out, err = self.exec_capture(args, timeout=timeout)
        if rc:
            detail = err.decode(errors="replace")[-300:]
            raise ValueError("处理失败 " + detail)
        return out

    def exec_capture(
        self, args: Sequence[str | Path], timeout: float = 60.0
    ) -> tuple[int, bytes, bytes]:
        """Execute an external tool and return (returncode, stdout, stderr)."""
        try:
            proc = self._runner(args, timeout=timeout)
        except FileNotFoundError:
            tool = Path(str(args[0])).name.lower() if args else ""
            if "ffmpeg" in tool or "ffprobe" in tool:
                raise ValueError("未找到 FFmpeg/FFprobe，请先加入系统 PATH")
            raise ValueError(f"未找到外部工具：{args[0] if args else ''}")
        return proc.returncode, proc.stdout or b"", proc.stderr or b""

    def _ffprobe_json(self, path: Path | str) -> dict:
        raw = self.exec_tool(
            [
                "ffprobe",
                "-v",
                "error",
                "-show_format",
                "-show_streams",
                "-of",
                "json",
                str(path),
            ],
            timeout=60.0,
        )
        return json.loads(raw)

    def probe_has_stream(self, path: Path | str) -> bool:
        try:
            proc = self._runner(
                [
                    "ffprobe",
                    "-v",
                    "error",
                    "-show_entries",
                    "stream=codec_type",
                    "-of",
                    "csv=p=0",
                    str(path),
                ],
                timeout=40.0,
            )
        except FileNotFoundError:
            raise ValueError("未找到 FFmpeg/FFprobe，请先加入系统 PATH")
        return proc.returncode == 0 and bool((proc.stdout or b"").strip())

    def probe_video(self, path: Path | str) -> VideoInfo:
        info = self._ffprobe_json(path)
        streams = info.get("streams") or []
        video = next((s for s in streams if s.get("codec_type") == "video"), None)
        if video is None:
            raise ValueError("未检测到视频流")
        audio = next((s for s in streams if s.get("codec_type") == "audio"), None)
        # FFprobe also describes still images as video streams with no duration.
        duration = _num((info.get("format") or {}).get("duration"))
        if duration <= 0:
            raise ValueError("无法读取视频时长，请确认选择的是可播放的视频")
        width = int(_num(video.get("width")))
        height = int(_num(video.get("height")))
        if width <= 0 or height <= 0:
            raise ValueError("无法读取视频分辨率，请确认选择的是有效视频")
        return VideoInfo(
            duration=duration,
            has_audio=audio is not None,
            width=width,
            height=height,
            fps=_frame_rate_value(video.get("r_frame_rate"))
            or _frame_rate_value(video.get("avg_frame_rate")),
            pix_fmt=str(video.get("pix_fmt") or ""),
            sample_rate=int(float((audio or {}).get("sample_rate") or 0)),
            channels=int((audio or {}).get("channels") or 0),
            video_duration=_num(video.get("duration")),
            audio_duration=_num((audio or {}).get("duration")),
        )

    def probe_audio(self, path: Path | str) -> AudioInfo:
        info = self._ffprobe_json(path)
        streams = info.get("streams") or []
        audio = next((s for s in streams if s.get("codec_type") == "audio"), None)
        if audio is None:
            raise ValueError("未检测到音频流")
        duration = _num((info.get("format") or {}).get("duration"))
        if duration <= 0:
            raise ValueError("无法读取音频时长")
        return AudioInfo(
            duration=duration,
            sample_rate=int(float(audio.get("sample_rate") or 0)),
            channels=int(audio.get("channels") or 0),
            codec=str(audio.get("codec_name") or ""),
        )

    def count_frames(self, path: Path | str, timeout: float = 600.0) -> int:
        """Decode and count total video stream frames."""
        raw = self.exec_tool(
            [
                "ffprobe",
                "-v",
                "error",
                "-count_frames",
                "-select_streams",
                "v:0",
                "-show_entries",
                "stream=nb_read_frames",
                "-of",
                "default=nw=1",
                str(path),
            ],
            timeout=timeout,
        )
        matched = re.search(r"nb_read_frames=(\d+)", raw.decode("utf-8", "replace"))
        if not matched:
            raise ValueError("无法统计帧数")
        return int(matched.group(1))

    def sample_frames(
        self, path: Path | str, fractions: Sequence[float] = (0.12, 0.5, 0.88)
    ) -> list[str]:
        length = self.probe_video(path).duration
        frames: list[str] = []
        for frac in fractions:
            data = self.exec_tool(
                [
                    "ffmpeg",
                    "-loglevel",
                    "error",
                    "-ss",
                    str(length * frac),
                    "-i",
                    str(path),
                    "-frames:v",
                    "1",
                    "-vf",
                    "scale=512:-2",
                    "-f",
                    "image2pipe",
                    "-vcodec",
                    "mjpeg",
                    "-",
                ],
                timeout=60.0,
            )
            frames.append(base64.b64encode(data).decode())
        return frames

    def export_frame(self, path: Path | str, at: float, dst: Path) -> Path:
        """Write the frame at ratio `at` (0..1, 1.0 = last frame) as PNG to dst."""
        try:
            ratio = float(at)
        except (TypeError, ValueError):
            raise ValueError("抽帧位置无效")
        if not math.isfinite(ratio):
            raise ValueError("抽帧位置无效")
        length = self.probe_video(path).duration
        seconds = max(0.0, min(length * ratio, max(0.0, length - 0.05)))
        dst = Path(dst)
        dst.parent.mkdir(parents=True, exist_ok=True)
        self.exec_tool(
            [
                "ffmpeg",
                "-loglevel",
                "error",
                "-ss",
                f"{seconds:.3f}",
                "-i",
                str(path),
                "-frames:v",
                "1",
                "-f",
                "image2",
                "-y",
                str(dst),
            ],
            timeout=60.0,
        )
        if not dst.is_file():
            raise ValueError("抽帧失败，未生成图片")
        return dst

    def run_ffmpeg(self, args: Sequence[str | Path], timeout: float = 3600.0) -> bytes:
        return self.exec_tool(args, timeout=timeout)

    def build_blender_scene(self, boxes: list[list[float]], scenes_dir: Path) -> Path:
        exe = self._which("blender")
        if not exe:
            raise ValueError("未找到 Blender")
        scenes_dir.mkdir(parents=True, exist_ok=True)
        spec_path = scenes_dir / ("scene_" + uuid.uuid4().hex[:10] + ".json")
        blend_path = spec_path.with_suffix(".blend")
        spec_path.write_text(json.dumps(boxes), encoding="utf8")
        try:
            self.exec_tool(
                [
                    exe,
                    "-b",
                    "--factory-startup",
                    "--disable-autoexec",
                    "--python-exit-code",
                    "1",
                    "--python",
                    self.scene_script,
                    "--",
                    spec_path,
                ],
                timeout=180.0,
            )
        except Exception:
            spec_path.unlink(missing_ok=True)
            raise
        if not blend_path.is_file():
            spec_path.unlink(missing_ok=True)
            raise ValueError("Blender 未生成场景文件")
        return blend_path

    def _blender_version(self, exe: str) -> str:
        try:
            raw = self.exec_tool([exe, "--version"], timeout=30.0)
        except Exception:
            return ""
        matched = re.search(r"Blender\s+([0-9][0-9A-Za-z.+-]*)", raw.decode("utf8", "replace"))
        return matched.group(1) if matched else ""

    def _scene_command(self, exe: str, spec_path: Path) -> list[str | Path]:
        return [
            exe,
            "-b",
            "--factory-startup",
            "--disable-autoexec",
            "--python-exit-code",
            "1",
            "--python",
            self.scene_script,
            "--",
            spec_path,
        ]

    def _build_scene_files(
        self, document: dict, scenes_dir: Path, *, shot: dict | None = None, timeout: float = 180.0
    ) -> dict[str, Path]:
        exe = self._which("blender")
        if not exe:
            raise ValueError("未找到 Blender")
        if not isinstance(document, dict):
            raise ValueError("场景文档无效")
        scenes_dir = Path(scenes_dir)
        scenes_dir.mkdir(parents=True, exist_ok=True)
        stem = "scene_" + uuid.uuid4().hex[:10]
        spec = scenes_dir / f"{stem}.json"
        blend = scenes_dir / f"{stem}.blend"
        payload = {**document, **({"shot": shot} if shot is not None else {})}
        spec.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf8")
        try:
            self.exec_tool(self._scene_command(exe, spec), timeout=timeout)
        except Exception:
            spec.unlink(missing_ok=True)
            blend.unlink(missing_ok=True)
            raise
        if not blend.is_file() or blend.stat().st_size <= 0:
            spec.unlink(missing_ok=True)
            blend.unlink(missing_ok=True)
            raise ValueError("Blender 未生成场景文件")
        return {"stem": scenes_dir / stem, "spec": spec, "blend": blend}

    def build_scene_document(self, document: dict, scenes_dir: Path) -> Path:
        return self._build_scene_files(document, scenes_dir)["blend"]

    def render_scene_reference(
        self, document: dict, shot: dict, scenes_dir: Path, timeout: float = 600.0
    ) -> dict[str, Path]:
        exe = self._which("blender")
        if not exe:
            raise ValueError("未找到 Blender")
        if not isinstance(document, dict) or not isinstance(shot, dict):
            raise ValueError("场景文档或镜头无效")
        scenes_dir = Path(scenes_dir)
        scenes_dir.mkdir(parents=True, exist_ok=True)
        stem = "scene_" + uuid.uuid4().hex[:10]
        base = scenes_dir / stem
        files = {
            "spec": base.with_suffix(".json"),
            "blend": base.with_suffix(".blend"),
            "first": scenes_dir / f"{stem}_first.png",
            "last": scenes_dir / f"{stem}_last.png",
            "guide": scenes_dir / f"{stem}_guide.mp4",
            "meta": scenes_dir / f"{stem}_render.json",
        }
        payload = {**document, "shot": shot}
        files["spec"].write_text(json.dumps(payload, ensure_ascii=False), encoding="utf8")

        def cleanup() -> None:
            for path in files.values():
                path.unlink(missing_ok=True)

        try:
            self.exec_tool(self._scene_command(exe, files["spec"]), timeout=timeout)
            required = ("blend", "first", "last", "guide")
            missing = [key for key in required if not files[key].is_file() or files[key].stat().st_size <= 0]
            if missing:
                raise ValueError("Blender 未生成完整场景参考：" + "、".join(missing))
            version = self._blender_version(exe)
            meta = {
                "id": stem,
                "files": {key: str(path) for key, path in files.items()},
                "shot": shot,
                "blender": version,
            }
            files["meta"].write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf8")
        except Exception:
            cleanup()
            raise
        return files
