import { test } from 'node:test';
import assert from 'node:assert/strict';
import { advanceCharacter, character, expeditionBonuses, levelAt, outfittingStatus, professionScene, xpForLevel } from '../src/character.js';
import { advanceRedHeart, combatTurn } from '../src/red-heart.js';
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
  const go = (p, action) => advanceRedHeart(p, 'heart-' + action, '2026-12-28', undefined, () => 0).profile;
  const start = go(equipped, 'enter');
  assert.equal(advanceCharacter(start, 'build-toggle-heart').profile, undefined);
  let fight = go(start, 'fight');
  assert.equal(fight.expedition.health, 20);
  fight = go(fight, 'attack');
  assert.equal(fight.expedition.enemyHealth, 9);
  assert.equal(go(go(fight, 'defend'), 'attack').expedition.enemyHealth, 1);
  const old = { ...fight, expedition: { ...fight.expedition, bonuses: undefined, health: 12 } };
  delete old.expedition.battle;
  assert.equal(go(old, 'attack').expedition.health, 4);
  const explorer = advanceCharacter(profile, 'build-wear-travel').profile;
  assert.ok(expeditionBonuses(explorer).hint);
  const observing = go(go(explorer, 'enter'), 'investigate');
  const negotiated = go(observing, 'negotiate');
  assert.ok(negotiated.expedition.negotiated);
  assert.equal(go(negotiated, 'door').expedition.result, 'success');
  assert.equal(advanceRedHeart(go(start, 'investigate'), 'heart-negotiate'), null);
});

test('vitality reduces defended damage at its thresholds without changing ordinary strikes', () => {
  for (const [vitality, bonus] of [[10, 0], [15, 0], [16, 1], [21, 1], [22, 2], [40, 2]]) {
    const expedition = { phase: 'fight', health: 12, enemyHealth: 14, round: 1, bonuses: { vitality } };
    const turn = combatTurn(expedition);
    assert.equal(turn.damage, 8);
    assert.equal(turn.guarded, 2 - bonus);
    const defended = advanceRedHeart({ ...profile, expedition }, 'heart-defend').profile.expedition;
    assert.equal(defended.health, 10 + bonus);
  }
});

test('player status resistance uses effective attributes locked at departure', () => {
  const day = '2026-12-28';
  for (const [court, attribute, kind, strikeRound] of [
    ['diamond', 'will', 'curse', 4], ['club', 'vitality', 'poison', 4], ['spade', 'will', 'fear', 1]
  ]) {
    for (const [points, turns] of [[0, 2], [5, 2], [6, 1], [11, 1], [12, 0]]) {
      let traveler = profile;
      for (let i = 0; i < points; i++) traveler = advanceCharacter(traveler, `build-add-${attribute}`).profile;
      const departed = advanceRedHeart(traveler, `heart-enter-${court}`, day, undefined, () => 0.9).profile;
      assert.equal(departed.expedition.bonuses[attribute], 10 + points);
      const fight = advanceRedHeart(departed, 'heart-fight', day).profile;
      const { battle } = fight.expedition;
      const expedition = { ...fight.expedition, round: strikeRound, battle: { ...battle, wave: battle.waves.length - 1 } };
      // A profile different from the saved allocation must not change the trip's preview or resistance.
      const frozen = { ...fight, attributes: { [attribute]: 24 }, expedition };
      assert.equal(combatTurn(expedition, frozen).incomingCondition.turns, turns);
      const braced = advanceRedHeart(frozen, 'heart-defend', day).profile.expedition;
      assert.deepEqual(braced.playerCondition, turns ? { kind, turns } : undefined);

      const protectedFight = { ...frozen, expedition: { ...expedition, shield: { capacity: 7, turns: 1 } } };
      const protectedTraveler = advanceRedHeart(protectedFight, 'heart-defend', day).profile.expedition;
      assert.equal(protectedTraveler.health, expedition.health);
      assert.equal(protectedTraveler.playerCondition, undefined);
    }
  }
  const equipped = advanceCharacter(profile, 'build-toggle-diamond').profile;
  assert.equal(expeditionBonuses(equipped).will, 15);
  const trained = advanceCharacter(equipped, 'build-add-will').profile;
  assert.equal(expeditionBonuses(trained).will, 16);
});

test('outfitting opens after both level and successful-visit gates and treats unequipped owned gear as filled', () => {
  const old = { ...profile, courts: { spade: { research: 30 }, club: { research: 30 } }, research: 16,
    gear: { heart: 'travel', spade: null }, relics: { heart: { visits: 15 } } };
  const status = p => outfittingStatus(p).status;
  assert.equal(status(old), 'locked');
  const ready = { ...old, relics: {} };
  assert.equal(outfittingStatus(ready).visits, 76);
  assert.equal(status({ ...ready, experience: xpForLevel(80) - 1 }), 'locked');
  assert.equal(status(ready), 'available');
  assert.equal(status({ ...ready, experience: xpForLevel(81) }), 'available');
  assert.deepEqual(outfittingStatus(ready).missing.map(slot => slot.key), ['diamond']);
  assert.equal(status({ ...ready, successfulTrips: 125 }), 'available');
  assert.equal(status({ ...ready, successfulTrips: 126 }), 'expired');
  const allOwned = { ...ready, courts: { ...ready.courts, diamond: { research: 1 } }, gear: {} };
  assert.equal(status(allOwned), 'complete');
  assert.equal(advanceCharacter(allOwned, 'build-accept-outfitting').profile, undefined);
  assert.equal(advanceCharacter({ ...ready, expedition: { phase: 'approach' } }, 'build-accept-outfitting').profile, undefined);
});

test('professions recognize completed experiences without a level requirement', () => {
  const novice = { ...profile, experience: 0 };
  const cases = [
    ['detective', { purseCase: { witness: true, evidence: true } }, { purseCase: { closedDay: '2026-12-28' } }, '偵探'],
    ['artisan', { life: { mastery: { gather: 25, fish: 25 } } }, { life: { mastery: { gather: 25, fish: 25, craft: 25 } } }, '生活職人'],
    ['merchant', { exchange: { muted: true } }, { exchange: { date: '2026-12-28', holdings: {} } }, '契約商人'],
    ['guardian', { expedition: { phase: 'ended', result: 'success', observed: true } },
      { battleRecord: { departures: 8, deaths: 2, bossWins: { club: '2026-12-28' } } }, '鐵衛']
  ];
  for (const [id, incomplete, completed, name] of cases) {
    assert.equal(advanceCharacter({ ...novice, ...incomplete }, `build-profession-${id}`).profile, undefined);
    const ready = { ...novice, ...completed };
    assert.equal(professionScene(ready).options[id], name);
    const selected = advanceCharacter(ready, `build-profession-${id}`);
    assert.deepEqual(selected.profile, { ...ready, profession: id });
    assert.equal(selected.silver, 0);
    assert.deepEqual(expeditionBonuses(selected.profile), expeditionBonuses(ready));
    assert.equal(advanceCharacter({ ...ready, expedition: { phase: 'fight' } }, `build-profession-${id}`).profile, undefined);
  }
  assert.equal(professionScene({ ...novice, honey: { closed: '2026-12-28' } }).options.detective, '偵探');
  assert.equal(advanceCharacter(novice, 'build-profession-constructor'), null);
  assert.equal(advanceCharacter({ ...novice, profession: 'detective' }, 'build-preset-profession'), null);
});
