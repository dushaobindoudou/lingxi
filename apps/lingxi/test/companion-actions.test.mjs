import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ABSTRACT_ACTIONS,
  isAbstractAction,
  normalizeToAbstractAction,
  resolveCompanionAction,
} from '../src/anim/companion-actions.ts';

test('every abstract action resolves distinctly for cat vs humanoid companions', () => {
  for (const act of ABSTRACT_ACTIONS) {
    assert.equal(isAbstractAction(act.id), true);
    const catResp = resolveCompanionAction('cat', act.id, 'lingxi', () => 0);
    const humanResp = resolveCompanionAction('human', act.id, 'furina', () => 0);
    assert.ok(catResp.clip.length > 0);
    assert.ok(humanResp.clip.length > 0);
    assert.ok(catResp.expression.length > 0);
    assert.ok(humanResp.expression.length > 0);
    // Humanoid responses never trigger cat-only meow/purr cues
    assert.equal(humanResp.sound, null);
  }
});

test('cute abstract action produces character-specific responses for different partners', () => {
  const catCute = resolveCompanionAction('cat', 'cute', 'lingxi', () => 0);
  const keqingCute = resolveCompanionAction('human', 'cute', 'keqing', () => 0);
  const furinaCute = resolveCompanionAction('human', 'cute', 'furina', () => 0);
  assert.equal(catCute.clip, 'belly-up');
  assert.equal(catCute.sound, 'purr');
  assert.equal(keqingCute.clip, 'shy');
  assert.equal(keqingCute.expression, '害羞');
  assert.equal(furinaCute.clip, 'wink-tilt');
  assert.equal(furinaCute.expression, '开心');
  assert.notEqual(keqingCute.line, furinaCute.line);
});

test('legacy clip aliases normalize cleanly to abstract actions', () => {
  assert.equal(normalizeToAbstractAction('paw-wave'), 'greet');
  assert.equal(normalizeToAbstractAction('belly-up'), 'cute');
  assert.equal(normalizeToAbstractAction('wink-tilt'), 'cute');
  assert.equal(normalizeToAbstractAction('celebrate'), 'happy');
});
