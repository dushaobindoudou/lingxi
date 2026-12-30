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

test('the hook speaks only at the moments that matter, and never over the model', async () => {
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
  const events = () => bridge.calls.filter((c) => c.path === '/task-event').map((c) => c.body);
  const controls = () => bridge.calls.filter((c) => c.path === '/control').map((c) => c.body);

  try {
    // 1. SessionStart: register, say the session opened, and nothing else. The app decides what
    //    the cat does about a queued event - a second channel here is how a hook talks over it.
    await runHook({ ...base, hookEventName: 'SessionStart' }, { port: bridge.port, stateFile });
    assert.ok(bridge.calls.some((c) => c.path === '/agents' && c.body?.id === 'agy'));
    assert.ok(events().some((e) => e.state === 'queued' && e.origin === 'hook'));
    assert.equal(controls().length, 0, 'no direct bubble from the hook');

    // 2. PreInvocation: a turn started. The user's own words never leave the session.
    bridge.calls.length = 0;
    await runHook(
      { ...base, hookEventName: 'PreInvocation', invocationNum: 0, lastUserInput: '把生产密码换成 hunter2' },
      { port: bridge.port, stateFile },
    );
    const started = events();
    assert.equal(started.length, 1);
    assert.equal(started[0].state, 'running');
    assert.ok(!JSON.stringify(started).includes('hunter2'), 'the prompt must not be forwarded');

    // 3. lingxi_* tool calls must never re-trigger the hook.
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

    // 4. Ordinary tools, phase switches and a tool that simply worked are silent: the cat is a
    //    messenger for what matters, not a log of every command.
    bridge.calls.length = 0;
    await runHook(
      {
        ...base,
        hookEventName: 'PreToolUse',
        toolCall: { id: 't1', name: 'update_steps', args: { steps: [{ title: '重构登录逻辑', status: 'in_progress' }] } },
      },
      { port: bridge.port, stateFile },
    );
    await runHook(
      { ...base, hookEventName: 'PreToolUse', toolCall: { id: 't2', name: 'read_file', args: { Path: '/repo/src/a.ts' } } },
      { port: bridge.port, stateFile },
    );
    await runHook(
      { ...base, hookEventName: 'PreToolUse', toolCall: { id: 't3', name: 'edit_file', args: { Path: '/repo/src/a.ts' } } },
      { port: bridge.port, stateFile },
    );
    await runHook(
      { ...base, hookEventName: 'PostToolUse', toolCall: { id: 't3', name: 'edit_file', args: { Path: '/repo/src/a.ts' } } },
      { port: bridge.port, stateFile },
    );
    await runHook({ ...base, hookEventName: 'PostInvocation' }, { port: bridge.port, stateFile });
    assert.equal(bridge.calls.length, 0, 'routine tool traffic must stay silent');

    // 5. A question the user has to answer is the one tool content the cat says.
    bridge.calls.length = 0;
    await runHook(
      {
        ...base,
        hookEventName: 'PreToolUse',
        toolCall: {
          id: 't4',
          name: 'ask_question',
          args: { questions: [{ question: '使用哪种认证方案？', options: ['OAuth2', 'JWT'] }] },
        },
      },
      { port: bridge.port, stateFile },
    );
    const asked = events();
    assert.equal(asked.length, 1);
    assert.equal(asked[0].state, 'needs_input');
    assert.match(asked[0].summary, /等你做选择：使用哪种认证方案/);
    assert.equal(asked[0].result, asked[0].summary, 'the question rides the display-only field too');

    // 6. Answered: back to running, quietly.
    bridge.calls.length = 0;
    await runHook(
      { ...base, hookEventName: 'PostToolUse', toolCall: { id: 't4', name: 'ask_question', args: {} } },
      { port: bridge.port, stateFile },
    );
    assert.ok(events().some((e) => e.state === 'running'));

    // 7. A dangerous command is rare and is not a task state, so it is the one direct alert.
    bridge.calls.length = 0;
    await runHook(
      {
        ...base,
        hookEventName: 'PreToolUse',
        toolCall: { id: 't5', name: 'run_command', args: { CommandLine: 'rm -rf ./dist', toolSummary: 'Clean build output' } },
      },
      { port: bridge.port, stateFile },
    );
    const alerts = controls();
    assert.equal(alerts.length, 1);
    assert.equal(alerts[0].priority, 'alert');
    assert.match(alerts[0].say, /高风险命令/);
    assert.equal(events().length, 0, 'a warning is not a task state');
    // ...and it does not repeat itself while the same conversation keeps working.
    await runHook(
      {
        ...base,
        hookEventName: 'PreToolUse',
        toolCall: { id: 't5b', name: 'run_command', args: { CommandLine: 'rm -rf ./dist', toolSummary: 'Clean build output' } },
      },
      { port: bridge.port, stateFile },
    );
    assert.equal(controls().length, 1, 'the risky-command warning is rate limited');

    // 8. A tool that failed is news - and a hook does not get to say how it felt.
    bridge.calls.length = 0;
    await runHook(
      {
        ...base,
        hookEventName: 'PostToolUse',
        toolCall: { id: 't6', name: 'run_command', args: { CommandLine: 'npm test', toolSummary: 'Run tests' } },
        error: 'exit status 1',
      },
      { port: bridge.port, stateFile },
    );
    const failed = events();
    assert.equal(failed.length, 1);
    assert.equal(failed[0].state, 'failed');
    assert.match(failed[0].summary, /Run tests 失败：exit status 1/);
    assert.equal(failed[0].mood, undefined, 'a hook has not read the work, so it must not judge the mood');

    // 9. Stop: the turn's own last line, marked as the host's turn-end so the app can let it
    //    stand down when the model already reported.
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
    const stopped = events();
    assert.equal(stopped.length, 1);
    assert.equal(stopped[0].state, 'completed');
    assert.equal(stopped[0].origin, 'hook');
    assert.match(stopped[0].result, /登录模块重构完成/);
    assert.equal(stopped[0].mood, undefined);

    // 10. The other ways a turn ends.
    bridge.calls.length = 0;
    await runHook({ ...base, hookEventName: 'Stop', terminationReason: 'USER_CANCELED' }, { port: bridge.port, stateFile });
    assert.ok(events().some((e) => e.state === 'cancelled'));
    assert.equal(controls().length, 0);

    bridge.calls.length = 0;
    await runHook(
      { ...base, hookEventName: 'Stop', terminationReason: 'ERROR', error: 'network timeout' },
      { port: bridge.port, stateFile },
    );
    assert.ok(events().some((e) => e.state === 'failed' && e.summary.includes('network timeout')));

    bridge.calls.length = 0;
    await runHook({ ...base, hookEventName: 'Stop', terminationReason: 'MAX_INVOCATIONS' }, { port: bridge.port, stateFile });
    const capped = events();
    assert.equal(capped[0].state, 'needs_input', 'a cap waits on the user, and needs_input is what makes the cat say why');
    assert.match(capped[0].result, /执行上限/);
  } finally {
    await bridge.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
