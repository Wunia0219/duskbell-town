import { activeExpedition, change, chargeDeparture, prices } from './first-night.js';

export const maxHealth = 12;
export const guardHealth = 14;
export const breadHealing = 5;
const materialsPerClear = 2;
const researchCap = 31;
const pass = '紅心工坊通行牌';

const guardTurns = [
  { intent: '守衛正在蓄力，下回合會使出重擊。', damage: 0, attack: 2 },
  { intent: '守衛高舉鐵臂，這回合會造成 8 點傷害。防禦可降至 2 點。', damage: 8, attack: 2 },
  { intent: '守衛的護板鬆開，這回合攻擊齒輪可造成 5 點傷害。', damage: 0, attack: 5 }
];

export function guardTurn(round) {
  return guardTurns[round % guardTurns.length];
}

function finish(profile, detail, status) {
  const expedition = { ...profile.expedition, phase: 'ended', result: status, detail };
  if (status !== 'success') return change({ ...profile, expedition }, detail);

  const research = Math.min(profile.research + 1, researchCap);
  const newPass = !profile.catalog.includes(pass);
  const rewards = [`普通材料 ${materialsPerClear} 份`];
  if (research > profile.research) rewards.push('紅心研究 +1');
  if (newPass) rewards.push(`圖鑑登錄${pass}`);
  expedition.rewards = rewards.join('、');
  return change({
    ...profile, expedition, research, materials: profile.materials + materialsPerClear,
    catalog: newPass ? [...profile.catalog, pass] : profile.catalog
  }, `${detail}　${expedition.rewards}`);
}

function fight(profile, expedition, action) {
  const turn = guardTurn(expedition.round);
  let { health, enemyHealth } = expedition;
  let { bread } = profile;
  let detail;
  switch (action) {
    case 'heart-attack':
      enemyHealth = Math.max(0, enemyHealth - turn.attack);
      detail = `你打中守衛，造成 ${turn.attack} 點傷害。`;
      break;
    case 'heart-defend':
      detail = '你護住要害。';
      break;
    case 'heart-bread': {
      if (!bread) return { notice: '背包沒有黑麥麵包。' };
      if (health === maxHealth) return { notice: '生命值已滿，黑麥麵包還留在背包。' };
      const healed = Math.min(maxHealth - health, breadHealing);
      health += healed;
      bread -= 1;
      detail = `你吃了一份黑麥麵包，回復 ${healed} 點生命。`;
      break;
    }
  }

  const damage = enemyHealth === 0 ? 0 : action === 'heart-defend' ? Math.floor(turn.damage / 4) : turn.damage;
  health = Math.max(0, health - damage);
  if (damage) detail += `守衛的重擊造成 ${damage} 點傷害。`;
  const next = { ...profile, bread, expedition: { ...expedition,
    health, enemyHealth, round: expedition.round + 1, detail } };
  if (!enemyHealth) return finish(next, '擊倒發條守衛', 'success');
  if (!health) return finish(next, '被發條守衛擊倒', 'defeat');
  return change(next, `第 ${next.expedition.round} 回合　${detail}`);
}

export function advanceRedHeart(profile, action, day) {
  if (profile?.stage !== 'complete') return null;
  const expedition = activeExpedition(profile);
  if (action === 'heart-enter') {
    if (expedition) return { notice: '你仍有一趟未完成的紅心探索。' };
    const departure = chargeDeparture(profile, day);
    if (departure.notice) return departure;
    return change({ ...departure.profile, expedition: { phase: 'approach', day } }, '紅心工坊入陵費', -prices.entry);
  }
  if (!expedition) return null;

  switch (action) {
    case 'heart-fight':
      if (expedition.phase !== 'approach') return null;
      return change({ ...profile, expedition: {
        ...expedition, phase: 'fight', round: 0, health: maxHealth, enemyHealth: guardHealth
      } }, '迎戰發條守衛');
    case 'heart-investigate':
      if (expedition.phase !== 'approach') return null;
      return change({ ...profile, expedition: { ...expedition, phase: 'investigate' } }, '沿工坊牆面調查');
    case 'heart-observe':
      if (expedition.phase !== 'investigate' || expedition.observed) return null;
      return change({ ...profile, expedition: { ...expedition, observed: true } }, '記下守衛的停擺順序');
    case 'heart-door':
      if (expedition.phase !== 'investigate' || !expedition.observed) return null;
      return finish(profile, '趁守衛停擺，從維修門通過', 'success');
    case 'heart-attack':
    case 'heart-defend':
    case 'heart-bread':
      return expedition.phase === 'fight' ? fight(profile, expedition, action) : null;
    case 'heart-retreat':
      return finish(profile, '撤出紅心工坊', 'retreat');
    default:
      return null;
  }
}
