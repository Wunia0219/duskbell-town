import { change } from './first-night.js';

export const dailyInvestigations = 2;

export function investigationsUsed(profile, day) {
  return profile.investigations?.day === day ? profile.investigations.count : 0;
}

export function investigate(profile, day, update, label) {
  const used = investigationsUsed(profile, day);
  if (used >= dailyInvestigations) return { notice: '今日的深入查證額度已用完。台灣時間 05:00 更新。' };
  return change({ ...profile, investigations: { day, count: used + 1 }, ...update }, label);
}

export function sameIncident(record, incident) {
  return record?.event === incident.event && record.transferDay === incident.day;
}

export function inquiryVerdict(inquiry, incident) {
  if (incident && sameIncident(inquiry?.verdict, incident)) return inquiry.verdict;
}

function proofMatches(record, incident, lead) {
  return sameIncident(record, incident) && record.source === lead.source;
}

function hasWitnessAccount(inquiry, incident, details) {
  return details.disputedWitness && proofMatches(inquiry.witnessAccount, incident, details.disputedWitness);
}

function hasVoluntaryReport(inquiry, incident, details) {
  return details.voluntaryReport && proofMatches(inquiry.witnessReport, incident, details.voluntaryReport);
}

function witnessComparison(inquiry, incident, details) {
  const comparison = inquiry.witnessComparison;
  if (hasWitnessAccount(inquiry, incident, details) && proofMatches(comparison, incident, details.disputedWitness) &&
      comparison.evidenceSource === details.leads.evidence.source) return comparison;
}

function proofsComplete(inquiry, incident, details) {
  const hasTestimony = proofMatches(inquiry.testimony, incident, details.leads.testimony) ||
    hasVoluntaryReport(inquiry, incident, details);
  return hasTestimony && proofMatches(inquiry.evidence, incident, details.leads.evidence) &&
    (!details.disputedWitness || Boolean(witnessComparison(inquiry, incident, details)));
}

function inquiryHasLead(inquiry, incident, details) {
  return sameIncident(inquiry.rumor, incident) ||
    hasWitnessAccount(inquiry, incident, details) ||
    hasVoluntaryReport(inquiry, incident, details) ||
    (details.testimonyOpensInquiry && proofMatches(inquiry.testimony, incident, details.leads.testimony));
}

function statementFiled(inquiry, incident, step) {
  const record = inquiry[step];
  return sameIncident(inquiry.warrant, incident) && sameIncident(record, incident) && Boolean(record.statement);
}

function witnessFiled(inquiry, incident, witness) {
  return witness && witness.at === incident.at && statementFiled(inquiry, incident, 'witness') &&
    inquiry.witness.source === witness.source && inquiry.witness.at === incident.at;
}

export function assessFine(profile, tariff, upheld) {
  const fine = upheld ? Math.floor(tariff.reward * 60 / 100) : 0;
  return { fine, paid: Math.min(fine, Math.max(0, profile.balance ?? 0)) };
}

export function advanceInquiry(profile, step, day, tariff, confirmationDay, { incident, inquiry, details, update, verdictHold }) {
  const { name, incident: phrase, leads, defense, surrender, witness, disputedWitness } = details;
  const record = updates => update({ ...inquiry, ...updates });
  const stamp = { day, event: incident.event, transferDay: incident.day };
  if (inquiryVerdict(inquiry, incident)) return { notice: `這${phrase}已裁決，可以重讀案卷。` };
  if (step === 'surrender' && surrender) {
    if (!sameIncident(inquiry.warrant, incident)) return { notice: '守衛發出這筆案件的通緝後，才可向守衛自首。' };
    if (statementFiled(inquiry, incident, 'surrender')) return { notice: '自首陳述已入卷，請等候守衛裁決。' };
    return change({ ...profile, ...record({ surrender: { ...stamp, statement: surrender } }) }, `向守衛自首，記錄${name}的陳述`);
  }
  if (step === 'witness' && witness) {
    if (!sameIncident(inquiry.warrant, incident)) return { notice: '守衛發出這筆案件的通緝後，才可請在場證人作證。' };
    if (witness.at !== incident.at) return { notice: '這名證人未在本案的事發地點目擊交件。' };
    if (witnessFiled(inquiry, incident, witness)) return { notice: '這名證人的證詞已入卷，請等候守衛裁決。' };
    const { source, at, statement } = witness;
    return change({ ...profile, ...record({ witness: { ...stamp, source, at, statement } }) }, `${source}的證詞已入卷`);
  }
  if (step === 'verdict') {
    const witnessed = witnessFiled(inquiry, incident, witness);
    const filed = statementFiled(inquiry, incident, 'defense') || (surrender && statementFiled(inquiry, incident, 'surrender')) || witnessed;
    if (!filed) {
      if (witness) return { notice: '書面申辯、自首或證人證詞入卷後，守衛才會裁決。' };
      return { notice: surrender ? '書面申辯或自首入卷後，守衛才會裁決。' : '書面申辯入卷後，守衛才會裁決。' };
    }
    if (verdictHold) return { notice: verdictHold };
    if (confirmationDay !== day) return { notice: '裁決確認已跨日。請先核對今天的實扣金額。' };
    const upheld = proofsComplete(inquiry, incident, details);
    const { fine, paid } = assessFine(profile, tariff, upheld);
    const verdict = { ...stamp, outcome: upheld ? 'upheld' : 'insufficient', fine, paid,
      ...(witnessed && { witnessReviewed: witness.source }) };
    const label = upheld ? `${name}裁決成立，罰款 ${fine} 銀，實扣 ${paid} 銀` : `${name}裁決證據不足，解除通緝`;
    return change({ ...profile, ...record({ verdict }), ...(paid > 0 && { balance: profile.balance - paid }) },
      label, paid > 0 ? -paid : 0);
  }

  if (step === 'compare-witness' && disputedWitness) {
    if (witnessComparison(inquiry, incident, details)) return { notice: '證詞矛盾已入卷，可以重讀。' };
    if (!hasWitnessAccount(inquiry, incident, details) || !proofMatches(inquiry.evidence, incident, leads.evidence)) {
      return { notice: '先查證物證，才能比對同一案的在場證詞。' };
    }
    const comparison = { ...stamp, source: disputedWitness.source, evidenceSource: leads.evidence.source,
      text: disputedWitness.contradiction };
    return change({ ...profile, ...record({ witnessComparison: comparison }) }, `比對物證，記錄${name}的證詞矛盾`);
  }
  if (step === 'rumor') {
    if (sameIncident(inquiry.rumor, incident)) return { notice: '傳聞已記進案卷，可以重讀。' };
    const { source, text } = leads.rumor;
    return change({ ...profile, ...record({ rumor: { ...stamp, source, text } }) }, `記下${name}的傳聞`);
  }
  if (!inquiryHasLead(inquiry, incident, details)) return { notice: `先打聽傳聞，再追查這${phrase}。` };
  if (step === 'testimony' || step === 'evidence') {
    const { source, text } = leads[step];
    if (sameIncident(inquiry[step], incident)) return { notice: `已查證${source}，可以重讀。` };
    return investigate(profile, day, record({ [step]: { ...stamp, source, text } }), `${name}盤查　查證${source}`);
  }
  if (step !== 'check' && step !== 'defense') return null;
  if (step === 'check' && disputedWitness && !witnessComparison(inquiry, incident, details)) {
    return { notice: '先比對在場證詞與物證，再請守衛核實。' };
  }
  if (!proofsComplete(inquiry, incident, details)) return { notice: `同一${phrase}的證詞與物證都要核對齊全，才能發出通緝。` };
  const wanted = sameIncident(inquiry.warrant, incident);
  if (step === 'check') {
    if (wanted) return { notice: `這${phrase}已有通緝紀錄。` };
    return change({ ...profile, ...record({ warrant: stamp }) }, `守衛核對證詞與物證，發出${name}通緝`);
  }
  if (!wanted) return { notice: '先交由守衛盤查。' };
  if (sameIncident(inquiry.defense, incident)) return { notice: '書面申辯已入卷。' };
  return change({ ...profile, ...record({ defense: { ...stamp, statement: defense } }) }, `提交${name}案的書面申辯`);
}

export function inquiryScene(profile, day, tariff, { incident, inquiry, details, prefix, opening, verdictHold }) {
  const { name, incident: phrase, leads, defense, surrender, witness, disputedWitness, finding, reason } = details;
  const left = dailyInvestigations - investigationsUsed(profile, day);
  const hasRumor = sameIncident(inquiry.rumor, incident);
  const hasLead = inquiryHasLead(inquiry, incident, details);
  const ready = proofsComplete(inquiry, incident, details);
  const wanted = sameIncident(inquiry.warrant, incident);
  const defended = statementFiled(inquiry, incident, 'defense');
  const surrendered = surrender && statementFiled(inquiry, incident, 'surrender');
  const witnessed = witnessFiled(inquiry, incident, witness);
  const filed = defended || surrendered || witnessed;
  const canCallWitness = wanted && !witnessed && witness && witness.at === incident.at;
  const verdict = inquiryVerdict(inquiry, incident);
  const hasAccount = hasWitnessAccount(inquiry, incident, details);
  const hasReport = hasVoluntaryReport(inquiry, incident, details);
  const comparison = witnessComparison(inquiry, incident, details);
  const canCompare = hasAccount && !comparison && !verdict && proofMatches(inquiry.evidence, incident, leads.evidence);
  const lines = [`### ${name}盤查`, opening,
    `今日深入查證剩 ${left}/${dailyInvestigations} 次 · 台灣時間 05:00 恢復。`,
    hasRumor ? `**傳聞｜${inquiry.rumor.source}**　${inquiry.rumor.text}` : '**傳聞**　待打聽。'];
  const actions = [];
  if (!hasRumor && !filed && !verdict) actions.push([`${prefix}rumor`, leads.rumor.label]);

  for (const [step, category] of [['testimony', '證詞'], ['evidence', '物證']]) {
    const fact = inquiry[step];
    if (sameIncident(fact, incident)) {
      lines.push(`**${category}｜${fact.source}**　${fact.text}`);
    } else {
      if (step !== 'testimony' || !hasReport) lines.push(`**${category}**　待查證。`);
      if (hasLead && left > 0 && !filed && !verdict) actions.push([`${prefix}${step}`, leads[step].label]);
    }
  }
  if (hasReport) lines.push(`**告發證詞｜${inquiry.witnessReport.source}**　${inquiry.witnessReport.text}`);
  if (hasAccount) lines.push(`**在場證詞｜${inquiry.witnessAccount.source}**　${inquiry.witnessAccount.text}`);
  if (comparison) lines.push(`**證詞矛盾**　${comparison.text}`);
  if (canCompare) actions.push([`${prefix}compare-witness`, disputedWitness.label]);

  const statements = [];
  if (surrendered) statements.push(`**自首陳述**　${inquiry.surrender.statement}`);
  if (defended) statements.push(`**申辯**　${inquiry.defense.statement}`);
  if (witnessed) statements.push(`**在場證詞｜${inquiry.witness.source}**　${inquiry.witness.statement}`);
  if (verdict) {
    lines.push(...statements);
    if (witness && verdict.witnessReviewed === witness.source) {
      const review = verdict.outcome === 'upheld' ? witness.finding : '守衛核對了在場證詞，原案的證詞與物證仍未能相互印證。';
      lines.push(`**證人查核**　${review}`);
    }
    if (verdict.outcome === 'upheld') {
      lines.push(`**裁決 · ${finding}**　${reason}`, `罰款 ${verdict.fine} 銀，實扣 ${verdict.paid} 銀。通緝解除。`);
    } else {
      lines.push(`**裁決 · 證據不足**　守衛無法把證詞與物證核對到同一${phrase}。通緝解除，實扣 0 銀。`);
    }
  } else if (filed) {
    const filings = [surrendered && '自首', defended && '申辯', witnessed && '證人證詞'].filter(Boolean);
    const summary = filings.length > 1 ? `${filings.slice(0, -1).join('、')}與${filings.at(-1)}` : filings[0];
    lines.push(`**通緝 · ${summary}已入卷**　等候裁決。`, ...statements);
    if (verdictHold) {
      lines.push(verdictHold);
    } else {
      const { fine, paid } = assessFine(profile, tariff, ready);
      lines.push(ready ? `案情成立時，罰款為當日合法報酬的 60%（${fine} 銀）。依目前現金，實扣 ${paid} 銀。` :
        `證詞與物證未能對上這${phrase}。裁決證據不足時，實扣 0 銀。`);
      actions.push([`${prefix}verdict`, `確認守衛裁決 · 實扣 ${paid} 銀`]);
    }
  } else if (wanted && surrender) {
    lines.push('**通緝 · 待陳述**　可向守衛自首。自首時只記錄陳述，守衛仍會核對證詞與物證後裁決。');
    if (ready) lines.push(`**書面申辯**　${defense}`);
  } else if (wanted && ready) {
    lines.push('**通緝 · 待申辯**　守衛核對了證詞與物證。申辯前不扣款。', `**書面申辯**　${defense}`);
  } else if (hasLead && ready) {
    lines.push(`證詞與物證齊全。可請守衛核對，指向同一${phrase}才會發出通緝。`);
    actions.push([`${prefix}check`, '請守衛核對證據']);
  } else if (canCompare) {
    lines.push('先比對在場證詞與物證，再請守衛核實。');
  } else {
    lines.push(`**盤查 · 待查證**　守衛需要同一${phrase}的證詞和物證。`);
  }
  if (wanted && !verdict) {
    if (ready && !defended) actions.push([`${prefix}defense`, '提交書面申辯']);
    if (surrender && !surrendered) actions.push([`${prefix}surrender`, '向守衛自首']);
    if (canCallWitness) {
      lines.push(`${witness.source}當時在${witness.at}，可以請對方到守衛面前作證。證詞入卷不扣款。`);
      actions.push([`${prefix}witness`, `請${witness.source}作證`]);
    }
  }
  return { lines, actions, verdict };
}
