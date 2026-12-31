// The official 豆包 personal plugin under integrations/hosts/doubao/plugin: its hooks script is
// driven for real against a fake 灵犀 bridge, the same way the other host plugin tests do.
//
// What it promises:
//   - the plugin package carries the manifest, icon, both skill layers, shared boot scripts and
//     a hooks.json with UserPromptSubmit / PreToolUse / PostToolUse / Stop
//   - each hook maps to the right task-event (running / needs_input / running / completed), and
//     Stop reports the actual last reply - never a stock "这一轮结束了" line - and stays silent
//     when 豆包 gives no reply
//   - skills meet 豆包's business-skill frontmatter limits (description <= 300 chars, metadata)
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = fileURLToPath(new URL('../../', import.meta.url));
const HOST = join(REPO, 'integrations/hosts/doubao');
const PLUGIN = join(HOST, 'plugin');
const HOOK = join(PLUGIN, 'com.doubao/hooks/scripts/lingxi-hook.py');
const read = (path) => readFileSync(path, 'utf8');

test('the doubao personal plugin ships manifest, icon, skills, hooks and shared boot scripts', () => {
  for (const [rel, kind] of [
    ['plugin.json', 'file'],
    ['project.json', 'file'],
    ['com.doubao/assets/plugin-icon.png', 'file'],
    ['com.doubao/hooks/hooks.json', 'file'],
    ['com.doubao/hooks/scripts/lingxi-hook.py', 'exec'],
    ['scripts/lib.sh', 'file'],
    ['scripts/install-app.sh', 'exec'],
    ['scripts/ensure-app.sh', 'exec'],
    ['scripts/doubao-logo', 'file'],
  ]) {
    const path = join(PLUGIN, rel);
    assert.ok(existsSync(path), `plugin/${rel} missing`);
    if (kind === 'exec') assert.ok(statSync(path).mode & 0o111, `plugin/${rel} is not executable`);
  }
  const manifest = JSON.parse(read(join(PLUGIN, 'plugin.json')));
  assert.equal(manifest.name, 'lingxi');
  assert.ok(manifest.description.length <= 300, 'plugin description must stay within 300 chars');
  const doubao = manifest.extensions['com.doubao'];
  assert.ok(doubao.displayName.zh && doubao.displayName.en);
  assert.ok(doubao.displayDescription.zh && doubao.displayDescription.en);
  assert.equal(doubao.icon, './com.doubao/assets/plugin-icon.png');
  const icon = readFileSync(join(PLUGIN, 'com.doubao/assets/plugin-icon.png'));
  assert.equal(icon.toString('ascii', 1, 4), 'PNG');
  assert.equal(icon.readUInt32BE(16), 512, 'plugin icon must be 512x512');
  assert.equal(icon.readUInt32BE(20), 512, 'plugin icon must be 512x512');
  assert.ok(icon.length <= 500 * 1024, 'plugin icon must be <= 500 KB');

  const hooks = JSON.parse(read(join(PLUGIN, 'com.doubao/hooks/hooks.json')));
  for (const name of ['UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'Stop']) {
    const groups = hooks.hooks[name];
    assert.ok(Array.isArray(groups) && groups.length > 0, `${name} hook missing`);
    for (const group of groups) {
      for (const handler of group.hooks) {
        assert.equal(handler.type, 'command');
        assert.match(handler.command, /\$PLUGIN_ROOT\/com\.doubao\/hooks\/scripts\/lingxi-hook\.py/);
      }
    }
  }
  // Scripts and skills are byte copies of their single sources (nothing to drift).
  assert.equal(read(join(PLUGIN, 'scripts/lib.sh')), read(join(REPO, 'integrations/shared/lib.sh')));
  assert.equal(read(join(PLUGIN, 'scripts/install-app.sh')), read(join(REPO, 'integrations/shared/install-app.sh')));
  assert.equal(read(join(PLUGIN, 'scripts/ensure-app.sh')), read(join(REPO, 'integrations/shared/ensure-app.sh')));
  assert.equal(read(join(PLUGIN, 'scripts/doubao-logo')), read(join(HOST, 'doubao-logo')));
});

test('both skill layers meet 豆包 business-skill frontmatter limits', () => {
  // The skills are installed into 豆包's .user_skills by install.sh (the personal account already
  // owns the name `lingxi`, so the plugin package carries hooks only). Keep their frontmatter
  // within 豆包's limits anyway, so uploading them as personal skills stays possible.
  for (const [name, file] of [['lingxi', join(REPO, 'integrations/skills/lingxi/SKILL.md')], ['lingxi-doubao', join(HOST, 'skills/lingxi-doubao/SKILL.md')]]) {
    const text = read(file);
    const match = /^---\n([\s\S]*?)\n---\n/.exec(text);
    assert.ok(match, `${name}: frontmatter missing`);
    const frontmatter = match[1];
    assert.match(frontmatter, new RegExp(`^name: ${name}$`, 'm'));
    const description = /^description: (.+)$/m.exec(frontmatter)?.[1] ?? '';
    assert.ok(description.length > 0 && description.length <= 300, `${name}: description must be 1..300 chars, got ${description.length}`);
    assert.match(frontmatter, /^metadata:\n(?:  .+\n?)+/m, `${name}: metadata block required`);
    assert.match(frontmatter, /^  display_name: .+$/m, `${name}: metadata.display_name required`);
    assert.match(frontmatter, /^  display_description: .+$/m, `${name}: metadata.display_description required`);
  }
});

const askServer = async (handler) => {
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      handler(req, body);
      res.setHeader('Content-Type', 'application/json');
      res.end(req.url === '/health' ? '{"ok":true,"startedAt":42}' : '{"ok":true}');
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return server;
};

test('the hooks report turn start, a question, the answer and the real reply to the bridge', async () => {
  const root = mkdtempSync(join(tmpdir(), 'lingxi-doubao-hooks-'));
  const state = join(root, 'state');
  mkdirSync(state, { recursive: true });
  const token = join(root, 'token');
  writeFileSync(token, 'x'.repeat(40));
  const events = [];
  const agents = [];
  const server = await askServer((req, body) => {
    if (req.url === '/task-event') events.push(JSON.parse(body));
    if (req.url === '/agents') agents.push(JSON.parse(body));
  });
  // Asynchronous: the fake bridge runs in this process's event loop, so a blocking spawnSync
  // would deadlock the hook's requests.
  const run = (payload, extra = {}) => new Promise((resolve) => {
    const child = spawn('python3', [HOOK], {
      env: {
        PATH: process.env.PATH, TMPDIR: process.env.TMPDIR, HOME: root,
        LINGXI_PORT: String(server.address().port), LINGXI_TOKEN_FILE: token,
        LINGXI_DOUBAO_STATE: state, LINGXI_AUTOSTART: '0', LINGXI_AUTOINSTALL: '0',
        LINGXI_DOUBAO_HOOK_DEBUG: '1', ...extra,
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('close', (status) => resolve({ status, stdout, stderr }));
    child.stdin.end(typeof payload === 'string' ? payload : JSON.stringify(payload));
  });
  const hook = (hook_event_name, fields = {}) => run({
    session_id: '38450804149383170', turn_id: '60504445441352706', cwd: '/Users/example/DoubaoWork/chats/new-chat',
    hook_event_name, model: 'seed', permission_mode: 'auto', runtime_type: 'cloud', ...fields,
  });
  try {
    // 1. UserPromptSubmit -> running with workspace dir as label (never forwarding raw user prompt)
    let result = await hook('UserPromptSubmit', { prompt: '@灵犀 帮我查一下发布状态\n第二行细节' });
    assert.equal(result.status, 0);
    assert.equal(result.stdout, '', 'hooks must keep stdout empty');
    assert.equal(events.length, 1);
    assert.deepEqual(
      { state: events[0].state, kind: events[0].kind, provider: events[0].provider, agent: events[0].agent,
        origin: events[0].origin, taskId: events[0].taskId, session: events[0].session, summary: events[0].summary },
      { state: 'running', kind: 'chat', provider: 'doubao', agent: 'doubao', origin: 'hook',
        taskId: '38450804149383170', session: '38450804149383170', summary: '新一轮对话开始' });
    assert.equal(events[0].label, 'new-chat');
    assert.ok(!JSON.stringify(events[0]).includes('帮我查一下发布状态'), 'hooks must never forward raw user prompt text');
    assert.equal(read(join(state, 'active-conversation')), '38450804149383170');
    assert.ok(existsSync(join(state, 'plugin-hooks')), 'hooks must leave the mark the fallback watcher looks for');
    assert.equal(agents.length, 1, 'doubao identity registered once per app instance');
    assert.equal(agents[0].id, 'doubao');
    assert.ok(agents[0].logo.startsWith('data:image/png;base64,'));

    // 2. PreToolUse on the ask tool -> needs_input with the question
    result = await hook('PreToolUse', { tool_name: 'interaction.ask', tool_input: { questions: [{ display_message: '要发布到哪个平台？' }] } });
    assert.equal(result.status, 0);
    assert.equal(events.length, 2);
    assert.equal(events[1].state, 'needs_input');
    assert.equal(events[1].result, '要发布到哪个平台？');
    assert.equal(events[1].summary, '豆包在等你回答');

    // 3. PostToolUse on the ask tool -> the turn carries on
    result = await hook('PostToolUse', { tool_name: 'interaction.ask', tool_input: {}, tool_response: 'iOS' });
    assert.equal(result.status, 0);
    assert.equal(events.length, 3);
    assert.equal(events[2].state, 'running');

    // 4. Stop -> completed carrying the last reply itself (what the bubble shows), never a stock line
    const reply = '发布配置已核对完，可以继续。\n' + 'x'.repeat(6000) + '\n要继续检查吗？';
    result = await hook('Stop', { last_assistant_message: reply });
    assert.equal(result.status, 0);
    assert.equal(events.length, 4);
    assert.equal(events[3].state, 'completed');
    assert.equal(events[3].summary, '本轮回复结束');
    assert.ok(events[3].result.startsWith('发布配置已核对完，可以继续。'));
    assert.ok(events[3].result.endsWith('\n要继续检查吗？'));
    assert.equal(events[3].result.length, 4000);
    assert.ok(!JSON.stringify(events[3]).includes('这一轮结束了'), 'no stock this-turn-ended line');
    assert.ok(!existsSync(join(state, 'active-conversation')), 'finished conversation cleared');
    assert.equal(agents.length, 1, 'identity is not re-registered for the same app instance');

    // 5. Stop with no reply text -> completed with NO result: the app stays silent (face only)
    result = await hook('Stop', { last_assistant_message: null });
    assert.equal(result.status, 0);
    assert.equal(events.length, 5);
    assert.equal(events[4].state, 'completed');
    assert.equal(events[4].summary, '本轮回复结束');
    assert.ok(!('result' in events[4]), 'no reply must omit result so the cat does not say a stock line');

    // Malformed input never blocks the user or the turn end.
    const bad = await run('not json');
    assert.equal(bad.status, 0);
    assert.equal(bad.stdout, '');

    // Non-ask tools are ignored by PreToolUse/PostToolUse.
    const before = events.length;
    await hook('PreToolUse', { tool_name: 'Bash', tool_input: { command: 'ls' } });
    await hook('PostToolUse', { tool_name: 'Bash', tool_input: { command: 'ls' } });
    assert.equal(events.length, before);
  } finally {
    server.close();
    rmSync(root, { recursive: true, force: true });
  }
});