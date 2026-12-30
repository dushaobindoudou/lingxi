import test from 'node:test';
import assert from 'node:assert/strict';

import { HUMAN_EXPRESSIONS } from '../src/human-rig-animator.ts';
import { BUILT_IN_EXPRESSIONS } from '../src/rig/art.ts';
import { resolveExpressionAlias } from '../src/anim/action-aliases.ts';
import {
  InteractionEscalator,
  escalatedCatReaction,
  reactionForZone,
} from '../src/human-interactions.ts';

test('all 16 human emotions map directly to built-in cat expressions', () => {
  assert.equal(HUMAN_EXPRESSIONS.length, 16);
  for (const expr of HUMAN_EXPRESSIONS) {
    assert.ok(
      Object.prototype.hasOwnProperty.call(BUILT_IN_EXPRESSIONS, expr),
      `missing cat BUILT_IN_EXPRESSIONS entry for ${expr}`,
    );
    assert.equal(resolveExpressionAlias(expr, Object.keys(BUILT_IN_EXPRESSIONS)), expr);
  }
});

test('InteractionEscalator counts consecutive zone hits and resets cleanly', () => {
  const esc = new InteractionEscalator(5000);
  assert.equal(esc.hit('head', 1000), 1);
  assert.equal(esc.hit('head', 2500), 2);
  assert.equal(esc.hit('head', 5000), 3);
  // Switching zone resets count
  assert.equal(esc.hit('hosiery', 5500), 1);
  // Waiting past window resets count
  assert.equal(esc.hit('hosiery', 12000), 1);
});

test('human zone reactions escalate distinctly from cute/shy to tsundere/angry with no character names', () => {
  const zones = ['head', 'hair', 'torso', 'hosiery', 'shoes'];
  const names = ['刻晴', '黄泉', '镜流', '八重神子', '神子', '雷电', '将军', '芙宁娜'];
  for (const z of zones) {
    const seq = [1, 2, 3, 4].map((n) => reactionForZone('keqing', z, n));
    const uniqueExprs = new Set(seq.map((r) => r.expression));
    assert.ok(uniqueExprs.size >= 3, `expected >= 3 distinct expressions on zone ${z}, got ${[...uniqueExprs]}`);
    for (const r of seq) {
      assert.ok(r.line.length > 0);
      assert.ok(HUMAN_EXPRESSIONS.includes(r.expression));
      for (const nm of names) {
        assert.ok(!r.line.includes(nm), `spoken line for ${z} should not read name "${nm}": ${r.line}`);
      }
    }
  }
  assert.equal(reactionForZone('raiden', 'hosiery', 3).expression, '生气');
  assert.equal(reactionForZone('furina', 'head', 2).expression, '心动');
  assert.equal(reactionForZone('yaemiko', 'head', 3).expression, '害羞');
  assert.equal(reactionForZone('keqing', 'head', 4).expression, '傲娇');
});

test('cat zone reactions escalate distinctly across nose, paw, and body', () => {
  for (const z of ['nose', 'paw', 'body'] ) {
    const seq = [1, 2, 3, 4].map((n) => escalatedCatReaction(z, n));
    const uniqueExprs = new Set(seq.map((r) => r.expression));
    assert.equal(uniqueExprs.size, 4, `expected 4 distinct cat expressions on ${z}, got ${[...uniqueExprs]}`);
    for (const r of seq) {
      assert.ok(Object.prototype.hasOwnProperty.call(BUILT_IN_EXPRESSIONS, r.expression));
    }
  }
  assert.equal(escalatedCatReaction('paw', 4).expression, '生气');
  assert.equal(escalatedCatReaction('paw', 4).sound, 'grumble');
  assert.equal(escalatedCatReaction('nose', 2).expression, '心动');
  assert.equal(escalatedCatReaction('nose', 4).expression, '傲娇');
});
