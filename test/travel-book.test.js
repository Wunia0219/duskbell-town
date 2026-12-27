import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ContainerBuilder } from 'discord.js';
import { alternateEndings, branches } from '../src/alternate-endings.js';
import { companions } from '../src/companion-stories.js';
import { courts, saveProgress } from '../src/courts.js';
import { encounters } from '../src/encounters.js';
import { notes } from '../src/field-notes.js';
import { plays } from '../src/playbill.js';
import { districts } from '../src/street-stories.js';
import { travelBook } from '../src/travel-book.js';
import { framedReply } from '../src/card-frame.js';
import { renderCard } from '../src/town-card.js';

const day = '2026-12-27';
const traveler = { stage: 'complete', name: '旅人', balance: 174, experience: 30,
  catalog: ['銀兔齒輪'], research: 1, origin: 'scholar' };
const map = (obj, fn) => Object.fromEntries(Object.keys(obj).map(key => [key, fn(key)]));

test('the bookshelf counts 190 distinct story units and keeps endings, marks, relics and weekly news separate', () => {
  const fresh = travelBook(traveler);
  assert.equal(fresh.read, 0);
  assert.equal(fresh.total, 190);
  let profile = {
    ...traveler,
    encounters: map(encounters, key => map(encounters[key], () => ({ day, choice: 0 }))),
    walks: Object.fromEntries(Object.values(districts).flatMap(area => area.stories.map(story => [story.id, 0]))),
    honey: { closed: day }, purseCase: { closedDay: day },
    notes: map(notes, () => 0),
    friends: map(companions, () => ({ bond: 1000, choice: 0 })),
    playbills: Object.fromEntries(Object.keys(plays).flatMap(key => [[key + '-0', day], [key + '-1', day]]))
  };
  for (const [key, court] of Object.entries(courts)) {
    assert.equal(court.acts.length, 8);
    assert.deepEqual(Object.keys(alternateEndings[key]).sort(), Object.keys(branches).sort());
    profile = saveProgress(profile, key, { readActs: 8, endingDay: day, bookmarks: map(branches, () => day) });
  }
  const full = travelBook(profile);
  assert.deepEqual(full.filled, { acts: 32, trails: 80, town: 30, life: 20, friends: 16, theater: 12 });
  assert.equal(full.read, 190);
  assert.match(full.lines.join('\n'), /結局 16\/16.*收藏 0\/80.*成就 \d+\/50/);
  assert.deepEqual(full.next, []);
  assert.equal(travelBook({ ...profile, issues: { [day]: { closed: day } }, standing: { guild: 1 } }).read, 190);
  delete profile.friends.slime.choice;
  profile.friends.dragon.bond = 999;
  delete profile.playbills['honey-0'];
  assert.equal(travelBook(profile).read, 188);
  delete profile.playbills['honey-1'];
  assert.equal(travelBook(profile).read, 187);
});

test('an unillustrated shelf links pending journals without exposing titles, outcomes or double counting', () => {
  const profile = { ...traveler, encounters: { spade: { latch: { day } } }, life: { mastery: { gather: 25 } } };
  const before = structuredClone(profile);
  const view = renderCard('42', { day, profile, version: 123 }, 'shelf');
  const [frame] = framedReply(view).components;
  new ContainerBuilder(frame).toJSON();
  assert.ok(frame.components.length <= 10);
  assert.match(view.content, /旅人書架 · 1\/190[\s\S]*1 則見聞[\s\S]*生活手記可以動筆/);
  assert.doesNotMatch(view.content, /比人高的門環|鐘下的薄荷|少了一顆扣子/);
  assert.deepEqual(profile, before);
  const ids = view.components.flatMap(row => row.components.map(item => item.custom_id));
  assert.equal(ids.length, new Set(ids).size);
  assert.ok(ids.some(id => id.endsWith(':chronicle-spade')));
  profile.encounters.spade.latch.choice = 0;
  const next = travelBook(profile);
  assert.equal(next.read, 1);
  assert.ok(!next.next.some(([page]) => page === 'chronicle-spade'));
});
