#!/usr/bin/env node
// 冒烟测试：按 package/mcp.json 里写的方式真正启动一次连接器，走一遍 MCP 握手。
//
//   node smoke.mjs            # 握手 + 列工具
//   node smoke.mjs --call     # 再真的调一次 lingxi_state（需要应用在跑）
//
// 验的是「审核沙箱会怎么看到这个连接器」：命令能不能起、工具列不列得出来、
// 应用缺失时是不是一句可读的话而不是崩溃。

import { spawn } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';

const HERE = dirname(fileURLToPath(import.meta.url));
// 在仓库里跑时配置在 package/ 下；在解包目录里跑时就在旁边。两处都认，冒烟才验得到真产物。
const CONFIG = [join(HERE, 'package/mcp.json'), join(HERE, 'mcp.json')].find((p) => existsSync(p));
if (!CONFIG) {
  console.error('找不到 mcp.json（既不在 package/ 下，也不在本目录）');
  process.exit(1);
}
const cfg = JSON.parse(readFileSync(CONFIG, 'utf8'));
const [name, server] = Object.entries(cfg.mcpServers)[0];
const expectCall = process.argv.includes('--call');

const child = spawn(server.command, server.args ?? [], {
  stdio: ['pipe', 'pipe', 'inherit'],
  env: { ...process.env, ...(server.env ?? {}), ...(server.staticEnv ?? {}) },
});

const lines = createInterface({ input: child.stdout });
const waiting = new Map();
let nextId = 1;

lines.on('line', (line) => {
  let frame;
  try {
    frame = JSON.parse(line);
  } catch {
    console.error('  非 JSON 输出:', line.slice(0, 200));
    return;
  }
  const settle = waiting.get(frame.id);
  if (settle) {
    waiting.delete(frame.id);
    settle(frame);
  }
});

function request(method, params) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${method} 超时 15s`)), 15_000);
    waiting.set(id, (frame) => {
      clearTimeout(timer);
      resolve(frame);
    });
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
  });
}

function notify(method, params) {
  child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method, params })}\n`);
}

let failed = 0;
const check = (ok, label, detail = '') => {
  console.log(`  ${ok ? '✓' : '✗'} ${label}${detail ? `：${detail}` : ''}`);
  if (!ok) failed += 1;
};

try {
  console.log(`— 冒烟：${name} ← ${server.command} ${(server.args ?? []).join(' ')}`);

  const init = await request('initialize', {
    protocolVersion: '2024-11-05',
    capabilities: {},
    clientInfo: { name: 'lingxi-connector-smoke', version: '1.0.0' },
  });
  if (init.error) throw new Error(JSON.stringify(init.error));
  check(init.result?.serverInfo?.name === 'lingxi', 'initialize 成功',
    `${init.result?.serverInfo?.name} ${init.result?.serverInfo?.version}`);
  notify('notifications/initialized');

  const list = await request('tools/list', {});
  const tools = list.result?.tools ?? [];
  check(tools.length === 13, 'tools/list 返回 13 个工具', `${tools.length} 个`);
  check(tools.every((t) => t.description && t.inputSchema), '每个工具都有 description 和 inputSchema');

  const ping = await request('ping', {});
  check(!ping.error, 'ping 正常应答');

  if (expectCall) {
    const state = await request('tools/call', { name: 'lingxi_state', arguments: {} });
    const text = state.result?.content?.[0]?.text ?? '';
    // 应用没装/没开时这里是 isError + 一句人话，同样算通过——审核沙箱看到的就是这个。
    check(Boolean(text), state.result?.isError ? '应用不可用时返回了可读错误' : 'lingxi_state 返回了状态',
      text.replace(/\s+/g, ' ').slice(0, 120));
  }
} catch (error) {
  check(false, '握手失败', error.message);
} finally {
  child.stdin.end();
  child.kill();
}

console.log(failed === 0 ? '\n冒烟通过。' : `\n${failed} 项未通过。`);
process.exit(failed === 0 ? 0 : 1);
