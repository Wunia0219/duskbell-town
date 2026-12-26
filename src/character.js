import { activeExpedition, change } from './first-night.js';
import { courtProgress } from './courts.js';

export const attributes = {
  strength: '力量', agility: '敏捷', vitality: '體質', intellect: '智力',
  sense: '感知', charm: '魅力', will: '意志', luck: '幸運'
};
const builds = {
  battle: ['strength', 'vitality', 'agility', 'will', 'luck'],
  travel: ['sense', 'intellect', 'charm', 'luck', 'will']
};
const slots = [
  ['heart', '武器', '紅心', '銀匠短錘', 'strength', '工坊探針', 'sense'],
  ['spade', '防具', '黑桃', '黑羽護胸', 'vitality', '宴客披風', 'charm'],
  ['club', '飾品一', '梅花', '飛魚腕環', 'agility', '天河星盤', 'intellect'],
  ['diamond', '飾品二', '方塊', '蝶翼護符', 'will', '書頁墜飾', 'luck']
];
const quality = [
  [1, '普通', 2], [5, '精良', 5], [11, '稀有', 8], [19, '史詩', 12], [30, '傳說', 16]
];

// The design sets two XP milestones. Keep the intermediate curve in one place.
export function xpForLevel(level) {
  if (level > 80) return 8124 + Math.round(33876 * ((level - 80) / 20) ** 1.5);
  const n = level - 1;
  return Math.round(20 * n + 6544 * (n / 79) ** 2);
}

export function levelAt(xp) {
  let level = 1;
  while (level < 100 && xp >= xpForLevel(level + 1)) level++;
  return level;
}

export function character(profile) {
  const level = levelAt(profile.experience);
  const points = 2 * (Math.min(level, 80) - 1);
  const allocated = profile.attributes ?? {};
  const practice = Math.min(79, Math.floor(Object.values(profile.life?.mastery ?? {}).reduce((a, b) => a + b, 0) / 300));
  let memories = 0;
  const values = Object.fromEntries(Object.keys(attributes).map(id => [id, allocated[id] ?? 0]));
  const gear = slots.map(([key, slot, suit, weapon, combat, tool, exploration]) => {
    const progress = courtProgress(profile, key);
    memories += Number(Boolean(progress.endingDay)) + Object.keys(progress.bookmarks ?? {}).length;
    const tier = quality.findLast(([required]) => progress.research >= required);
    const mode = profile.gear?.[key];
    const [item, stat] = mode === 'battle' ? [weapon, combat] : [tool, exploration];
    const equipped = tier && mode;
    if (equipped) values[stat] += tier[2];
    const detail = equipped ? `${tier[1]}${item} · ${attributes[stat]} +${tier[2]}` :
      tier ? `可選${weapon}或${tool}` : `取得 1 點${suit}研究後開放`;
    return { key, slot, suit, unlocked: Boolean(tier), mode, detail };
  });
  const bonus = Math.min(memories, 16);
  const total = points + practice + bonus;
  const free = total - Object.values(allocated).reduce((a, b) => a + b, 0);
  for (const [id, n] of Object.entries(values)) {
    values[id] = 10 + Math.min(n, 55) + Math.floor(Math.max(n - 55, 0) * 0.4);
  }
  return { level, points, practice, bonus, total, free, gear, values };
}

export function expeditionBonuses(profile) {
  const { values: v } = character(profile);
  return {
    power: Math.min(3, Math.floor((v.strength + v.agility - 20) / 4)),
    health: Math.min(8, Math.floor((v.vitality + v.will - 20) / 2)),
    healing: Math.min(3, Math.floor((v.intellect + v.luck - 20) / 4)),
    hint: v.sense + v.intellect >= 24,
    negotiate: v.charm + v.luck >= 28
  };
}

export function advanceCharacter(profile, action) {
  if (profile?.stage !== 'complete') return null;
  if (activeExpedition(profile)) return { notice: '回到鎮上才能調整配點和裝備。' };
  const { gear, free, total } = character(profile);
  const match = /^build-(add|preset|wear|toggle)-([a-z]+)$/.exec(action);
  if (action === 'build-reset' && free < total) {
    return change({ ...profile, attributes: {} }, '收回自由點數');
  }
  if (!match) return null;
  const [, step, id] = match;
  if (step === 'add' && free > 0 && Object.hasOwn(attributes, id)) {
    const allocation = { ...profile.attributes, [id]: (profile.attributes?.[id] ?? 0) + 1 };
    return change({ ...profile, attributes: allocation }, `${attributes[id]}配點 +1`);
  }
  if (step === 'preset' && free > 0 && Object.hasOwn(builds, id)) {
    const allocation = { ...profile.attributes };
    const order = builds[id];
    for (let i = 0; i < free; i++) {
      const stat = order[(total - free + i) % order.length];
      allocation[stat] = (allocation[stat] ?? 0) + 1;
    }
    return change({ ...profile, attributes: allocation }, `分配剩餘 ${free} 點`);
  }
  if (step === 'wear' && Object.hasOwn(builds, id)) {
    const items = gear.filter(g => g.unlocked);
    if (items.every(g => g.mode === id)) return { notice: '目前已穿好這套裝備。' };
    const equipped = Object.fromEntries(items.map(g => [g.key, id]));
    return change({ ...profile, gear: equipped }, id === 'battle' ? '穿上戰鬥裝' : '穿上探索裝');
  }
  if (step === 'toggle') {
    const slot = gear.find(g => g.key === id && g.unlocked);
    if (!slot) return null;
    const next = slot.mode === 'battle' ? 'travel' : slot.mode === 'travel' ? null : 'battle';
    return change({ ...profile, gear: { ...profile.gear, [id]: next } }, `調整${slot.slot}`);
  }
  return null;
}

export function characterScene(profile) {
  const { level, gear, values, free, points, bonus, practice } = character(profile);
  const growth = level < 100 ? `距下級 ${xpForLevel(level + 1) - profile.experience} 經驗` : '已達最高等級';
  const options = Object.entries(attributes).map(([id, name]) => [id, `${name} ${values[id]}`]);
  const lines = [
    `### 配點與裝備 · Lv.${level}`, `${growth}　｜　可分配 ${free} 點`,
    `升級 ${points} 點 · 生活練習 ${practice}/79 · 結局 ${bonus}/16`,
    options.slice(0, 4).map(([, text]) => text).join('　'), options.slice(4).map(([, text]) => text).join('　'),
    '-# 每項從 10 起算，配點與裝備合計超過 55 的部分只計四成。推薦只分配剩餘點數，可免費重配。',
    ...gear.map(g => `**${g.slot}**　${g.detail}`),
    '-# 各陵研究達 1、5、11、19、30 時提升裝備品階。按單格可輪換戰鬥裝、探索裝和卸下。'
  ];
  const effect = expeditionBonuses(profile);
  lines.push(`攻擊 +${effect.power}　生命 +${effect.health}　麵包回復 +${effect.healing}`,
    `感知＋智力 ${values.sense + values.intellect}/24 可獲提示　｜　魅力＋幸運 ${values.charm + values.luck}/28 可交涉`);
  return { lines, free, options, gear };
}
