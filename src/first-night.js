export const avatars = {
  cropped: '俐落短髮', braid: '單辮', bob: '及肩短髮',
  tied: '束髮', wavy: '長捲髮', straight: '長直髮'
};

export const masks = { plain: '素面', rabbit: '白兔面具', feather: '黑羽面具' };

export const origins = {
  farmer: { name: '農村青年', keepsake: '缺角木哨' },
  scholar: { name: '落魄學者', keepsake: '借書證' },
  mercenary: { name: '見習傭兵', keepsake: '削皮刀' },
  merchant: { name: '失敗商人', keepsake: '冬季冰塊收據' },
  wanderer: { name: '失憶旅人', keepsake: '寫著「別相信青蛙」的紙條' }
};

export const clues = {
  tracks: { label: '追腳印', text: '腳印停在一扇刻著紅心的側門前。' },
  gear: { label: '檢查齒輪', text: '齒輪背面的紅心印記對準了側門上的凹槽。' },
  witness: { label: '請守鐘人作證', text: '守鐘人說，鐘聲從紅心側門後方傳來。' }
};

export const prices = { entry: 6, reward: 30, bread: 4, torch: 3, material: 14 };
export const gearName = '銀兔齒輪';
export const dailyTrips = 2;

const dayFormat = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit'
});

export function gameDay(timestamp) {
  return dayFormat.format(timestamp - 5 * 60 * 60 * 1000);
}

export function tripsUsed(profile, day) {
  return profile.trips?.day === day ? profile.trips.count : 0;
}

export function activeExpedition(profile) {
  return profile?.expedition?.phase === 'ended' ? null : profile?.expedition;
}

export function change(profile, label, silver = 0) {
  return { profile, label, silver };
}

export function chargeDeparture(profile, day) {
  const used = tripsUsed(profile, day);
  if (used >= dailyTrips) return { notice: '今日的王陵趟次已用完。台灣時間 05:00 補滿兩趟。' };
  if (profile.balance < prices.entry) return { notice: '銀幣不足，無法支付入陵費。' };
  return { profile: {
    ...profile, trips: { day, count: used + 1 }, balance: profile.balance - prices.entry,
    experience: profile.experience + 18
  } };
}

export function advance(profile, action, value, day) {
  if (!profile) {
    const name = typeof value === 'string' ? value.trim() : '';
    if (action !== 'name') return null;
    if (!name || name.length > 24 || /[\p{Cc}\u2028\u2029]/u.test(name)) {
      return { notice: '旅人名字須為 1～24 個字元，並寫在同一行。' };
    }
    return change({ stage: 'avatar', name }, '記下旅人姓名');
  }

  const { stage } = profile;
  switch (action) {
    case 'avatar':
      if (stage !== 'avatar' || !Object.hasOwn(avatars, value)) return null;
      return change({ ...profile, avatar: value, stage: 'mask' }, '選擇頭像');
    case 'mask':
      if (stage !== 'mask' || !Object.hasOwn(masks, value)) return null;
      return change({ ...profile, mask: value, stage: 'origin' }, '選擇面具');
    case 'origin':
      if (stage !== 'origin' || !Object.hasOwn(origins, value)) return null;
      return change({ ...profile, origin: value, stage: 'enroll' }, '選擇出身');
    case 'enroll':
      if (stage !== 'enroll') return null;
      return change({
        ...profile, stage: 'bell', balance: 150, bread: 2, torch: 2, materials: 0, experience: 0,
        research: 0, catalog: [], tools: ['基礎工具'], lodging: '旅館（免費）',
        keepsake: origins[profile.origin].keepsake
      }, '領取新手物資', 150);
    case 'clue':
      if (stage !== 'bell' || !Object.hasOwn(clues, value)) return null;
      return change({ ...profile, clue: value, stage: 'ready' }, clues[value].label);
    case 'enter': {
      if (stage !== 'ready') return null;
      const departure = chargeDeparture(profile, day);
      if (departure.notice) return departure;
      return change({ ...departure.profile, stage: 'tomb', departureDay: day }, '紅心外廊入陵費', -prices.entry);
    }
    case 'clear':
      if (stage !== 'tomb') return null;
      return change({
        ...profile, stage: 'report', materials: profile.materials + 2,
        research: profile.research + 1, catalog: [...profile.catalog, gearName]
      }, '完成紅心外廊，取得材料 2 份並登錄圖鑑');
    case 'report':
      if (stage !== 'report') return null;
      if (profile.reportDay === day) return { notice: '今日的委託交差額度已用完。' };
      return change({
        ...profile, stage: 'complete', reportDay: day,
        balance: profile.balance + prices.reward, experience: profile.experience + 12
      }, '「消失的鐘聲」交差', prices.reward);
    case 'buy-bread':
    case 'buy-torch': {
      if (stage !== 'complete') return null;
      if (activeExpedition(profile)) return { notice: '回到城鎮後才能購買補給。' };
      const item = action === 'buy-bread' ? 'bread' : 'torch';
      const price = prices[item];
      if (profile.balance < price) return { notice: '銀幣不足，這筆交易未成交。' };
      return change({
        ...profile, [item]: profile[item] + 1, balance: profile.balance - price
      }, item === 'bread' ? '購買黑麥麵包 1 份' : '購買火把 1 份', -price);
    }
    case 'sell-one':
    case 'sell-all': {
      if (stage !== 'complete' || !profile.materials) return null;
      if (activeExpedition(profile)) return { notice: '回到城鎮後才能出售材料。' };
      const quantity = action === 'sell-one' ? 1 : profile.materials;
      const total = quantity * prices.material;
      return change({
        ...profile, materials: profile.materials - quantity, balance: profile.balance + total
      }, `出售普通材料 ${quantity} 份`, total);
    }
    default:
      return null;
  }
}
