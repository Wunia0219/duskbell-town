import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { canUseBossSupport, recoveryFees } from '../src/battle-recovery.js';
import { character } from '../src/character.js';
import { courtProgress, courts, hasFourCrowns, hasStorybook } from '../src/courts.js';
import { portfolio } from '../src/exchange.js';
import { prices, residence, tripsUsed } from '../src/first-night.js';
import { deepWorkBonusPercent, deepWorkOffer, lifeState } from '../src/life.js';
import { earnedToday } from '../src/progression.js';
import { combatTurn } from '../src/red-heart.js';
import { collectionSize, courtVisits, successfulExpeditions } from '../src/relics.js';
import { investigationsUsed } from '../src/residents.js';
import { openGame } from '../src/store.js';
import { program } from '../src/theater.js';

const dayLength = 86_400_000;
const monday = Date.parse('2027-01-04T12:00:00+08:00');
const firstDay = '2027-01-04';
const simulationDays = 731;
const longTest = {
  skip: process.env.DUSKBELL_LONG_TEST !== '1' && 'Set DUSKBELL_LONG_TEST=1 to run the 731-day balance check'
};
const premiumTest = {
  skip: process.env.DUSKBELL_PREMIUM_TEST !== '1' && 'Set DUSKBELL_PREMIUM_TEST=1 to compare the 10%, 20% and 30% recipe premiums'
};
const recipeComparison = premiumTest.skip ? longTest : premiumTest;
const recipeTrialRates = [10, 20, 30];

function journey(t, start, open = openGame) {
  const directory = mkdtempSync(join(tmpdir(), 'duskbell-journey-'));
  const file = join(directory, 'test.sqlite');
  let time = start;
  let seed = 24017;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  const connect = () => open(file, () => time, random);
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
  const apply = (player, action, value, before = read(player)) => {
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
  return { file, read, apply, replay, enroll, reopen, at: timestamp => { time = timestamp; }, reseed: value => { seed = value; },
    board: () => game.exchange(),
    attempt: (player, action) => game.apply(player, read(player).version, action, read(player).day) };
}

async function trialPricing(t, premiumPercent) {
  if (premiumPercent === deepWorkBonusPercent) return { open: openGame, quoteBatch: deepWorkOffer, premiumPercent };
  const directory = mkdtempSync(join(tmpdir(), 'duskbell-premium-'));
  t.after(() => rmSync(directory, { recursive: true }));
  const source = join(directory, 'src');
  // Substitute the single rate in a disposable module graph so settlement,
  // receipts, spending decisions and the rest of the game still run normally.
  cpSync(new URL('../src/', import.meta.url), source, { recursive: true });
  writeFileSync(join(directory, 'package.json'), '{"type":"module"}\n');
  const lifeFile = join(source, 'life.js');
  const life = readFileSync(lifeFile, 'utf8');
  const declaration = `export const deepWorkBonusPercent = ${deepWorkBonusPercent};`;
  assert.equal(life.split(declaration).length, 2);
  writeFileSync(lifeFile, life.replace(declaration, `export const deepWorkBonusPercent = ${premiumPercent};`));
  const { openGame: open } = await import(pathToFileURL(join(source, 'store.js')));
  const { deepWorkOffer: quoteBatch, deepWorkBonusPercent: loadedRate } = await import(pathToFileURL(lifeFile));
  assert.equal(loadedRate, premiumPercent);
  return { open, quoteBatch, premiumPercent };
}

test('premium trials change the simulated quote and receipt without changing the live rate', async t => {
  const totals = [];
  for (const premiumPercent of recipeTrialRates) {
    const { open, quoteBatch } = await trialPricing(t, premiumPercent);
    const { apply, enroll, read } = journey(t, monday, open);
    const player = 'price-check';
    enroll(player);
    for (const [action, value] of [['clue', 'gear'], ['enter'], ['clear'], ['report'], ['life-gather'], ['life-gather'], ['life-gather']]) {
      apply(player, action, value);
    }
    const { profile, day, quote } = read(player);
    const offer = quoteBatch(profile, day, quote);
    const rounded = Math.round(3 * quote.herbs * (100 + premiumPercent) / 100);
    assert.equal(offer.total, rounded);
    assert.equal(apply(player, `life-deep-sell-${offer.total}`).receipt.silver, rounded);
    assert.equal(deepWorkOffer(profile, day, quote).total, Math.round(offer.base * (100 + deepWorkBonusPercent) / 100));
    totals.push(rounded);
  }
  assert.ok(totals[0] < totals[1] && totals[1] < totals[2]);
});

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
  fightExpedition(run, read, fight === true ? {} : fight);
}

function fightExpedition(run, read, { supported = false, pressAttack = false, useStew = false }) {
  const { profile: initial } = read();
  run(supported && canUseBossSupport(initial, initial.expedition) ? 'heart-fight-supported' : 'heart-fight');
  for (let turns = 0; turns < 70; turns++) {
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
    else if (turn.reflectsAttack || (!pressAttack && turn.damage && turn.attack < expedition.enemyHealth)) action = 'heart-defend';
    else if (expedition.health <= 7 && useStew && profile.life?.stock?.stew) action = 'heart-stew';
    else if (profile.bread && expedition.health <= 7) action = 'heart-bread';
    else if (turn.spellDamage >= turn.attack && !turn.reflectsAttack) action = 'heart-spell';
    run(action);
  }
  assert.fail(`The simulated ${initial.expedition.court} fight did not resolve in 70 turns`);
}

function readCourtStories(run, read) {
  for (const court of Object.keys(courts)) {
    const { research, readActs = 0, endingDay } = courtProgress(read().profile, court);
    const prefix = court === 'heart' ? 'story-' : `story-${court}-`;
    const unlocked = courts.heart.acts.filter(act => research >= act.threshold).length;
    for (let act = readActs + 1; act <= unlocked; act++) run(`${prefix}read-${act}`);
    if (unlocked === courts[court].acts.length && !endingDay) run(`${prefix}finish`);
  }
  const { profile } = read();
  if (hasFourCrowns(profile) && !profile.finaleDay) run('story-finale');
  if (hasStorybook(profile) && !profile.dinnerDay) run('story-dinner');
}

function affordableHomeAction(profile) {
  const { index, next } = residence(profile);
  if (next && profile.balance >= next.price + 100) return index === 0 ? 'house-buy' : `house-upgrade-${index + 1}`;
}

test('four offline routines exercise the real progression and reconcile two years of cash, homes and holdings', longTest, t => {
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
  for (let day = 1; day < simulationDays; day++) {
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
      readCourtStories(run, state);
      const action = affordableHomeAction(state().profile);
      if (action) {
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

const salveDay = { actions: ['life-craft', 'life-craft', 'life-craft'], batch: 'salve' };
const recipePlans = {
  salves: [
    { actions: ['life-gather', 'life-gather', 'life-gather'] }, salveDay
  ],
  mixed: [
    ...Array.from({ length: 3 }, () => ({ actions: ['life-gather', 'life-fish', 'life-season'] })),
    salveDay, { actions: ['life-stew', 'life-stew', 'life-stew'], batch: 'stew' }
  ]
};
const recipeInputs = {
  'life-craft': { output: 'salve', items: ['herbs'] },
  'life-stew': { output: 'stew', items: ['fish', 'plant'] }
};
const warmupDays = 4;

function cookingDay(plan, activeDay) {
  if (activeDay <= warmupDays) return { actions: ['life-gather', 'life-gather', 'life-craft'], warmup: true };
  return plan[(activeDay - warmupDays - 1) % plan.length];
}

function prepareRecipes(run, read, schedule, results) {
  for (const action of schedule.actions) {
    const recipe = recipeInputs[action];
    const { profile, quote } = read();
    run(action);
    if (!recipe) continue;
    const stock = read().profile.life.stock;
    const before = profile.life.stock;
    assert.equal(stock[recipe.output], (before[recipe.output] ?? 0) + 1);
    for (const item of recipe.items) {
      assert.equal(stock[item], before[item] - 1);
      // Plants have a raw batch quote but no standalone buyback. Value all
      // consumed stock at the game day's quote without charging it twice in cash.
      results.materialValue[recipe.output] += quote[item === 'plant' ? 'material' : item];
    }
    results.produced[recipe.output]++;
  }
}

function compareDeepWork(t, route, recipes, { open = openGame, quoteBatch = deepWorkOffer,
  premiumPercent = deepWorkBonusPercent, reuseControl = false } = {}) {
  const combat = route === 'combat';
  const { apply, at, board, enroll, file, read, reseed } = journey(t, monday, open);
  const calendars = [
    { name: 'daily', plays: () => true, activeDays: 730 },
    { name: 'weekends', plays: day => day % 7 >= 5, activeDays: 208 }
  ];
  const policies = [
    { name: 'explore', every: 0 },
    { name: 'occasional', every: 4 },
    { name: 'fixed-offset', every: 1 }
  ];
  const scenarios = calendars.filter(calendar => recipes !== 'salves' || calendar.name === 'daily')
    .flatMap(calendar => policies.filter(policy => !reuseControl || policy.every > 0).map(policy => ({
      calendar, policy, player: `${calendar.name}-${policy.name}`, days: 0, visits: 0, offsets: 0, premium: 0, skippedTripMargin: 0,
      cashBlocks: 0, defeats: 0, rescue: 0, medical: 0, supplies: 0, breadUsed: 0,
      ...(recipes && { cooking: { batches: { salve: 0, stew: 0 }, produced: { salve: 0, stew: 0 },
        sold: { salve: 0, stew: 0 }, revenue: { salve: 0, stew: 0 }, materialValue: { salve: 0, stew: 0 }, stewUsed: 0 } })
    })));
  const tours = Object.keys(courts);
  for (const { player } of scenarios) {
    enroll(player);
    for (const [action, value] of [['clue', 'gear'], ['enter'], ['clear'], ['report']]) apply(player, action, value);
  }

  for (let day = 1; day < simulationDays; day++) {
    at(monday + day * dayLength);
    const issue = board().issue.id;
    for (const scenario of scenarios) {
      const { calendar, policy, player, cooking } = scenario;
      if (!calendar.plays(day)) continue;
      scenario.days++;
      const schedule = cooking && cookingDay(recipePlans[recipes], scenario.days);
      if (schedule?.batch) cooking.batches[schedule.batch]++;
      const eligibleNumber = cooking ? cooking.batches[schedule.batch] : scenario.days;
      const offset = policy.every > 0 && eligibleNumber > 0 && eligibleNumber % policy.every === 0;
      let state = read(player);
      const run = (action, value) => {
        state = apply(player, action, value, state);
        return state;
      };
      if (!state.profile.companion) run('pet-slime-invite');
      run('pet-slime-talk-0');
      const plannedTrips = offset ? 1 : 2;
      const sellLifeWork = () => {
        if (cooking) prepareRecipes(run, () => state, schedule, cooking);
        else for (const action of ['life-gather', 'life-fish', 'life-gather']) run(action);
        if (!offset) {
          if (schedule?.warmup || schedule?.batch === 'salve') {
            cooking.sold.salve += state.profile.life.stock.salve;
            cooking.revenue.salve += run('life-sell-salve-all').receipt.silver;
            if (scenario.days === warmupDays) run('life-sell-herbs-all');
          } else if (!cooking) {
            run('life-sell-herbs-all');
            run('life-sell-fish-all');
          }
          return;
        }
        const { profile, day: gameDay, quote, tariff } = state;
        const offer = quoteBatch(profile, gameDay, quote);
        assert.ok(offer, `${player} needs three intact outputs and a trip to offset`);
        assert.equal(offer.tripsLeft, combat ? 1 : 0);
        assert.equal(offer.total, Math.round(offer.base * (100 + premiumPercent) / 100));
        const sold = run(`life-deep-sell-${offer.total}`);
        if (cooking) {
          assert.deepEqual(offer.items.map(({ item, quantity }) => [item, quantity]), [[schedule.batch, 3]]);
          cooking.sold[schedule.batch] += 3;
          cooking.revenue[schedule.batch] += sold.receipt.silver;
        }
        assert.equal(sold.receipt.silver, offer.total);
        assert.equal(sold.profile.experience - profile.experience, offer.experience);
        assert.equal(successfulExpeditions(sold.profile), successfulExpeditions(profile));
        assert.deepEqual(sold.profile.life.mastery, profile.life.mastery);
        scenario.offsets++;
        scenario.premium += offer.total - offer.base;
        if (!combat) scenario.skippedTripMargin += quote.material * 2 - tariff.entry;
      };
      if (combat) {
        // Earn the same work income before shopping, so a loss can limit purchases
        // and departures without injecting silver or changing the offset policy.
        sellLifeWork();
        const stats = character(state.profile);
        const stat = stats.values.vitality < 16 ? 'vitality' : stats.values.strength < 16 ? 'strength' : undefined;
        if (stat && stats.free > 0) run(`build-add-${stat}`);
      }
      let trips = 0;
      for (let i = 0; i < plannedTrips; i++) {
        const { entry } = state.tariff;
        if (combat && state.profile.balance < entry) {
          scenario.cashBlocks++;
          continue;
        }
        const stewBefore = cooking ? state.profile.life.stock.stew ?? 0 : 0;
        if (combat && !stewBefore && state.profile.bread === 0 && state.profile.balance >= entry + prices.bread) {
          scenario.supplies -= run('buy-bread').receipt.silver;
        }
        const { profile: before } = state;
        // Pair the random draws by real visit number, even across different dates.
        const rollSeed = Math.imul(scenario.visits + 1, 0x9e3779b1);
        reseed(24017 ^ rollSeed);
        const fight = combat && { supported: true, pressAttack: (rollSeed >>> 28) < 4, useStew: Boolean(cooking) };
        explore(run, () => state, tours[scenario.visits % tours.length], fight);
        const { profile, receipt } = state;
        scenario.visits++;
        trips++;
        if (combat) scenario.breadUsed += before.bread - profile.bread;
        if (cooking) cooking.stewUsed += stewBefore - (profile.life.stock.stew ?? 0);
        if (profile.expedition.result === 'defeat') {
          assert.ok(combat);
          const { rescue, medical } = profile.expedition.recovery;
          assert.equal(receipt.silver + rescue + medical, 0);
          assert.ok(rescue + medical <= Math.min(recoveryFees.limit, before.balance - entry));
          assert.equal(successfulExpeditions(profile), successfulExpeditions(before));
          scenario.defeats++;
          scenario.rescue += rescue;
          scenario.medical += medical;
        } else {
          assert.equal(profile.expedition.result, 'success');
        }
        if (combat && profile.materials) run('sell-all');
      }
      if (!combat) {
        sellLifeWork();
        run('sell-all');
      }
      if (!state.profile.issues?.[issue]) {
        for (const step of ['witness', 'proof', 'press']) run(`news-${step}-${issue}`);
      }
      if (program(state.day).open) {
        for (const action of ['show-enter', 'show-rise', `show-choose-${day % 2}`, 'show-finish']) run(action);
      }
      readCourtStories(run, () => state);
      const home = affordableHomeAction(state.profile);
      if (home) run(home);
      assert.equal(tripsUsed(state.profile, state.day), trips + Number(offset));
      assert.equal(lifeState(state.profile, state.day).used, 3);
      assert.ok(earnedToday(state.profile, state.day) <= 100);
    }
  }

  const relativeDay = date => date ? 1 + (Date.parse(date) - Date.parse(firstDay)) / dayLength : null;
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const ledger = db.prepare(`SELECT SUM(silver) AS cash,
      SUM(CASE WHEN action LIKE 'house-%' THEN -silver ELSE 0 END) AS housing,
      COUNT(CASE WHEN action LIKE 'life-deep-sell-%' THEN 1 END) AS offsets,
      COUNT(CASE WHEN label LIKE '被%擊倒　救援 %' THEN 1 END) AS defeats,
      SUM(CASE WHEN label LIKE '被%擊倒　救援 %' THEN -silver ELSE 0 END) AS recovery,
      SUM(CASE WHEN action = 'buy-bread' THEN -silver ELSE 0 END) AS supplies,
      SUM(CASE WHEN action = 'life-sell-salve-all' OR action LIKE 'life-deep-sell-%' THEN silver ELSE 0 END) AS crafting,
      MIN(CASE WHEN action = 'house-buy' THEN day END) AS firstHouse,
      MIN(CASE WHEN action = 'house-upgrade-5' THEN day END) AS castle
      FROM receipts WHERE player = ?`);
    const experienceByCalendar = new Map();
    for (const scenario of scenarios) {
      const { calendar, policy, player, days, offsets, visits, premium, skippedTripMargin,
        defeats, rescue, medical, supplies, breadUsed, cashBlocks, cooking } = scenario;
      const { profile } = read(player);
      const receipts = ledger.get(player);
      const { invested, current } = residence(profile);
      assert.equal(days, calendar.activeDays);
      const eligibleDays = cooking ? Object.values(cooking.batches) : [days];
      assert.equal(offsets, policy.every ? eligibleDays.reduce((total, batchDays) => total + Math.floor(batchDays / policy.every), 0) : 0);
      assert.equal(receipts.offsets, offsets);
      assert.equal(visits + offsets + cashBlocks, days * 2);
      assert.equal(successfulExpeditions(profile), visits - defeats + 1);
      assert.equal(receipts.housing, invested);
      assert.equal(receipts.cash, profile.balance);
      if (combat) {
        assert.equal(profile.battleRecord.departures, visits);
        assert.equal(profile.battleRecord.deaths, defeats);
        assert.equal(receipts.defeats, defeats);
        assert.equal(receipts.recovery, rescue + medical);
        assert.equal(receipts.supplies, supplies);
        if (!cooking) assert.ok(supplies > 0 && breadUsed > 0, `${player} must use purchased supplies`);
        assert.equal(2 + supplies / prices.bread, breadUsed + profile.bread);
      } else {
        if (!experienceByCalendar.has(calendar.name)) experienceByCalendar.set(calendar.name, profile.experience);
        assert.equal(profile.experience, experienceByCalendar.get(calendar.name));
      }

      if (cooking) {
        const { sold, produced, stewUsed, materialValue, revenue, batches } = cooking;
        assert.equal(produced.salve, warmupDays + batches.salve * 3);
        assert.equal(produced.stew, batches.stew * 3);
        assert.equal(sold.salve, produced.salve);
        assert.equal(sold.stew + stewUsed + (profile.life.stock.stew ?? 0), produced.stew);
        assert.equal(receipts.crafting, revenue.salve + revenue.stew);
        if (recipes === 'mixed' && policy.every !== 1) assert.ok(stewUsed > 0, `${player} must use some unsold soup`);
        t.diagnostic(`recipe-cost ${JSON.stringify({ recipes, premiumPercent, player, batches, offsets, produced, sold, stewUsed,
          stewStock: profile.life.stock.stew ?? 0, revenue, materialValue,
          craftMargin: revenue.salve + revenue.stew - materialValue.salve - materialValue.stew })}`);
      }

      const tombs = Object.fromEntries(tours.map(key => {
        const { research, readActs = 0 } = courtProgress(profile, key);
        return [key, { visits: courtVisits(profile, key), research, chapters: readActs }];
      }));
      t.diagnostic(`deep-work ${JSON.stringify({ route, recipes, premiumPercent, player, days, offsets, premium,
        ...(combat ? { visits, defeats, rescue, medical, supplies, breadUsed, cashBlocks } : { skippedTripMargin }),
        cash: profile.balance, wealth: profile.balance + invested,
        level: character(profile).level, xp: profile.experience,
        housing: current.name, firstHouseDay: relativeDay(receipts.firstHouse), castleDay: relativeDay(receipts.castle),
        successfulTrips: successfulExpeditions(profile), tombs,
        crowns: tours.filter(key => profile.catalog.includes(`${courts[key].suit}王冠`)).length,
        fourCrownsDay: relativeDay(profile.finaleDay), fullStoryDay: relativeDay(profile.dinnerDay), relics: collectionSize(profile)
      })}`);
    }
  } finally {
    db.close();
  }
  if (combat) {
    assert.ok(scenarios.some(({ rescue }) => rescue > 0));
    assert.ok(scenarios.some(({ medical }) => medical > 0));
  }
}

test('two years of deep work schedules compare matched exploration and earning goals', longTest, t => compareDeepWork(t, 'peaceful'));

test('two years of combat deep work schedules compare offsets after supplies and recovery', longTest, t => compareDeepWork(t, 'combat'));

test('two years of salve batches compare the premium after recipe inputs', recipeComparison, t => compareDeepWork(t, 'combat', 'salves'));

test('two years of mixed recipes compare actual stew sales, supplies and input costs', recipeComparison, t => compareDeepWork(t, 'combat', 'mixed'));

for (const premiumPercent of recipeTrialRates.filter(rate => rate !== deepWorkBonusPercent)) {
  for (const recipes of Object.keys(recipePlans)) {
    test(`two years of ${recipes} at ${premiumPercent}% deep work premium`, premiumTest, async t => {
      const pricing = await trialPricing(t, premiumPercent);
      // Travelers who never offset are unaffected by the premium. The regular
      // recipe runs above provide the shared baseline for all three rates.
      compareDeepWork(t, 'combat', recipes, { ...pricing, reuseControl: true });
    });
  }
}
