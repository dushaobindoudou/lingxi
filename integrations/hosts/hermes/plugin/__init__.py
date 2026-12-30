"""灵犀 Hermes 插件入口：注册 18 个工具与生命周期 hooks。"""

from __future__ import annotations

import json
import logging
from typing import Any, Dict

from . import tools as lx

logger = logging.getLogger(__name__)


def _short(text: Any, limit: int = 110) -> str:
    collapsed = " ".join(str(text or "").split())
    return collapsed[:limit]


def _session_task_id(session_id: Any) -> str:
    raw = str(session_id or "default").strip()
    clean = "".join(ch for ch in raw if ch.isalnum() or ch in "-_")[:80]
    return f"hermes-{clean or 'default'}"


def register(ctx):
    def handler_for(name: str):
        def handler(params=None, **kwargs):
            del kwargs
            try:
                result = lx.call_tool(name, params or {})
            except Exception as exc:
                result = {"ok": False, "error": str(exc)}
            return json.dumps(result, ensure_ascii=False)

        return handler

    for spec in lx.TOOL_SPECS:
        ctx.register_tool(
            name=spec["name"],
            toolset="lingxi",
            schema={
                "name": spec["name"],
                "description": spec["description"],
                "parameters": spec["parameters"],
            },
            handler=handler_for(spec["name"]),
            description=spec["description"],
            emoji="🐾",
        )

    def on_session_start(session_id=None, **kwargs):
        del kwargs
        lx.ensure_identity()

    def pre_llm_call(session_id=None, user_message=None, **kwargs):
        del kwargs
        lx.ensure_identity()
        try:
            lx.request(
                "POST",
                "/task-event",
                {
                    "provider": lx.AGENT_ID,
                    "state": "running",
                    "kind": "chat",
                    "mood": "focused",
                    "taskId": _session_task_id(session_id),
                    "summary": "Hermes 正在处理用户请求",
                    **({"session": str(session_id)[:128]} if session_id else {}),
                },
            )
        except Exception as exc:
            logger.debug("lingxi pre_llm_call skipped: %s", exc)
        return None

    def post_llm_call(session_id=None, assistant_response=None, **kwargs):
        del kwargs
        summary = _short(assistant_response)
        if not summary:
            return None
        try:
            lx.request(
                "POST",
                "/task-event",
                {
                    "provider": lx.AGENT_ID,
                    "state": "completed",
                    "kind": "chat",
                    "mood": "proud",
                    "taskId": _session_task_id(session_id),
                    "summary": summary,
                    **({"session": str(session_id)[:128]} if session_id else {}),
                },
            )
        except Exception as exc:
            logger.debug("lingxi post_llm_call skipped: %s", exc)
        return None

    ctx.register_hook("on_session_start", on_session_start)
    ctx.register_hook("pre_llm_call", pre_llm_call)
    ctx.register_hook("post_llm_call", post_llm_call)
