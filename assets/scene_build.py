"""Build editable Blender scenes from a v2 scene document.

Backward compatible: a legacy JSON array of boxes still produces anonymous
cubes. The v2 path creates named collections/objects, simple materials,
mannequin placeholders, lights, a camera with baked position/target keys and
optionally renders first/last stills plus a silent H.264 guide video.
"""

import json
import math
import re
import sys
from pathlib import Path

import bpy
from mathutils import Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
from scene_components import build_component  # noqa: E402
from scene_media import add_backplate, build_billboard  # noqa: E402


def srgb_channel(value):
    c = value / 255.0
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def rgb(hex_color):
    h = hex_color.lstrip("#")
    return tuple(srgb_channel(int(h[i : i + 2], 16)) for i in (0, 2, 4))


def lerp(a, b, t):
    return [a[i] + (b[i] - a[i]) * t for i in range(3)]


def ease(t, kind):
    return t * t * (3.0 - 2.0 * t) if kind == "ease_in_out" else t


def safe_name(text, fallback):
    cleaned = re.sub(r"[^\w\u3400-\u9fff-]+", "_", str(text or "").strip())
    return (cleaned or fallback)[:24]


def relocate(obj, collection):
    for old in list(obj.users_collection):
        old.objects.unlink(obj)
    collection.objects.link(obj)


def make_material(hex_color):
    name = "MAT_" + hex_color.lstrip("#").lower()
    existing = bpy.data.materials.get(name)
    if existing:
        return existing
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = next(node for node in mat.node_tree.nodes if node.type == "BSDF_PRINCIPLED")
    color = (*rgb(hex_color), 1.0)
    for key in ("Base Color", "Roughness"):
        if key in bsdf.inputs:
            bsdf.inputs[key].default_value = color if key == "Base Color" else 0.82
    mat.diffuse_color = color
    return mat


def apply_dimensions(obj, size):
    obj.dimensions = size
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    obj.select_set(False)


def build_object(spec, index, collection, material, assets=None):
    role = spec["role"]
    shape = spec["shape"]
    name = safe_name(spec.get("name"), spec["id"])
    prefix = {"environment": "ENV", "prop": "PROP", "mannequin": "MANNEQUIN"}[role]
    label = f"{prefix}_{index:02d}_{name}"
    x, y, z = spec["center"]
    w, d, h = spec["size"]
    yaw = math.radians(float(spec.get("yaw") or 0))

    if shape == "billboard":
        path = (assets or {}).get(spec.get("imageRef"))
        if not path:
            raise ValueError(f"立牌 {spec['id']} 缺少人物参考图资源")
        return build_billboard(spec, label, collection, path)

    if shape == "component":
        return build_component(spec, label, collection, material)

    if shape == "mannequin":
        root = bpy.data.objects.new(label, None)
        root.empty_display_type = "PLAIN_AXES"
        root.empty_display_size = 0.25
        root.location = (x, y, z)
        root.rotation_euler = (0, 0, yaw)
        collection.objects.link(root)
        parts = [
            ("head", "sphere", [w * 0.5, d * 0.5, h * 0.22], h * 0.39),
            ("body", "cylinder", [w, d, h * 0.42], h * 0.09),
            ("legs", "cylinder", [w * 0.72, d * 0.72, h * 0.46], -h * 0.27),
        ]
        for part_name, kind, dims, offset in parts:
            if kind == "sphere":
                bpy.ops.mesh.primitive_uv_sphere_add(
                    segments=16, ring_count=8, radius=0.5, location=(0, 0, 0)
                )
            else:
                bpy.ops.mesh.primitive_cylinder_add(
                    vertices=24, radius=0.5, depth=1, location=(0, 0, 0)
                )
            part = bpy.context.object
            part.name = f"{label}_{part_name}"
            apply_dimensions(part, dims)
            part.parent = root
            part.location = (0, 0, offset)
            part.data.materials.append(material)
            relocate(part, collection)
        return root

    if shape == "cylinder":
        bpy.ops.mesh.primitive_cylinder_add(vertices=24, radius=0.5, depth=1, location=spec["center"])
    else:
        bpy.ops.mesh.primitive_cube_add(size=1, location=spec["center"])
    obj = bpy.context.object
    obj.name = label
    obj.rotation_euler = (0, 0, yaw)
    apply_dimensions(obj, (w, d, h))
    obj.data.materials.append(material)
    relocate(obj, collection)
    return obj


def look_at(obj, target):
    direction = Vector(target) - obj.location
    obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()


def setup_lighting(scene, lights, center, span):
    key = bpy.data.lights.new("LIGHT_Key", type="SUN")
    key.energy = 3.2
    key.angle = math.radians(12)
    key_obj = bpy.data.objects.new("LIGHT_Key", key)
    lights.objects.link(key_obj)
    key_obj.location = (center[0] + span, center[1] - span, center[2] + span * 1.6)
    look_at(key_obj, center)

    fill = bpy.data.lights.new("LIGHT_Fill", type="AREA")
    fill.energy = 500.0
    fill.size = span * 0.8
    fill.color = (0.78, 0.86, 1.0)
    fill_obj = bpy.data.objects.new("LIGHT_Fill", fill)
    lights.objects.link(fill_obj)
    fill_obj.location = (center[0] - span * 1.2, center[1] - span * 0.4, center[2] + span * 0.7)
    look_at(fill_obj, center)

    rim = bpy.data.lights.new("LIGHT_Rim", type="AREA")
    rim.energy = 650.0
    rim.size = span * 0.7
    rim_obj = bpy.data.objects.new("LIGHT_Rim", rim)
    lights.objects.link(rim_obj)
    rim_obj.location = (center[0] - span * 0.4, center[1] + span * 1.4, center[2] + span)
    look_at(rim_obj, center)


def build_scene(payload, spec_path):
    objects = payload["objects"]
    camera = payload["camera"]
    shot = payload.get("shot")
    assets = payload.get("assets") or {}
    scene = bpy.context.scene
    scene.unit_settings.system = "METRIC"
    scene.unit_settings.scale_length = 1.0
    cols = {
        name: bpy.data.collections.new(name) for name in ("ENV", "PROPS", "CAST", "CAMERA", "LIGHTS")
    }
    for collection in cols.values():
        scene.collection.children.link(collection)
    target_col = {"environment": cols["ENV"], "prop": cols["PROPS"], "mannequin": cols["CAST"]}
    centers = []
    built = []
    for spec in objects:
        material = make_material(spec["color"])
        obj = build_object(spec, len(centers) + 1, target_col[spec["role"]], material, assets)
        built.append((spec, obj))
        centers.append(
            [
                spec["center"][i] - spec["size"][i] / 2
                for i in range(3)
            ]
            + [spec["center"][i] + spec["size"][i] / 2 for i in range(3)]
        )
    low = [min(c[i] for c in centers) for i in range(3)]
    high = [max(c[i + 3] for c in centers) for i in range(3)]
    center = [(low[i] + high[i]) / 2 for i in range(3)]
    span = max(4.0, max(high[i] - low[i] for i in range(3)))

    setup_lighting(scene, cols["LIGHTS"], center, span)
    world = bpy.data.worlds.new("WORLD_Scene")
    world.use_nodes = True
    bg = next(node for node in world.node_tree.nodes if node.type == "BACKGROUND")
    bg.inputs[0].default_value = (0.16, 0.19, 0.24, 1.0)
    bg.inputs[1].default_value = 0.65
    scene.world = world

    cam_data = bpy.data.cameras.new("CAM_Scene")
    cam_data.lens = float(camera["lens_mm"])
    cam_data.sensor_width = 36.0
    cam_data.sensor_fit = "HORIZONTAL"
    cam_data.clip_start = 0.05
    cam_data.clip_end = 500.0
    cam = bpy.data.objects.new("CAM_Scene", cam_data)
    cols["CAMERA"].objects.link(cam)
    scene.camera = cam
    target = bpy.data.objects.new("CAM_Target", None)
    target.empty_display_size = 0.2
    cols["CAMERA"].objects.link(target)
    constraint = cam.constraints.new(type="TRACK_TO")
    constraint.target = target
    constraint.track_axis = "TRACK_NEGATIVE_Z"
    constraint.up_axis = "UP_Y"

    moving = [(spec, obj) for spec, obj in built if spec.get("motion") and spec["role"] == "mannequin"]

    def set_motion_pose(obj, motion, t):
        eased = ease(t, motion.get("easing", "ease_in_out"))
        start, end = motion["start"], motion["end"]
        obj.location = lerp(start["center"], end["center"], eased)
        yaw = start["yaw"] + (end["yaw"] - start["yaw"]) * eased
        obj.rotation_euler = (0.0, 0.0, math.radians(yaw))

    for spec, obj in moving:
        set_motion_pose(obj, spec["motion"], 0.0)

    if shot:
        frames = int(shot["frames"])
        scene.render.fps = int(shot["fps"])
        scene.render.fps_base = 1.0
        scene.frame_start = 1
        scene.frame_end = frames
        for frame in range(1, frames + 1):
            t = 0.0 if frames <= 1 else ease((frame - 1) / (frames - 1), camera["easing"])
            cam.location = lerp(camera["start"]["position"], camera["end"]["position"], t)
            target.location = lerp(camera["start"]["target"], camera["end"]["target"], t)
            cam.keyframe_insert(data_path="location", frame=frame)
            target.keyframe_insert(data_path="location", frame=frame)
        cam.location = camera["start"]["position"]
        target.location = camera["start"]["target"]
        for spec, obj in moving:
            for frame in range(1, frames + 1):
                t = 0.0 if frames <= 1 else (frame - 1) / (frames - 1)
                set_motion_pose(obj, spec["motion"], t)
                obj.keyframe_insert(data_path="location", frame=frame)
                obj.keyframe_insert(data_path="rotation_euler", frame=frame)
            set_motion_pose(obj, spec["motion"], 0.0)
    else:
        cam.location = camera["start"]["position"]
        target.location = camera["start"]["target"]
    add_backplate(cam, cols["CAMERA"], payload, assets, shot)
    bpy.context.view_layer.update()
    return cam, target


def configure_render(scene, shot):
    render = scene.render
    try:
        render.engine = "BLENDER_EEVEE"
    except TypeError:
        render.engine = "BLENDER_WORKBENCH"
    if hasattr(scene, "eevee") and hasattr(scene.eevee, "taa_render_samples"):
        scene.eevee.taa_render_samples = 16
    render.resolution_x = int(shot["width"])
    render.resolution_y = int(shot["height"])
    render.resolution_percentage = 100
    render.pixel_aspect_x = 1.0
    render.pixel_aspect_y = 1.0
    render.fps = int(shot["fps"])
    render.fps_base = 1.0
    render.use_file_extension = True
    try:
        scene.view_settings.view_transform = "Standard"
        scene.view_settings.look = "None"
    except Exception:
        pass
    render.image_settings.media_type = "IMAGE"
    render.image_settings.file_format = "PNG"
    render.image_settings.color_mode = "RGB"


def render_reference(scene, spec_path, shot):
    stem = spec_path.stem
    outdir = spec_path.parent
    configure_render(scene, shot)
    render = scene.render
    frames = int(shot["frames"])
    for number, target_frame, suffix in ((1, 1, "_first.png"), (2, frames, "_last.png")):
        scene.frame_set(target_frame)
        render.filepath = str(outdir / f"{stem}{suffix}")
        bpy.ops.render.render(write_still=True)
    render.image_settings.media_type = "VIDEO"
    render.image_settings.file_format = "FFMPEG"
    render.ffmpeg.format = "MPEG4"
    render.ffmpeg.codec = "H264"
    render.ffmpeg.constant_rate_factor = "MEDIUM"
    render.ffmpeg.audio_codec = "NONE"
    render.filepath = str(outdir / f"{stem}_guide.mp4")
    scene.frame_start = 1
    scene.frame_end = frames
    bpy.ops.render.render(animation=True)


def main():
    path = Path(sys.argv[-1])
    payload = json.loads(path.read_text(encoding="utf8"))
    bpy.ops.wm.read_factory_settings(use_empty=True)
    if isinstance(payload, list):
        # Legacy /prod/scene path: anonymous box blockout.
        for box in payload:
            bpy.ops.mesh.primitive_cube_add(size=1, location=box[:3])
            bpy.context.object.dimensions = box[3:]
        bpy.ops.wm.save_as_mainfile(filepath=str(path.with_suffix(".blend")))
        return
    if not isinstance(payload, dict) or payload.get("version") not in (2, 3):
        raise ValueError("不支持的场景文档")
    scene = bpy.context.scene
    build_scene(payload, path)
    shot = payload.get("shot")
    if shot:
        configure_render(scene, shot)
    blend_path = path.with_suffix(".blend")
    bpy.ops.wm.save_as_mainfile(filepath=str(blend_path))
    if shot:
        render_reference(scene, path, shot)


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print(f"场景渲染失败: {error}", file=sys.stderr)
        raise
