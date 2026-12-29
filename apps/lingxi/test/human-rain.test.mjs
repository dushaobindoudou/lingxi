import test from 'node:test';
import assert from 'node:assert/strict';
import { rainEnabled, rainParamsFromLooks } from '../src/human-rain.ts';

test('rain look state maps to upstream overlay params', () => {
  assert.deepEqual(rainParamsFromLooks({}), { density: 1, size: 1, speed: 1, trail: 1, wet: 1, highlight: 1 });
  assert.deepEqual(
    rainParamsFromLooks({
      rainDensity: '200', rainSize: '150', rainSpeed: '0',
      rainTrail: '125', rainWetness: '75', rainHighlights: '50',
    }),
    { density: 2, size: 1.5, speed: 0, trail: 1.25, wet: 0.75, highlight: 0.5 },
  );
  assert.equal(rainParamsFromLooks({ rainDensity: '999', rainSize: '1' }).density, 2);
  assert.equal(rainParamsFromLooks({ rainSize: '1' }).size, 0.5);
});

test('rain overlay only runs for explicit on values', () => {
  assert.equal(rainEnabled({}), false);
  assert.equal(rainEnabled({ raindrops: 'off' }), false);
  assert.equal(rainEnabled({ raindrops: 'on' }), true);
  assert.equal(rainEnabled({ raindrops: true }), true);
  assert.equal(rainEnabled(null), false);
});
