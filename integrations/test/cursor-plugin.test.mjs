import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, symlinkSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HOST = fileURLToPath(new URL('../hosts/cursor/', import.meta.url));
const PLUGIN = join(HOST, 'plugin');
const REPO = fileURLToPath(new URL('../../', import.meta.url));

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));

test('Cursor installs as a local plugin, migrates legacy loose config and survives reinstall', () => {
  const home = mkdtempSync(join(tmpdir(), 'lingxi-cursor-'));
  const dir = join(home, '.cursor');
  mkdirSync(dir);
  mkdirSync(join(dir, 'skills'));
  mkdirSync(join(dir, 'hooks'));

  // 旧版散装接入：用户自己的 hook 与另一台 MCP server 必须原样保留。
  writeFileSync(join(dir, 'hooks.json'), JSON.stringify({
    version: 1,
    hooks: {
      stop: [
        { command: 'echo mine' },
        { command: './hooks/lingxi-cursor.sh stop --response-hook' },
      ],
      sessionStart: [{ command: './hooks/lingxi-cursor.sh sessionStart' }],
    },
  }));
  writeFileSync(join(dir, 'mcp.json'), JSON.stringify({
    mcpServers: {
      other: { command: 'node', args: ['other.mjs'] },
      lingxi: { command: 'node', args: [join(REPO, 'packages/mcp-server/src/index.mjs')] },
    },
  }));
  symlinkSync(join(REPO, 'integrations/skills/lingxi'), join(dir, 'skills/lingxi'));
  symlinkSync(join(REPO, 'integrations/hosts/cursor/skills/lingxi-cursor'), join(dir, 'skills/lingxi-cursor'));
  symlinkSync(join(REPO, 'integrations/hosts/cursor/lingxi-cursor.sh'), join(dir, 'hooks/lingxi-cursor.sh'));

  const env = { ...process.env, HOME: home, LINGXI_CURSOR_DIR: dir, LINGXI_AUTOSTART: '0', LINGXI_AUTOINSTALL: '0' };
  const install = (...args) => {
    const r = spawnSync('bash', [join(HOST, 'install.sh'), ...args], { env, encoding: 'utf8', timeout: 15000 });
    assert.equal(r.status, 0, r.stderr + r.stdout);
  };
  const pluginDir = join(dir, 'plugins/local/lingxi');
  const snap = () => [
    readFileSync(join(pluginDir, '.cursor-plugin/plugin.json'), 'utf8'),
    readFileSync(join(pluginDir, 'hooks/hooks.json'), 'utf8'),
    readFileSync(join(pluginDir, 'rules/lingxi.mdc'), 'utf8'),
    readFileSync(join(pluginDir, 'mcp.json'), 'utf8'),
  ].join('\n');
  try {
    install();

    for (const rel of [
      '.cursor-plugin/plugin.json',
      'rules/lingxi.mdc',
      'hooks/hooks.json',
      'hooks/lingxi-cursor.sh',
      'mcp.json',
      'bin/lingxi-emit.mjs',
      'skills/lingxi/SKILL.md',
      'skills/lingxi-cursor/SKILL.md',
      'skills/lingxi-authoring/SKILL.md',
      'skills/lingxi-health/SKILL.md',
      'skills/lingxi-dance/SKILL.md',
      'skills/lingxi-lines/SKILL.md',
      'mcp/index.mjs',
      'assets/cursor-mark.svg',
    ]) {
      assert.ok(existsSync(join(pluginDir, rel)), `missing ${rel}`);
    }
    assert.ok(statSync(join(pluginDir, 'hooks/lingxi-cursor.sh')).mode & 0o111, 'hook must be executable');

    // 插件 manifest 与 Cursor 约定一致：hooks / mcp / rules / skills 都指向插件内。
    const manifest = readJson(join(pluginDir, '.cursor-plugin/plugin.json'));
    assert.equal(manifest.name, 'lingxi');
    assert.equal(manifest.hooks, 'hooks/hooks.json');
    assert.equal(manifest.mcpServers, 'mcp.json');
    assert.equal(manifest.rules, 'rules');
    assert.equal(manifest.skills, 'skills');
    assert.equal(manifest.version, readJson(join(REPO, 'package.json')).version);

    const hooks = readJson(join(pluginDir, 'hooks/hooks.json')).hooks;
    for (const [event, suffix] of Object.entries({
      sessionStart: 'sessionStart',
      beforeSubmitPrompt: 'beforeSubmitPrompt',
      afterAgentResponse: 'afterAgentResponse',
      stop: 'stop --response-hook',
    })) {
      const items = hooks[event];
      assert.equal(items.length, 1, `${event} must have one hook`);
      assert.match(items[0].command, /\$\{CURSOR_PLUGIN_ROOT\}\/hooks\/lingxi-cursor\.sh/);
      assert.ok(items[0].command.endsWith(suffix), `${event} command must end with ${suffix}`);
    }

    const mcp = readJson(join(pluginDir, 'mcp.json')).mcpServers.lingxi;
    assert.equal(mcp.command, 'node');
    assert.deepEqual(mcp.args, ['${CURSOR_PLUGIN_ROOT}/mcp/index.mjs']);
    assert.equal(mcp.env.LINGXI_AGENT, 'cursor');

    const rule = readFileSync(join(pluginDir, 'rules/lingxi.mdc'), 'utf8');
    assert.match(rule, /^---[\s\S]*alwaysApply:\s*true[\s\S]*---/);
    assert.match(rule, /lingxi_task/);

    // 旧版散装配置被清理，其他 hook / MCP server 保留，原文件有备份。
    const legacyHooks = readJson(join(dir, 'hooks.json')).hooks;
    assert.deepEqual(legacyHooks, { stop: [{ command: 'echo mine' }] });
    const legacyMcp = readJson(join(dir, 'mcp.json')).mcpServers;
    assert.deepEqual(legacyMcp, { other: { command: 'node', args: ['other.mjs'] } });
    assert.ok(existsSync(join(dir, 'hooks.json')) && readFileSync(join(dir, 'hooks.json'), 'utf8').length > 0);
    assert.ok(existsSync(join(dir, 'skills/lingxi')) === false, 'legacy skill symlink must be removed');
    assert.ok(existsSync(join(dir, 'skills/lingxi-cursor')) === false, 'legacy skill symlink must be removed');
    assert.ok(existsSync(join(dir, 'hooks/lingxi-cursor.sh')) === false, 'legacy hook symlink must be removed');

    // 重复安装幂等。
    const first = snap();
    install();
    assert.equal(snap(), first);
    assert.deepEqual(readJson(join(dir, 'hooks.json')).hooks, { stop: [{ command: 'echo mine' }] });

    // 卸载只删插件，不动用户配置。
    install('--uninstall');
    assert.equal(existsSync(pluginDir), false);
    assert.deepEqual(readJson(join(dir, 'hooks.json')).hooks, { stop: [{ command: 'echo mine' }] });
    assert.deepEqual(readJson(join(dir, 'mcp.json')).mcpServers, { other: { command: 'node', args: ['other.mjs'] } });

    // 再装一次仍可用。
    install();
    assert.equal(snap(), first);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test('Plugin copies match their sources', () => {
  for (const f of ['bridge', 'catalogue', 'index', 'launch', 'tools', 'version']) {
    assert.equal(
      readFileSync(join(PLUGIN, 'mcp', `${f}.mjs`), 'utf8'),
      readFileSync(join(REPO, 'packages/mcp-server/src', `${f}.mjs`), 'utf8'),
      `mcp/${f}.mjs drifted from packages/mcp-server/src`,
    );
  }
  assert.equal(
    readFileSync(join(PLUGIN, 'bin/lingxi-emit.mjs'), 'utf8'),
    readFileSync(join(REPO, 'integrations/adapters/lingxi-emit.mjs'), 'utf8'),
    'bin/lingxi-emit.mjs drifted from integrations/adapters',
  );
  for (const skill of ['lingxi', 'lingxi-authoring', 'lingxi-health', 'lingxi-dance', 'lingxi-lines']) {
    for (const rel of ['SKILL.md']) {
      assert.equal(
        readFileSync(join(PLUGIN, 'skills', skill, rel), 'utf8'),
        readFileSync(join(REPO, 'integrations/skills', skill, rel), 'utf8'),
        `skills/${skill}/${rel} drifted from integrations/skills`,
      );
    }
  }
  assert.equal(
    readFileSync(join(PLUGIN, 'skills/lingxi-cursor/SKILL.md'), 'utf8'),
    readFileSync(join(HOST, 'skills/lingxi-cursor/SKILL.md'), 'utf8'),
    'skills/lingxi-cursor/SKILL.md drifted from hosts/cursor/skills',
  );
});

test('Cursor plugin hook returns valid stdout and sends large responses over stdin without erasing a question', async () => {
  const home = mkdtempSync(join(tmpdir(), 'lingxi-cursor-hook-'));
  const token = join(home, 'token');
  writeFileSync(token, 'x'.repeat(40));
  const events = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => { events.push(JSON.parse(body)); res.end('{"ok":true}'); });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const env = { ...process.env, HOME: home, PATH: '/usr/bin:/bin', LINGXI_NODE: process.execPath,
    LINGXI_PORT: String(server.address().port), LINGXI_TOKEN_FILE: token };
  async function hook(event, payload, ...args) {
    const child = spawn('sh', [join(PLUGIN, 'hooks/lingxi-cursor.sh'), event, ...args], { env, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    child.stdout.on('data', (c) => { stdout += c; });
    child.stdin.end(JSON.stringify({ conversation_id: 'cursor-smoke', ...payload }));
    await new Promise((r) => child.on('close', r));
    assert.deepEqual(JSON.parse(stdout), event === 'beforeSubmitPrompt' ? { continue: true } : {});
  }
  const until = async (count) => {
    for (const end = Date.now() + 5000; Date.now() < end; await new Promise((r) => setTimeout(r, 30))) {
      if (events.length >= count) return;
    }
    assert.fail(`only ${events.length} of ${count} events delivered`);
  };
  try {
    await hook('beforeSubmitPrompt', { prompt: '用户正文不能转发' });
    await until(1);
    assert.ok(!JSON.stringify(events[0]).includes('用户正文不能转发'));
    await hook('afterAgentResponse', { text: '修好了。\n' + 'x'.repeat(200000) + '\n要发布吗？' });
    await until(2);
    assert.match(events[1].result, /修好了/);
    assert.ok(events[1].result.endsWith('要发布吗？'), 'long replies must retain the closing question');
    await hook('stop', { status: 'completed' }, '--response-hook');
    await hook('stop', { status: 'error' }, '--response-hook');
    await until(3);
    assert.equal(events[2].state, 'failed', 'empty completed stop must not replace the response or its question');
  } finally {
    server.closeAllConnections();
    server.close();
    rmSync(home, { recursive: true, force: true });
  }
});
