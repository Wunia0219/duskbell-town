import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ContainerBuilder } from 'discord.js';
import { encounters, chooseEncounter, drawEncounter, encounterBook, trailScene } from '../src/encounters.js';
import { advanceRedHeart, combatTurn } from '../src/red-heart.js';
import { renderCard } from '../src/town-card.js';
import { framedReply } from '../src/card-frame.js';
import { courtProgress, courts } from '../src/courts.js';
import { canStartMirror } from '../src/mirror-duel.js';
import { xpForLevel } from '../src/character.js';

const day = '2026-12-27';
const base = { stage: 'complete', name: '旅人', balance: 174, bread: 2, torch: 2, materials: 2,
  experience: 30, research: 1, catalog: ['銀兔齒輪'], departureDay: day };
const apply = (p, action, random = () => 0) => advanceRedHeart(p, action, day, undefined, random)?.profile;
const checkCard = (profile, page) => {
  const card = renderCard('42', { day, profile, version: 7 }, page);
  const [frame] = framedReply(card).components;
  new ContainerBuilder(frame).toJSON();
  assert.ok(frame.components.length <= 10 && card.components.length <= 5 && card.content.length <= 1800);
  const ids = card.components.flatMap(row => row.components.map(item => item.custom_id));
  assert.equal(new Set(ids).size, ids.length);
  return card;
};

test('all four journals have distinct scenes and reveal them gradually over the first five acts', () => {
  assert.deepEqual(Object.keys(encounters), Object.keys(courts));
  const titles = new Set();
  for (const stories of Object.values(encounters)) {
    const counts = [0, 0, 0, 0, 0];
    for (const [id, [act, title, intro, rest, look]] of Object.entries(stories)) {
      assert.match(id, /^[a-z]+$/);
      counts[act - 1]++;
      assert.ok(!titles.has(title), title);
      titles.add(title);
      assert.ok([title, intro, ...rest, ...look].every(value => value.trim().length));
      assert.notEqual(rest[0], look[0]);
      assert.notEqual(rest[1], look[1]);
    }
    assert.deepEqual(counts, [5, 5, 4, 3, 3]);
  }
  assert.equal(titles.size, 80);
});

for (const [key, stories] of Object.entries(encounters)) {
  const enter = key === 'heart' ? 'heart-enter' : `heart-enter-${key}`;
  test(`${key} has twenty encounters independent of drops and memories with both routes playable`, () => {
    assert.equal(Object.keys(stories).length, 20);
    assert.equal(new Set(Object.values(stories).map(([, title]) => title)).size, 20);
    for (const [id, [act, title, intro, rest, look]] of Object.entries(stories)) {
      const first = apply(base, enter);
      const run = { ...first.expedition, act, encounter: id };
      const pending = { ...first, expedition: run };
      const preview = checkCard(pending, 'trail');
      assert.ok(preview.content.includes(title) && preview.content.includes(intro));
      assert.ok(!preview.content.includes(rest[1]) && !preview.content.includes(look[1]));
      for (const choice of [0, 1]) {
        const action = `trail-${key}-${id}-${choice}`;
        const result = chooseEncounter(pending, action);
        assert.equal(result.silver, 0);
        const p = result.profile;
        assert.equal(chooseEncounter(p, action), null);
        assert.equal(chooseEncounter(p, `trail-${key}-${id}-${1 - choice}`), null);
        assert.deepEqual(p.trips, first.trips);
        assert.equal(p.balance, first.balance);
        assert.deepEqual(p.expedition.drops, first.expedition.drops);
        const view = checkCard(p, 'trail');
        assert.ok(view.content.includes(choice ? look[1] : rest[1]));
        assert.equal(trailScene(p.expedition).actions.length, 0);
        let fight = apply(p, 'heart-fight');
        assert.equal(fight.expedition.health, choice ? 12 : 14);
        for (const step of ['attack', 'defend', 'attack', 'attack', 'defend', 'attack']) {
          const { mirrorSide } = combatTurn(fight.expedition);
          const action = step === 'attack' && mirrorSide ? `mirror-${mirrorSide}` : step;
          fight = apply(fight, `heart-${action}`);
        }
        let calm = apply(p, 'heart-investigate');
        assert.equal(Boolean(calm.expedition.observed), Boolean(choice));
        if (!choice) calm = apply(calm, 'heart-observe');
        calm = apply(calm, 'heart-door');
        assert.equal(courtProgress(calm, key).research, courtProgress(fight, key).research);
        assert.deepEqual(calm.relics, fight.relics);
        for (const saved of [calm, fight]) {
          assert.deepEqual(saved.encounters[key][id], { day, route: saved === calm ? '和平調查' : '回合戰鬥', choice });
          assert.ok(checkCard(saved, `chronicle-${key}-${id}`).content.includes(choice ? look[1] : rest[1]));
          assert.equal(chooseEncounter(saved, `recall-${key}-${id}-${1 - choice}`), null);
        }
      }
    }
  });

  test(`${key} draws eligible entries without repeats, preserving skipped encounters for a free later response`, () => {
    let p = { ...base, balance: 999 };
    const seen = new Set();
    for (let i = 0; i < 20; i++) {
      const d = `2026-12-${String(1 + Math.floor(i / 2)).padStart(2, '0')}`;
      const move = action => { p = advanceRedHeart(p, action, d, undefined, () => 0.999).profile; };
      move(enter);
      const { encounter: id, act } = p.expedition;
      assert.ok(id && stories[id][0] <= act && !seen.has(id));
      seen.add(id);
      for (const action of ['heart-investigate', 'heart-observe', 'heart-door']) move(action);
      assert.deepEqual(JSON.parse(JSON.stringify(p)), p);
    }
    assert.equal(seen.size, 20);
    assert.equal(drawEncounter(p, key, 8, () => assert.fail('full book must not redraw')), undefined);
    const page = `chronicle-${key}`;
    const card = checkCard(p, page);
    assert.ok(card.content.includes('20/20'));
    assert.equal(Object.keys(encounterBook(p, key).menu).length, 20);
    const action = encounterBook(p, key).actions[0][0];
    const result = chooseEncounter(p, action);
    const { encounters: updated, ...rest } = result.profile;
    assert.deepEqual({ ...rest, encounters: p.encounters }, p);
    assert.equal(result.silver, 0);
    assert.equal(chooseEncounter(result.profile, action), null);
    assert.equal(Object.values(updated[key]).filter(row => row.choice === 0).length, 1);
  });
}

test('invalid options, retreat, defeat and in-progress legacy saves do not manufacture entries', () => {
  const run = apply(base, 'heart-enter');
  assert.equal(run.expedition.encounter, 'bench');
  for (const action of ['trail-heart-cup-1', 'trail-club-bench-1', 'trail-heart-bench-3', 'recall-heart-bench-0',
    'trail-constructor-bench-0', 'trail-heart-constructor-0']) assert.equal(chooseEncounter(run, action), null);
  const chosen = chooseEncounter(run, 'trail-heart-bench-0').profile;
  const retreat = apply(chosen, 'heart-retreat');
  assert.equal(retreat.encounters, undefined);
  assert.equal(apply(retreat, 'heart-enter').expedition.bonuses.health, 0);
  let fight = apply(chosen, 'heart-fight');
  assert.equal(chooseEncounter(fight, 'trail-heart-bench-1'), null);
  for (let turn = 0; turn < 5; turn++) fight = apply(fight, 'heart-attack');
  assert.equal(fight.expedition.result, 'defeat');
  assert.equal(fight.encounters, undefined);
  const legacy = { ...run, expedition: { day, act: 1, phase: 'investigate', observed: true } };
  const saved = apply(legacy, 'heart-door');
  assert.equal(saved.research, 2);
  assert.equal(saved.encounters, undefined);
  assert.equal(chooseEncounter(saved, 'recall-heart-bench-1'), null);
});

test('a boss wave saved before red-heart techniques still uses its saved heavy strike', () => {
  const legacy = { ...apply(base, 'heart-enter'), expedition: {
    court: 'heart', day, act: 1, phase: 'fight', round: 0, health: 12, enemyHealth: 18,
    battle: { label: '首領', wave: 2, waves: [
      { name: '巡廊銀兔', health: 7, heavy: 4 },
      { name: '雙兔前衛', health: 9, heavy: 8 },
      { name: '雙兔工坊統領', health: 18, heavy: 12 }
    ] }
  } };
  const ready = checkCard(legacy, 'home');
  assert.match(ready.content, /雙兔工坊統領正在蓄力，下回合會使出重擊/);
  assert.ok(!ready.components.some(row => row.components.some(item => item.label === '打斷蓄力')));
  assert.equal(apply(legacy, 'heart-interrupt'), undefined);
  const charged = apply(legacy, 'heart-attack');
  assert.match(checkCard(charged, 'home').content, /重擊將造成 12 點傷害，防禦可降至 3 點/);
  assert.equal(apply(charged, 'heart-defend').expedition.health, 9);
});

for (const [court, label] of [['club', '繫上纜繩'], ['spade', '破陣'], ['diamond', '攻擊左鏡']]) {
  test(`an old single-guard ${court} save continues from its existing turn`, () => {
    const legacy = { ...base, expedition: {
      court, day, act: 1, phase: 'fight', round: 1, health: 12, enemyHealth: 12, drops: [1, 2]
    } };
    const ready = checkCard(legacy, 'home');
    assert.ok(ready.content.includes(`${courts[court].guard} 12/14`));
    assert.match(ready.content, /重擊將造成 8 點傷害/);
    assert.ok(!ready.components.some(row => row.components.some(item => item.label === label)));
    if (court === 'diamond') {
      const preparing = { ...legacy, expedition: { ...legacy.expedition, round: 0 } };
      assert.doesNotMatch(checkCard(preparing, 'home').content, /鏡像線索/);
      assert.equal(apply(preparing, 'heart-mirror-left'), undefined);
    }
    const defended = apply(legacy, 'heart-defend');
    assert.equal(defended.expedition.round, 2);
    assert.equal(defended.expedition.health, 10);
    assert.equal(apply(defended, 'heart-attack').expedition.enemyHealth, 7);
  });
}

test('mirror duels need level 80, a boss and at least one independent path to eligibility', () => {
  const boss = { phase: 'approach', court: 'heart', act: 7, battle: { label: '首領' } };
  const trained = { ...base, experience: xpForLevel(80), research: 24, relics: { heart: { visits: 18 }, club: { visits: 45 } } };
  const fourCrowns = Object.values(courts).map(court => `${court.suit}王冠`);
  const visited = { ...trained, relics: { heart: { visits: 19 } } };
  assert.equal(canStartMirror(trained, boss), false);
  assert.equal(canStartMirror({ ...trained, catalog: fourCrowns.slice(0, 3) }, boss), false);
  assert.equal(canStartMirror(visited, boss), true);
  assert.equal(canStartMirror({ ...trained, catalog: fourCrowns }, boss), true);
  assert.equal(canStartMirror(trained, { ...boss, act: 8 }), true);
  assert.equal(canStartMirror({ ...visited, experience: xpForLevel(80) - 1, catalog: fourCrowns }, { ...boss, act: 8 }), false);
  assert.equal(canStartMirror(visited, { ...boss, battle: { label: '精英' } }), false);
  assert.equal(canStartMirror(visited, { ...boss, phase: 'investigate' }), false);
  assert.equal(canStartMirror({ ...trained, relics: undefined, research: 19 }, boss), true);
  assert.match(advanceRedHeart({ ...trained, expedition: boss }, 'heart-fight-mirror', day).notice, /尚未符合鏡戰資格/);
});
