import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ContainerBuilder } from 'discord.js';
import { districts } from '../src/street-stories.js';
import { chooseWalk, streetScene, walkIndex } from '../src/town-walks.js';
import { homes, origins } from '../src/first-night.js';
import { renderCard } from '../src/town-card.js';
import { framedReply } from '../src/card-frame.js';

const day = '2026-12-27';
const first = { stage: 'complete', name: '夜歸人', balance: 174, research: 1, experience: 30,
  origin: 'farmer', lodging: homes[0].name, avatar: 'braid', reportDay: day };
const veteran = {
  ...first, lodging: homes[1].name, research: 3, redHeartStory: { readActs: 1 },
  courts: Object.fromEntries(['club', 'spade', 'diamond'].map(key => [key, { research: 3, readActs: 1 }])),
  notes: { pot: 0 }, life: { mastery: { gather: 25, fish: 100 } }, petDay: day,
  playbills: { 'honey-0': day }, honey: { closed: day, returned: day }, purseCase: { closedDay: day }
};

function checkFrame(profile, page) {
  const card = renderCard('42', { profile, day, version: 1 }, page);
  const [container] = framedReply(card).components;
  new ContainerBuilder(container).toJSON();
  assert.ok(container.components.length <= 10 && card.components.length <= 5);
  assert.ok(card.content.length < 1600 && !card.content.includes('undefined'));
  const ids = card.components.flatMap(row => row.components.map(button => button.custom_id));
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.every(id => id.length <= 100));
  return card;
}

test('28 street encounters keep both choices readable, distinct and cost-free alongside the two existing cases', () => {
  const stories = Object.values(districts).flatMap(district => district.stories);
  assert.equal(stories.length, 28);
  assert.equal(new Set(stories.map(item => item.id)).size, 28);
  assert.equal(new Set(stories.map(item => item.title)).size, 28);
  for (const branch of [0, 1]) {
    let p = structuredClone(veteran);
    const colors = new Set();
    for (const [key, district] of Object.entries(districts)) {
      const page = `street-${key}`;
      for (const story of district.stories) {
        const scene = streetScene(p, key);
        const before = checkFrame(p, page);
        colors.add(before.frame.color);
        assert.ok(before.content.includes(story.title));
        const [[, a], [, b]] = story.choices;
        assert.ok(!before.content.includes(a) && !before.content.includes(b));
        assert.notEqual(a, b);
        assert.equal(scene.actions.length, 2);
        const [action, label] = scene.actions[branch];
        const result = chooseWalk(p, action);
        assert.equal(result.silver, 0);
        p = result.profile;
        assert.equal(chooseWalk(p, scene.actions[1 - branch][0]), null);
        const after = checkFrame(p, `${page}-${story.id}`);
        assert.ok(after.content.includes(label) && after.content.includes(story.choices[branch][1]));
        assert.ok(!after.content.includes(story.choices[1 - branch][1]));
      }
      assert.equal(Object.keys(streetScene(p, key).menu).length, 7);
    }
    assert.equal(colors.size, 4);
    assert.equal(walkIndex(p).count, 28);
    assert.equal(walkIndex(p).available, 0);
    assert.match(checkFrame(p, 'residents').content, /城鎮奇遇.*30\/30/);
    const { walks, ...unchanged } = p;
    assert.equal(Object.keys(walks).length, 28);
    assert.deepEqual(unchanged, veteran);
  }
});

test('walk choices cannot skip a lead, expose later scenes, or change during an expedition', () => {
  for (const action of ['walk-bell-mark-1', 'walk-bell-boot-0', 'walk-constructor-chalk-0', 'walk-bell-chalk-2']) {
    assert.equal(chooseWalk(first, action), null);
  }
  assert.equal(chooseWalk({ ...first, stage: 'bell' }, 'walk-bell-chalk-0'), null);
  assert.equal(chooseWalk({ ...first, expedition: { phase: 'fight' } }, 'walk-bell-chalk-0'), null);
  const introductions = new Set();
  for (const origin of Object.keys(origins)) {
    let p = chooseWalk({ ...first, origin }, 'walk-bell-chalk-0').profile;
    p = chooseWalk(p, 'walk-bell-loose-0').profile;
    const blocked = streetScene(p, 'bell', 'mark');
    assert.match(blocked.lines.join(), /再探一次紅心王陵/);
    assert.doesNotMatch(blocked.lines.join(), /門框上的新刻痕|名冊最後一欄/);
    assert.equal(chooseWalk(p, 'walk-bell-register-1'), null);
    assert.equal(walkIndex(p).available, 3);
    introductions.add(streetScene({ ...p, research: 2 }, 'bell').lines[2]);
  }
  assert.equal(introductions.size, 5);
});
