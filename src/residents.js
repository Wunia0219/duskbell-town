import { activeExpedition, change, commissionAvailable, prices, settleCommission } from './first-night.js';
import { advanceInquiry, assessFine, dailyInvestigations, investigate, investigationsUsed,
  inquiryScene, inquiryVerdict, sameIncident } from './inquiry.js';
import { ticketSentenceBlackMarketNotice } from './ticket-order.js';

export { dailyInvestigations, investigate, investigationsUsed };

const caseName = '一袋銀幣的兩種版本';
export const confirmBlackMarket = 'case-black-market-confirm';
export const confirmPurseTheft = 'case-theft-confirm';
export const confirmSealVerdict = 'case-inquiry-verdict';
export const recoverSeal = 'case-remedy-recover';
export const returnSeal = 'case-remedy-return';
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
const purseTheft = { event: 'green-purse-theft', item: '青線錢袋', owner: '啵啵', source: '啵啵的櫃檯底下',
  destination: '旅人代管', location: '啵啵的雜貨店', witnessScope: '櫃檯旁歸還麻繩的船夫' };
const blackMarketPay = ({ reward }) => Math.floor(reward * 176 / 100);
const inquiryPrefix = 'case-inquiry-';
const inquiries = {
  [blackMarketSeal.event]: {
    name: '青線封記', incident: '筆交割', item: '拓片',
    leads: {
      rumor: { source: '酒館', label: '聽酒館傳聞 · 免費',
        text: '有人說，啵啵的封記出現在一張她沒簽過的賒帳單上。酒客對拓片是誰交出去的各有說法。' },
      testimony: { source: '油燈攤主', label: '詢問油燈攤主 · 查證 1 次',
        text: '「我看見你在酒館側門交了一張摺起來的紙給掮客。天太暗，我沒看清紙上畫了什麼。」' },
      evidence: { source: '掮客的收件單', label: '核對封存的收件單 · 查證 1 次',
        text: '守衛封存的收件單記著當晚在酒館側門收到封記拓片。圖樣末端少了一針，和啵啵帳簿上的封記吻合。' }
    },
    defense: '原錢袋已還給啵啵。請向她核實歸還的日期，並把錢袋的下落與拓片交割分開查明。',
    finding: '拓片交割成立', reason: '啵啵確認收回錢袋。守衛依攤主的目擊和收件單，認定封記拓片被交給掮客。'
  },
  [purseTheft.event]: {
    name: '青線錢袋失竊', incident: '起失竊', item: '錢袋',
    leads: {
      rumor: { source: '酒館', label: '聽錢袋失竊傳聞 · 免費',
        text: '有人說看到一個青線袋被帶出店，卻沒人能說清啵啵是否同意。' },
      testimony: { source: '船夫的失竊證詞', label: '問船夫看見誰帶走錢袋 · 查證 1 次',
        text: '「我在還麻繩時，看到你從櫃檯底下拿出青線袋。啵啵追到門口，喊那袋錢是她的。」' },
      evidence: { source: '守衛的封記核對單', label: '請守衛核對持有的錢袋 · 查證 1 次',
        text: '你把袋子交給守衛查驗。袋口封記和啵啵的帳簿吻合，當日也沒有借領紀錄。守衛抄下封記，把原袋留給你代管。' }
    },
    defense: '錢袋原本卡在櫃檯底下。我已交給守衛核對封記，請把找到錢袋和帶離店面分開查明。',
    finding: '錢袋失竊成立', reason: '守衛核對船夫的目擊與封記核對單，確認帶走的是啵啵的原錢袋。'
  }
};

function sealTransfer(file) {
  if (file?.closedDay && file.blackMarket?.event === blackMarketSeal.event) return file.blackMarket;
}

function inquiryTransfer(file) {
  return file?.theft?.event === purseTheft.event ? file.theft : sealTransfer(file);
}

function sealVerdict(file, transfer) {
  return inquiryVerdict(file.sealInquiry, transfer);
}

function sealRemedy(file, transfer) {
  const remedy = file.sealInquiry?.remedy;
  const recovered = sameIncident(remedy?.recovered, transfer) ? remedy.recovered : undefined;
  const hasCustody = recovered || transfer.event === purseTheft.event;
  const returned = hasCustody && sameIncident(remedy?.returned, transfer) ? remedy.returned : undefined;
  return { recovered, returned };
}

export function purseSocialFacts(profile) {
  const file = profile?.purseCase;
  if (!file?.closedDay || file.theft) return {};
  if (!file.blackMarket) return { legalReturn: file.closedDay };
  const transfer = sealTransfer(file);
  const verdict = sealVerdict(file, transfer);
  if (!verdict) return {};
  return { verdict, returned: sealRemedy(file, transfer).returned };
}

function advancePurseRemedy(profile, action, day) {
  const file = profile.purseCase;
  const transfer = inquiryTransfer(file);
  if (!transfer || !sealVerdict(file, transfer)) return { notice: '守衛裁決後才可辦理補救。' };
  const stolen = transfer.event === purseTheft.event;
  const { item } = inquiries[transfer.event];
  const { recovered, returned } = sealRemedy(file, transfer);
  if (returned) return { notice: `啵啵已收回${item}。` };
  const stamp = { day, event: transfer.event, transferDay: transfer.day };
  let remedy;
  let label;
  if (action === recoverSeal) {
    if (stolen || recovered) return { notice: `${item}已由你代管，可回訪啵啵交還。` };
    remedy = { recovered: { ...stamp, from: transfer.destination, to: '旅人代管' } };
    label = '向掮客取回青線封記拓片';
  } else {
    if (!stolen && !recovered) return { notice: '先向掮客取回原拓片，再交還啵啵。' };
    remedy = { ...(recovered && { recovered }), returned: { ...stamp, from: recovered?.to ?? transfer.destination, to: '啵啵' } };
    label = `將原${item}交還啵啵，完成補救`;
  }
  const purseCase = { ...file, ...(stolen && { closedDay: day }), sealInquiry: { ...file.sealInquiry, remedy } };
  return change({ ...profile, purseCase }, label);
}

function advancePurseInquiry(profile, action, day, tariff, confirmationDay) {
  const file = profile.purseCase;
  const transfer = inquiryTransfer(file);
  if (!transfer) return { notice: '黑市交割或錢袋失竊發生後，才會有這份盤查案卷。' };
  return advanceInquiry(profile, action.slice(inquiryPrefix.length), day, tariff, confirmationDay, {
    incident: transfer, inquiry: file.sealInquiry ?? {}, details: inquiries[transfer.event],
    update: sealInquiry => ({ purseCase: { ...file, sealInquiry } })
  });
}

export function purseInquiryScene(profile, day, tariff = prices) {
  const file = profile.purseCase;
  const transfer = inquiryTransfer(file);
  if (!transfer) return { lines: ['### 錢袋案盤查', '查無這份盤查案卷。'], actions: [] };

  const details = inquiries[transfer.event];
  const stolen = transfer.event === purseTheft.event;
  const opening = stolen ? `**錢袋去向**　${transfer.day} 從${transfer.source}帶走${transfer.item}。${file.closedDay ? '原袋已交還啵啵。' : '目前由你代管。'}` :
    `**拓片去向**　${transfer.day}，${transfer.item}從${transfer.source}交給了${transfer.destination}。`;
  const { lines, actions, verdict } = inquiryScene(profile, day, tariff, {
    incident: transfer, inquiry: file.sealInquiry ?? {}, details, prefix: inquiryPrefix, opening
  });
  if (verdict) {
    const { recovered, returned } = sealRemedy(file, transfer);
    if (recovered || stolen) {
      if (recovered) lines.push(`**取回拓片 · ${recovered.day}**　從${recovered.from}取回，由你代管。`);
      if (returned) lines.push(`**補救完成 · ${returned.day}**　原${details.item}已交還${returned.to}。`);
      else lines.push(`原${details.item}目前由你代管，回訪啵啵時可交還給她。`);
    } else {
      lines.push('**拓片現況**　原拓片仍在掮客手上。對方願意交回，可免費取回。');
      actions.push([recoverSeal, '取回原拓片 · 免費']);
    }
    actions.push(['purse-revisit', '回訪啵啵']);
  }
  return { lines, actions };
}

export function purseRevisitScene(profile) {
  const lines = ['### 回訪啵啵'];
  const actions = [];
  const file = profile.purseCase;
  if (file?.theft) {
    const transfer = inquiryTransfer(file);
    const verdict = sealVerdict(file, transfer);
    if (!verdict) return { lines: [...lines, '啵啵等著守衛查清錢袋的下落。'], actions };
    const { returned } = sealRemedy(file, transfer);
    lines.push(returned ? '啵啵點了點封記，把錢袋放回抽屜。「這次我當面收到了。」' :
      '啵啵把帳簿攤開。「袋口是我打的結。把原袋還給我，我會在這裡寫明已收回。」');
    if (!returned) actions.push([returnSeal, '把原錢袋交還啵啵']);
    actions.push(['seal-inquiry', '查看錢袋去向']);
    return { lines, actions };
  }
  if (!file?.closedDay) return { lines: [...lines, '啵啵還在等錢袋案的消息。'], actions };
  if (!file.blackMarket) {
    return { lines: [...lines, '啵啵拉開抽屜。「多虧你把錢袋送回來。隔板我也釘牢了，還是把錢放抽屜安心些。」'], actions };
  }
  const transfer = sealTransfer(file);
  const verdict = sealVerdict(file, transfer);
  if (!verdict) return { lines: [...lines, '啵啵收起帳簿。「等守衛把拓片的事查完，再來找我吧。」'], actions };

  const { recovered, returned } = sealRemedy(file, transfer);
  if (verdict.outcome === 'upheld') {
    lines.push(returned ? '啵啵把拓片鎖進抽屜。「私下交出封記的事，我還記得。今天這張紙是你帶回來的，我也記得。」' :
      '啵啵把舊封記從袋口拆下來。「守衛跟我說了交割的事。我先換個封記，那張拓片也得收回來。」');
  } else {
    lines.push(returned ? '啵啵把拓片夾進帳末。「守衛沒能查清當晚的事。今天你把這張紙送回來，我可以記得清清楚楚。」' :
      '啵啵闔上帳簿。「守衛說證據不足，酒館那幾句我也不信。那張拓片，我還是想收回來。」');
  }
  if (recovered && !returned) actions.push([returnSeal, '把原拓片交還啵啵']);
  actions.push(['seal-inquiry', '查看拓片去向']);
  return { lines, actions };
}

export function advanceCase(profile, action, day, tariff = prices, confirmationDay) {
  if (profile?.stage !== 'complete') return null;
  if (activeExpedition(profile)) return { notice: '結束目前的王陵探索後才能查案。' };
  if (action === recoverSeal || action === returnSeal) return advancePurseRemedy(profile, action, day);
  if (action.startsWith(inquiryPrefix)) return advancePurseInquiry(profile, action, day, tariff, confirmationDay);
  const file = profile.purseCase;
  if (action === 'case-accept' && (!file || file.withdrawnDay)) {
    const purseCase = { ...file, acceptedDay: day };
    delete purseCase.withdrawnDay;
    return change({ ...profile, purseCase }, `接下「${caseName}」`);
  }
  if (!file || file.withdrawnDay) return { notice: '請先向啵啵接下尋袋委託。' };
  if (file.closedDay) return { notice: file.blackMarket ? '這件委託已從黑市結算，可以重讀案卷。' :
    '啵啵已經收回錢袋，你可以重讀案件紀錄。' };
  if (file.theft) return { notice: '錢袋已被擅自帶走，請從失竊案卷繼續查證與交還。' };
  if (action === 'case-withdraw') {
    if (!(file.acceptedDay < day)) return { notice: '跨日後可免費放棄尚未交差的尋袋委託。' };
    return change({ ...profile, purseCase: { ...file, withdrawnDay: day } }, '免費放棄尋袋委託，保留已查證線索');
  }

  if (action === confirmPurseTheft) {
    if (!file.witness || !file.evidence) return { notice: '先查清錢袋的位置和歸屬。' };
    if (confirmationDay !== day) return { notice: '確認卡已跨日。請重新核對偷竊的代價。' };
    return change({ ...profile, purseCase: { ...file, theft: { ...purseTheft, day } } }, '擅自帶走啵啵的青線錢袋');
  }

  if (action === 'case-report' || action === confirmBlackMarket) {
    if (!file.witness || !file.evidence) return { notice: '證詞與物證都齊了才能交差。' };
    if (action === confirmBlackMarket) {
      const pause = ticketSentenceBlackMarketNotice(profile, day);
      if (pause) return { notice: pause };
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
  if (!file || file.withdrawnDay) {
    if (file?.withdrawnDay) lines.push('上次委託已放棄。再次接案可以沿用原本的查證紀錄。');
    lines.push(`啵啵想找回她的錢袋。核對證詞和物證後，交差可領 ${tariff.reward} 銀。`);
    return { lines, actions: [['case-accept', '接下尋袋委託']] };
  }

  lines.push(file.witness ? `**證詞｜${leads.witness.name}**　${leads.witness.text}` : '證詞　待訪問船夫',
    file.evidence ? `**物證｜${leads.evidence.name}**　${leads.evidence.text}` : '物證　待檢查櫃檯');
  if (file.theft) {
    const transfer = inquiryTransfer(file);
    lines.push(file.closedDay ? '**已結案**　啵啵已收回原錢袋。' : '**錢袋失竊**　這件委託須從失竊案卷接續辦理。');
    const actions = [['seal-inquiry', '查看失竊盤查']];
    if (sealVerdict(file, transfer)) actions.push(['purse-revisit', '回訪啵啵']);
    return { lines, actions };
  }
  if (file.closedDay) {
    lines.push(`**已結案**　${resolution}`);
    if (file.blackMarket) {
      const { day, item, source, destination } = file.blackMarket;
      lines.push(`**黑市交割 · ${day}**　${item}從${source}交給了${destination}。本案報酬已由黑市結清。`);
    }
    const transfer = sealTransfer(file);
    const actions = transfer ? [['seal-inquiry', '查看封記盤查']] : [];
    if (!file.blackMarket || sealVerdict(file, transfer)) actions.push(['purse-revisit', '回訪啵啵']);
    return { lines, actions };
  }
  const canWithdraw = file.acceptedDay < day;
  const withdrawal = ['case-withdraw', '免費放棄尋袋委託'];
  if (file.witness && file.evidence) {
    if (page === 'purse-theft') {
      const { fine } = assessFine(profile, tariff, true);
      return {
        lines: ['### 擅取青線錢袋',
          '青線錢袋卡在櫃檯下方。船夫還在店裡，能看見你是否把錢袋帶走。',
          '**代價**　帶走的是啵啵的事件物品，錢袋會記入私人案卷，袋內銀幣會隨原袋交還。擅取後，本案改走失竊盤查和交還，原委託的報酬不再發放。',
          `證詞與物證齊全才會通緝。申辯前不扣款。裁決成立時，罰款按當日合法報酬的 60% 計（今日為 ${fine} 銀），最多扣現金餘額。`,
          '裁決後可免費交還原錢袋。若要照原委託合法歸還，請返回案件。'],
        actions: [[confirmPurseTheft, '確認擅取錢袋']]
      };
    }
    if (page === 'black-market') {
      const pause = ticketSentenceBlackMarketNotice(profile, day);
      if (pause) return { lines: ['### 黑市委託 · 青線封記', pause, '回到案件後可直接向啵啵歸還錢袋。'], actions: [] };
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
    const actions = [['black-market', '查看黑市委託'], ['purse-theft', '查看偷竊選項']];
    if (canReport) actions.unshift(['case-report', `歸還錢袋並交差 · +${tariff.reward} 銀`]);
    else lines.push('今天已交差。證詞與物證會保留，05:00 後可再來歸還錢袋。');
    if (canWithdraw) actions.push(withdrawal);
    return { lines, actions };
  }
  if (!checksLeft) {
    lines.push('今天已用完深入查證額度，05:00 後可接著查。');
    return { lines, actions: canWithdraw ? [withdrawal] : [] };
  }
  const actions = Object.entries(leads).filter(([id]) => !file[id]).map(([id, lead]) => [`case-${id}`, lead.button]);
  if (canWithdraw) actions.push(withdrawal);
  return { lines, actions };
}
