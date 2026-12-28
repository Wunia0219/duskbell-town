import { test } from 'node:test';
import assert from 'node:assert/strict';
import { companions } from '../src/companion-stories.js';
import { accompany, advanceCompanion, availableSkills, companionScene } from '../src/companions.js';
import { drawCourtBattle } from '../src/court-battles.js';
import { advanceRedHeart, combatTurn } from '../src/red-heart.js';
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
        const protection = move.guard + (move.shield?.capacity ?? 0);
        const damage = move.control === 'fear' ? 1 : move.control ? 0 : Math.max(0, 8 - protection);
        assert.equal(result.expedition.health, Math.max(0, 6 + move.heal - damage));
        assert.equal(result.expedition.enemyHealth, 14 - 2 - move.bonus);
        assert.equal(result.expedition.assist, move.name);
        assert.equal(result.expedition.control, undefined);
        assert.equal(result.expedition.poison, undefined);
        assert.equal(result.expedition.burn, undefined);
        assert.equal(result.expedition.bleed, undefined);
        assert.equal(result.expedition.curse, undefined);
        assert.equal(result.expedition.shield, undefined);
        assert.deepEqual(result.expedition.regeneration, move.regeneration);
        assert.equal(result.expedition.paralysisOpening, move.control === 'paralyze' ? true : undefined);
        assert.equal(advanceRedHeart(result, 'heart-assist-0'), null);
      }
    }
  }
});

test('soft shield absorbs damage after defense and carries its remaining turn across a wave change', () => {
  const profile = { stage: 'complete', companion: 'slime', friends: { slime: { bond: 300 } },
    expedition: { phase: 'fight', health: 12, enemyHealth: 14, round: 0 } };
  const protectedTraveler = advanceRedHeart(profile, 'heart-assist-1').profile;
  assert.deepEqual(protectedTraveler.expedition.shield, { capacity: 7, turns: 1 });
  const defended = advanceRedHeart(protectedTraveler, 'heart-defend').profile.expedition;
  assert.match(defended.detail, /護盾吸收了 2 點傷害。護盾已到期/);
  assert.equal(defended.health, 12);
  assert.equal(defended.shield, undefined);

  const battle = drawCourtBattle('heart', () => 0.5);
  const woundedFoe = { ...profile, expedition: { ...profile.expedition, battle, enemyHealth: 2 } };
  const nextWave = advanceRedHeart(woundedFoe, 'heart-assist-1').profile;
  assert.equal(nextWave.expedition.battle.wave, 1);
  assert.deepEqual(nextWave.expedition.shield, { capacity: 7, turns: 1 });
  assert.equal(advanceRedHeart(nextWave, 'heart-assist-1'), null);
  assert.equal(advanceRedHeart(nextWave, 'heart-retreat').profile.expedition.shield, undefined);
  const expired = advanceRedHeart(nextWave, 'heart-defend').profile.expedition;
  assert.equal(expired.shield, undefined);
  assert.match(expired.detail, /護盾已到期/);
});

test('soft shield absorbs a boss strike during activation and leaves reflected damage separate', () => {
  const battle = drawCourtBattle('diamond', () => 0.9);
  const enemyHealth = battle.waves.at(-1).health;
  const profile = { stage: 'complete', companion: 'slime', friends: { slime: { bond: 300 } },
    expedition: { phase: 'fight', court: 'diamond', battle: { ...battle, wave: battle.waves.length - 1 },
      supported: true, health: 12, enemyHealth, round: 1 } };
  const shielded = advanceRedHeart(profile, 'heart-assist-1').profile.expedition;
  assert.equal(shielded.enemyHealth, enemyHealth);
  assert.equal(shielded.health, 10);
  assert.deepEqual(shielded.shield, { capacity: 1, turns: 1 });
  assert.match(shielded.detail, /鏡面把 2 點傷害折回.*護盾吸收了 6 點傷害/);
});

test('cell regeneration follows immediate healing, respects boosted max health and expires even at full life', () => {
  const profile = { stage: 'complete', companion: 'slime', friends: { slime: { bond: 700 } },
    expedition: { phase: 'fight', health: 11, enemyHealth: 14, round: 0, bonuses: { health: 4 } } };
  const restored = advanceRedHeart(profile, 'heart-assist-2').profile;
  assert.equal(restored.expedition.health, 16);
  assert.match(restored.expedition.detail, /回復 5 點生命/);
  assert.deepEqual(restored.expedition.regeneration, { healing: 2, turns: 2 });
  const defended = advanceRedHeart(restored, 'heart-defend').profile;
  assert.equal(defended.expedition.health, 14);
  assert.match(defended.expedition.detail, /再生回復 0 點生命.*重擊造成 2 點傷害/);
  assert.deepEqual(defended.expedition.regeneration, { healing: 2, turns: 1 });
  const expired = advanceRedHeart(defended, 'heart-defend').profile.expedition;
  assert.equal(expired.health, 16);
  assert.equal(expired.regeneration, undefined);
});

test('cell regeneration carries across waves and clears when leaving combat', () => {
  const battle = drawCourtBattle('heart', () => 0.5);
  const profile = { stage: 'complete', bread: 1, companion: 'slime', friends: { slime: { bond: 700 } },
    expedition: { phase: 'fight', battle, health: 2, enemyHealth: 2, round: 0 } };
  const nextWave = advanceRedHeart(profile, 'heart-assist-2').profile;
  assert.equal(nextWave.expedition.battle.wave, 1);
  assert.equal(nextWave.expedition.health, 8);
  assert.deepEqual(nextWave.expedition.regeneration, { healing: 2, turns: 2 });
  assert.equal(advanceRedHeart(nextWave, 'heart-assist-2'), null);
  assert.equal(advanceRedHeart(nextWave, 'heart-retreat').profile.expedition.regeneration, undefined);
  const recovered = advanceRedHeart(nextWave, 'heart-defend').profile.expedition;
  assert.equal(recovered.health, 10);
  assert.deepEqual(recovered.regeneration, { healing: 2, turns: 1 });
  const fed = advanceRedHeart(nextWave, 'heart-bread').profile;
  assert.equal(fed.bread, 0);
  assert.equal(fed.expedition.health, 12);
  assert.match(fed.expedition.detail, /黑麥麵包，回復 4 點生命。再生回復 0 點生命/);
  assert.deepEqual(fed.expedition.regeneration, { healing: 2, turns: 1 });
});

test('all four boss final waves apply companion effect resistance with every battle modifier', () => {
  for (const court of ['heart', 'club', 'spade', 'diamond']) {
    const battle = drawCourtBattle(court, () => 0.9);
    for (const modifier of [{}, { supported: true }, { mirrorDuel: true }]) {
      const expedition = { phase: 'fight', court, battle: { ...battle, wave: battle.waves.length - 1 },
        health: 12, enemyHealth: battle.waves.at(-1).health, round: court === 'diamond' ? 3 : 0, ...modifier };
      const profile = { stage: 'complete', companion: 'slime', friends: { slime: { bond: 0 } }, expedition };
      const immune = advanceRedHeart(profile, 'heart-assist-0').profile.expedition;
      assert.match(immune.detail, /首領免疫減速/);
      assert.equal(immune.control, undefined);
      assert.equal(immune.strikeDelayed, undefined);

      const blindProfile = { ...profile, companion: 'mushroom', friends: { mushroom: { bond: 300 } } };
      const blinded = advanceRedHeart(blindProfile, 'heart-assist-1').profile;
      assert.equal(blinded.expedition.control, 'blind');
      const turn = combatTurn(blinded.expedition);
      const normal = combatTurn({ ...blinded.expedition, control: undefined });
      assert.equal(turn.damage, Math.ceil(normal.damage / 2));
      assert.equal(turn.guarded, Math.ceil(normal.guarded / 2));
      const defended = advanceRedHeart(blinded, 'heart-defend').profile.expedition;
      assert.equal(defended.health, 12 - turn.guarded);
      assert.equal(defended.control, undefined);
      assert.match(defended.detail, /首領抵抗致盲/);

      const paralyzeProfile = { ...blindProfile, friends: { mushroom: { bond: 700 } } };
      const resisted = advanceRedHeart(paralyzeProfile, 'heart-assist-2').profile.expedition;
      assert.match(resisted.detail, /首領免疫麻痺/);
      assert.equal(resisted.enemyHealth, expedition.enemyHealth - combatTurn(expedition).attack - 2);
      assert.equal(resisted.control, undefined);
      assert.equal(resisted.paralysisOpening, undefined);

      const frog = { ...profile, companion: 'frog', friends: { frog: { bond: 300 } } };
      const frightened = advanceRedHeart(frog, 'heart-assist-1').profile;
      assert.equal(frightened.expedition.control, 'fear');
      const fearfulStrike = combatTurn(frightened.expedition);
      assert.equal(fearfulStrike.damage, Math.max(0, normal.damage - 1));
      assert.equal(fearfulStrike.guarded, Math.max(0, normal.guarded - 1));
      const afterFear = advanceRedHeart(frightened, 'heart-defend').profile.expedition;
      assert.equal(afterFear.health, 12 - fearfulStrike.guarded);
      assert.equal(afterFear.control, undefined);

      for (const [companion, effect, turns, damage] of [
        ['chest', 'poison', 1, 2], ['dragon', 'burn', 2, 1], ['chick', 'bleed', 2, 1]
      ]) {
        const traveler = { ...profile, companion, friends: { [companion]: { bond: 0 } } };
        let affected = advanceRedHeart(traveler, 'heart-assist-0').profile;
        assert.equal(affected.expedition.enemyHealth, expedition.enemyHealth - combatTurn(expedition).attack - 3);
        assert.deepEqual(affected.expedition[effect], { turns, damage });
        for (let remaining = turns - 1; remaining >= 0; remaining--) {
          const before = affected.expedition.enemyHealth;
          affected = advanceRedHeart(affected, 'heart-defend').profile;
          assert.equal(affected.expedition.enemyHealth, before - damage);
          assert.deepEqual(affected.expedition[effect], remaining ? { turns: remaining, damage } : undefined);
        }
      }

      const cat = { ...profile, companion: 'cat', friends: { cat: { bond: 0 } } };
      const cursed = advanceRedHeart(cat, 'heart-assist-0').profile;
      assert.equal(cursed.expedition.enemyHealth, expedition.enemyHealth - combatTurn(expedition).attack - 2);
      assert.deepEqual(cursed.expedition.curse, { turns: 1, attackBonus: 2 });
      assert.equal(combatTurn(cursed.expedition).attack, normal.attack + 2);
      const afterCurse = advanceRedHeart(cursed, 'heart-defend').profile.expedition;
      assert.equal(afterCurse.enemyHealth, cursed.expedition.enemyHealth);
      assert.equal(afterCurse.curse, undefined);
    }
  }
});

test('a reflected companion attack keeps its existing damage and guard without blinding the boss', () => {
  const battle = drawCourtBattle('diamond', () => 0.9);
  const enemyHealth = battle.waves.at(-1).health;
  const profile = { stage: 'complete', companion: 'mushroom', friends: { mushroom: { bond: 300 } },
    expedition: { phase: 'fight', court: 'diamond', battle: { ...battle, wave: battle.waves.length - 1 },
      health: 12, enemyHealth, round: 1 } };
  const assisted = advanceRedHeart(profile, 'heart-assist-1').profile.expedition;
  assert.equal(assisted.enemyHealth, enemyHealth);
  assert.equal(assisted.health, 7);
  assert.equal(assisted.control, undefined);
  assert.match(assisted.detail, /鏡面把 3 點傷害折回/);
});

test('fear waits through a tethered strike and clears when the next strike resolves', () => {
  const battle = drawCourtBattle('club', () => 0.9);
  const profile = { stage: 'complete', companion: 'frog', friends: { frog: { bond: 300 } },
    expedition: { phase: 'fight', court: 'club', battle: { ...battle, wave: battle.waves.length - 1 },
      health: 12, enemyHealth: battle.waves.at(-1).health, round: 4, tethered: true } };
  let result = advanceRedHeart(profile, 'heart-assist-1').profile;
  assert.match(result.expedition.detail, /纜繩拉緊/);
  for (const round of [5, 6, 7]) {
    assert.equal(result.expedition.round, round);
    assert.equal(result.expedition.control, 'fear');
    assert.equal(result.expedition.health, 12);
    result = advanceRedHeart(result, 'heart-defend').profile;
  }
  assert.match(result.expedition.detail, /潮牆拍岸因恐懼降低威力/);
  assert.equal(result.expedition.health, 10);
  assert.equal(result.expedition.control, undefined);
});

test('curse amplifies hits on its target and clears on a wave change or expiration', () => {
  const battle = drawCourtBattle('heart', () => 0.9);
  const profile = { stage: 'complete', companion: 'cat', friends: { cat: { bond: 0 } },
    expedition: { phase: 'fight', court: 'heart', battle, health: 12, enemyHealth: battle.waves[0].health, round: 0 } };
  const cursed = advanceRedHeart(profile, 'heart-assist-0').profile;
  assert.deepEqual(cursed.expedition.curse, { turns: 2, attackBonus: 2 });
  assert.equal(advanceRedHeart(cursed, 'heart-retreat').profile.expedition.curse, undefined);
  const nextWave = advanceRedHeart(cursed, 'heart-attack').profile.expedition;
  assert.equal(nextWave.battle.wave, 1);
  assert.equal(nextWave.health, 12);
  assert.equal(nextWave.enemyHealth, battle.waves[1].health);
  assert.equal(nextWave.curse, undefined);
  const killedByAssist = advanceRedHeart({ ...profile, expedition: { ...profile.expedition, enemyHealth: 4 } },
    'heart-assist-0').profile.expedition;
  assert.equal(killedByAssist.battle.wave, 1);
  assert.equal(killedByAssist.curse, undefined);

  const mirrors = drawCourtBattle('diamond', () => 0.9);
  const mirror = { ...profile, expedition: { ...profile.expedition, court: 'diamond',
    battle: { ...mirrors, wave: mirrors.waves.length - 1 }, enemyHealth: mirrors.waves.at(-1).health } };
  const cursedMirror = advanceRedHeart(mirror, 'heart-assist-0').profile;
  const reflected = advanceRedHeart(cursedMirror, 'heart-attack').profile.expedition;
  assert.equal(reflected.enemyHealth, cursedMirror.expedition.enemyHealth);
  assert.match(reflected.detail, /鏡面把 2 點傷害折回/);
  assert.equal(reflected.curse, undefined);
  const reflectedAssist = advanceRedHeart({ ...mirror, expedition: { ...mirror.expedition, round: 1 } },
    'heart-assist-0').profile.expedition;
  assert.equal(reflectedAssist.enemyHealth, mirror.expedition.enemyHealth);
  assert.equal(reflectedAssist.curse, undefined);
});

for (const [companion, effect, label, turns, damage] of [
  ['chest', 'poison', '中毒', 2, 2], ['dragon', 'burn', '灼燒', 2, 2], ['chick', 'bleed', '流血', 3, 1]
]) {
  test(`${effect} requires an unreflected hit and clears after defeating a foe before its strike`, () => {
    const battle = drawCourtBattle('heart', () => 0.9);
    const profile = { stage: 'complete', companion, friends: { [companion]: { bond: 0 } },
      expedition: { phase: 'fight', court: 'heart', battle, health: 12, enemyHealth: 5 + damage, round: 0 } };
    const affected = advanceRedHeart(profile, 'heart-assist-0').profile;
    assert.deepEqual(affected.expedition[effect], { turns, damage });
    assert.equal(advanceRedHeart(affected, 'heart-retreat').profile.expedition[effect], undefined);
    const nextWave = advanceRedHeart(affected, 'heart-defend').profile;
    assert.equal(nextWave.expedition.health, 12);
    assert.equal(nextWave.expedition.battle.wave, 1);
    assert.equal(nextWave.expedition.enemyHealth, battle.waves[1].health);
    assert.equal(nextWave.expedition[effect], undefined);
    assert.ok(nextWave.expedition.detail.includes(`受到 ${damage} 點${label}傷害。擊倒巡廊銀兔`));
    assert.equal(advanceRedHeart(nextWave, 'heart-assist-0'), null);

    const mirrors = drawCourtBattle('diamond', () => 0.9);
    const enemyHealth = mirrors.waves.at(-1).health;
    const reflected = advanceRedHeart({ ...profile, expedition: { ...profile.expedition, court: 'diamond',
      battle: { ...mirrors, wave: mirrors.waves.length - 1 }, round: 1, supported: true, enemyHealth }
    }, 'heart-assist-0').profile.expedition;
    assert.equal(reflected.enemyHealth, enemyHealth);
    assert.equal(reflected[effect], undefined);
    assert.match(reflected.detail, /鏡面把 5 點傷害折回/);
  });
}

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
