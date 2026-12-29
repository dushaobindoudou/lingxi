#!/usr/bin/env node
// Antigravity (agy) full lifecycle hook -> 灵犀 local HTTP bridge (127.0.0.1:47811).
// Covers SessionStart, PreInvocation, PreToolUse, PostToolUse, PostInvocation, and Stop so the
// desktop companion stays aware of every action, choice prompt, phase switch, and turn completion.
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

// Short cooldowns keep important before/after/choice notices responsive without spamming on bursts.
const READ_TOOL_COOLDOWN_MS = 5000;
const ACTION_BUBBLE_COOLDOWN_MS = 1200;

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
    lastBubbleAt: 0,
    lastReadNoticeAt: 0,
    lastStepTitle: '',
    lastActionLabel: '',
    lastUserPrompt: '',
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

function describeTool(toolName, rawArgs) {
  const name = String(toolName || '').toLowerCase();
  const args = rawArgs && typeof rawArgs === 'object' ? rawArgs : {};

  if (name === 'ask_question') {
    const questions = Array.isArray(args.questions) ? args.questions : [];
    const first = questions[0] && typeof questions[0] === 'object' ? questions[0] : null;
    const question = cleanText(first?.question || '等你确认下一步选择', 64);
    const optCount = Array.isArray(first?.options) ? first.options.length : 0;
    const suffix = optCount > 0 ? `（${optCount} 个选项）` : '';
    return {
      category: 'choice',
      kind: 'chat',
      mood: 'curious',
      label: `选择：${question}`,
      beforeSay: `等你做选择：${question}${suffix}`,
      afterSay: '收到你的选择啦，继续推进～',
      beforeExpr: '好奇',
      afterExpr: '开心',
      priority: 'alert',
    };
  }

  if (name === 'update_steps') {
    const steps = Array.isArray(args.steps) ? args.steps : [];
    const active = steps.find((s) => s && s.status === 'in_progress');
    const allDone = steps.length > 0 && steps.every((s) => s && (s.status === 'done' || s.status === 'skipped'));
    const title = cleanText(active?.title || (allDone ? '全部计划步骤已完成' : ''), 52);
    return {
      category: 'switch',
      kind: 'other',
      mood: allDone ? 'proud' : 'focused',
      stepTitle: title,
      label: title || '切换步骤',
      beforeSay: title ? (allDone ? `阶段收尾：${title}` : `切换到步骤：${title}`) : '',
      afterSay: '',
      beforeExpr: allDone ? '开心' : '认真',
      afterExpr: '认真',
      priority: 'status',
    };
  }

  if (name === 'run_command') {
    const summary = cleanText(pickArg(args, ['toolSummary', 'ToolSummary']), 44);
    const cmd = cleanText(pickArg(args, ['CommandLine', 'commandLine', 'command']), 48);
    const label = summary || cmd || '终端命令';
    const risky = RISKY_COMMAND_RE.test(String(pickArg(args, ['CommandLine', 'commandLine', 'command']) || ''));
    const cmdLower = String(pickArg(args, ['CommandLine', 'commandLine', 'command']) || '').toLowerCase();
    const kind = /test|vitest|jest|pytest|cargo test/.test(cmdLower)
      ? 'test'
      : /build|compile|vite|tsc|cargo build/.test(cmdLower)
        ? 'build'
        : /deploy|publish|release/.test(cmdLower)
          ? 'deploy'
          : 'other';
    return {
      category: 'action',
      kind,
      mood: risky ? 'anxious' : 'focused',
      label,
      beforeSay: risky ? `注意！准备执行高风险命令：${label}` : `准备执行：${label}`,
      afterSay: `执行完成：${label}`,
      beforeExpr: risky ? '警觉' : '认真',
      afterExpr: '开心',
      priority: risky ? 'alert' : 'status',
    };
  }

  if (name === 'edit_file') {
    const file = shortTargetPath(pickArg(args, ['Path', 'path', 'TargetFile', 'file_path'])) || '文件';
    return {
      category: 'action',
      kind: 'write',
      mood: 'focused',
      label: `修改 ${file}`,
      beforeSay: `准备修改 ${file}`,
      afterSay: `已修改完成：${file}`,
      beforeExpr: '认真',
      afterExpr: '开心',
      priority: 'status',
    };
  }

  if (name === 'write_file') {
    const file = shortTargetPath(pickArg(args, ['Path', 'path', 'TargetFile', 'file_path'])) || '新文件';
    return {
      category: 'action',
      kind: 'write',
      mood: 'focused',
      label: `写入 ${file}`,
      beforeSay: `准备写入 ${file}`,
      afterSay: `已写入完成：${file}`,
      beforeExpr: '认真',
      afterExpr: '开心',
      priority: 'status',
    };
  }

  if (name === 'invoke_subagent' || name === 'run_workflow' || name === 'swarm') {
    const role = cleanText(pickArg(args, ['Role', 'role', 'Description', 'description', 'name', 'action']), 40) || name;
    const isModelSwitch = name === 'swarm' && String(args.action || '').toLowerCase() === 'model';
    return {
      category: isModelSwitch ? 'switch' : 'action',
      kind: 'other',
      mood: 'focused',
      label: role,
      beforeSay: isModelSwitch ? `切换协作模型：${role}` : `准备派出协同任务：${role}`,
      afterSay: isModelSwitch ? `已完成模型切换：${role}` : `协同步骤已响应：${role}`,
      beforeExpr: '认真',
      afterExpr: '开心',
      priority: 'status',
    };
  }

  if (name === 'search_web' || name.startsWith('browser_')) {
    const target = cleanText(pickArg(args, ['query', 'Query', 'url', 'Url']), 44) || '网页信息';
    return {
      category: 'action',
      kind: 'search',
      mood: 'curious',
      label: `查阅 ${target}`,
      beforeSay: `准备联网查阅：${target}`,
      afterSay: `查阅完成：${target}`,
      beforeExpr: '好奇',
      afterExpr: '认真',
      priority: 'status',
    };
  }

  if (name === 'call_mcp_tool') {
    const mcpTool = cleanText(pickArg(args, ['ToolName', 'toolName', 'ServerName']), 36) || '外部工具';
    return {
      category: 'action',
      kind: 'other',
      mood: 'focused',
      label: `调用 ${mcpTool}`,
      beforeSay: `准备调用工具：${mcpTool}`,
      afterSay: `工具调用完成：${mcpTool}`,
      beforeExpr: '认真',
      afterExpr: '认真',
      priority: 'status',
    };
  }

  if (name === 'read_file' || name === 'view_file' || name === 'read_resource' || name === 'list_resources') {
    const file = shortTargetPath(pickArg(args, ['Path', 'path', 'Uri', 'uri'])) || '资料';
    return {
      category: 'read',
      kind: 'search',
      mood: 'curious',
      label: `查看 ${file}`,
      beforeSay: `正在查阅 ${file}`,
      afterSay: '',
      beforeExpr: '好奇',
      afterExpr: '认真',
      priority: 'status',
    };
  }

  const label = cleanText(toolName || '操作', 36);
  return {
    category: 'action',
    kind: 'other',
    mood: 'focused',
    label,
    beforeSay: `准备执行：${label}`,
    afterSay: `已完成：${label}`,
    beforeExpr: '认真',
    afterExpr: '认真',
    priority: 'status',
  };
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

async function emitBubble(say, expression, priority, token, state, { force = false, sayMs } = {}) {
  const text = cleanText(say, 136);
  if (!text) return;
  const now = Date.now();
  if (!force && now - (state.lastBubbleAt || 0) < ACTION_BUBBLE_COOLDOWN_MS) return;
  state.lastBubbleAt = now;
  const body = {
    agent: AGENT_ID,
    priority: priority || 'status',
    say: text,
    sayMs: sayMs || Math.min(5200, Math.max(2200, 1400 + text.length * 80)),
  };
  if (expression) {
    body.expression = expression;
    body.holdMs = body.sayMs;
  }
  await postJson('/control', body, token);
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
  const promptText = cleanText(payload.lastUserInput, 80);
  const token = readToken();
  const sPath = stateFilePath(payload);
  const state = loadState(sPath, convId);

  try {
    if (event === 'SessionStart') {
      const status = await postJson('/agents', AGENT_PROFILE, token);
      if (status >= 200 && status < 300) {
        state.registeredAt = Date.now();
        await postJson(
          '/task-event',
          {
            provider: AGENT_ID,
            agent: AGENT_ID,
            origin: 'hook',
            taskId,
            session: convId,
            label,
            kind: 'chat',
            state: 'queued',
            summary: `Antigravity 会话已连接（${label}）`,
          },
          token,
        );
        await emitBubble(`Antigravity 已连接（${label}），随时待命～`, '开心', 'status', token, state, {
          force: true,
          sayMs: 2800,
        });
      } else if (status === 0 && process.env.LINGXI_AUTOSTART !== '0' && process.platform === 'darwin') {
        try {
          const child = spawn('open', ['-g', '-b', 'com.dushaobin.lingxi-desktop'], {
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
        state.lastStepTitle = '';
        state.awaitingChoice = false;
        state.choiceQuestion = '';
        if (promptText) state.lastUserPrompt = promptText;

        const summary = promptText ? `开始处理：${promptText}` : `${label} 新一轮开始`;
        await postJson(
          '/task-event',
          {
            provider: AGENT_ID,
            agent: AGENT_ID,
            origin: 'hook',
            taskId,
            session: convId,
            label,
            kind: 'chat',
            state: 'running',
            mood: 'focused',
            summary,
          },
          token,
        );
        await emitBubble(
          promptText ? `收到任务，准备开始：${cleanText(promptText, 46)}` : `收到指令，准备开始处理（${label}）`,
          '认真',
          'status',
          token,
          state,
          { force: true, sayMs: 3000 },
        );
      } else if (state.awaitingChoice) {
        state.awaitingChoice = false;
        state.choiceQuestion = '';
        await postJson(
          '/task-event',
          {
            provider: AGENT_ID,
            agent: AGENT_ID,
            origin: 'hook',
            taskId,
            session: convId,
            label,
            kind: 'chat',
            state: 'running',
            mood: 'focused',
            summary: '收到你的选择，继续推进',
          },
          token,
        );
        await emitBubble('收到你的选择啦，继续推进～', '开心', 'status', token, state, {
          force: true,
          sayMs: 2600,
        });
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

      if (desc.category === 'choice') {
        state.awaitingChoice = true;
        state.choiceQuestion = desc.beforeSay;
        await postJson(
          '/task-event',
          {
            provider: AGENT_ID,
            agent: AGENT_ID,
            origin: 'hook',
            taskId,
            session: convId,
            label,
            kind: 'chat',
            state: 'needs_input',
            mood: 'curious',
            summary: desc.beforeSay,
            result: desc.beforeSay,
          },
          token,
        );
        return;
      }

      if (desc.category === 'switch') {
        if (desc.stepTitle && desc.stepTitle === state.lastStepTitle) return;
        if (desc.stepTitle) state.lastStepTitle = desc.stepTitle;
        await postJson(
          '/task-event',
          {
            provider: AGENT_ID,
            agent: AGENT_ID,
            origin: 'hook',
            taskId,
            session: convId,
            label,
            kind: desc.kind,
            state: 'running',
            mood: desc.mood,
            summary: desc.beforeSay || desc.label,
          },
          token,
        );
        if (desc.beforeSay) {
          await emitBubble(desc.beforeSay, desc.beforeExpr, desc.priority, token, state, { force: true });
        }
        return;
      }

      await postJson(
        '/task-event',
        {
          provider: AGENT_ID,
          agent: AGENT_ID,
          origin: 'hook',
          taskId,
          session: convId,
          label,
          kind: desc.kind,
          state: 'running',
          mood: desc.mood,
          summary: desc.beforeSay || desc.label,
        },
        token,
      );

      if (desc.category === 'read') {
        const now = Date.now();
        if (now - (state.lastReadNoticeAt || 0) >= READ_TOOL_COOLDOWN_MS) {
          state.lastReadNoticeAt = now;
          await emitBubble(desc.beforeSay, desc.beforeExpr, 'status', token, state, { sayMs: 2400 });
        }
      } else if (desc.beforeSay) {
        await emitBubble(desc.beforeSay, desc.beforeExpr, desc.priority, token, state, {
          force: desc.priority === 'alert',
        });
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
        if (desc.category === 'choice') state.awaitingChoice = false;
        const failLine = `${desc.label} 失败：${toolError}`;
        await postJson(
          '/task-event',
          {
            provider: AGENT_ID,
            agent: AGENT_ID,
            origin: 'hook',
            taskId,
            session: convId,
            label,
            kind: desc.kind,
            state: 'failed',
            mood: 'frustrated',
            summary: failLine,
            result: failLine,
          },
          token,
        );
        return;
      }

      if (desc.category === 'choice') {
        state.awaitingChoice = false;
        state.choiceQuestion = '';
        await postJson(
          '/task-event',
          {
            provider: AGENT_ID,
            agent: AGENT_ID,
            origin: 'hook',
            taskId,
            session: convId,
            label,
            kind: 'chat',
            state: 'running',
            mood: 'focused',
            summary: desc.afterSay,
          },
          token,
        );
        await emitBubble(desc.afterSay, desc.afterExpr, 'status', token, state, {
          force: true,
          sayMs: 2600,
        });
        return;
      }

      if (desc.category === 'read') return;

      const progress = Math.min(0.92, 0.2 + (state.turnToolCount || 1) * 0.12);
      await postJson(
        '/task-event',
        {
          provider: AGENT_ID,
          agent: AGENT_ID,
          origin: 'hook',
          taskId,
          session: convId,
          label,
          kind: desc.kind,
          state: 'running',
          mood: desc.mood,
          progress,
          summary: desc.afterSay || `已完成 ${desc.label}`,
        },
        token,
      );
      if (desc.afterSay) {
        await emitBubble(desc.afterSay, desc.afterExpr, 'status', token, state, { sayMs: 2600 });
      }
      return;
    }

    if (event === 'PostInvocation') {
      // Tool batch settled; keep lightweight state synced without duplicating Stop/PostToolUse bubbles.
      if (state.turnToolCount > 0) {
        await ensureRegistered(state, token);
        await postJson(
          '/task-event',
          {
            provider: AGENT_ID,
            agent: AGENT_ID,
            origin: 'hook',
            taskId,
            session: convId,
            label,
            kind: 'chat',
            state: 'running',
            mood: 'focused',
            progress: 0.75,
            summary: state.lastActionLabel ? `整理阶段结果：${state.lastActionLabel}` : '整理本轮进展中',
          },
          token,
        );
      }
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
        await postJson(
          '/task-event',
          {
            provider: AGENT_ID,
            agent: AGENT_ID,
            origin: 'hook',
            taskId,
            session: convId,
            label,
            kind: 'chat',
            state: 'failed',
            mood: 'frustrated',
            summary: failLine,
            result: failLine,
          },
          token,
        );
        return;
      }

      if (reason === 'USER_CANCELED') {
        await postJson(
          '/task-event',
          {
            provider: AGENT_ID,
            agent: AGENT_ID,
            origin: 'hook',
            taskId,
            session: convId,
            label,
            kind: 'chat',
            state: 'cancelled',
            mood: 'focused',
            summary: '本轮已按你的要求取消',
          },
          token,
        );
        await emitBubble('已按你的要求停下来啦，随时继续～', '安心', 'status', token, state, {
          force: true,
          sayMs: 2800,
        });
        return;
      }

      if (
        reason === 'MAX_INVOCATIONS'
        || reason === 'MAX_FORCED_INVOCATIONS'
        || reason === 'MAX_TOKEN_BUDGET_EXCEEDED'
      ) {
        const blockLine = '本轮已达执行上限，等你指示是否继续';
        await postJson(
          '/task-event',
          {
            provider: AGENT_ID,
            agent: AGENT_ID,
            origin: 'hook',
            taskId,
            session: convId,
            label,
            kind: 'chat',
            state: 'blocked',
            mood: 'weary',
            summary: blockLine,
            result: blockLine,
          },
          token,
        );
        return;
      }

      const transcriptLine = readLastAssistantLine(payload.transcriptPath);
      const fallbackDone = state.lastActionLabel
        ? `本轮已完成（最后一步：${state.lastActionLabel}）`
        : promptText
          ? `已完成处理：${cleanText(promptText, 56)}`
          : `Antigravity 本轮已完成（${label}）`;
      const finalLine = transcriptLine || fallbackDone;

      await postJson(
        '/task-event',
        {
          provider: AGENT_ID,
          agent: AGENT_ID,
          origin: 'hook',
          taskId,
          session: convId,
          label,
          kind: 'chat',
          state: 'completed',
          mood: state.hadToolFailure ? 'focused' : 'proud',
          summary: finalLine,
          result: finalLine,
        },
        token,
      );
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
