import { activeExpedition, change } from './first-night.js';
import { courtProgress } from './courts.js';
import { successfulExpeditions } from './relics.js';
import { activeProfession, professions } from './professions.js';

export const attributes = {
  strength: '力量', agility: '敏捷', vitality: '體質', intellect: '智力',
  sense: '感知', charm: '魅力', will: '意志', luck: '幸運'
};
export const negotiationThreshold = 28;
export const departureGearAction = /^build-wear-(battle|travel)-(red-heart|visit-(?:club|spade|diamond)|quiet-(?:heart|club|spade|diamond))$/;
export const forgeGearAction = /^build-(wear-(?:battle|travel)|toggle-(?:heart|club|spade|diamond))-forge$/;
const attributeUses = {
  strength: '與敏捷合計提高王陵攻擊傷害。力量達 16 可撬開部分機關，也可在白薔門震懾守衛。',
  agility: '提高王陵攻擊傷害。敏捷達 16 時，每趟可閃避一次，也可開鎖或輕步潛行。',
  vitality: '提高進場生命上限與防禦減傷，也能縮短中毒。',
  intellect: '智力達 16 可用符文術或解讀機關。與感知合計達 24 可看調查提示，也和幸運一起提高麵包回復量。',
  sense: '與智力合計達 24 時，調查可看出一個錯誤選項。感知達 16 可察看部分機關或查找證詞矛盾。',
  charm: '與幸運合計達 28 可交涉。魅力達 16 可在週末演出中接一句台詞。',
  will: '與體質合計提高進場生命上限，也能縮短恐懼與詛咒。意志達 16 可在防禦時集中精神抗拒一次。',
  luck: '和魅力合計達 28 可交涉，也提高麵包回復。幸運達 16 時，每趟可趁破綻暴擊一次。'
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
const outfittingLevel = 80;
const outfittingStartsAt = 76;
const outfittingEndsAt = 126;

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
    const researchTier = quality.findLast(([required]) => progress.research >= required);
    const tier = researchTier ?? (profile.outfitting?.granted?.includes(key) ? quality[0] : undefined);
    const mode = profile.gear?.[key];
    const equipped = tier && mode;
    if (equipped) values[mode === 'battle' ? combat : exploration] += tier[2];
    const options = tier && {
      battle: `${tier[1]}${weapon} · ${attributes[combat]} +${tier[2]}`,
      travel: `${tier[1]}${tool} · ${attributes[exploration]} +${tier[2]}`
    };
    const detail = equipped ? options[mode === 'battle' ? 'battle' : 'travel'] :
      tier ? `可選${weapon}或${tool}` : `取得 1 點${suit}研究後開放`;
    return { key, slot, suit, unlocked: Boolean(tier), mode, detail, options };
  });
  const bonus = Math.min(memories, 16);
  const total = points + practice + bonus;
  const free = total - Object.values(allocated).reduce((a, b) => a + b, 0);
  for (const [id, n] of Object.entries(values)) {
    values[id] = 10 + Math.min(n, 55) + Math.floor(Math.max(n - 55, 0) * 0.4);
  }
  return { level, points, practice, bonus, total, free, gear, values };
}

export function outfittingStatus(profile, { level, gear } = character(profile)) {
  const visits = successfulExpeditions(profile);
  const missing = gear.filter(slot => !slot.unlocked);
  let status = profile.outfitting ? 'active' : 'available';
  if (!missing.length) status = 'complete';
  else if (visits >= outfittingEndsAt) status = 'expired';
  else if (level < outfittingLevel || visits < outfittingStartsAt) status = 'locked';
  return { visits, missing, status, level };
}

function outfittingLine({ visits, missing, status }) {
  if (status === 'complete') return '四格裝備已齊。';
  if (status === 'expired') return `已達 ${outfittingEndsAt} 趟成功探索，委託已結束。`;
  if (status === 'locked') return `Lv.${outfittingLevel} 且成功 ${outfittingStartsAt} 趟後可接（目前 ${visits} 趟）。`;
  const slots = missing.map(slot => slot.slot).join('、');
  return `${status === 'active' ? '進行中' : '可接'} · 成功 ${visits}/${outfittingEndsAt} 趟 · 待補${slots}。每趟成功最多補一格普通裝備。`;
}

export function awardOutfitting(profile) {
  if (!profile.outfitting) return { profile };
  const { level, visits, missing } = outfittingStatus(profile);
  const [slot] = missing;
  // At settlement the just-completed trip already counts, including trip 126.
  if (!slot || level < outfittingLevel || visits <= outfittingStartsAt || visits > outfittingEndsAt) return { profile };
  const outfitting = { ...profile.outfitting, granted: [...(profile.outfitting.granted ?? []), slot.key] };
  return { profile: { ...profile, outfitting }, reward: `整備委託補給普通${slot.slot}裝備` };
}

export function expeditionBonuses(profile, { values: v } = character(profile)) {
  return {
    power: Math.min(3, Math.floor((v.strength + v.agility - 20) / 4)),
    health: Math.min(8, Math.floor((v.vitality + v.will - 20) / 2)),
    healing: Math.min(3, Math.floor((v.intellect + v.luck - 20) / 4)),
    strength: v.strength,
    agility: v.agility,
    vitality: v.vitality,
    intellect: v.intellect,
    sense: v.sense,
    will: v.will,
    luck: v.luck,
    hint: v.sense + v.intellect >= 24,
    negotiate: v.charm + v.luck >= negotiationThreshold
  };
}

export function advanceCharacter(profile, action) {
  if (profile?.stage !== 'complete') return null;
  if (activeExpedition(profile)) return { notice: '回到鎮上才能調整配點和裝備。' };
  const stats = character(profile);
  const { gear, free, total } = stats;
  if (action === 'build-accept-outfitting') {
    const commission = outfittingStatus(profile, stats);
    if (commission.status !== 'available') return { notice: outfittingLine(commission) };
    return change({ ...profile, outfitting: { granted: [] } }, '接下整備委託');
  }
  const departureGear = departureGearAction.exec(action);
  const forgeGear = forgeGearAction.exec(action);
  const buildAction = departureGear ? `build-wear-${departureGear[1]}` : forgeGear ? `build-${forgeGear[1]}` : action;
  const match = /^build-(add|preset|wear|toggle|profession)-([a-z]+)$/.exec(buildAction);
  if (action === 'build-reset' && free < total) {
    return change({ ...profile, attributes: {} }, '收回自由點數');
  }
  if (!match) return null;
  const [, step, id] = match;
  if (step === 'profession') {
    if (id === 'none') return profile.profession ? change({ ...profile, profession: null }, '以旅人身分繼續冒險') : null;
    if (!Object.hasOwn(professions, id)) return null;
    const profession = professions[id];
    if (!profession.unlocked(profile)) return { notice: profession.requirement };
    if (profile.profession === id) return null;
    return change({ ...profile, profession: id }, `選擇職業「${profession.name}」`);
  }
  if (step === 'add' && free > 0 && Object.hasOwn(attributes, id)) {
    const allocation = { ...profile.attributes, [id]: (profile.attributes?.[id] ?? 0) + 1 };
    return change({ ...profile, attributes: allocation }, `${attributes[id]}配點 +1`);
  }
  const profession = id === 'profession' ? activeProfession(profile) : undefined;
  const order = Object.hasOwn(builds, id) ? builds[id] : profession?.attributes;
  if (step === 'preset' && free > 0 && order) {
    const allocation = { ...profile.attributes };
    for (let i = 0; i < free; i++) {
      const stat = order[(total - free + i) % order.length];
      allocation[stat] = (allocation[stat] ?? 0) + 1;
    }
    const label = profession ? `按${profession.name}推薦分配剩餘 ${free} 點` : `分配剩餘 ${free} 點`;
    return change({ ...profile, attributes: allocation }, label);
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
  const stats = character(profile);
  const { level, gear, values, free, points, bonus, practice } = stats;
  const commission = outfittingStatus(profile, stats);
  const growth = level < 100 ? `距下級 ${xpForLevel(level + 1) - profile.experience} 經驗` : '已達最高等級';
  const options = Object.entries(attributes).map(([id, name]) => [id, {
    name: `${name} ${values[id]}`, description: attributeUses[id]
  }]);
  const profession = activeProfession(profile);
  const unlocked = Object.values(professions).filter(item => item.unlocked(profile)).length;
  const lines = [
    `### 配點與裝備 · Lv.${level}`, `${growth}　｜　可分配 ${free} 點`,
    `升級 ${points} 點 · 生活練習 ${practice}/79 · 結局 ${bonus}/16`,
    `職業　${profession?.name ?? '旅人'}　｜　已解鎖 ${unlocked}/${Object.keys(professions).length}`,
    options.slice(0, 4).map(([, option]) => option.name).join('　'), options.slice(4).map(([, option]) => option.name).join('　'),
    '-# 每項從 10 起算，配點與裝備合計超過 55 的部分只計四成。推薦只分配剩餘點數，可免費重配。',
    ...gear.map(g => `**${g.slot}**　${g.detail}`),
    '-# 各陵研究達 1、5、11、19、30 時提升裝備品階。按單格可輪換戰鬥裝、探索裝和卸下。',
    `**整備委託**　${outfittingLine(commission)}`
  ];
  const effect = expeditionBonuses(profile);
  lines.push(`攻擊 +${effect.power}　生命 +${effect.health}　麵包回復 +${effect.healing}`,
    `感知＋智力 ${values.sense + values.intellect}/24 可獲提示　｜　魅力＋幸運 ${values.charm + values.luck}/28 可交涉`);
  return { lines, free, options, gear, canAcceptOutfitting: commission.status === 'available' };
}

export function professionScene(profile) {
  const current = activeProfession(profile);
  const lines = ['### 職業手帳', `目前身分　${current?.name ?? '旅人'}`,
    '完成下列經歷即可解鎖。在城鎮選用職業後，專屬應對會在對應情境出現。'];
  const options = {};
  for (const [id, item] of Object.entries(professions)) {
    const unlocked = item.unlocked(profile);
    lines.push(`**${item.name} · ${unlocked ? '已解鎖' : '待完成'}**　${item.requirement}`, `-# ${item.response.context}`);
    if (unlocked && current !== item) options[id] = item.name;
  }
  if (current) {
    options.none = '以旅人身分繼續';
    lines.push(`推薦配點順序　${current.attributes.map(id => attributes[id]).join('、')}。推薦只分配剩餘點數。`);
  }
  return { lines, options, recommendation: current && character(profile).free > 0 ? current.name : undefined };
}

export function attributeScene(profile) {
  const { free, values } = character(profile);
  return ['### 八項屬性', `可分配 ${free} 點`,
    ...Object.entries(attributes).map(([id, name]) => `**${name} ${values[id]}**　${attributeUses[id]}`)];
}
