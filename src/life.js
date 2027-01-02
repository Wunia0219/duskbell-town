import { activeExpedition, change } from './first-night.js';
import { experienceGain } from './progression.js';
import { fishingLocationAction, recordCatch, returnFishingFloat } from './fishing.js';

export const dailyLifeActions = 3;
export const masteryLimit = 10000;

export const lifeProducts = {
  herbs: { name: '鐘樓藥草', unit: '份' },
  fish: { name: '雲岸小魚', unit: '尾' },
  salve: { name: '旅行藥膏', unit: '份' }
};

export const lifeJobs = {
  gather: { name: '採集', label: '採集鐘樓藥草', output: 'herbs' },
  fish: { name: '釣魚', label: '到雲海岸邊釣魚', output: 'fish' },
  craft: { name: '製作', label: '製作旅行藥膏', output: 'salve', input: 'herbs' }
};

export function lifeState(profile, day) {
  const saved = profile.life;
  return { day, used: saved?.day === day ? saved.used : 0,
    stock: saved?.stock ?? {}, mastery: saved?.mastery ?? {} };
}

function work(profile, life, jobId, fishingSpot = 'shore') {
  if (!Object.hasOwn(lifeJobs, jobId)) return null;
  if (life.used >= dailyLifeActions) return { notice: '今日三次生活額度已用完。台灣時間 05:00 補滿三次。' };
  const job = lifeJobs[jobId];
  if (job.input && !life.stock[job.input]) {
    return { notice: `製作缺少 1 ${lifeProducts[job.input].unit}${lifeProducts[job.input].name}，這次未扣額度。` };
  }
  const fishing = jobId === 'fish' ? recordCatch(profile, life.day, fishingSpot, life.mastery.fish ?? 0) : undefined;
  if (jobId === 'fish' && !fishing?.journal) return fishing;

  const stock = { ...life.stock, [job.output]: (life.stock[job.output] ?? 0) + 1 };
  if (job.input) stock[job.input] -= 1;
  const previousMastery = life.mastery[jobId] ?? 0;
  const mastery = Math.min(previousMastery + 25, masteryLimit);
  const next = { ...life, stock, used: life.used + 1, mastery: { ...life.mastery, [jobId]: mastery } };
  const item = lifeProducts[job.output];
  const gain = mastery - previousMastery;
  const label = `${job.name}完成，取得 1 ${item.unit}${item.name}${gain ? `，熟練 +${gain}` : ''}${fishing ? `　${fishing.note}` : ''}`;
  return change({ ...profile, life: next, ...(fishing && { fishing: fishing.journal }),
    experience: profile.experience + experienceGain(profile, life.day, 15) }, label);
}

export function advanceLife(profile, action, day, quote) {
  if (profile?.stage !== 'complete') return null;
  if (activeExpedition(profile)) return { notice: '結束目前的王陵探索後才能進行生活作業或出售產物。' };
  if (action === returnFishingFloat) {
    const float = profile.fishing?.float;
    if (!float || float.returnedDay) return null;
    return change({ ...profile, fishing: { ...profile.fishing, float: { ...float, returnedDay: day } } }, '將紅線浮標交還船夫');
  }
  const life = lifeState(profile, day);
  const fishingSpot = fishingLocationAction.exec(action)?.[1];
  if (fishingSpot) return work(profile, life, 'fish', fishingSpot);
  if (!action.startsWith('life-sell-')) return work(profile, life, action.slice('life-'.length));

  const sale = /^life-sell-([a-z]+)-(one|all)$/.exec(action);
  if (!sale || !Object.hasOwn(lifeProducts, sale[1])) return null;
  const [, itemId, amount] = sale;
  const available = life.stock[itemId] ?? 0;
  const item = lifeProducts[itemId];
  if (!available) return { notice: `背包裡沒有${item.name}可出售。` };
  const quantity = amount === 'all' ? available : 1;
  const total = quantity * quote[itemId];
  const next = { ...life, stock: { ...life.stock, [itemId]: available - quantity } };
  return change({ ...profile, life: next, balance: profile.balance + total },
    `出售${item.name} ${quantity} ${item.unit}`, total);
}
