"""灵犀 Hermes 插件入口：注册 18 个工具与生命周期 hooks。"""

from __future__ import annotations

import json
import logging
import time
from typing import Any, Dict

from . import tools as lx

logger = logging.getLogger(__name__)
_LAST_PRE_CALL: Dict[str, float] = {}


def _clip_result(text: Any, limit: int = 4000) -> str:
    raw = str(text or "").strip()
    if len(raw) <= limit:
        return raw
    head = limit // 2
    tail = limit - head - 3
    return f"{raw[:head]}...{raw[-tail:]}"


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
        del kwargs, user_message
        task_id = _session_task_id(session_id)
        now = time.monotonic()
        # Deduplicate repeated LLM calls inside one multi-tool turn.
        if now - _LAST_PRE_CALL.get(task_id, 0.0) < 4.0:
            return None
        _LAST_PRE_CALL[task_id] = now
        lx.ensure_identity()
        try:
            lx.request(
                "POST",
                "/task-event",
                {
                    "agent": lx.AGENT_ID,
                    "provider": lx.AGENT_ID,
                    "origin": "hook",
                    "state": "running",
                    "kind": "chat",
                    "taskId": task_id,
                    "summary": "Hermes 正在处理请求",
                    **({"session": str(session_id)[:128]} if session_id else {}),
                },
            )
        except Exception as exc:
            logger.debug("lingxi pre_llm_call skipped: %s", exc)
        return None

    def post_llm_call(session_id=None, assistant_response=None, **kwargs):
        del kwargs
        result_text = _clip_result(assistant_response)
        if not result_text:
            return None
        task_id = _session_task_id(session_id)
        _LAST_PRE_CALL.pop(task_id, None)
        try:
            lx.request(
                "POST",
                "/task-event",
                {
                    "agent": lx.AGENT_ID,
                    "provider": lx.AGENT_ID,
                    "origin": "hook",
                    "state": "completed",
                    "kind": "chat",
                    "taskId": task_id,
                    "summary": "本轮回复结束",
                    "result": result_text,
                    **({"session": str(session_id)[:128]} if session_id else {}),
                },
            )
        except Exception as exc:
            logger.debug("lingxi post_llm_call skipped: %s", exc)
        return None

    ctx.register_hook("on_session_start", on_session_start)
    ctx.register_hook("pre_llm_call", pre_llm_call)
    ctx.register_hook("post_llm_call", post_llm_call)
