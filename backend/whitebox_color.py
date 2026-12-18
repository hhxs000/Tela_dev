"""Color diagnostics, frame sampling and 5-second delivery copies for whitebox output.

This module is a pure/media utility layer: it never imports aiohttp and never
calls a model. All video facts come from ffprobe on the actual files.
"""

from __future__ import annotations

import os
import secrets
import shutil
import subprocess
from pathlib import Path
from typing import Callable

from PIL import Image, ImageOps

from backend.whitebox_blender import WhiteboxBlenderError, probe_video_info

DELIVERY_FRAMES = 120
DELIVERY_FPS = 24.0


class WhiteboxColorError(RuntimeError):
    pass


def _error_tail(result: object) -> str:
    data = getattr(result, "stderr", b"") or b""
    if isinstance(data, bytes):
        data = data.decode("utf8", "replace")
    return str(data).strip()[-400:]


def color_metrics(path: Path) -> dict:
    """Diagnostic color numbers only. Never a verdict (dark clothing fools it)."""
    source = Path(path)
    if not source.is_file():
        raise WhiteboxColorError("图像文件不存在，无法计算颜色指标")
    try:
        with Image.open(source) as opened:
            image = ImageOps.exif_transpose(opened).convert("RGB")
    except OSError as error:
        raise WhiteboxColorError("图像无法读取，无法计算颜色指标：" + str(error)) from None
    image.thumbnail((256, 256))
    hsv = image.convert("HSV")
    sat = hsv.getchannel("S").tobytes()
    val = hsv.getchannel("V").tobytes()
    pixels = len(sat)
    if pixels == 0:
        raise WhiteboxColorError("图像为空，无法计算颜色指标")
    low = sum(1 for value in sat if value < 26)
    return {
        "mean_saturation": round(sum(sat) / (255.0 * pixels), 4),
        "low_saturation_ratio": round(low / pixels, 4),
        "mean_value": round(sum(val) / (255.0 * pixels), 4),
        "pixels": pixels,
    }


def sample_video_frames(
    path: Path,
    out_dir: Path,
    frames: tuple[int, int, int] = (0, 60, 119),
    *,
    run_fn: Callable[..., object] | None = None,
    probe_fn: Callable[[Path], dict] | None = None,
) -> list[Path]:
    """Extract requested frame indices, clamping the tail to the real frame count."""
    source = Path(path)
    if not source.is_file():
        raise WhiteboxColorError("视频文件不存在，无法抽帧")
    try:
        info = (probe_fn or probe_video_info)(source)
    except (WhiteboxBlenderError, OSError, ValueError) as error:
        raise WhiteboxColorError("无法探测视频：" + str(error)) from None
    total = int(info.get("nb_frames") or 0)
    if total < 1:
        raise WhiteboxColorError("视频没有可抽取的帧")
    indices: list[int] = []
    for value in frames:
        try:
            index = int(value)
        except (TypeError, ValueError):
            raise WhiteboxColorError("抽帧帧号无效") from None
        index = max(0, min(index, total - 1))
        if index not in indices:
            indices.append(index)
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    exe = shutil.which("ffmpeg") or "ffmpeg"
    outputs: list[Path] = []
    for index in indices:
        target = out / f"frame-{index:04d}.png"
        args = [
            exe,
            "-y",
            "-v",
            "error",
            "-nostdin",
            "-i",
            str(source),
            "-vf",
            f"select=eq(n\\,{index})",
            "-frames:v",
            "1",
            str(target),
        ]
        try:
            result = (run_fn or subprocess.run)(args, capture_output=True, timeout=120)
        except (OSError, subprocess.SubprocessError) as error:
            raise WhiteboxColorError(f"抽帧失败（第 {index} 帧）：{error}") from None
        if getattr(result, "returncode", 1) != 0 or not target.is_file() or target.stat().st_size <= 0:
            raise WhiteboxColorError(
                f"抽帧失败（第 {index} 帧）：" + (_error_tail(result) or "未生成图像")
            )
        outputs.append(target)
    return outputs


def trim_to_delivery(
    source: Path,
    target: Path,
    *,
    frames: int = DELIVERY_FRAMES,
    fps: float = DELIVERY_FPS,
    run_fn: Callable[..., object] | None = None,
    probe_fn: Callable[[Path], dict] | None = None,
) -> dict:
    """Re-encode the first `frames` frames to a silent H.264/yuv420p delivery copy.

    The source is never modified. The temporary file is only atomically moved
    into place after ffprobe confirms frames, duration, size, fps, codec/format
    and absence of audio.
    """
    src = Path(source)
    dst = Path(target)
    target_frames = int(frames)
    target_fps = float(fps)
    if target_frames < 1 or target_fps <= 0:
        raise WhiteboxColorError("交付帧数与帧率无效")
    if not src.is_file():
        raise WhiteboxColorError("待裁剪视频不存在")
    probe = probe_fn or probe_video_info
    try:
        source_info = probe(src)
    except (WhiteboxBlenderError, OSError, ValueError) as error:
        raise WhiteboxColorError("无法探测待裁剪视频：" + str(error)) from None
    if int(source_info.get("nb_frames") or 0) < target_frames:
        raise WhiteboxColorError(
            f"待裁剪视频帧数不足（{source_info.get('nb_frames')} < {target_frames}）"
        )
    try:
        if dst.resolve() == src.resolve():
            raise WhiteboxColorError("交付副本不能覆盖原始视频")
    except OSError:
        pass

    def delivery_problems(info: dict) -> list[str]:
        problems: list[str] = []
        if int(info.get("nb_frames") or 0) != target_frames:
            problems.append(f"帧数 {info.get('nb_frames')} != {target_frames}")
        if abs(float(info.get("duration") or 0.0) - target_frames / target_fps) > 0.01:
            problems.append(f"时长 {info.get('duration')} 不等于 {target_frames / target_fps:g} 秒")
        if str(info.get("codec_name") or "") != "h264":
            problems.append("不是 H.264")
        if str(info.get("pix_fmt") or "") != "yuv420p":
            problems.append("不是 yuv420p")
        if bool(info.get("has_audio")):
            problems.append("仍含音轨")
        if abs(float(info.get("fps") or 0.0) - target_fps) > 0.02:
            problems.append(f"帧率 {info.get('fps')} != {target_fps}")
        if (int(info.get("width") or 0), int(info.get("height") or 0)) != (
            int(source_info.get("width") or 0),
            int(source_info.get("height") or 0),
        ):
            problems.append("分辨率与原始视频不一致")
        return problems

    def delivery_report(info: dict, path: Path) -> dict:
        return {
            "path": str(path.resolve()),
            "width": int(info["width"]),
            "height": int(info["height"]),
            "fps": float(info["fps"]),
            "frames": int(info["nb_frames"]),
            "seconds": round(float(info["duration"]), 6),
            "hasAudio": bool(info["has_audio"]),
            "codec": str(info.get("codec_name") or ""),
            "pixFmt": str(info.get("pix_fmt") or ""),
            "bytes": path.stat().st_size,
        }

    if dst.exists():
        # Never replace an existing delivery. Repeating the same finalize key
        # for an already valid delivery is idempotent (safe after a crash);
        # any other use of the key is refused and needs a fresh key.
        try:
            existing_info = probe(dst)
        except (WhiteboxBlenderError, OSError, ValueError) as error:
            raise WhiteboxColorError("交付副本已存在且无法验证，不会覆盖旧版本：" + str(error)) from None
        problems = delivery_problems(existing_info)
        if problems:
            raise WhiteboxColorError("交付副本已存在但探针未通过，不会覆盖旧版本：" + "；".join(problems))
        return delivery_report(existing_info, dst)

    dst.parent.mkdir(parents=True, exist_ok=True)
    tmp = dst.with_name(f"{dst.stem}.{secrets.token_hex(4)}.tmp{dst.suffix or '.mp4'}")
    exe = shutil.which("ffmpeg") or "ffmpeg"
    args = [
        exe,
        "-y",
        "-v",
        "error",
        "-nostdin",
        "-i",
        str(src),
        "-map",
        "0:v:0",
        "-frames:v",
        str(target_frames),
        "-an",
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "18",
        "-pix_fmt",
        "yuv420p",
        "-r",
        f"{target_fps:g}",
        "-movflags",
        "+faststart",
        str(tmp),
    ]
    try:
        try:
            result = (run_fn or subprocess.run)(args, capture_output=True, timeout=300)
        except (OSError, subprocess.SubprocessError) as error:
            raise WhiteboxColorError("交付裁剪失败：" + str(error)) from None
        if getattr(result, "returncode", 1) != 0 or not tmp.is_file() or tmp.stat().st_size <= 0:
            raise WhiteboxColorError("交付裁剪失败：" + (_error_tail(result) or "未生成文件"))
        try:
            info = probe(tmp)
        except (WhiteboxBlenderError, OSError, ValueError) as error:
            raise WhiteboxColorError("交付副本探测失败：" + str(error)) from None
        problems = delivery_problems(info)
        if problems:
            raise WhiteboxColorError("交付副本探针未通过：" + "；".join(problems))
        if dst.exists():
            raise WhiteboxColorError("交付副本已存在，不会覆盖旧版本")
        os.replace(tmp, dst)
    finally:
        try:
            tmp.unlink(missing_ok=True)
        except OSError:
            pass
    return delivery_report(info, dst)
