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

export const advancedLifeAction = /^life-(vein|season|stew|billet)$/;
const workshopItems = {
  ore: { name: '鐘礦砂', unit: '份' }, plant: { name: '季節野菜', unit: '份' }, dust: { name: '星砂', unit: '撮' },
  stew: { name: '雲岸魚湯', unit: '碗' }, material: { name: '鍛造胚料（普通材料）', unit: '份' }
};
const ingredients = { ...lifeProducts, ...workshopItems };
const workshopJobs = {
  vein: { job: 'gather', mastery: 100, label: '採集鐘樓礦脈', output: 'ore' },
  season: { job: 'gather', mastery: 200, label: '採集季節野菜', output: 'plant' },
  stew: { job: 'craft', mastery: 100, label: '煮雲岸魚湯', output: 'stew', inputs: { fish: 1, plant: 1 } },
  billet: { job: 'craft', mastery: 200, label: '製作鍛造胚料', output: 'material', inputs: { ore: 1, dust: 1 } }
};
const seasonalPlants = ['霜芹', '春芥', '水蕨', '秋蔥'];
const seasonalPlant = day => seasonalPlants[Math.floor((new Date(day).getUTCMonth() + 1) / 3) % 4];

export function workshopScene(profile, day) {
  const life = lifeState(profile, day);
  const left = dailyLifeActions - life.used;
  const lines = ['### 進階採集與製作', `今日生活剩 ${left}/${dailyLifeActions} 次　｜　本季可採${seasonalPlant(day)}`,
    Object.entries(workshopItems).filter(([id]) => id !== 'material').map(([id, item]) => `${item.name} ×${life.stock[id] ?? 0}`).join('　'),
    `進階採集每 5 次會多找到 1 撮星砂。下一次還差 ${5 - (profile.advancedGathering ?? 0) % 5} 次。`];
  const actions = [];
  for (const [id, option] of Object.entries(workshopJobs)) {
    const required = Object.entries(option.inputs ?? {});
    const recipe = required.map(([key, amount]) => `${amount} ${ingredients[key].unit}${ingredients[key].name}`).join('＋');
    lines.push(`**${option.label}**　${lifeJobs[option.job].name}熟練 ${option.mastery}${recipe ? `　｜　${recipe}` : ''}`);
    if (left > 0 && (life.mastery[option.job] ?? 0) >= option.mastery) {
      actions.push([`life-${id}`, option.label, required.some(([key, amount]) => (life.stock[key] ?? 0) < amount)]);
    }
  }
  return { lines, actions };
}

export function lifeState(profile, day) {
  const saved = profile.life;
  return { day, used: saved?.day === day ? saved.used : 0,
    stock: saved?.stock ?? {}, mastery: saved?.mastery ?? {} };
}

function work(profile, life, jobId, { fishingSpot = 'shore', option } = {}) {
  if (!Object.hasOwn(lifeJobs, jobId)) return null;
  if (life.used >= dailyLifeActions) return { notice: '今日三次生活額度已用完。台灣時間 05:00 補滿三次。' };
  const job = lifeJobs[jobId];
  const previousMastery = life.mastery[jobId] ?? 0;
  if (option && previousMastery < option.mastery) {
    return { notice: `需要${job.name}熟練度 ${option.mastery}，這次未扣額度。` };
  }
  const inputs = Object.entries(option?.inputs ?? (job.input ? { [job.input]: 1 } : {}));
  for (const [key, amount] of inputs) {
    if ((life.stock[key] ?? 0) < amount) {
      return { notice: `製作缺少 ${amount} ${ingredients[key].unit}${ingredients[key].name}，這次未扣額度。` };
    }
  }
  const fishing = jobId === 'fish' ? recordCatch(profile, life.day, fishingSpot, life.mastery.fish ?? 0) : undefined;
  if (jobId === 'fish' && !fishing?.journal) return fishing;

  const output = option?.output ?? job.output;
  const stock = { ...life.stock };
  for (const [key, amount] of inputs) stock[key] -= amount;
  if (output !== 'material') stock[output] = (stock[output] ?? 0) + 1;
  const advancedGathering = option && jobId === 'gather' ? (profile.advancedGathering ?? 0) + 1 : 0;
  const foundDust = advancedGathering > 0 && advancedGathering % 5 === 0;
  if (foundDust) stock.dust = (stock.dust ?? 0) + 1;
  const mastery = Math.min(previousMastery + 25, masteryLimit);
  const next = { ...life, stock, used: life.used + 1, mastery: { ...life.mastery, [jobId]: mastery } };
  const item = ingredients[output];
  const name = output === 'plant' ? `${seasonalPlant(life.day)}（${item.name}）` : item.name;
  const gain = mastery - previousMastery;
  const label = `${job.name}完成，取得 1 ${item.unit}${name}${gain ? `，熟練 +${gain}` : ''}${fishing ? `　${fishing.note}` : ''}${foundDust ? '　另找到 1 撮星砂' : ''}`;
  return change({ ...profile, life: next, ...(fishing && { fishing: fishing.journal }),
    ...(advancedGathering && { advancedGathering }), ...(output === 'material' && { materials: (profile.materials ?? 0) + 1 }),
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
  if (fishingSpot) return work(profile, life, 'fish', { fishingSpot });
  const advanced = advancedLifeAction.exec(action)?.[1];
  if (advanced) {
    const option = workshopJobs[advanced];
    return work(profile, life, option.job, { option });
  }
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
