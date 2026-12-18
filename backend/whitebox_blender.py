"""Isolated Blender process adapter for whitebox authoring and controlled renders."""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import tempfile
import threading
import time
from fractions import Fraction
from pathlib import Path
from typing import Callable

from PIL import Image, ImageStat

HERE = Path(__file__).resolve().parents[1]
DEFAULT_RENDER_SCRIPT = HERE / "assets" / "whitebox_render.py"
DEFAULT_SPEC = {"width": 960, "height": 544, "fps": 24, "seconds": 5.0, "frames": 120}


class WhiteboxBlenderError(RuntimeError):
    pass


RunFn = Callable[..., subprocess.CompletedProcess]
ProbeFn = Callable[[Path], dict]


def _creation_flags() -> int:
    return int(getattr(subprocess, "CREATE_NO_WINDOW", 0))


def _default_run(
    args: list[str], *, cwd: Path, timeout: float, cancel_event: threading.Event | None
) -> subprocess.CompletedProcess:
    """Run one child while polling so cancel/timeout can actually kill it."""
    cancel = cancel_event or threading.Event()
    if cancel.is_set():
        raise WhiteboxBlenderError("已取消")
    with tempfile.TemporaryFile() as output:
        try:
            proc = subprocess.Popen(
                args,
                cwd=str(cwd),
                stdout=output,
                stderr=subprocess.STDOUT,
                creationflags=_creation_flags(),
            )
        except OSError as error:
            raise WhiteboxBlenderError(f"无法启动 Blender：{error}") from None
        started = time.monotonic()
        try:
            while proc.poll() is None:
                if cancel.is_set():
                    proc.kill()
                    proc.wait(timeout=10)
                    raise WhiteboxBlenderError("已取消")
                if time.monotonic() - started > timeout:
                    proc.kill()
                    proc.wait(timeout=10)
                    raise WhiteboxBlenderError("Blender 处理超时")
                time.sleep(0.15)
            output.seek(0)
            raw = output.read()
            return subprocess.CompletedProcess(args, proc.returncode, raw, b"")
        finally:
            if proc.poll() is None:
                try:
                    proc.kill()
                except OSError:
                    pass


def probe_video_info(path: Path, *, run_fn: RunFn | None = None) -> dict:
    """Read real container facts with ffprobe, independent of producer claims."""
    runner = run_fn or (lambda args, **kw: subprocess.run(args, **kw))
    args = [
        shutil.which("ffprobe") or "ffprobe",
        "-v",
        "error",
        "-count_frames",
        "-show_streams",
        "-show_format",
        "-of",
        "json",
        str(path),
    ]
    try:
        result = runner(args, capture_output=True, timeout=90)
    except (OSError, subprocess.SubprocessError) as error:
        raise WhiteboxBlenderError(f"无法探测视频：{error}") from None
    if result.returncode != 0:
        detail = (result.stderr or b"").decode("utf8", "replace")[-400:]
        raise WhiteboxBlenderError("视频探测失败：" + detail)
    try:
        raw = json.loads((result.stdout or b"").decode("utf8", "replace"))
        streams = raw.get("streams") or []
        video = next(item for item in streams if item.get("codec_type") == "video")
        fmt = raw.get("format") or {}
        fps = float(Fraction(str(video.get("r_frame_rate") or video.get("avg_frame_rate") or "0/1")))
        duration = float(video.get("duration") or fmt.get("duration") or 0.0)
        frames_text = video.get("nb_read_frames") or video.get("nb_frames")
        frames = int(frames_text) if frames_text else int(round(duration * fps))
        if duration <= 0 and fps > 0 and frames > 0:
            duration = frames / fps
        return {
            "codec_name": str(video.get("codec_name") or "").lower(),
            "pix_fmt": str(video.get("pix_fmt") or "").lower(),
            "width": int(video.get("width") or 0),
            "height": int(video.get("height") or 0),
            "fps": fps,
            "nb_frames": frames,
            "duration": duration,
            "has_audio": any(item.get("codec_type") == "audio" for item in streams),
        }
    except (ValueError, StopIteration, TypeError, ZeroDivisionError) as error:
        raise WhiteboxBlenderError("视频探测结果无法解析") from None


def _normalise_spec(spec: dict) -> dict:
    try:
        normal = {
            "width": int(spec["width"]),
            "height": int(spec["height"]),
            "fps": int(spec["fps"]),
            "frames": int(spec["frames"]),
            "seconds": float(spec.get("seconds", int(spec["frames"]) / int(spec["fps"]))),
        }
    except (KeyError, TypeError, ValueError, ZeroDivisionError):
        raise ValueError("白模渲染规格无效") from None
    if min(normal["width"], normal["height"], normal["fps"], normal["frames"]) <= 0:
        raise ValueError("白模渲染规格无效")
    return normal


def _check_png(path: Path, spec: dict, label: str) -> None:
    try:
        with Image.open(path) as image:
            if image.format != "PNG":
                raise WhiteboxBlenderError(f"{label} 不是 PNG")
            if image.size != (spec["width"], spec["height"]):
                raise WhiteboxBlenderError(f"{label} 尺寸不符合渲染规格")
            stats = ImageStat.Stat(image.convert("RGB"))
            mean = max(stats.mean)
            contrast = max(stats.stddev)
    except WhiteboxBlenderError:
        raise
    except Exception:
        raise WhiteboxBlenderError(f"{label} 无法读取") from None
    # A grey frame is expected to have both some brightness and internal
    # structure. Reject black/blank frames but do not grade artistic quality.
    if mean < 8 or contrast < 1.0:
        raise WhiteboxBlenderError(f"{label} 是黑帧或空白帧")


class BlenderWorker:
    def __init__(
        self,
        *,
        blender_exe: str | None = None,
        render_script: Path | None = None,
        run_fn: RunFn | None = None,
        probe_fn: ProbeFn | None = None,
    ) -> None:
        self.blender_exe = str(blender_exe).strip() if blender_exe is not None else (shutil.which("blender") or "")
        self.render_script = Path(render_script) if render_script else DEFAULT_RENDER_SCRIPT
        self._run_fn = run_fn or _default_run
        self._probe_fn = probe_fn or probe_video_info

    @property
    def available(self) -> bool:
        return bool(self.blender_exe)

    def _run_logged(
        self,
        args: list[str],
        *,
        cwd: Path,
        timeout: float,
        cancel_event: threading.Event | None,
        log_path: Path,
    ) -> subprocess.CompletedProcess:
        if cancel_event is not None and cancel_event.is_set():
            raise WhiteboxBlenderError("已取消")
        log_path.parent.mkdir(parents=True, exist_ok=True)
        try:
            result = self._run_fn(args, cwd=cwd, timeout=timeout, cancel_event=cancel_event)
        except WhiteboxBlenderError:
            raise
        except subprocess.TimeoutExpired:
            raise WhiteboxBlenderError("Blender 处理超时") from None
        except Exception as error:
            raise WhiteboxBlenderError(f"无法执行 Blender：{error}") from None
        out = result.stdout or b""
        err = result.stderr or b""
        if isinstance(out, str):
            out = out.encode("utf8", "replace")
        if isinstance(err, str):
            err = err.encode("utf8", "replace")
        log_path.write_bytes(out + (b"\n" if out and err else b"") + err)
        if cancel_event is not None and cancel_event.is_set():
            raise WhiteboxBlenderError("已取消")
        if result.returncode != 0:
            tail = (out + b"\n" + err).decode("utf8", "replace")[-1200:].strip()
            raise WhiteboxBlenderError(f"Blender 运行失败（退出码 {result.returncode}）：{tail}")
        return result

    def build_from_script(
        self,
        script: str,
        attempt_dir: Path,
        spec: dict,
        *,
        cancel_event: threading.Event | None = None,
        timeout: float = 90.0,
    ) -> dict:
        if not self.available:
            raise WhiteboxBlenderError("未找到 Blender")
        if not isinstance(script, str) or not script.strip():
            raise WhiteboxBlenderError("作者脚本为空")
        attempt = Path(attempt_dir)
        attempt.mkdir(parents=True, exist_ok=True)
        (attempt / "script.py").write_text(script, encoding="utf8")
        wrapper = attempt / "run_build.py"
        wrapper.write_text(
            "\n".join(
                [
                    "import bpy",
                    "import runpy",
                    "from pathlib import Path",
                    "ROOT = Path(__file__).resolve().parent",
                    "bpy.ops.wm.read_factory_settings(use_empty=True)",
                    "runpy.run_path(str(ROOT / 'script.py'), run_name='__main__')",
                    "bpy.ops.wm.save_as_mainfile(filepath=str(ROOT / 'scene.blend'))",
                    "",
                ]
            ),
            encoding="utf8",
        )
        args = [
            self.blender_exe,
            "-b",
            "--factory-startup",
            "--disable-autoexec",
            "--python-exit-code",
            "1",
            "--python",
            str(wrapper.resolve()),
        ]
        self._run_logged(
            args,
            cwd=attempt,
            timeout=float(timeout),
            cancel_event=cancel_event,
            log_path=attempt / "logs" / "build.log",
        )
        blend = attempt / "scene.blend"
        if not blend.is_file() or blend.stat().st_size <= 0:
            raise WhiteboxBlenderError("Blender 未生成 scene.blend")
        return {"blend": "scene.blend", "log": "logs/build.log"}

    def render(
        self,
        blend_path: Path,
        attempt_dir: Path,
        spec: dict,
        *,
        cancel_event: threading.Event | None = None,
        timeout: float = 240.0,
    ) -> dict:
        if not self.available:
            raise WhiteboxBlenderError("未找到 Blender")
        attempt = Path(attempt_dir).resolve()
        normal = _normalise_spec(spec)
        blend = Path(blend_path)
        if not blend.is_absolute():
            blend = attempt / blend
        blend = blend.resolve()
        if not blend.is_relative_to(attempt) or not blend.is_file() or blend.stat().st_size <= 0:
            raise WhiteboxBlenderError("待渲染 .blend 不在本轮工作目录或不存在")
        renders = attempt / "renders"
        renders.mkdir(parents=True, exist_ok=True)
        config = {"blend": str(blend), "outDir": str(attempt), "spec": normal}
        config_path = renders / "config.json"
        config_path.write_text(json.dumps(config, ensure_ascii=False), encoding="utf8")
        args = [
            self.blender_exe,
            "-b",
            "--factory-startup",
            "--disable-autoexec",
            "--python-exit-code",
            "1",
            "--python",
            str(self.render_script.resolve()),
            "--",
            str(config_path),
        ]
        self._run_logged(
            args,
            cwd=attempt,
            timeout=float(timeout),
            cancel_event=cancel_event,
            log_path=attempt / "logs" / "render.log",
        )
        required = ["first.png", "mid.png", "last.png", "guide.mp4", "render.json"]
        missing = [name for name in required if not (renders / name).is_file() or (renders / name).stat().st_size <= 0]
        if missing:
            raise WhiteboxBlenderError("白模渲染缺少产物：" + "、".join(missing))
        try:
            meta = json.loads((renders / "render.json").read_text("utf8"))
        except (OSError, ValueError):
            raise WhiteboxBlenderError("白模渲染元数据无法读取") from None
        if not isinstance(meta, dict) or not str(meta.get("camera") or "").strip():
            raise WhiteboxBlenderError("白模渲染没有相机")
        try:
            if int(meta.get("meshCount") or 0) <= 0:
                raise WhiteboxBlenderError("白模渲染没有可见网格")
        except (TypeError, ValueError):
            raise WhiteboxBlenderError("白模渲染网格信息无效") from None
        for label, name in (("首帧", "first.png"), ("中间帧", "mid.png"), ("尾帧", "last.png")):
            _check_png(renders / name, normal, label)
        guide = renders / "guide.mp4"
        try:
            info = self._probe_fn(guide)
        except WhiteboxBlenderError:
            raise
        except Exception as error:
            raise WhiteboxBlenderError(f"无法探测白模引导视频：{error}") from None
        try:
            codec = str(info.get("codec_name") or "").lower()
            width, height = int(info.get("width") or 0), int(info.get("height") or 0)
            raw_fps = info.get("fps") or info.get("r_frame_rate") or 0
            fps = float(Fraction(str(raw_fps))) if isinstance(raw_fps, str) and "/" in raw_fps else float(raw_fps)
            frames = int(info.get("nb_frames") or 0)
            duration = float(info.get("duration") or 0)
            has_audio = bool(info.get("has_audio"))
        except (TypeError, ValueError):
            raise WhiteboxBlenderError("白模引导视频探测结果无效") from None
        if codec not in {"h264", "avc1"}:
            raise WhiteboxBlenderError("白模引导视频不是 H.264")
        if (width, height) != (normal["width"], normal["height"]):
            raise WhiteboxBlenderError("白模引导视频尺寸不符合规格")
        if abs(fps - normal["fps"]) > 0.02:
            raise WhiteboxBlenderError("白模引导视频帧率不符合规格")
        if frames != normal["frames"]:
            raise WhiteboxBlenderError("白模引导视频帧数不符合规格")
        if abs(duration - normal["frames"] / normal["fps"]) > 0.08:
            raise WhiteboxBlenderError("白模引导视频时长不符合规格")
        if has_audio:
            raise WhiteboxBlenderError("白模引导视频不应包含音轨")
        return {
            "blend": blend.relative_to(attempt).as_posix(),
            "first": "renders/first.png",
            "mid": "renders/mid.png",
            "last": "renders/last.png",
            "guide": "renders/guide.mp4",
            "meta": "renders/render.json",
            "width": width,
            "height": height,
            "fps": fps,
            "frames": frames,
            "duration": duration,
            "hasAudio": False,
            "engine": str(meta.get("engine") or ""),
            "blenderVersion": str(meta.get("blenderVersion") or ""),
        }
