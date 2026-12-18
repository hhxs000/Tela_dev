"""Controlled Workbench renderer for AI-authored or imported .blend files.

The caller provides a JSON config path after ``--``. This script never trusts
scripts embedded in an uploaded .blend and only reads/writes the managed copy.
"""

from __future__ import annotations

import json
import sys
import time
from pathlib import Path

import bpy


def _configure(scene, spec: dict) -> None:
    render = scene.render
    render.engine = "BLENDER_WORKBENCH"
    shading = scene.display.shading
    shading.light = "STUDIO"
    shading.color_type = "SINGLE"
    shading.single_color = (0.72, 0.72, 0.72)
    shading.show_shadows = True
    shading.show_cavity = True
    shading.show_object_outline = True
    try:
        shading.show_xray = False
    except Exception:
        pass
    render.resolution_x = int(spec["width"])
    render.resolution_y = int(spec["height"])
    render.resolution_percentage = 100
    render.pixel_aspect_x = 1.0
    render.pixel_aspect_y = 1.0
    render.fps = int(spec["fps"])
    render.fps_base = 1.0
    render.use_file_extension = True
    render.film_transparent = False
    scene.frame_start = 1
    scene.frame_end = int(spec["frames"])
    try:
        scene.view_settings.view_transform = "Standard"
        scene.view_settings.look = "None"
    except Exception:
        pass
    render.image_settings.media_type = "IMAGE"
    render.image_settings.file_format = "PNG"
    render.image_settings.color_mode = "RGB"


def main() -> None:
    if "--" not in sys.argv:
        raise RuntimeError("缺少白模渲染配置")
    config_path = Path(sys.argv[sys.argv.index("--") + 1])
    config = json.loads(config_path.read_text(encoding="utf8"))
    blend = Path(config["blend"])
    out_dir = Path(config["outDir"])
    renders = out_dir / "renders"
    renders.mkdir(parents=True, exist_ok=True)
    spec = config["spec"]

    bpy.ops.wm.open_mainfile(filepath=str(blend))
    scene = bpy.context.scene
    meshes = [
        obj for obj in scene.objects
        if obj.type == "MESH" and not getattr(obj, "hide_render", False)
    ]
    if not meshes:
        raise RuntimeError("白模中没有可见网格对象")
    camera = scene.camera or next((obj for obj in scene.objects if obj.type == "CAMERA"), None)
    if camera is None:
        raise RuntimeError("白模中缺少相机")
    scene.camera = camera

    _configure(scene, spec)
    render = scene.render
    frames = int(spec["frames"])
    first = renders / "first.png"
    mid = renders / "mid.png"
    last = renders / "last.png"
    guide = renders / "guide.mp4"
    meta_path = renders / "render.json"

    started = time.perf_counter()
    # Persist the rendering contract into the managed copy so a user opening
    # the delivered .blend sees the same engine, range, fps and output size.
    bpy.ops.wm.save_as_mainfile(filepath=str(blend))

    still_times = {}
    for label, frame, target in (
        ("first", 1, first),
        ("mid", max(1, (frames + 1) // 2), mid),
        ("last", frames, last),
    ):
        t0 = time.perf_counter()
        scene.frame_set(frame)
        render.image_settings.media_type = "IMAGE"
        render.image_settings.file_format = "PNG"
        render.filepath = str(target)
        bpy.ops.render.render(write_still=True)
        still_times[label] = round(time.perf_counter() - t0, 3)
        if not target.is_file() or target.stat().st_size <= 0:
            raise RuntimeError(f"未生成白模静帧：{label}")

    render.image_settings.media_type = "VIDEO"
    render.image_settings.file_format = "FFMPEG"
    render.ffmpeg.format = "MPEG4"
    render.ffmpeg.codec = "H264"
    render.ffmpeg.constant_rate_factor = "MEDIUM"
    render.ffmpeg.audio_codec = "NONE"
    render.filepath = str(guide)
    t0 = time.perf_counter()
    bpy.ops.render.render(animation=True)
    video_seconds = round(time.perf_counter() - t0, 3)
    if not guide.is_file() or guide.stat().st_size <= 0:
        raise RuntimeError("未生成白模引导视频")

    info = {
        "blenderVersion": bpy.app.version_string,
        "engine": render.engine,
        "camera": camera.name,
        "meshCount": len(meshes),
        "meshSample": [obj.name for obj in meshes[:20]],
        "width": render.resolution_x,
        "height": render.resolution_y,
        "fps": int(render.fps),
        "frames": frames,
        "seconds": float(spec["seconds"]),
        "frameStart": int(scene.frame_start),
        "frameEnd": int(scene.frame_end),
        "files": {
            "first": str(first),
            "mid": str(mid),
            "last": str(last),
            "guide": str(guide),
        },
        "renderSeconds": round(time.perf_counter() - started, 3),
        "stillSeconds": still_times,
        "videoSeconds": video_seconds,
    }
    meta_path.write_text(json.dumps(info, ensure_ascii=False, indent=2), encoding="utf8")


if __name__ == "__main__":
    main()
