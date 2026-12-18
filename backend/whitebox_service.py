"""Background state machine for whitebox modeling, rendering and final video."""

from __future__ import annotations

import copy
import os
import shutil
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from backend.whitebox_blender import BlenderWorker
from backend.whitebox_brain import WhiteboxBrain
from backend.whitebox_store import WhiteboxStore
from backend.whitebox_video import (
    StudioVideoGateway,
    WhiteboxVideoCancelled,
    WhiteboxVideoError,
)

ASPECT_SIZES = {
    "16:9": (960, 544),
    "9:16": (544, 960),
    "1:1": (736, 736),
    "4:3": (768, 576),
    "3:4": (576, 768),
}


def whitebox_dimensions(aspect: str) -> tuple[int, int]:
    key = str(aspect or "").strip()
    if key not in ASPECT_SIZES:
        raise ValueError("不支持的画幅")
    return ASPECT_SIZES[key]


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds")


def _env_float(name: str, fallback: float, minimum: float = 0.0) -> float:
    try:
        value = float(os.environ.get(name, "") or fallback)
    except ValueError:
        return fallback
    return value if value >= minimum else fallback


def _env_int(name: str, fallback: int, minimum: int = 1) -> int:
    try:
        value = int(os.environ.get(name, "") or fallback)
    except ValueError:
        return fallback
    return value if value >= minimum else fallback


class WhiteboxServiceError(RuntimeError):
    pass


class WhiteboxNotFoundError(WhiteboxServiceError):
    pass


class _Cancelled(Exception):
    pass


class _Failure(Exception):
    def __init__(self, message: str, stage: str) -> None:
        super().__init__(message)
        self.message = message
        self.stage = stage


class WhiteboxService:
    def __init__(
        self,
        store: WhiteboxStore,
        brain: Any,
        blender: Any,
        video: Any,
        *,
        max_attempts: int = 4,
        model_budget_sec: float = 600.0,
        video_budget_sec: float = 1800.0,
        start_worker: bool = True,
        clock=time.monotonic,
    ) -> None:
        self.store = store
        self.brain = brain
        self.blender = blender
        self.video = video
        self.max_attempts = max(1, int(max_attempts))
        self.model_budget_sec = max(0.0, float(model_budget_sec))
        self.video_budget_sec = max(1.0, float(video_budget_sec))
        self._clock = clock
        self._lock = threading.RLock()
        self._events: dict[str, threading.Event] = {}
        self._executor = (
            ThreadPoolExecutor(max_workers=1, thread_name_prefix="whitebox")
            if start_worker
            else None
        )

    @classmethod
    def from_workspace(
        cls,
        workspace: Any,
        *,
        studio_url: str | None = None,
        start_worker: bool = True,
    ) -> "WhiteboxService":
        # Keep durable whitebox output OUTSIDE AssetLifecycle's temporary scan
        # root (workspace.scenes_dir). That sweeper correctly handles old scene
        # temp assets and would otherwise delete our versioned renders/blends.
        root = Path(workspace.here) / "whitebox"
        return cls(
            WhiteboxStore(root),
            WhiteboxBrain.from_tela_dir(workspace.tela_dir),
            BlenderWorker(),
            StudioVideoGateway(studio_url or "http://127.0.0.1:17860"),
            max_attempts=_env_int("TELA_WHITEBOX_MAX_ATTEMPTS", 4),
            model_budget_sec=_env_float("TELA_WHITEBOX_MODEL_BUDGET_SEC", 600.0),
            video_budget_sec=_env_float("TELA_WHITEBOX_VIDEO_BUDGET_SEC", 1800.0, 1.0),
            start_worker=start_worker,
        )

    def shutdown(self) -> None:
        with self._lock:
            for event in self._events.values():
                event.set()
            executor = self._executor
            self._executor = None
        if executor is not None:
            executor.shutdown(wait=False, cancel_futures=True)

    def _event(self, job_id: str) -> threading.Event:
        with self._lock:
            return self._events.setdefault(job_id, threading.Event())

    def _load(self, job_id: str) -> dict:
        try:
            return self.store.load(str(job_id))
        except ValueError:
            raise WhiteboxNotFoundError("任务不存在") from None

    def get(self, job_id: str) -> dict:
        return copy.deepcopy(self._load(job_id))

    def list(self, limit: int = 50) -> list[dict]:
        return copy.deepcopy(self._listed("shot", limit))

    def list_modeling(self, limit: int = 50) -> list[dict]:
        return copy.deepcopy(self._listed("modeling", limit))

    def _listed(self, pipeline: str, limit: int) -> list[dict]:
        try:
            count = max(1, min(int(limit), 500))
        except (TypeError, ValueError):
            count = 50
        jobs = [
            job
            for job in self.store.list(limit=500)
            if str(job.get("pipeline") or "shot") == pipeline
        ]
        return jobs[:count]

    def artifact_path(self, job_id: str, relative: str) -> Path:
        self._load(job_id)
        try:
            return self.store.resolve_file(job_id, relative)
        except ValueError:
            raise WhiteboxNotFoundError("文件不存在") from None

    def add_asset(self, name: str, data: bytes) -> dict:
        return self.store.add_asset(name, data)

    def asset_path(self, asset_id: str) -> Path:
        record = self._asset_record(str(asset_id))
        return self.store.asset_path_from_record(record)

    def reference_paths(self, job_id: str) -> list[Path]:
        return self._ref_paths(self._load(job_id).get("source") or {})

    def _asset_record(self, asset_id: str, kind: str | None = None) -> dict:
        try:
            record = self.store.asset(str(asset_id))
        except ValueError:
            raise ValueError("素材不存在") from None
        if kind and record.get("kind") != kind:
            raise ValueError("素材类型不符合要求")
        if not self.store.asset_path_from_record(record).is_file():
            raise ValueError("素材文件缺失")
        return record

    def _refs_from_payload(self, payload: dict) -> list[dict]:
        raw = payload.get("refAssetIds") or []
        if not isinstance(raw, list):
            raise ValueError("参考图列表无效")
        if len(raw) > 9:
            raise ValueError("参考图最多 9 张")
        seen: set[str] = set()
        records: list[dict] = []
        for item in raw:
            aid = str(item or "")
            if not aid or aid in seen:
                continue
            seen.add(aid)
            record = self._asset_record(aid, "image")
            records.append({"id": record["id"], "name": record["name"], "kind": "image"})
        if len(records) > 9:
            raise ValueError("参考图最多 9 张")
        return records

    def _source_common(self, payload: dict) -> dict:
        try:
            aspect = str(payload.get("aspect") or "16:9").strip()
            width, height = whitebox_dimensions(aspect)
        except ValueError:
            raise
        description = str(payload.get("description") or "").strip()
        refs = self._refs_from_payload(payload)
        shot = payload.get("shot")
        safe_shot = None
        if isinstance(shot, dict):
            safe_shot = {
                "key": str(shot.get("key") or "")[:160],
                "label": str(shot.get("label") or "")[:300],
                "text": str(shot.get("text") or "")[:4000],
            }
        return {
            "description": description,
            "refs": refs,
            "aspect": aspect,
            "mp": str(payload.get("mp") or "0.5"),
            "width": width,
            "height": height,
            "seconds": 5.0,
            "fps": 24,
            "frames": 120,
            "shot": safe_shot,
        }

    def _limits(self) -> dict:
        return {
            "maxAttempts": self.max_attempts,
            "modelBudgetSec": self.model_budget_sec,
            "videoBudgetSec": self.video_budget_sec,
        }

    def _schedule(self, job_id: str) -> None:
        if self._executor is not None:
            self._executor.submit(self._background, job_id)

    def _background(self, job_id: str) -> None:
        try:
            job = self._load(job_id)
            if job.get("pipeline") == "modeling":
                self.run_modeling_job(job_id)
            else:
                self.run_job(job_id)
        except Exception as error:  # never lose the fact that the worker died
            try:
                self._finalize_failure(job_id, "后台任务异常：" + self._safe_error(error), "failed")
            except Exception:
                pass

    def submit_generation(self, payload: dict) -> dict:
        if not isinstance(payload, dict):
            raise ValueError("请求体必须是对象")
        common = self._source_common(payload)
        if not common["description"]:
            raise ValueError("请填写镜头描述")
        source = {"mode": "generate", **common}
        job = self.store.create_job(source, self._limits())
        self._event(job["id"])
        self._schedule(job["id"])
        return self.get(job["id"])

    def submit_import(self, payload: dict) -> dict:
        if not isinstance(payload, dict):
            raise ValueError("请求体必须是对象")
        blend_id = str(payload.get("blendAssetId") or "")
        record = self._asset_record(blend_id, "blend")
        common = self._source_common(payload)
        if not common["description"]:
            common["description"] = "导入 .blend 白模"
        source = {"mode": "import", "blendAssetId": record["id"], **common}
        job = self.store.create_job(source, self._limits())
        self._event(job["id"])
        self._schedule(job["id"])
        return self.get(job["id"])

    def submit_modeling(self, payload: dict) -> dict:
        """Create a modeling-only task: it ends at whitebox_ready, never at video."""
        if not isinstance(payload, dict):
            raise ValueError("请求体必须是对象")
        blend_id = str(payload.get("blendAssetId") or "")
        common = self._source_common(payload)
        if blend_id:
            record = self._asset_record(blend_id, "blend")
            if not common["description"]:
                common["description"] = "导入 .blend 白模"
            source = {"mode": "import", "blendAssetId": record["id"], **common}
        else:
            if not common["description"]:
                raise ValueError("请填写镜头描述")
            source = {"mode": "generate", **common}
        job = self.store.create_job(source, self._limits(), pipeline="modeling")
        self._event(job["id"])
        self._schedule(job["id"])
        return self.get(job["id"])

    def cancel(self, job_id: str) -> dict:
        job = self._load(job_id)
        if job.get("status") in {"succeeded", "failed", "cancelled"}:
            return job
        self._event(job["id"]).set()
        return self._load(job["id"])

    def retry(self, job_id: str) -> dict:
        old = self._load(job_id)
        source = old.get("source") or {}
        payload = {
            "description": source.get("description") or "",
            "refAssetIds": [item.get("id") for item in source.get("refs") or [] if isinstance(item, dict)],
            "aspect": source.get("aspect") or "16:9",
            "mp": source.get("mp") or "0.5",
            "shot": source.get("shot"),
        }
        if source.get("mode") == "import":
            payload["blendAssetId"] = source.get("blendAssetId")
            if old.get("pipeline") == "modeling":
                return self.submit_modeling(payload)
            return self.submit_import(payload)
        if old.get("pipeline") == "modeling":
            return self.submit_modeling(payload)
        return self.submit_generation(payload)

    def retry_video(self, job_id: str) -> dict:
        """Retry only the local-video stage from the existing accepted whitebox."""
        job = self._load(job_id)
        if job.get("pipeline") == "modeling":
            raise ValueError("建模任务没有最终视频阶段，请重新运行白模建模")
        if job.get("status") in {"queued", "running"}:
            raise ValueError("任务仍在进行")
        kept = next(
            (
                item for item in reversed(job.get("attempts") or [])
                if isinstance(item, dict) and item.get("status") == "kept" and isinstance(item.get("render"), dict)
            ),
            None,
        )
        if kept is None:
            raise ValueError("没有可复用的合格白模，请重新生成")
        job["status"] = "queued"
        job["stage"] = "generate_video"
        job["error"] = ""
        job["currentAttempt"] = int(kept["n"])
        job["video"] = {"status": "idle"}
        job = self._save(job, self._event_entry("generate_video", "复用已通过白模，仅重试本机视频生成"))
        with self._lock:
            self._events[job["id"]] = threading.Event()
            executor = self._executor
        if executor is not None:
            executor.submit(self._background_video, job["id"])
        return self.get(job["id"])

    def delete(self, job_id: str) -> None:
        job = self._load(job_id)
        if job.get("status") in {"queued", "running"}:
            raise ValueError("任务仍在进行，请先取消并等待结束")
        try:
            self.store.delete(job_id)
        except ValueError:
            raise WhiteboxNotFoundError("任务不存在") from None

    def health(self) -> dict:
        try:
            brain = self.brain.describe()
        except Exception:
            brain = {"available": False}
        try:
            studio = self.video.health()
        except Exception:
            studio = {"available": False, "version": ""}
        return {
            "brain": brain,
            "blender": bool(getattr(self.blender, "available", False)),
            "studio": studio,
        }

    # ---------- state machine ----------

    def _attempt_dir(self, job_id: str, n: int) -> Path:
        return self.store.job_dir(job_id) / f"attempt-{int(n):02d}"

    def _safe_error(self, error: BaseException) -> str:
        text = f"{type(error).__name__}: {error}"
        root = str(self.store.root)
        for variant in (root, root.replace("\\", "/"), root.replace("/", "\\")):
            if variant:
                text = text.replace(variant, "<whitebox>")
        return text[:1600]

    @staticmethod
    def _spec(source: dict) -> dict:
        return {
            "width": int(source["width"]),
            "height": int(source["height"]),
            "fps": int(source["fps"]),
            "seconds": float(source["seconds"]),
            "frames": int(source["frames"]),
        }

    def _ref_paths(self, source: dict) -> list[Path]:
        paths: list[Path] = []
        for item in source.get("refs") or []:
            record = self._asset_record(str(item.get("id") or ""), "image")
            paths.append(self.store.asset_path_from_record(record))
        return paths

    @staticmethod
    def _event_entry(stage: str, message: str = "", **extra: Any) -> dict:
        event = {"at": _now_iso(), "stage": stage, "message": message}
        event.update(extra)
        return event

    def _save(self, job: dict, event: dict | None = None) -> dict:
        if event:
            job.setdefault("events", []).append(event)
            if len(job["events"]) > 300:
                job["events"] = job["events"][-300:]
        saved = self.store.save(job)
        # Keep the working dict identity (and nested attempt references)
        # stable while still persisting a deep copy atomically.
        job["updatedAt"] = saved["updatedAt"]
        return job

    @staticmethod
    def _feedback_from_review(review: dict) -> str:
        pieces: list[str] = []
        if review.get("summary"):
            pieces.append(str(review["summary"]))
        issues = review.get("issues") or []
        if issues:
            pieces.append("问题：" + "；".join(str(item) for item in issues))
        if review.get("revision_instruction"):
            pieces.append("修改要求：" + str(review["revision_instruction"]))
        return "\n".join(pieces) or "请修正真实渲染中不成立的部分"

    @staticmethod
    def _video_prompt(description: str, summary: str) -> str:
        base = description.strip() or "根据白模底稿生成一个自然连贯的电影镜头"
        if summary and summary not in base:
            base += f"\n白模底稿内容：{summary}。"
        base += (
            "\n请把灰模底稿只当作空间布局、人物站位与机位/动作节奏的参考，重新生成彩色写实真人实拍风格的最终视频："
            "人物必须有真实皮肤、头发与服装，卧室和家具必须有真实材质、光影与色彩；"
            "不要保留灰模/白模材质、网格分面、素模人偶或未完成的 3D 预览感。"
            "同时保留底稿中的主要空间结构、人物数量与大致站位、镜头运动方向和整体动作。"
        )
        return base[:1800]

    def run_job(self, job_id: str) -> None:
        job = self._load(job_id)
        if job.get("pipeline") == "modeling":
            return
        if job.get("status") != "queued":
            return
        event = self._event(job_id)
        if event.is_set():
            self._finalize_cancel(job_id)
            return
        job["status"] = "running"
        job["startedAt"] = _now_iso()
        job["stage"] = "author" if (job.get("source") or {}).get("mode") != "import" else "render"
        job = self._save(
            job,
            self._event_entry(job["stage"], "开始处理", status="running"),
        )
        accepted_n: int | None = None
        try:
            if (job.get("source") or {}).get("mode") == "import":
                accepted_n = self._run_import(job, event)
            else:
                accepted_n = self._run_generation(job, event)
            if event.is_set():
                raise _Cancelled()
            self._finish_video(job_id, int(accepted_n), event)
        except _Cancelled:
            self._finalize_cancel(job_id)
        except WhiteboxVideoCancelled:
            self._finalize_cancel(job_id)
        except _Failure as failure:
            self._finalize_failure(job_id, failure.message, failure.stage)
        except Exception as error:
            current = self._load(job_id)
            self._finalize_failure(job_id, self._safe_error(error), current.get("stage") or "failed")

    def run_modeling_job(self, job_id: str) -> None:
        """Execute a queued modeling-only job; never call the video stage."""
        job = self._load(job_id)
        if job.get("status") != "queued" or job.get("pipeline") != "modeling":
            return
        event = self._event(job_id)
        if event.is_set():
            self._finalize_cancel(job_id)
            return
        job["status"] = "running"
        job["startedAt"] = _now_iso()
        job["error"] = ""
        job["stage"] = "author" if (job.get("source") or {}).get("mode") != "import" else "render"
        job = self._save(job, self._event_entry(job["stage"], "开始白模建模", status="running"))
        try:
            if (job.get("source") or {}).get("mode") == "import":
                accepted_n = self._run_import(job, event)
            else:
                accepted_n = self._run_generation(job, event)
            if event.is_set():
                raise _Cancelled()
            latest = self._load(job_id)
            latest["status"] = "succeeded"
            latest["stage"] = "done"
            latest["error"] = ""
            self._save(
                latest,
                self._event_entry("done", "白模建模完成", status="succeeded", attempt=int(accepted_n)),
            )
        except (_Cancelled, WhiteboxVideoCancelled):
            self._finalize_cancel(job_id)
        except _Failure as failure:
            self._finalize_failure(job_id, failure.message, failure.stage)
        except Exception as error:
            current = self._load(job_id)
            self._finalize_failure(job_id, self._safe_error(error), current.get("stage") or "failed")

    def _background_video(self, job_id: str) -> None:
        try:
            self.run_video_job(job_id)
        except Exception as error:
            try:
                self._finalize_failure(job_id, "视频重试异常：" + self._safe_error(error), "generate_video")
            except Exception:
                pass

    def run_video_job(self, job_id: str) -> None:
        """Execute a queued retry-video job without touching the saved whitebox."""
        job = self._load(job_id)
        if job.get("pipeline") == "modeling":
            return
        if job.get("status") != "queued" or job.get("stage") != "generate_video":
            return
        event = self._event(job_id)
        if event.is_set():
            self._finalize_cancel(job_id)
            return
        job["status"] = "running"
        job["startedAt"] = _now_iso()
        job["error"] = ""
        job = self._save(job, self._event_entry("generate_video", "开始重试本机视频生成"))
        try:
            accepted_n = int(job.get("currentAttempt") or 0)
            self._finish_video(job_id, accepted_n, event)
        except (WhiteboxVideoCancelled, _Cancelled):
            self._finalize_cancel(job_id)
        except _Failure as failure:
            self._finalize_failure(job_id, failure.message, failure.stage)
        except Exception as error:
            self._finalize_failure(job_id, self._safe_error(error), "generate_video")

    def _finish_cancel(self, job_id: str) -> None:
        job = self._load(job_id)
        if job.get("status") in {"succeeded", "failed", "cancelled"}:
            return
        job["status"] = "cancelled"
        job["stage"] = "cancelled"
        job["error"] = ""
        if isinstance(job.get("video"), dict) and job["video"].get("status") == "running":
            job["video"]["status"] = "cancelled"
        self._save(job, self._event_entry("cancelled", "用户已取消", status="cancelled"))

    # Public alias for clarity in worker exits.
    _finalize_cancel = _finish_cancel

    def _finalize_failure(self, job_id: str, message: str, stage: str) -> None:
        job = self._load(job_id)
        if job.get("status") in {"succeeded", "cancelled"}:
            return
        job["status"] = "failed"
        job["stage"] = stage or job.get("stage") or "failed"
        job["error"] = str(message)[:1600]
        if stage == "generate_video" and isinstance(job.get("video"), dict):
            job["video"]["status"] = "failed"
            job["video"]["error"] = str(message)[:1600]
        self._save(job, self._event_entry(job["stage"], str(message)[:600], status="failed"))

    def _run_generation(self, job: dict, event: threading.Event) -> int:
        source = job["source"]
        limits = job.get("limits") or {}
        max_attempts = max(1, min(int(limits.get("maxAttempts") or self.max_attempts), self.max_attempts))
        budget = float(limits.get("modelBudgetSec") if limits.get("modelBudgetSec") is not None else self.model_budget_sec)
        started = self._clock()
        deadline = started + budget
        spec = self._spec(source)
        description = str(source.get("description") or "")
        ref_paths = self._ref_paths(source)
        previous_script: str | None = None
        previous_images: list[Path] | None = None
        feedback: str | None = None
        job_id = job["id"]

        for n in range(1, max_attempts + 1):
            if event.is_set():
                raise _Cancelled()
            if budget <= 0 or self._clock() >= deadline:
                raise _Failure(f"达到建模时间上限（{budget:g} 秒），已完成 {len(job.get('attempts') or [])} 轮", "failed")
            attempt: dict[str, Any] = {"n": n, "status": "authoring", "createdAt": _now_iso()}
            job["attempts"].append(attempt)
            job["stage"] = "author"
            job = self._save(job, self._event_entry("author", f"第 {n} 轮：编写 Blender 程序", attempt=n))
            script: str | None = None
            images: list[Path] | None = None
            attempt_dir = self._attempt_dir(job_id, n)
            try:
                authored = self.brain.author(
                    description,
                    reference_paths=ref_paths,
                    width=spec["width"],
                    height=spec["height"],
                    fps=spec["fps"],
                    seconds=spec["seconds"],
                    frames=spec["frames"],
                    previous_script=previous_script,
                    feedback=feedback,
                    previous_images=previous_images,
                )
                if event.is_set():
                    attempt["status"] = "cancelled"
                    job = self._save(job)
                    raise _Cancelled()
                summary = str(authored.get("summary") or "").strip()[:600]
                script = str(authored.get("script") or "").strip()
                if not script:
                    raise RuntimeError("云端大脑返回空脚本")
                attempt["summary"] = summary
                attempt_dir.mkdir(parents=True, exist_ok=True)
                (attempt_dir / "script.py").write_text(script, encoding="utf8")
                attempt["script"] = f"attempt-{n:02d}/script.py"
                attempt["status"] = "building"
                job["stage"] = "build"
                job = self._save(job, self._event_entry("build", f"第 {n} 轮：Blender 建模", attempt=n))

                remaining = max(0.001, deadline - self._clock())
                built = self.blender.build_from_script(
                    script,
                    attempt_dir,
                    spec,
                    cancel_event=event,
                    timeout=min(90.0, remaining),
                )
                if event.is_set():
                    attempt["status"] = "cancelled"
                    job = self._save(job)
                    raise _Cancelled()
                blend_rel = str((built or {}).get("blend") or "scene.blend")
                attempt["status"] = "rendering"
                job["stage"] = "render"
                job = self._save(job, self._event_entry("render", f"第 {n} 轮：Blender 受控渲染", attempt=n))
                remaining = max(0.001, deadline - self._clock())
                rendered = self.blender.render(
                    attempt_dir / blend_rel,
                    attempt_dir,
                    spec,
                    cancel_event=event,
                    timeout=min(240.0, remaining),
                )
                if event.is_set():
                    attempt["status"] = "cancelled"
                    job = self._save(job)
                    raise _Cancelled()
                attempt["render"] = rendered
                images = [
                    attempt_dir / rendered[key]
                    for key in ("first", "mid", "last")
                    if rendered.get(key)
                ]
                attempt["status"] = "reviewing"
                job["stage"] = "review"
                job = self._save(job, self._event_entry("review", f"第 {n} 轮：真实渲染复核", attempt=n))
                review = self.brain.review(description, images, summary=summary)
                if event.is_set():
                    attempt["status"] = "cancelled"
                    job = self._save(job)
                    raise _Cancelled()
                if not isinstance(review, dict) or review.get("verdict") not in {"pass", "revise", "fail"}:
                    raise RuntimeError("云端复核返回无效 verdict")
                attempt["review"] = review
                if review["verdict"] == "pass":
                    attempt["status"] = "kept"
                    job["currentAttempt"] = n
                    job["stage"] = "whitebox_ready"
                    job = self._save(
                        job,
                        self._event_entry("whitebox_ready", f"第 {n} 轮白模通过复核", attempt=n),
                    )
                    return n
                attempt["status"] = "rejected"
                job = self._save(job, self._event_entry("review", f"第 {n} 轮需要返工", attempt=n))
                previous_script = script
                previous_images = images
                feedback = self._feedback_from_review(review)
            except (_Cancelled, _Failure):
                raise
            except Exception as error:
                if event.is_set():
                    attempt["status"] = "cancelled"
                    job = self._save(job)
                    raise _Cancelled() from None
                attempt["status"] = "failed"
                attempt["error"] = self._safe_error(error)
                job = self._save(job, self._event_entry("attempt_failed", attempt["error"][:500], attempt=n))
                if script is not None:
                    previous_script = script
                if images is not None:
                    previous_images = images
                feedback = "上一轮执行失败：" + self._safe_error(error)
                continue
        raise _Failure(f"达到自动返工上限（{max_attempts} 轮）仍无合格白模，保留每轮产物", "failed")

    def _run_import(self, job: dict, event: threading.Event) -> int:
        source = job["source"]
        spec = self._spec(source)
        job_id = job["id"]
        attempt: dict[str, Any] = {"n": 1, "status": "rendering", "createdAt": _now_iso()}
        job["attempts"].append(attempt)
        attempt_dir = self._attempt_dir(job_id, 1)
        attempt_dir.mkdir(parents=True, exist_ok=True)
        try:
            if event.is_set():
                attempt["status"] = "cancelled"
                job = self._save(job)
                raise _Cancelled()
            record = self._asset_record(str(source.get("blendAssetId") or ""), "blend")
            source_path = self.store.asset_path_from_record(record)
            target = attempt_dir / "scene.blend"
            shutil.copy2(source_path, target)
            job["stage"] = "render"
            job = self._save(job, self._event_entry("render", "导入的 .blend：受控渲染", attempt=1))
            rendered = self.blender.render(
                target,
                attempt_dir,
                spec,
                cancel_event=event,
                timeout=min(240.0, max(1.0, float((job.get("limits") or {}).get("modelBudgetSec") or self.model_budget_sec))),
            )
            if event.is_set():
                attempt["status"] = "cancelled"
                job = self._save(job)
                raise _Cancelled()
            attempt["render"] = rendered
            attempt["status"] = "kept"
            job["currentAttempt"] = 1
            job["stage"] = "whitebox_ready"
            job = self._save(job, self._event_entry("whitebox_ready", "导入白模渲染通过技术校验", attempt=1))
            return 1
        except (_Cancelled, _Failure):
            raise
        except Exception as error:
            if event.is_set():
                attempt["status"] = "cancelled"
                job = self._save(job)
                raise _Cancelled() from None
            attempt["status"] = "failed"
            attempt["error"] = self._safe_error(error)
            job = self._save(job, self._event_entry("attempt_failed", attempt["error"][:500], attempt=1))
            raise _Failure("导入的 .blend 无法用于白模流水线：" + self._safe_error(error), "render") from None

    def _finish_video(self, job_id: str, accepted_n: int, event: threading.Event) -> None:
        job = self._load(job_id)
        if event.is_set():
            raise _Cancelled()
        attempt = next((a for a in job.get("attempts") or [] if a.get("n") == accepted_n), None)
        if not isinstance(attempt, dict) or not isinstance(attempt.get("render"), dict):
            raise _Failure("白模通过的轮次缺少渲染产物", "generate_video")
        source = job["source"]
        description = str(source.get("description") or "")
        prompt = self._video_prompt(description, str(attempt.get("summary") or ""))
        job["stage"] = "generate_video"
        job["video"] = {"status": "running", "prompt": prompt}
        job = self._save(job, self._event_entry("generate_video", "提交本机 AI 视频模型", attempt=accepted_n))

        def on_submit(provider_job_id: str) -> None:
            latest = self._load(job_id)
            latest.setdefault("video", {})["providerJobId"] = str(provider_job_id)
            latest["video"]["status"] = "running"
            self._save(latest, self._event_entry("video_queued", "本机视频任务已入队", providerJobId=provider_job_id))

        attempt_dir = self._attempt_dir(job_id, accepted_n)
        render = attempt["render"]
        output = self.store.job_dir(job_id) / "final" / "final.mp4"
        limits = job.get("limits") or {}
        video_timeout = float(limits.get("videoBudgetSec") if limits.get("videoBudgetSec") is not None else self.video_budget_sec)
        try:
            result = self.video.generate(
                prompt=prompt,
                first_frame=attempt_dir / str(render["first"]),
                last_frame=attempt_dir / str(render["last"]),
                guide=attempt_dir / str(render["guide"]),
                refs=self._ref_paths(source),
                aspect=str(source.get("aspect") or "16:9"),
                mp=str(source.get("mp") or "0.5"),
                seconds=float(source.get("seconds") or 5.0),
                output_path=output,
                job_key=job_id,
                on_submit=on_submit,
                cancel_event=event,
                timeout=video_timeout,
            )
        except WhiteboxVideoCancelled:
            raise _Cancelled() from None
        except WhiteboxVideoError as error:
            raise _Failure("本机视频生成失败：" + self._safe_error(error), "generate_video") from None
        except Exception as error:
            raise _Failure("本机视频生成异常：" + self._safe_error(error), "generate_video") from None
        if event.is_set():
            raise _Cancelled()
        latest = self._load(job_id)
        final = output.resolve()
        try:
            final.relative_to(self.store.job_dir(job_id).resolve())
            if not final.is_file() or final.stat().st_size <= 0:
                raise FileNotFoundError
        except (ValueError, OSError):
            raise _Failure("本机视频已完成但成片文件没有落入任务目录", "generate_video") from None
        latest.setdefault("video", {})
        latest["video"].update(
            {
                "status": "done",
                "file": "final/final.mp4",
                "providerJobId": str(result.get("providerJobId") or latest["video"].get("providerJobId") or ""),
                "width": int(result.get("width") or 0),
                "height": int(result.get("height") or 0),
                "fps": float(result.get("fps") or 0.0),
                "seconds": float(result.get("seconds") or 0.0),
                "nbFrames": int(result.get("nbFrames") or 0),
                "hasAudio": False,
            }
        )
        latest["status"] = "succeeded"
        latest["stage"] = "done"
        latest["error"] = ""
        self._save(latest, self._event_entry("done", "白模与最终成片已交付", status="succeeded"))
