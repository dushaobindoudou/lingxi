#!/usr/bin/env node
// Record the cat's stock lines (apps/lingxi/src/data/voice-lines.ts) in every voice 设置 / 声音 offers, into
// apps/lingxi/public/voice/<voice>/<key>.mp3, and list them in apps/lingxi/src/data/voice-pack.json - the app plays
// these at once, offline, with no edge-tts on the machine. Lines already recorded are kept; lines no longer in the list
// are removed. Run it after changing a line (test/voice.test.mjs fails until you do).
//
//   node scripts/build-voice-pack.mjs
// Needs edge-tts (uv tool install edge-tts) and the network. EDGE_TTS=<path> to use another one.
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { FIXED_LINES } from '../apps/lingxi/src/data/voice-lines.ts';
import { speakableText, voiceKey, VOICE_DELIVERY } from '../apps/lingxi/src/voice.ts';

const run = promisify(execFile);
const root = fileURLToPath(new URL('..', import.meta.url));
const out = join(root, 'apps/lingxi/public/voice');
const manifest = join(root, 'apps/lingxi/src/data/voice-pack.json');
const edgeTts = process.env.EDGE_TTS ?? [join(homedir(), '.local/bin/edge-tts'), '/opt/homebrew/bin/edge-tts', '/usr/local/bin/edge-tts'].find(existsSync);
if (!edgeTts) {
  console.error('edge-tts not found: uv tool install edge-tts (or set EDGE_TTS)');
  process.exit(1);
}
const signed = (n) => (n >= 0 ? `+${n}` : `${n}`);

const jobs = [];
const voices = {};
for (const [voice, { rate, pitch }] of Object.entries(VOICE_DELIVERY)) {
  mkdirSync(join(out, voice), { recursive: true });
  const keys = new Set();
  for (const line of FIXED_LINES) {
    const text = speakableText(line);
    if (!text) continue;
    const key = voiceKey(voice, rate, pitch, text);
    keys.add(key);
    const file = join(out, voice, `${key}.mp3`);
    if (!existsSync(file) || statSync(file).size === 0) jobs.push({ voice, rate, pitch, text, file });
  }
  voices[voice] = [...keys].sort();
  // lines no longer in the list
  for (const name of readdirSync(join(out, voice))) {
    if (!keys.has(name.replace(/\.mp3$/, ''))) rmSync(join(out, voice, name));
  }
}

let done = 0, failed = 0;
async function worker() {
  for (let job = jobs.shift(); job; job = jobs.shift()) {
    try {
      await run(edgeTts, ['--voice', job.voice, `--rate=${signed(job.rate)}%`, `--pitch=${signed(job.pitch)}Hz`,
        '--text', job.text, '--write-media', job.file], { timeout: 30000 });
      done++;
      console.log(`  ${job.voice}  ${job.text}`);
    } catch (error) {
      failed++;
      rmSync(job.file, { force: true });
      console.error(`  FAILED ${job.voice}  ${job.text}: ${String(error.stderr ?? error).trim().split('\n').pop()}`);
    }
  }
}
const total = jobs.length;
await Promise.all([worker(), worker(), worker()]);
if (failed) {
  console.error(`${failed} of ${total} lines failed - the pack is incomplete, run it again`);
  process.exit(1);
}
writeFileSync(manifest, `${JSON.stringify({ schemaVersion: 1, voices }, null, 2)}\n`);
console.log(`voice pack: ${done} recorded, ${Object.values(voices).reduce((n, keys) => n + keys.length, 0)} lines in ${Object.keys(voices).length} voices`);
