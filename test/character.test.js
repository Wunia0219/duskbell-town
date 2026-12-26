import { test } from 'node:test';
import assert from 'node:assert/strict';
import { advanceCharacter, character, expeditionBonuses, levelAt, xpForLevel } from '../src/character.js';
import { advanceRedHeart } from '../src/red-heart.js';
import { renderCard } from '../src/town-card.js';

const profile = {
  name: '旅人', stage: 'complete', experience: 8124, research: 30, balance: 120, catalog: [],
  bread: 2, courts: { spade: { research: 19 }, club: { research: 11 }, diamond: { research: 5 } }
};

test('level milestones, independent practice and story points, free respec and slot availability', () => {
  assert.equal(xpForLevel(80), 8124);
  assert.equal(xpForLevel(100), 42000);
  for (let level = 1; level <= 100; level++) {
    assert.equal(levelAt(xpForLevel(level)), level);
    if (level > 1) assert.equal(levelAt(xpForLevel(level) - 1), level - 1);
  }
  assert.equal(character(profile).free, 158);
  const trained = { ...profile, experience: 42000, life: { mastery: { gather: 10000, craft: 10000, fish: 10000 } },
    redHeartStory: { endingDay: 'today', bookmarks: { loss: 'today', history: 'today' } } };
  assert.equal(character(trained).total, 158 + 79 + 3);
  const spent = advanceCharacter(trained, 'build-preset-battle').profile;
  assert.equal(character(spent).free, 0);
  assert.equal(advanceCharacter(spent, 'build-add-luck'), null);
  assert.equal(character(advanceCharacter(spent, 'build-reset').profile).free, 240);
  assert.equal(character({ ...profile, attributes: { luck: 65 } }).values.luck, 69);
  assert.equal(advanceCharacter({ ...profile, courts: {} }, 'build-toggle-spade'), null);
  assert.equal(advanceCharacter(profile, 'build-add-constructor'), null);
  const customized = advanceCharacter(profile, 'build-add-sense').profile;
  const card = renderCard('42', { day: '2026-12-28', profile: customized, version: 99 }, 'character');
  assert.equal(card.components.length, 5);
  assert.ok(card.components.every(row => row.components.length <= 5));
});

test('gear changes combat and peaceful options only on new departures, and old fights still work', () => {
  const equipped = advanceCharacter(profile, 'build-wear-battle').profile;
  const { values } = character(equipped);
  assert.deepEqual([values.strength, values.vitality, values.agility, values.will], [26, 22, 18, 15]);
  const go = (p, action) => advanceRedHeart(p, 'heart-' + action, '2026-12-28').profile;
  const start = go(equipped, 'enter');
  assert.equal(advanceCharacter(start, 'build-toggle-heart').profile, undefined);
  let fight = go(start, 'fight');
  assert.equal(fight.expedition.health, 20);
  fight = go(fight, 'attack');
  assert.equal(fight.expedition.enemyHealth, 9);
  assert.equal(go(go(fight, 'defend'), 'attack').expedition.enemyHealth, 1);
  const old = { ...fight, expedition: { ...fight.expedition, bonuses: undefined, health: 12 } };
  assert.equal(go(old, 'attack').expedition.health, 4);
  const explorer = advanceCharacter(profile, 'build-wear-travel').profile;
  assert.ok(expeditionBonuses(explorer).hint);
  const observing = go(go(explorer, 'enter'), 'investigate');
  const negotiated = go(observing, 'negotiate');
  assert.ok(negotiated.expedition.negotiated);
  assert.equal(go(negotiated, 'door').expedition.result, 'success');
  assert.equal(advanceRedHeart(go(start, 'investigate'), 'heart-negotiate'), null);
});
