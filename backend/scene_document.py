"""Validation for editable browser scene documents and reference shots."""

from __future__ import annotations

import math
import re
from typing import Any

from backend.scene_components import normalize_scene_component

SCENE_VERSION = 3
SCENE_LEGACY_VERSIONS = frozenset({2})
SCENE_ROLES = frozenset({"environment", "prop", "mannequin"})
SCENE_SHAPES = frozenset({"box", "cylinder", "mannequin", "component", "billboard"})
SCENE_MOTIONS = frozenset(
    {
        "static",
        "push_in",
        "pull_out",
        "truck_left",
        "truck_right",
        "pan_left",
        "pan_right",
        "tilt_up",
        "tilt_down",
        "custom",
    }
)
SCENE_EASINGS = frozenset({"linear", "ease_in_out"})
REFERENCE_KINDS = frozenset({"scene", "character", "sketch"})
REFERENCE_LIMITS = {"scene": 1, "sketch": 1, "character": 6}
ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
COLOR_RE = re.compile(r"^#[0-9a-fA-F]{6}$")


def _num(value: object) -> bool:
    return (
        isinstance(value, (int, float))
        and not isinstance(value, bool)
        and math.isfinite(float(value))
    )


def _vec3(value: object, low: float, high: float) -> bool:
    return (
        isinstance(value, (list, tuple))
        and len(value) == 3
        and all(_num(v) and low <= float(v) <= high for v in value)
    )


def _invalid(detail: str) -> ValueError:
    return ValueError(f"场景数据无效：{detail}")


def validate_scene_document(value: object, assets: object = None) -> dict[str, Any]:
    if not isinstance(value, dict):
        raise _invalid("文档必须是对象")
    version = value.get("version")
    if (
        isinstance(version, bool)
        or not isinstance(version, int)
        or version not in ({SCENE_VERSION} | SCENE_LEGACY_VERSIONS)
    ):
        raise _invalid("版本必须为 2 或 3")
    raw_objects = value.get("objects")
    if not isinstance(raw_objects, list) or not 1 <= len(raw_objects) <= 80:
        raise _invalid("对象数量必须在 1–80 之间")
    objects: list[dict[str, Any]] = []
    seen: set[str] = set()
    for i, raw in enumerate(raw_objects, 1):
        if not isinstance(raw, dict):
            raise _invalid(f"对象 {i} 格式无效")
        oid = raw.get("id")
        if not isinstance(oid, str) or not ID_RE.fullmatch(oid):
            raise _invalid(f"对象 {i} ID 无效")
        if oid in seen:
            raise _invalid(f"对象 {i} ID 重复")
        seen.add(oid)
        name = raw.get("name")
        if not isinstance(name, str) or not name.strip() or len(name.strip()) > 80:
            raise _invalid(f"对象 {i} 名称无效")
        role = raw.get("role")
        shape = raw.get("shape")
        if role not in SCENE_ROLES:
            raise _invalid(f"对象 {i} 角色无效")
        if shape not in SCENE_SHAPES:
            raise _invalid(f"对象 {i} 形状无效")
        if (role == "mannequin") != (shape in {"mannequin", "billboard"}):
            raise _invalid(f"对象 {i} 人偶角色与形状不匹配")
        if shape == "billboard" and (not isinstance(raw.get("imageRef"), str) or not raw.get("imageRef")):
            raise _invalid(f"对象 {i} 的立牌缺少人物参考图")
        normalized_component = None
        if shape == "component":
            try:
                normalized_component = normalize_scene_component(raw.get("component"))
            except ValueError as exc:
                raise _invalid(f"对象 {i}：{exc}") from exc
        normalized_motion = None
        if "motion" in raw:
            if role != "mannequin":
                raise _invalid(f"对象 {i} 只有人物可以设置走位")
            motion_raw = raw.get("motion")
            if not isinstance(motion_raw, dict):
                raise _invalid(f"对象 {i} 的走位格式无效")
            easing = motion_raw.get("easing", "ease_in_out")
            if easing not in SCENE_EASINGS:
                raise _invalid(f"对象 {i} 的走位缓动无效")
            poses: dict[str, dict[str, Any]] = {}
            for part in ("start", "end"):
                pose = motion_raw.get(part)
                if not isinstance(pose, dict) or not _vec3(pose.get("center"), -100.0, 100.0):
                    raise _invalid(f"对象 {i} 的走位位置无效")
                yaw_value = pose.get("yaw")
                if not _num(yaw_value) or abs(float(yaw_value)) > 360:
                    raise _invalid(f"对象 {i} 的走位朝向无效")
                poses[part] = {
                    "center": [float(v) for v in pose["center"]],
                    "yaw": float(yaw_value),
                }
            normalized_motion = {**poses, "easing": easing}
        if not _vec3(raw.get("center"), -100.0, 100.0):
            raise _invalid(f"对象 {i} 位置无效")
        if not _vec3(raw.get("size"), 0.05, 100.0):
            raise _invalid(f"对象 {i} 尺寸无效")
        yaw = raw.get("yaw")
        if not _num(yaw) or abs(float(yaw)) > 360:
            raise _invalid(f"对象 {i} 朝向无效")
        color = raw.get("color")
        if not isinstance(color, str) or not COLOR_RE.fullmatch(color):
            raise _invalid(f"对象 {i} 颜色无效")
        normalized_object: dict[str, Any] = {
            "id": oid,
            "name": name.strip(),
            "role": role,
            "shape": shape,
            "center": [float(v) for v in raw["center"]],
            "size": [float(v) for v in raw["size"]],
            "yaw": float(yaw),
            "color": color.lower(),
        }
        if normalized_component is not None:
            normalized_object["component"] = normalized_component
        if shape == "billboard":
            normalized_object["imageRef"] = raw["imageRef"]
        if normalized_motion is not None:
            normalized_object["motion"] = normalized_motion
        objects.append(normalized_object)

    raw_camera = value.get("camera")
    if not isinstance(raw_camera, dict):
        raise _invalid("缺少相机")
    lens = raw_camera.get("lens_mm")
    if not _num(lens) or not 12 <= float(lens) <= 135:
        raise _invalid("相机焦距必须在 12–135mm")
    camera: dict[str, Any] = {"lens_mm": float(lens)}
    for key in ("start", "end"):
        pose = raw_camera.get(key)
        if not isinstance(pose, dict):
            raise _invalid(f"相机 {key} 无效")
        position, target = pose.get("position"), pose.get("target")
        if not _vec3(position, -100.0, 100.0) or not _vec3(target, -100.0, 100.0):
            raise _invalid(f"相机 {key} 位置或目标点无效")
        if math.dist([float(v) for v in position], [float(v) for v in target]) < 0.05:
            raise _invalid(f"相机 {key} 位置与目标点过近")
        camera[key] = {
            "position": [float(v) for v in position],
            "target": [float(v) for v in target],
        }
    motion, easing = raw_camera.get("motion"), raw_camera.get("easing")
    if motion not in SCENE_MOTIONS:
        raise _invalid("未知的相机运动预设")
    if easing not in SCENE_EASINGS:
        raise _invalid("未知的相机缓动方式")
    camera["motion"] = motion
    camera["easing"] = easing
    normalized: dict[str, Any] = {"version": SCENE_VERSION, "objects": objects, "camera": camera}
    refs_by_id: dict[str, dict[str, Any]] = {}
    if "references" in value:
        raw_refs = value.get("references")
        if not isinstance(raw_refs, list):
            raise _invalid("场景参考图列表无效")
        refs: list[dict[str, Any]] = []
        ref_ids: set[str] = set()
        file_ids: set[str] = set()
        counts = {"scene": 0, "sketch": 0, "character": 0}
        for i, raw in enumerate(raw_refs, 1):
            if not isinstance(raw, dict):
                raise _invalid(f"参考图 {i} 格式无效")
            rid = raw.get("id")
            if not isinstance(rid, str) or not ID_RE.fullmatch(rid) or rid in ref_ids:
                raise _invalid(f"参考图 {i} 的 ID 无效或重复")
            ref_ids.add(rid)
            kind = raw.get("kind")
            if not isinstance(kind, str) or kind not in REFERENCE_KINDS:
                raise _invalid(f"参考图 {i} 的用途无效")
            counts[kind] += 1
            label = raw.get("label")
            if not isinstance(label, str) or not label.strip() or len(label.strip()) > 80:
                raise _invalid(f"参考图 {i} 的名称必须为 1–80 字")
            file_id = raw.get("fileNodeId")
            if not isinstance(file_id, str) or not file_id or len(file_id) > 128 or file_id in file_ids:
                raise _invalid(f"参考图 {i} 的文件节点无效或重复")
            file_ids.add(file_id)
            send = raw.get("sendToVideo")
            if not isinstance(send, bool):
                raise _invalid(f"参考图 {i} 的送视频标记无效")
            refs.append(
                {
                    "id": rid,
                    "kind": kind,
                    "label": label.strip(),
                    "fileNodeId": file_id,
                    "sendToVideo": send,
                }
            )
        for kind, limit in REFERENCE_LIMITS.items():
            if counts[kind] > limit:
                raise _invalid(f"{kind} 参考图超过上限 {limit}")
        normalized["references"] = refs
        refs_by_id = {ref["id"]: ref for ref in refs}
    for obj in objects:
        if obj.get("shape") == "billboard":
            ref = refs_by_id.get(obj.get("imageRef"))
            if not ref or ref.get("kind") != "character":
                raise _invalid(f"立牌 {obj['id']} 必须引用人物参考图")
    used_ref_ids: set[str] = set()
    if "backplate" in value:
        raw_backplate = value.get("backplate")
        if (
            not isinstance(raw_backplate, dict)
            or not isinstance(raw_backplate.get("refId"), str)
        ):
            raise _invalid("背景板必须引用一张场景图")
        backplate_ref = refs_by_id.get(raw_backplate["refId"])
        if not backplate_ref or backplate_ref.get("kind") != "scene":
            raise _invalid("背景板必须引用一张场景图")
        normalized["backplate"] = {"refId": raw_backplate["refId"]}
        used_ref_ids.add(raw_backplate["refId"])
    for obj in objects:
        if obj.get("shape") == "billboard":
            used_ref_ids.add(obj["imageRef"])
    if used_ref_ids:
        if not isinstance(assets, dict):
            raise _invalid("缺少场景参考图资源")
        extra = set(assets) - used_ref_ids
        if extra:
            raise _invalid(f"场景资源包含未引用的图片：{sorted(extra)[0]}")
        missing = used_ref_ids - set(assets)
        if missing:
            raise _invalid(f"缺少场景参考图资源：{sorted(missing)[0]}")
        for ref_id in sorted(used_ref_ids):
            item = assets.get(ref_id)
            if not isinstance(item, dict) or not isinstance(item.get("path"), str) or not item["path"].strip():
                raise _invalid(f"参考图 {ref_id} 的资源路径无效")
    return normalized


def validate_scene_shot(shot: object) -> dict[str, Any]:
    if not isinstance(shot, dict):
        raise _invalid("渲染镜头参数无效")
    seconds = shot.get("seconds")
    fps = shot.get("fps")
    width = shot.get("width")
    height = shot.get("height")
    if not _num(seconds) or not 1 <= float(seconds) <= 30:
        raise _invalid("镜头时长必须在 1–30 秒")
    if isinstance(fps, bool) or fps != 24:
        raise _invalid("镜头帧率必须为 24fps")
    for label, size in (("宽", width), ("高", height)):
        if (
            isinstance(size, bool)
            or not isinstance(size, (int, float))
            or int(size) != float(size)
            or not 64 <= int(size) <= 1920
            or int(size) % 2
        ):
            raise _invalid(f"镜头{label}度必须是 64–1920 的偶数")
    frames = max(24, round(float(seconds) * 24))
    incoming = shot.get("frames")
    if incoming is not None and (isinstance(incoming, bool) or incoming != frames):
        raise _invalid("镜头帧数与时长不一致")
    return {
        "seconds": frames / 24,
        "fps": 24,
        "width": int(width),
        "height": int(height),
        "frames": frames,
    }
