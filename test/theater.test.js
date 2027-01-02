import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { plays } from '../src/playbill.js';
import { advanceTheater, program, theaterScene } from '../src/theater.js';
import { earnedToday } from '../src/progression.js';
import { openGame } from '../src/store.js';

test('twelve Fridays announce independent Saturday and Sunday performances with 24 replayable endings', () => {
  const epoch = Date.UTC(2026, 11, 25);
  const date = days => new Date(epoch + 86400000 * days).toISOString().slice(0, 10);
  let profile = { stage: 'complete', balance: 0, experience: 0 };
  const seen = new Set();
  for (let week = 0; week < 12; week++) {
    const friday = date(week * 7);
    const { play, key } = program(friday);
    seen.add(key);
    assert.ok(theaterScene(profile, friday).lines.includes(play.opening));
    assert.equal(advanceTheater(profile, 'show-enter', friday, friday).profile, undefined);
    for (const choice of [0, 1]) {
      const day = date(week * 7 + 1 + choice);
      const run = action => advanceTheater(profile, action, day, day);
      assert.equal(program(day).key, key);
      assert.equal(run('show-finish'), null);
      if (choice) assert.ok(theaterScene(profile, day).lines.includes(play.routes[0][2]));
      for (const action of ['show-enter', 'show-rise', 'show-choose-' + choice, 'show-finish']) {
        const card = theaterScene(profile, day);
        assert.ok(card.actions.some(([event]) => event === action));
        profile = run(action).profile;
        assert.equal(run(action), null);
      }
      const archived = theaterScene(profile, day, key + '-' + choice);
      assert.ok(archived.lines.includes(play.routes[choice][2]));
      assert.equal(archived.actions.length, 0);
    }
  }
  assert.equal(seen.size, 12);
  assert.equal(Object.keys(profile.playbills).length, 24);
  assert.equal(profile.experience, 120);
  assert.equal(profile.balance, 960);
  assert.equal(program(date(84)).play, plays.honey);
  assert.ok(theaterScene(profile, date(85)).lines.includes(plays.honey.routes[1][2]));
});

test('charm adds a single line to an old weekend performance and its archived route', t => {
  const directory = mkdtempSync(join(tmpdir(), 'duskbell-show-improvise-'));
  const file = join(directory, 'test.sqlite');
  let now = Date.parse('2026-12-27T04:59:59.999+08:00');
  let game = openGame(file, () => now);
  t.after(() => {
    game.close();
    rmSync(directory, { recursive: true });
  });
  const player = 'performer';
  const read = () => game.read(player);
  const apply = (action, value = read().day) => {
    const result = game.apply(player, read().version, action, value);
    assert.ok(result.receipt, action);
    return result;
  };
  for (const [action, value] of [['name', '秋'], ['avatar', 'braid'], ['mask', 'plain'], ['origin', 'scholar'],
    ['enroll'], ['clue', 'gear'], ['enter'], ['clear'], ['report']]) apply(action, value);
  const { day } = read();
  apply('show-enter');
  apply('show-rise');
  assert.equal(advanceTheater(read().profile, 'show-improvise', day, day), null);
  apply('show-choose-0');
  const legacy = { ...read().profile, attributes: { charm: 6 } };
  game.close();
  const db = new DatabaseSync(file);
  db.prepare('UPDATE saves SET profile = ? WHERE player = ?').run(JSON.stringify(legacy), player);
  db.close();
  game = openGame(file, () => now);
  const before = read();
  const weaker = { ...before.profile, attributes: { charm: 5 } };
  assert.equal(advanceTheater(weaker, 'show-improvise', day, day), null);
  assert.ok(!theaterScene(weaker, day).actions.some(([action]) => action === 'show-improvise'));
  assert.ok(theaterScene(before.profile, day).actions.some(([action]) => action === 'show-improvise'));
  const improv = apply('show-improvise');
  assert.equal(improv.profile.show.phase, 'climax');
  assert.equal(improv.profile.balance, before.profile.balance);
  assert.equal(improv.profile.experience, before.profile.experience);
  assert.equal(advanceTheater(improv.profile, 'show-improvise', day, day), null);
  assert.match(theaterScene(improv.profile, day).lines.join('\n'), /你接住了那個停頓/);
  const finish = apply('show-finish');
  assert.equal(finish.profile.balance, before.profile.balance + 40);
  const bill = `${program(day).key}-0`;
  assert.deepEqual(finish.profile.playbills, { [bill]: day });
  assert.match(theaterScene(finish.profile, day, bill).lines.join('\n'), /你接住了那個停頓/);
  assert.doesNotMatch(theaterScene({ ...finish.profile, playbillImprovisations: undefined }, day, bill).lines.join('\n'), /你接住了那個停頓/);
  now++;
  assert.equal(game.apply(player, before.version, 'show-improvise', day).receipt.id, improv.receipt.id);
  assert.equal(game.apply(player, improv.version, 'show-finish', day).receipt.id, finish.receipt.id);
  assert.deepEqual(read().profile, finish.profile);
});

test('the XP cap covers all five sources in every last-action order without blocking the other rewards', t => {
  const game = openGame(':memory:', () => Date.parse('2026-12-26T10:00:00+08:00'));
  t.after(() => game.close());
  const activities = {
    show: ['show-enter', 'show-rise', 'show-choose-0', 'show-finish'],
    life: ['life-gather', 'life-fish', 'life-craft'],
    companion: ['pet-slime-invite', 'pet-slime-talk-0'],
    trip: ['heart-enter', 'heart-retreat']
  };
  for (const last of Object.keys(activities)) {
    const read = () => game.read(last);
    const apply = (action, value = read().day) => {
      const result = game.apply(last, read().version, action, value);
      assert.ok(result.receipt, action);
      return result;
    };
    apply('name', '秋');
    apply('avatar', 'braid');
    apply('mask', 'plain');
    apply('origin', 'scholar');
    apply('enroll');
    apply('clue', 'gear');
    for (const action of ['enter', 'clear', 'report']) apply(action);
    for (const key of [...Object.keys(activities).filter(k => k !== last), last]) {
      for (const action of activities[key]) apply(action);
    }
    const { profile, day } = read();
    assert.equal(profile.experience, 100);
    assert.equal(earnedToday(profile, day), 100);
    assert.equal(profile.balance, 208);
    assert.equal(profile.life.stock.salve, 1);
    assert.equal(profile.show.xp, last === 'show' ? 2 : 5);
    assert.equal(profile.petDay, day);
    assert.equal(profile.trips.count, 2);
  }
});
