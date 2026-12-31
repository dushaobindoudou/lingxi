// Copies the recorded stock lines (apps/lingxi/src/data/voice-pack.json, made by scripts/build-voice-pack.mjs) into a
// build. A release has public/ switched off (vite.config.ts), so only what the pack lists goes in - and all of it: a
// listed recording that is missing fails the build rather than shipping a cat that falls back to the slow voice.
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const app = fileURLToPath(new URL('../apps/lingxi/', import.meta.url));

export function copyVoicePack(dist) {
  const pack = JSON.parse(readFileSync(join(app, 'src/data/voice-pack.json'), 'utf8'));
  let copied = 0;
  for (const [voice, keys] of Object.entries(pack.voices)) {
    mkdirSync(join(dist, 'voice', voice), { recursive: true });
    for (const key of keys) {
      const from = join(app, 'public/voice', voice, `${key}.mp3`);
      if (!existsSync(from)) throw new Error(`voice pack: ${voice}/${key}.mp3 is listed but missing - run node scripts/build-voice-pack.mjs`);
      copyFileSync(from, join(dist, 'voice', voice, `${key}.mp3`));
      copied++;
    }
  }
  // Copy genuine recorded cat meows & purr loop into release dist/sfx/cat/
  const catSfxSrc = join(app, 'public/sfx/cat');
  if (existsSync(catSfxSrc)) {
    const catSfxDst = join(dist, 'sfx', 'cat');
    mkdirSync(catSfxDst, { recursive: true });
    for (const entry of readdirSync(catSfxSrc)) {
      if (!entry.endsWith('.mp3')) continue;
      copyFileSync(join(catSfxSrc, entry), join(catSfxDst, entry));
      copied++;
    }
  }
  return copied;
}
