import { courts } from './courts.js';

export const standardGuard = { health: 14, heavy: 8 };
export const weeklyEliteLimit = 2;
export const butterflySeal = '蝶頁封印';
export const undertowStrike = '倒懸回流';
export const shieldRush = '交盾突進';
const eliteLabel = '精英';
const bossLabel = '首領';
const eliteSilver = { heart: 2, club: 4, spade: 7, diamond: 10 };

const clockworkGuard = { name: courts.heart.guard, ...standardGuard };
const silverRabbit = { name: '巡廊銀兔', health: 7, heavy: 4 };
const workshopSentry = { name: '工坊重衛', health: 10, heavy: 8 };
const twinVanguard = { name: '雙兔前衛', health: 9, heavy: 8 };
const clockworkElite = { name: '精英發條守衛', health: 16, heavy: 10 };
const workshopCommander = {
  name: '雙兔工坊統領', health: 18,
  strikes: [
    { name: '雙兔合擊', warning: '統領把左右兩枚發條一同轉緊。', damage: 12, guarded: 3 },
    { name: '落鐘震盪', warning: '統領的齒輪鎖進槽內，吊鐘開始搖晃。', damage: 9, guarded: 0, interruptible: false }
  ]
};

function withTide(name, health, damage) {
  return { name, health, strikes: [{ name: '順潮槍擊', damage, guarded: Math.floor(damage / 4),
    warning: '騎士壓低槍尖，水沿石階一級級升上來。' }] };
}

const tideKnight = withTide(courts.club.guard, 14, 8);
const dockGuard = withTide('懸舟守衛', 7, 4);
const oarKnight = withTide('執槳騎士', 10, 8);
const sluiceGuard = withTide('守閘騎士', 9, 8);
const tideElite = withTide('精英巡潮騎士', 16, 10);
const tideCaptain = {
  name: '引潮騎士長', health: 22,
  strikes: [
    { name: '潮牆拍岸', warning: '騎士長把槳橫過胸前，石堤外一道水牆立了起來。', damage: 12, guarded: 3 },
    { name: undertowStrike, warning: '水面倒映的天河往上翻，石樁旁的纜繩開始滑動。', damage: 10, guarded: 6, tetherable: true }
  ]
};

function blackFeather(name, health, damage) {
  return { name, health, strikes: [{ name: '列盾突刺', damage, guarded: Math.floor(damage / 4),
    warning: '盾列換位，後排騎士把槍尖探了出來。' }] };
}

const blackKnight = blackFeather(courts.spade.guard, 12, 8);
const gateSquire = blackFeather('白薔門侍衛', 6, 4);
const shieldKnight = blackFeather('持盾黑羽騎士', 10, 8);
const standardBearer = blackFeather('黑羽掌旗騎士', 9, 8);
const eliteKnight = blackFeather('黑羽精英騎士', 15, 10);
const captainShade = {
  name: '黑羽團長的殘影', health: 18,
  strikes: [
    { name: shieldRush, warning: '團長舉起黑羽旗，前排騎士交錯換盾。', damage: 12, guarded: 3 },
    { name: '黑羽回鋒', warning: '盾列穩住兩翼，團長把長劍收向側腰。', damage: 10, guarded: 1, breakable: false }
  ]
};

function withMirrors(name, health, damage) {
  return { name, health, strikes: [{ name: '回影筆鋒', damage, guarded: Math.floor(damage / 4),
    warning: '兩個書吏同時提筆，只有一本書的藍線垂出了鏡框。' }] };
}

const mirrorScribe = withMirrors(courts.diamond.guard, 14, 8);
const marginClerk = withMirrors('頁角書侍', 7, 4);
const shelfKeeper = withMirrors('藏書守吏', 10, 8);
const sealClerk = withMirrors('封頁書吏', 9, 8);
const mirrorElite = withMirrors('精英鏡中書吏', 16, 10);
const mirrorRegistrar = {
  name: '鏡閣主簿', health: 20,
  strikes: [
    { name: '反照墨刃', warning: '主簿把兩本抄本舉向鏡面，墨跡順著玻璃反流。', damage: 8, guarded: 2, reflects: true },
    { name: butterflySeal, warning: '藍蝶從抄本飛出，在兩面鏡之間合成一道封印。', damage: 10, guarded: 5,
      whenExposed: { damage: 6, guarded: 1 } }
  ]
};

const lineups = {
  heart: {
    tactics: { interruptible: true },
    single: [clockworkGuard], normal: [silverRabbit, workshopSentry],
    elite: [twinVanguard, clockworkElite], boss: [silverRabbit, twinVanguard, workshopCommander]
  },
  club: {
    tactics: { tidal: true },
    single: [tideKnight], normal: [dockGuard, oarKnight],
    elite: [sluiceGuard, tideElite], boss: [dockGuard, sluiceGuard, tideCaptain]
  },
  spade: {
    tactics: { formation: true },
    single: [blackKnight], normal: [gateSquire, shieldKnight],
    elite: [standardBearer, eliteKnight], boss: [gateSquire, standardBearer, captainShade]
  },
  diamond: {
    tactics: { mirrors: true },
    single: [mirrorScribe], normal: [marginClerk, shelfKeeper],
    elite: [sealClerk, mirrorElite], boss: [marginClerk, sealClerk, mirrorRegistrar]
  }
};

const tiers = [
  { limit: 0.32, key: 'single', label: '單波' },
  { limit: 0.64, key: 'normal', label: '普通' },
  { limit: 0.80, key: 'elite', label: eliteLabel },
  { limit: 1, key: 'boss', label: bossLabel }
];

export function hasCourtBattles(court) {
  return Object.hasOwn(lineups, court);
}

export function drawCourtBattle(court, random) {
  if (!hasCourtBattles(court)) return;
  const roll = random();
  const { key, label } = tiers.find(({ limit }) => roll < limit);
  const lineup = lineups[court];
  return { label, waves: lineup[key], wave: 0, ...lineup.tactics };
}

export function isEliteEncounter(expedition) {
  return expedition.battle?.label === eliteLabel;
}

export function isBossEncounter(expedition) {
  return expedition.battle?.label === bossLabel;
}

export function courtOfBossVictory(label) {
  return Object.keys(lineups).find(court => label.startsWith(`擊倒${lineups[court].boss.at(-1).name}　`));
}

export function weeklyEliteReward(profile, court, day) {
  // The game day already rolls over at 05:00 in Taipei.
  const monday = new Date(day);
  monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay() + 6) % 7);
  const week = monday.toISOString().slice(0, 10);
  const count = profile.weeklyElite?.week === week ? profile.weeklyElite.count : 0;
  return { week, count, amount: eliteSilver[court], remaining: Math.max(0, weeklyEliteLimit - count) };
}
