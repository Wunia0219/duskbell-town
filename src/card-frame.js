import { ComponentType as Type, MessageFlags } from 'discord.js';
import { courts, roomFor } from './courts.js';
import { maxHealth } from './red-heart.js';

const palette = {
  heart: ['♥', 0xbc5266], club: ['♣', 0x79b5a4], spade: ['♠', 0xb2809d], diamond: ['♦', 0x9289d4]
};
const streets = {
  bell: ['♢', 0xc09b69], quay: ['≈', 0x669ca2], stalls: ['❖', 0xab815c], wings: ['✧', 0x9c6881]
};
const buttons = {
  'heart-fight': '⚔️', 'heart-fight-supported': '🤝', 'heart-investigate': '🔎', 'heart-observe': '🕯️', 'heart-negotiate': '💬',
  'heart-attack': '⚔️', 'heart-defend': '🛡️', 'heart-interrupt': '🔧', 'heart-bread': '🍞', 'heart-salve': '🧴',
  'heart-break-formation': '🪶', 'heart-tether': '⚓',
  'heart-mirror-left': '🪞', 'heart-mirror-right': '🪞',
  'heart-fight-mirror': '🪞', 'heart-fight-mirror-supported': '🤝', mirror: '🪞',
  'heart-retreat': '🚪', bag: '🎒', home: '🏰', life: '🌿', market: '⚖️', housing: '🗝️',
  residents: '📜', friends: '🐾', theater: '🎭', 'open-name': '🔔', tombs: '🏛️'
};
const text = content => ({ type: Type.TextDisplay, content });
const rule = () => ({ type: Type.Separator, divider: true, spacing: 1 });

export function frameTheme(page, profile, adventure) {
  if (!adventure && profile?.stage === 'complete') {
    if (page === 'shelf') return { suit: '❖', color: 0xa78963, subtitle: '第一篇章　·　四王遺夢' };
    if (page === 'gazette') return { suit: '✧', color: 0x779f94, subtitle: '暮鐘鎮週報　·　街坊與商會' };
    if (page === 'exchange') return { suit: '⚖', color: 0xbb945d, subtitle: '暮鐘鎮市集　·　魔物契約' };
  }
  if (!adventure && profile?.stage === 'complete' && page.startsWith('street-') && Object.hasOwn(streets, page.split('-')[1])) {
    const [suit, color] = streets[page.split('-')[1]];
    return { suit, color, subtitle: '暮鐘鎮　·　街坊見聞' };
  }
  const run = adventure?.expedition;
  const visit = adventure?.key ?? (run && (run.court ?? 'heart'));
  const journal = /^(?:story|album|crown|chronicle)(?:-(heart|club|spade|diamond))?(?:-|$)/.exec(page);
  const key = visit ?? (journal && (journal[1] ?? 'heart')) ??
    (['ready', 'tomb', 'report'].includes(profile?.stage) ? 'heart' : undefined);
  const [suit, color] = palette[key] ?? ['✦', 0xb59566];
  if (!visit) return { color, suit };
  if (!run) return { color, suit, heading: courts[visit].name };
  const approach = { trail: run.encounter ? '沿途見聞' : '抵達', mirror: '鏡戰預覽' };
  const stage = { approach: approach[page] ?? '抵達',
    fight: run.mirrorDuel ? '鏡戰' : '回合戰鬥', investigate: run.observed ? '通行線索' : '和平調查' }[run.phase];
  const chapter = '一二三四五六七八'[(run.act ?? 1) - 1];
  return { color, suit, heading: courts[visit].name,
    subtitle: `第${chapter}幕 · ${roomFor(run).room}　／　${stage}`,
    status: run.phase === 'fight' ? undefined : `🕯️ 火把 ×${profile.torch}　│　♥ 生命 ${maxHealth + (run.bonuses?.health ?? 0)}` };
}

export function buttonIcon(action) {
  return buttons[action] ? { emoji: { name: buttons[action] } } : {};
}

// Keep all text and controls in the same native frame, including when no attachments are available.
export function framedReply(card, media = {}, legacy = false) {
  const { color, suit, heading, subtitle, status } = card.frame;
  const body = card.content.split('\n');
  const town = body.shift().replace(/^## /, '');
  const footer = [];
  if (body[1]?.startsWith('-# 遊戲日 ')) footer.push(...body.splice(0, 2));
  const departure = body.findIndex(line => line.startsWith('-# 出發日 '));
  if (departure >= 0) footer.push(body.splice(departure, 1)[0]);
  if (body.at(-1)?.startsWith('-# 收據 ')) footer.push(body.pop());
  const index = body.findIndex(line => line.startsWith('### '));
  const caption = index < 0 ? '' : body.splice(index, 1)[0].slice(4);
  const primary = heading || caption || town;
  const secondary = subtitle || (heading ? caption : caption ? '暮鐘鎮　·　四王遺夢' : '四王遺夢　·　旅人名冊');
  const top = text(`## ${suit}　${primary}\n-# ${secondary}`);
  const parts = [];
  if (media.thumbnail) {
    parts.push({ type: Type.Section, components: [top],
      accessory: { type: Type.Thumbnail, media: { url: media.thumbnail.url }, description: media.thumbnail.description } });
  } else parts.push(top);
  if (media.image) {
    parts.push({ type: Type.MediaGallery, items: [{ media: { url: media.image.url }, description: media.image.description }] });
  } else parts.push(rule());
  if (body.length) parts.push(text(body.join('\n')));
  if (status) footer.unshift(`**${status}**`);
  if (footer.length) parts.push(rule(), text(footer.join('\n')));
  parts.push(...card.components);
  return {
    flags: MessageFlags.IsComponentsV2, allowedMentions: card.allowedMentions,
    ...(legacy && { content: null, embeds: [] }),
    components: [{ type: Type.Container, accent_color: color, components: parts }],
    files: media.files ?? [], attachments: media.attachments ?? []
  };
}
