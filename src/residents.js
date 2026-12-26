import { activeExpedition, change, commissionAvailable, prices, settleCommission } from './first-night.js';

const caseName = '一袋銀幣的兩種版本';
export const dailyInvestigations = 2;
const rumor = '酒館傳說，啵啵的店昨晚少了十袋銀幣。啵啵說，她只找不到一袋。';
const leads = {
  witness: {
    name: '船夫的證詞', button: '問船夫證詞',
    text: '船夫來買麻繩時，親眼看見啵啵把一袋錢放在櫃檯的活動隔板上。隔板一直有些鬆。'
  },
  evidence: {
    name: '青線錢袋', button: '檢查櫃檯物證',
    text: '隔板歪了，錢袋卡在櫃檯底下。袋口的青線和帳本記的封記相符，帳上只有這一袋。'
  }
};
const resolution = '錢袋從鬆動的隔板滑進櫃底。啵啵核對封記後收回錢袋，也去酒館更正了十袋的傳聞。';

export function investigationsUsed(profile, day) {
  return profile.investigations?.day === day ? profile.investigations.count : 0;
}

export function investigate(profile, day, update, label) {
  const used = investigationsUsed(profile, day);
  if (used >= dailyInvestigations) return { notice: '今日的深入查證額度已用完。台灣時間 05:00 更新。' };
  return change({ ...profile, investigations: { day, count: used + 1 }, ...update }, label);
}

export function advanceCase(profile, action, day, tariff = prices) {
  if (profile?.stage !== 'complete') return null;
  if (activeExpedition(profile)) return { notice: '結束目前的王陵探索後才能查案。' };
  const file = profile.purseCase;
  if (action === 'case-accept' && !file) {
    return change({ ...profile, purseCase: { acceptedDay: day } }, `接下「${caseName}」`);
  }
  if (!file) return { notice: '請先向啵啵接下尋袋委託。' };
  if (file.closedDay) return { notice: '啵啵已經收回錢袋，你可以重讀案件紀錄。' };

  if (action === 'case-report') {
    if (!file.witness || !file.evidence) return { notice: '證詞與物證都齊了才能交差。' };
    return settleCommission({ ...profile, purseCase: { ...file, closedDay: day } }, day, `「${caseName}」交差`, tariff);
  }

  const leadId = action.slice('case-'.length);
  if (!Object.hasOwn(leads, leadId)) return null;
  const lead = leads[leadId];
  if (file[leadId]) return { notice: `已記下${lead.name}，可以直接重讀。` };
  return investigate(profile, day, { purseCase: { ...file, [leadId]: { day } } }, `查證　${lead.name}`);
}

export function residentScene(profile, day, tariff = prices) {
  const file = profile.purseCase;
  const checksLeft = dailyInvestigations - investigationsUsed(profile, day);
  const canReport = commissionAvailable(profile, day);
  const lines = ['### 居民與案件',
    `今日深入查證剩 ${checksLeft}/${dailyInvestigations} 次　｜　交差剩 ${canReport ? 1 : 0}/1 次`,
    '-# 台灣時間 05:00 恢復額度', '**酒館傳聞**', rumor, `**${caseName}**`];
  if (!file) {
    lines.push(`啵啵想找回她的錢袋。核對證詞和物證後，交差可領 ${tariff.reward} 銀。`);
    return { lines, actions: [['case-accept', '接下尋袋委託']] };
  }

  lines.push(file.witness ? `**證詞｜${leads.witness.name}**　${leads.witness.text}` : '證詞　待訪問船夫',
    file.evidence ? `**物證｜${leads.evidence.name}**　${leads.evidence.text}` : '物證　待檢查櫃檯');
  if (file.closedDay) {
    lines.push(`**已結案**　${resolution}`);
    return { lines, actions: [] };
  }
  if (file.witness && file.evidence) {
    lines.push('證詞與物證吻合。把錢袋帶回去交給啵啵。');
    if (canReport) return { lines, actions: [['case-report', `歸還錢袋並交差 · +${tariff.reward} 銀`]] };
    lines.push('今天已交差。證詞與物證會保留，05:00 後可再來歸還錢袋。');
    return { lines, actions: [] };
  }
  if (!checksLeft) {
    lines.push('今天已用完深入查證額度，05:00 後可接著查。');
    return { lines, actions: [] };
  }
  const actions = Object.entries(leads).filter(([id]) => !file[id]).map(([id, lead]) => [`case-${id}`, lead.button]);
  return { lines, actions };
}
