import { activeExpedition, change } from './first-night.js';
import { advanceInquiry, assessFine, dailyInvestigations, investigate, investigationsUsed,
  inquiryScene, inquiryVerdict, sameIncident } from './inquiry.js';
import { repairLantern } from './prop-room.js';

const inquiryPrefix = 'lantern-report-inquiry-';
export const confirmLanternLie = 'lantern-report-confirm';
export const correctLanternReport = 'lantern-report-remedy';
const subject = repairLantern.number + repairLantern.name;
const caughtChance = 1 / 3;
const claim = { event: 'theater-lantern-false-report', listener: '劇院道具師', location: '劇院交班櫃檯',
  witness: '在櫃檯核對交班簿的劇院司簿', statement: `${subject}已經修好，修繕師傅也驗過了。` };
const truth = `待修簿記著${subject}${repairLantern.condition}，目前還沒有驗收。`;
const details = {
  name: '燈籠不實回報', incident: '次不實回報',
  leads: {
    rumor: { source: '門廳的送貨人', label: '聽交班櫃檯的傳聞 · 免費',
      text: '有人聽見三號已經修好，也有人記得送修簿上還沒劃掉三號。門廳沒人看過工坊的實際紀錄。' },
    testimony: { source: '劇院司簿的證詞', label: '詢問在場的劇院司簿 · 查證 1 次',
      text: `「我在櫃檯聽見旅人對道具師說『${claim.statement}』。修繕師傅當天沒有來交還三號。」` },
    evidence: { source: '待修簿與工坊回條', label: '比對待修簿與工坊回條 · 查證 1 次',
      text: `待修簿仍列${subject}待修。工坊回條註明當天只收件，驗收一欄是空的。交班簿另記下這次說法的日期。` }
  },
  defense: '請對照我回報的時段、待修簿和工坊回條，確認當時是否真的已經驗收。',
  finding: '不實回報成立', reason: '司簿的證詞與兩份紀錄相符，當時三號只有送修紀錄，沒有驗收。'
};

export function canOpenLanternReport(profile) {
  return Boolean(profile?.lanternReport || profile?.propRoom?.note);
}

export function lanternReportActionUsesDay(action) {
  return action === confirmLanternLie || action === `${inquiryPrefix}verdict`;
}

export function advanceLanternReport(profile, action, day, tariff, confirmationDay, random = Math.random) {
  if (profile?.stage !== 'complete' || activeExpedition(profile)) return null;
  if (!canOpenLanternReport(profile)) return { notice: '先在劇院道具庫取得待修簿抄錄，才能回報三號燈籠。' };
  const file = profile.lanternReport ?? {};
  const update = changes => ({ lanternReport: { ...file, ...changes } });

  if (action === 'lantern-report-truth') {
    if (file.report) return { notice: '三號燈籠的回報已留在交班簿。' };
    return investigate(profile, day, update({ report: { day, route: 'truth', status: 'waiting-for-repair' } }),
      '和道具師核對待修簿，如實登記三號燈籠待修');
  }
  if (action === confirmLanternLie) {
    if (file.report || file.attempt) return { notice: '這次燈籠回報已有紀錄。' };
    if (confirmationDay !== day) return { notice: '確認卡已跨日，請重新核對說法和代價。' };
    const exposed = random() < caughtChance;
    const attempt = { ...claim, day, exposed };
    return change({ ...profile, ...update({ attempt, ...(!exposed && { report: { day, route: 'lie', status: 'claimed-repaired' } }) }) },
      exposed ? '謊稱三號燈籠已驗收，被當場拆穿' : '謊稱三號燈籠已驗收，道具師先登記口頭回報');
  }

  const incident = file.attempt;
  if (!incident?.exposed) return { notice: '查無這次不實回報的盤查紀錄。' };
  const inquiry = file.inquiry ?? {};
  if (action === correctLanternReport) {
    if (!inquiryVerdict(inquiry, incident)) return { notice: '守衛裁決後才可向道具師更正原先的說法。' };
    if (sameIncident(file.correction, incident)) return { notice: '道具師已登記這次更正。' };
    const correction = { day, event: incident.event, transferDay: incident.day, statement: truth };
    const report = file.report ?? { day, route: 'correction', status: 'waiting-for-repair' };
    return change({ ...profile, ...update({ correction, report }) }, '向道具師更正說法，確認三號燈籠仍待修');
  }
  if (action.startsWith(inquiryPrefix)) {
    return advanceInquiry(profile, action.slice(inquiryPrefix.length), day, tariff, confirmationDay, {
      incident, inquiry, details, update: next => update({ inquiry: next })
    });
  }
  return null;
}

export function lanternReportScene(profile, day, tariff, page) {
  const lines = ['### 三號燈籠回報'];
  const actions = [];
  if (!canOpenLanternReport(profile)) return { lines: [...lines, '先到道具庫抄錄待修簿。'], actions };
  const file = profile.lanternReport ?? {};
  const incident = file.attempt;
  if (page === 'lantern-report-lie' && !file.report && !incident) {
    const { fine } = assessFine(profile, tariff, true);
    lines.push(`**對象**　${claim.location}的${claim.listener}。`, `**你的說法**　「${claim.statement}」`,
      '**被拆穿的代價**　有三分之一機會被司簿當場拆穿。道具師會拒收這句回報，並留下盤查紀錄。未被拆穿時，道具師會先登記口頭回報，省下 1 次深入查證。',
      `證詞與物證核對齊全後才會通緝。完成申辯且裁決成立才扣罰款，按裁決日合法委託報酬的 60% 計（今日 ${fine} 銀），最多扣現金。裁決後可免費更正說法。`,
      `也可返回如實說明「${truth}」並和道具師核對，使用 1 次深入查證額度。`);
    actions.push([confirmLanternLie, '確認謊稱燈籠已驗收']);
    return { lines, actions };
  }

  if (page === 'lantern-report-inquiry' && incident?.exposed) {
    const opening = `**不實回報紀錄**　${incident.day}對${incident.listener}說「${incident.statement}」司簿當場拆穿。`;
    const scene = inquiryScene(profile, day, tariff, { incident, inquiry: file.inquiry ?? {}, details, prefix: inquiryPrefix, opening });
    if (scene.verdict && sameIncident(file.correction, incident)) {
      scene.lines.push(`**補救完成 · ${file.correction.day}**　道具師已登記更正。「${file.correction.statement}」`);
    } else if (scene.verdict) {
      scene.lines.push(`可免費向道具師更正「${truth}」`);
      scene.actions.push([correctLanternReport, '向道具師更正回報']);
    }
    return scene;
  }

  if (file.report) {
    const result = file.report.status === 'claimed-repaired' ? '道具師先按口頭說法登記為已驗收。' : `${subject}仍待修。`;
    lines.push(`**交班簿 · ${file.report.day}**　${result}`);
  } else {
    const left = dailyInvestigations - investigationsUsed(profile, day);
    lines.push(`道具師翻開交班簿，問三號燈籠修好了沒。今日深入查證剩 ${left}/${dailyInvestigations} 次。`);
    if (left > 0) actions.push(['lantern-report-truth', '如實說明仍待修 · 查證 1 次']);
    if (!incident) actions.push(['lantern-report-lie', '查看說謊選項']);
  }
  if (incident?.exposed) {
    lines.push(sameIncident(file.correction, incident) ? '**先前的說法已更正。**' : '**原說法被拆穿**　司簿已把這段話留在案卷。');
    actions.push(['lantern-report-inquiry', '查看不實回報盤查']);
  }
  return { lines, actions };
}
