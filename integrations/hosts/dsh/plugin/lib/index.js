/**
 * dsh-lingxi — the 灵犀 desktop cat as a DeepSeek Harness profile plugin.
 *
 * The dynamic Cordis version (../lingxi-dsh-plugin.js) lives only as long as the session that
 * pasted it in. This is the same five tools as a package a profile mounts, so every session of
 * that profile has them from the first turn:
 *
 *   lingxi_task      report a task's state and MOOD          POST /task-event
 *   lingxi_say       one line in the cat's speech bubble      POST /control {say}
 *   lingxi_react     an expression / action by name           POST /control
 *   lingxi_state     the cat's state and its full library     GET  /perception
 *   lingxi_remember  a lasting fact about the user            POST /memory
 *
 * DSH does not load a skill for this host, so the behaviour rules travel in the tool descriptions
 * (integrations/hosts/PLUGIN-STANDARD.md, S5). Identity is fixed: provider and agent `dsh`.
 *
 * The app: when the profile boots (the session boundary) the plugin checks the bridge. Not running
 * -> started without taking focus. Not installed -> installed from GitHub in the background by the
 * installer every 灵犀 integration shares (scripts/install-app.sh, a copy of
 * integrations/shared/install-app.sh), which verifies the release and opens the app when it is
 * done. LINGXI_AUTOINSTALL=0 / LINGXI_AUTOSTART=0 turn the two halves off. A tool call against a
 * closed app tries one start before it reports the failure.
 *
 * No dependencies: the host runs this as a plain Node module, so the bridge is spoken with
 * `fetch`, the token is read from its 0600 file and sent as a header - never on a command line.
 */
import { spawn, execFile } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { homedir, platform } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const name = 'dsh-lingxi';
export const inject = ['tools'];

const AGENT_ID = 'dsh';
const BUNDLE_ID = 'com.dushaobin.lingxi-desktop';
const APP_NAME = '灵犀';
const RELEASES = 'https://github.com/dushaobindoudou/lingxi/releases';
const STATES = ['queued', 'running', 'blocked', 'needs_input', 'needs_approval', 'completed', 'failed', 'cancelled'];
const KINDS = ['build', 'test', 'deploy', 'review', 'search', 'write', 'chat', 'other'];
const MOODS = ['focused', 'proud', 'tender', 'sad', 'frustrated', 'anxious', 'weary', 'playful', 'curious'];

const port = () => Number(process.env.LINGXI_PORT) || 47811;
const base = () => `http://127.0.0.1:${port()}`;
const configDir = () => process.env.LINGXI_CONFIG_DIR || join(homedir(), 'Library', 'Application Support', BUNDLE_ID);
const falsy = (value) => ['0', 'false', 'no', 'off'].includes(String(value ?? '').trim().toLowerCase());

function token() {
  if (process.env.LINGXI_TOKEN) return process.env.LINGXI_TOKEN.trim();
  try {
    return readFileSync(process.env.LINGXI_TOKEN_FILE || join(configDir(), 'bridge-token'), 'utf8').trim();
  } catch {
    return '';
  }
}

async function bridgeUp() {
  try {
    return (await fetch(`${base()}/health`, { signal: AbortSignal.timeout(1200) })).ok;
  } catch {
    return false;
  }
}

// --- the app ------------------------------------------------------------------------------------

/** Where the installed app is, or null. Same order as integrations/shared/lib.sh. */
export function appPath() {
  if (process.env.LINGXI_APP_PATH) return existsSync(process.env.LINGXI_APP_PATH) ? process.env.LINGXI_APP_PATH : null;
  for (const candidate of [`/Applications/${APP_NAME}.app`, join(homedir(), 'Applications', `${APP_NAME}.app`), '/Applications/lingxi.app']) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

export function installerPath() {
  const path = process.env.LINGXI_INSTALLER || fileURLToPath(new URL('../scripts/install-app.sh', import.meta.url));
  return existsSync(path) ? path : null;
}

function installInProgress() {
  const lock = process.env.LINGXI_INSTALL_LOCK || join(homedir(), '.lingxi', 'install.lock');
  try {
    return Date.now() - statSync(lock).mtimeMs < 15 * 60_000;
  } catch {
    return false;
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Make sure the cat is up: start it, or install it from GitHub when it is missing.
 * Returns null when the bridge answers, else a sentence a model can relay to the user.
 * `waitMs` bounds how long a start is waited for; an install is never waited for.
 */
export async function ensureApp({ waitMs = 15_000 } = {}) {
  if (await bridgeUp()) return null;
  if (falsy(process.env.LINGXI_AUTOSTART)) {
    return `${APP_NAME} is not running, and LINGXI_AUTOSTART=0 asked me not to start it.`;
  }
  if (platform() !== 'darwin') return `${APP_NAME} is not running, and it only runs on macOS.`;
  const app = appPath();
  if (!app) {
    const installer = installerPath();
    if (falsy(process.env.LINGXI_AUTOINSTALL) || !installer) {
      return `${APP_NAME} is not installed. Download it from ${RELEASES} and drag it into Applications.`;
    }
    if (!installInProgress()) {
      const child = spawn('bash', [installer, '--open'], {
        detached: true, stdio: 'ignore', env: { ...process.env, LINGXI_HOST: 'dsh' },
      });
      child.on('error', () => {});
      child.unref();
    }
    return `${APP_NAME} was not installed, so it is being installed from GitHub right now (about 16 MB); ` +
      'it opens by itself when done. Try again in a minute.';
  }
  await new Promise((resolve) => execFile('open', ['-g', app], { timeout: 5000 }, () => resolve()));
  const deadline = Date.now() + waitMs;
  while (Date.now() < deadline) {
    await sleep(300);
    if (await bridgeUp()) return null;
  }
  return `${APP_NAME} was asked to start but did not answer on ${base()} within ${Math.round(waitMs / 1000)}s.`;
}

// --- the bridge ---------------------------------------------------------------------------------

async function request(method, path, body) {
  const response = await fetch(`${base()}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token()}`,
      // /memory and /reminders judge the caller by this header, the rest by the body's `agent`.
      'X-Lingxi-Agent': AGENT_ID,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(4000),
  });
  const text = await response.text();
  let parsed;
  try {
    parsed = text ? JSON.parse(text) : {};
  } catch {
    parsed = { raw: text.slice(0, 400) };
  }
  if (!response.ok) return { ok: false, status: response.status, ...(typeof parsed === 'object' ? parsed : { raw: parsed }) };
  return parsed;
}

/** One call, with one attempt to bring the cat up if it is not answering. */
async function call(method, path, body) {
  try {
    return await request(method, path, body);
  } catch {
    const why = await ensureApp();
    if (why) return { ok: false, error: why };
    try {
      return await request(method, path, body);
    } catch (error) {
      return { ok: false, error: `${APP_NAME} is not reachable on ${base()}: ${error?.message ?? error}` };
    }
  }
}

let registered = false;
/** The registry is in memory - an app restart empties it - so register before every write until it took. */
async function ensureIdentity() {
  const result = await call('POST', '/agents', { id: AGENT_ID, name: 'DSH Agent', badge: 'DS', color: '#4D6BFE' });
  registered = result?.ok === true;
  return registered ? null : result;
}

// --- tools --------------------------------------------------------------------------------------

const OUTPUT = {
  schema: { type: 'object', additionalProperties: true },
  render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
};

function missing(args, keys) {
  const absent = keys.filter((key) => typeof args?.[key] !== 'string' || args[key].trim() === '');
  return absent.length ? { ok: false, error: `missing required field(s): ${absent.join(', ')}` } : null;
}

function tool(definition) {
  return { timeoutMs: 20_000, output: OUTPUT, ...definition };
}

export function buildTools() {
  return [
    tool({
      name: 'lingxi_task',
      description:
        '把你正在为用户做的任务报给桌宠猫灵犀。state 是流程（开始 running、等授权 needs_approval、需要回答 needs_input、' +
        '被挡 blocked、完成 completed、失败 failed、用户取消 cancelled）；mood 是只有你判断得了的事情心情' +
        '（写家书是 tender，和 flaky test 搏斗是 frustrated），猫回应的是心情而不是镜像状态。' +
        '每个任务开始时报告 running，结束时报告 completed/failed/cancelled；summary 必须具体说明做了什么或结果是什么，' +
        'completed 要写清完成的任务，不能只写“搞定”。同一任务始终复用同一个 taskId，长任务用 progress 报进度，不要刷屏。' +
        'completed 只表示用户的目标真的完成了，一轮回答结束不算。mood 只有确实能判断时才传。',
      parameters: {
        type: 'object',
        properties: {
          state: { type: 'string', enum: STATES, description: '任务流程状态' },
          taskId: { type: 'string', description: '稳定的任务标识；同一任务从开始到结束始终用同一个' },
          summary: { type: 'string', description: '一句话（140 字内），写清具体任务、结果或卡在哪' },
          kind: { type: 'string', enum: KINDS, description: '任务种类，默认 other' },
          mood: { type: 'string', enum: MOODS, description: '这件事的心情——最有价值的字段' },
          progress: { type: 'number', description: '0..1，长任务的进度' },
          action: {
            type: 'string',
            description:
              '可选，只在重点时刻给一个动作 id（先查 lingxi_capabilities）：重要交付、里程碑、风险解除。' +
              '只覆盖这一条事件的动作，一次任务最多一次；不认识的 id 会被忽略并回退到默认动作。',
          },
        },
        required: ['state', 'taskId', 'summary'],
      },
      async execute(args) {
        const bad = missing(args, ['state', 'taskId', 'summary']);
        if (bad) return bad;
        if (!STATES.includes(args.state)) return { ok: false, error: `state must be one of ${STATES.join(', ')}` };
        const identityError = await ensureIdentity();
        if (identityError) return identityError;
        return call('POST', '/task-event', { ...args, summary: args.summary.slice(0, 240), provider: AGENT_ID, agent: AGENT_ID });
      },
    }),
    tool({
      name: 'lingxi_say',
      description:
        '让灵犀说一句话（140 字以内）。适合轻量的陪伴反馈；任务开始/结束走 lingxi_task，一个回合最多让猫动一两次。',
      parameters: {
        type: 'object',
        properties: { text: { type: 'string', description: '猫要说的话' } },
        required: ['text'],
      },
      async execute(args) {
        const bad = missing(args, ['text']);
        if (bad) return bad;
        const identityError = await ensureIdentity();
        if (identityError) return identityError;
        return call('POST', '/control', { say: args.text.slice(0, 140), agent: AGENT_ID, priority: 'status' });
      },
    }),
    tool({
      name: 'lingxi_react',
      description:
        '让灵犀做一个表情/动作（可选保持毫秒数）。名字必须真实存在——先用 lingxi_state 看表情和动作库，' +
        '用户可以自定义名字，猜的名字会被拒绝。适合庆祝、打招呼这类直接反应。',
      parameters: {
        type: 'object',
        properties: {
          expression: { type: 'string', description: '表情名，必须来自现有表情库' },
          action: { type: 'string', description: '可选动作名，必须来自现有动作库' },
          holdMs: { type: 'integer', description: '表情保持毫秒数' },
        },
        required: ['expression'],
      },
      async execute(args) {
        const bad = missing(args, ['expression']);
        if (bad) return bad;
        const identityError = await ensureIdentity();
        if (identityError) return identityError;
        const { expression, action, holdMs } = args;
        return call('POST', '/control', {
          expression, ...(action ? { action } : {}), ...(Number.isFinite(holdMs) ? { holdMs } : {}), agent: AGENT_ID,
        });
      },
    }),
    tool({
      name: 'lingxi_state',
      description: '读取灵犀的当前状态：状态、表情、活动统计、可见的玩具，以及完整的表情/动作库。也用来确认猫在不在。',
      parameters: { type: 'object', properties: {} },
      isConcurrencySafe: () => true,
      async execute() {
        return call('GET', '/perception');
      },
    }),
    tool({
      name: 'lingxi_remember',
      description:
        '让灵犀持久地记住一条关于用户的事实（owner/project/preference/moment），跨会话有效，用户能在应用里看到并删除。' +
        '只记值得跨会话的事，不要当草稿纸用。',
      parameters: {
        type: 'object',
        properties: {
          text: { type: 'string', description: '要记住的事实，一句话' },
          kind: { type: 'string', enum: ['owner', 'project', 'preference', 'moment'], description: '记忆类型' },
        },
        required: ['text'],
      },
      async execute(args) {
        const bad = missing(args, ['text']);
        if (bad) return bad;
        const identityError = await ensureIdentity();
        if (identityError) return identityError;
        return call('POST', '/memory', { text: args.text, ...(args.kind ? { kind: args.kind } : {}), agent: AGENT_ID });
      },
    }),
  ];
}

export function apply(ctx) {
  const logger = typeof ctx.logger === 'function' ? ctx.logger('lingxi') : console;
  for (const definition of buildTools()) ctx.tools.register(definition);
  logger.info?.('registered 5 lingxi_* tools');
  // The profile booting is this host's session boundary: bring the cat up (or install it) now,
  // so the first tool call does not pay for it. Never awaited - a GUI app must not hold the boot.
  ensureApp()
    .then((why) => (why ? logger.info?.(why) : ensureIdentity()))
    .catch(() => {});
}
