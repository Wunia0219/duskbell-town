import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import { advance, cottagePrice, gameDay, tripsUsed, residence } from '../src/first-night.js';
import { courtProgress } from '../src/courts.js';
import { advanceLife, deepWorkOffer, lifeState } from '../src/life.js';
import { fishingScene, fishingWeather } from '../src/fishing.js';
import { marketConditions, marketQuote, previousMarketQuote, tariffFor } from '../src/market.js';
import { combatTurn } from '../src/red-heart.js';
import { character, outfittingStatus, xpForLevel } from '../src/character.js';
import { redHeartActs, redHeartCrown } from '../src/red-heart-story.js';
import { advanceCase, investigationsUsed } from '../src/residents.js';
import { openGame } from '../src/store.js';
import { renderCard } from '../src/town-card.js';

const player = '42';

function enroll(game, id = player) {
  let state = game.apply(id, 0, 'name', '旅人');
  state = game.apply(id, state.version, 'avatar', 'cropped');
  state = game.apply(id, state.version, 'mask', 'plain');
  state = game.apply(id, state.version, 'origin', 'farmer');
  return game.apply(id, state.version, 'enroll');
}

function finishTutorial(game, id = player) {
  let state = enroll(game, id);
  state = game.apply(id, state.version, 'clue', 'tracks');
  state = game.apply(id, state.version, 'enter');
  state = game.apply(id, state.version, 'clear');
  return game.apply(id, state.version, 'report');
}

test('the five fishing spots can fill all 25 entries while using the ordinary stock and mastery rules', () => {
  let profile = { stage: 'complete', experience: 0, life: { stock: { fish: 9 }, mastery: { fish: 500 } } };
  let now = Date.parse('2026-12-24');
  const day = () => new Date(now).toISOString().slice(0, 10);
  for (const [spot, weather] of [
    ['shore', null], ['reeds', '細雨'], ['mist', '河霧'], ['quay', '晴天'], ['falls', '倒懸潮']
  ]) {
    for (let i = 0; i < 5; i++) {
      while (weather && fishingWeather(day()) !== weather) now += 86_400_000;
      profile = advanceLife(profile, `life-fish-${spot}`, day()).profile;
      now += 86_400_000;
    }
  }
  assert.equal(Object.keys(profile.fishing.counts).length, 25);
  assert.ok(Object.values(profile.fishing.counts).every(count => count === 1));
  assert.equal(profile.life.stock.fish, 34);
  assert.equal(profile.life.mastery.fish, 1125);
  assert.match(fishingScene(profile, day(), 3).lines[0], /25\/25/);
});

test('the daily market combines seasons, fishing weather and public supply news within the price bounds', () => {
  const observed = { seasons: new Set(), weather: new Set(), bulletins: new Set() };
  let adjusted = false;
  for (let offset = 0; offset < 365; offset++) {
    const day = new Date(Date.UTC(2027, 0, 1 + offset)).toISOString().slice(0, 10);
    const conditions = marketConditions(day);
    assert.equal(conditions.weather, fishingWeather(day));
    assert.ok(conditions.percent >= 70 && conditions.percent <= 130);
    observed.seasons.add(conditions.season);
    observed.weather.add(conditions.weather);
    observed.bulletins.add(conditions.bulletin);
    const tariff = tariffFor(300);
    const current = marketQuote(day, tariff);
    assert.equal(current.fish, Math.round(tariff.base * (conditions.percent / 100)));
    assert.deepEqual(current, marketQuote(day, tariff));
    if (current.fish !== previousMarketQuote(day, tariff).fish) adjusted = true;
  }
  assert.ok(adjusted);
  for (const values of Object.values(observed)) assert.equal(values.size, 4);
});

test('advanced gathering and spot fishing count toward the next game day tariff only once', t => {
  let now = Date.parse('2026-12-25T12:00:00+08:00');
  const game = openGame(':memory:', () => now);
  t.after(() => game.close());
  finishTutorial(game);
  const read = () => game.read(player);
  const apply = action => game.apply(player, read().version, action, read().day);
  for (let day = 0; day < 22; day++, now += 86_400_000) {
    for (let i = 0; i < 3; i++) assert.ok(apply('life-gather').receipt);
  }
  assert.equal(read().tariff.min, 0);
  const pending = read();
  const caught = apply('life-fish-shore');
  assert.ok(caught.receipt);
  assert.equal(game.apply(player, pending.version, 'life-fish-shore', pending.day).receipt.id, caught.receipt.id);
  assert.ok(apply('life-vein').receipt);
  assert.ok(apply('life-season').receipt);
  assert.equal(read().tariff.min, 0);
  now += 86_400_000;
  assert.equal(read().tariff.min, 70);
});

test('deep work counts once toward tomorrow’s tariff and shares the daily experience and trip limits', t => {
  let now = Date.parse('2026-12-01T12:00:00+08:00');
  const game = openGame(':memory:', () => now, () => 0.5);
  t.after(() => game.close());
  const read = (id = player) => game.read(id);
  const apply = (action, id = player) => game.apply(id, read(id).version, action, read(id).day);
  finishTutorial(game);
  for (let day = 0; day < 21; day++, now += 86_400_000) {
    for (let i = 0; i < 3; i++) assert.ok(apply('life-gather').receipt);
  }
  for (let i = 0; i < 2; i++) assert.ok(apply('life-gather').receipt);
  now += 86_400_000;
  for (let i = 0; i < 3; i++) assert.ok(apply('life-gather').receipt);
  const before = read();
  const offer = deepWorkOffer(before.profile, before.day, before.quote);
  const action = `life-deep-sell-${offer.total}`;
  assert.equal(before.tariff.min, 0);
  assert.match(apply(`life-deep-sell-${offer.total + 1}`).notice, /報價已更新/);
  assert.deepEqual(read(), before);
  const sold = apply(action);
  assert.equal(sold.profile.life.stock.herbs, 65);
  assert.equal(read().tariff.min, 0);
  assert.equal(apply(action).receipt, undefined);
  now += 86_400_000;
  assert.equal(game.apply(player, before.version, action, before.day).receipt.id, sold.receipt.id);
  assert.equal(read().tariff.min, 70);

  now = Date.parse('2026-12-26T20:00:00+08:00');
  const regular = 'both-trips';
  const limited = 'daily-cap';
  for (const id of [regular, limited]) {
    finishTutorial(game, id);
    for (let i = 0; i < 3; i++) assert.ok(apply('life-gather', id).receipt);
  }
  assert.ok(apply('heart-enter', regular).receipt);
  assert.ok(apply('heart-retreat', regular).receipt);
  const full = read(regular);
  assert.equal(deepWorkOffer(full.profile, full.day, full.quote), undefined);
  assert.equal(apply(`life-deep-sell-${Math.round(full.quote.herbs * 3 * 1.3)}`, regular).receipt, undefined);
  assert.ok(apply('life-sell-herbs-all', regular).receipt);
  for (const event of ['pet-slime-invite', 'pet-slime-talk-0', 'show-enter', 'show-rise', 'show-choose-0', 'show-finish']) {
    assert.ok(apply(event, limited).receipt, event);
  }
  const max = read(limited);
  const reduced = deepWorkOffer(max.profile, max.day, max.quote);
  assert.equal(reduced.experience, 15);
  const capped = apply(`life-deep-sell-${reduced.total}`, limited);
  assert.equal(capped.profile.experience, 100);
  assert.equal(tripsUsed(capped.profile, capped.day), 2);
  assert.equal(apply('heart-enter', limited).receipt, undefined);
});

test('deep work tracks only verified outputs from old saves and preserves older inventory', t => {
  const dir = mkdtempSync(join(tmpdir(), 'duskbell-deep-work-inventory-'));
  const filename = join(dir, 'test.sqlite');
  let now = Date.parse('2026-12-26T12:00:00+08:00');
  let game = openGame(filename, () => now);
  t.after(() => {
    game.close();
    rmSync(dir, { recursive: true });
  });
  const read = id => game.read(id);
  const apply = (id, action) => game.apply(id, read(id).version, action, read(id).day);
  const offer = ({ profile, day, quote }) => deepWorkOffer(profile, day, quote);
  const legacy = finishTutorial(game, 'legacy');
  const advanced = finishTutorial(game, 'advanced');
  finishTutorial(game, 'consumed');
  game.close();
  const db = new DatabaseSync(filename);
  const save = db.prepare('UPDATE saves SET profile = ? WHERE player = ?');
  save.run(JSON.stringify({ ...legacy.profile, life: { day: legacy.day, used: 2, stock: { herbs: 3 }, mastery: { gather: 50 } } }), 'legacy');
  save.run(JSON.stringify({ ...advanced.profile, advancedGathering: 4, life: { stock: { fish: 1, plant: 1, ore: 1, dust: 1 },
    mastery: { gather: 200, craft: 200 } } }), 'advanced');
  db.close();
  game = openGame(filename, () => now);

  assert.ok(apply('legacy', 'life-gather').receipt);
  assert.equal(offer(read('legacy')), undefined);
  assert.equal(apply('legacy', 'life-sell-herbs-one').profile.life.stock.herbs, 3);
  for (const action of ['life-gather', 'life-craft', 'life-fish']) assert.ok(apply('consumed', action).receipt);
  assert.equal(offer(read('consumed')), undefined);

  for (const action of ['life-vein', 'life-stew', 'life-billet', 'sell-one']) assert.ok(apply('advanced', action).receipt);
  const before = read('advanced');
  const batch = offer(before);
  assert.deepEqual(batch.items.map(({ item, quantity, price }) => [item, quantity, price]), [
    ['ore', 1, before.quote.material], ['stew', 1, before.quote.salve], ['material', 1, before.quote.material]
  ]);
  const traded = apply('advanced', `life-deep-sell-${batch.total}`);
  assert.equal(traded.profile.materials, 1);
  assert.deepEqual(traded.profile.life.stock, { fish: 0, plant: 0, ore: 0, dust: 1, stew: 0 });

  now += 86_400_000;
  for (const action of ['life-gather', 'life-fish', 'life-craft']) assert.ok(apply('legacy', action).receipt);
  assert.ok(offer(read('legacy')));
  assert.ok(apply('legacy', 'life-sell-herbs-one').receipt);
  assert.ok(offer(read('legacy')));
  const { quote } = read('legacy');
  assert.ok(apply('legacy', `market-sell-fish-1-${quote.fish}`).receipt);
  assert.equal(offer(read('legacy')), undefined);
  assert.equal(apply('legacy', 'life-fish').receipt, undefined);
});

test('a fishing note can add a free annotation after the direct theatre settlement', t => {
  let now = Date.parse('2026-12-25T12:00:00+08:00');
  const game = openGame(':memory:', () => now);
  t.after(() => game.close());
  finishTutorial(game);
  const act = action => game.apply(player, game.read(player).version, action);
  for (const action of ['honey-slip', 'honey-boat', 'life-fish', 'life-fish', 'life-fish']) assert.ok(act(action).receipt);
  assert.match(act('honey-report').notice, /額度已用完/);
  now += 86400000;
  const closed = act('honey-report');
  assert.equal(closed.receipt.silver, 30);
  assert.equal(closed.profile.honey.hidden, undefined);
  act('life-fish');
  const note = act('note-pot-0');
  const annotated = act('honey-net');
  assert.ok(annotated.profile.honey.net);
  assert.deepEqual(annotated.profile.life, note.profile.life);
  assert.deepEqual(annotated.profile.investigations, note.profile.investigations);
  assert.equal(annotated.profile.balance, 204);
  for (const action of ['honey-net', 'honey-hide', 'honey-report']) assert.equal(act(action).receipt, undefined);
});

test('housing upgrades bind to one address at a time and retain the full purchase cost', t => {
  const game = openGame(':memory:');
  t.after(() => game.close());
  let profile = { ...finishTutorial(game).profile, balance: 113300 };
  assert.equal(advance(profile, 'house-upgrade-5', null, 'start').profile, undefined);
  for (const [i, cost] of [1000, 3300, 13000, 29400, 66600].entries()) {
    const action = i === 0 ? 'house-buy' : `house-upgrade-${i + 1}`;
    if (i > 0) assert.equal(advance(profile, action, null, profile.moveDay).profile, undefined);
    const day = gameDay(Date.UTC(2026, 11, 25 + i));
    assert.equal(advance({ ...profile, balance: cost - 1 }, action, null, day).profile, undefined);
    const result = advance(profile, action, null, day);
    assert.equal(result.silver, -cost);
    profile = result.profile;
    assert.equal(residence(profile).invested + profile.balance, 113300);
    assert.equal(advance(profile, action, null, day).profile, undefined);
  }
  assert.equal(profile.lodging, '專屬古堡');
  assert.equal(profile.balance, 0);
  assert.equal(residence(profile).next, undefined);
});

test('tier changes use only prior day activity receipts, keep daily rates shared and reject yesterday’s entry fee', t => {
  let now = Date.parse('2026-12-26T04:59:59.999+08:00');
  const game = openGame(':memory:', () => now);
  t.after(() => game.close());
  finishTutorial(game);
  finishTutorial(game, 'new');
  const read = () => game.read(player);
  for (let day = 0; day < 23; day++) {
    for (let count = 0; count < 3; count++) {
      const { version } = read();
      const paid = game.apply(player, version, 'life-gather');
      assert.ok(paid.receipt);
      assert.equal(game.apply(player, version, 'life-gather').receipt.id, paid.receipt.id);
    }
    assert.equal(read().tariff.entry, 6);
    if (day < 22) now += 86400000;
  }
  const old = read();
  now++;
  const updated = read();
  assert.equal(updated.tariff.entry, 8);
  assert.equal(game.read('new').tariff.entry, 6);
  assert.deepEqual(updated.quote, marketQuote(updated.day, tariffFor(70)));
  assert.equal(game.apply(player, old.version, 'heart-enter', old.day).version, old.version);
  const confirmed = game.apply(player, old.version, 'heart-enter', updated.day);
  assert.equal(confirmed.receipt.silver, -8);
  assert.equal(confirmed.profile.balance, old.profile.balance - 8);
  assert.deepEqual([69, 70, 299, 300, 899, 900, 1799, 1800].map(n => tariffFor(n).base),
    [14, 20, 20, 29, 29, 41, 41, 54]);
});

test('each clue converges on the same entry and optional sale stays separate', t => {
  const game = openGame(':memory:', () => Date.parse('2026-12-28T12:00:00+08:00'));
  t.after(() => game.close());
  for (const clue of ['tracks', 'gear', 'witness']) {
    const enrolled = enroll(game, clue);
    assert.equal(enrolled.profile.balance, 150);
    const prepared = game.apply(clue, enrolled.version, 'clue', clue);
    assert.equal(prepared.profile.balance, 150);
    assert.equal(tripsUsed(prepared.profile, prepared.day), 0);
    const entered = game.apply(clue, prepared.version, 'enter');
    assert.equal(entered.profile.balance, 144);
    const cleared = game.apply(clue, entered.version, 'clear');
    const reported = game.apply(clue, cleared.version, 'report');
    assert.equal(reported.profile.balance, 174);
    assert.equal(reported.profile.materials, 2);
    const sold = game.apply(clue, reported.version, 'sell-all', reported.day);
    assert.equal(sold.profile.balance, 202);
    assert.equal(sold.profile.materials, 0);
    assert.deepEqual(sold.profile.catalog, ['銀兔齒輪']);
  }
});

test('file save survives reopening across Taiwan 05:00, with one receipt per action', t => {
  const dir = mkdtempSync(join(tmpdir(), 'duskbell-town-'));
  const filename = join(dir, 'test.sqlite');
  let now = Date.parse('2026-12-26T20:59:59.999Z');
  let game = openGame(pathToFileURL(filename), () => now);
  t.after(() => {
    game.close();
    rmSync(dir, { recursive: true });
  });

  assert.equal(gameDay(now), '2026-12-26');
  assert.equal(gameDay(now + 1), '2026-12-27');
  assert.equal(gameDay(Date.parse('2026-12-26T16:00:00Z')), '2026-12-26');
  const enrolled = enroll(game);
  assert.equal(game.apply(player, enrolled.version - 1, 'enroll').receipt.id, enrolled.receipt.id);
  const prepared = game.apply(player, enrolled.version, 'clue', 'tracks');
  const entered = game.apply(player, prepared.version, 'enter');
  assert.equal(tripsUsed(entered.profile, entered.day), 1);
  game.close();

  now += 1;
  game = openGame(filename, () => now);
  const resumed = game.read(player);
  assert.equal(resumed.profile.stage, 'tomb');
  assert.equal(resumed.profile.departureDay, '2026-12-26');
  assert.equal(resumed.day, '2026-12-27');
  assert.equal(tripsUsed(resumed.profile, resumed.day), 0);
  const replayed = game.apply(player, prepared.version, 'enter');
  assert.equal(replayed.receipt.id, entered.receipt.id);
  assert.equal(replayed.profile.balance, 144);
  assert.equal(tripsUsed(replayed.profile, resumed.day), 0);

  const cleared = game.apply(player, resumed.version, 'clear');
  const report = game.apply(player, cleared.version, 'report');
  assert.equal(report.profile.reportDay, '2026-12-27');
  assert.equal(report.profile.experience, 30);
  assert.equal(report.profile.research, 1);
  assert.equal(game.apply(player, cleared.version, 'report').receipt.id, report.receipt.id);

  const bought = game.apply(player, report.version, 'buy-bread');
  game.close();
  now += 24 * 60 * 60 * 1000;
  game = openGame(filename, () => now);
  assert.equal(game.read(player).profile.stage, 'complete');
  assert.equal(game.read(player).profile.bread, 3);
  assert.equal(game.read(player).profile.balance, 170);
  assert.equal(game.apply(player, report.version, 'buy-bread').receipt.id, bought.receipt.id);
  assert.equal(game.read('other-player').profile, null);
});

test('a failed receipt rolls back the save and a second connection sees the committed result', t => {
  const dir = mkdtempSync(join(tmpdir(), 'duskbell-town-'));
  const filename = join(dir, 'test.sqlite');
  const first = openGame(filename);
  const second = openGame(filename);
  const db = new DatabaseSync(filename);
  t.after(() => {
    db.close();
    second.close();
    first.close();
    rmSync(dir, { recursive: true });
  });

  const enrolled = enroll(first);
  const prepared = first.apply(player, enrolled.version, 'clue', 'tracks');
  db.exec(`CREATE TRIGGER fail_receipt BEFORE INSERT ON receipts
    WHEN NEW.action = 'enter' BEGIN SELECT RAISE(ABORT, 'receipt failure'); END`);
  assert.throws(() => first.apply(player, prepared.version, 'enter'), /receipt failure/);
  assert.deepEqual(second.read(player).profile, prepared.profile);
  db.exec('DROP TRIGGER fail_receipt');

  const entered = second.apply(player, prepared.version, 'enter');
  const replayed = first.apply(player, prepared.version, 'enter');
  assert.equal(replayed.receipt.id, entered.receipt.id);
  assert.equal(replayed.profile.balance, 144);
  assert.equal(tripsUsed(replayed.profile, replayed.day), 1);
});

test('peaceful red-heart runs share the tutorial quota and only register the first pass', t => {
  let now = Date.parse('2026-12-26T20:59:59.999Z');
  const game = openGame(':memory:', () => now, () => 0);
  t.after(() => game.close());
  assert.equal(game.apply(player, 0, 'heart-enter').profile, null);
  const completed = finishTutorial(game);
  const run = game.apply(player, completed.version, 'heart-enter');
  assert.equal(run.profile.balance, 168);
  assert.equal(tripsUsed(run.profile, run.day), 2);
  assert.match(game.apply(player, run.version, 'heart-enter').notice, /未完成/);
  assert.equal(game.apply(player, completed.version, 'heart-enter').receipt.id, run.receipt.id);

  let state = game.apply(player, run.version, 'heart-investigate');
  assert.equal(game.apply(player, state.version, 'heart-door').version, state.version);
  state = game.apply(player, state.version, 'heart-observe');
  const rewarded = game.apply(player, state.version, 'heart-door');
  const replay = game.apply(player, state.version, 'heart-door');
  assert.equal(replay.receipt.id, rewarded.receipt.id);
  assert.equal(replay.profile.materials, 4);
  assert.equal(replay.profile.research, 2);
  assert.deepEqual(replay.profile.catalog, ['銀兔齒輪', '紅心工坊通行牌']);
  state = game.apply(player, rewarded.version, 'heart-enter');
  assert.match(state.notice, /趟次已用完/);
  assert.equal(state.version, rewarded.version);
  assert.equal(state.profile.balance, 168);

  now += 1;
  for (let used = 1; used <= 2; used += 1) {
    state = game.apply(player, state.version, 'heart-enter');
    assert.equal(tripsUsed(state.profile, state.day), used);
    state = game.apply(player, state.version, 'heart-investigate');
    state = game.apply(player, state.version, 'heart-observe');
    state = game.apply(player, state.version, 'heart-door');
  }
  assert.equal(state.profile.materials, 8);
  assert.equal(state.profile.research, 4);
  assert.deepEqual(state.profile.catalog, ['銀兔齒輪', '紅心工坊通行牌']);
  assert.match(game.apply(player, state.version, 'heart-enter').notice, /趟次已用完/);
});

test('a legacy red-heart fight resumes at 05:00 and records bread and victory once', t => {
  const dir = mkdtempSync(join(tmpdir(), 'duskbell-combat-'));
  const filename = join(dir, 'test.sqlite');
  let now = Date.parse('2026-12-26T20:59:59.999Z');
  let game = openGame(filename, () => now, () => 0);
  t.after(() => {
    game.close();
    rmSync(dir, { recursive: true });
  });
  let state = finishTutorial(game);
  state = game.apply(player, state.version, 'heart-enter');
  state = game.apply(player, state.version, 'heart-fight');
  state = game.apply(player, state.version, 'heart-attack');
  state = game.apply(player, state.version, 'heart-defend');
  assert.equal(state.profile.expedition.health, 10);
  assert.equal(state.profile.expedition.enemyHealth, 12);
  assert.equal(state.profile.expedition.round, 2);
  game.close();

  const legacy = structuredClone(state.profile);
  delete legacy.expedition.battle;
  delete legacy.expedition.court;
  const db = new DatabaseSync(filename);
  db.prepare('UPDATE saves SET profile = ? WHERE player = ?').run(JSON.stringify(legacy), player);
  db.close();

  now += 1;
  game = openGame(filename, () => now, () => 0.99);
  const resumed = game.read(player);
  assert.deepEqual(resumed.profile.expedition, legacy.expedition);
  assert.equal(resumed.profile.expedition.day, '2026-12-26');
  assert.equal(resumed.day, '2026-12-27');
  assert.equal(tripsUsed(resumed.profile, resumed.day), 0);
  const blockedPurchase = game.apply(player, resumed.version, 'buy-bread');
  assert.match(blockedPurchase.notice, /回到城鎮後/);
  assert.equal(blockedPurchase.version, resumed.version);
  const healed = game.apply(player, resumed.version, 'heart-bread');
  assert.equal(healed.profile.expedition.health, 12);
  assert.equal(healed.profile.bread, 1);
  const replayedBread = game.apply(player, resumed.version, 'heart-bread');
  assert.equal(replayedBread.receipt.id, healed.receipt.id);
  assert.equal(replayedBread.profile.bread, 1);

  state = healed;
  for (const action of ['attack', 'defend', 'attack', 'attack', 'defend', 'attack']) {
    state = game.apply(player, state.version, `heart-${action}`);
  }
  assert.equal(state.profile.expedition.result, 'success');
  assert.equal(state.profile.expedition.enemyHealth, 0);
  assert.equal(state.profile.expedition.battle, undefined);
  assert.deepEqual(state.profile.expedition.drops, legacy.expedition.drops);
  assert.equal(state.profile.materials, 4);
  assert.equal(state.profile.research, 2);
  assert.equal(state.profile.balance, 168);
  assert.equal(tripsUsed(state.profile, state.day), 0);
  assert.equal(game.apply(player, state.version - 1, 'heart-attack').receipt.id, state.receipt.id);
  assert.equal(tripsUsed(game.apply(player, state.version, 'heart-enter').profile, state.day), 1);
});

test('red-heart defeat and retreat after the first wave keep the paid trip without granting rewards', t => {
  let now = Date.parse('2026-12-26T20:59:59.999Z');
  const game = openGame(':memory:', () => now, () => 0.90);
  t.after(() => game.close());
  const before = finishTutorial(game);
  const act = action => game.apply(player, game.read(player).version, action);
  const reachSecondWave = () => {
    for (const action of ['enter', 'fight', 'attack', 'defend', 'attack']) act(`heart-${action}`);
    const { profile } = game.read(player);
    assert.equal(profile.expedition.battle.wave, 1);
    assert.equal(profile.expedition.phase, 'fight');
    assert.equal(profile.materials, before.profile.materials);
    assert.equal(profile.research, before.profile.research);
    assert.equal(profile.relics, before.profile.relics);
  };
  reachSecondWave();
  let state;
  for (let turn = 0; turn < 5; turn += 1) state = act('heart-attack');
  assert.equal(state.profile.expedition.result, 'defeat');
  assert.equal(state.profile.expedition.health, 0);
  assert.equal(state.profile.balance, 128);
  assert.equal(state.receipt.silver, -40);
  assert.deepEqual(state.profile.expedition.recovery, { rescueWaived: true, rescue: 0, medical: 40 });
  assert.equal(state.profile.battleRecord.deaths, 1);
  assert.equal(tripsUsed(state.profile, state.day), 2);

  now += 1;
  reachSecondWave();
  state = act('heart-retreat');
  assert.equal(state.profile.expedition.result, 'retreat');
  assert.equal(state.profile.balance, 122);
  assert.equal(state.receipt.silver, 0);
  assert.equal(state.profile.battleRecord.deaths, 1);
  assert.equal(tripsUsed(state.profile, state.day), 1);
  assert.equal(state.profile.materials, 2);
  assert.equal(state.profile.research, 1);
  assert.deepEqual(state.profile.catalog, ['銀兔齒輪']);
  assert.equal(state.profile.encounters, before.profile.encounters);
});

test('old fights preserve earned items and debit recovery at most once, up to cash or 60 silver', t => {
  const dir = mkdtempSync(join(tmpdir(), 'duskbell-recovery-'));
  const file = join(dir, 'test.sqlite');
  let now = Date.parse('2026-12-27T04:59:59.999+08:00');
  let game = openGame(file, () => now, () => 0);
  t.after(() => {
    game.close();
    rmSync(dir, { recursive: true });
  });
  const balances = [140, 37, 5, 0];
  const players = balances.map(cash => `cash-${cash}`);
  const act = (id, action) => game.apply(id, game.read(id).version, `heart-${action}`);
  for (const id of players) {
    finishTutorial(game, id);
    for (const action of ['enter', 'investigate', 'observe', 'door']) assert.ok(act(id, action).receipt);
  }
  now++;
  const oldFights = {};
  for (const [i, id] of players.entries()) {
    for (const action of ['enter', 'fight', 'attack', 'attack', 'attack', 'attack']) assert.ok(act(id, action).receipt);
    const state = game.read(id);
    const legacy = { ...state.profile, balance: balances[i] };
    delete legacy.battleRecord;
    delete legacy.expedition.battle;
    oldFights[id] = { version: state.version, profile: legacy };
  }
  game.close();
  const database = new DatabaseSync(file);
  const replaceProfile = database.prepare('UPDATE saves SET profile = ? WHERE player = ?');
  for (const id of players) replaceProfile.run(JSON.stringify(oldFights[id].profile), id);
  database.close();
  game = openGame(file, () => now, () => assert.fail('legacy turns must continue without redrawing'));

  const defeats = {};
  for (const [i, id] of players.entries()) {
    const pre = game.read(id);
    const cash = balances[i];
    const rescue = Math.min(cash, 20);
    const medical = Math.min(cash - rescue, 40);
    const paid = rescue + medical;
    assert.deepEqual(pre.profile.expedition, oldFights[id].profile.expedition);
    assert.deepEqual(pre.profile.battleRecord, { departures: 2, deaths: 0, bossWins: {} });
    const defeated = act(id, 'attack');
    defeats[id] = defeated;
    assert.equal(defeated.profile.expedition.result, 'defeat');
    assert.deepEqual(defeated.profile.expedition.recovery, { rescueWaived: false, rescue, medical });
    assert.equal(defeated.receipt.silver, paid ? -paid : 0);
    assert.equal(defeated.profile.balance, cash - paid);
    assert.equal(defeated.profile.battleRecord.deaths, 1);
    for (const key of ['bread', 'torch', 'tools', 'materials', 'research', 'catalog', 'relics', 'encounters', 'experience']) {
      assert.deepEqual(defeated.profile[key], pre.profile[key], key);
    }
    assert.deepEqual(game.apply(id, pre.version, 'heart-attack').receipt, defeated.receipt);
    assert.deepEqual(game.read(id).profile, defeated.profile);
  }

  game.close();
  now += 86_400_000;
  game = openGame(file, () => now);
  for (const id of players) {
    const replay = game.apply(id, oldFights[id].version, 'heart-attack');
    assert.deepEqual(replay.receipt, defeats[id].receipt);
    assert.notEqual(replay.day, replay.receipt.day);
    assert.deepEqual(game.read(id).profile, defeats[id].profile);
  }
  const free = game.apply('cash-0', game.read('cash-0').version, 'life-fish');
  assert.ok(free.receipt);
  assert.equal(free.profile.balance, 0);
});

test('red-heart interrupts only during charge, once per wave, then exposes the gears', t => {
  const game = openGame(':memory:', () => Date.parse('2026-12-27T12:00:00+08:00'), () => 0.5);
  t.after(() => game.close());
  finishTutorial(game);
  const read = () => game.read(player);
  const act = action => game.apply(player, read().version, `heart-${action}`);
  act('enter');
  assert.equal(act('interrupt').receipt, undefined);
  const started = act('fight');
  const interrupted = act('interrupt');
  const { expedition } = interrupted.profile;
  assert.equal(expedition.health, started.profile.expedition.health);
  assert.equal(expedition.enemyHealth, started.profile.expedition.enemyHealth);
  assert.equal(expedition.round, 1);
  assert.match(interrupted.receipt.label, /打斷巡廊銀兔的重擊/);
  assert.equal(game.apply(player, started.version, 'heart-interrupt').receipt.id, interrupted.receipt.id);
  assert.equal(act('interrupt').version, interrupted.version);

  const opening = act('attack');
  assert.equal(opening.profile.expedition.health, expedition.health);
  assert.equal(opening.profile.expedition.enemyHealth, expedition.enemyHealth - 5);
  assert.equal(act('interrupt').version, opening.version);
  const nextWave = act('attack');
  assert.equal(nextWave.profile.expedition.battle.wave, 1);
  const nextInterrupt = act('interrupt');
  assert.match(nextInterrupt.receipt.label, /打斷工坊重衛的重擊/);
  assert.equal(nextInterrupt.profile.expedition.round, 1);
});

for (const [court, eliteSilver] of [['heart', 2], ['club', 4], ['spade', 7], ['diamond', 10]]) {
  test(`${court} draws the V3 types at their exact thresholds and both routes give one normal clear`, t => {
    let roll;
    const game = openGame(':memory:', () => Date.parse('2026-12-27T12:00:00+08:00'), () => roll);
    t.after(() => game.close());
    const draws = [
      [0, '單波', 1], [0.31999, '單波', 1], [0.32, '普通', 2], [0.63999, '普通', 2],
      [0.64, '精英', 2], [0.79999, '精英', 2], [0.80, '首領', 3], [0.99999, '首領', 3]
    ];
    for (const [sample, label, waves] of draws) {
      roll = sample;
      let cleared;
      for (const route of ['fight', 'investigate']) {
        const id = `${sample}-${route}`;
        const before = finishTutorial(game, id);
        const act = action => game.apply(id, game.read(id).version, `heart-${action}`);
        const entered = act(court === 'heart' ? 'enter' : `enter-${court}`);
        const { battle, drops } = entered.profile.expedition;
        assert.equal(battle.label, label);
        assert.equal(battle.waves.length, waves);
        assert.equal(battle.wave, 0);
        let state = act(route);
        if (route === 'investigate') {
          assert.equal(act('interrupt').version, state.version);
          assert.equal(act('break-formation').version, state.version);
          assert.equal(act('tether').version, state.version);
          assert.equal(act('mirror-left').version, state.version);
          act('observe');
          state = act('door');
          assert.equal(state.profile.expedition.battle.wave, 0);
          assert.deepEqual(state.profile.relics, cleared.profile.relics);
          assert.equal(state.profile.bread, before.profile.bread);
        } else {
          for (let i = 0; i < 25 && state.profile.expedition.phase === 'fight'; i++) {
            const { bread, expedition } = state.profile;
            const { canBreakFormation, canTether, tethered, mirrorSide } = combatTurn(expedition);
            let prepare = expedition.health <= 7 && bread ? 'bread' : 'attack';
            if (canBreakFormation) prepare = 'break-formation';
            if (canTether) prepare = 'tether';
            if (mirrorSide && prepare === 'attack') prepare = `mirror-${mirrorSide}`;
            const action = [prepare, tethered ? 'attack' : 'defend', 'attack'][expedition.round % 3];
            state = act(action);
            assert.ok(state.receipt, action);
          }
          assert.equal(state.profile.expedition.battle.wave, waves - 1);
          cleared = state;
        }
        assert.equal(state.profile.expedition.result, 'success');
        assert.deepEqual(state.profile.expedition.drops, drops);
        assert.equal(state.profile.materials, before.profile.materials + 2);
        assert.equal(courtProgress(state.profile, court).research, courtProgress(before.profile, court).research + 1);
        const silver = label === '精英' ? eliteSilver : 0;
        assert.equal(state.receipt.silver, silver);
        assert.equal(state.profile.balance, entered.profile.balance + silver);
        assert.equal(state.profile.weeklyElite?.count, silver ? 1 : undefined);
        assert.deepEqual(state.profile.trips, entered.profile.trips);
      }
    }
  });
}

test('the four courts share two elite payouts per traveler and reopen the quota on Monday at 05:00', t => {
  const dir = mkdtempSync(join(tmpdir(), 'duskbell-elite-'));
  const filename = join(dir, 'test.sqlite');
  let now = Date.parse('2026-12-25T12:00:00+08:00');
  let game = openGame(filename, () => now, () => 0.7);
  t.after(() => {
    game.close();
    rmSync(dir, { recursive: true });
  });
  const other = '84';
  finishTutorial(game);
  finishTutorial(game, other);
  const read = (id = player) => game.read(id);
  const act = (action, id = player) => game.apply(id, read(id).version, `heart-${action}`, read(id).day);
  const investigate = (entry, id = player) => {
    assert.ok(act(entry, id).receipt);
    assert.ok(act('investigate', id).receipt);
    return act('observe', id);
  };

  assert.match(renderCard(player, read(), 'red-heart').content, /每週精英獎.*剩 2\/2 次.*紅心每次 \+2 銀/);
  const firstEntry = act('enter');
  assert.match(renderCard(player, firstEntry).content, /戰勝或和平破解皆可領 \+2 銀/);
  act('investigate');
  const firstClue = act('observe');
  assert.equal(act('wrong').receipt, undefined);
  assert.equal(read().profile.weeklyElite, undefined);
  const first = act('door');
  assert.equal(first.receipt.silver, 2);
  assert.equal(first.profile.balance, firstEntry.profile.balance + 2);
  assert.deepEqual(first.profile.weeklyElite, { week: '2026-12-21', count: 1 });

  now += 86_400_000;
  const secondEntry = act('enter-club');
  let second = act('fight');
  for (let i = 0; i < 18 && second.profile.expedition.phase === 'fight'; i++) {
    const { round } = second.profile.expedition;
    second = act(round % 3 === 1 ? 'defend' : 'attack');
    if (second.profile.expedition.phase === 'fight') {
      assert.equal(second.receipt.silver, 0);
      assert.deepEqual(second.profile.weeklyElite, first.profile.weeklyElite);
    }
  }
  assert.equal(second.profile.expedition.result, 'success');
  assert.equal(second.receipt.silver, 4);
  assert.equal(second.profile.balance, secondEntry.profile.balance + 4);
  assert.deepEqual(second.profile.weeklyElite, { week: '2026-12-21', count: 2 });

  const thirdClue = investigate('enter-spade');
  const third = act('door');
  assert.equal(third.receipt.silver, 0);
  assert.equal(third.profile.balance, thirdClue.profile.balance);
  assert.equal(third.profile.materials, thirdClue.profile.materials + 2);
  assert.equal(courtProgress(third.profile, 'spade').research, 1);
  assert.match(renderCard(player, third).content, /本週精英獎已領滿/);

  act('enter-diamond', other);
  const retreated = act('retreat', other);
  assert.equal(retreated.receipt.silver, 0);
  assert.equal(retreated.profile.weeklyElite, undefined);
  investigate('enter-spade', other);
  const otherPaid = act('door', other);
  assert.equal(otherPaid.receipt.silver, 7);
  assert.deepEqual(otherPaid.profile.weeklyElite, { week: '2026-12-21', count: 1 });
  assert.deepEqual(read().profile.weeklyElite, second.profile.weeklyElite);

  now = Date.parse('2026-12-28T04:59:59.999+08:00');
  assert.equal(read().day, '2026-12-27');
  assert.match(renderCard(player, read(), 'visit-diamond').content, /每週精英獎.*剩 0\/2 次/);
  const pending = investigate('enter-diamond');
  game.close();
  now++;
  game = openGame(filename, () => now, () => assert.fail('the resumed encounter must not draw again'));
  const monday = read();
  assert.equal(monday.day, '2026-12-28');
  assert.deepEqual(monday.profile, pending.profile);
  assert.deepEqual(game.apply(player, firstClue.version, 'heart-door').receipt, first.receipt);
  assert.deepEqual(game.apply(player, second.version - 1, 'heart-attack').receipt, second.receipt);
  assert.deepEqual(read(), monday);

  const newWeek = act('door');
  assert.equal(newWeek.receipt.silver, 10);
  assert.equal(newWeek.profile.balance, pending.profile.balance + 10);
  assert.deepEqual(newWeek.profile.weeklyElite, { week: '2026-12-28', count: 1 });
  assert.deepEqual(newWeek.profile.trips, pending.profile.trips);
  assert.match(renderCard(player, newWeek).content, /每週精英獎 \+10 銀（本週剩 1 次）/);
  assert.deepEqual(game.apply(player, pending.version, 'heart-door').receipt, newWeek.receipt);
  assert.equal(read().version, newWeek.version);
  assert.deepEqual(read().profile, newWeek.profile);
  assert.deepEqual(read(other).profile, otherPaid.profile);
});

test('outfitting restores legacy successes and grants just one missing slot per clear through trip 126', t => {
  const dir = mkdtempSync(join(tmpdir(), 'duskbell-outfitting-'));
  const file = join(dir, 'test.sqlite');
  let now = Date.parse('2026-12-27T12:00:00+08:00');
  let game = openGame(file, () => now, () => 0);
  t.after(() => {
    game.close();
    rmSync(dir, { recursive: true });
  });
  const latePlayer = '84';
  const original = finishTutorial(game);
  const late = finishTutorial(game, latePlayer);
  game.close();

  const db = new DatabaseSync(file);
  const legacyReceipt = db.prepare(`
    INSERT INTO receipts (player, version, action, choice, day, label, silver, balance)
    VALUES (?, ?, ?, '', ?, ?, 0, ?)
  `);
  let version = original.version;
  for (let i = 0; i < 74; i++) {
    const fight = i % 2 === 0;
    legacyReceipt.run(player, version++, fight ? 'heart-attack' : 'heart-door', original.day,
      fight ? '擊倒發條守衛　普通材料 2 份' : '趁守衛停擺，從維修門通過　普通材料 2 份', original.profile.balance);
  }
  const update = db.prepare('UPDATE saves SET profile = ?, version = ? WHERE player = ?');
  update.run(JSON.stringify({ ...original.profile, experience: xpForLevel(80), research: 31, gear: { heart: 'travel' },
    expedition: { phase: 'ended', result: 'success', court: 'heart', act: 8, day: original.day, observed: true }
  }), version, player);
  update.run(JSON.stringify({ ...late.profile, experience: xpForLevel(80), research: 31,
    relics: { heart: { visits: 125 } }
  }), late.version, latePlayer);
  db.close();

  game = openGame(file, () => now, () => 0);
  const read = (id = player) => game.read(id);
  const act = (action, id = player) => game.apply(id, read(id).version, action, read(id).day);
  const peace = (id = player) => {
    for (const step of ['heart-enter', 'heart-investigate', 'heart-observe']) assert.ok(act(step, id).receipt);
    return act('heart-door', id);
  };
  const grant = () => read().profile.outfitting.granted;
  const controls = () => renderCard(player, read(), 'character').components.flatMap(row => row.components);

  assert.equal(read().profile.successfulTrips, 75);
  assert.equal(act('build-accept-outfitting').receipt, undefined);
  assert.ok(!controls().some(button => button.label === '接下整備委託'));
  const unlocked = peace();
  assert.equal(unlocked.profile.successfulTrips, 76);
  assert.equal(unlocked.profile.outfitting, undefined);
  assert.ok(controls().some(button => button.label === '接下整備委託'));
  const accepted = act('build-accept-outfitting');
  assert.equal(accepted.receipt.silver, 0);
  assert.deepEqual(grant(), []);

  now += 86_400_000;
  for (const step of ['enter', 'fight', 'attack', 'defend', 'attack', 'attack', 'defend']) assert.ok(act(`heart-${step}`).receipt);
  const beforeVictory = read();
  const won = act('heart-attack');
  assert.equal(won.profile.successfulTrips, 77);
  assert.equal(won.receipt.silver, 0);
  assert.match(won.receipt.label, /整備委託補給普通防具裝備/);
  assert.deepEqual(grant(), ['spade']);
  assert.deepEqual(won.profile.gear, { heart: 'travel' });
  assert.equal(courtProgress(won.profile, 'spade').research, 0);
  game.close();
  game = openGame(file, () => now, () => 0);
  assert.deepEqual(game.apply(player, beforeVictory.version, 'heart-attack').receipt, won.receipt);
  assert.equal(read().version, won.version);
  assert.deepEqual(grant(), ['spade']);
  assert.equal(act('build-accept-outfitting').receipt, undefined);

  const equipped = act('build-toggle-spade');
  assert.match(character(equipped.profile).gear.find(slot => slot.key === 'spade').detail, /普通黑羽護胸/);
  assert.ok(act('build-toggle-spade').receipt);
  assert.equal(act('build-toggle-spade').profile.gear.spade, null);
  act('heart-enter');
  act('heart-retreat');
  assert.equal(read().profile.successfulTrips, 77);
  assert.deepEqual(grant(), ['spade']);

  now += 86_400_000;
  assert.match(peace().receipt.label, /整備委託補給普通飾品一裝備/);
  assert.match(peace().receipt.label, /整備委託補給普通飾品二裝備/);
  assert.equal(outfittingStatus(read().profile).status, 'complete');
  now += 86_400_000;
  assert.doesNotMatch(peace().receipt.label, /整備委託/);
  assert.deepEqual(grant(), ['spade', 'club', 'diamond']);

  assert.equal(read(latePlayer).profile.successfulTrips, 125);
  assert.ok(act('build-accept-outfitting', latePlayer).receipt);
  const finalTrip = peace(latePlayer);
  assert.equal(finalTrip.profile.successfulTrips, 126);
  assert.deepEqual(finalTrip.profile.outfitting.granted, ['spade']);
  assert.match(finalTrip.receipt.label, /整備委託補給普通防具裝備/);
  assert.equal(outfittingStatus(finalTrip.profile).status, 'expired');
  const afterDeadline = peace(latePlayer);
  assert.equal(afterDeadline.profile.successfulTrips, 127);
  assert.deepEqual(afterDeadline.profile.outfitting.granted, ['spade']);
  assert.doesNotMatch(afterDeadline.receipt.label, /整備委託/);
});

test('all three life jobs share a quota, and only successful jobs consume it', t => {
  const game = openGame(':memory:');
  t.after(() => game.close());
  assert.equal(game.apply(player, 0, 'life-fish').profile, null);
  const completed = finishTutorial(game);
  assert.equal(completed.profile.life, undefined);

  const missing = game.apply(player, completed.version, 'life-craft');
  assert.match(missing.notice, /缺少.*鐘樓藥草/);
  assert.equal(missing.version, completed.version);
  assert.equal(lifeState(missing.profile, missing.day).used, 0);
  const gathered = game.apply(player, completed.version, 'life-gather');
  const replayed = game.apply(player, completed.version, 'life-gather');
  assert.equal(replayed.receipt.id, gathered.receipt.id);
  assert.equal(replayed.profile.life.stock.herbs, 1);
  assert.equal(game.apply(player, completed.version, 'life-fish').version, gathered.version);

  const fished = game.apply(player, gathered.version, 'life-fish');
  const crafted = game.apply(player, fished.version, 'life-craft');
  assert.equal(crafted.profile.life.used, 3);
  assert.deepEqual(crafted.profile.life.stock, { herbs: 0, fish: 1, salve: 1 });
  assert.deepEqual(crafted.profile.life.mastery, { gather: 25, fish: 25, craft: 25 });
  assert.equal(crafted.profile.experience, completed.profile.experience + 45);
  assert.equal(crafted.profile.balance, completed.profile.balance);
  assert.equal(tripsUsed(crafted.profile, crafted.day), 1);
  const duplicateCraft = game.apply(player, fished.version, 'life-craft');
  assert.equal(duplicateCraft.receipt.id, crafted.receipt.id);
  assert.deepEqual(duplicateCraft.profile.life, crafted.profile.life);

  for (const action of ['life-gather', 'life-fish', 'life-craft']) {
    const exhausted = game.apply(player, crafted.version, action);
    assert.match(exhausted.notice, /三次生活額度已用完/);
    assert.equal(exhausted.version, crafted.version);
  }
  const expedition = game.apply(player, crafted.version, 'heart-enter');
  const midExpedition = game.apply(player, expedition.version, 'life-sell-fish-one', expedition.day);
  assert.match(midExpedition.notice, /結束目前的王陵探索/);
  assert.deepEqual(midExpedition.profile.life, crafted.profile.life);
});

test('life stock and mastery survive reopening at 05:00 and sales do not spend any quota', t => {
  const dir = mkdtempSync(join(tmpdir(), 'duskbell-life-'));
  const filename = join(dir, 'test.sqlite');
  let now = Date.parse('2026-12-26T20:59:59.999Z');
  let game = openGame(filename, () => now);
  t.after(() => {
    game.close();
    rmSync(dir, { recursive: true });
  });
  let state = finishTutorial(game);
  for (let use = 0; use < 3; use += 1) state = game.apply(player, state.version, 'life-gather');
  const firstSale = game.apply(player, state.version, 'life-sell-herbs-one', state.day);
  assert.equal(firstSale.profile.balance, 192);
  assert.equal(firstSale.profile.life.used, 3);
  assert.equal(firstSale.profile.life.stock.herbs, 2);
  assert.equal(game.apply(player, state.version, 'life-sell-herbs-one', state.day).receipt.id, firstSale.receipt.id);
  const staleAll = game.apply(player, state.version, 'life-sell-herbs-all', state.day);
  assert.equal(staleAll.version, firstSale.version);
  assert.equal(staleAll.profile.balance, 192);
  game.close();

  now += 1;
  game = openGame(filename, () => now);
  const resumed = game.read(player);
  assert.equal(resumed.day, '2026-12-27');
  assert.deepEqual(lifeState(resumed.profile, resumed.day), {
    day: '2026-12-27', used: 0, stock: { herbs: 2 }, mastery: { gather: 75 }
  });
  assert.equal(game.apply(player, state.version, 'life-sell-herbs-one', state.day).receipt.id, firstSale.receipt.id);
  const expired = game.apply(player, resumed.version, 'life-sell-herbs-all', state.day);
  assert.match(expired.notice, /新價格/);
  assert.equal(expired.version, resumed.version);
  assert.equal(expired.profile.life.stock.herbs, 2);
  const sale = game.apply(player, resumed.version, 'life-sell-herbs-all', resumed.day);
  assert.equal(sale.receipt.silver, 20);
  assert.equal(sale.profile.life.used, 0);
  assert.equal(sale.profile.balance, 212);
  assert.equal(game.apply(player, resumed.version, 'life-sell-herbs-all', resumed.day).receipt.id, sale.receipt.id);
  const emptySale = game.apply(player, sale.version, 'life-sell-herbs-one', sale.day);
  assert.match(emptySale.notice, /沒有鐘樓藥草可出售/);
  assert.equal(emptySale.version, sale.version);
  const nextDay = game.apply(player, sale.version, 'life-fish');
  assert.equal(nextDay.profile.life.used, 1);
  assert.equal(nextDay.profile.life.stock.fish, 1);
  assert.equal(nextDay.profile.life.mastery.gather, 75);
});

test('daily buyback quotes are shared, bounded and stable within each Taiwan game day', t => {
  let now = Date.parse('2026-12-26T20:59:59.999Z');
  const game = openGame(':memory:', () => now);
  t.after(() => game.close());
  const first = finishTutorial(game);
  const second = finishTutorial(game, 'other');
  assert.deepEqual(first.quote, second.quote);
  assert.equal(first.quote.material, 18);

  now += 1;
  const updated = game.read(player);
  assert.deepEqual(updated.quote, game.read('other').quote);
  assert.equal(updated.quote.material, 10);
  const legacy = game.apply(player, first.version, 'sell-one');
  assert.match(legacy.notice, /新價格/);
  assert.equal(legacy.profile.materials, 2);
  now += 60 * 60 * 1000;
  assert.deepEqual(game.read(player).quote, updated.quote);

  const base = { material: 14, herbs: 14, fish: 14, salve: 28 };
  const pricesSeen = Object.fromEntries(Object.keys(base).map(item => [item, new Set()]));
  for (let offset = 1; offset <= 62; offset += 1) {
    const current = marketQuote(gameDay(now + offset * 86_400_000));
    for (const [item, price] of Object.entries(current)) {
      assert.ok(price >= base[item] * 0.7 && price <= base[item] * 1.3);
      pricesSeen[item].add(price);
    }
  }
  assert.ok(Object.values(pricesSeen).every(prices => prices.size > 1));
});

test('material sale proceeds buy one cottage, including exactly 1,000 silver', t => {
  const dir = mkdtempSync(join(tmpdir(), 'duskbell-housing-'));
  const filename = join(dir, 'test.sqlite');
  let now = Date.parse('2026-12-26T12:00:00+08:00');
  let game = openGame(filename, () => now);
  t.after(() => {
    game.close();
    rmSync(dir, { recursive: true });
  });
  let state = finishTutorial(game);
  const unaffordable = game.apply(player, state.version, 'house-buy');
  assert.match(unaffordable.notice, /銀幣不足/);
  assert.equal(unaffordable.version, state.version);
  assert.equal(unaffordable.profile.lodging, '旅館（免費）');

  const exact = advance({ ...state.profile, balance: cottagePrice }, 'house-buy', undefined, state.day, state.quote);
  assert.equal(exact.profile.balance, 0);
  assert.equal(exact.profile.lodging, '溫馨小屋');

  state = game.apply(player, state.version, 'sell-all', state.day);
  for (let day = 0; day < 40 && state.profile.balance < cottagePrice; day += 1) {
    now += 86_400_000;
    for (let used = 0; used < 3; used += 1) state = game.apply(player, state.version, 'life-gather');
    state = game.apply(player, state.version, 'life-sell-herbs-all', state.day);
  }
  assert.ok(state.profile.balance >= cottagePrice);
  const bought = game.apply(player, state.version, 'house-buy');
  assert.equal(bought.profile.lodging, '溫馨小屋');
  assert.equal(bought.profile.balance, state.profile.balance - 1000);
  assert.equal(bought.receipt.silver, -1000);
  game.close();

  now += 86_400_000;
  game = openGame(filename, () => now);
  const resumed = game.read(player);
  assert.equal(resumed.profile.lodging, '溫馨小屋');
  assert.equal(resumed.profile.balance, bought.profile.balance);
  assert.equal(game.apply(player, state.version, 'house-buy').receipt.id, bought.receipt.id);
  const again = game.apply(player, resumed.version, 'house-buy');
  assert.match(again.notice, /溫馨小屋/);
  assert.equal(again.version, resumed.version);
  assert.equal(again.profile.balance, bought.profile.balance);
  assert.equal(game.receipts(player).filter(receipt => receipt.silver === -1000).length, 1);
});

test('case proofs are independent, consume two checks, and share the tutorial report limit', t => {
  let now = Date.parse('2026-12-26T20:59:59.999Z');
  const game = openGame(':memory:', () => now);
  t.after(() => game.close());
  assert.equal(game.apply(player, 0, 'case-accept').profile, null);
  const tutorial = finishTutorial(game);
  const accepted = game.apply(player, tutorial.version, 'case-accept');
  assert.equal(accepted.profile.purseCase.acceptedDay, accepted.day);
  assert.equal(investigationsUsed(accepted.profile, accepted.day), 0);
  assert.match(game.apply(player, accepted.version, 'case-report').notice, /證詞與物證都齊/);

  const statement = game.apply(player, accepted.version, 'case-witness');
  assert.equal(statement.profile.purseCase.witness.day, statement.day);
  assert.equal(statement.profile.purseCase.evidence, undefined);
  assert.equal(investigationsUsed(statement.profile, statement.day), 1);
  const replayed = game.apply(player, accepted.version, 'case-witness');
  assert.equal(replayed.receipt.id, statement.receipt.id);
  assert.equal(investigationsUsed(replayed.profile, replayed.day), 1);
  const repeatedCheck = game.apply(player, statement.version, 'case-witness');
  assert.match(repeatedCheck.notice, /已記下船夫的證詞/);
  assert.equal(repeatedCheck.version, statement.version);
  const atLimit = { ...statement.profile, investigations: { day: statement.day, count: 2 } };
  assert.match(advanceCase(atLimit, 'case-evidence', statement.day).notice, /查證額度已用完/);

  const found = game.apply(player, statement.version, 'case-evidence');
  assert.equal(investigationsUsed(found.profile, found.day), 2);
  assert.equal(found.profile.purseCase.evidence.day, found.day);
  assert.equal(found.profile.balance, 174);
  assert.deepEqual(found.profile.catalog, tutorial.profile.catalog);
  const blocked = game.apply(player, found.version, 'case-report');
  assert.match(blocked.notice, /交差額度已用完/);
  assert.equal(blocked.version, found.version);
  assert.equal(blocked.profile.purseCase.closedDay, undefined);
  assert.equal(blocked.profile.balance, 174);

  now += 1;
  const closed = game.apply(player, found.version, 'case-report');
  assert.equal(closed.profile.purseCase.closedDay, '2026-12-27');
  assert.equal(closed.profile.reportDay, '2026-12-27');
  assert.equal(closed.profile.balance, 204);
  assert.equal(closed.profile.experience, 42);
  assert.equal(investigationsUsed(closed.profile, closed.day), 0);
  assert.equal(game.apply(player, found.version, 'case-report').receipt.id, closed.receipt.id);
  now += 86_400_000;
  const again = game.apply(player, closed.version, 'case-report');
  assert.match(again.notice, /已經收回錢袋/);
  assert.equal(again.profile.balance, 204);
  assert.equal(game.receipts(player).filter(receipt => /一袋銀幣/.test(receipt.label)).length, 1);
});

test('physical evidence found first survives a SQLite restart across 05:00', t => {
  const dir = mkdtempSync(join(tmpdir(), 'duskbell-case-'));
  const filename = join(dir, 'test.sqlite');
  let now = Date.parse('2026-12-26T20:59:59.999Z');
  let game = openGame(filename, () => now);
  t.after(() => {
    game.close();
    rmSync(dir, { recursive: true });
  });
  let state = finishTutorial(game);
  state = game.apply(player, state.version, 'case-accept');
  const acceptedVersion = state.version;
  state = game.apply(player, acceptedVersion, 'case-evidence');
  const evidenceReceipt = state.receipt.id;
  assert.equal(state.profile.purseCase.witness, undefined);
  assert.equal(investigationsUsed(state.profile, state.day), 1);
  game.close();

  now += 1;
  game = openGame(filename, () => now);
  state = game.read(player);
  assert.equal(state.day, '2026-12-27');
  assert.equal(state.profile.purseCase.evidence.day, '2026-12-26');
  assert.equal(investigationsUsed(state.profile, state.day), 0);
  assert.equal(game.apply(player, acceptedVersion, 'case-evidence').receipt.id, evidenceReceipt);
  state = game.apply(player, state.version, 'case-witness');
  assert.equal(state.profile.purseCase.witness.day, '2026-12-27');
  assert.equal(investigationsUsed(state.profile, state.day), 1);
  state = game.apply(player, state.version, 'case-report');
  assert.equal(state.profile.purseCase.closedDay, '2026-12-27');
  assert.equal(game.read('other').profile, null);
});

test('old purse cases import social effects once without changing the facts or unrelated residents', t => {
  const directory = mkdtempSync(join(tmpdir(), 'duskbell-purse-standing-'));
  const file = join(directory, 'test.sqlite');
  let now = Date.parse('2026-12-29T04:59:59.999+08:00');
  const reopen = () => openGame(file, () => now);
  let game = reopen();
  t.after(() => {
    game.close();
    rmSync(directory, { recursive: true });
  });
  const start = finishTutorial(game);
  game.close();

  const transferDay = '2026-12-25';
  const verdictDay = '2026-12-26';
  const returnDay = '2026-12-27';
  const event = 'purse-seal-rubbing';
  const stamp = { event, transferDay };
  const blackMarket = { day: transferDay, event, item: '青線封記拓片', source: '啵啵的櫃檯', destination: '黑市掮客' };
  const verdict = { ...stamp, day: verdictDay, outcome: 'upheld', fine: 18, paid: 18 };
  const caseWithVerdict = { closedDay: transferDay, blackMarket, sealInquiry: { verdict } };
  const returned = { ...stamp, day: returnDay, from: '旅人代管', to: '啵啵' };
  const recovered = { ...stamp, day: verdictDay, from: '黑市掮客', to: '旅人代管' };
  const repairedCase = { ...caseWithVerdict, sealInquiry: { verdict, remedy: { recovered, returned } } };
  const unrelatedCase = { ...caseWithVerdict, sealInquiry: { verdict: { ...verdict, transferDay: '2026-12-20' } } };
  const scenarios = [
    { id: player, purseCase: caseWithVerdict, guild: 4, bobo: 2, effects: { confirmedTrade: verdictDay } },
    { id: '43', purseCase: repairedCase, guild: 5, bobo: 3, effects: { confirmedTrade: verdictDay, remedyReturned: returnDay } },
    { id: '44', purseCase: { closedDay: transferDay }, guild: 5, bobo: 3, effects: { legalReturn: transferDay } },
    { id: '45', purseCase: unrelatedCase, guild: 5, bobo: 2 }
  ];
  const db = new DatabaseSync(file);
  const save = db.prepare('INSERT INTO saves (player, version, profile) VALUES (?, ?, ?) ON CONFLICT(player) DO UPDATE SET profile = excluded.profile');
  const profiles = new Map();
  for (const { id, purseCase } of scenarios) {
    const profile = { ...start.profile, purseCase, standing: { guild: 5, press: 4 }, residentAffinity: { bobo: 2, gru: 7 } };
    save.run(id, start.version, JSON.stringify(profile));
    profiles.set(id, profile);
  }
  db.close();

  game = reopen();
  const purchases = new Map();
  for (const { id, bobo, guild, effects } of scenarios) {
    const oldProfile = profiles.get(id);
    const state = game.read(id);
    assert.equal(state.version, start.version);
    assert.deepEqual(state.profile, { ...oldProfile, standing: { guild, press: 4 }, residentAffinity: { bobo, gru: 7 },
      ...(effects && { purseSocialEffects: effects }) });
    assert.deepEqual(renderCard(id, state, 'street-quay'), renderCard(id, { ...state, profile: oldProfile }, 'street-quay'));
    assert.deepEqual(game.read(id), state);
    const bought = game.apply(id, state.version, 'buy-bread');
    assert.equal(bought.receipt.silver, -4);
    assert.deepEqual(bought.profile, { ...state.profile, bread: state.profile.bread + 1, balance: state.profile.balance - 4 });
    purchases.set(id, bought);
  }

  game.close();
  now++;
  game = reopen();
  for (const [id, bought] of purchases) {
    const replay = game.apply(id, start.version, 'buy-bread');
    assert.equal(replay.receipt.id, bought.receipt.id);
    assert.deepEqual(replay.profile, bought.profile);
    assert.deepEqual(game.read(id).profile, bought.profile);
  }
});

for (const route of ['fight', 'investigate']) {
  test(`the ${route} route alone unlocks all eight memories and the red-heart ending`, t => {
    const dir = mkdtempSync(join(tmpdir(), 'duskbell-red-heart-story-'));
    const filename = join(dir, 'test.sqlite');
    let now = Date.parse('2026-12-26T12:00:00+08:00');
    let game = openGame(filename, () => now, () => 0);
    t.after(() => {
      game.close();
      rmSync(dir, { recursive: true });
    });

    let state = finishTutorial(game);
    const locked = game.apply(player, state.version, 'story-read-1');
    assert.match(locked.notice, /已解鎖/);
    assert.equal(locked.version, state.version);
    assert.match(game.apply(player, state.version, 'story-finish').notice, /先依序讀完/);
    const visited = new Set();
    const readAt = [];
    let endingRun;
    let lastAction;
    for (let expectedResearch = 2; expectedResearch <= 31; expectedResearch += 1) {
      if (tripsUsed(state.profile, state.day) === 2) {
        now += 86_400_000;
        state = game.read(player);
      }
      if (state.profile.balance < 6) state = game.apply(player, state.version, 'sell-all', state.day);
      state = game.apply(player, state.version, 'heart-enter');
      visited.add(state.profile.expedition.act);
      state = game.apply(player, state.version, `heart-${route}`);

      if (route === 'investigate') {
        state = game.apply(player, state.version, 'heart-observe');
        const wrong = game.apply(player, state.version, 'heart-wrong');
        assert.equal(wrong.version, state.version);
        assert.match(wrong.notice, /通行線索/);
        lastAction = 'heart-door';
      } else {
        for (const action of ['attack', 'defend', 'attack', 'attack', 'defend']) {
          state = game.apply(player, state.version, `heart-${action}`);
        }
        lastAction = 'heart-attack';
      }
      const beforeVictory = state.version;
      state = game.apply(player, beforeVictory, lastAction);
      assert.equal(state.profile.expedition.result, 'success');
      assert.equal(state.profile.research, expectedResearch);
      assert.equal(state.profile.catalog.includes(redHeartCrown), expectedResearch >= 30);
      if (expectedResearch === 31) endingRun = { version: beforeVictory, receipt: state.receipt.id };

      const act = redHeartActs[state.profile.redHeartStory?.readActs ?? 0];
      if (expectedResearch === act?.threshold) {
        const next = (state.profile.redHeartStory?.readActs ?? 0) + 1;
        const unread = game.apply(player, state.version, `story-read-${next + 1}`);
        assert.equal(unread.version, state.version);
        state = game.apply(player, state.version, `story-read-${next}`);
        assert.equal(state.profile.redHeartStory.readActs, next);
        readAt.push(expectedResearch);
      }
    }

    assert.deepEqual(readAt, [3, 5, 7, 11, 15, 19, 25, 31]);
    assert.deepEqual([...visited], [1, 2, 3, 4, 5, 6, 7, 8]);
    assert.equal(game.apply(player, endingRun.version, lastAction).receipt.id, endingRun.receipt);
    const beforeEnding = state.version;
    const ended = game.apply(player, beforeEnding, 'story-finish');
    assert.equal(ended.profile.redHeartStory.endingDay, state.day);
    assert.equal(ended.profile.balance, state.profile.balance);
    assert.equal(ended.profile.catalog.filter(item => item === redHeartCrown).length, 1);
    game.close();

    now += 86_400_000;
    game = openGame(filename, () => now);
    const saved = game.read(player);
    assert.deepEqual(saved.profile.redHeartStory, ended.profile.redHeartStory);
    assert.equal(game.apply(player, beforeEnding, 'story-finish').receipt.id, ended.receipt.id);
    assert.match(game.apply(player, saved.version, 'story-finish').notice, /已讀完/);
  });
}
