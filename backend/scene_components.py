"""Python mirror of the parametric scene-component catalog.

The catalog lives here as metadata only; Blender geometry is expanded by
assets/scene_components.py. tests/fixtures/scene-components.json guards the
JS/Python catalog from drifting.
"""

from __future__ import annotations

from typing import Any


def _int_param(minimum: int, maximum: int, default: int) -> dict[str, Any]:
    return {"type": "int", "min": minimum, "max": maximum, "default": default}


def _enum_param(values: list[str], default: str) -> dict[str, Any]:
    return {"type": "enum", "values": values, "default": default}


SCENE_COMPONENTS: dict[str, dict[str, Any]] = {
    "door": {
        "name": "门", "role": "environment", "mount": "ground",
        "default_size": [0.9, 0.14, 2.1], "params": {},
    },
    "window": {
        "name": "窗", "role": "environment", "mount": "wall",
        "default_size": [1.2, 0.14, 1.2], "params": {},
    },
    "stairs": {
        "name": "楼梯", "role": "environment", "mount": "ground",
        "default_size": [1.4, 2.2, 0.9], "params": {"steps": _int_param(3, 12, 6)},
    },
    "railing": {
        "name": "栏杆", "role": "environment", "mount": "ground",
        "default_size": [2.0, 0.12, 1.0], "params": {"posts": _int_param(2, 12, 4)},
    },
    "streetlamp": {
        "name": "路灯", "role": "prop", "mount": "ground",
        "default_size": [1.1, 0.4, 4.5], "params": {},
    },
    "bench": {
        "name": "长椅", "role": "prop", "mount": "ground",
        "default_size": [1.8, 0.55, 0.85], "params": {"slats": _int_param(1, 6, 3)},
    },
    "table": {
        "name": "桌台", "role": "prop", "mount": "ground",
        "default_size": [1.2, 0.7, 0.75], "params": {},
    },
    "tree": {
        "name": "树", "role": "prop", "mount": "ground",
        "default_size": [2.4, 2.4, 3.6], "params": {"crown": _enum_param(["round", "tall"], "round")},
    },
    "roof_gabled": {
        "name": "人字屋顶", "role": "environment", "mount": "support",
        "default_size": [4.0, 3.0, 1.6], "params": {},
    },
    "vehicle_simple": {
        "name": "简模车辆", "role": "prop", "mount": "ground",
        "default_size": [1.8, 4.2, 1.5], "params": {},
    },
}


def get_scene_component(type_name: str) -> dict[str, Any] | None:
    return SCENE_COMPONENTS.get(type_name)


def default_component_size(type_name: str) -> list[float]:
    definition = SCENE_COMPONENTS.get(type_name)
    if definition is None:
        raise ValueError(f"未知构件：{type_name}")
    return [float(value) for value in definition["default_size"]]


def normalize_scene_component(value: object) -> dict[str, Any]:
    if not isinstance(value, dict):
        raise ValueError("构件必须是对象")
    type_name = value.get("type")
    if not isinstance(type_name, str) or type_name not in SCENE_COMPONENTS:
        raise ValueError(f"未知构件：{type_name!r}")
    definition = SCENE_COMPONENTS[type_name]
    params = value.get("params")
    if params is None:
        params = {}
    if not isinstance(params, dict):
        raise ValueError(f"构件 {type_name} 的参数必须是对象")
    unknown = [key for key in params if key not in definition["params"]]
    if unknown:
        raise ValueError(f"构件 {type_name} 不支持参数 {unknown[0]}")
    normalized: dict[str, Any] = {}
    for key, spec in definition["params"].items():
        raw = params.get(key, spec["default"])
        if spec["type"] == "int":
            if isinstance(raw, bool) or not isinstance(raw, int) or not spec["min"] <= raw <= spec["max"]:
                raise ValueError(
                    f"构件 {type_name} 的参数 {key} 必须是 {spec['min']}–{spec['max']} 的整数"
                )
            normalized[key] = raw
        elif spec["type"] == "enum":
            if not isinstance(raw, str) or raw not in spec["values"]:
                raise ValueError(
                    f"构件 {type_name} 的参数 {key} 必须是 {' / '.join(spec['values'])}"
                )
            normalized[key] = raw
        else:
            raise ValueError(f"构件 {type_name} 的参数 {key} 规格无效")
    return {"type": type_name, "params": normalized}

