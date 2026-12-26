import { activeExpedition, change, chargeDeparture, prices } from './first-night.js';
import { nextRedHeartAct, redHeartActs } from './red-heart-story.js';
import { courts, courtProgress, roomFor } from './courts.js';
import { collect, rollRelics } from './relics.js';
import { discoveries } from './investigation.js';
import { accompany, availableSkills } from './companions.js';
import { companions } from './companion-stories.js';
import { expeditionBonuses } from './character.js';
import { drawEncounter, logEncounter } from './encounters.js';

export const maxHealth = 12;
export const guardHealth = 14;
export const breadHealing = 5;
export const salveHealing = 8;
const materialsPerClear = 2;
const pass = '紅心工坊通行牌';

const guardTurns = [
  { intent: '守衛正在蓄力，下回合會使出重擊。', damage: 0, attack: 2 },
  { intent: '守衛高舉鐵臂，這回合會造成 8 點傷害。防禦可降至 2 點。',
    alternate: '重擊將造成 8 點傷害，防禦可降至 2 點。', damage: 8, attack: 2 },
  { opening: true, damage: 0, attack: 5 }
];

export function guardTurn(round, bonuses) {
  const base = guardTurns[round % guardTurns.length];
  const attack = base.attack + (bonuses?.power ?? 0);
  if (base.opening) return { ...base, attack,
    intent: `守衛的護板鬆開，這回合攻擊齒輪可造成 ${attack} 點傷害。`,
    alternate: `對方露出破綻，現在攻擊能造成 ${attack} 點傷害。` };
  return { ...base, attack };
}

function finish(profile, detail, status, day) {
  const expedition = { ...profile.expedition, phase: 'ended', result: status, detail };
  if (status !== 'success') return change({ ...profile, expedition }, detail);

  const key = expedition.court ?? 'heart';
  const court = courts[key];
  const before = courtProgress(profile, key).research;
  // Trips started on earlier builds have no stored drops yet.
  const result = collect(profile, key, day, expedition.drops ?? rollRelics());
  const catalog = [...result.profile.catalog];
  const rewards = [`普通材料 ${materialsPerClear} 份`, ...result.rewards];
  expedition.newCrown = result.newCrown;
  if (key === 'heart' && !catalog.includes(pass)) {
    catalog.push(pass);
    rewards.push(`圖鑑登錄${pass}`);
  }
  for (const [index, act] of redHeartActs.entries()) {
    if (act.threshold > before && act.threshold <= result.research) rewards.push(`解鎖「${court.acts[index].title}」`);
  }
  expedition.rewards = rewards.join('、');
  return change({
    ...logEncounter(result.profile, expedition, day), expedition, materials: profile.materials + materialsPerClear, catalog
  }, `${detail}　${expedition.rewards}`);
}

function fight(profile, expedition, action, day) {
  const turn = guardTurn(expedition.round, expedition.bonuses);
  const full = maxHealth + (expedition.bonuses?.health ?? 0);
  let { health, enemyHealth } = expedition;
  let { bread } = profile;
  let { life } = profile;
  let detail;
  let assist;
  const requested = /^heart-assist-([0-2])$/.exec(action);
  if (requested) {
    assist = availableSkills(profile)[Number(requested[1])];
    if (!assist || expedition.assist) return null;
    const restored = Math.min(assist.heal, full - health);
    health += restored;
    const hit = turn.attack + assist.bonus;
    enemyHealth = Math.max(0, enemyHealth - hit);
    detail = `${companions[profile.companion].name}使出「${assist.name}」，合力造成 ${hit} 點傷害。`;
    if (restored) detail += `回復 ${restored} 點生命。`;
  }
  switch (action) {
    case 'heart-attack':
      enemyHealth = Math.max(0, enemyHealth - turn.attack);
      detail = `你打中守衛，造成 ${turn.attack} 點傷害。`;
      break;
    case 'heart-defend':
      detail = '你護住要害。';
      break;
    case 'heart-salve': {
      if (!life?.stock?.salve) return { notice: '背包裡沒有旅行藥膏。' };
      if (health === full) return { notice: '生命值已滿，藥膏還留在背包。' };
      const healed = Math.min(full - health, salveHealing);
      health += healed;
      life = { ...life, stock: { ...life.stock, salve: life.stock.salve - 1 } };
      detail = `你抹上旅行藥膏，回復 ${healed} 點生命。`;
      break;
    }
    case 'heart-bread': {
      if (!bread) return { notice: '背包沒有黑麥麵包。' };
      if (health === full) return { notice: '生命值已滿，黑麥麵包還留在背包。' };
      const healed = Math.min(full - health, breadHealing + (expedition.bonuses?.healing ?? 0));
      health += healed;
      bread -= 1;
      detail = `你吃了一份黑麥麵包，回復 ${healed} 點生命。`;
      break;
    }
  }

  const incoming = action === 'heart-defend' ? Math.floor(turn.damage / 4) : turn.damage;
  const damage = enemyHealth === 0 ? 0 : Math.max(0, incoming - (assist?.guard ?? 0));
  health = Math.max(0, health - damage);
  if (damage) detail += `守衛的重擊造成 ${damage} 點傷害。`;
  const next = { ...profile, bread, life, expedition: { ...expedition,
    ...(assist && { assist: assist.name }),
    health, enemyHealth, round: expedition.round + 1, detail } };
  const guard = courts[expedition.court ?? 'heart'].guard;
  if (!enemyHealth) return finish(next, `擊倒${guard}`, 'success', day);
  if (!health) return finish(next, `被${guard}擊倒`, 'defeat');
  return change(next, `第 ${next.expedition.round} 回合　${detail}`);
}

export function advanceRedHeart(profile, action, day, tariff = prices, random = Math.random) {
  if (profile?.stage !== 'complete') return null;
  const expedition = activeExpedition(profile);
  const entry = /^heart-enter(?:-(club|spade|diamond))?$/.exec(action);
  if (entry) {
    if (expedition) return { notice: '你仍有一趟未完成的王陵探索。' };
    const departure = chargeDeparture(profile, day, tariff);
    if (departure.notice) return departure;
    const court = entry[1] ?? 'heart';
    const act = nextRedHeartAct(courtProgress(profile, court).research);
    const { profile: traveler, gain } = accompany(departure.profile, day);
    const run = { phase: 'approach', day, court, act, bonuses: expeditionBonuses(profile), drops: rollRelics(random) };
    const encounter = drawEncounter(profile, court, act, random);
    if (encounter) run.encounter = encounter;
    const joined = gain ? `，${companions[profile.companion].name}親密 +${gain}` : '';
    const firstVisits = { ...profile.firstVisits };
    firstVisits[court] ??= court === 'heart' ? profile.departureDay ?? day : day;
    return change({ ...traveler, firstVisits, expedition: run }, `${roomFor(run).room}入陵費${joined}`, -tariff.entry);
  }
  if (!expedition) return null;
  const room = roomFor(expedition);

  switch (action) {
    case 'heart-fight':
      if (expedition.phase !== 'approach') return null;
      return change({ ...profile, expedition: {
        ...expedition, phase: 'fight', round: 0, health: maxHealth + (expedition.bonuses?.health ?? 0), enemyHealth: guardHealth
      } }, `迎戰${courts[expedition.court ?? 'heart'].guard}`);
    case 'heart-negotiate':
      if (expedition.phase !== 'investigate' || !expedition.bonuses?.negotiate || expedition.observed) return null;
      return change({ ...profile, expedition: { ...expedition, observed: true, negotiated: true } },
        '說明來意，問出了通行的訣竅');
    case 'heart-investigate':
      if (expedition.phase !== 'approach') return null;
      return change({ ...profile, expedition: { ...expedition, phase: 'investigate',
        ...(expedition.encounterChoice === 1 && { observed: true }) } }, `在${room.room}展開調查`);
    case 'heart-observe':
      if (expedition.phase !== 'investigate' || expedition.observed) return null;
      return change({ ...profile, expedition: { ...expedition, observed: true } }, `記下${room.room}的通行線索`);
    case 'heart-door':
      if (expedition.phase !== 'investigate' || !expedition.observed) return null;
      return finish(profile, room.passage ?? `${room.bypass}，通過${room.room}`, 'success', day);
    case 'heart-wrong':
      if (expedition.phase !== 'investigate' || !expedition.observed) return null;
      return { notice: `${discoveries[room.room].retry}\n-# 看看通行線索，還可以再試一次。` };
    case 'heart-attack':
    case 'heart-defend':
    case 'heart-bread':
    case 'heart-salve':
    case 'heart-assist-0':
    case 'heart-assist-1':
    case 'heart-assist-2':
      return expedition.phase === 'fight' ? fight(profile, expedition, action, day) : null;
    case 'heart-retreat':
      return finish(profile, `撤出${room.room}`, 'retreat');
    default:
      return null;
  }
}
