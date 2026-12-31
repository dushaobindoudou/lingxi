#!/usr/bin/env node
// Antigravity (agy) lifecycle hook -> 灵犀 local HTTP bridge (127.0.0.1:47811).
//
// WHAT THIS HOOK IS FOR
//
// A hook is the FLOOR of an integration: the host fires it whether or not the model remembered
// the cat exists. It sees lifecycle - a turn started, a question is open, a tool failed, a turn
// ended - and nothing about what the work felt like. So it reports exactly those moments and
// stays quiet about the rest:
//
//   SessionStart     -> queued          (and registers the agy identity)
//   PreInvocation    -> running         once per turn, never the user's words
//   ask_question     -> needs_input     with the question itself, because the user must answer it
//   a tool failed    -> failed          with what failed
//   Stop             -> completed / failed / cancelled / needs_input, with the reply's own line
//
// Everything else a tool does is deliberately SILENT. A cat that announces every command is the
// notification spam a desktop pet exists to replace, and each extra bubble competes with the
// report the model writes itself through lingxi_task.
//
// ONE CHANNEL. Everything here is a task event, so the app arbitrates it: it lets this hook's
// turn-end stand down when the model already reported the turn, and it decides what face and
// clip a state deserves. The single exception is a high-risk command, which is rare, is not a
// task state, and would otherwise be lost - it goes out as one /control alert.
//
// NO MOOD, NO PROMPT TEXT. Mood describes the person, and a hook has not read the work; the
// model reports it. What the user typed stays with the user (docs/09).
//
// Strictly outputs valid empty protojson `{}` on stdout and exits 0 so it never blocks agy.
import http from 'node:http';
import {
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  closeSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { spawn } from 'node:child_process';

const AGENT_ID = 'agy';
const AGENT_PROFILE = {
  id: AGENT_ID,
  name: 'Antigravity',
  badge: 'AG',
  color: '#3186FF',
};
const PORT = Number(process.env.LINGXI_PORT || 47811);
const TOKEN_PATH =
  process.env.LINGXI_TOKEN_FILE
  || join(homedir(), 'Library', 'Application Support', 'com.dushaobin.lingxi-desktop', 'bridge-token');

// One warning per conversation per half minute: a script that deletes a directory runs once, but
// a loop that does it ten times should not produce ten alerts.
const RISKY_WARN_COOLDOWN_MS = 30_000;

const RISKY_COMMAND_RE =
  /\b(rm\s+-[rf]{1,2}|git\s+push\s+.*--force|git\s+reset\s+--hard|drop\s+(table|database)|sudo\b|mkfs\b|dd\s+if=|chmod\s+-R\s+777)/i;

function readToken() {
  if (process.env.LINGXI_TOKEN) return process.env.LINGXI_TOKEN.trim();
  try {
    return readFileSync(TOKEN_PATH, 'utf8').trim();
  } catch {
    return '';
  }
}

function postJson(path, body, token) {
  return new Promise((resolve) => {
    const data = Buffer.from(JSON.stringify(body), 'utf8');
    const req = http.request(
      {
        host: '127.0.0.1',
        port: PORT,
        path,
        method: 'POST',
        timeout: 650,
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': data.length,
          'X-Lingxi-Agent': AGENT_ID,
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
      },
      (res) => {
        res.resume();
        res.on('end', () => resolve(res.statusCode || 0));
      },
    );
    req.on('timeout', () => {
      req.destroy();
      resolve(0);
    });
    req.on('error', () => resolve(0));
    req.write(data);
    req.end();
  });
}

function cleanText(text, maxLen = 80) {
  const cleaned = String(text || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 1)}…` : cleaned;
}

function workspaceLabel(payload) {
  const cwd = payload.cwd || (Array.isArray(payload.workspacePaths) ? payload.workspacePaths[0] : '');
  if (!cwd) return 'Antigravity';
  return basename(String(cwd)) || 'Antigravity';
}

function stateFilePath(payload) {
  if (process.env.LINGXI_AGY_STATE_FILE) return process.env.LINGXI_AGY_STATE_FILE;
  if (payload.artifactDirectoryPath) {
    return join(String(payload.artifactDirectoryPath), 'scratch', '.lingxi-agy-hook-state.json');
  }
  return join(homedir(), '.lingxi', 'agy-hook-state.json');
}

function loadState(filePath, convId) {
  const fallback = {
    convId,
    registeredAt: 0,
    lastRiskyWarnAt: 0,
    lastActionLabel: '',
    awaitingChoice: false,
    choiceQuestion: '',
    turnToolCount: 0,
    hadToolFailure: false,
  };
  try {
    const raw = JSON.parse(readFileSync(filePath, 'utf8'));
    if (raw && typeof raw === 'object' && raw[convId] && typeof raw[convId] === 'object') {
      return { ...fallback, ...raw[convId], convId };
    }
  } catch {
    // Fresh state
  }
  return fallback;
}

function saveState(filePath, convId, next) {
  try {
    mkdirSync(dirname(filePath), { recursive: true });
    let all = {};
    try {
      const parsed = JSON.parse(readFileSync(filePath, 'utf8'));
      if (parsed && typeof parsed === 'object') all = parsed;
    } catch {
      all = {};
    }
    all[convId] = { ...next, updatedAt: Date.now() };
    // Keep only the most recent 24 conversations in the state file.
    const keys = Object.keys(all);
    if (keys.length > 24) {
      keys
        .sort((a, b) => (all[a]?.updatedAt || 0) - (all[b]?.updatedAt || 0))
        .slice(0, keys.length - 24)
        .forEach((k) => { delete all[k]; });
    }
    writeFileSync(filePath, JSON.stringify(all), 'utf8');
  } catch {
    // State persistence is best-effort only.
  }
}

function isLingxiTool(toolName, args) {
  const name = String(toolName || '').toLowerCase();
  if (name.startsWith('lingxi_') || name.includes('lingxi_lingxi')) return true;
  if (name === 'call_mcp_tool' && args && typeof args === 'object') {
    const server = String(args.ServerName || args.serverName || '').toLowerCase();
    const mcpTool = String(args.ToolName || args.toolName || '').toLowerCase();
    if (server.includes('lingxi') || mcpTool.startsWith('lingxi_')) return true;
  }
  return false;
}

function pickArg(args, keys) {
  if (!args || typeof args !== 'object') return undefined;
  for (const key of keys) {
    if (args[key] !== undefined && args[key] !== null && args[key] !== '') return args[key];
  }
  return undefined;
}

function shortTargetPath(p) {
  if (!p) return '';
  const text = String(p).trim();
  if (!text) return '';
  return basename(text) || text;
}

/**
 * What to CALL a tool call, what sort of work it is, and whether it is dangerous.
 *
 * Only used for the moments that speak - a failure names what failed, the turn-end fallback
 * names the last thing that happened. Nothing here decides a face, a clip or a mood: that is the
 * app's job, from the state this hook reports.
 */
function describeTool(toolName, rawArgs) {
  const name = String(toolName || '').toLowerCase();
  const args = rawArgs && typeof rawArgs === 'object' ? rawArgs : {};

  if (name === 'ask_question') {
    return { label: '选择', kind: 'chat', risky: false };
  }

  if (name === 'update_steps') {
    const steps = Array.isArray(args.steps) ? args.steps : [];
    const active = steps.find((s) => s && s.status === 'in_progress');
    return { label: cleanText(active?.title || '切换步骤', 52), kind: 'other', risky: false };
  }

  if (name === 'run_command') {
    const summary = cleanText(pickArg(args, ['toolSummary', 'ToolSummary']), 44);
    const cmd = cleanText(pickArg(args, ['CommandLine', 'commandLine', 'command']), 48);
    const raw = String(pickArg(args, ['CommandLine', 'commandLine', 'command']) || '');
    const lower = raw.toLowerCase();
    const kind = /test|vitest|jest|pytest|cargo test/.test(lower)
      ? 'test'
      : /build|compile|vite|tsc|cargo build/.test(lower)
        ? 'build'
        : /deploy|publish|release/.test(lower)
          ? 'deploy'
          : 'other';
    return { label: summary || cmd || '终端命令', kind, risky: RISKY_COMMAND_RE.test(raw) };
  }

  if (name === 'edit_file' || name === 'write_file') {
    const file = shortTargetPath(pickArg(args, ['Path', 'path', 'TargetFile', 'file_path'])) || '文件';
    return { label: `${name === 'edit_file' ? '修改' : '写入'} ${file}`, kind: 'write', risky: false };
  }

  if (name === 'invoke_subagent' || name === 'run_workflow' || name === 'swarm') {
    const role = cleanText(pickArg(args, ['Role', 'role', 'Description', 'description', 'name', 'action']), 40) || name;
    return { label: role, kind: 'other', risky: false };
  }

  if (name === 'search_web' || name.startsWith('browser_')) {
    const target = cleanText(pickArg(args, ['query', 'Query', 'url', 'Url']), 44) || '网页信息';
    return { label: `查阅 ${target}`, kind: 'search', risky: false };
  }

  if (name === 'call_mcp_tool') {
    const mcpTool = cleanText(pickArg(args, ['ToolName', 'toolName', 'ServerName']), 36) || '外部工具';
    return { label: `调用 ${mcpTool}`, kind: 'other', risky: false };
  }

  if (name === 'read_file' || name === 'view_file' || name === 'read_resource' || name === 'list_resources') {
    const file = shortTargetPath(pickArg(args, ['Path', 'path', 'Uri', 'uri'])) || '资料';
    return { label: `查看 ${file}`, kind: 'search', risky: false };
  }

  return { label: cleanText(toolName || '操作', 36), kind: 'other', risky: false };
}

/** Extract the latest assistant text from the tail of Antigravity's JSONL transcript. */
function readLastAssistantLine(transcriptPath) {
  if (!transcriptPath || !existsSync(transcriptPath)) return '';
  try {
    const stat = statSync(transcriptPath);
    const maxBytes = 65536;
    const start = Math.max(0, stat.size - maxBytes);
    const len = stat.size - start;
    if (len <= 0) return '';
    const fd = openSync(transcriptPath, 'r');
    const buf = Buffer.alloc(len);
    try {
      readSync(fd, buf, 0, len, start);
    } finally {
      closeSync(fd);
    }
    const lines = buf.toString('utf8').split('\n').filter((l) => l.trim().startsWith('{'));
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      let entry;
      try {
        entry = JSON.parse(lines[i]);
      } catch {
        continue;
      }
      const text = extractAssistantText(entry);
      if (text) return cleanText(text, 130);
    }
  } catch {
    return '';
  }
  return '';
}

function extractAssistantText(entry) {
  if (!entry || typeof entry !== 'object') return '';
  const role = String(entry.role || entry.author || entry.type || entry.message?.role || '').toLowerCase();
  const isAssistant =
    role === 'assistant'
    || role === 'model'
    || role === 'planner_response'
    || role.includes('assistant')
    || role.includes('model_response')
    || entry.plannerResponse
    || entry.assistantMessage;
  if (!isAssistant) return '';

  const candidates = [
    entry.plannerResponse?.modifiedResponse,
    entry.plannerResponse?.response,
    entry.assistantMessage,
    entry.text,
    entry.content,
    entry.message?.content,
  ];
  for (const cand of candidates) {
    const str = flattenContent(cand);
    if (str) return str;
  }
  return '';
}

function flattenContent(value) {
  if (typeof value === 'string') return value.trim();
  if (Array.isArray(value)) {
    const texts = [];
    for (const part of value) {
      if (typeof part === 'string') texts.push(part);
      else if (part && typeof part === 'object' && typeof part.text === 'string') {
        if (part.thought === true || part.type === 'thinking') continue;
        texts.push(part.text);
      }
    }
    return texts.join(' ').trim();
  }
  return '';
}

async function ensureRegistered(state, token) {
  const now = Date.now();
  // Re-register periodically so an app restart never leaves reactions anonymous.
  if (now - (state.registeredAt || 0) < 30_000) return 200;
  const status = await postJson('/agents', AGENT_PROFILE, token);
  if (status >= 200 && status < 300) state.registeredAt = now;
  return status;
}

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

async function handleEvent(payload) {
  const event = String(payload.hookEventName || '');
  if (!event) return;

  const convId = String(payload.conversationId || 'default').slice(0, 64);
  const taskId = `agy-${convId}`;
  const label = workspaceLabel(payload);
  const token = readToken();
  const sPath = stateFilePath(payload);
  const state = loadState(sPath, convId);

  // Every event this hook sends is a lifecycle fact, so it is marked `origin: hook`. The app
  // treats that as "the host said a turn happened", never as a report about the work, and lets
  // it stand down when the model has already reported the turn itself.
  const taskEvent = (fields) => ({
    provider: AGENT_ID,
    agent: AGENT_ID,
    origin: 'hook',
    taskId,
    session: convId,
    label,
    kind: 'chat',
    ...fields,
  });

  try {
    if (event === 'SessionStart') {
      const status = await postJson('/agents', AGENT_PROFILE, token);
      if (status >= 200 && status < 300) {
        state.registeredAt = Date.now();
        await postJson('/task-event', taskEvent({ state: 'queued', summary: '会话开始' }), token);
      } else if (
        status === 0 &&
        !['0', 'false', 'no', 'off'].includes(String(process.env.LINGXI_AUTOSTART ?? '1').toLowerCase()) &&
        process.platform === 'darwin'
      ) {
        try {
          // By path first so Launch Services does not pick a debug build under target/.
          const candidates = ['/Applications/灵犀.app', join(homedir(), 'Applications', '灵犀.app')];
          const appPath = candidates.find((p) => existsSync(p));
          const args = appPath ? ['-g', appPath] : ['-g', '-b', 'com.dushaobin.lingxi-desktop'];
          const child = spawn('open', args, {
            detached: true,
            stdio: 'ignore',
          });
          child.unref();
        } catch {
          // Never block session start
        }
      }
      return;
    }

    if (event === 'PreInvocation') {
      await ensureRegistered(state, token);
      const invocationNum = Number(payload.invocationNum ?? 0);
      if (invocationNum === 0) {
        state.turnToolCount = 0;
        state.hadToolFailure = false;
        state.lastActionLabel = '';
        state.awaitingChoice = false;
        state.choiceQuestion = '';
        // Lifecycle only: what the user typed is theirs, and the cat has no business repeating it.
        await postJson('/task-event', taskEvent({ state: 'running', summary: '新一轮对话开始' }), token);
      } else if (state.awaitingChoice) {
        state.awaitingChoice = false;
        state.choiceQuestion = '';
        await postJson('/task-event', taskEvent({ state: 'running', summary: '收到你的选择，继续推进' }), token);
      }
      return;
    }

    if (event === 'PreToolUse') {
      const toolCall = payload.toolCall && typeof payload.toolCall === 'object' ? payload.toolCall : {};
      const toolName = String(toolCall.name || '');
      const toolArgs = toolCall.args && typeof toolCall.args === 'object' ? toolCall.args : {};
      if (!toolName || isLingxiTool(toolName, toolArgs)) return;

      await ensureRegistered(state, token);
      const desc = describeTool(toolName, toolArgs);
      state.turnToolCount = (state.turnToolCount || 0) + 1;
      state.lastActionLabel = desc.label;

      if (toolName === 'ask_question') {
        const questions = Array.isArray(toolArgs.questions) ? toolArgs.questions : [];
        const first = questions[0] && typeof questions[0] === 'object' ? questions[0] : null;
        const question = cleanText(first?.question || '等你确认下一步选择', 64);
        const optCount = Array.isArray(first?.options) ? first.options.length : 0;
        const line = `等你做选择：${question}${optCount > 0 ? `（${optCount} 个选项）` : ''}`;
        state.awaitingChoice = true;
        state.choiceQuestion = line;
        // The question is the one piece of tool content the user must act on, so it rides along
        // and the cat says it. Everything else about a tool call stays silent.
        await postJson('/task-event', taskEvent({ state: 'needs_input', summary: line, result: line }), token);
        return;
      }

      if (desc.risky) {
        const now = Date.now();
        if (now - (state.lastRiskyWarnAt || 0) >= RISKY_WARN_COOLDOWN_MS) {
          state.lastRiskyWarnAt = now;
          // Not a task state - nothing is waiting and nothing has failed - so this is the one
          // place a hook speaks directly. Alert priority, so it is not dropped behind a status
          // update, and rare enough that it does not compete with the model's own reports.
          await postJson('/control', {
            agent: AGENT_ID,
            priority: 'alert',
            say: `注意：即将执行高风险命令 ${desc.label}`,
            sayMs: 3600,
          }, token);
        }
      }
      return;
    }

    if (event === 'PostToolUse') {
      const toolCall = payload.toolCall && typeof payload.toolCall === 'object' ? payload.toolCall : {};
      const toolName = String(toolCall.name || '');
      const toolArgs = toolCall.args && typeof toolCall.args === 'object' ? toolCall.args : {};
      if (!toolName || isLingxiTool(toolName, toolArgs)) return;

      await ensureRegistered(state, token);
      const desc = describeTool(toolName, toolArgs);
      const toolError = cleanText(payload.error, 72);

      if (toolError) {
        state.hadToolFailure = true;
        if (toolName === 'ask_question') {
          state.awaitingChoice = false;
          state.choiceQuestion = '';
        }
        const failLine = `${desc.label} 失败：${toolError}`;
        await postJson('/task-event', taskEvent({
          kind: desc.kind,
          state: 'failed',
          summary: failLine,
          result: failLine,
        }), token);
        return;
      }

      if (toolName === 'ask_question') {
        state.awaitingChoice = false;
        state.choiceQuestion = '';
        await postJson('/task-event', taskEvent({ state: 'running', summary: '收到你的选择，继续推进' }), token);
      }
      // A tool that simply worked is not news. The turn's own ending says what it came to.
      return;
    }

    if (event === 'PostInvocation') {
      // A tool batch settled. Nothing to say: the turn's Stop reports how it ended, and a
      // progress event here would only ever be swallowed by the app while still competing with
      // the report the model writes itself.
      return;
    }

    if (event === 'Stop') {
      await ensureRegistered(state, token);
      state.awaitingChoice = false;
      state.choiceQuestion = '';

      const reason = String(payload.terminationReason || 'NO_TOOL_CALL');
      const stopError = cleanText(payload.error, 80);

      if (reason === 'ERROR' || stopError) {
        const failLine = stopError ? `本轮执行出错：${stopError}` : 'Antigravity 本轮执行遇到错误';
        await postJson('/task-event', taskEvent({ state: 'failed', summary: failLine, result: failLine }), token);
        return;
      }

      if (reason === 'USER_CANCELED') {
        await postJson('/task-event', taskEvent({ state: 'cancelled', summary: '本轮已中止' }), token);
        return;
      }

      if (
        reason === 'MAX_INVOCATIONS'
        || reason === 'MAX_FORCED_INVOCATIONS'
        || reason === 'MAX_TOKEN_BUDGET_EXCEEDED'
      ) {
        // The agent stopped at a cap and is waiting for the user to say whether to go on, so
        // this is a question, not a stall - and needs_input is what makes the cat say why.
        const blockLine = '本轮已达执行上限，等你指示是否继续';
        await postJson('/task-event', taskEvent({ state: 'needs_input', summary: blockLine, result: blockLine }), token);
        return;
      }

      const transcriptLine = readLastAssistantLine(payload.transcriptPath);
      const fallbackDone = state.lastActionLabel
        ? `本轮已完成（最后一步：${state.lastActionLabel}）`
        : '本轮已完成';
      await postJson('/task-event', taskEvent({
        state: 'completed',
        summary: '本轮回复结束',
        result: transcriptLine || fallbackDone,
      }), token);
    }
  } finally {
    saveState(sPath, convId, state);
  }
}

async function main() {
  const payload = await readStdin();
  await handleEvent(payload);
}

main()
  .catch(() => {})
  .finally(() => {
    process.stdout.write('{}\n');
    process.exit(0);
  });
