import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { character } from '../src/character.js';
import { courtProgress, courts, hasFourCrowns, hasStorybook } from '../src/courts.js';
import { portfolio } from '../src/exchange.js';
import { residence, tripsUsed } from '../src/first-night.js';
import { lifeState } from '../src/life.js';
import { earnedToday } from '../src/progression.js';
import { combatTurn } from '../src/red-heart.js';
import { collectionSize, successfulExpeditions } from '../src/relics.js';
import { investigationsUsed } from '../src/residents.js';
import { openGame } from '../src/store.js';
import { program } from '../src/theater.js';

const dayLength = 86_400_000;
const monday = Date.parse('2027-01-04T12:00:00+08:00');

function journey(t, start) {
  const directory = mkdtempSync(join(tmpdir(), 'duskbell-journey-'));
  const file = join(directory, 'test.sqlite');
  let time = start;
  let seed = 24017;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  const connect = () => openGame(file, () => time, random);
  let game = connect();
  t.after(() => {
    game.close();
    rmSync(directory, { recursive: true });
  });
  const reopen = () => {
    game.close();
    game = connect();
  };
  const read = player => game.read(player);
  const apply = (player, action, value) => {
    const before = read(player);
    const next = game.apply(player, before.version, action, value ?? before.day);
    assert.ok(next.receipt, `${player} ${before.day} ${action} ${next.notice ?? ''}`);
    assert.equal(next.version, before.version + 1);
    assert.equal(next.profile.balance ?? 0, (before.profile?.balance ?? 0) + next.receipt.silver);
    return next;
  };
  const replay = (player, action, previous, value = previous.day) => {
    const before = read(player);
    const duplicate = game.apply(player, previous.version - 1, action, value);
    assert.deepEqual(duplicate.receipt, previous.receipt);
    assert.deepEqual(read(player), before);
  };
  const enroll = player => {
    for (const [action, value] of [['name', player], ['avatar', 'cropped'], ['mask', 'plain'], ['origin', 'farmer']]) {
      apply(player, action, value);
    }
    return apply(player, 'enroll');
  };
  return { file, read, apply, replay, enroll, reopen, at: timestamp => { time = timestamp; },
    board: () => game.exchange(),
    attempt: (player, action) => game.apply(player, read(player).version, action, read(player).day) };
}

test('a SQLite snapshot restores both travelers, open holdings, receipts and an unfinished trip', t => {
  const { apply, board, enroll, file, read } = journey(t, monday);
  for (const player of ['主存檔', '同行旅人']) {
    enroll(player);
    for (const [action, value] of [['clue', 'gear'], ['enter'], ['clear'], ['report']]) apply(player, action, value);
  }
  const player = '主存檔';
  const market = board();
  const order = `trade-slime-buy-1-${market.slot}`;
  const bought = apply(player, order);
  const trip = apply(player, 'heart-enter');
  const saved = apply(player, 'heart-investigate');
  const peer = read('同行旅人');
  const snapshot = join(file, '..', 'snapshot.sqlite');
  const source = new DatabaseSync(file);
  try {
    source.prepare('VACUUM INTO ?').run(snapshot);
  } finally {
    source.close();
  }
  apply(player, 'heart-retreat');
  assert.notDeepEqual(read(player).profile.expedition, saved.profile.expedition);

  const restored = openGame(snapshot, () => monday + dayLength, () => assert.fail('a restored trip must not draw again'));
  try {
    assert.deepEqual(restored.read(player).profile, saved.profile);
    assert.deepEqual(restored.read('同行旅人').profile, peer.profile);
    for (const [action, previous] of [[order, bought], ['heart-enter', trip]]) {
      assert.deepEqual(restored.apply(player, previous.version - 1, action, previous.day).receipt, previous.receipt);
    }
    assert.equal(restored.read(player).version, saved.version);
    const checked = restored.apply(player, saved.version, 'heart-observe');
    const cleared = restored.apply(player, checked.version, 'heart-door');
    assert.equal(cleared.profile.expedition.result, 'success');
    assert.deepEqual(cleared.profile.exchange.holdings, bought.profile.exchange.holdings);
    assert.equal(restored.apply(player, checked.version, 'heart-door').receipt.id, cleared.receipt.id);
    assert.equal(restored.read(player).profile.materials, 4);
    assert.equal(read(player).profile.expedition.result, 'retreat');
  } finally {
    restored.close();
  }
});

test('a new traveler resumes across 05:00 and balances seven days of actual town activity', t => {
  const firstBell = Date.parse('2027-01-05T04:59:59.999+08:00');
  const { apply, attempt, at, board, enroll, read, reopen, replay } = journey(t, firstBell);
  const player = '旅人';
  const run = (action, value) => apply(player, action, value);
  const enrolled = enroll(player);
  assert.equal(enrolled.profile.balance, 150);
  replay(player, 'enroll', enrolled);
  run('clue', 'witness');
  const departure = run('enter');
  assert.equal(departure.profile.balance, 144);
  at(firstBell + 1);
  reopen();
  replay(player, 'enter', departure);
  assert.equal(tripsUsed(read(player).profile, read(player).day), 0);
  run('clear');
  const report = run('report');
  assert.equal(report.profile.balance, 174);
  assert.equal(report.profile.materials, 2);
  const bread = run('buy-bread');

  for (let day = 1; day <= 6; day++) {
    at(monday + dayLength * day);
    if (day === 2) {
      run('honey-boat');
      run('honey-slip');
      assert.equal(investigationsUsed(read(player).profile, read(player).day), 2);
      run('honey-report');
    }
    if (day === 3) run('pet-slime-invite');
    if (day >= 3) run('pet-slime-talk-0');
    const arrival = run('heart-enter');
    run('heart-investigate');
    run('heart-observe');
    const cleared = run('heart-door');
    assert.equal(cleared.profile.expedition.result, 'success');
    assert.deepEqual(cleared.profile.expedition.drops, arrival.profile.expedition.drops);
    run('life-gather');
    run('life-fish');
    run('life-craft');
    assert.equal(attempt(player, 'life-fish').receipt, undefined);
    run('life-sell-fish-all');
    run('sell-all');
    if (program(read(player).day).open) {
      for (const action of ['show-enter', 'show-rise', `show-choose-${day % 2}`, 'show-finish']) run(action);
    }
    reopen();
    replay(player, 'heart-door', cleared);
    const { profile, day: date } = read(player);
    assert.equal(lifeState(profile, date).used, 3);
    assert.equal(tripsUsed(profile, date), 1);
    assert.ok(earnedToday(profile, date) <= 100);
    assert.equal(read('旁觀旅人').profile, null);
  }
  replay(player, 'report', report);
  replay(player, 'buy-bread', bread);
  const profile = read(player).profile;
  assert.equal(profile.bread, 3);
  assert.equal(profile.friends.slime.bond, 80);
  assert.equal(profile.life.stock.salve, 6);
  assert.equal(Object.keys(profile.playbills).length, 2);
  assert.equal(successfulExpeditions(profile), 7);
  assert.ok(board().open);
});

function explore(run, read, court, fight) {
  run(court === 'heart' ? 'heart-enter' : `heart-enter-${court}`);
  if (!fight) {
    for (const action of ['heart-investigate', 'heart-observe', 'heart-door']) run(action);
    return;
  }
  run('heart-fight');
  for (let turns = 0; turns < 40; turns++) {
    const { profile } = read();
    const { expedition } = profile;
    if (expedition.phase !== 'fight') return;
    const turn = combatTurn(expedition, profile);
    let action = 'heart-attack';
    if (turn.mirrorSide) action = `heart-mirror-${turn.mirrorSide}`;
    else if (turn.canInterrupt) action = 'heart-interrupt';
    else if (turn.canBreakFormation) action = 'heart-break-formation';
    else if (turn.canTether) action = 'heart-tether';
    else if (turn.canFocus) action = 'heart-focus';
    else if (turn.canEvade) action = 'heart-evade';
    else if (turn.damage && (turn.reflectsAttack || turn.attack < expedition.enemyHealth)) action = 'heart-defend';
    else if (profile.bread && expedition.health <= 7) action = 'heart-bread';
    else if (turn.spellDamage >= turn.attack && !turn.reflectsAttack) action = 'heart-spell';
    run(action);
  }
  assert.fail(`The simulated ${court} fight did not resolve in 40 turns`);
}

test('four offline routines exercise the real progression and reconcile two years of cash, homes and holdings', {
  skip: process.env.DUSKBELL_LONG_TEST !== '1' && 'Set DUSKBELL_LONG_TEST=1 to run the 731-day balance check'
}, t => {
  const { apply, at, board, enroll, file, read, reopen, replay } = journey(t, monday);
  const routines = [
    { player: 'daily', active: () => true, trips: 2, work: 3 },
    { player: 'combat', active: day => day % 7 < 4, trips: 2, work: 2, fights: true },
    { player: 'weekends', active: day => day % 7 >= 5, trips: 1, work: 2 },
    { player: 'occasional', active: day => day % 9 === 0, trips: 1, work: 1 }
  ];
  const tours = Object.keys(courts);
  const visits = new Map(routines.map(({ player }) => [player, 0]));
  for (const { player } of routines) {
    enroll(player);
    for (const action of ['clue', 'enter', 'clear', 'report']) apply(player, action, action === 'clue' ? 'gear' : undefined);
  }
  for (let day = 1; day < 731; day++) {
    at(monday + day * dayLength);
    const market = board();
    for (const { player, active, trips, work, fights } of routines) {
      if (!active(day)) continue;
      const state = () => read(player);
      const run = (action, value) => apply(player, action, value);
      const today = state().day;
      if (!state().profile.companion) run('pet-slime-invite');
      run('pet-slime-talk-0');
      if (fights) {
        const stats = character(state().profile);
        if (stats.free > 0) {
          const stat = stats.values.vitality < 22 ? 'vitality' : stats.values.agility < 16 ? 'agility' : 'will';
          run(`build-add-${stat}`);
        }
        if (state().profile.bread < 2 && state().profile.balance > 20) run('buy-bread');
      }
      for (let i = 0; i < trips; i++) {
        const visited = visits.get(player);
        explore(run, state, tours[visited % tours.length], Boolean(fights && (visited % 3 !== 0)));
        visits.set(player, visited + 1);
      }
      const jobs = ['life-gather', 'life-fish', day % 2 ? 'life-craft' : 'life-gather'];
      for (const action of jobs.slice(0, work)) run(action);
      if (state().profile.materials) run('sell-all');
      for (const item of ['herbs', 'fish', 'salve']) {
        if (state().profile.life?.stock?.[item]) run(`life-sell-${item}-all`);
      }
      const issue = market.issue.id;
      if (!state().profile.issues?.[issue]) {
        for (const step of ['witness', 'proof', 'press']) run(`news-${step}-${issue}`);
      }
      if (program(today).open) {
        for (const action of ['show-enter', 'show-rise', `show-choose-${day % 2}`, 'show-finish']) run(action);
      }
      for (const court of tours) {
        const found = courtProgress(state().profile, court);
        const prefix = court === 'heart' ? 'story-' : `story-${court}-`;
        for (let act = (found.readActs ?? 0) + 1; act <= courts[court].acts.length; act++) {
          if (found.research < courts.heart.acts[act - 1].threshold) break;
          run(`${prefix}read-${act}`);
        }
        if (courtProgress(state().profile, court).readActs === 8 && !found.endingDay) run(`${prefix}finish`);
      }
      const { profile } = state();
      if (hasFourCrowns(profile) && !profile.finaleDay) run('story-finale');
      if (hasStorybook(profile) && !profile.dinnerDay) run('story-dinner');
      const home = residence(profile);
      if (home.next && profile.balance >= home.next.price + 100) {
        const action = home.index === 0 ? 'house-buy' : `house-upgrade-${home.index + 1}`;
        const bought = run(action);
        replay(player, action, bought);
      }
      if (player === 'daily' && day % 14 === 0 && state().profile.balance >= 300) {
        const side = state().profile.exchange?.holdings?.slime ? 'sell' : 'buy';
        const action = `trade-slime-${side}-2-${market.slot}`;
        const traded = run(action);
        replay(player, action, traded);
      }
      const current = state().profile;
      assert.ok(earnedToday(current, today) <= 100);
      assert.equal(tripsUsed(current, today), trips);
      assert.equal(lifeState(current, today).used, work);
    }
    if (day % 90 === 0) {
      const saves = routines.map(({ player }) => read(player));
      reopen();
      for (const [index, { player }] of routines.entries()) assert.deepEqual(read(player), saves[index]);
    }
  }

  const market = board();
  if (!read('daily').profile.exchange.holdings.slime) apply('daily', `trade-slime-buy-2-${market.slot}`);
  const { prices } = market;
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const sums = db.prepare(`SELECT SUM(silver) AS balance,
      SUM(CASE WHEN action NOT LIKE 'trade-%' AND action NOT LIKE 'house-%' THEN silver ELSE 0 END) AS activity,
      SUM(CASE WHEN action LIKE 'house-%' THEN -silver ELSE 0 END) AS housing
      FROM receipts WHERE player = ?`);
    for (const { player } of routines) {
      const { profile } = read(player);
      const { balance, activity, housing } = sums.get(player);
      const { net, unrealized } = portfolio(profile.exchange, prices);
      assert.equal(profile.balance, balance);
      assert.equal(residence(profile).invested, housing);
      assert.equal(activity + (profile.exchange?.realized ?? 0) + unrealized, balance + housing + net);
      assert.ok(visits.get(player) >= successfulExpeditions(profile) - 1);
      assert.ok(collectionSize(profile) <= 80);
      assert.ok(Object.values(profile.life.mastery).every(points => points <= 10_000));
      const level = character(profile).level;
      t.diagnostic(`${player}: level ${level}, ${successfulExpeditions(profile)} clears, ${collectionSize(profile)} relics, ${balance} silver, ${housing} housing, ${net} holdings`);
    }
  } finally {
    db.close();
  }
  const daily = read('daily').profile;
  assert.ok(hasFourCrowns(daily) && daily.finaleDay && daily.dinnerDay);
  assert.equal(collectionSize(daily), 80);
  assert.equal(character(daily).level, 100);
  assert.ok(daily.exchange.holdings.slime);
  const combat = read('combat').profile;
  assert.ok(Object.keys(combat.battleRecord.bossWins).length > 0);
  assert.ok(character(combat).gear.every(slot => slot.unlocked));
  assert.ok(hasFourCrowns(read('weekends').profile));
  assert.ok(character(read('occasional').profile).level < 100);
});
