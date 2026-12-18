"""Durable, same-origin generation receipts. Never store prompts, paths or credentials."""

from __future__ import annotations

import asyncio
from contextlib import closing
import json
from pathlib import Path
import re
import sqlite3

from aiohttp import web

SUBMIT_ROUTE = re.compile(
    r"/(?:seed/run|t/api/generate/[\w-]+|m/api/sessions/[\w-]+/(?:preview|refine)|prod/whitebox/model-jobs)"
)
TOKEN = re.compile(r"[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}")
JOB_ID = re.compile(r"[\w-]{1,256}")


def parse_receipt(path: str, response: web.Response) -> dict | None:
    if response.status in {400, 401, 403, 422}:
        return {"state": "rejected"}
    if not 200 <= response.status < 300:
        return None
    try:
        body = json.loads(response.body)
        if path.startswith("/t/"):
            job = body["tasks"][0]
        elif path.endswith("/preview"):
            job = body["jobs"][0]
        elif path.endswith("/refine"):
            job = body["job"]
        else:
            job = body
        if not isinstance(job["id"], str) or not JOB_ID.fullmatch(job["id"]):
            return None
        keys = ("id", "session_id", "attempt_id", "refine_id")
        return {"state": "accepted", "job": {
            k: job[k] for k in keys if isinstance(job.get(k), str) and JOB_ID.fullmatch(job[k])
        }}
    except (KeyError, ValueError, IndexError, TypeError):
        return None


class JobReceipts:
    def __init__(self, path: Path):
        self.path = path

    def _reserve(self, token: str) -> bool:
        # Commit before dispatch. A crash between dispatch and acknowledgement
        # leaves an unknown result, never permission to dispatch the same token again.
        with closing(sqlite3.connect(self.path)) as db, db:
            db.execute("CREATE TABLE IF NOT EXISTS receipts(token TEXT PRIMARY KEY, result TEXT)")
            return db.execute("INSERT OR IGNORE INTO receipts(token) VALUES (?)", (token,)).rowcount == 1

    def _record(self, token: str, receipt: dict) -> None:
        with closing(sqlite3.connect(self.path)) as db, db:
            db.execute("UPDATE receipts SET result=? WHERE token=?", (json.dumps(receipt), token))

    def _get(self, token: str) -> dict:
        if self.path.is_file():
            with closing(sqlite3.connect(self.path)) as db:
                row = db.execute("SELECT result FROM receipts WHERE token=?", (token,)).fetchone()
                if row and row[0]:
                    return json.loads(row[0])
        return {"state": "unknown"}

    async def lookup(self, request: web.Request) -> web.Response:
        token = request.match_info["token"]
        if not TOKEN.fullmatch(token):
            raise web.HTTPBadRequest(text="提交编号无效")
        try:
            receipt = await asyncio.to_thread(self._get, token)
        except (sqlite3.Error, ValueError) as exc:
            raise web.HTTPServiceUnavailable(text="无法读取任务回执") from exc
        return web.json_response(receipt, headers={"Cache-Control": "no-store"})

    @web.middleware
    async def capture(self, request: web.Request, handler):
        token = request.headers.get("X-Tela-Submission")
        if token is None or request.method != "POST" or not SUBMIT_ROUTE.fullmatch(request.path):
            return await handler(request)
        if not TOKEN.fullmatch(token):
            raise web.HTTPBadRequest(text="提交编号无效")
        try:
            reserved = await asyncio.to_thread(self._reserve, token)
        except sqlite3.Error as exc:
            raise web.HTTPServiceUnavailable(text="无法保存提交记录，未发送生成请求") from exc
        if not reserved:
            raise web.HTTPConflict(text="已登记此提交，请查询原任务")
        try:
            response = await handler(request)
        except web.HTTPException as exc:
            response = exc
        receipt = parse_receipt(request.path, response)
        if receipt:
            try:
                await asyncio.to_thread(self._record, token, receipt)
            except sqlite3.Error:
                # A valid response still gives the browser a chance to save the id.
                request.app.logger.exception("Failed to persist generation receipt")
        if isinstance(response, web.HTTPException):
            raise response
        return response
