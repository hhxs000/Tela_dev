"""Image backplates and character billboards for reference previs.

All images are supplied by the trusted server-side asset map; this module only
builds unlit image materials and simple quads, never downloads or edits files.
"""

from __future__ import annotations

import math

import bpy


def _load_image(path):
    image = bpy.data.images.load(str(path), check_existing=True)
    if not image or image.size[0] <= 0 or image.size[1] <= 0:
        raise ValueError(f"场景参考图无法读取：{path}")
    return image


def _quad_mesh(name, verts, uvs):
    mesh = bpy.data.meshes.new(name + "_mesh")
    mesh.from_pydata(verts, [], [(0, 1, 2, 3)])
    mesh.update()
    layer = mesh.uv_layers.new(name="UVMap")
    for i, uv in enumerate(uvs):
        layer.data[i].uv = uv
    return mesh


def _image_material(name, image, *, alpha=False):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    links = mat.node_tree.links
    nodes.clear()
    output = nodes.new("ShaderNodeOutputMaterial")
    emission = nodes.new("ShaderNodeEmission")
    tex = nodes.new("ShaderNodeTexImage")
    tex.image = image
    links.new(tex.outputs["Color"], emission.inputs["Color"])
    if alpha:
        transparent = nodes.new("ShaderNodeBsdfTransparent")
        mix = nodes.new("ShaderNodeMixShader")
        links.new(tex.outputs["Alpha"], mix.inputs[0])
        links.new(transparent.outputs[0], mix.inputs[1])
        links.new(emission.outputs[0], mix.inputs[2])
        links.new(mix.outputs[0], output.inputs["Surface"])
        try:
            mat.surface_render_method = "DITHERED"
        except (AttributeError, TypeError):
            pass
    else:
        links.new(emission.outputs[0], output.inputs["Surface"])
    return mat


def build_billboard(spec, label, collection, path):
    """Upright image card at the object's center/yaw (width x height, y=0)."""
    w, d, h = (float(v) for v in spec["size"])
    image = _load_image(path)
    mesh = _quad_mesh(
        label,
        [(-w / 2, 0, -h / 2), (w / 2, 0, -h / 2), (w / 2, 0, h / 2), (-w / 2, 0, h / 2)],
        [(0, 0), (1, 0), (1, 1), (0, 1)],
    )
    obj = bpy.data.objects.new(label, mesh)
    collection.objects.link(obj)
    obj.location = tuple(float(v) for v in spec["center"])
    obj.rotation_euler = (0, 0, math.radians(float(spec.get("yaw") or 0)))
    obj.data.materials.append(_image_material("MAT_BILLBOARD_" + image.name, image, alpha=True))
    try:
        obj.visible_shadow = False
    except AttributeError:
        pass
    return obj


def add_backplate(camera, collection, payload, assets, shot):
    """Camera-parented full-frame image plane; stays behind all 3D objects."""
    backplate = payload.get("backplate")
    if not isinstance(backplate, dict):
        return None
    ref_id = str(backplate.get("refId") or "")
    path = (assets or {}).get(ref_id)
    if not path:
        raise ValueError("缺少背景板参考图资源")
    image = _load_image(path)
    width, height = int(image.size[0]), int(image.size[1])
    aspect = (float(shot["width"]) / float(shot["height"])) if shot else 16.0 / 9.0
    lens = max(1.0, float(camera.data.lens))
    distance = 50.0
    view_w = 2.0 * distance * math.tan(math.atan(18.0 / lens))
    view_h = view_w / aspect
    image_aspect = width / max(1.0, float(height))
    if image_aspect >= aspect:
        plane_h = view_h
        plane_w = view_h * image_aspect
    else:
        plane_w = view_w
        plane_h = view_w / image_aspect
    mesh = _quad_mesh(
        "BACKPLATE",
        [(-plane_w / 2, -plane_h / 2, 0), (plane_w / 2, -plane_h / 2, 0),
         (plane_w / 2, plane_h / 2, 0), (-plane_w / 2, plane_h / 2, 0)],
        [(0, 0), (1, 0), (1, 1), (0, 1)],
    )
    obj = bpy.data.objects.new("BACKPLATE_Image", mesh)
    collection.objects.link(obj)
    obj.parent = camera
    obj.location = (0.0, 0.0, -distance)
    obj.rotation_euler = (0.0, 0.0, 0.0)
    obj.data.materials.append(_image_material("MAT_BACKPLATE_" + image.name, image, alpha=False))
    try:
        obj.visible_shadow = False
    except AttributeError:
        pass
    return obj

