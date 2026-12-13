import test from 'node:test';
import assert from 'node:assert/strict';
import { speakableText, SPEAK_MAX, DEFAULT_VOICE_SETTINGS, VOICE_DELIVERY } from '../src/voice.ts';

test('emoji, kaomoji, links, code and markdown are not read out', () => {
  assert.equal(speakableText('喵～ 🎉 搞定啦！✨'), '喵～ 搞定啦！');
  assert.equal(speakableText('改好了 (๑•̀ㅂ•́)و✧'), '改好了');
  assert.equal(speakableText('看这里 https://example.com/x?y=1 就行'), '看这里 就行');
  assert.equal(speakableText('跑一下 `npm test` 吧'), '跑一下 吧');
  assert.equal(speakableText('**测试** 全部通过'), '测试 全部通过');
  assert.equal(speakableText('   '), '');
  assert.equal(speakableText('喵～～～'), '喵～');
});

test('a long line is cut at a sentence, else a pause, within the limit', () => {
  const long = '这一轮把写实猫的玩具动作全部改好了。接着又补了测试和截图，还顺手修了逗猫棒碰不到的问题，全部通过！';
  const said = speakableText(long);
  assert.equal(said, '这一轮把写实猫的玩具动作全部改好了。');
  const run = '我们先把框架搭起来，然后接上云夏的声音，再加上喵喵和呼噜的音效，最后做设置页里面的开关和音量调节，再把试听按钮也放上去';
  const cut = speakableText(run);
  assert.ok(run.length > SPEAK_MAX);
  assert.ok(cut.length <= SPEAK_MAX + 1 && cut.endsWith('…'), cut);
  assert.ok(!cut.includes('，…'));
});

test('sound is off until asked for, and every offered voice has a delivery', () => {
  assert.equal(DEFAULT_VOICE_SETTINGS.enabled, false);
  assert.equal(DEFAULT_VOICE_SETTINGS.sfx, false);
  assert.ok(VOICE_DELIVERY[DEFAULT_VOICE_SETTINGS.voice]);
});

import { existsSync, statSync } from 'node:fs';
import { FIXED_LINES } from '../src/data/voice-lines.ts';
import { PERFORMANCE_DUBBING } from '../src/fx/performance-dubbing.ts';
import { PERFORMANCES } from '../src/fx/performances.ts';
import { packedLine, voiceKey } from '../src/voice.ts';

test('every stock line ships recorded in every voice (run scripts/build-voice-pack.mjs after changing one)', () => {
  for (const voice of Object.keys(VOICE_DELIVERY)) {
    for (const line of FIXED_LINES) {
      const url = packedLine(voice, speakableText(line));
      assert.ok(url, `${voice} has no recording of "${line}"`);
      const file = new URL(`../public/${url}`, import.meta.url);
      assert.ok(existsSync(file) && statSync(file).size > 1000, `${url} is missing or empty`);
    }
  }
  assert.equal(packedLine(DEFAULT_VOICE_SETTINGS.voice, '一句没有录过的话'), null);
});

test('the pack names a line by its voice, delivery and text', () => {
  const a = voiceKey('v', 0, 10, '喵～');
  assert.match(a, /^[0-9a-f]{16}$/);
  assert.equal(a, voiceKey('v', 0, 10, '喵～'));
  assert.notEqual(a, voiceKey('v', 0, 11, '喵～'));
  assert.notEqual(a, voiceKey('w', 0, 10, '喵～'));
});

test('every set piece is dubbed, on its own beats, inside its running time', () => {
  const sounds = new Set(['meow', 'whoosh', 'tap', 'hiss', 'swipe', 'patter', 'sparkle', 'trickle', 'fart', 'plop', 'scratch']);
  for (const performance of PERFORMANCES) {
    const cues = PERFORMANCE_DUBBING[performance.id];
    assert.ok(cues?.length, `${performance.id} has no dubbing`);
    for (const cue of cues) {
      assert.ok(cue.say || cue.sound, `${performance.id} cue at ${cue.atMs} is empty`);
      if (cue.sound) assert.ok(sounds.has(cue.sound), cue.sound);
      assert.ok(cue.atMs >= 0 && cue.atMs + (cue.durationMs ?? 0) <= performance.durationMs, `${performance.id} cue at ${cue.atMs} overruns`);
    }
  }
  for (const id of Object.keys(PERFORMANCE_DUBBING)) assert.ok(PERFORMANCES.some((p) => p.id === id), `dubbing for unknown ${id}`);
});
