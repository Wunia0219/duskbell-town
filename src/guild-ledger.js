import { activeExpedition, change } from './first-night.js';
import { advanceInquiry, assessFine, dailyInvestigations, investigate, investigationsUsed,
  inquiryScene, inquiryVerdict, sameIncident } from './inquiry.js';

const inquiryPrefix = 'guild-bribe-inquiry-';
export const confirmGuildBribe = 'guild-bribe-confirm';
export const withdrawGuildRequest = 'guild-bribe-correct';
const offer = { event: 'guild-register-bribe', target: '商會登記員', location: '商會櫃檯', witness: '隔桌核帳的商會司簿', silver: 8 };
const ledgerFinding = '補運登記簿上有葛魯的交貨人簽名，也留了劇院服裝師的收件欄。貨單、封條和收件紀錄可以逐筆對照。';
const details = {
  name: '商會行賄', incident: '起行賄',
  leads: {
    rumor: { source: '商會外的候客', label: '聽櫃檯外的傳聞 · 免費',
      text: '有人說櫃檯前出現了一封銀幣，想換優先閱簿。沒人說得準登記員是否收下。' },
    testimony: { source: '商會司簿的證詞', label: '詢問隔桌的商會司簿 · 查證 1 次',
      text: '「這位旅人請登記員先取出補運簿，並提出那筆銀幣。登記員把錢退了回去。」' },
    evidence: { source: '櫃檯的異常收件單', label: '核對封存的異常收件單 · 查證 1 次',
      text: '守衛封存的收件單記著調閱標的、提出的金額與未收款的註記，並附上原本的排隊序號。' }
  },
  defense: '我只想優先查看補運簿。請核對候客順序、收件單，以及登記員是否真的收下那筆錢。',
  finding: '提出行賄成立', reason: '證詞與異常收件單都記下這次優先請求。登記員沒有收錢，裁決處理的是提出行賄。'
};

export function canOpenGuildLedger(profile) {
  return Boolean(profile?.guildLedger || (profile?.honey?.cargo && profile.honey.slip));
}

export function guildLedgerActionUsesDay(action) {
  return action === confirmGuildBribe || action === `${inquiryPrefix}verdict`;
}

export function advanceGuildLedger(profile, action, day, tariff, confirmationDay, random = Math.random) {
  if (profile?.stage !== 'complete' || activeExpedition(profile)) return null;
  if (!canOpenGuildLedger(profile)) return { notice: '先核對葛魯的船運簿和劇院原單，才能申請閱簿。' };
  const file = profile.guildLedger ?? {};
  const update = changes => ({ guildLedger: { ...file, ...changes } });

  if (action === 'guild-ledger-read') {
    if (file.copy) return { notice: '補運簿抄本已留在案卷，可直接重讀。' };
    return investigate(profile, day, update({ copy: { day, method: 'registered' } }), '依登記順序查閱商會補運簿');
  }
  if (action === confirmGuildBribe) {
    if (file.copy || file.attempt) return { notice: '這次閱簿已有紀錄。' };
    if (confirmationDay !== day) return { notice: '確認卡已跨日，請重新核對出價和代價。' };
    if ((profile.balance ?? 0) < offer.silver) return { notice: `現金不足 ${offer.silver} 銀。仍可登記合法查閱。` };
    const roll = random();
    const outcome = roll < 1 / 3 ? 'accepted' : roll < 2 / 3 ? 'refused' : 'caught';
    const paid = outcome === 'accepted' ? offer.silver : 0;
    const attempt = { ...offer, day, outcome, paid };
    if (paid) {
      return change({ ...profile, ...update({ attempt, copy: { day, method: 'priority' } }), balance: profile.balance - paid },
        `商會登記員收受 ${paid} 銀，交付補運簿抄本`, -paid);
    }
    return change({ ...profile, ...update({ attempt }) }, outcome === 'caught'
      ? '司簿發現行賄請求，登記員退回銀幣' : '商會登記員拒收銀幣，按原順序辦理');
  }

  const incident = file.attempt;
  if (incident?.outcome !== 'caught') return { notice: '查無這次行賄的盤查紀錄。' };
  const inquiry = file.inquiry ?? {};
  if (action === withdrawGuildRequest) {
    if (!inquiryVerdict(inquiry, incident)) return { notice: '守衛裁決後才可撤回原先的優先請求。' };
    if (sameIncident(file.withdrawal, incident)) return { notice: '商會已記下這次撤回。' };
    const withdrawal = { day, event: incident.event, transferDay: incident.day };
    return change({ ...profile, ...update({ withdrawal }) }, '向商會撤回行賄時提出的優先請求');
  }
  if (action.startsWith(inquiryPrefix)) {
    return advanceInquiry(profile, action.slice(inquiryPrefix.length), day, tariff, confirmationDay, {
      incident, inquiry, details, update: next => update({ inquiry: next })
    });
  }
  return null;
}

export function guildLedgerScene(profile, day, tariff, page) {
  const lines = ['### 商會補運簿'];
  const actions = [];
  if (!canOpenGuildLedger(profile)) return { lines: [...lines, '先核對葛魯的船運簿和劇院原單，再來申請閱簿。'], actions };
  const file = profile.guildLedger ?? {};
  const incident = file.attempt;
  if (page === 'guild-bribe' && !file.copy && !incident) {
    const { fine } = assessFine(profile, tariff, true);
    lines.push(`**對象與金額**　向${offer.target}提出 ${offer.silver} 銀，要求比原登記順序更早查閱補運簿。`,
      `**收受、拒收、查獲各三分之一**　收受時才付 ${offer.silver} 銀並取得抄本。拒收時銀幣退回，仍需照原順序登記。`,
      `**查獲代價**　司簿會留下盤查紀錄，銀幣退回，也不給優先查閱。證詞與物證齊備並申辯後，裁決成立才罰當日合法委託報酬的 60%（今日 ${fine} 銀），最多扣現金。`,
      '每人只有一次出價機會。合法登記使用 1 次深入查證額度。');
    if (profile.balance >= offer.silver) actions.push([confirmGuildBribe, `確認提出 ${offer.silver} 銀`]);
    else lines.push(`目前現金不足 ${offer.silver} 銀。`);
    return { lines, actions };
  }

  if (page === 'guild-bribe-inquiry' && incident?.outcome === 'caught') {
    const opening = `**行賄紀錄**　${incident.day}在${incident.location}向${incident.target}提出 ${incident.silver} 銀，銀幣已退回。`;
    const scene = inquiryScene(profile, day, tariff, { incident, inquiry: file.inquiry ?? {}, details, prefix: inquiryPrefix, opening });
    if (scene.verdict && sameIncident(file.withdrawal, incident)) {
      scene.lines.push(`**補救完成 · ${file.withdrawal.day}**　商會登記了撤回。合法閱簿照原順序辦理。`);
    } else if (scene.verdict) {
      scene.lines.push('可免費回到櫃檯撤回優先請求。');
      scene.actions.push([withdrawGuildRequest, '撤回優先請求']);
    }
    return scene;
  }

  const left = dailyInvestigations - investigationsUsed(profile, day);
  if (file.copy) {
    lines.push(`**抄本 · ${file.copy.day}**　${file.copy.method === 'priority' ? '由登記員提前交付。' : '依登記順序取得。'}${ledgerFinding}`);
  } else {
    lines.push(`照原順序登記即可查閱今日的補運簿。今日深入查證剩 ${left}/${dailyInvestigations} 次。`);
    if (left > 0) actions.push(['guild-ledger-read', '合法登記查閱 · 查證 1 次']);
    if (!incident) actions.push(['guild-bribe', '查看行賄選項']);
  }
  if (incident?.outcome === 'refused') lines.push('登記員已拒收並退回銀幣。櫃檯按原順序辦理。');
  if (incident?.outcome === 'caught') actions.push(['guild-bribe-inquiry', '查看行賄盤查']);
  return { lines, actions };
}
