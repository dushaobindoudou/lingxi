import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const REPO = fileURLToPath(new URL('../../', import.meta.url));
const HOOKS_JSON = join(REPO, 'integrations/hosts/agy/plugin/hooks.json');
const EVENT_SCRIPT = join(REPO, 'integrations/hosts/agy/plugin/hooks/agy-event.mjs');

async function startMockBridge() {
  const calls = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      let body = null;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        body = null;
      }
      calls.push({
        method: req.method,
        path: req.url,
        agentHeader: req.headers['x-lingxi-agent'],
        auth: req.headers.authorization,
        body,
      });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    port,
    calls,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

function runHook(payload, { port, stateFile }) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [EVENT_SCRIPT], {
      env: {
        ...process.env,
        LINGXI_PORT: String(port),
        LINGXI_TOKEN: 'test-token',
        LINGXI_AUTOSTART: '0',
        LINGXI_AGY_STATE_FILE: stateFile,
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const out = [];
    const err = [];
    child.stdout.on('data', (c) => out.push(c));
    child.stderr.on('data', (c) => err.push(c));
    child.on('error', reject);
    child.on('close', (code) => {
      try {
        const stderr = Buffer.concat(err).toString('utf8');
        const stdout = Buffer.concat(out).toString('utf8');
        assert.equal(code, 0, `hook exited non-zero: ${stderr}`);
        assert.equal(stdout.trim(), '{}', 'Antigravity hook must output strict empty protojson {}');
        resolve();
      } catch (e) {
        reject(e);
      }
    });
    child.stdin.end(JSON.stringify(payload));
  });
}

test('agy hooks.json wires all 6 Antigravity lifecycle events with matchers on tool events', () => {
  const cfg = JSON.parse(readFileSync(HOOKS_JSON, 'utf8'));
  const lifecycle = cfg['lingxi-lifecycle'];
  assert.ok(lifecycle, 'lingxi-lifecycle hook block must exist');
  for (const ev of ['SessionStart', 'PreInvocation', 'PreToolUse', 'PostToolUse', 'PostInvocation', 'Stop']) {
    assert.ok(Array.isArray(lifecycle[ev]) && lifecycle[ev].length > 0, `missing ${ev} handler`);
  }
  assert.equal(lifecycle.PreToolUse[0].matcher, '*');
  assert.equal(lifecycle.PostToolUse[0].matcher, '*');
});

test('agy lifecycle hook notifies before actions, on choices/switches, after actions, and on stop while ignoring lingxi_* tools', async () => {
  const bridge = await startMockBridge();
  const dir = mkdtempSync(join(tmpdir(), 'lingxi-agy-test-'));
  const stateFile = join(dir, 'state.json');
  const transcriptPath = join(dir, 'transcript.jsonl');
  const base = {
    conversationId: 'conv-full-cycle',
    cwd: '/Users/demo/project-alpha',
    artifactDirectoryPath: dir,
    transcriptPath,
  };

  try {
    // 1. SessionStart
    await runHook({ ...base, hookEventName: 'SessionStart' }, { port: bridge.port, stateFile });
    assert.ok(bridge.calls.some((c) => c.path === '/agents' && c.body?.id === 'agy'));
    assert.ok(bridge.calls.some((c) => c.path === '/task-event' && c.body?.state === 'queued'));
    assert.ok(bridge.calls.some((c) => c.path === '/control' && c.body?.say?.includes('已连接')));

    // 2. PreInvocation (turn start)
    bridge.calls.length = 0;
    await runHook(
      { ...base, hookEventName: 'PreInvocation', invocationNum: 0, lastUserInput: '重构登录模块并跑单测' },
      { port: bridge.port, stateFile },
    );
    assert.ok(bridge.calls.some((c) => c.path === '/task-event' && c.body?.state === 'running' && c.body?.summary?.includes('重构登录模块')));
    assert.ok(bridge.calls.some((c) => c.path === '/control' && c.body?.say?.includes('重构登录模块')));

    // 3. PreToolUse: lingxi_* tools must be silently ignored to avoid recursive loops
    bridge.calls.length = 0;
    await runHook(
      { ...base, hookEventName: 'PreToolUse', toolCall: { id: 't0', name: 'lingxi_say', args: { text: 'hi' } } },
      { port: bridge.port, stateFile },
    );
    await runHook(
      {
        ...base,
        hookEventName: 'PreToolUse',
        toolCall: { id: 't0b', name: 'call_mcp_tool', args: { ServerName: 'lingxi_lingxi', ToolName: 'lingxi_act' } },
      },
      { port: bridge.port, stateFile },
    );
    assert.equal(bridge.calls.length, 0, 'lingxi_* tool calls must never re-trigger hook notifications');

    // 4. PreToolUse: update_steps (phase switch)
    bridge.calls.length = 0;
    await runHook(
      {
        ...base,
        hookEventName: 'PreToolUse',
        toolCall: {
          id: 't1',
          name: 'update_steps',
          args: { steps: [{ title: '重构登录逻辑', status: 'in_progress' }] },
        },
      },
      { port: bridge.port, stateFile },
    );
    assert.ok(bridge.calls.some((c) => c.path === '/control' && c.body?.say?.includes('切换到步骤：重构登录逻辑')));

    // 5. PreToolUse: ask_question (choice prompt -> needs_input)
    bridge.calls.length = 0;
    await runHook(
      {
        ...base,
        hookEventName: 'PreToolUse',
        toolCall: {
          id: 't2',
          name: 'ask_question',
          args: {
            questions: [
              { question: '使用哪种认证方案？', options: ['OAuth2', 'JWT'] },
            ],
          },
        },
      },
      { port: bridge.port, stateFile },
    );
    const askEv = bridge.calls.find((c) => c.path === '/task-event');
    assert.equal(askEv?.body?.state, 'needs_input');
    assert.match(askEv?.body?.summary, /等你做选择：使用哪种认证方案/);

    // 6. PostToolUse: ask_question resolved -> resumes running + confirmation bubble
    bridge.calls.length = 0;
    await runHook(
      {
        ...base,
        hookEventName: 'PostToolUse',
        toolCall: { id: 't2', name: 'ask_question', args: {} },
      },
      { port: bridge.port, stateFile },
    );
    assert.ok(bridge.calls.some((c) => c.path === '/task-event' && c.body?.state === 'running'));
    assert.ok(bridge.calls.some((c) => c.path === '/control' && c.body?.say?.includes('收到你的选择')));

    // 7. PreToolUse: risky run_command -> alert priority + anxious mood
    bridge.calls.length = 0;
    await runHook(
      {
        ...base,
        hookEventName: 'PreToolUse',
        toolCall: {
          id: 't3',
          name: 'run_command',
          args: { CommandLine: 'rm -rf ./dist', toolSummary: 'Clean build output' },
        },
      },
      { port: bridge.port, stateFile },
    );
    assert.ok(bridge.calls.some((c) => c.path === '/task-event' && c.body?.mood === 'anxious'));
    assert.ok(bridge.calls.some((c) => c.path === '/control' && c.body?.priority === 'alert' && c.body?.say?.includes('高风险命令')));

    // 8. PostToolUse with error -> failed + frustrated
    bridge.calls.length = 0;
    await runHook(
      {
        ...base,
        hookEventName: 'PostToolUse',
        toolCall: { id: 't4', name: 'run_command', args: { CommandLine: 'npm test', toolSummary: 'Run tests' } },
        error: 'exit status 1',
      },
      { port: bridge.port, stateFile },
    );
    const failEv = bridge.calls.find((c) => c.path === '/task-event');
    assert.equal(failEv?.body?.state, 'failed');
    assert.equal(failEv?.body?.mood, 'frustrated');
    assert.match(failEv?.body?.summary, /Run tests 失败：exit status 1/);

    // 9. Stop (normal completion with transcript assistant line)
    writeFileSync(
      transcriptPath,
      [
        JSON.stringify({ role: 'user', content: '重构登录模块并跑单测' }),
        JSON.stringify({ role: 'assistant', content: [{ type: 'text', text: '登录模块重构完成，14 项单元测试全部通过。' }] }),
      ].join('\n') + '\n',
      'utf8',
    );
    bridge.calls.length = 0;
    await runHook(
      { ...base, hookEventName: 'Stop', terminationReason: 'NO_TOOL_CALL' },
      { port: bridge.port, stateFile },
    );
    const stopEv = bridge.calls.find((c) => c.path === '/task-event');
    assert.equal(stopEv?.body?.state, 'completed');
    assert.match(stopEv?.body?.result, /登录模块重构完成/);

    // 10. Stop with USER_CANCELED & ERROR & MAX_INVOCATIONS
    bridge.calls.length = 0;
    await runHook({ ...base, hookEventName: 'Stop', terminationReason: 'USER_CANCELED' }, { port: bridge.port, stateFile });
    assert.ok(bridge.calls.some((c) => c.path === '/task-event' && c.body?.state === 'cancelled'));
    assert.ok(bridge.calls.some((c) => c.path === '/control' && c.body?.say?.includes('停下来')));

    bridge.calls.length = 0;
    await runHook(
      { ...base, hookEventName: 'Stop', terminationReason: 'ERROR', error: 'network timeout' },
      { port: bridge.port, stateFile },
    );
    assert.ok(bridge.calls.some((c) => c.path === '/task-event' && c.body?.state === 'failed' && c.body?.summary?.includes('network timeout')));

    bridge.calls.length = 0;
    await runHook({ ...base, hookEventName: 'Stop', terminationReason: 'MAX_INVOCATIONS' }, { port: bridge.port, stateFile });
    assert.ok(bridge.calls.some((c) => c.path === '/task-event' && c.body?.state === 'blocked'));
  } finally {
    await bridge.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
