"""Deterministic low-poly builders for the parameterized scene components.

Only primitives are generated here; no network, filesystem or user-supplied
code is evaluated. Every instance becomes an Empty root (at the SceneDoc
center/yaw) plus a handful of named child meshes inside the final bbox.
"""

from __future__ import annotations

import math

import bpy


def _move_to_collection(obj, collection):
    for old in list(obj.users_collection):
        old.objects.unlink(obj)
    collection.objects.link(obj)


def _add_part(kind, name, local, dims, root, collection, material, rotation=None):
    if kind == "sphere":
        bpy.ops.mesh.primitive_uv_sphere_add(segments=16, ring_count=8, radius=0.5, location=(0, 0, 0))
    elif kind == "cylinder":
        bpy.ops.mesh.primitive_cylinder_add(vertices=16, radius=0.5, depth=1, location=(0, 0, 0))
    else:
        bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 0, 0))
    obj = bpy.context.object
    obj.name = name
    obj.data.name = name + "_mesh"
    _move_to_collection(obj, collection)
    obj.parent = root
    obj.location = local
    obj.scale = dims
    if rotation is not None:
        obj.rotation_euler = rotation
    obj.data.materials.append(material)
    return obj


def _build_door(ctx):
    w, d, h = ctx["w"], ctx["d"], ctx["h"]
    part = ctx["part"]
    post = min(0.12, w * 0.16)
    top = min(0.12, h * 0.08)
    for side in (-1, 1):
        part("cube", "post", (side * (w / 2 - post / 2), 0, 0), (post, d, h))
    part("cube", "lintel", (0, 0, h / 2 - top / 2), (w, d, top))
    part("cube", "slab", (0, 0.01, -top / 2), (w - post * 2, d * 0.5, h - top))
    part("sphere", "knob", (w * 0.30, d * 0.62, -h * 0.03), (0.08, 0.08, 0.08))


def _build_window(ctx):
    w, d, h = ctx["w"], ctx["d"], ctx["h"]
    part = ctx["part"]
    bar = min(0.09, min(w, h) * 0.12)
    for side in (-1, 1):
        part("cube", "jamb", (side * (w / 2 - bar / 2), 0, 0), (bar, d, h))
        part("cube", "sill", (0, 0, side * (h / 2 - bar / 2)), (w, d, bar))
    part("cube", "mullion_v", (0, 0, 0), (bar * 0.7, d * 0.8, h - bar * 2))
    part("cube", "mullion_h", (0, 0, 0), (w - bar * 2, d * 0.8, bar * 0.7))


def _build_stairs(ctx):
    w, d, h = ctx["w"], ctx["d"], ctx["h"]
    steps = int(ctx["params"].get("steps", 6))
    part = ctx["part"]
    for i in range(steps):
        step_h = (i + 1) * h / steps
        part(
            "cube",
            f"step_{i + 1:02d}",
            (0, -d / 2 + (i + 0.5) * d / steps, -h / 2 + step_h / 2),
            (w, d / steps, step_h),
        )


def _build_railing(ctx):
    w, d, h = ctx["w"], ctx["d"], ctx["h"]
    posts = int(ctx["params"].get("posts", 4))
    part = ctx["part"]
    part("cube", "top_rail", (0, 0, h / 2 - 0.05), (w, d, 0.1))
    part("cube", "bottom_rail", (0, 0, -h / 2 + 0.12), (w, d, 0.08))
    for i in range(posts):
        x = -w / 2 + w / (posts - 1) * i if posts > 1 else 0
        part("cube", f"post_{i + 1:02d}", (x, 0, 0), (0.08, d, h))


def _build_streetlamp(ctx):
    w, d, h = ctx["w"], ctx["d"], ctx["h"]
    part = ctx["part"]
    pole_x = -w / 2 + 0.08
    part("cylinder", "pole", (pole_x, 0, 0), (0.16, 0.16, h))
    part("cube", "arm", (0, 0, h / 2 - 0.10), (w - 0.16, 0.12, 0.12))
    part("cube", "lamp_head", (w / 2 - w * 0.17, 0, h / 2 - 0.22), (w * 0.34, d * 0.72, 0.22))


def _build_bench(ctx):
    w, d, h = ctx["w"], ctx["d"], ctx["h"]
    slats = int(ctx["params"].get("slats", 3))
    part = ctx["part"]
    seat_z = -h / 2 + 0.45
    seat_depth = d * 0.55
    for i in range(slats):
        y = -seat_depth / 2 + (i + 0.5) * seat_depth / slats
        part(
            "cube",
            f"seat_slat_{i + 1:02d}",
            (0, y - d * 0.12, seat_z),
            (w, seat_depth / slats * 0.85, 0.07),
        )
    back_h = h - 0.35
    part("cube", "back", (0, d / 2 - 0.06, h / 2 - back_h / 2), (w, 0.09, back_h))
    for side in (-1, 1):
        part("cube", "leg", (side * (w / 2 - 0.08), -d * 0.12, -h / 2 + (seat_z + h / 2) / 2), (0.1, d * 0.5, seat_z + h / 2))


def _build_table(ctx):
    w, d, h = ctx["w"], ctx["d"], ctx["h"]
    part = ctx["part"]
    part("cube", "top", (0, 0, h / 2 - 0.05), (w, d, 0.1))
    leg_h = h - 0.1
    for sx in (-1, 1):
        for sy in (-1, 1):
            part(
                "cube",
                f"leg_{'L' if sx < 0 else 'R'}{'F' if sy > 0 else 'B'}",
                (sx * (w / 2 - 0.08), sy * (d / 2 - 0.08), -h / 2 + leg_h / 2),
                (0.1, 0.1, leg_h),
            )


def _build_tree(ctx):
    w, d, h = ctx["w"], ctx["d"], ctx["h"]
    crown = ctx["params"].get("crown", "round")
    part = ctx["part"]
    trunk_h = h * 0.55
    part("cylinder", "trunk", (0, 0, -h / 2 + trunk_h / 2), (w * 0.18, d * 0.18, trunk_h))
    if crown == "tall":
        cw, ch = w, h * 0.72
    else:
        cw, ch = w, h * 0.62
    part("sphere", "crown", (0, 0, h / 2 - ch / 2), (cw, cw * d / max(w, 0.01), ch))


def _build_roof(ctx):
    w, d, h = ctx["w"], ctx["d"], ctx["h"]
    root, collection, material, name = ctx["root"], ctx["collection"], ctx["material"], ctx["label"]
    verts = [
        (-w / 2, -d / 2, -h / 2),
        (w / 2, -d / 2, -h / 2),
        (0, -d / 2, h / 2),
        (-w / 2, d / 2, -h / 2),
        (w / 2, d / 2, -h / 2),
        (0, d / 2, h / 2),
    ]
    faces = [(0, 1, 4, 3), (0, 2, 5, 3), (1, 2, 5, 4), (0, 1, 2), (3, 4, 5)]
    mesh = bpy.data.meshes.new(name + "_gable_mesh")
    mesh.from_pydata(verts, [], faces)
    mesh.update()
    obj = bpy.data.objects.new(name + "_gable", mesh)
    collection.objects.link(obj)
    obj.parent = root
    obj.data.materials.append(material)


def _build_vehicle(ctx):
    w, d, h = ctx["w"], ctx["d"], ctx["h"]
    part = ctx["part"]
    part("cube", "body", (0, 0, -h / 2 + h * 0.36), (w, d, h * 0.44))
    part("cube", "cabin", (0, -d * 0.06, h / 2 - h * 0.25), (w * 0.82, d * 0.45, h * 0.42))
    wheel_d = min(w * 0.22, h * 0.3)
    for sx in (-1, 1):
        for sy in (-1, 1):
            part(
                "cylinder",
                f"wheel_{'L' if sx < 0 else 'R'}{'F' if sy > 0 else 'B'}",
                (sx * (w / 2 - 0.02), sy * d * 0.30, -h / 2 + wheel_d * 0.15),
                (wheel_d, wheel_d, 0.16),
                rotation=(0, math.pi / 2, 0),
            )


BUILDERS = {
    "door": _build_door,
    "window": _build_window,
    "stairs": _build_stairs,
    "railing": _build_railing,
    "streetlamp": _build_streetlamp,
    "bench": _build_bench,
    "table": _build_table,
    "tree": _build_tree,
    "roof_gabled": _build_roof,
    "vehicle_simple": _build_vehicle,
}


def build_component(spec, label, collection, material):
    """Create an Empty root at spec.center/yaw plus its named mesh children."""
    component = spec["component"]
    kind = component["type"]
    builder = BUILDERS.get(kind)
    if builder is None:
        raise ValueError(f"未知构件：{kind}")
    weight, depth, height = (float(v) for v in spec["size"])
    root = bpy.data.objects.new(label, None)
    root.empty_display_type = "PLAIN_AXES"
    root.empty_display_size = 0.25
    root.location = tuple(float(v) for v in spec["center"])
    root.rotation_euler = (0, 0, math.radians(float(spec.get("yaw") or 0)))
    collection.objects.link(root)

    def part(kind_name, suffix, local, dims, rotation=None):
        return _add_part(
            kind_name,
            f"{label}_{suffix}",
            tuple(float(v) for v in local),
            tuple(float(v) for v in dims),
            root,
            collection,
            material,
            rotation=rotation,
        )

    builder(
        {
            "w": weight,
            "d": depth,
            "h": height,
            "params": component.get("params") or {},
            "root": root,
            "collection": collection,
            "material": material,
            "label": label,
            "part": part,
        }
    )
    return root
