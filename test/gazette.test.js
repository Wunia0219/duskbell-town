import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ContainerBuilder } from 'discord.js';
import { reports } from '../src/gazette-stories.js';
import { advanceNews, newsScene } from '../src/gazette.js';
import { contracts } from '../src/exchange.js';
import { renderCard } from '../src/town-card.js';
import { framedReply } from '../src/card-frame.js';
import { prices } from '../src/first-night.js';

const day = '2026-12-28';
const base = { name: '旅人', stage: 'complete', balance: 174, experience: 30 };
const makeIssue = (subject, demand, id = day) => ({ subject, demand, id, headline: contracts[subject][3] });
const card = (profile, issue, selected, issuePage) => {
  const value = renderCard('42', { profile, issue, day, selected, issuePage, version: 42 }, 'gazette');
  const frame = framedReply(value).components[0];
  new ContainerBuilder(frame).toJSON();
  assert.ok(frame.components.length <= 10 && value.components.length <= 5 && value.content.length < 1800);
  const controls = value.components.flatMap(row => row.components);
  assert.equal(new Set(controls.map(c => c.custom_id)).size, controls.length);
  for (const item of controls) {
    assert.ok(item.custom_id.length <= 100);
    if (item.options) assert.ok(item.options.length <= 25);
  }
  return value.content;
};

test('ten weekly subjects have two possible findings and two independent destinations, with no early spoilers', () => {
  assert.deepEqual(Object.keys(reports), Object.keys(contracts));
  assert.equal(new Set(Object.values(reports).map(r => r.title)).size, 10);
  for (const [key, story] of Object.entries(reports)) {
    for (const demand of ['high', 'low']) {
      const issue = makeIssue(key, demand);
      const move = (p, step) => advanceNews(p, `news-${step}-${day}`, day, prices, issue);
      const [proof, finding] = story[demand];
      const first = card(base, issue);
      assert.equal(first, card(base, makeIssue(key, demand === 'high' ? 'low' : 'high')));
      for (const hidden of [story.testimony, proof, finding, story.note, story.press, story.guild]) {
        assert.ok(!first.includes(hidden));
      }
      assert.equal(move(base, 'note'), undefined);
      assert.equal(move(base, 'guild'), undefined);
      assert.equal(move({ ...base, expedition: { phase: 'fight' } }, 'proof'), undefined);
      for (const lead of ['witness', 'proof']) {
        const one = move(base, lead).profile;
        const shown = card(one, issue);
        assert.equal(shown.includes(story.testimony), lead === 'witness');
        assert.equal(shown.includes(proof), lead === 'proof');
        assert.ok(!shown.includes(finding));
        assert.equal(move(one, lead), undefined);
        assert.equal(move(one, 'press'), undefined);
        const two = move(one, lead === 'proof' ? 'witness' : 'proof').profile;
        assert.equal(two.investigations.count, 2);
        assert.ok(card(two, issue).includes(finding));
        assert.ok(!card(two, issue).includes(story[demand === 'high' ? 'low' : 'high'][1]));
        assert.match(move({ ...two, reportDay: day }, 'guild').notice, /額度已用完/);
        for (const side of ['press', 'guild']) {
          const result = move(two, side);
          const p = result.profile;
          assert.equal(p.balance, base.balance + prices.reward);
          assert.equal(p.experience, base.experience + 12);
          assert.deepEqual(p.standing, { [side]: 1 });
          assert.equal(p.reportDay, day);
          assert.ok(card(p, issue).includes(story[side]));
          assert.ok(!card(p, issue).includes(story[side === 'guild' ? 'press' : 'guild']));
          assert.equal(move(p, 'guild'), undefined);
          assert.equal(move(p, 'press'), undefined);
          const life = { mastery: { [story.job]: 25 }, used: 3, day };
          const note = move({ ...p, life }, 'note');
          assert.equal(note.silver, 0);
          assert.deepEqual(note.profile.life, life);
          assert.equal(note.profile.investigations.count, 2);
          assert.ok(card(note.profile, issue).includes(story.note));
          assert.equal(move(note.profile, 'note'), undefined);
        }
      }
    }
  }
});

test('two years of personal issues remain individually accessible in the original publication order', () => {
  const current = makeIssue('ghost', 'high');
  const profile = { ...base, issues: {} };
  for (let i = 1; i <= 104; i++) {
    const id = new Date(Date.parse(day) - i * 7 * 86400000).toISOString().slice(0, 10);
    profile.issues[id] = { ...makeIssue('wolf', 'low', id), witness: id };
  }
  const seen = [];
  for (let page = 0; page < 6; page++) {
    const listing = newsScene(profile, day, prices, current, undefined, page);
    assert.equal(listing.pages, 6);
    assert.ok(card(profile, current, undefined, page).includes(reports.ghost.title));
    for (const id of Object.keys(listing.menu)) {
      assert.equal(newsScene(profile, day, prices, current, id).index, page);
      const text = card(profile, current, id);
      assert.ok(text.includes(id) && text.includes(reports.wolf.testimony));
      assert.ok(!text.includes(reports.ghost.title) && !text.includes(reports.wolf.low[1]));
      seen.push(id);
    }
  }
  assert.deepEqual(seen, Object.keys(profile.issues));
});
