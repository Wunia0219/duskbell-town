import { activeExpedition, change, commissionAvailable, prices, settleCommission } from './first-night.js';

const caseName = '一袋銀幣的兩種版本';
export const dailyInvestigations = 2;
export const confirmBlackMarket = 'case-black-market-confirm';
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
const blackMarketSeal = { event: 'purse-seal-rubbing', item: '青線封記拓片', source: '啵啵的櫃檯', destination: '黑市掮客' };
const blackMarketPay = ({ reward }) => Math.floor(reward * 176 / 100);
const inquiryPrefix = 'case-inquiry-';
const sealLeads = {
  rumor: { source: '酒館', label: '聽酒館傳聞 · 免費',
    text: '有人說，啵啵的封記出現在一張她沒簽過的賒帳單上。酒客對拓片是誰交出去的各有說法。' },
  testimony: { source: '油燈攤主', label: '詢問油燈攤主 · 查證 1 次',
    text: '「我看見你在酒館側門交了一張摺起來的紙給掮客。天太暗，我沒看清紙上畫了什麼。」' },
  evidence: { source: '掮客的收件單', label: '核對封存的收件單 · 查證 1 次',
    text: '守衛封存的收件單記著當晚在酒館側門收到封記拓片。圖樣末端少了一針，和啵啵帳簿上的封記吻合。' }
};
const defenseStatement = '原錢袋已還給啵啵。請向她核實歸還的日期，並把錢袋的下落與拓片交割分開查明。';

function sealTransfer(file) {
  if (file?.closedDay && file.blackMarket?.event === blackMarketSeal.event) return file.blackMarket;
}

function sameTransfer(record, transfer) {
  return record?.event === transfer.event && record.transferDay === transfer.day;
}

function sealProofsComplete(inquiry, transfer) {
  return sameTransfer(inquiry.testimony, transfer) && sameTransfer(inquiry.evidence, transfer);
}

export function investigationsUsed(profile, day) {
  return profile.investigations?.day === day ? profile.investigations.count : 0;
}

export function investigate(profile, day, update, label) {
  const used = investigationsUsed(profile, day);
  if (used >= dailyInvestigations) return { notice: '今日的深入查證額度已用完。台灣時間 05:00 更新。' };
  return change({ ...profile, investigations: { day, count: used + 1 }, ...update }, label);
}

function advanceSealInquiry(profile, step, day) {
  const file = profile.purseCase;
  const transfer = sealTransfer(file);
  if (!transfer) return { notice: '完成封記拓片的黑市交割後，才會有這份盤查案卷。' };
  const inquiry = file.sealInquiry ?? {};
  const record = updates => ({ purseCase: { ...file, sealInquiry: { ...inquiry, ...updates } } });
  const stamp = { day, event: transfer.event, transferDay: transfer.day };
  if (step === 'rumor') {
    if (sameTransfer(inquiry.rumor, transfer)) return { notice: '傳聞已記進案卷，可以重讀。' };
    const { source, text } = sealLeads.rumor;
    return change({ ...profile, ...record({ rumor: { ...stamp, source, text } }) }, '記下青線封記的酒館傳聞');
  }
  if (!sameTransfer(inquiry.rumor, transfer)) return { notice: '先聽酒館的傳聞，再追查這筆交割。' };
  if (step === 'testimony' || step === 'evidence') {
    const { source, text } = sealLeads[step];
    if (sameTransfer(inquiry[step], transfer)) return { notice: `已查證${source}，可以重讀。` };
    return investigate(profile, day, record({ [step]: { ...stamp, source, text } }), `青線封記盤查　查證${source}`);
  }
  if (step !== 'check' && step !== 'defense') return null;
  if (!sealProofsComplete(inquiry, transfer)) return { notice: '同一筆交割的證詞與物證都要核對齊全，才能發出通緝。' };
  const wanted = sameTransfer(inquiry.warrant, transfer);
  if (step === 'check') {
    if (wanted) return { notice: '這筆交割已有通緝紀錄。' };
    return change({ ...profile, ...record({ warrant: stamp }) }, '守衛核對證詞與物證，發出青線封記通緝');
  }
  if (!wanted) return { notice: '先交由守衛盤查。' };
  if (sameTransfer(inquiry.defense, transfer)) return { notice: '書面申辯已入卷。' };
  return change({ ...profile, ...record({ defense: { ...stamp, statement: defenseStatement } }) }, '提交青線封記案的書面申辯');
}

export function sealInquiryScene(profile, day) {
  const file = profile.purseCase;
  const transfer = sealTransfer(file);
  const lines = ['### 青線封記盤查'];
  const actions = [];
  if (!transfer) return { lines: [...lines, '查無這筆黑市交割的案卷。'], actions };

  const inquiry = file.sealInquiry ?? {};
  const left = dailyInvestigations - investigationsUsed(profile, day);
  const hasRumor = sameTransfer(inquiry.rumor, transfer);
  const ready = sealProofsComplete(inquiry, transfer);
  const wanted = ready && sameTransfer(inquiry.warrant, transfer);
  lines.push(`**拓片去向**　${transfer.day}，${transfer.item}從${transfer.source}交給了${transfer.destination}。`,
    `今日深入查證剩 ${left}/${dailyInvestigations} 次 · 台灣時間 05:00 恢復。`,
    hasRumor ? `**傳聞｜${inquiry.rumor.source}**　${inquiry.rumor.text}` : '**傳聞**　待到酒館打聽。');
  if (!hasRumor) actions.push([`${inquiryPrefix}rumor`, sealLeads.rumor.label]);

  for (const [step, category] of [['testimony', '證詞'], ['evidence', '物證']]) {
    const fact = inquiry[step];
    if (sameTransfer(fact, transfer)) lines.push(`**${category}｜${fact.source}**　${fact.text}`);
    else {
      lines.push(`**${category}**　待查證。`);
      if (hasRumor && left > 0) actions.push([`${inquiryPrefix}${step}`, sealLeads[step].label]);
    }
  }

  if (wanted) {
    if (sameTransfer(inquiry.defense, transfer)) {
      lines.push('**通緝 · 申辯已入卷**　等候裁決。', `**申辯**　${inquiry.defense.statement}`);
    } else {
      lines.push('**通緝 · 待申辯**　守衛核對了證詞與物證。申辯前不扣款。', `**書面申辯**　${defenseStatement}`);
      actions.push([`${inquiryPrefix}defense`, '提交書面申辯']);
    }
  } else if (hasRumor && ready) {
    lines.push('證詞與物證齊全。可請守衛核對，指向同一筆交割才會發出通緝。');
    actions.push([`${inquiryPrefix}check`, '請守衛核對證據']);
  } else {
    lines.push('**盤查 · 待查證**　守衛需要同一筆交割的證詞和物證。');
  }
  return { lines, actions };
}

export function advanceCase(profile, action, day, tariff = prices, confirmationDay) {
  if (profile?.stage !== 'complete') return null;
  if (activeExpedition(profile)) return { notice: '結束目前的王陵探索後才能查案。' };
  if (action.startsWith(inquiryPrefix)) return advanceSealInquiry(profile, action.slice(inquiryPrefix.length), day);
  const file = profile.purseCase;
  if (action === 'case-accept' && !file) {
    return change({ ...profile, purseCase: { acceptedDay: day } }, `接下「${caseName}」`);
  }
  if (!file) return { notice: '請先向啵啵接下尋袋委託。' };
  if (file.closedDay) return { notice: file.blackMarket ? '這件委託已從黑市結算，可以重讀案卷。' :
    '啵啵已經收回錢袋，你可以重讀案件紀錄。' };

  if (action === 'case-report' || action === confirmBlackMarket) {
    if (!file.witness || !file.evidence) return { notice: '證詞與物證都齊了才能交差。' };
    if (action === confirmBlackMarket) {
      if (confirmationDay !== day) return { notice: '請核對今天的黑市條件，再確認交付拓片。' };
      const purseCase = { ...file, closedDay: day, blackMarket: { ...blackMarketSeal, day } };
      return settleCommission({ ...profile, purseCase }, day, `「${caseName}」完成黑市交割，交出${blackMarketSeal.item}並歸還原錢袋`,
        { reward: blackMarketPay(tariff) });
    }
    return settleCommission({ ...profile, purseCase: { ...file, closedDay: day } }, day, `「${caseName}」交差`, tariff);
  }

  const leadId = action.slice('case-'.length);
  if (!Object.hasOwn(leads, leadId)) return null;
  const lead = leads[leadId];
  if (file[leadId]) return { notice: `已記下${lead.name}，可以直接重讀。` };
  return investigate(profile, day, { purseCase: { ...file, [leadId]: { day } } }, `查證　${lead.name}`);
}

export function residentScene(profile, day, tariff = prices, page = 'residents') {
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
    if (file.blackMarket) {
      const { day, item, source, destination } = file.blackMarket;
      lines.push(`**黑市交割 · ${day}**　${item}從${source}交給了${destination}。本案報酬已由黑市結清。`);
    }
    return { lines, actions: sealTransfer(file) ? [['seal-inquiry', '查看封記盤查']] : [] };
  }
  if (file.witness && file.evidence) {
    if (page === 'black-market') {
      const pay = blackMarketPay(tariff);
      return {
        lines: ['### 黑市委託 · 青線封記',
          '掮客把一張薄紙按在桌上。「錢袋還給啵啵。我買的是她袋口封記的拓片。」',
          `**報酬**　黑市實收 ${pay} 銀。直接向啵啵交差可領 ${tariff.reward} 銀。`,
          '**代價**　未經啵啵同意交出封記拓片，掮客便能仿用她的封記。物品與去向會記入私人案卷，證據齊全後可能被通緝。',
          '**交差**　原錢袋會還給啵啵，這件委託只發一次報酬。合法與黑市共用每日 1 次交差額度。',
          canReport ? '今日還可交差 1 次。返回案件可以改選直接歸還。' : '今日交差額度已用完，台灣時間 05:00 恢復。'],
        actions: canReport ? [[confirmBlackMarket, `確認交付拓片 · +${pay} 銀`]] : []
      };
    }
    lines.push('證詞與物證吻合。把錢袋帶回去交給啵啵。');
    const actions = [['black-market', '查看黑市委託']];
    if (canReport) actions.unshift(['case-report', `歸還錢袋並交差 · +${tariff.reward} 銀`]);
    else lines.push('今天已交差。證詞與物證會保留，05:00 後可再來歸還錢袋。');
    return { lines, actions };
  }
  if (!checksLeft) {
    lines.push('今天已用完深入查證額度，05:00 後可接著查。');
    return { lines, actions: [] };
  }
  const actions = Object.entries(leads).filter(([id]) => !file[id]).map(([id, lead]) => [`case-${id}`, lead.button]);
  return { lines, actions };
}
