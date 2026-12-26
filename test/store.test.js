import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import { gameDay, tripsUsed } from '../src/first-night.js';
import { lifeState } from '../src/life.js';
import { openGame } from '../src/store.js';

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

test('each clue converges on the same entry and optional sale stays separate', t => {
  const game = openGame(':memory:');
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
    const sold = game.apply(clue, reported.version, 'sell-all');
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
  const game = openGame(':memory:', () => now);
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

test('red-heart combat resumes after restart at 05:00 and bread and victory are recorded once', t => {
  const dir = mkdtempSync(join(tmpdir(), 'duskbell-combat-'));
  const filename = join(dir, 'test.sqlite');
  let now = Date.parse('2026-12-26T20:59:59.999Z');
  let game = openGame(filename, () => now);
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

  now += 1;
  game = openGame(filename, () => now);
  const resumed = game.read(player);
  assert.deepEqual(resumed.profile.expedition, state.profile.expedition);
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
  assert.equal(state.profile.materials, 4);
  assert.equal(state.profile.research, 2);
  assert.equal(state.profile.balance, 168);
  assert.equal(tripsUsed(state.profile, state.day), 0);
  assert.equal(game.apply(player, state.version - 1, 'heart-attack').receipt.id, state.receipt.id);
  assert.equal(tripsUsed(game.apply(player, state.version, 'heart-enter').profile, state.day), 1);
});

test('red-heart defeat and retreat keep the paid trip without granting rewards', t => {
  let now = Date.parse('2026-12-26T20:59:59.999Z');
  const game = openGame(':memory:', () => now);
  t.after(() => game.close());
  let state = finishTutorial(game);
  state = game.apply(player, state.version, 'heart-enter');
  state = game.apply(player, state.version, 'heart-fight');
  for (let turn = 0; turn < 5; turn += 1) state = game.apply(player, state.version, 'heart-attack');
  assert.equal(state.profile.expedition.result, 'defeat');
  assert.equal(state.profile.expedition.health, 0);
  assert.equal(state.profile.balance, 168);
  assert.equal(tripsUsed(state.profile, state.day), 2);

  now += 1;
  state = game.apply(player, state.version, 'heart-enter');
  state = game.apply(player, state.version, 'heart-investigate');
  state = game.apply(player, state.version, 'heart-retreat');
  assert.equal(state.profile.expedition.result, 'retreat');
  assert.equal(state.profile.balance, 162);
  assert.equal(tripsUsed(state.profile, state.day), 1);
  assert.equal(state.profile.materials, 2);
  assert.equal(state.profile.research, 1);
  assert.deepEqual(state.profile.catalog, ['銀兔齒輪']);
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
  const midExpedition = game.apply(player, expedition.version, 'life-sell-fish-one');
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
  const firstSale = game.apply(player, state.version, 'life-sell-herbs-one');
  assert.equal(firstSale.profile.balance, 188);
  assert.equal(firstSale.profile.life.used, 3);
  assert.equal(firstSale.profile.life.stock.herbs, 2);
  assert.equal(game.apply(player, state.version, 'life-sell-herbs-one').receipt.id, firstSale.receipt.id);
  const staleAll = game.apply(player, state.version, 'life-sell-herbs-all');
  assert.equal(staleAll.version, firstSale.version);
  assert.equal(staleAll.profile.balance, 188);
  game.close();

  now += 1;
  game = openGame(filename, () => now);
  const resumed = game.read(player);
  assert.equal(resumed.day, '2026-12-27');
  assert.deepEqual(lifeState(resumed.profile, resumed.day), {
    day: '2026-12-27', used: 0, stock: { herbs: 2 }, mastery: { gather: 75 }
  });
  const sale = game.apply(player, resumed.version, 'life-sell-herbs-all');
  assert.equal(sale.receipt.silver, 28);
  assert.equal(sale.profile.life.used, 0);
  assert.equal(sale.profile.balance, 216);
  assert.equal(game.apply(player, resumed.version, 'life-sell-herbs-all').receipt.id, sale.receipt.id);
  const emptySale = game.apply(player, sale.version, 'life-sell-herbs-one');
  assert.match(emptySale.notice, /沒有鐘樓藥草可出售/);
  assert.equal(emptySale.version, sale.version);
  const nextDay = game.apply(player, sale.version, 'life-fish');
  assert.equal(nextDay.profile.life.used, 1);
  assert.equal(nextDay.profile.life.stock.fish, 1);
  assert.equal(nextDay.profile.life.mastery.gather, 75);
});
