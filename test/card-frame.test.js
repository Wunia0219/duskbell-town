import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ComponentType as Type, ContainerBuilder, MessageFlags } from 'discord.js';
import { framedReply } from '../src/card-frame.js';
import { courts } from '../src/courts.js';
import { renderCard } from '../src/town-card.js';

const day = '2026-12-26';
const traveler = { name: '旅人', stage: 'complete', balance: 168, catalog: [], research: 1, experience: 48,
  bread: 2, torch: 2, avatar: 'braid', trips: { day, count: 2 } };

test('all 32 rooms retain a distinct court frame, heading, status and playable controls without any image', () => {
  const colors = new Set();
  for (const [court, { acts, name }] of Object.entries(courts)) {
    for (const [i, room] of acts.entries()) {
      for (const phase of ['approach', 'investigate', 'fight']) {
        const expedition = { court, day, phase, act: i + 1, observed: true, round: 1, health: 7, enemyHealth: 12 };
        const profile = { ...traveler, expedition };
        const card = renderCard('42', { profile, day, version: 7 });
        const reply = framedReply(card);
        assert.equal(reply.flags, MessageFlags.IsComponentsV2);
        assert.deepEqual(reply.files, []);
        assert.deepEqual(reply.allowedMentions, { parse: [] });
        assert.equal(reply.embeds, undefined);
        assert.equal(reply.content, undefined);
        const container = new ContainerBuilder(reply.components[0]).toJSON();
        colors.add(container.accent_color);
        const [top, rule, body, border, stats, ...rows] = container.components;
        assert.ok(top.content.includes(name) && top.content.includes(room.room));
        assert.equal(rule.type, Type.Separator);
        assert.equal(border.type, Type.Separator);
        assert.ok(body.content.includes(phase === 'approach' ? room.approach : phase === 'investigate' ? room.clue : '生命 7/12'));
        assert.match(stats.content, /168 銀/);
        assert.ok(rows.every(row => row.type === Type.ActionRow));
        assert.equal(rows.at(-1).components[0].emoji.name, '🎒');
        if (phase === 'approach') assert.deepEqual(rows[0].components.map(b => b.emoji.name), ['⚔️', '🔎']);
        if (phase === 'fight') assert.ok(body.content.includes(`生命 7/12\n⚔ ${courts[court].guard} 12/14`));
        if (phase === 'investigate' && Math.max(room.bypass.length, room.decoy.length) > 7) {
          assert.equal(rows[0].components.length, 1);
        }
        assert.deepEqual(rows.flatMap(row => row.components.map(c => c.custom_id)),
          card.components.flatMap(row => row.components.map(c => c.custom_id)));
      }
    }
  }
  assert.equal(colors.size, 4);
});

test('legacy content clears on upgrade, and image fallback preserves the same court and controls', () => {
  const card = renderCard('42', { profile: traveler, day, version: 8 }, 'visit-club');
  const media = { thumbnail: { url: 'attachment://portrait.png', description: '單辮' },
    image: { url: 'attachment://river.png', description: '浮島' } };
  const reply = framedReply(card, media, true);
  assert.equal(reply.content, null);
  assert.deepEqual(reply.embeds, []);
  const [art] = reply.components;
  const [bare] = framedReply(card).components;
  assert.equal(art.accent_color, bare.accent_color);
  assert.equal(art.components[0].accessory.description, '單辮');
  assert.equal(art.components[1].items[0].description, '浮島');
  assert.deepEqual(art.components.slice(2), bare.components.slice(2));
});
