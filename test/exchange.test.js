import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { contracts, exchangeScene, exchangeSlot, openExchange, orderDetails, portfolio, setReminder } from '../src/exchange.js';
import { lodgings } from '../src/first-night.js';

const monday = Date.parse('2026-12-28T08:00:00+08:00');
const hour = 3_600_000;
const day = 24 * hour;

test('portfolio values deduct separate sale fees and cabin reminders survive trading', () => {
  const before = { stage: 'complete', balance: 900, lodging: lodgings.inn };
  const prices = { frog: 20, slime: 30 };
  const board = { date: '2026-12-28', slot: 42, open: true, prices };
  const mute = setReminder(before, 'cottage-mute-frog');
  assert.equal(mute.silver, 0);
  assert.equal(setReminder(mute.profile, 'cottage-mute-slime'), undefined);
  assert.equal(setReminder({ ...before, lodging: lodgings.cottage }, 'cottage-mute-slime'), undefined);
  assert.equal(setReminder(before, 'cottage-mute-constructor'), undefined);
  const bought = orderDetails(mute.profile, board, 'trade-frog-buy-1-42').profile;
  const both = orderDetails(bought, board, 'trade-slime-buy-1-42').profile;
  assert.deepEqual(portfolio(both.exchange, prices), { net: 48, unrealized: -4 });
  assert.equal(both.exchange.muted, true);
  const restored = setReminder(both, 'cottage-restore-slime').profile;
  assert.equal(restored.exchange.muted, false);
  const sold = orderDetails(restored, board, 'trade-frog-sell-1-42').profile;
  const remaining = portfolio(sold.exchange, prices);
  assert.equal(sold.balance + remaining.net, before.balance + sold.exchange.realized + remaining.unrealized);
});

test('order totals include rounded fees, shared limits, partial costs and new-day buying power', () => {
  const initial = { stage: 'complete', balance: 1500, experience: 45 };
  const board = { date: '2026-12-28', slot: 42, open: true, prices: { slime: 30, chest: 150 } };
  const order = (p, action, b = board) => orderDetails(p, b, `trade-${action}-${b.slot}`);
  const buy = order(initial, 'slime-buy-3');
  assert.equal(buy.silver, -92);
  const p = buy.profile;
  assert.equal(p.experience, 45);
  const higher = { ...board, slot: 43, prices: { slime: 34 } };
  const sell = order(p, 'slime-sell-3', higher);
  assert.equal(sell.silver, 99);
  assert.equal(sell.profile.exchange.realized, 7);
  assert.equal(sell.profile.exchange.spent, 90);
  assert.deepEqual(sell.profile.exchange.holdings, {});
  const partial = order(p, 'slime-sell-1', higher);
  const rest = order(partial.profile, 'slime-sell-2', higher);
  assert.equal(rest.profile.balance - initial.balance, rest.profile.exchange.realized);
  assert.match(order(p, 'slime-sell-4').notice, /不夠/);
  assert.match(order(p, 'slime-buy-6').notice, /8 份/);
  assert.match(order(p, 'chest-buy-4').notice, /600/);
  assert.match(order({ ...initial, balance: 191 }, 'slime-buy-3').notice, /100/);
  assert.equal(order({ ...initial, balance: 192 }, 'slime-buy-3').profile.balance, 100);
  const capped = order(initial, 'chest-buy-4').profile;
  assert.match(order(order(capped, 'chest-sell-4').profile, 'slime-buy-1').notice, /600/);
  assert.equal(order(capped, 'slime-buy-1', { ...board, date: '2026-12-29', slot: 48 }).profile.exchange.spent, 30);
  assert.match(order(p, 'slime-sell-1', { ...board, open: false }).notice, /收盤/);
  assert.equal(order({ ...p, expedition: { phase: 'fight' } }, 'slime-buy-1'), undefined);
  for (const bad of ['slime-buy-0', 'slime-buy-9', 'constructor-buy-1', 'slime-sell--1']) {
    assert.equal(order(p, bad), undefined);
  }
});

test('Taiwan market opens independently of 05:00, then publishes five quotes and a close', t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const board = openExchange(db);
  const previous = board(monday - 9 * hour);
  assert.equal(previous.date, '2026-12-27');
  assert.equal(previous.time, '23:00');
  assert.equal(previous.open, false);
  for (const time of [monday - 3 * hour - 1, monday - 3 * hour, monday - 1]) {
    assert.deepEqual(board(time), previous);
  }
  for (let i = 0; i < 6; i++) {
    const now = monday + i * 3 * hour;
    const current = board(now);
    assert.equal(board(now - 1).slot, current.slot - 1);
    assert.equal(current.slot, previous.slot + i + 1);
    assert.equal(current.open, i !== 5);
    assert.equal(current.time, ['08:00', '11:00', '14:00', '17:00', '20:00', '23:00'][i]);
    assert.deepEqual(board(now + hour), current);
    assert.deepEqual(Object.keys(current.prices), Object.keys(contracts));
    assert.equal(Object.keys(current.prices).length, 10);
    for (const key of Object.keys(contracts)) {
      const scene = exchangeScene(current, key);
      assert.ok(scene.lines.join('\n').includes(contracts[key][0]));
      assert.equal(Object.keys(scene.menu).length, 10);
    }
  }
  assert.deepEqual(board(monday - 1), previous);
  assert.equal(db.prepare('SELECT count(*) AS n FROM exchange_quotes').get().n, 7);
});

test('two years of shared prices survive catch-up and remain identical to sequential batches', t => {
  const a = new DatabaseSync(':memory:');
  const b = new DatabaseSync(':memory:');
  t.after(() => { a.close(); b.close(); });
  const steady = openExchange(a);
  const catchUp = openExchange(b);
  const first = steady(monday);
  assert.deepEqual(Object.values(first.prices), [30, 45, 120, 180, 350, 65, 90, 500, 150, 20]);
  const row = a.prepare('SELECT * FROM exchange_quotes').get();
  b.prepare('INSERT INTO exchange_quotes VALUES (?, ?, ?, ?)').run(row.slot, row.model, row.seed, row.board);
  const end = monday + 730 * day + 15 * hour;
  const last = catchUp(end);
  assert.equal(last.slot, exchangeSlot(end));
  assert.equal(last.history.length, 6);
  assert.equal(b.prepare('SELECT count(*) AS n FROM exchange_quotes').get().n, 4386);
  for (let time = monday; time <= end; time += day) {
    const daily = steady(time + 15 * hour);
    assert.deepEqual(daily, catchUp(time + 15 * hour));
    for (const snapshot of daily.history) {
      assert.equal(snapshot.headline, daily.headline);
      assert.ok(Object.values(snapshot.prices).every(value => Number.isSafeInteger(value) && value > 0));
    }
  }
  assert.deepEqual(steady(end), last);
  assert.deepEqual(catchUp(monday), first);
});
