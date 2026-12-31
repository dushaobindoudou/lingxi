#!/usr/bin/env python3
"""lingxi-hook.py - 灵犀 的豆包个人插件 hooks。

豆包桌面端在四个时刻调用它（com.doubao/hooks/hooks.json）：

  UserPromptSubmit  本轮开始          -> POST /task-event  running（气泡上用用户这句话当会话名）
  PreToolUse  ask   豆包调提问工具    -> needs_input（能读到问题就附上问题）
  PostToolUse ask   用户回答完        -> running（这一轮继续跑）
  Stop              本轮结束          -> completed（从 last_assistant_message 取结果；
                                            取不到就只换表情，不播固定话术）

It speaks only to the local 灵犀 app on 127.0.0.1, as the `doubao` identity. Every failure is
silent: a broken hook must never block the user's message or the end of a turn, so stdout stays
empty and the exit code is always 0. Set LINGXI_DOUBAO_HOOK_DEBUG=1 to see what it matched on
stderr (event kinds and ids, never conversation text).
"""
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request

HOME = os.path.expanduser("~")
PORT = int(os.environ.get("LINGXI_PORT", "47811"))
TOKEN_FILE = os.environ.get(
    "LINGXI_TOKEN_FILE",
    os.path.join(HOME, "Library/Application Support/com.dushaobin.lingxi-desktop/bridge-token"),
)
STATE_DIR = os.environ.get("LINGXI_DOUBAO_STATE", os.path.join(HOME, ".lingxi/doubao"))
ACTIVE_FILE = os.path.join(STATE_DIR, "active-conversation")
HOOKS_MARK = os.path.join(STATE_DIR, "plugin-hooks")
REGISTERED_FILE = os.path.join(STATE_DIR, "registered-for")
PLUGIN_ROOT = os.environ.get("PLUGIN_ROOT") or os.path.dirname(
    os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
)
LOGO_FILE = os.path.join(PLUGIN_ROOT, "scripts", "doubao-logo")
ENSURE_SCRIPT = os.path.join(PLUGIN_ROOT, "scripts", "ensure-app.sh")
DEBUG = os.environ.get("LINGXI_DOUBAO_HOOK_DEBUG") == "1"
AGENT_ID = "doubao"
AGENT_NAME = "豆包"
AGENT_BADGE = "豆"
AGENT_COLOR = "#E6EEFF"
ASK_TOOLS = {"interaction.ask", "interaction_ask", "askusertool", "askuserquestion", "ask_user", "ask_user_question"}
LABEL_MAX = 40

# No proxy for loopback, ever: a proxy in the environment answers 127.0.0.1 with a 502.
OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def debug(*parts):
    if DEBUG:
        print("[lingxi-doubao-hook]", *parts, file=sys.stderr, flush=True)


def token():
    try:
        with open(TOKEN_FILE) as handle:
            return handle.read().strip()
    except OSError:
        return None


def call(method, path, body=None, timeout=1.5):
    """One bridge call. Returns the parsed reply, or None when the app is not there."""
    auth = token()
    if not auth:
        return None
    data = None if body is None else json.dumps(body, ensure_ascii=False).encode()
    request = urllib.request.Request(f"http://127.0.0.1:{PORT}{path}", data=data, method=method)
    request.add_header("Authorization", f"Bearer {auth}")
    if data is not None:
        request.add_header("Content-Type", "application/json")
    try:
        with OPENER.open(request, timeout=timeout) as response:
            return json.loads(response.read() or b"{}")
    except (urllib.error.URLError, OSError, ValueError):
        return None


def bridge_up():
    try:
        with OPENER.open(f"http://127.0.0.1:{PORT}/health", timeout=0.6) as response:
            return response.status == 200
    except (urllib.error.URLError, OSError, ValueError):
        return False


def write_state(name, text):
    path = os.path.join(STATE_DIR, name)
    try:
        os.makedirs(STATE_DIR, exist_ok=True)
        with open(path, "w") as handle:
            handle.write(text)
    except OSError:
        pass


def remove_state(name):
    try:
        os.remove(os.path.join(STATE_DIR, name))
    except OSError:
        pass


def mark_active(session):
    write_state("active-conversation", session)


def clear_active(session):
    try:
        with open(ACTIVE_FILE) as handle:
            current = handle.read().strip()
    except OSError:
        return
    if current == session:
        remove_state("active-conversation")


def touch_hooks_mark():
    """Tell the log-first fallback watcher that the plugin's hooks are alive for this turn."""
    try:
        os.makedirs(STATE_DIR, exist_ok=True)
        with open(HOOKS_MARK, "a"):
            os.utime(HOOKS_MARK, None)
    except OSError:
        pass


def ensure_app():
    """Start or install 灵犀 in the background when the bridge is down, and wait briefly.
    ensure-app.sh is the same shared boot policy every 灵犀 plugin uses (detached, never blocks)."""
    if bridge_up():
        return True
    if os.path.exists(ENSURE_SCRIPT):
        env = os.environ.copy()
        env["LINGXI_HOST"] = "doubao"
        try:
            subprocess.Popen(
                ["/bin/bash", ENSURE_SCRIPT],
                stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                start_new_session=True, env=env,
            )
        except OSError:
            pass
    deadline = time.time() + 2.0
    while time.time() < deadline:
        if bridge_up():
            return True
        time.sleep(0.2)
    return bridge_up()


def ensure_identity():
    """Register 豆包's face on the bubble once per app instance (keyed on /health startedAt)."""
    health = call("GET", "/health", timeout=1.0)
    if not isinstance(health, dict):
        return
    started = health.get("startedAt")
    try:
        with open(REGISTERED_FILE) as handle:
            if started is not None and handle.read().strip() == str(started):
                return
    except OSError:
        pass
    try:
        with open(LOGO_FILE) as handle:
            logo = handle.read().strip()
    except OSError:
        logo = None
    body = {"id": AGENT_ID, "name": AGENT_NAME, "badge": AGENT_BADGE, "color": AGENT_COLOR}
    if logo:
        body["logo"] = logo
    if call("POST", "/agents", body) is not None and started is not None:
        write_state("registered-for", str(started))


def clean_session(value):
    if not isinstance(value, str):
        return None
    cleaned = re.sub(r"[^A-Za-z0-9_]", "", value)[:64]
    return cleaned or None


def workspace_label(payload):
    # Never forward raw user prompt text (privacy boundary); derive a short label from workspace dir only.
    for key in ("cwd", "workspace", "project"):
        val = payload.get(key)
        if isinstance(val, str) and val.strip():
            name = os.path.basename(val.rstrip("/\\"))
            if name:
                return name[:LABEL_MAX]
    return None


def question_from(payload):
    tool_input = payload.get("tool_input")
    if isinstance(tool_input, str):
        try:
            tool_input = json.loads(tool_input)
        except ValueError:
            tool_input = None
    if not isinstance(tool_input, dict):
        return None
    for key in ("question", "display_message"):
        value = tool_input.get(key)
        if isinstance(value, str) and value.strip():
            return value.strip()
    questions = tool_input.get("questions")
    if isinstance(questions, list):
        for item in questions:
            if not isinstance(item, dict):
                continue
            for key in ("question", "display_message"):
                value = item.get(key)
                if isinstance(value, str) and value.strip():
                    return value.strip()
    return None


def is_ask_tool(payload):
    name = payload.get("tool_name") or payload.get("toolName") or ""
    return isinstance(name, str) and name.lower() in ASK_TOOLS


def post_event(event):
    reply = call("POST", "/task-event", event, timeout=2.5)
    if reply is None:
        debug("post failed", event.get("state"))
        return False
    touch_hooks_mark()
    return True


def report(session, state, summary, result=None, label=None):
    if not session:
        return
    if not ensure_app():
        debug("bridge down, skipped", state, session)
        if state == "running":
            mark_active(session)
        elif state == "completed":
            clear_active(session)
        return
    ensure_identity()
    event = {
        "state": state, "kind": "chat", "provider": "doubao", "agent": AGENT_ID,
        "taskId": session, "session": session, "summary": summary, "origin": "hook",
    }
    if label:
        event["label"] = label
    if result:
        event["result"] = result
    ok = post_event(event)
    debug(state, session, "label" if label else "-", "result" if result else "-", "ok" if ok else "failed")
    if state == "running":
        mark_active(session)
    elif state == "completed":
        clear_active(session)


def truncate_reply(text):
    if len(text) <= 4000:
        return text
    return text[:3000] + "\n\n…\n\n" + text[-995:]


def handle(payload):
    event = payload.get("hook_event_name")
    session = clean_session(payload.get("session_id"))
    if not session:
        return
    if event == "UserPromptSubmit":
        report(session, "running", "新一轮对话开始", label=workspace_label(payload))
    elif event == "PreToolUse":
        if is_ask_tool(payload):
            report(session, "needs_input", "豆包在等你回答", result=question_from(payload))
    elif event == "PostToolUse":
        if is_ask_tool(payload):
            report(session, "running", "新一轮对话开始")
    elif event == "Stop":
        message = payload.get("last_assistant_message")
        reply = message.strip() if isinstance(message, str) else ""
        report(session, "completed", "本轮回复结束", result=truncate_reply(reply) if reply else None)


def main():
    try:
        payload = json.load(sys.stdin.buffer)
        if isinstance(payload, dict):
            handle(payload)
    except Exception as error:  # never block the user's prompt or turn end
        debug("ignored:", type(error).__name__)


if __name__ == "__main__":
    main()