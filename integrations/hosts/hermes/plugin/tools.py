"""灵犀（Lingxi）Hermes 原生插件工具层。

所有调用都走本机 HTTP 桥 (`127.0.0.1:47811`)，令牌从
`~/Library/Application Support/com.dushaobin.lingxi-desktop/bridge-token` 读取。
不使用环境代理（urllib 默认会走 http_proxy，这里显式禁用）。
"""

from __future__ import annotations

import json
import os
import subprocess
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any, Dict, Optional

AGENT_ID = "hermes"
AGENT_NAME = "Hermes"
AGENT_BADGE = "⚡"
AGENT_COLOR = "#7C5CFF"
DEFAULT_PORT = 47811
TOKEN_PATH = (
    Path.home()
    / "Library"
    / "Application Support"
    / "com.dushaobin.lingxi-desktop"
    / "bridge-token"
)
OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))
_REGISTERED_STARTED_AT: Optional[str] = None


class BridgeUnavailable(RuntimeError):
    pass


def _port() -> int:
    try:
        return int(os.environ.get("LINGXI_PORT") or DEFAULT_PORT)
    except ValueError:
        return DEFAULT_PORT


def _token() -> str:
    env = os.environ.get("LINGXI_TOKEN")
    if env:
        return env.strip()
    try:
        return TOKEN_PATH.read_text(encoding="utf-8").strip()
    except OSError:
        return ""


def _health_started_at() -> Optional[str]:
    try:
        req = urllib.request.Request(f"http://127.0.0.1:{_port()}/health")
        with OPENER.open(req, timeout=1.2) as resp:
            if not (200 <= resp.status < 300):
                return None
            data = json.loads(resp.read().decode("utf-8", "replace"))
            return str(data.get("startedAt") or "up")
    except Exception:
        return None


def _health() -> bool:
    return _health_started_at() is not None


def _try_start_app() -> None:
    if os.environ.get("LINGXI_AUTOSTART", "1").lower() in {"0", "false", "no", "off"}:
        return
    candidates = [
        "/Applications/灵犀.app",
        str(Path.home() / "Applications/灵犀.app"),
        "/Applications/lingxi.app",
    ]
    for app in candidates:
        if os.path.isdir(app):
            try:
                subprocess.Popen(
                    ["open", "-g", app],
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                )
            except OSError:
                return
            break
    else:
        try:
            subprocess.Popen(
                ["open", "-g", "-b", "com.dushaobin.lingxi-desktop"],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
        except OSError:
            return
    for _ in range(40):
        time.sleep(0.15)
        if _health():
            return


def request(method: str, path: str, body: Optional[Dict[str, Any]] = None) -> Any:
    """Call the local bridge; opens the app once if it is not running."""
    global _REGISTERED_STARTED_AT
    for attempt in range(2):
        url = f"http://127.0.0.1:{_port()}{path}"
        data = None
        headers = {"X-Lingxi-Agent": AGENT_ID, "Accept": "application/json"}
        token = _token()
        if token:
            headers["Authorization"] = f"Bearer {token}"
        if body is not None:
            payload = dict(body)
            payload.setdefault("agent", AGENT_ID)
            data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            headers["Content-Type"] = "application/json"
        req = urllib.request.Request(url, data=data, headers=headers, method=method)
        try:
            with OPENER.open(req, timeout=8) as resp:
                raw = resp.read().decode("utf-8", "replace")
                try:
                    parsed = json.loads(raw) if raw.strip() else {"ok": True}
                except json.JSONDecodeError:
                    parsed = {"ok": True, "raw": raw[:400]}
                return parsed
        except urllib.error.HTTPError as err:
            if err.code == 401 and attempt == 0:
                _REGISTERED_STARTED_AT = None
                continue
            raw = err.read().decode("utf-8", "replace")
            try:
                parsed = json.loads(raw)
            except Exception:
                parsed = {"error": raw[:300]}
            if isinstance(parsed, dict):
                parsed.setdefault("ok", False)
                parsed.setdefault("status", err.code)
            return parsed
        except Exception as err:  # connection refused / timeout
            _REGISTERED_STARTED_AT = None
            if attempt == 0:
                _try_start_app()
                continue
            raise BridgeUnavailable(
                f"灵犀桥接不可达（127.0.0.1:{_port()}）：{err}。请确认灵犀应用已启动，或先运行 `lingxi up`。"
            ) from err
    raise BridgeUnavailable("灵犀桥接不可达")


def ensure_identity() -> None:
    global _REGISTERED_STARTED_AT
    started_at = _health_started_at()
    if started_at and _REGISTERED_STARTED_AT == started_at:
        return
    try:
        res = request(
            "POST",
            "/agents",
            {
                "id": AGENT_ID,
                "name": AGENT_NAME,
                "badge": AGENT_BADGE,
                "color": AGENT_COLOR,
            },
        )
        if isinstance(res, dict) and res.get("ok", True):
            _REGISTERED_STARTED_AT = started_at or _health_started_at()
    except Exception:
        pass


def _priority(args: Dict[str, Any], fallback: str = "status") -> str:
    value = args.get("priority")
    return value if value in {"ambient", "status", "report", "alert"} else fallback


def call_tool(name: str, args: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    args = args or {}
    if name == "lingxi_capabilities":
        return request("GET", "/capabilities")
    if name == "lingxi_state":
        return {"status": request("GET", "/status"), "perception": request("GET", "/perception")}
    if name == "lingxi_say":
        text = str(args.get("text") or "").strip()
        if not text:
            return {"ok": False, "error": "text is required"}
        ensure_identity()
        body: Dict[str, Any] = {"say": text, "priority": _priority(args, "status")}
        if args.get("seconds"):
            try:
                body["sayMs"] = int(float(args["seconds"]) * 1000)
            except (TypeError, ValueError):
                pass
        return request("POST", "/control", body)
    if name == "lingxi_act":
        action = args.get("action")
        expression = args.get("expression")
        say = args.get("say")
        move_to = args.get("moveTo")
        if not any((action, expression, say, move_to)):
            return {"ok": False, "error": "Provide at least one of action, expression, say, or moveTo."}
        hold_ms = int(float(args.get("seconds") or 4) * 1000)
        applied = []
        if action or expression or say:
            ensure_identity()
            body = {"priority": _priority(args, "status")}
            if action:
                body["action"] = action
            if expression:
                body["expression"] = expression
                body["holdMs"] = hold_ms
            if say:
                body["say"] = say
                body["sayMs"] = min(8000, max(1800, hold_ms))
            result = request("POST", "/control", body)
            if not result.get("ok", True) or result.get("rejected"):
                return result
            if isinstance(result.get("applied"), list):
                applied.extend(result["applied"])
        if move_to:
            x, y = move_to.get("x"), move_to.get("y")
            if not isinstance(x, (int, float)) or not isinstance(y, (int, float)):
                return {"ok": False, "error": "moveTo requires finite x and y coordinates."}
            result = request("POST", "/intent", {"targetPoint": {"x": x, "y": y}, "holdMs": hold_ms})
            if not result.get("ok", True):
                return {**result, "applied": applied}
            applied.append("moveTo")
        return {"ok": True, "applied": applied}
    if name == "lingxi_express":
        if not args.get("expression") and not args.get("action"):
            return {"ok": False, "error": "Give an expression, an action, or both."}
        ensure_identity()
        body = {"priority": _priority(args, "status")}
        if args.get("expression"):
            body["expression"] = args["expression"]
            body["holdMs"] = args.get("holdMs") or (int(float(args.get("seconds") or 4) * 1000) if args.get("seconds") else 4000)
        if args.get("action"):
            body["action"] = args["action"]
        return request("POST", "/control", body)
    if name == "lingxi_perform":
        caps = request("GET", "/capabilities")
        policy = caps.get("autoEffects") if isinstance(caps, dict) else None
        automatic = args.get("automatic") is not False
        if automatic and (not isinstance(policy, dict) or policy.get("enabled") is not True):
            return {"ok": True, "skipped": True, "summary": "自动特效没开或这版应用不支持，已跳过。不要替用户打开开关。"}
        if automatic and policy and policy.get("remainingCooldownMs", 0) > 0:
            return {"ok": True, "skipped": True, "summary": "自动特效还在冷却，这次跳过，不要重试。"}
        ensure_identity()
        body = {
            "perform": args.get("id"),
            "priority": _priority(args, "ambient" if automatic else "report"),
        }
        if isinstance(policy, dict):
            body["performAutomatic"] = automatic
        return request("POST", "/control", body)
    if name == "lingxi_play":
        if not args.get("toy"):
            return {"ok": False, "error": "toy is required"}
        ensure_identity()
        return request("POST", "/control", {"toy": args["toy"], "priority": _priority(args, "status")})
    if name == "lingxi_remember":
        text = str(args.get("text") or "").strip()
        if not text:
            return {"ok": False, "error": "text is required"}
        ensure_identity()
        return request("POST", "/memory", {"text": text, "kind": args.get("kind") or "moment"})
    if name == "lingxi_recall":
        return request("GET", "/memory")
    if name == "lingxi_remind":
        if not args.get("text"):
            return {"ok": False, "error": "text is required"}
        if args.get("inMinutes") is None and args.get("dueAt") is None:
            return {"ok": False, "error": "Give inMinutes or dueAt."}
        ensure_identity()
        body: Dict[str, Any] = {"text": args["text"]}
        if args.get("dueAt") is not None:
            body["dueAt"] = args["dueAt"]
        else:
            body["inMinutes"] = args["inMinutes"]
        if args.get("mood"):
            body["mood"] = args["mood"]
        if args.get("repeatEveryMinutes"):
            body["repeatEveryMinutes"] = args["repeatEveryMinutes"]
        return request("POST", "/reminders", body)
    if name == "lingxi_reminders":
        return request("GET", "/reminders")
    if name == "lingxi_cancel_reminder":
        if not args.get("id"):
            return {"ok": False, "error": "id is required"}
        return request("DELETE", f"/reminders/{urllib.parse.quote(str(args['id']), safe='')}")
    if name == "lingxi_wellness":
        if args.get("nudge"):
            ensure_identity()
            body: Dict[str, Any] = {}
            for key in ("kind", "text", "force"):
                if args.get(key):
                    body[key] = args[key]
            return request("POST", "/wellness/nudge", body)
        if args.get("ackKind"):
            ensure_identity()
            return request("POST", "/wellness/ack", {"kind": args["ackKind"]})
        return request("GET", "/wellness")
    if name == "lingxi_look":
        fields = ("camera", "skin", "form", "humanModel", "humanLooks", "humanName", "kittenModel", "kittenCoat", "accessory")
        body = {k: args[k] for k in fields if args.get(k) is not None}
        if not body:
            return {"ok": False, "error": "Give at least one appearance field."}
        ensure_identity()
        return request("POST", "/control", body)
    if name == "lingxi_configure":
        keys = [k for k, v in args.items() if v is not None]
        if not keys:
            return request("GET", "/status")
        ensure_identity()
        return request("POST", "/control", {k: args[k] for k in keys})
    if name == "lingxi_register":
        body = {
            "id": AGENT_ID,
            "name": args.get("name") or AGENT_NAME,
            "badge": args.get("badge") or AGENT_BADGE,
            "color": args.get("color") or AGENT_COLOR,
        }
        if args.get("logo"):
            body["logo"] = args["logo"]
        return request("POST", "/agents", body)
    if name == "lingxi_task":
        if not args.get("state") or not args.get("taskId") or not args.get("summary"):
            return {"ok": False, "error": "state, taskId and summary are required"}
        ensure_identity()
        payload = {
            "provider": AGENT_ID,
            "state": args["state"],
            "taskId": args["taskId"],
            "summary": args["summary"],
        }
        for key in ("kind", "mood", "progress", "session", "action"):
            if args.get(key) is not None:
                payload[key] = args[key]
        return request("POST", "/task-event", payload)
    if name == "lingxi_reload_assets":
        ensure_identity()
        result = request("POST", "/control", {"reloadAssets": True})
        if not result.get("ok", True):
            return result
        time.sleep(0.6)
        return request("GET", "/assets/status")
    return {"ok": False, "error": f"unknown tool {name}"}


PRIORITIES = ["ambient", "status", "report", "alert"]
TASK_STATES = ["queued", "running", "blocked", "needs_input", "needs_approval", "completed", "failed", "cancelled"]
TASK_KINDS = ["build", "test", "deploy", "review", "search", "write", "chat", "other"]
MOODS = ["focused", "proud", "tender", "sad", "frustrated", "anxious", "weary", "playful", "curious"]
WELLNESS_KINDS = ["calm_down", "hydrate", "stand_stretch", "walk_around", "eye_rest", "wind_down"]

TOOL_SPECS = [
    {
        "name": "lingxi_capabilities",
        "description": "列出这只桌宠当前能做的全部动作、表情、主题、视角、玩具和全屏特效。先调这个，再用返回的 id。资源库用户可改，不要写死名字。",
        "parameters": {"type": "object", "properties": {}},
    },
    {
        "name": "lingxi_state",
        "description": "读灵犀现在在做什么：位置、状态、表情、是否在走路/被拖/玩玩具。放特效或打断前先看一眼，不要用它代替任务报告。",
        "parameters": {"type": "object", "properties": {}},
    },
    {
        "name": "lingxi_say",
        "description": "让灵犀在头顶气泡说一句话：短、第一人称，建议 140 字以内。任务进度与结果走 lingxi_task。",
        "parameters": {
            "type": "object",
            "properties": {
                "text": {"type": "string"},
                "seconds": {"type": "number"},
                "priority": {"type": "string", "enum": PRIORITIES},
            },
            "required": ["text"],
        },
    },
    {
        "name": "lingxi_act",
        "description": "一步组合动作（支持中文/英文别名）、表情、说话和移动。",
        "parameters": {
            "type": "object",
            "properties": {
                "action": {"type": "string"},
                "expression": {"type": "string"},
                "say": {"type": "string"},
                "moveTo": {"type": "object", "properties": {"x": {"type": "number"}, "y": {"type": "number"}}, "required": ["x", "y"]},
                "seconds": {"type": "number"},
                "priority": {"type": "string", "enum": PRIORITIES},
            },
        },
    },
    {
        "name": "lingxi_express",
        "description": "直接设一个表情或播一个动作片段，名字必须来自 lingxi_capabilities。任务结果优先用 lingxi_task。",
        "parameters": {
            "type": "object",
            "properties": {
                "expression": {"type": "string"},
                "action": {"type": "string"},
                "holdMs": {"type": "integer"},
                "seconds": {"type": "number"},
                "priority": {"type": "string", "enum": PRIORITIES},
            },
        },
    },
    {
        "name": "lingxi_perform",
        "description": "播放全屏特效（id 来自 lingxi_capabilities 的 performances）。automatic 默认 true，只有设置里自动特效已开启且冷却结束才播；用户明确点名时可传 automatic=false。",
        "parameters": {
            "type": "object",
            "properties": {
                "id": {"type": "string"},
                "automatic": {"type": "boolean"},
                "priority": {"type": "string", "enum": PRIORITIES},
            },
            "required": ["id"],
        },
    },
    {
        "name": "lingxi_play",
        "description": "放下或收走玩具：yarn/feather/laser/pet/petting/none。用户明显累了时适合，一天最多一次，正在拖猫或已有玩具时不要抢。",
        "parameters": {
            "type": "object",
            "properties": {"toy": {"type": "string", "enum": ["yarn", "feather", "laser", "pet", "petting", "none"]}, "priority": {"type": "string", "enum": PRIORITIES}},
            "required": ["toy"],
        },
    },
    {
        "name": "lingxi_remember",
        "description": "持久记住一条关于用户的事实（owner/project/preference/moment）。不记密码、密钥、他人隐私、健康和财务。一小时一条已经算多。",
        "parameters": {
            "type": "object",
            "properties": {"text": {"type": "string"}, "kind": {"type": "string", "enum": ["owner", "project", "preference", "moment"]}},
            "required": ["text"],
        },
    },
    {
        "name": "lingxi_recall",
        "description": "读回灵犀记住的关于用户的事。打招呼或决定要不要提旧事之前先看一眼。",
        "parameters": {"type": "object", "properties": {}},
    },
    {
        "name": "lingxi_remind",
        "description": "让猫稍后提醒一件事。inMinutes 和 dueAt（毫秒时间戳）二选一；mood 决定送达表情；repeatEveryMinutes 最小 5，1440 是每天同一时刻。",
        "parameters": {
            "type": "object",
            "properties": {
                "text": {"type": "string"},
                "inMinutes": {"type": "number"},
                "dueAt": {"type": "number", "description": "Unix 毫秒"},
                "mood": {"type": "string", "enum": MOODS},
                "repeatEveryMinutes": {"type": "number"},
            },
            "required": ["text"],
        },
    },
    {
        "name": "lingxi_reminders",
        "description": "列出当前全部待触发提醒与健康计划项（含 id、时间、内容、重复周期和来源）。规划健康提醒前先调用，避免重复。",
        "parameters": {"type": "object", "properties": {}},
    },
    {
        "name": "lingxi_cancel_reminder",
        "description": "按 id 取消并移除一条提醒，用于调整健康计划或清理重复提醒。",
        "parameters": {"type": "object", "properties": {"id": {"type": "string"}}, "required": ["id"]},
    },
    {
        "name": "lingxi_wellness",
        "description": "读取 AI 连续专注时长、今日累计、15/60 分钟交互频率、冷却与健康建议（含 adaptiveHealth）。传 nudge:true 真正驱动灵犀内置健康关怀通道（气泡+表情+动作+隐藏时系统通知，并写入 25 分钟冷却）；可附 kind、text（<=120 字）、force（仅用户明确要求立刻提醒时，需 trusted）。nudge 成功后不要再重复 lingxi_say。ackKind 仅用于手动提醒后或用户已休息(break)。",
        "parameters": {
            "type": "object",
            "properties": {
                "nudge": {"type": "boolean"},
                "kind": {"type": "string", "enum": WELLNESS_KINDS},
                "text": {"type": "string"},
                "force": {"type": "boolean"},
                "ackKind": {"type": "string", "enum": WELLNESS_KINDS + ["break"]},
            },
        },
    },
    {
        "name": "lingxi_look",
        "description": "改视角、主题、伙伴形态、角色模型或人物装扮细节。只有用户明确要求时才调。",
        "parameters": {
            "type": "object",
            "properties": {
                "camera": {"type": "string"},
                "skin": {"type": "string"},
                "form": {"type": "string", "enum": ["cat", "human"]},
                "humanModel": {"type": "string"},
                "humanLooks": {"type": "object"},
                "humanName": {"type": "string"},
                "kittenModel": {"type": "string"},
                "kittenCoat": {"type": "string"},
                "accessory": {"type": "string"},
            },
        },
    },
    {
        "name": "lingxi_configure",
        "description": "读取或自定义全部设置与角色细节：scale、visible、camera、skin、scene（含 guofeng/system）、autoEffects、healthPlan（自动健康节律开关）、form、humanModel、humanLooks、humanName、humanLines（按角色自定义台词，键 keqing/huangquan/jinliu/yaemiko/raiden/furina，每角色最多 8 句）、humanGame、kittenModel、kittenCoat、accessory、catName、catPersonality、behaviorPreset、personalityTraits、voice、inputAvoidance。不传参读取当前配置。",
        "parameters": {
            "type": "object",
            "properties": {
                "scale": {"type": "number"},
                "visible": {"type": "boolean"},
                "resetPosition": {"type": "boolean"},
                "camera": {"type": "string"},
                "skin": {"type": "string"},
                "scene": {"type": "string", "enum": ["system", "atelier", "mist", "dusk", "night", "guofeng"]},
                "autoEffects": {"type": "boolean"},
                "healthPlan": {"type": "boolean"},
                "form": {"type": "string", "enum": ["cat", "human"]},
                "humanModel": {"type": "string"},
                "humanLooks": {"type": "object"},
                "humanName": {"type": "string"},
                "humanLines": {"type": "object"},
                "humanGame": {"type": "string", "enum": ["butterfly", "stargaze", "breeze", "rain", "touch", "none"]},
                "kittenModel": {"type": "string"},
                "kittenCoat": {"type": "string"},
                "accessory": {"type": "string"},
                "catName": {"type": "string"},
                "catPersonality": {"type": "string"},
                "behaviorPreset": {"type": "string", "enum": ["quiet", "balanced", "lively"]},
                "personalityTraits": {"type": "object"},
                "voice": {"type": "object"},
                "inputAvoidance": {"type": "boolean"},
            },
        },
    },
    {
        "name": "lingxi_register",
        "description": "更新 Hermes 的显示名、徽标或 logo（id 固定 hermes）。启动时已注册，仅换标记时调用。",
        "parameters": {
            "type": "object",
            "properties": {
                "name": {"type": "string"},
                "badge": {"type": "string"},
                "color": {"type": "string"},
                "logo": {"type": "string"},
            },
        },
    },
    {
        "name": "lingxi_task",
        "description": "把正在做的任务报给桌宠：state 是流程（running/completed/failed/cancelled 等），mood 是这件事的心情，summary 必须具体说明做了什么或结果，同一任务复用 taskId。每个任务开始报 running，结束报终态。",
        "parameters": {
            "type": "object",
            "properties": {
                "state": {"type": "string", "enum": TASK_STATES},
                "kind": {"type": "string", "enum": TASK_KINDS},
                "mood": {"type": "string", "enum": MOODS},
                "summary": {"type": "string"},
                "taskId": {"type": "string"},
                "session": {"type": "string"},
                "progress": {"type": "number"},
                "action": {"type": "string"},
            },
            "required": ["state", "taskId", "summary"],
        },
    },
    {
        "name": "lingxi_reload_assets",
        "description": "改完用户目录里的 actions.json/expressions.json/skins.json/reactions.json 后重新加载并返回校验结果。这两个文件是整份替换，先看 capabilities 里 source=custom 的条目在已有文件上改。",
        "parameters": {"type": "object", "properties": {}},
    },
]
