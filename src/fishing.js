const weatherCycle = ['晴天', '細雨', '河霧', '倒懸潮'];
const spots = {
  shore: { name: '雲岸淺灘', mastery: 0, fish: ['雲岸小魚', '雲鱗鯽', '白尾魚', '銅背鯉', '青腹魚'] },
  reeds: { name: '雨中蘆灣', mastery: 100, weather: '細雨',
    fish: ['雨紋鯉', '蘆尖魚', '珠鱗魚', '雨尾鯰', '銀背泥鰍'] },
  mist: { name: '霧中舊碼頭', mastery: 200, weather: '河霧',
    fish: ['霧帶魚', '灰帆魚', '空鈴魚', '絨鬚鯰', '露背鱸'] },
  quay: { name: '向陽深渠', mastery: 300, weather: '晴天',
    fish: ['日紋鱸', '赭底魚', '金鬚鯉', '橙鰭鯛', '石影鯰'] },
  falls: { name: '倒潮水口', mastery: 500, weather: '倒懸潮',
    fish: ['倒游鱒', '垂星魚', '雲瀑鱸', '長帆魚', '鐘舌魚'] }
};

export const returnFishingFloat = 'life-fish-return-float';
export const fishingLocationAction = /^life-fish-([a-z]+)$/;
const floatName = '紅線浮標';

export function fishingWeather(day) {
  const days = Date.parse(day) / 86_400_000;
  return weatherCycle[((days % weatherCycle.length) + weatherCycle.length) % weatherCycle.length];
}

export function recordCatch(profile, day, key, mastery) {
  if (!Object.hasOwn(spots, key)) return null;
  const spot = spots[key];
  if (mastery < spot.mastery) return { notice: `${spot.name}需要釣魚熟練度 ${spot.mastery}。這次未扣生活額度。` };
  if (spot.weather && fishingWeather(day) !== spot.weather) {
    return { notice: `${spot.name}在${spot.weather}時才適合下竿。這次未扣生活額度。` };
  }
  const journal = profile.fishing ?? {};
  const counts = journal.counts ?? {};
  const visits = spot.fish.reduce((sum, species) => sum + (counts[species] ?? 0), 0);
  const species = spot.fish[visits % spot.fish.length];
  const found = key === 'mist' && visits === 2 && !journal.float;
  return {
    journal: { ...journal, counts: { ...counts, [species]: (counts[species] ?? 0) + 1 },
      ...(found && { float: { foundDay: day } }) },
    note: `魚種 ${species}${counts[species] ? '' : '（新登錄）'}${found ? `，並撈起船夫的${floatName}` : ''}`
  };
}

export function fishingScene(profile, day, left) {
  const weather = fishingWeather(day);
  const mastery = profile.life?.mastery?.fish ?? 0;
  const { counts = {}, float } = profile.fishing ?? {};
  const size = Object.keys(counts).length;
  const total = Object.values(spots).reduce((sum, spot) => sum + spot.fish.length, 0);
  const lines = [`### 雲岸魚種圖鑑 · ${size}/${total}`,
    `今日釣況　${weather}　｜　生活剩 ${left} 次　｜　釣魚熟練度 ${mastery}`,
    '魚種會記在圖鑑，魚獲仍可拿去市集出售。'];
  const actions = [];
  for (const [key, spot] of Object.entries(spots)) {
    const known = spot.fish.filter(species => counts[species]);
    const requirements = [spot.mastery && `熟練 ${spot.mastery}`, spot.weather].filter(Boolean).join(' · ');
    lines.push(`**${spot.name} · ${known.length}/${spot.fish.length}**　${known.join('、') || '尚無登錄'}${requirements ? `（${requirements}）` : ''}`);
    if (left > 0 && mastery >= spot.mastery && (!spot.weather || weather === spot.weather)) {
      actions.push([`life-fish-${key}`, `到${spot.name}釣魚`]);
    }
  }
  if (float) {
    lines.push(float.returnedDay ? `**失物**　${floatName}已在 ${float.returnedDay} 交還船夫。` :
      `**失物**　你從霧中舊碼頭撈起船夫的${floatName}，可以免費交還。`);
    if (!float.returnedDay) actions.push([returnFishingFloat, `交還${floatName}`]);
  }
  return { lines, actions };
}
