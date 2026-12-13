// Reaction-picking is pure logic, so it gets tested directly rather than by watching a cat.
import test from 'node:test';
import assert from 'node:assert/strict';
import { pickToyReaction, pickPointerReaction, pickAffectionLine, AFFECTION_LINES, STROKE_THRESHOLD_PX }
  from '../src/anim/interactions.ts';

test('a wand held still just out of reach makes the cat set up rather than walk over', () => {
  for (const roll of [0.1, 0.9]) {
    const reaction = pickToyReaction({ kind: 'feather', distance: 200, toySpeed: 10, held: false }, () => roll);
    assert.ok(reaction, 'should react');
    assert.ok(['stalk-crouch', 'pounce'].includes(reaction.clip), `got ${reaction.clip}`);
  }
});

test('a wand within reach is always gone for: a jump, or reared up and batted at', () => {
  assert.equal(pickToyReaction({ kind: 'feather', distance: 40, toySpeed: 30, held: false }, () => 0.1)?.clip, 'hop-catch');
  assert.equal(pickToyReaction({ kind: 'feather', distance: 40, toySpeed: 30, held: false }, () => 0.9)?.clip, 'rear-up');
});

test('a toy whipping past is chased, not posed at', () => {
  assert.equal(pickToyReaction({ kind: 'feather', distance: 40, toySpeed: 900, held: false }, () => 0.1), null);
  assert.equal(pickToyReaction({ kind: 'laser', distance: 600, toySpeed: 900, held: false }, () => 0.1), null);
});

test('a yarn ball held on the pointer is stretched for, not swatted out of your hand', () => {
  const reaction = pickToyReaction({ kind: 'yarn', distance: 40, toySpeed: 0, held: true }, () => 0.9);
  assert.equal(reaction?.clip, 'rear-up');
});

test('hovering is noticing; sustained travel over the cat is being stroked', () => {
  assert.equal(pickPointerReaction({ hovering: false, hoverMs: 9999, strokeDistance: 9999 }), null);
  // Just arrived - too soon to react at all.
  assert.equal(pickPointerReaction({ hovering: true, hoverMs: 100, strokeDistance: 0 }), null);
  // Parked on the cat: it looks up at you.
  assert.equal(pickPointerReaction({ hovering: true, hoverMs: 900, strokeDistance: 0 })?.kind, 'notice');
  // A hand moving back and forth: it settles and purrs. Travel is what distinguishes the two,
  // so a mouse parked for a long time must NOT count as stroking.
  assert.equal(pickPointerReaction({ hovering: true, hoverMs: 60000, strokeDistance: 10 })?.kind, 'notice');
  assert.equal(pickPointerReaction({ hovering: true, hoverMs: 400, strokeDistance: STROKE_THRESHOLD_PX })?.kind, 'stroke');
});

test('affection lines never repeat back to back', () => {
  let previous = null;
  for (let i = 0; i < 200; i += 1) {
    const line = pickAffectionLine(previous);
    assert.ok(AFFECTION_LINES.includes(line));
    assert.notEqual(line, previous);
    previous = line;
  }
});


test('wand contact does not starve the jump, and an active jump is never restarted', () => {
  const input={kind:'feather',distance:40,toySpeed:0,held:false};
  assert.equal(pickToyReaction({...input,playingClip:'toy-swat'},()=>0.1)?.clip,'hop-catch');
  assert.equal(pickToyReaction({...input,playingClip:'hop-catch'}),null);
  assert.equal(pickToyReaction({...input,playingClip:'belly-up'}),null);
});

test('a ball or a laser dot still rolling is run down, not stalked from halfway', () => {
  for (const kind of ['yarn', 'laser']) {
    for (const roll of [0.1, 0.9]) {
      assert.equal(pickToyReaction({ kind, distance: 200, toySpeed: 80, held: false }, () => roll), null);
    }
  }
});

test('a ball or a dot come to rest is sometimes stalked or pounced on, mostly just run down, one roll per stop', () => {
  for (const kind of ['yarn', 'laser']) {
    const at = (roll) => pickToyReaction({ kind, distance: 200, toySpeed: 5, held: false }, () => roll);
    assert.equal(at(0.1)?.clip, 'stalk-crouch');
    assert.equal(at(0.3)?.clip, 'pounce');
    const run = at(0.9);
    assert.equal(run?.clip, null);
    assert.ok(run.cooldownMs >= 2000, 'the decision to just run is held, not re-rolled next frame');
    // right beside it, it is batted where it lies
    assert.equal(pickToyReaction({ kind, distance: 100, toySpeed: 5, held: false }, () => 0.1), null);
  }
});
