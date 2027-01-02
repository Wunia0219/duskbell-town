import { activeExpedition, change, chargeDeparture, prices } from './first-night.js';
import { nextRedHeartAct, redHeartActs } from './red-heart-story.js';
import { courts, courtProgress, roomFor } from './courts.js';
import { collect, rollRelics } from './relics.js';
import { attributeResponse, discoveries } from './investigation.js';
import { accompany, availableSkills } from './companions.js';
import { companions } from './companion-stories.js';
import { attributes, awardOutfitting, character, expeditionBonuses } from './character.js';
import { drawEncounter, logEncounter } from './encounters.js';
import {
  butterflySeal, drawCourtBattle, isBossEncounter, isEliteEncounter, shieldRush, standardGuard, undertowStrike, weeklyEliteReward
} from './court-battles.js';
import { battleRecord, bossAttackMultiplier, bossVictoryTitle, canUseBossSupport, recoveryCharges } from './battle-recovery.js';
import { canStartMirror, mirrorVictoryTitle, mirrorWaves } from './mirror-duel.js';
import { availableProfessionResponse } from './professions.js';

export const maxHealth = 12;
export const breadHealing = 5;
export const salveHealing = 8;
export const stewHealing = 6;
const materialsPerClear = 2;
const pass = '紅心工坊通行牌';
const tidePhases = [
  { label: '漲潮', power: 0, hint: '水位上升，留意下一回合的潮招。' },
  { label: '滿潮', power: -1, hint: '水流拖慢出手，攻擊傷害 −1。' },
  { label: '退潮', power: 2, hint: '水退後露出破綻，攻擊傷害 +2。' }
];
const paralysisOpeningDamage = 1;

function fearEffect(reduction, resisted = false) {
  const resistance = resisted ? '首領抵抗恐懼。' : '';
  const preview = `${resistance}命中後，恐懼持續到本波下一次出招（包含本回合尚未施放的招式），該招傷害減少 ${reduction} 點，最低 0 點。`;
  return { mode: 'reduce', name: '恐懼', reduction, preview };
}

const companionControls = {
  slow: {
    normal: { mode: 'delay', name: '減速', preview: '命中後，敵人的下一次招式延後一回合。' },
    boss: { mode: 'immune', name: '減速', preview: '首領免疫減速，招式照原時機出手。' }
  },
  blind: {
    normal: { mode: 'miss', name: '致盲', preview: '命中後，敵人的下一次招式會落空。' },
    boss: { mode: 'weaken', name: '致盲', preview: '首領抵抗致盲，下一次招式仍會命中，傷害減半並向上取整。' }
  },
  paralyze: {
    normal: { mode: 'cancel', name: '麻痺', preview: `命中後，敵人的下一次招式中止，下一回合攻擊傷害 +${paralysisOpeningDamage}。` },
    boss: { mode: 'immune', name: '麻痺', preview: '首領免疫麻痺，招式照常出手，也不會出現麻痺破綻。' }
  },
  fear: { normal: fearEffect(3), boss: fearEffect(1, true) }
};

export function companionControlEffect(control, boss) {
  return companionControls[control]?.[boss ? 'boss' : 'normal'];
}

const companionDamageRules = {
  poison: { name: '中毒', normal: { turns: 2, damage: 2 }, boss: { turns: 1, damage: 2 } },
  burn: { name: '灼燒', normal: { turns: 2, damage: 2 }, boss: { turns: 2, damage: 1 } },
  bleed: { name: '流血', normal: { turns: 3, damage: 1 }, boss: { turns: 2, damage: 1 } },
  curse: { name: '詛咒', normal: { turns: 2, attackBonus: 2 }, boss: { turns: 1, attackBonus: 2 } }
};

export function companionDamageEffect(kind, boss) {
  const { name, normal, boss: resisted } = companionDamageRules[kind];
  const status = boss ? resisted : normal;
  const { turns, damage, attackBonus } = status;
  const reduction = resisted.turns < normal.turns ? `持續時間縮短為 ${turns} 回合` : `每回合傷害降為 ${damage} 點`;
  const resistance = boss ? `首領抵抗${name}，${reduction}。` : '';
  let timing;
  if (attackBonus) {
    timing = `命中後詛咒 ${turns} 回合，從下一回合起，你的攻擊命中時傷害 +${attackBonus}。防禦或使用補給也會消耗回合。`;
  } else if (turns === 1) {
    timing = `命中後，下一回合在首領行動前造成 ${damage} 點傷害。`;
  } else {
    timing = `命中後${name} ${turns} 回合，從下一回合起，每回合在敵方行動前造成 ${damage} 點傷害。`;
  }
  return { name, status: { ...status }, resistance, preview: `${resistance}${timing}` };
}

export function activeCompanionDamageEffect(expedition) {
  const kind = Object.keys(companionDamageRules).find(key => expedition[key]?.turns > 0);
  return kind && { kind, name: companionDamageRules[kind].name, status: { ...expedition[kind] } };
}

const playerCursePenalty = 2;
const playerPoisonDamage = 1;
const playerConditionTurns = 2;
const playerConditions = {
  curse: { name: '詛咒', attribute: 'will', counter: '命中真身', effect: `攻擊傷害 −${playerCursePenalty} 點，最低 0 點` },
  poison: { name: '中毒', attribute: 'vitality', counter: '繫好纜繩', effect: `每回合行動後受到 ${playerPoisonDamage} 點毒傷` },
  fear: { name: '恐懼', attribute: 'will', counter: '破陣', effect: '暫時無法呼叫夥伴援護' }
};
const strikeConditions = { [butterflySeal]: 'curse', [undertowStrike]: 'poison', [shieldRush]: 'fear' };

function conditionFromStrike(strike, warded, readAttribute) {
  const kind = strikeConditions[strike];
  if (!kind) return;
  const { name, attribute, counter, effect } = playerConditions[kind];
  const score = readAttribute(attribute);
  const turns = Math.max(0, playerConditionTurns - Math.floor((score - 10) / 6));
  return { kind, name, attribute: attributes[attribute], counter, effect, warded, score, turns, baseTurns: playerConditionTurns };
}

function controlledDamage(damage, control) {
  if (control?.mode === 'delay' || control?.mode === 'miss' || control?.mode === 'cancel') return 0;
  if (control?.mode === 'weaken') return Math.ceil(damage / 2);
  if (control?.mode === 'reduce') return Math.max(0, damage - control.reduction);
  return damage;
}

function combatEnemy(expedition) {
  const { battle, court = 'heart' } = expedition;
  // Unfinished trips from earlier builds still have one guard.
  return battle ? battle.waves[battle.wave] : { ...standardGuard, name: courts[court].guard };
}

export function combatTurn(expedition, profile) {
  const enemy = combatEnemy(expedition);
  // Earlier trips can still read their attributes because equipment and allocation are locked during expeditions.
  let legacyValues;
  const readAttribute = key => expedition.bonuses?.[key] ?? (profile ? (legacyValues ??= character(profile).values)[key] : 10);
  const agility = readAttribute('agility');
  const vitality = readAttribute('vitality');
  const defenseBonus = Math.min(2, Math.floor((vitality - 10) / 6));
  // Interruption skips a strike, while a delayed strike repeats its place in the enemy's cycle.
  const move = expedition.round + Number(Boolean(expedition.interrupted)) - Number(Boolean(expedition.strikeDelayed));
  const round = move % 3;
  const cycle = Math.floor(move / 3);
  const strike = enemy.strikes ? enemy.strikes[cycle % enemy.strikes.length] :
    { name: '重擊', damage: enemy.heavy, guarded: Math.floor(enemy.heavy / 4) };
  const canInterrupt = round === 0 && expedition.battle?.interruptible === true && !expedition.interrupted &&
    strike.interruptible !== false;
  const formation = expedition.battle?.formation === true;
  const formationBroken = formation && expedition.formationBroken === true;
  const shielded = formation && !formationBroken && round !== 2;
  const canBreakFormation = shielded && round === 0 && strike.breakable !== false;
  const tide = expedition.battle?.tidal ? tidePhases[round] : undefined;
  const canTether = Boolean(tide) && strike.tetherable === true && round === 0;
  const tethered = Boolean(tide) && strike.tetherable === true && round === 1 && expedition.tethered === true;
  const mirrors = expedition.battle?.mirrors === true;
  const mirrorSide = mirrors && round === 0 ? ['left', 'right'][(cycle + expedition.battle.wave) % 2] : undefined;
  const exposesSeal = Boolean(mirrorSide && strike.whenExposed);
  const reflectsAttack = mirrors && round === 1 && strike.reflects === true;
  const curseBonus = !reflectsAttack && expedition.curse?.turns > 0 ? expedition.curse.attackBonus : 0;
  const playerCondition = expedition.playerCondition?.turns > 0 ? expedition.playerCondition : undefined;
  const cursePenalty = playerCondition?.kind === 'curse' ? playerCursePenalty : 0;
  const attack = Math.max(0, (round === 2 ? 5 : 2) + (expedition.bonuses?.power ?? 0) + (tide?.power ?? 0) +
    Number(formationBroken) - Number(shielded) + (expedition.paralysisOpening ? paralysisOpeningDamage : 0) + curseBonus - cursePenalty);
  const exposed = mirrors && round === 1 && expedition.mirrorExposed && strike.whenExposed;
  const incoming = exposed || strike;
  const { battle } = expedition;
  const finalWave = battle && battle.wave === battle.waves.length - 1;
  const boss = Boolean(finalWave && isBossEncounter(expedition));
  const control = companionControlEffect(expedition.control, boss);
  const incomingCondition = boss && round !== 2 ? conditionFromStrike(strike.name,
    Boolean(exposed || tethered || formationBroken), readAttribute) : undefined;
  // Published boss damage already includes the ordinary final-wave multiplier.
  let damageFactor = 1;
  if (finalWave) {
    if (expedition.mirrorDuel) damageFactor *= bossAttackMultiplier;
    if (expedition.supported) damageFactor /= bossAttackMultiplier;
  }
  const strikeDamage = controlledDamage(Math.floor(incoming.damage * damageFactor), control);
  const guardedDamage = raw => Math.max(0, controlledDamage(Math.floor(raw * damageFactor), control) - defenseBonus);
  const strikeGuarded = guardedDamage(incoming.guarded);
  const strikeDue = round === 1 && !tethered;
  const damage = strikeDue ? strikeDamage : 0;
  const guarded = strikeDue ? strikeGuarded : 0;
  const canFocus = guarded > 0 && incomingCondition && !incomingCondition.warded && incomingCondition.turns > 0 &&
    (incomingCondition.kind === 'fear' || incomingCondition.kind === 'curse') && incomingCondition.score >= 16 && !expedition.focusUsed;
  const canEvade = damage > 0 && agility >= 16 && !expedition.evaded;
  const luck = readAttribute('luck');
  const criticalBonus = round === 2 && luck >= 16 && !expedition.criticalUsed ? 2 : 0;
  const intellect = readAttribute('intellect');
  const spellDamage = intellect >= 16 && !mirrorSide && !expedition.spellUsed ?
    Math.max(0, Math.min(6, 2 + Math.floor((intellect - 10) / 4)) + curseBonus - cursePenalty) : undefined;
  let impact = `${strike.name}將造成 ${strikeDamage} 點傷害，防禦可降至 ${strikeGuarded} 點。`;
  if (control?.mode === 'delay') impact = `${strike.name}會因減速延後一回合。`;
  if (control?.mode === 'miss') impact = `${strike.name}會因致盲落空。`;
  if (control?.mode === 'cancel') impact = `${strike.name}會因麻痺中止。`;
  const reflectionWarning = strike.reflects ? '出手或合擊的傷害會被鏡面折回自己身上。' : '';
  let warning = strike.warning ? `${strike.warning}下回合的${impact}${reflectionWarning}` : `${enemy.name}正在蓄力，下回合會使出重擊。`;
  if (control) warning = `${strike.warning ?? `${enemy.name}正在蓄力。`}${impact}${reflectionWarning}`;
  if (canInterrupt) warning += '每波可打斷一次，讓齒輪在下一回合露出。';
  if (exposesSeal) {
    const { damage, guarded } = strike.whenExposed;
    const sealDamage = controlledDamage(Math.floor(damage * damageFactor), control);
    const sealGuarded = guardedDamage(guarded);
    warning += `命中真身可讓封印降至 ${sealDamage} 點傷害，防禦後剩 ${sealGuarded} 點。`;
  }
  const intent = [
    warning,
    tethered ? `${strike.name}來了，繫好的纜繩可抵消這次傷害。` : `${impact}${reflectionWarning}`,
    `對方露出破綻，現在攻擊能造成 ${attack + criticalBonus} 點傷害。`
  ][round];
  return { enemy, attack, damage, guarded, intent, canInterrupt, canBreakFormation, formation, formationBroken,
    shielded, tide, canTether, tethered, mirrorSide, exposesSeal, reflectsAttack, strikeName: strike.name, strikeDue, boss,
    control, curseBonus, criticalBonus, luck, spellDamage, canEvade, canFocus, agility, vitality, defenseBonus, incomingCondition, playerCondition: playerCondition && {
      ...playerConditions[playerCondition.kind], ...playerCondition
    } };
}

function finish(profile, detail, status, day) {
  const expedition = { ...profile.expedition, phase: 'ended', result: status, detail };
  delete expedition.control;
  delete expedition.shield;
  delete expedition.regeneration;
  delete expedition.playerCondition;
  for (const kind of Object.keys(companionDamageRules)) delete expedition[kind];
  delete expedition.strikeDelayed;
  delete expedition.paralysisOpening;
  if (status === 'defeat') {
    const record = battleRecord(profile);
    const recovery = recoveryCharges(profile, record);
    const total = recovery.rescue + recovery.medical;
    return change({ ...profile, ...(total > 0 && { balance: profile.balance - total }),
      battleRecord: { ...record, deaths: record.deaths + 1 }, expedition: { ...expedition, recovery }
    }, `${detail}　救援 ${recovery.rescue} 銀、醫療 ${recovery.medical} 銀`, total ? -total : 0);
  }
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
  let next = logEncounter(result.profile, expedition, day);
  if (profile.expedition.phase === 'fight' && isBossEncounter(expedition)) {
    const record = battleRecord(profile);
    if (!record.bossWins[key]) {
      next = { ...next, battleRecord: { ...record, bossWins: { ...record.bossWins, [key]: day } } };
      rewards.push(`取得稱號「${bossVictoryTitle(key)}」`);
    }
    if (expedition.mirrorDuel && !profile.mirrorWins?.[key]) {
      next = { ...next, mirrorWins: { ...profile.mirrorWins, [key]: day } };
      rewards.push(`取得稱號「${mirrorVictoryTitle(key)}」`);
    }
  }
  let silver = 0;
  if (isEliteEncounter(expedition)) {
    const { week, count, amount, remaining } = weeklyEliteReward(next, key, day);
    if (remaining) {
      silver = amount;
      next = { ...next, balance: next.balance + silver, weeklyElite: { week, count: count + 1 } };
      rewards.push(`每週精英獎 +${silver} 銀（本週剩 ${remaining - 1} 次）`);
    } else rewards.push('本週精英獎已領滿');
  }
  const outfitting = awardOutfitting(next);
  if (outfitting.reward) rewards.push(outfitting.reward);
  expedition.rewards = rewards.join('、');
  return change({
    ...outfitting.profile, expedition, materials: profile.materials + materialsPerClear, catalog
  }, `${detail}　${expedition.rewards}`, silver);
}

function fight(profile, expedition, action, day) {
  const turn = combatTurn(expedition, profile);
  const { enemy } = turn;
  const interrupting = action === 'heart-interrupt';
  const breakingFormation = action === 'heart-break-formation';
  const rigging = action === 'heart-rig-tether';
  const countering = action === 'heart-guard-counter';
  const focusing = action === 'heart-focus';
  const defending = action === 'heart-defend' || countering || focusing;
  const evading = action === 'heart-evade';
  const casting = action === 'heart-spell';
  const critical = action === 'heart-attack' ? turn.criticalBonus : 0;
  const tethering = action === 'heart-tether' || rigging;
  const mirrorTarget = action.startsWith('heart-mirror-') ? action.slice('heart-mirror-'.length) : undefined;
  if ((rigging || countering) && availableProfessionResponse(profile, expedition, turn)?.action !== action) return null;
  if (evading && !turn.canEvade) return { notice: '敏捷達 16 且敵方即將出招時，每趟可閃避一次。' };
  if (focusing && !turn.canFocus) return { notice: '意志達 16 且守衛即將施加恐懼或詛咒時，每趟可集中精神一次。' };
  if (casting && turn.spellDamage === undefined) return { notice: '智力達 16 且敵人已現身時，每趟可用一次符文術。' };
  if (interrupting && !turn.canInterrupt) return { notice: '這回合沒有可以打斷的蓄力，請看守衛意圖。' };
  if (breakingFormation && !turn.canBreakFormation) return { notice: '這回合沒有破陣時機，請看守衛意圖。' };
  if (tethering && !turn.canTether) return { notice: '等倒懸回流的預警出現時再繫纜繩。' };
  if (mirrorTarget && !turn.mirrorSide) return { notice: '鏡中書吏換位時，才需要選擇一面鏡子。' };
  if (turn.mirrorSide && action === 'heart-attack') return { notice: '看看哪面鏡子的藍線垂到框外，再選擇要攻擊哪一面。' };
  const full = maxHealth + (expedition.bonuses?.health ?? 0);
  let { health, enemyHealth } = expedition;
  let { bread } = profile;
  let { life } = profile;
  let detail;
  let assist;
  let hit = 0;
  let foundTrueMirror = false;
  const requested = /^heart-assist-([0-2])$/.exec(action);
  if (requested) {
    assist = availableSkills(profile)[Number(requested[1])];
    if (!assist || expedition.assist) return null;
    if (turn.playerCondition?.kind === 'fear') return { notice: '恐懼尚未解除，暫時無法呼叫夥伴援護。' };
    const restored = Math.min(assist.heal, full - health);
    health += restored;
    hit = turn.attack + assist.bonus;
    foundTrueMirror = Boolean(turn.mirrorSide);
    const outcome = turn.reflectsAttack ? '合擊打在鏡面上' : `合力造成 ${hit} 點傷害`;
    detail = `${companions[profile.companion].name}使出「${assist.name}」，${outcome}。`;
    if (restored) detail += `回復 ${restored} 點生命。`;
  }
  switch (action) {
    case 'heart-attack':
      hit = turn.attack + critical;
      detail = turn.reflectsAttack ? '你的攻擊打在鏡面上。' : `你打中${enemy.name}，造成 ${hit} 點傷害。`;
      if (critical) detail += `抓住破綻暴擊，傷害增加 ${critical} 點。`;
      break;
    case 'heart-spell':
      hit = turn.spellDamage;
      detail = turn.reflectsAttack ? '符文術打在鏡面上。' : `你使出符文術，對${enemy.name}造成 ${hit} 點傷害。`;
      break;
    case 'heart-mirror-left':
    case 'heart-mirror-right':
      foundTrueMirror = mirrorTarget === turn.mirrorSide;
      hit = foundTrueMirror ? turn.attack : 0;
      detail = foundTrueMirror ? `你找到了${enemy.name}的真身，造成 ${hit} 點傷害。` :
        '鏡面蕩開一圈波紋。你打中的是倒影，書吏毫髮無傷。';
      break;
    case 'heart-defend':
      detail = '你護住要害。';
      break;
    case 'heart-focus':
      detail = `你護住要害，集中精神抵住${turn.incomingCondition.name}。`;
      break;
    case 'heart-evade':
      detail = '你側身讓出一步。';
      break;
    case 'heart-guard-counter':
      hit = turn.attack;
      detail = `你護住要害，從${enemy.name}的招式下反擊，造成 ${hit} 點傷害。`;
      break;
    case 'heart-interrupt':
      detail = `你卡住發條，打斷${enemy.name}的${turn.strikeName}。齒輪露了出來。`;
      break;
    case 'heart-break-formation':
      detail = `你趁換位撥開前盾，拆散${enemy.name}的盾陣。本波攻擊傷害 +1，下回合留意${turn.strikeName}。`;
      break;
    case 'heart-tether':
      detail = `你把纜繩繫緊在石樁上，下回合可抵住${turn.strikeName}。`;
      break;
    case 'heart-rig-tether':
      hit = turn.attack;
      detail = `你用活結扣住石樁，順勢造成 ${hit} 點傷害。下回合可抵住${turn.strikeName}。`;
      break;
    case 'heart-salve':
    case 'heart-stew': {
      const item = action === 'heart-salve' ? 'salve' : 'stew';
      const salve = item === 'salve';
      const name = salve ? '旅行藥膏' : '雲岸魚湯';
      if (!life?.stock?.[item]) return { notice: `背包裡沒有${name}。` };
      if (health === full) return { notice: `生命值已滿，${salve ? '藥膏' : name}還留在背包。` };
      const healed = Math.min(full - health, salve ? salveHealing : stewHealing);
      health += healed;
      life = { ...life, stock: { ...life.stock, [item]: life.stock[item] - 1 } };
      detail = `你${salve ? '抹上' : '喝了'}${name}，回復 ${healed} 點生命。`;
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

  // Tick existing regeneration before incoming damage, then grant any new regeneration.
  let regeneration = expedition.regeneration;
  if (regeneration?.turns > 0) {
    const restored = Math.min(regeneration.healing, full - health);
    health += restored;
    regeneration = { ...regeneration, turns: regeneration.turns - 1 };
    detail += `再生回復 ${restored} 點生命。`;
    if (regeneration.turns === 0) detail += '再生已結束。';
  }
  if (assist?.regeneration) {
    regeneration = { ...assist.regeneration };
    detail += '從下一回合起開始再生。';
  }

  const reflected = turn.reflectsAttack ? hit : 0;
  enemyHealth = Math.max(0, enemyHealth - (hit - reflected));
  if (reflected) detail += `鏡面把 ${reflected} 點傷害折回你身上。`;
  if (turn.curseBonus && hit > reflected) detail += `這次命中因詛咒增加 ${turn.curseBonus} 點傷害。`;
  // Apply existing damage before the enemy acts. The new effect starts next turn.
  let lingering = activeCompanionDamageEffect(expedition);
  let lingeringDamage = 0;
  if (lingering && enemyHealth) {
    lingering.status.turns--;
    if (lingering.status.damage) {
      lingeringDamage = Math.min(enemyHealth, lingering.status.damage);
      enemyHealth -= lingeringDamage;
      detail += `${enemy.name}受到 ${lingeringDamage} 點${lingering.name}傷害。`;
    }
  }
  if (assist?.damageEffect && enemyHealth && hit > reflected) {
    const kind = assist.damageEffect;
    const { name, status, resistance } = companionDamageEffect(kind, turn.boss);
    lingering = { kind, name, status };
    const applied = status.attackBonus ? `${enemy.name}受到${name}，持續` : `${enemy.name}${name}`;
    detail += resistance || `${applied} ${status.turns} 回合。`;
  }
  let control = expedition.control;
  if (assist?.control && enemyHealth && hit > reflected) {
    const effect = companionControlEffect(assist.control, turn.boss);
    if (effect.mode === 'immune') detail += effect.preview;
    else {
      control = assist.control;
      detail += `${enemy.name}受到${effect.name}。`;
    }
  }
  const enemyTurn = control === expedition.control ? turn : combatTurn({ ...expedition, control }, profile);
  const spentControl = enemyHealth && enemyTurn.strikeDue && enemyTurn.control;
  if (spentControl?.mode === 'delay') detail += `${enemy.name}的${turn.strikeName}因減速延後一回合。`;
  if (spentControl?.mode === 'miss') detail += `${enemy.name}的${turn.strikeName}因致盲落空。`;
  if (spentControl?.mode === 'weaken') detail += '首領抵抗致盲，這次招式傷害減半。';
  if (spentControl?.mode === 'cancel') {
    detail += `${enemy.name}的${turn.strikeName}因麻痺中止。下一回合攻擊傷害 +${paralysisOpeningDamage}。`;
  }
  if (spentControl?.mode === 'reduce') {
    detail += `${enemy.name}的${turn.strikeName}因恐懼降低威力（傷害 −${spentControl.reduction}，最低 0）。`;
  }
  const incoming = evading ? 0 : defending ? enemyTurn.guarded : enemyTurn.damage;
  const unshieldedDamage = enemyHealth === 0 ? 0 : Math.max(0, incoming - (assist?.guard ?? 0));
  const shield = assist?.shield ?? expedition.shield;
  const absorbed = Math.min(shield?.capacity ?? 0, unshieldedDamage);
  const damage = unshieldedDamage - absorbed;
  const remainingShield = shield && { capacity: shield.capacity - absorbed, turns: shield.turns - 1 };
  if (assist?.shield) detail += '護盾展開。';
  if (absorbed) detail += `護盾吸收了 ${absorbed} 點傷害。`;
  if (remainingShield?.capacity === 0) detail += '護盾已耗盡。';
  else if (remainingShield?.turns === 0) detail += '護盾已到期。';
  health = Math.max(0, health - damage - reflected);
  if (damage) detail += `${enemy.name}的${turn.strikeName}造成 ${damage} 點傷害。`;
  else if (evading && enemyHealth) detail += `你避開了${turn.strikeName}。`;
  else if (enemyHealth && enemyTurn.damage && defending && !absorbed) detail += `你擋下了${enemy.name}的${turn.strikeName}。`;
  else if (enemyHealth && turn.tethered) detail += `纜繩拉緊，你穩住腳步，避開了${turn.strikeName}。`;
  let playerCondition;
  if (turn.playerCondition && health) {
    const { kind } = expedition.playerCondition;
    const { name, turns } = turn.playerCondition;
    if (kind === 'poison') {
      health = Math.max(0, health - playerPoisonDamage);
      detail += `中毒造成 ${playerPoisonDamage} 點傷害。`;
    }
    if (turns > 1) playerCondition = { kind, turns: turns - 1 };
    else detail += `${name}已解除。`;
  }
  const incomingCondition = enemyTurn.incomingCondition;
  if (health && damage > 0 && incomingCondition && !incomingCondition.warded && !focusing) {
    const { kind, name, turns, attribute } = incomingCondition;
    if (turns > 0) {
      playerCondition = { kind, turns };
      detail += `陷入${name}，從下一回合起持續 ${turns} 回合。`;
    } else detail += `${attribute}完全抵抗了${name}。`;
  }
  const next = { ...profile, bread, ...(life !== profile.life && { life }), expedition: { ...expedition,
    ...(assist && { assist: assist.name }),
    ...(interrupting && { interrupted: true }),
    ...(breakingFormation && { formationBroken: true }),
    ...(evading && enemyHealth && { evaded: true }),
    ...(focusing && { focusUsed: true }),
    ...(critical && { criticalUsed: true }),
    ...(casting && { spellUsed: true }),
    ...((rigging || countering) && { professionResponse: action }),
    health, enemyHealth, round: expedition.round + 1, detail } };
  if (control && !spentControl && enemyHealth) next.expedition.control = control;
  else delete next.expedition.control;
  if (remainingShield?.turns > 0 && remainingShield.capacity > 0) next.expedition.shield = remainingShield;
  else delete next.expedition.shield;
  if (regeneration?.turns > 0) next.expedition.regeneration = regeneration;
  else delete next.expedition.regeneration;
  if (playerCondition) next.expedition.playerCondition = playerCondition;
  else delete next.expedition.playerCondition;
  if (lingering) {
    const { kind, status } = lingering;
    if (enemyHealth && status.turns > 0) next.expedition[kind] = status;
    else delete next.expedition[kind];
  }
  if (spentControl?.mode === 'delay') next.expedition.strikeDelayed = true;
  if (spentControl?.mode === 'cancel') next.expedition.paralysisOpening = true;
  else delete next.expedition.paralysisOpening;
  if (tethering) next.expedition.tethered = true;
  else delete next.expedition.tethered;
  if (foundTrueMirror && turn.exposesSeal && enemyHealth) {
    next.expedition.mirrorExposed = true;
    next.expedition.detail += '鏡像散去，下一回合的蝶頁封印變弱了。';
  } else delete next.expedition.mirrorExposed;
  if (!health) return finish(next, `被${enemy.name}擊倒`, 'defeat', day);
  if (!enemyHealth) {
    const { battle } = expedition;
    const following = battle?.waves[battle.wave + 1];
    if (!following) {
      const outcome = `擊倒${enemy.name}${lingeringDamage ? `　${lingering.name}傷害 ${lingeringDamage} 點` : ''}`;
      return finish(next, outcome, 'success', day);
    }

    const waveDetail = `${detail}擊倒${enemy.name}。${following.name}接著擋在前方。`;
    next.expedition = { ...next.expedition, battle: { ...battle, wave: battle.wave + 1 },
      round: 0, enemyHealth: following.health, detail: waveDetail };
    delete next.expedition.interrupted;
    delete next.expedition.formationBroken;
    delete next.expedition.strikeDelayed;
    return change(next, `第 ${battle.wave + 1} 波結束　${waveDetail}`);
  }
  return change(next, `第 ${next.expedition.round} 回合　${next.expedition.detail}`);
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
    const battle = drawCourtBattle(court, random);
    if (battle) run.battle = battle;
    const joined = gain ? `，${companions[profile.companion].name}親密 +${gain}` : '';
    const firstVisits = { ...profile.firstVisits };
    firstVisits[court] ??= court === 'heart' ? profile.departureDay ?? day : day;
    const record = battleRecord(profile);
    return change({ ...traveler, firstVisits, expedition: run,
      battleRecord: { ...record, departures: record.departures + 1 }
    }, `${roomFor(run).room}入陵費${joined}`, -tariff.entry);
  }
  if (!expedition) return null;
  const room = roomFor(expedition);

  switch (action) {
    case 'heart-fight':
    case 'heart-fight-supported':
    case 'heart-fight-mirror':
    case 'heart-fight-mirror-supported': {
      if (expedition.phase !== 'approach') return null;
      const mirrorDuel = action.startsWith('heart-fight-mirror');
      const supported = action.endsWith('-supported');
      if (mirrorDuel && !canStartMirror(profile, expedition)) return { notice: '這趟尚未符合鏡戰資格。' };
      if (supported && !canUseBossSupport(profile, expedition, mirrorDuel)) return { notice: '這趟還不能使用首勝支援。' };
      const run = mirrorDuel ? { ...expedition, mirrorDuel,
        battle: { ...expedition.battle, waves: mirrorWaves(expedition.battle.waves) } } : expedition;
      const enemy = combatEnemy(run);
      return change({ ...profile, expedition: {
        ...run, ...(supported && { supported: true }),
        phase: 'fight', round: 0, health: maxHealth + (run.bonuses?.health ?? 0), enemyHealth: enemy.health
      } }, `${mirrorDuel ? '挑戰鏡戰，' : ''}迎戰${enemy.name}${supported ? '（首勝支援）' : ''}`);
    }
    case 'heart-negotiate':
      if (expedition.phase !== 'investigate' || !expedition.bonuses?.negotiate || expedition.observed) return null;
      return change({ ...profile, expedition: { ...expedition, observed: true, negotiated: true } },
        '說明來意，問出了通行的訣竅');
    case 'heart-deduce':
    case 'heart-audit-invitation': {
      const response = availableProfessionResponse(profile, expedition);
      if (response?.action !== action) return null;
      return change({ ...profile, expedition: { ...expedition, observed: true, professionResponse: action } }, response.label);
    }
    case 'heart-pry':
    case 'heart-lockwork':
    case 'heart-sneak':
    case 'heart-intimidate':
    case 'heart-inspect':
    case 'heart-decode': {
      const response = attributeResponse(profile, expedition);
      if (expedition.observed || response?.action !== action) return null;
      return change({ ...profile, expedition: { ...expedition, observed: true, attributeResponse: action } }, response.label);
    }
    case 'heart-investigate':
      if (expedition.phase !== 'approach') return null;
      return change({ ...profile, expedition: { ...expedition, phase: 'investigate',
        ...(expedition.encounterChoice === 1 && { observed: true }) } }, `在${room.room}展開調查`);
    case 'heart-observe':
      if (expedition.phase !== 'investigate' || expedition.observed) return null;
      return change({ ...profile, expedition: { ...expedition, observed: true } },
        room.observeLabel ?? `記下${room.room}的通行線索`);
    case 'heart-door':
      if (expedition.phase !== 'investigate' || !expedition.observed) return null;
      return finish(profile, room.passage ?? `${room.bypass}，通過${room.room}`, 'success', day);
    case 'heart-wrong':
      if (expedition.phase !== 'investigate' || !expedition.observed) return null;
      return { notice: `${discoveries[room.room].retry}\n-# 看看通行線索，還可以再試一次。` };
    case 'heart-attack':
    case 'heart-spell':
    case 'heart-defend':
    case 'heart-focus':
    case 'heart-evade':
    case 'heart-interrupt':
    case 'heart-break-formation':
    case 'heart-tether':
    case 'heart-rig-tether':
    case 'heart-guard-counter':
    case 'heart-mirror-left':
    case 'heart-mirror-right':
    case 'heart-bread':
    case 'heart-salve':
    case 'heart-stew':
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
