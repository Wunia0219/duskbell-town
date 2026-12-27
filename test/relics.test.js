import { test } from 'node:test';
import assert from 'node:assert/strict';
import { album, collect, collectionSize, crownTrips, relics, rollRelics, switchWish, wishLine } from '../src/relics.js';
import { itinerary } from '../src/itinerary.js';

const date = day => new Date(Date.UTC(2026, 0, day)).toISOString().slice(0, 10);
const traveler = () => ({ stage: 'complete', enrolledDay: date(1), departureDay: date(1),
  catalog: ['銀兔齒輪', '紅心工坊通行牌'], research: 1 });
const clear = (p, n, drops = [1, 1], key = 'heart') => collect(p, key, date(n), drops).profile;
const pick = (p, id, n) => switchWish(p, `wish-heart-${id}`, date(n)).profile;

test('each court has twenty unique relics and both slots use the five grade boundaries', () => {
  assert.equal(new Set(Object.values(relics).flat()).size, 80);
  for (const [tier, roll] of [0, 0.6, 0.85, 0.95, 0.99].entries()) {
    const values = [roll, 0, roll, 0.9999];
    assert.deepEqual(rollRelics(() => values.shift()), [tier * 4 + 1, tier * 4 + 4]);
  }
  const result = collect(traveler(), 'heart', date(1), [20, 20]);
  assert.equal(result.newCrown, true);
  assert.equal(result.profile.relics.heart.counts[20], 2);
  assert.equal(collectionSize(result.profile), 1);
  assert.equal(result.profile.catalog.length, 3);
  const old = { ...traveler(), catalog: ['紅心王冠'], research: 30 };
  assert.equal(collectionSize(old), 1);
  assert.equal(clear(old, 1).relics.heart.counts[20], 1);
  assert.equal(switchWish(old, 'wish-heart-20', date(1)), null);
});

test('two guarantees fill separate slots and do not create extra drops', () => {
  let p = { ...traveler(), research: 13 };
  for (let i = 1; i <= 16; i++) p = clear(p, i);
  assert.match(wishLine(p, 'heart', date(16)), /下次成功/);
  assert.equal(crownTrips(p, 'heart'), 1);
  const next = clear(p, 17);
  assert.deepEqual(next.relics.heart.counts, { 1: 32, 19: 1, 20: 1 });
  assert.equal(next.research, 30);
  assert.equal(next.relics.heart.wishes[19], undefined);
  assert.equal(switchWish(next, 'wish-heart-19', date(17)), null);
  assert.equal(next.relics.heart.visits, 30);
});

test('switching back twice shares seven days of grace while travel and time away keep the active wish running', () => {
  let p = traveler();
  for (let n = 1; n <= 6; n++) p = clear(p, n);
  p = pick(pick(p, 2, 6), 19, 9);
  assert.equal(p.relics.heart.wishes[19].grace, 4);
  p = pick(p, 2, 10);
  p = clear(p, 11, [1, 1], 'spade');
  p = pick(p, 19, 20);
  assert.deepEqual(p.relics.heart.wishes[19], { days: 13, misses: 6, grace: 0, since: date(20), paused: false });
  assert.match(wishLine(p, 'heart', date(62)), /55 天/);
  assert.match(wishLine(p, 'heart', date(63)), /下次成功/);
  assert.equal(clear(p, 63).relics.heart.counts[19], 1);
  const resumed = clear(pick(p, 2, 20), 30, [2, 3]);
  assert.match(wishLine(resumed, 'heart', date(33)), /16 天/);
});

test('day 85 catch-up spends only one shared opportunity and never substitutes a crown', () => {
  const p = clear(traveler(), 84);
  assert.equal(p.catchUpDay, undefined);
  const next = clear(p, 85);
  assert.deepEqual(next.relics.heart.counts, { 1: 2, 2: 1, 3: 1 });
  assert.equal(next.research, 4);
  assert.equal(next.catchUpDay, date(85));
  const blocked = clear(next, 91, [1, 1], 'club');
  assert.equal(blocked.courts.club.research, 1);
  assert.equal(blocked.relics.club.counts[1], 2);
  const again = clear(blocked, 92, [1, 1], 'club');
  assert.equal(again.courts.club.research, 4);
  assert.equal(again.relics.club.counts[2], 1);
  assert.equal(again.relics.club.returnPoints, 0);
  assert.equal(again.relics.club.visits, 2);
});

test('return points accrue after 112 days in 14-day increments, capped at three per visit', () => {
  assert.equal(clear(traveler(), 126).relics.heart.returnPoints, 0);
  assert.equal(clear(traveler(), 127).relics.heart.returnPoints, 1);
  let p = clear({ ...traveler(), research: 20 }, 169);
  assert.equal(p.relics.heart.returnPoints, 3);
  p = clear(p, 170);
  assert.equal(p.relics.heart.returnPoints, 4);
  assert.equal(p.research, 26);
  assert.equal(p.catalog.includes('紅心王冠'), false);
  assert.equal(crownTrips(p, 'heart'), 1);
  assert.equal(clear(p, 170).catalog.includes('紅心王冠'), true);
});

function almostComplete() {
  const p = { ...traveler(), research: 31, redHeartStory: { readActs: 8 }, courts: {}, relics: {} };
  for (const [key, names] of Object.entries(relics)) {
    p.catalog.push(names[19]);
    if (key !== 'heart') p.courts[key] = { research: 31, readActs: 8 };
    p.relics[key] = { counts: Object.fromEntries(names.map((_, i) => [i + 1, 1])) };
  }
  delete p.relics.heart.counts[19];
  return p;
}

test('last item by day 610 or earlier through the late wish, with the title awarded once', () => {
  const p = almostComplete();
  assert.equal(collectionSize(clear(p, 609)), 79);
  const full = collect(p, 'heart', date(610), [1, 1]);
  assert.equal(collectionSize(full.profile), 80);
  assert.equal(full.profile.relics.heart.counts[1], 2);
  assert.match(full.rewards.join(), /愚者行宮/);
  assert.doesNotMatch(collect(full.profile, 'heart', date(611), [1, 1]).rewards.join(), /愚者行宮/);
  assert.deepEqual(album(full.profile, 'heart', date(611)).choices, {});
  let early = p;
  for (let n = 546; n <= 548; n++) early = clear(early, n);
  assert.equal(collectionSize(clear(early, 548)), 79);
  assert.equal(collectionSize(clear(early, 549)), 80);
});

test('a single hint respects the four-point gap, actual visits and priority of unread memories over relics', () => {
  const p = { ...traveler(), experience: 8124, research: 3 };
  assert.equal(itinerary(p, 'heart'), null);
  p.research = 4;
  assert.equal(itinerary(p, 'heart').action, 'visit-club');
  p.research = 18;
  p.relics = { heart: { visits: 18 } };
  assert.equal(itinerary(p, 'heart').lines.length, 1);
  p.relics.heart.visits = 19;
  assert.match(itinerary(p, 'heart').lines[1], /改道後尚未達到鏡戰條件/);
  p.relics.heart.visits = 18;
  p.research = 25;
  assert.match(itinerary(p, 'heart').lines[1], /改道後尚未達到鏡戰條件/);
  const full = almostComplete();
  assert.equal(itinerary(full, 'club').action, 'red-heart');
  assert.equal(itinerary(full, 'heart'), null);
  full.courts.spade = { readActs: 7, research: 30 };
  assert.equal(itinerary(full, 'club').action, 'visit-spade');
  full.courts.spade.research = 31;
  assert.equal(itinerary(full, 'club').action, 'story-spade');
  full.courts.spade.readActs = 8;
  full.relics.heart.counts[19] = 1;
  assert.equal(itinerary(full, 'club'), null);
});
