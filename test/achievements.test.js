import assert from 'node:assert/strict';
import { test } from 'node:test';
import { achievementPage, achievements, chapters, wearTitle } from '../src/achievements.js';
import { courts } from '../src/courts.js';
import { companions } from '../src/companion-stories.js';
import { notes } from '../src/field-notes.js';
import { homes } from '../src/first-night.js';
import { plays } from '../src/playbill.js';
import { renderCard } from '../src/town-card.js';

const day = '2026-12-25';
const first = { name: '旅人', stage: 'complete', lodging: homes[0].name, experience: 30,
  balance: 174, catalog: ['銀兔齒輪'], research: 1 };

test('old profiles show only earned titles and reject unearned, forged or mid-trip changes', () => {
  const page = achievementPage(first, 'town');
  assert.deepEqual(page.choices, { 0: '鐘聲又響了' });
  assert.match(page.lines[0], /1\/50/);
  assert.doesNotMatch(page.lines.join(), /爐邊的雨聲/);
  for (const id of ['town-9', 'relics-8', 'constructor-0', 'friends-off', 'town-10']) {
    assert.equal(wearTitle(first, `title-${id}`), null);
  }
  assert.equal(wearTitle({ ...first, expedition: { phase: 'approach' } }, 'title-town-0'), null);
  assert.equal(wearTitle({ ...first, stage: 'bell' }, 'title-town-0'), null);
  const selected = wearTitle(first, 'title-town-0');
  assert.equal(selected.silver, 0);
  assert.equal(wearTitle(selected.profile, 'title-town-0'), null);
  assert.equal(wearTitle(selected.profile, 'title-life-off').profile.title, null);
});

test('all fifty achievements can coexist and each chapter stays within the private card limits', () => {
  const book = { research: 31, readActs: 8, endingDay: day, bookmarks: { history: day, secret: day, loss: day } };
  const profile = {
    ...first, research: 31, redHeartStory: book, courts: { club: book, diamond: book, spade: book },
    catalog: Object.values(courts).map(court => `${court.suit}王冠`),
    relics: Object.fromEntries(Object.keys(courts).map(key => [key, {
      counts: Object.fromEntries(Array.from({ length: 19 }, (_, i) => [i + 1, 1]))
    }])),
    purseCase: { witness: {}, evidence: {}, closedDay: day }, finaleDay: day, dinnerDay: day,
    lodging: homes.at(-1).name, experience: 42000, life: { mastery: { gather: 10000, fish: 10000, craft: 10000 } },
    friends: Object.fromEntries(Object.keys(companions).map(id => [id, { bond: 1000 }])),
    notes: Object.fromEntries(Object.keys(notes).map(id => [id, 0])),
    playbills: Object.fromEntries(Object.keys(plays).flatMap(id => [[`${id}-0`, day], [`${id}-1`, day]]))
  };
  const list = Object.values(achievements(profile)).flat();
  assert.equal(list.length, 50);
  assert.equal(new Set(list.map(x => x.title)).size, 50);
  assert.equal(wearTitle(profile, 'title-relics-8').profile.title, '愚者行宮');
  for (const key of Object.keys(chapters)) {
    const card = renderCard('42', { day, profile, version: 10 }, `marks-${key}`);
    assert.match(card.content, /50\/50/);
    assert.ok(card.content.length < 2000 && card.components.length <= 5);
    assert.equal(card.components[1].components[0].options.length, 10);
    assert.ok(card.components.every(row => row.components.length <= 5));
  }
});
