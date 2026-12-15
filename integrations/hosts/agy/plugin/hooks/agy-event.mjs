#!/usr/bin/env node
// Antigravity (agy) lifecycle hook -> 灵犀 local HTTP bridge (127.0.0.1:47811).
// Strictly outputs valid empty protojson `{}` on stdout and exits 0 so it never blocks agy.
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, basename } from 'node:path';
import { spawn } from 'node:child_process';

const PORT = Number(process.env.LINGXI_PORT || 47811);
const TOKEN_PATH =
  process.env.LINGXI_TOKEN_FILE
  || join(homedir(), 'Library', 'Application Support', 'com.dushaobin.lingxi-desktop', 'bridge-token');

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
        timeout: 700,
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': data.length,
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

function summarize(text, cwd) {
  const cleaned = String(text || '').replace(/\s+/g, ' ').trim();
  if (cleaned) return cleaned.slice(0, 80);
  if (cwd) return `${basename(cwd)} 会话`;
  return 'Antigravity 会话';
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

async function main() {
  const payload = await readStdin();
  const event = String(payload.hookEventName || '');
  const convId = String(payload.conversationId || 'default').slice(0, 64);
  const taskId = `agy-${convId}`;
  const summary = summarize(payload.lastUserInput, payload.cwd);
  const token = readToken();

  if (event === 'SessionStart') {
    const status = await postJson(
      '/agents',
      {
        id: 'agy',
        name: 'Antigravity',
        badge: 'AG',
        color: '#3186FF',
      },
      token,
    );
    if (status === 0 && process.env.LINGXI_AUTOSTART !== '0' && process.platform === 'darwin') {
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
  } else if (event === 'PreInvocation') {
    await postJson(
      '/task-event',
      {
        provider: 'agy',
        agent: 'agy',
        taskId,
        kind: 'chat',
        state: 'running',
        summary,
      },
      token,
    );
  } else if (event === 'Stop') {
    await postJson(
      '/task-event',
      {
        provider: 'agy',
        agent: 'agy',
        taskId,
        kind: 'chat',
        state: 'completed',
        summary,
      },
      token,
    );
  }
}

main()
  .catch(() => {})
  .finally(() => {
    process.stdout.write('{}\n');
    process.exit(0);
  });
