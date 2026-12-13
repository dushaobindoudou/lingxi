import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeBondTier,
  defaultCompanionStats,
  pickCuteMoment,
  pickTimeGreeting,
  pickTreatLine,
  rolloverCompanionStats,
} from '../src/companion/healing.ts';
import {
  ACCESSORIES,
  DEFAULT_ACCESSORY_ID,
  nextAccessoryId,
  normalizeAccessoryId,
} from '../src/rig/stylized-accessories.ts';

test('companion stats roll over cleanly on a new calendar day while keeping lifetime totals', () => {
  const day1 = new Date(2026, 11, 6, 14, 0, 0);
  const day2 = new Date(2026, 11, 7, 9, 0, 0);
  const stats = {
    ...defaultCompanionStats(day1),
    todayMinutes: 45,
    todayTreats: 3,
    todayPets: 6,
    totalTreats: 3,
    totalPets: 6,
  };
  const sameDay = rolloverCompanionStats(stats, day1);
  assert.equal(sameDay.daysTogether, 1);
  assert.equal(sameDay.todayMinutes, 45);

  const nextDay = rolloverCompanionStats(stats, day2);
  assert.equal(nextDay.daysTogether, 2);
  assert.equal(nextDay.todayMinutes, 0);
  assert.equal(nextDay.todayTreats, 0);
  assert.equal(nextDay.totalTreats, 3);
  assert.equal(nextDay.totalPets, 6);
});

test('bond tiers grow warmly with days together, treats, and petting', () => {
  const fresh = defaultCompanionStats();
  assert.equal(computeBondTier(fresh).level, 1);
  const close = { ...fresh, daysTogether: 5, totalTreats: 8, totalPets: 12 };
  assert.ok(computeBondTier(close).level >= 3);
  const max = { ...fresh, daysTogether: 30, totalTreats: 30, totalPets: 40 };
  const tier = computeBondTier(max);
  assert.equal(tier.level, 5);
  assert.equal(tier.nextPoints, null);
});

test('treat lines, cute moments, and time-of-day greetings stay varied and non-empty', () => {
  const t1 = pickTreatLine(null, () => 0);
  const t2 = pickTreatLine(t1, () => 0);
  assert.notEqual(t1, t2);

  const m1 = pickCuteMoment(null, () => 0);
  const m2 = pickCuteMoment(m1.line, () => 0);
  assert.notEqual(m1.line, m2.line);
  assert.ok(m1.clip && m1.expression);

  for (const hour of [7, 12, 16, 20, 1]) {
    const line = pickTimeGreeting(hour, '灵犀', () => 0);
    assert.ok(line.length > 4);
  }
});

test('accessory ids normalize safely and cycle through the full wardrobe', () => {
  assert.equal(normalizeAccessoryId('unknown-hat'), DEFAULT_ACCESSORY_ID);
  assert.equal(normalizeAccessoryId('sprout'), 'sprout');
  const seen = new Set();
  let cur = DEFAULT_ACCESSORY_ID;
  for (let i = 0; i < ACCESSORIES.length; i++) {
    seen.add(cur);
    cur = nextAccessoryId(cur);
  }
  assert.equal(seen.size, ACCESSORIES.length);
  assert.equal(cur, DEFAULT_ACCESSORY_ID);
});
