import { test } from 'node:test';
import assert from 'node:assert/strict';
import { companions } from '../src/companion-stories.js';
import { accompany, advanceCompanion, availableSkills, companionScene } from '../src/companions.js';
import { advanceRedHeart } from '../src/red-heart.js';
import { openGame } from '../src/store.js';

test('one peaceful traveler can meet all eight without spending an extra trip, and read each choice', t => {
  let now = Date.parse('2026-12-26T12:00:00+08:00');
  const game = openGame(':memory:', () => now);
  t.after(() => game.close());
  const read = () => game.read('peace');
  const apply = (action, value) => {
    const result = game.apply('peace', read().version, action, value);
    assert.ok(result.receipt, action);
    return result.profile;
  };
  apply('name', '小秋');
  apply('avatar', 'braid');
  apply('mask', 'plain');
  apply('origin', 'farmer');
  apply('enroll');
  apply('clue', 'gear');
  for (const action of ['enter', 'clear', 'report', 'life-gather', 'life-craft', 'life-fish']) apply(action);
  apply('pet-slime-invite');
  for (const suffix of ['', '-club', '-spade', '-diamond']) {
    if (read().profile.trips.count === 2) now += 86400000;
    apply('heart-enter' + suffix);
    apply('heart-investigate');
    apply('heart-observe');
    apply('heart-door');
  }
  const before = read().profile;
  assert.equal(before.friends.slime.bond, 20);
  for (const [key, story] of Object.entries(companions)) {
    if (key !== 'slime') {
      apply(`pet-${key}-invite`);
      apply(`pet-${key}-follow`);
    }
    for (const [i, [, answer]] of story.choices.entries()) {
      const updated = apply(`pet-${key}-talk-${i}`, read().day);
      assert.ok(companionScene(updated, read().day, key).lines.includes(answer));
    }
  }
  const after = read().profile;
  assert.equal(Object.keys(after.friends).length, 8);
  assert.equal(after.friends.slime.bond, 35);
  assert.equal(after.friends.stone.bond, 0);
  assert.equal(after.experience, before.experience + 5);
  assert.equal(after.balance, before.balance);
  assert.deepEqual(after.trips, before.trips);
  assert.deepEqual(after.life, before.life);
});

test('all 24 assists respect thresholds, prevent repeat use and apply stated damage, guard and healing', () => {
  for (const key of Object.keys(companions)) {
    for (const [bond, count] of [[0, 1], [299, 1], [300, 2], [699, 2], [700, 3]]) {
      const profile = { stage: 'complete', companion: key, friends: { [key]: { bond } },
        expedition: { phase: 'fight', round: 1, health: 6, enemyHealth: 14 } };
      const moves = availableSkills(profile);
      assert.equal(moves.length, count);
      if (count < 3) assert.equal(advanceRedHeart(profile, `heart-assist-${count}`), null);
      for (const [i, move] of moves.entries()) {
        const result = advanceRedHeart(profile, `heart-assist-${i}`).profile;
        assert.equal(result.expedition.health, Math.max(0, 6 + move.heal - (8 - move.guard)));
        assert.equal(result.expedition.enemyHealth, 14 - 2 - move.bonus);
        assert.equal(result.expedition.assist, move.name);
        assert.equal(advanceRedHeart(result, 'heart-assist-0'), null);
      }
    }
  }
});

test('bond never exceeds the daily or lifetime cap and each keepsake stays hidden until 1000', () => {
  for (const [key, story] of Object.entries(companions)) {
    const profile = { stage: 'complete', companion: key, experience: 30,
      friends: { [key]: { bond: 996 } }, bondToday: { day: 'today', earned: 27 } };
    const almost = accompany(profile, 'today').profile;
    assert.equal(almost.friends[key].bond, 999);
    assert.equal(accompany(almost, 'today').gain, 0);
    assert.ok(!companionScene(almost, 'today', key).lines.includes(story.keepsake[1]));
    const full = advanceCompanion(almost, `pet-${key}-talk-0`, 'tomorrow').profile;
    assert.equal(full.friends[key].bond, 1000);
    assert.equal(full.bondToday.earned, 1);
    assert.ok(companionScene(full, 'tomorrow', key).lines.includes(story.keepsake[1]));
    assert.equal(accompany(full, 'later').gain, 0);
  }
});
