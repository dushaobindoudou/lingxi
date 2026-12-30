// bin/lingxi-doubao-watch is the fallback when 豆包's personal-plugin hooks are not firing (older
// clients, or a conversation without the plugin). It reads 豆包's own log for the two lines it
// writes when a task starts and ends, and reports the turn the way a hook would - stepping aside
// when the plugin hooks leave their mark. This drives the real script against a fake 豆包 log
// (in the current "Profile 1" multi-profile layout) and a fake 灵犀 bridge.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const WATCH = fileURLToPath(new URL('../hosts/doubao/bin/lingxi-doubao-watch', import.meta.url));
const until = async (check, ms = 6000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 50))) {
    if (check()) return true;
  }
  return false;
};
const logLine = (what, conversation) =>
  `[5206:1:0930/173037.797348:INFO:aha/saman/chrome/browser/module/exit_intercept/exit_intercept_service.cc(61)] ` +
  `[exit_intercept] ${what}. scope_id=local-task-conversation, intercept_id=7__rfh__1:${conversation}, priority=0\n`;

test('a 豆包 turn is reported as it starts, waits on the user, and ends - and nothing earlier is replayed', async () => {
  const root = mkdtempSync(join(tmpdir(), 'lingxi-doubao-watch-'));
  const doubao = join(root, 'Doubao');
  const log = join(doubao, 'sdk_storage/log/saman_2026.0930.0.log');
  mkdirSync(join(doubao, 'sdk_storage/log'), { recursive: true });
  // Already in the log when the watcher starts: history, not news.
  writeFileSync(log, logLine('Register added blocker', '111'));
  const system = join(doubao, 'Profile 1/.doubao/agent_mode/workspace/.sessions/222/agents/m_x/system');
  mkdirSync(system, { recursive: true });
  writeFileSync(join(system, 'assignment.md'), '## [2026-09-30T09:30:37Z] 需求\n你好\n## [2026-09-30T09:31:24Z] 需求\n@lingxi 帮我检查一下系统是否接入了 lingxi\n');
  writeFileSync(join(root, 'token'), 'x'.repeat(40));

  const events = [];
  const registrations = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      if (req.url === '/task-event') events.push(JSON.parse(body));
      if (req.url === '/agents') registrations.push(JSON.parse(body));
      res.setHeader('Content-Type', 'application/json');
      res.end(req.url === '/health' ? '{"ok":true,"startedAt":42}' : '{"ok":true}');
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const state = join(root, 'state');
  const child = spawn('python3', [WATCH], {
    env: {
      // TMPDIR too: /usr/bin/python3 is the xcrun shim, which without its cache takes seconds to start.
      PATH: process.env.PATH, TMPDIR: process.env.TMPDIR, HOME: root, LINGXI_DOUBAO_DIR: doubao, LINGXI_PORT: String(server.address().port),
      LINGXI_TOKEN_FILE: join(root, 'token'), LINGXI_DOUBAO_STATE: state, LINGXI_DOUBAO_WATCH_POLL: '0.05',
      // Far longer than the test: every event below has to arrive because the watcher was WOKEN by
      // the write (kqueue), not because it happened to look - it no longer looks every second.
      LINGXI_DOUBAO_WATCH_RESCAN: '600',
      LINGXI_DOUBAO_WATCH_DEBUG: '1',
    },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  let stderr = '';
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  try {
    // Whatever is in the log when the watcher starts is history; wait until it has started.
    assert.ok(await until(() => stderr.includes('watching'), 15000), `the watcher never started: ${stderr}`);
    appendFileSync(log, logLine('Register added blocker', '222'));
    assert.ok(await until(() => events.length >= 1), 'turn start never reported');
    assert.equal(events[0].taskId, '222', 'the line already in the log was replayed');
    assert.equal(events[0].state, 'running');
    assert.equal(events[0].origin, 'hook', 'a watcher event is the host speaking, not the model');
    assert.equal(events[0].session, '222');
    assert.equal(events[0].label, '帮我检查一下系统是否接入了 lingxi', 'the latest request names the bubble');
    assert.equal(readFileSync(join(state, 'active-conversation'), 'utf8'), '222');

    appendFileSync(log, '[x:INFO:CONSOLE(0)] [neotix] [agent-task] "{"event":"toolcall","data":{"agent_id":"a","name":"interaction.ask","sandbox_id":"s","seq":84,"status":"received"}}"\n');
    assert.ok(await until(() => events.length >= 2), 'a question to the user was not reported');
    assert.equal(events[1].state, 'needs_input');

    appendFileSync(log, logLine('Unregister blocker', '222'));
    assert.ok(await until(() => events.length >= 3), 'turn end never reported');
    assert.equal(events[2].state, 'completed');
    assert.equal(events[2].result, undefined, 'no readable reply must stay silent, never a stock "这一轮结束了"');
    assert.equal(events[2].summary, '本轮回复结束', 'the lifecycle summary lets the app suppress the bubble');
    assert.ok(!JSON.stringify(events[2]).includes('这一轮结束了'), 'the old stock line must be gone');
    assert.ok(!existsSync(join(state, 'active-conversation')), 'the finished conversation is still marked active');
    // 豆包's face is registered once for this app instance, not on every event.
    assert.equal(registrations.length, 1);
    assert.equal(registrations[0].id, 'doubao');

    // 豆包 rotates to a new log: a file that did not exist when the watcher started is read from
    // its first line, and noticed when it appears rather than at the next rescan.
    writeFileSync(join(doubao, 'sdk_storage/log/saman_2026.0930.1.log'), logLine('Register added blocker', '333'));
    assert.ok(await until(() => events.length >= 4), 'a turn in a newly rotated log was never reported');
    assert.equal(events[3].taskId, '333');
    assert.equal(events[3].state, 'running');

    const finalSystem = join(doubao, 'Profile 1/.doubao/agent_mode/workspace/.sessions/333/agents/m_x/system');
    mkdirSync(finalSystem, { recursive: true });
    writeFileSync(join(finalSystem, 'trajectory.jsonl'), JSON.stringify({ role: 'assistant', content: '豆包通知链路修好了。\n' + 'x'.repeat(6000) + '\n要继续检查吗？' }) + '\n');
    appendFileSync(join(doubao, 'sdk_storage/log/saman_2026.0930.1.log'), logLine('Unregister blocker', '333'));
    assert.ok(await until(() => events.length >= 5));
    assert.ok(events[4].result.startsWith('豆包通知链路修好了。'));
    assert.ok(events[4].result.endsWith('要继续检查吗？'));
    assert.equal(events[4].result.length, 4000);
    assert.ok(!events[4].summary.includes('通知链路修好了'), 'reply content must not enter persisted summaries');
    assert.equal(events[4].summary, '本轮回复结束');
  } finally {
    child.kill();
    server.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('while the personal plugin hooks are posting, the fallback watcher stays quiet', async () => {
  const root = mkdtempSync(join(tmpdir(), 'lingxi-doubao-watch-hooks-'));
  const doubao = join(root, 'Doubao');
  const log = join(doubao, 'sdk_storage/log/saman_2026.0930.0.log');
  mkdirSync(join(doubao, 'sdk_storage/log'), { recursive: true });
  writeFileSync(log, logLine('Register added blocker', '999'));
  writeFileSync(join(root, 'token'), 'x'.repeat(40));
  const state = join(root, 'state');
  mkdirSync(state, { recursive: true });

  const events = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      if (req.url === '/task-event') events.push(JSON.parse(body));
      res.setHeader('Content-Type', 'application/json');
      res.end(req.url === '/health' ? '{"ok":true,"startedAt":42}' : '{"ok":true}');
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const child = spawn('python3', [WATCH], {
    env: {
      PATH: process.env.PATH, TMPDIR: process.env.TMPDIR, HOME: root, LINGXI_DOUBAO_DIR: doubao,
      LINGXI_PORT: String(server.address().port), LINGXI_TOKEN_FILE: join(root, 'token'),
      LINGXI_DOUBAO_STATE: state, LINGXI_DOUBAO_WATCH_POLL: '0.05', LINGXI_DOUBAO_WATCH_RESCAN: '600',
      LINGXI_DOUBAO_WATCH_DEBUG: '1', LINGXI_DOUBAO_HOOKS_WINDOW: '3',
    },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  let stderr = '';
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  try {
    assert.ok(await until(() => stderr.includes('watching'), 15000), `the watcher never started: ${stderr}`);
    // The plugin's UserPromptSubmit just posted: it leaves the mark and the watcher must not
    // report the same turn start again.
    writeFileSync(join(state, 'plugin-hooks'), '');
    appendFileSync(log, logLine('Register added blocker', '999'));
    await new Promise((r) => setTimeout(r, 700));
    assert.equal(events.length, 0, 'watcher reported a turn the plugin hooks already reported');
    // Stop hook just posted: refresh the mark around the end of the turn too.
    writeFileSync(join(state, 'plugin-hooks'), '');
    appendFileSync(log, logLine('Unregister blocker', '999'));
    await new Promise((r) => setTimeout(r, 2600));
    assert.equal(events.length, 0, 'watcher repeated a turn end the plugin hooks already reported');
    assert.ok(stderr.includes('plugin hooks active'), 'the watcher should log why it skipped');
  } finally {
    child.kill();
    server.close();
    rmSync(root, { recursive: true, force: true });
  }
});
