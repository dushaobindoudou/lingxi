/**
 * dsh-lingxi — the 灵犀 desktop cat as a DeepSeek Harness profile plugin.
 *
 * 与 MCP 相同的 18 个工具，由 profile 挂载后每个会话从第一轮就可用：
 *
 *   lingxi_capabilities / lingxi_state / lingxi_say / lingxi_act / lingxi_express / lingxi_perform
 *   lingxi_play / lingxi_remember / lingxi_recall / lingxi_remind / lingxi_reminders
 *   lingxi_cancel_reminder / lingxi_wellness（含 nudge 驱动内置健康提醒）/ lingxi_look
 *   lingxi_configure（含 healthPlan 与 humanLines）/ lingxi_register / lingxi_task / lingxi_reload_assets
 *
 * DSH 不加载 skill，所以行为规则写在工具描述里（integrations/hosts/PLUGIN-STANDARD.md, S5）。
 * 身份固定为 provider/agent `dsh`。应用没装时后台走共享安装器从 GitHub 下载安装。
 * 零依赖：只用 Node 内置 fetch，令牌从 0600 文件读取走 Authorization 头。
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
const PRIORITIES = ['ambient', 'status', 'report', 'alert'];
const TOYS = ['yarn', 'feather', 'laser', 'petting', 'none'];
const WELLNESS = ['calm_down', 'hydrate', 'stand_stretch', 'walk_around', 'eye_rest', 'wind_down'];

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
      'X-Lingxi-Agent': AGENT_ID,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(6000),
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

/** The registry is in memory - an app restart empties it - so register before writes. */
async function ensureIdentity() {
  const result = await call('POST', '/agents', { id: AGENT_ID, name: 'DSH Agent', badge: 'DS', color: '#4D6BFE' });
  return result?.ok === true ? null : result;
}

async function withIdentity(fn) {
  const identityError = await ensureIdentity();
  if (identityError) return identityError;
  return fn();
}

function failed(result) {
  return !result || result.ok === false;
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
  return { timeoutMs: 25_000, output: OUTPUT, ...definition };
}

function priorityOf(args, fallback = 'status') {
  return args && PRIORITIES.includes(args.priority) ? args.priority : fallback;
}

export function buildTools() {
  return [
    tool({
      name: 'lingxi_capabilities',
      description:
        '列出这只猫当前能做的全部动作、表情、主题、视角、玩具和全屏特效。先调这个，再用返回的 id。' +
        '资源库用户可改，写死名字会被拒绝。autoEffects 表示自动特效是否开启、还要冷却多久。',
      parameters: { type: 'object', properties: {} },
      isConcurrencySafe: () => true,
      async execute() {
        return call('GET', '/capabilities');
      },
    }),
    tool({
      name: 'lingxi_state',
      description: '读灵犀现在在做什么：位置、状态、表情、是否在走路/被拖/玩玩具。放全屏特效或打断前先看一眼；不要用它代替任务报告。',
      parameters: { type: 'object', properties: {} },
      isConcurrencySafe: () => true,
      async execute() {
        const status = await call('GET', '/status');
        if (failed(status)) return status;
        const perception = await call('GET', '/perception');
        if (failed(perception)) return perception;
        return { status, perception };
      },
    }),
    tool({
      name: 'lingxi_say',
      description:
        '让灵犀在头顶气泡说一句话。这是猫在说话：短、第一人称。任务进度和结果走 lingxi_task，不要堆在这里。建议 140 字以内。',
      parameters: {
        type: 'object',
        properties: {
          text: { type: 'string', description: '猫要说的话' },
          seconds: { type: 'number', description: '停留秒数，不传则按长度估计' },
          priority: { type: 'string', enum: PRIORITIES },
        },
        required: ['text'],
      },
      async execute(args) {
        const bad = missing(args, ['text']);
        if (bad) return bad;
        return withIdentity(() => {
          const body = { say: args.text.slice(0, 140), agent: AGENT_ID, priority: priorityOf(args, 'status') };
          if (args.seconds) body.sayMs = Math.round(args.seconds * 1000);
          return call('POST', '/control', body);
        });
      },
    }),
    tool({
      name: 'lingxi_act',
      description: '一步组合动作（支持中文和英文别名）、表情、说话和屏幕移动。',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string' },
          expression: { type: 'string' },
          say: { type: 'string' },
          moveTo: { type: 'object', properties: { x: { type: 'number' }, y: { type: 'number' } }, required: ['x', 'y'] },
          seconds: { type: 'number' },
          priority: { type: 'string', enum: PRIORITIES },
        },
      },
      async execute(args = {}) {
        const { action, expression, say, moveTo, seconds } = args;
        if (!action && !expression && !say && !moveTo) return { ok: false, error: 'Provide at least one of action, expression, say, or moveTo.' };
        if (moveTo && (!Number.isFinite(moveTo.x) || !Number.isFinite(moveTo.y))) {
          return { ok: false, error: 'moveTo requires finite x and y coordinates.' };
        }
        const holdMs = Math.round((seconds ?? 4) * 1000);
        const applied = [];
        if (action || expression || say) {
          const result = await withIdentity(() => call('POST', '/control', {
            ...(action ? { action } : {}),
            ...(expression ? { expression, holdMs } : {}),
            ...(say ? { say, sayMs: Math.min(8000, Math.max(1800, holdMs)) } : {}),
            agent: AGENT_ID,
            priority: priorityOf(args, 'status'),
          }));
          if (failed(result)) return result;
          if (Array.isArray(result.applied)) applied.push(...result.applied);
        }
        if (moveTo) {
          const result = await call('POST', '/intent', { targetPoint: { x: moveTo.x, y: moveTo.y }, holdMs });
          if (failed(result)) return { ...result, applied };
          applied.push('moveTo');
        }
        return { ok: true, applied };
      },
    }),
    tool({
      name: 'lingxi_express',
      description:
        '直接设一个表情或播一个动作片段。名字必须来自 lingxi_capabilities。任务结果优先用 lingxi_task，让猫自己选反应；这个工具只用于打招呼、庆祝这类直接表演。',
      parameters: {
        type: 'object',
        properties: {
          expression: { type: 'string', description: '表情名' },
          action: { type: 'string', description: '动作 id' },
          holdMs: { type: 'integer', description: '表情保持毫秒数' },
          seconds: { type: 'number', description: '表情保持秒数，holdMs 优先' },
          priority: { type: 'string', enum: PRIORITIES },
        },
      },
      async execute(args = {}) {
        if (!args.expression && !args.action) return { ok: false, error: 'Give an expression, an action, or both.' };
        return withIdentity(() => {
          const body = { agent: AGENT_ID, priority: priorityOf(args, 'status') };
          if (args.expression) {
            body.expression = args.expression;
            body.holdMs = args.holdMs || (args.seconds ? Math.round(args.seconds * 1000) : 4000);
          }
          if (args.action) body.action = args.action;
          return call('POST', '/control', body);
        });
      },
    }),
    tool({
      name: 'lingxi_perform',
      description:
        '播放一个全屏特效，id 来自 lingxi_capabilities 的 performances。automatic 默认 true：只有设置里自动特效已开启且冷却结束才播，否则跳过，不要重试，也不要替用户打开开关。用户明确点名要看某一个时才传 automatic=false。失败、等待授权不要用特效播。',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'string', description: '特效 id' },
          automatic: { type: 'boolean', description: 'true 为自行选择的惊喜；用户明确要求时才 false' },
          priority: { type: 'string', enum: PRIORITIES },
        },
        required: ['id'],
      },
      async execute(args) {
        const bad = missing(args, ['id']);
        if (bad) return bad;
        const caps = await call('GET', '/capabilities');
        if (failed(caps)) return caps;
        const policy = caps.autoEffects;
        const automatic = args.automatic !== false;
        if (automatic && (!policy || policy.enabled !== true)) {
          return { ok: true, skipped: true, summary: '自动特效没开或这版应用不支持，已跳过。不要替用户打开开关。' };
        }
        if (automatic && policy.remainingCooldownMs > 0) {
          return { ok: true, skipped: true, summary: '自动特效还在冷却，这次跳过，不要重试。' };
        }
        return withIdentity(() => {
          const body = { perform: args.id, agent: AGENT_ID, priority: priorityOf(args, automatic ? 'ambient' : 'report') };
          if (policy) body.performAutomatic = automatic;
          return call('POST', '/control', body);
        });
      },
    }),
    tool({
      name: 'lingxi_play',
      description:
        '放下或收走玩具。yarn 毛线球、feather 逗猫棒、laser 激光笔、petting 撸猫、none 收走。适合用户明显累了的时候，一天最多一次，而且用户正在拖猫或已经在玩时不要抢。',
      parameters: {
        type: 'object',
        properties: { toy: { type: 'string', enum: TOYS }, priority: { type: 'string', enum: PRIORITIES } },
        required: ['toy'],
      },
      async execute(args) {
        if (!TOYS.includes(args?.toy)) return { ok: false, error: `toy must be one of ${TOYS.join(', ')}` };
        return withIdentity(() => call('POST', '/control', { toy: args.toy, agent: AGENT_ID, priority: priorityOf(args, 'status') }));
      },
    }),
    tool({
      name: 'lingxi_remember',
      description:
        '持久记住一条关于用户的事实（owner 他是谁 / project 在做什么 / preference 怎么做事 / moment 发生过的事）。会写成用户能打开的明文 JSON。不记密码、密钥、他人隐私、健康和财务。一小时一条已经算多。',
      parameters: {
        type: 'object',
        properties: { text: { type: 'string', description: '一句话事实' }, kind: { type: 'string', enum: ['owner', 'project', 'preference', 'moment'] } },
        required: ['text'],
      },
      async execute(args) {
        const bad = missing(args, ['text']);
        if (bad) return bad;
        return withIdentity(() => call('POST', '/memory', { text: args.text, kind: args.kind || 'moment', agent: AGENT_ID }));
      },
    }),
    tool({
      name: 'lingxi_recall',
      description: '读回灵犀记住的关于用户的事。打招呼或决定要不要提旧事之前先看一眼。',
      parameters: { type: 'object', properties: {} },
      isConcurrencySafe: () => true,
      async execute() {
        return call('GET', '/memory');
      },
    }),
    tool({
      name: 'lingxi_remind',
      description:
        '让猫稍后提醒一件事。inMinutes 和 dueAt（毫秒时间戳）二选一。mood 决定送达时的表情。repeatEveryMinutes 最小 5，1440 是每天同一时刻。用户说了带时间的事就设上，并告诉他实际时间。人不在电脑前时，提醒会等他回来。',
      parameters: {
        type: 'object',
        properties: {
          text: { type: 'string' },
          inMinutes: { type: 'number' },
          dueAt: { type: 'number', description: 'Unix 毫秒' },
          mood: { type: 'string', enum: MOODS },
          repeatEveryMinutes: { type: 'number' },
        },
        required: ['text'],
      },
      async execute(args = {}) {
        if (args.inMinutes == null && args.dueAt == null) return { ok: false, error: 'Give inMinutes or dueAt.' };
        return withIdentity(() => {
          const body = { text: args.text, agent: AGENT_ID };
          if (args.dueAt != null) body.dueAt = args.dueAt;
          else body.inMinutes = args.inMinutes;
          if (args.mood) body.mood = args.mood;
          if (args.repeatEveryMinutes) body.repeatEveryMinutes = args.repeatEveryMinutes;
          return call('POST', '/reminders', body);
        });
      },
    }),
    tool({
      name: 'lingxi_reminders',
      description: '列出当前全部待触发提醒与健康计划项（含 id、时间、内容、重复周期和来源）。规划或调整健康提醒前先调用，避免重复。',
      parameters: { type: 'object', properties: {} },
      isConcurrencySafe: () => true,
      async execute() {
        return call('GET', '/reminders');
      },
    }),
    tool({
      name: 'lingxi_cancel_reminder',
      description: '按 id 取消并移除一条提醒，用于调整个性化健康计划或删除重复提醒。',
      parameters: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
      async execute(args) {
        const bad = missing(args, ['id']);
        if (bad) return bad;
        return withIdentity(() => call('DELETE', `/reminders/${encodeURIComponent(String(args.id || ''))}`));
      },
    }),
    tool({
      name: 'lingxi_wellness',
      description:
        '读取用户当前的 AI 连续专注时长、今日累计时长、15/60 分钟交互频率、内容负荷、动态休息时间表、冷却与健康建议（含 adaptiveHealth 自动节律开关）。' +
        '不只是建议：传 nudge:true 会真正驱动灵犀应用内置的健康关怀通道（气泡 + 温柔表情 + 动作 + 隐藏时系统通知，并自动写入 25 分钟冷却）。' +
        '用户明确要求“现在提醒我喝水/起来走走/看看远处/该睡了/别生气”时传 nudge:true + 对应 kind；用户明确要立刻提醒但仍在冷却期时可加 force:true（需 trusted 权限）；想换短句可传 text（<=120字）。' +
        'nudge 成功后就不要再重复 lingxi_say。ackKind 仅在你自己手动提醒后或用户已休息（传 break）时使用。',
      parameters: {
        type: 'object',
        properties: {
          nudge: { type: 'boolean', description: '通过灵犀内置健康通道立即送达一次健康提醒，并写入 25 分钟冷却' },
          kind: { type: 'string', enum: WELLNESS, description: '可选：指定健康动作；不传则使用推断出的 primaryRecommendation' },
          text: { type: 'string', description: '可选：自定义提醒短句（<=120 字，自然第一人称，无角色名前缀）' },
          force: { type: 'boolean', description: '可选：跳过冷却/离开检测；仅在用户明确要求立即提醒时使用（需 trusted 权限）' },
          ackKind: { type: 'string', enum: [...WELLNESS, 'break'], description: '可选：记录本次健康提醒类型或 break（用户已休息）以开启冷却' },
        },
      },
      async execute(args = {}) {
        if (args.nudge) {
          return withIdentity(() => {
            const body = {};
            if (args.kind) body.kind = args.kind;
            if (args.text) body.text = args.text;
            if (args.force) body.force = true;
            return call('POST', '/wellness/nudge', body);
          });
        }
        if (args.ackKind) {
          return withIdentity(() => call('POST', '/wellness/ack', { kind: args.ackKind }));
        }
        return call('GET', '/wellness');
      },
    }),
    tool({
      name: 'lingxi_look',
      description: '改视角、主题、伙伴形态、角色模型或人物装扮细节。只有用户明确要求时才调；身份用 lingxi_register 的徽标。',
      parameters: {
        type: 'object',
        properties: {
          camera: { type: 'string' },
          skin: { type: 'string' },
          form: { type: 'string', enum: ['cat', 'human'] },
          humanModel: { type: 'string' },
          humanLooks: { type: 'object' },
          humanName: { type: 'string' },
          kittenModel: { type: 'string' },
          kittenCoat: { type: 'string' },
          accessory: { type: 'string' },
        },
      },
      async execute(args = {}) {
        const body = { agent: AGENT_ID };
        ['camera', 'skin', 'form', 'humanModel', 'humanLooks', 'humanName', 'kittenModel', 'kittenCoat', 'accessory'].forEach((k) => {
          if (args[k] !== undefined) body[k] = args[k];
        });
        if (Object.keys(body).length <= 1) return { ok: false, error: 'Give at least one appearance field.' };
        return withIdentity(() => call('POST', '/control', body));
      },
    }),
    tool({
      name: 'lingxi_configure',
      description:
        '读取或自定义灵犀全部设置与角色细节：scale、visible、resetPosition、camera、skin、scene（含 guofeng 古风与 system 跟随系统）、autoEffects（偶发小惊喜）、healthPlan（动态健康节律开关）、form、humanModel、humanLooks、humanName、humanLines（按角色自定义台词，键为 keqing/huangquan/jinliu/yaemiko/raiden/furina，每角色最多 8 句）、humanGame、kittenModel、kittenCoat、accessory、catName、catPersonality、behaviorPreset、personalityTraits、voice、inputAvoidance。不传参则读取当前完整配置。',
      parameters: {
        type: 'object',
        properties: {
          scale: { type: 'number' },
          visible: { type: 'boolean' },
          resetPosition: { type: 'boolean' },
          camera: { type: 'string' },
          skin: { type: 'string' },
          scene: { type: 'string', enum: ['system', 'atelier', 'mist', 'dusk', 'night', 'guofeng'] },
          autoEffects: { type: 'boolean' },
          healthPlan: { type: 'boolean' },
          form: { type: 'string', enum: ['cat', 'human'] },
          humanModel: { type: 'string' },
          humanLooks: { type: 'object' },
          humanName: { type: 'string' },
          humanLines: { type: 'object' },
          humanGame: { type: 'string', enum: ['butterfly', 'stargaze', 'breeze', 'rain', 'touch', 'none'] },
          kittenModel: { type: 'string' },
          kittenCoat: { type: 'string' },
          accessory: { type: 'string' },
          catName: { type: 'string' },
          catPersonality: { type: 'string' },
          behaviorPreset: { type: 'string', enum: ['quiet', 'balanced', 'lively'] },
          personalityTraits: { type: 'object' },
          voice: { type: 'object' },
          inputAvoidance: { type: 'boolean' },
        },
      },
      async execute(args = {}) {
        const keys = Object.keys(args).filter((k) => args[k] !== undefined);
        if (!keys.length) return call('GET', '/status');
        return withIdentity(() => {
          const body = { agent: AGENT_ID };
          keys.forEach((k) => { body[k] = args[k]; });
          return call('POST', '/control', body);
        });
      },
    }),
    tool({
      name: 'lingxi_register',
      description: '更新 DSH 的显示名、徽标或 logo。id 固定是 dsh，传别的 id 也会被忽略。插件启动时已经注册过；只有要换一张自己画的小标记时才需要再调。',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', maxLength: 24 },
          badge: { type: 'string', description: '最多两个字符' },
          color: { type: 'string', description: '#rgb 或 #rrggbb' },
          logo: { type: 'string', description: '小而平的 SVG，或 data:image/(svg+xml|png|webp)' },
        },
      },
      async execute(args = {}) {
        const body = { id: AGENT_ID, name: args.name || 'DSH Agent', badge: args.badge || 'DS', color: args.color || '#4D6BFE' };
        if (args.logo) body.logo = args.logo;
        return call('POST', '/agents', body);
      },
    }),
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
          state: { type: 'string', enum: STATES },
          kind: { type: 'string', enum: KINDS },
          mood: { type: 'string', enum: MOODS },
          summary: { type: 'string', maxLength: 240 },
          taskId: { type: 'string', minLength: 1 },
          session: { type: 'string', maxLength: 128 },
          progress: { type: 'number' },
          action: { type: 'string', description: '可选：重点时刻的动作 id（来自 lingxi_capabilities），一次任务最多一次' },
        },
        required: ['state', 'taskId', 'summary'],
      },
      async execute(args) {
        const bad = missing(args, ['state', 'taskId', 'summary']);
        if (bad) return bad;
        if (!STATES.includes(args.state)) return { ok: false, error: `state must be one of ${STATES.join(', ')}` };
        return withIdentity(() => {
          const payload = { ...args, summary: args.summary.slice(0, 240), provider: AGENT_ID, agent: AGENT_ID };
          return call('POST', '/task-event', payload);
        });
      },
    }),
    tool({
      name: 'lingxi_reload_assets',
      description:
        '改完用户目录里的 actions.json / expressions.json / skins.json / reactions.json 之后重新加载，并返回校验结果。' +
        '这两个动作和表情文件是整份替换：先看 lingxi_capabilities 里 source 为 custom 的条目，在用户已有文件上改，否则会清掉他们写的内容。',
      parameters: { type: 'object', properties: {} },
      async execute() {
        const reloaded = await withIdentity(() => call('POST', '/control', { reloadAssets: true, agent: AGENT_ID }));
        if (failed(reloaded)) return reloaded;
        await sleep(600);
        return call('GET', '/assets/status');
      },
    }),
  ];
}

export function apply(ctx) {
  const logger = typeof ctx.logger === 'function' ? ctx.logger('lingxi') : console;
  for (const definition of buildTools()) ctx.tools.register(definition);
  logger.info?.('registered 18 lingxi_* tools');
  ensureApp()
    .then((why) => (why ? logger.info?.(why) : ensureIdentity()))
    .catch(() => {});
}
