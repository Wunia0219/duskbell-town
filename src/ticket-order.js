import { activeExpedition, change, commissionAvailable, settleCommission } from './first-night.js';
import { advanceInquiry, assessFine, inquiryScene, inquiryVerdict, sameIncident } from './inquiry.js';

const item = '首演樣票';
const ticketOffice = '劇院票房';
const watch = '酒館外值勤守衛';
const event = 'theater-first-night-ticket';
const routes = {
  legal: { recipient: '商會檔案員', destination: '商會櫃檯' },
  secret: { recipient: '酒館掮客', destination: '酒館交件處' }
};
const acceptances = { 'ticket-order-accept-legal': 'legal', 'ticket-order-accept-secret': 'secret' };
const inquiryPrefix = 'ticket-order-inquiry-';
export const ticketOfficeRevisitPage = 'ticket-order-revisit';
export const ticketSentencePage = `${inquiryPrefix}sentence`;
export const confirmTicketSentence = `${ticketSentencePage}-confirm`;
export const ticketCompensationPage = `${inquiryPrefix}compensation`;
export const confirmTicketCompensation = `${ticketCompensationPage}-confirm`;
export const ticketBuybackPage = `${inquiryPrefix}buyback`;
export const confirmTicketBuyback = `${ticketBuybackPage}-confirm`;
export const ticketLedgerPage = `${inquiryPrefix}ledger`;
export const ticketHushPage = `${inquiryPrefix}hush`;
const payHushFee = `${ticketHushPage}-pay`;
const refuseHushFee = `${ticketHushPage}-refuse`;
export const ticketTransferPage = `${inquiryPrefix}transfer`;
const registerArrest = `${ticketTransferPage}-arrest`;
const confirmTransfer = `${ticketTransferPage}-confirm`;
const hearing = '守衛審理席';
const pendingTransferNotice = '完成逮捕登記與移送後，才可確認守衛裁決。';
const ledgerActions = {
  accept: `${ticketLedgerPage}-accept`,
  confirmRecipient: `${ticketLedgerPage}-recipient-legal`,
  mistakeRecipient: `${ticketLedgerPage}-recipient-secret`,
  submit: `${ticketLedgerPage}-submit`
};
const compensationCost = 12;
const buybackCost = 10;
const travelerCustody = '旅人代管';
const hushFee = 8;
const caughtChance = 1 / 3;
const witnessOutcomes = ['silent', 'demanded', 'lied', 'reported'];
const witnessResponses = {
  silent: '當時保持沉默，可以另向值勤守衛查證。',
  lied: '向守衛留下了對交接經過的陳述。',
  reported: '主動向守衛告發，證詞已入卷。'
};
const evidenceDetails = {
  name: '首演樣票密令', incident: '筆密令',
  leads: {
    rumor: { source: '等候散場的觀眾', label: '聽散場傳聞 · 免費',
      text: '有人看見守衛在酒館外收走一個票封。沒有人確定票封裡是什麼。' },
    testimony: { source: watch, label: '詢問酒館外值勤守衛 · 查證 1 次',
      text: '「我在酒館交件處看見這位旅人把劇院的封套遞給掮客，於是扣下封套並登記封號。」' },
    evidence: { source: '樣票封套與交接簿', label: '核對樣票封套與交接簿 · 查證 1 次',
      text: '查扣登記的封號與劇院交接簿相同。簿上記明封內是首演樣票，唯一的登記收件人是商會檔案員。' }
  },
  defense: '請核對票封與原始交接簿。我沒打開封套，願把原票交還劇院。',
  surrender: '我把劇院的首演樣票送到酒館交件處。聽說守衛正在找我，我來說明經過，也願意把原票交還劇院。',
  witness: {
    source: '劇院收票員', at: routes.secret.destination,
    statement: '「散場後我經過酒館交件處，看見旅人把有劇院印記的票封遞給掮客。守衛當場扣下票封，在簿上抄了封號。」',
    finding: '收票員目擊的交付經過與值勤守衛的證詞相符。守衛查對扣下的封套與交接簿，確認兩人指的是同一張樣票。'
  },
  finding: '擅改樣票去向成立', reason: '守衛核對了酒館交件證詞、扣下的封套和劇院交接簿，確認原票送往未登記的收件人。'
};
const reportedTestimony = {
  source: evidenceDetails.witness.source,
  label: '核對收票員的告發 · 查證 1 次',
  text: evidenceDetails.witness.statement
};
const reportedEvidenceDetails = {
  ...evidenceDetails,
  leads: { ...evidenceDetails.leads, testimony: reportedTestimony },
  testimonyOpensInquiry: true,
  witness: undefined,
  reason: '守衛核對了劇院收票員的告發證詞、扣下的封套和劇院交接簿，確認原票送往未登記的收件人。'
};
const disputedEvidenceDetails = {
  ...evidenceDetails,
  witness: undefined,
  disputedWitness: {
    source: evidenceDetails.witness.source,
    label: '比對收票員證詞與交接簿',
    text: '「我看見旅人把劇院封套遞給掮客。交接簿原本登記的收件人就是那位酒館掮客。」',
    contradiction: '收票員稱交接簿登記的是酒館掮客。查扣封號對上的原簿只登記商會檔案員，兩者不符。'
  },
  reason: '守衛排除與交接簿不符的陳述，再核對值勤守衛的證詞和封套，確認原票送往未登記的收件人。'
};
const paidHushEvidenceDetails = { ...evidenceDetails, witness: undefined };
const refusedHushEvidenceDetails = {
  ...paidHushEvidenceDetails,
  voluntaryReport: reportedTestimony,
  reason: '守衛把案內證詞與扣下的封套及交接簿對照，確認原票送往未登記的收件人。'
};

function secretPay(tariff) {
  return Math.floor(tariff.reward * 176 / 100);
}

function sentenceEnd(day) {
  const end = new Date(`${day}T00:00:00Z`);
  end.setUTCDate(end.getUTCDate() + 2);
  return end.toISOString().slice(0, 10);
}

function ticketSentence(order) {
  if (order?.seized && sameIncident(order.sentence, order.seized)) return order.sentence;
}

function ticketLedgerReview(order) {
  if (order.seized && sameIncident(order.ledgerReview, order.seized)) return order.ledgerReview;
}

function ticketItemCustody(order) {
  const incident = order?.seized;
  if (!incident) return {};
  return {
    boughtBack: sameIncident(order.buyback, incident) ? order.buyback : undefined,
    returned: sameIncident(order.remedy, incident) ? order.remedy : undefined
  };
}

function ticketWitnessReaction(order) {
  if (order.seized && sameIncident(order.witnessReaction, order.seized)) return order.witnessReaction;
}

function ticketHushOffer(order) {
  const reaction = ticketWitnessReaction(order);
  if (reaction?.outcome !== 'demanded') return;
  const { seized, inquiry, hushDecision } = order;
  return {
    source: reaction.source, fee: reaction.fee,
    decision: sameIncident(hushDecision, seized) ? hushDecision : undefined,
    closed: sameIncident(inquiry?.warrant, seized) || Boolean(inquiryVerdict(inquiry, seized))
  };
}

function ticketCustody(order) {
  const incident = order.seized;
  const warrant = order.inquiry?.warrant;
  if (!incident || !sameIncident(warrant, incident)) return {};
  const arrest = sameIncident(order.arrest, incident) && order.arrest.warrantDay === warrant.day ? order.arrest : undefined;
  const transfer = arrest && sameIncident(order.transfer, incident) && order.transfer.arrestDay === arrest.day
    ? order.transfer : undefined;
  return { warrant, arrest, transfer };
}

function ticketInquiryDetails(order) {
  const outcome = ticketWitnessReaction(order)?.outcome;
  if (outcome === 'reported') return reportedEvidenceDetails;
  if (outcome === 'lied') return disputedEvidenceDetails;
  const decision = ticketHushOffer(order)?.decision;
  if (decision?.outcome === 'paid') return paidHushEvidenceDetails;
  if (decision?.outcome === 'refused') return refusedHushEvidenceDetails;
  return evidenceDetails;
}

export function ticketSentenceBlackMarketNotice(profile, day) {
  const sentence = ticketSentence(profile?.ticketOrder);
  if (sentence && sentence.day <= day && day < sentence.endsOn) {
    return `服刑期間暫停封記拓片的黑市交割，${sentence.endsOn} 05:00（台灣時間）恢復。`;
  }
}

export function canOpenTicketOrder(profile) {
  return Boolean(profile?.ticketOrder || profile?.honey?.closed);
}

export function canRevisitTicketOffice(profile) {
  const order = profile?.ticketOrder;
  return Boolean(inquiryVerdict(order?.inquiry, order?.seized));
}

export function ticketSocialFacts(profile) {
  const order = profile?.ticketOrder;
  const incident = order?.seized;
  const verdict = inquiryVerdict(order?.inquiry, incident);
  if (!verdict) return {};
  const { returned } = ticketItemCustody(order);
  return { verdict, returned, ledgerReview: ticketLedgerReview(order) };
}

export function ticketOrderActionUsesDay(action) {
  return Object.hasOwn(acceptances, action) || action === 'ticket-order-deliver' ||
    action === `${inquiryPrefix}verdict` || action === confirmTicketSentence;
}

export function advanceTicketOrder(profile, action, day, tariff, confirmationDay, random = Math.random) {
  if (profile?.stage !== 'complete' || activeExpedition(profile)) return null;
  if (!canOpenTicketOrder(profile)) return { notice: '劇院貨單結案後，票房才會開放首演樣票委託。' };
  const order = profile.ticketOrder;
  if (Object.hasOwn(acceptances, action)) {
    if (order && !order.withdrawn) return { notice: '首演樣票已有委託紀錄，請查看原委託。' };
    if (confirmationDay !== day) return { notice: '接案卡已跨日，請重新核對報酬與代價。' };
    const route = acceptances[action];
    const secret = route === 'secret';
    const ticketOrder = { event, item, day, route, ...routes[route], reward: secret ? secretPay(tariff) : tariff.reward,
      ...(secret && { willBeCaught: random() < caughtChance }) };
    return change({ ...profile, ticketOrder }, secret ? '接下首演樣票密令' : '接下首演樣票存檔委託');
  }

  if (!order || order.withdrawn) return { notice: '請先選擇首演樣票的委託路線。' };
  const update = extra => ({ ticketOrder: { ...order, ...extra } });
  if (action === 'ticket-order-pickup' || action === 'ticket-order-deliver' || action === 'ticket-order-withdraw') {
    if (order.delivered || order.seized) return { notice: '首演樣票已有交付或查扣紀錄。' };
    if (action === 'ticket-order-withdraw') {
      if (order.day === day) return { notice: '跨日後可免費放棄尚未交付的樣票委託。' };
      const withdrawn = { day, ...(order.pickup && { returnedTo: ticketOffice }) };
      return change({ ...profile, ...update({ withdrawn }) }, order.pickup ? '交還樣票並放棄委託' : '放棄樣票委託');
    }
    if (action === 'ticket-order-pickup') {
      if (order.pickup) return { notice: '首演樣票已在票房領取。' };
      return change({ ...profile, ...update({ pickup: { day, from: ticketOffice } }) }, '在劇院票房領取首演樣票');
    }
    if (!order.pickup) return { notice: '請先在劇院票房領取首演樣票。' };
    if (confirmationDay !== day) return { notice: '交付卡已跨日，請重新核對當日交差額度。' };
    if (!commissionAvailable(profile, day)) return { notice: '今日交差額度已用完，樣票會留待下次交付。' };
    const { recipient, destination } = order;
    if (order.route === 'secret' && order.willBeCaught) {
      const seized = { event: order.event, day, at: destination, by: watch };
      const outcome = witnessOutcomes[Math.floor(random() * witnessOutcomes.length)];
      const stamp = { event: order.event, transferDay: day, day };
      const witnessReaction = { ...stamp, source: evidenceDetails.witness.source, at: destination, outcome,
        ...(outcome === 'demanded' && { fee: hushFee }) };
      const records = { seized, witnessReaction };
      if (outcome === 'reported') {
        records.inquiry = { testimony: { ...stamp, source: reportedTestimony.source, text: reportedTestimony.text } };
        return change({ ...profile, ...update(records) }, `${watch}查扣樣票，${witnessReaction.source}主動告發`);
      }
      if (outcome === 'lied') {
        const { source, text } = disputedEvidenceDetails.disputedWitness;
        records.inquiry = { witnessAccount: { ...stamp, source, text } };
        return change({ ...profile, ...update(records) }, `${watch}查扣樣票，${source}留下陳述`);
      }
      if (outcome === 'demanded') {
        return change({ ...profile, ...update(records) }, `${watch}查扣樣票，${witnessReaction.source}索取封口費`);
      }
      return change({ ...profile, ...update(records) }, `${watch}查扣首演樣票`);
    }
    const delivered = { day, at: destination, to: recipient, reward: order.reward };
    return settleCommission({ ...profile, ...update({ delivered }) }, day, `把首演樣票交給${recipient}`, { reward: order.reward });
  }

  const incident = order.seized;
  if (!incident) return { notice: '查無首演樣票的查扣紀錄。' };
  const inquiry = order.inquiry ?? {};
  const verdict = inquiryVerdict(inquiry, incident);
  if (action === registerArrest || action === confirmTransfer) {
    if (verdict) return { notice: '本案已裁決，可以重讀案卷。' };
    const { warrant, arrest, transfer } = ticketCustody(order);
    if (!warrant) return { notice: '守衛核對證詞和物證並發出本案通緝後，才可辦理逮捕與移送。' };
    const stamp = { day, event: incident.event, transferDay: incident.day };
    if (action === registerArrest) {
      if (arrest) return { notice: '本案已登記逮捕。' };
      return change({ ...profile, ...update({ arrest: { ...stamp, warrantDay: warrant.day, by: watch } }) },
        `${watch}依通緝登記逮捕`);
    }
    if (!arrest) return { notice: '請先完成逮捕登記。' };
    if (transfer) return { notice: '本案已移送守衛審理席。' };
    const handoff = { ...stamp, arrestDay: arrest.day, from: arrest.by, to: hearing };
    return change({ ...profile, ...update({ transfer: handoff }) }, `將旅人及案卷移送${hearing}`);
  }
  if (action === payHushFee || action === refuseHushFee) {
    const offer = ticketHushOffer(order);
    if (!offer) return { notice: '本案沒有封口費提議。' };
    if (offer.decision) return { notice: '封口費提議已有回覆。' };
    if (offer.closed) return { notice: '守衛已處理通緝或裁決，封口費提議已失效。' };
    const stamp = { event: incident.event, transferDay: incident.day, day, source: offer.source };
    if (action === payHushFee) {
      const balance = profile.balance ?? 0;
      if (balance < offer.fee) return { notice: `現金不足，封口費需一次付清 ${offer.fee} 銀。` };
      const hushDecision = { ...stamp, outcome: 'paid', paid: offer.fee };
      return change({ ...profile, ...update({ hushDecision }), balance: balance - offer.fee },
        `交給${offer.source} ${offer.fee} 銀封口費`, -offer.fee);
    }
    const hushDecision = { ...stamp, outcome: 'refused', paid: 0 };
    const witnessReport = { ...stamp, text: reportedTestimony.text };
    return change({ ...profile, ...update({ hushDecision, inquiry: { ...inquiry, witnessReport } }) },
      `拒絕封口費，${offer.source}向守衛告發`);
  }
  if (Object.values(ledgerActions).includes(action)) {
    if (!verdict) return { notice: '守衛裁決後才可協助劇院核對交接簿。' };
    const review = ticketLedgerReview(order);
    if (review?.completedDay) return { notice: '劇院已收下本案的交接簿核對紀錄。' };
    const saveReview = (ledgerReview, label) => change({ ...profile, ...update({ ledgerReview }) }, label);
    if (action === ledgerActions.accept) {
      if (review) return { notice: '已接下核對交接簿的任務，可以繼續。' };
      return saveReview({ event: incident.event, transferDay: incident.day, acceptedDay: day }, '接下劇院交接簿核對');
    }
    if (!review) return { notice: '請先接下劇院交接簿核對任務。' };
    if (action === ledgerActions.submit) {
      if (!review.checked) return { notice: '請先比對原登記收件人與守衛的查扣紀錄。' };
      return saveReview({ ...review, completedDay: day, filedAt: ticketOffice }, '向劇院票房提交交接簿核對紀錄');
    }
    if (review.checked) return { notice: '已核對原登記與查扣紀錄，可交給劇院票房。' };
    if (action === ledgerActions.mistakeRecipient) {
      return { notice: '掮客是實際交件對象。請回頭核對劇院交接簿上的原登記收件人。' };
    }
    const checked = { day, registeredRecipient: routes.legal.recipient, seizedAt: incident.at, seizedBy: incident.by };
    return saveReview({ ...review, checked }, '核對原登記收件人與守衛的查扣紀錄');
  }
  if (action === confirmTicketCompensation) {
    if (verdict?.outcome !== 'upheld') return { notice: '首演樣票案裁決成立後才可向劇院賠償。' };
    if (sameIncident(order.compensation, incident)) return { notice: '劇院已收到本案賠償。' };
    const balance = profile.balance ?? 0;
    if (balance < compensationCost) return { notice: `現金不足，賠償需一次付清 ${compensationCost} 銀。` };
    const compensation = { event: incident.event, transferDay: incident.day, day, to: ticketOffice, paid: compensationCost };
    return change({ ...profile, ...update({ compensation }), balance: balance - compensationCost },
      '向劇院票房賠償封套及補登費', -compensationCost);
  }
  if (action === confirmTicketSentence) {
    if (verdict?.outcome !== 'upheld') return { notice: '首演樣票案裁決成立後才可選擇服刑。' };
    if (ticketSentence(order)) return { notice: '本案已有服刑紀錄。' };
    if (confirmationDay !== day) return { notice: '確認卡已跨日，請重新核對服刑截止時間。' };
    const sentence = { event: incident.event, transferDay: incident.day, day, endsOn: sentenceEnd(day) };
    return change({ ...profile, ...update({ sentence }) }, '向守衛確認主動服刑');
  }
  if (action === 'ticket-order-remedy' || action === confirmTicketBuyback) {
    if (!verdict) {
      return { notice: action === confirmTicketBuyback ? '守衛裁決後才可買回原票。' : '守衛裁決後才可領回並交還原票。' };
    }
    const { boughtBack, returned } = ticketItemCustody(order);
    if (returned) return { notice: '原票已交還劇院票房。' };
    const stamp = { event: incident.event, transferDay: incident.day, day };
    if (action === confirmTicketBuyback) {
      if (boughtBack) return { notice: '已買回原票，目前由你代管。' };
      const balance = profile.balance ?? 0;
      if (balance < buybackCost) return { notice: `現金不足，買回樣票需一次付清 ${buybackCost} 銀。` };
      const buyback = { ...stamp, from: incident.by, to: travelerCustody, paid: buybackCost };
      return change({ ...profile, ...update({ buyback }), balance: balance - buybackCost },
        '買回首演樣票並登記代管', -buybackCost);
    }
    const remedy = { ...stamp, from: boughtBack?.to ?? incident.by, to: ticketOffice };
    return change({ ...profile, ...update({ remedy }) },
      boughtBack ? '把代管的原票交還劇院票房' : '把查扣的原票交還劇院票房');
  }
  if (action.startsWith(inquiryPrefix)) {
    return advanceInquiry(profile, action.slice(inquiryPrefix.length), day, tariff, confirmationDay, {
      incident, inquiry, details: ticketInquiryDetails(order), update: next => update({ inquiry: next }),
      verdictHold: ticketCustody(order).transfer ? undefined : pendingTransferNotice
    });
  }
  return null;
}

function ticketLedgerScene(order, verdict, review) {
  const lines = ['### 首演樣票案 · 核對交接簿'];
  const actions = [];
  if (!verdict) {
    lines.push('守衛裁決後才可協助劇院核對交接簿。');
  } else if (!review) {
    lines.push(
      '**任務內容**　到劇院票房核對原登記收件人與守衛查扣紀錄，再把核對結果交給票房。',
      '**完成後**　票房會補記樣票的原登記與查扣去向，並把完成紀錄留在案卷。任務免費，無銀幣或經驗報酬，不占每日交差或查證額度。',
      '罰款依原裁決記錄，賠償、主動服刑與交還樣票可分別辦理，合法活動照常。'
    );
    actions.push([ledgerActions.accept, '接受交接簿核對任務']);
  } else if (!review.checked) {
    lines.push('劇院交接簿寫著「首演樣票一張，送商會存檔」。酒館是實際交件地點。哪位是原登記收件人？',
      `守衛查扣紀錄記著 ${order.seized.day} 於${order.seized.at}扣下原票，經手人是${order.seized.by}。`);
    actions.push([ledgerActions.confirmRecipient, routes.legal.recipient], [ledgerActions.mistakeRecipient, routes.secret.recipient]);
  } else {
    const { registeredRecipient, seizedAt, seizedBy } = review.checked;
    lines.push(`**原登記收件人**　${registeredRecipient}`,
      `**查扣去向**　${review.transferDay} 於${seizedAt}由${seizedBy}查扣。`);
    if (review.completedDay) {
      lines.push(`**核對完成 · ${review.completedDay}**　${review.filedAt}已將核對紀錄補入交接簿。`);
    } else {
      actions.push([ledgerActions.submit, '把核對紀錄交給票房']);
    }
  }
  return { lines, actions };
}

function ticketOfficeRevisitScene(order) {
  const lines = ['### 回訪劇院票房'];
  const incident = order?.seized;
  const verdict = inquiryVerdict(order?.inquiry, incident);
  if (!verdict) {
    lines.push('守衛裁決後，票房才會回覆本案。');
    return { lines, actions: [] };
  }

  const upheld = verdict.outcome === 'upheld';
  lines.push(upheld
    ? '「守衛確認樣票被送往未登記的收件人。以後有委託，先照交接簿上的名字送件。」'
    : '「守衛說證據不足。我會依裁決留檔，這裡只處理樣票的下落。」');
  const { boughtBack, returned } = ticketItemCustody(order);
  if (returned) lines.push('「原票已經交回，我會把它收進首演檔案。」');
  else if (boughtBack) lines.push('「我收到原票由你代管的登記了。等你把原票帶回來，我再把它收進首演檔案。」');
  else lines.push(`「原票還在${incident.by}手上，領回後可以直接交還票房。」`);

  if (sameIncident(order.compensation, incident)) {
    lines.push(`「你付的 ${order.compensation.paid} 銀已記入帳簿，會用於更換封套與補登交接紀錄。」`);
  } else if (upheld) {
    lines.push('「封套與補登費可以自願賠償。要辦的話，可以先看案卷上的金額。」');
  }

  const review = ticketLedgerReview(order);
  if (review?.completedDay) {
    lines.push('「我已把你核對的原登記收件人和查扣去向補進交接簿。以後翻到這頁，就能查到原委。」');
  } else if (review?.checked) {
    lines.push('「你已核對過兩份紀錄。把結果交給票房，我就能補進交接簿。」');
  } else if (review) {
    lines.push('「你接下的核對還沒做完。我把交接簿和守衛的查扣紀錄留在這裡，等你回來比對。」');
  } else {
    lines.push('「如果你願意幫忙，可以接下交接簿的核對。」');
  }
  return { lines, actions: [] };
}

function ticketHushResponse(offer) {
  if (offer.decision?.outcome === 'paid') return `已收取 ${offer.decision.paid} 銀封口費，對本案保持沉默。`;
  if (offer.decision?.outcome === 'refused') return '你拒絕付款後，收票員已向守衛告發。';
  if (offer.closed) return '曾索取封口費，提議已失效，可依案卷續辦。';
  return `索取 ${offer.fee} 銀封口費，等候回覆。`;
}

function ticketHushScene(profile, offer) {
  const lines = ['### 首演樣票案 · 封口費'];
  const actions = [];
  if (!offer || offer.decision || offer.closed) {
    lines.push(offer ? ticketHushResponse(offer) : '本案沒有封口費提議。');
    return { lines, actions };
  }
  const balance = profile.balance ?? 0;
  lines.push(
    `**金額**　${offer.source}要你一次付清 ${offer.fee} 銀。目前現金 ${balance} 銀。`,
    '**付費**　收票員會保持沉默。值勤守衛仍可查證，核實證詞與物證後才能通緝。',
    '**拒絕**　不扣款。收票員會向守衛告發，證詞入卷後仍須核對物證。',
    '**合法查證**　可直接返回盤查頁問守衛、核對封套與交接簿。通緝或裁決後，未回覆的提議會失效。'
  );
  if (balance >= offer.fee) actions.push([payHushFee, `付 ${offer.fee} 銀封口費`]);
  else lines.push(`現金還差 ${offer.fee - balance} 銀，可以拒絕或回去查證。`);
  actions.push([refuseHushFee, '拒絕付封口費']);
  return { lines, actions };
}

function ticketTransferScene({ warrant, arrest, transfer }, verdict) {
  const lines = ['### 首演樣票案 · 逮捕與移送'];
  const actions = [];
  if (transfer) {
    lines.push(`**逮捕登記 · ${arrest.day}**　由${arrest.by}依本案通緝登記。`,
      `**移送完成 · ${transfer.day}**　旅人與案卷已移送${transfer.to}。可回盤查頁續辦裁決。`);
  } else if (verdict) {
    lines.push('本案已裁決，可回盤查頁重讀。');
  } else if (!warrant) {
    lines.push('守衛核對證詞和物證並發出本案通緝後，才可辦理逮捕與移送。');
  } else {
    lines.push(
      `**流程**　${watch}依本案通緝登記逮捕，再將旅人與案卷移送${hearing}。`,
      '**影響**　逮捕與移送只登記，不扣款或消耗每日額度。期間可照常進行合法活動。',
      '**審理**　可申辯、自首或請在場證人作證，已入卷的資料會保留。移送後另行確認裁決，成立才實扣罰款，最多扣現金餘額。'
    );
    if (arrest) {
      lines.push(`**逮捕登記 · ${arrest.day}**　由${arrest.by}登記，等候移送。`);
      actions.push([confirmTransfer, `確認移送${hearing}`]);
    } else {
      actions.push([registerArrest, '辦理逮捕登記']);
    }
  }
  return { lines, actions };
}

function ticketBuybackScene(profile, order, verdict, { boughtBack, returned }) {
  const lines = ['### 首演樣票案 · 買回樣票'];
  const actions = [];
  if (returned) lines.push('原票已交還劇院票房。');
  else if (boughtBack) lines.push(`已用 ${boughtBack.paid} 銀買回原票，目前由你代管，可回盤查頁免費交還。`);
  else if (!verdict) lines.push('守衛裁決後才可買回原票。');
  else {
    const balance = profile.balance ?? 0;
    lines.push(
      `**金額**　向${order.seized.by}一次付清 ${buybackCost} 銀。目前現金 ${balance} 銀。`,
      `**樣票去向**　原票目前由${order.seized.by}保管。買回後由你代管，保管紀錄會寫入案卷。`,
      '**後續影響**　買回沒有報酬，也不回補聲望。交還劇院後才會依原規則處理聲望，原裁決和賠償照原案辦理。',
      '可回盤查頁，直接走免費交還路線。'
    );
    if (balance >= buybackCost) actions.push([confirmTicketBuyback, `確認買回樣票 · −${buybackCost} 銀`]);
    else lines.push(`現金還差 ${buybackCost - balance} 銀，可回盤查頁免費交還。`);
  }
  return { lines, actions };
}

export function ticketOrderScene(profile, day, tariff, page) {
  const order = profile.ticketOrder;
  if (page === ticketOfficeRevisitPage) return ticketOfficeRevisitScene(order);
  const incident = order?.seized;
  const verdict = inquiryVerdict(order?.inquiry, incident);
  const itemCustody = ticketItemCustody(order);
  if (page === ticketBuybackPage) return ticketBuybackScene(profile, order, verdict, itemCustody);
  const hushOffer = order && ticketHushOffer(order);
  if (page === ticketHushPage) return ticketHushScene(profile, hushOffer);
  const lines = ['### 首演樣票委託'];
  const actions = [];
  if (!canOpenTicketOrder(profile)) {
    return { lines: [...lines, '先完成劇院貨單案，票房才會開放存檔委託。'], actions };
  }
  if (!order || order.withdrawn) {
    const { fine } = assessFine(profile, tariff, true);
    if (order?.withdrawn) lines.push('上次委託已免費放棄。樣票由劇院票房保管。');
    lines.push(`**目標**　在${ticketOffice}領取封存的${item}，交給選定的收件人。`,
      `**合法存檔**　送到${routes.legal.destination}，交給${routes.legal.recipient}。報酬 ${tariff.reward} 銀。`,
      `**黑市密令**　送到${routes.secret.destination}，交給${routes.secret.recipient}。成功報酬 ${secretPay(tariff)} 銀，有三分之一機會被查獲。`,
      `**查獲代價**　樣票會被查扣，本次沒有報酬。證詞與物證齊全才會通緝；可申辯、自首或請在場證人作證。裁決成立才罰裁決日合法報酬的 60%（今日 ${fine} 銀），最多扣現金餘額。裁決後可免費交還原票。`,
      '樣票遭查扣時，在場的劇院收票員可能保持沉默、主動告發、說謊或索取封口費。',
      '**聲望**　裁決成立時劇院與商會聲望各降 1。交還原票可回補劇院聲望，原票交還且交接簿核對完成後可回補商會聲望。',
      '接案時鎖定報酬。兩條路共用每日 1 次交差額度，交付成功才用掉。未交付的委託可跨日免費放棄。');
    actions.push(['ticket-order-accept-legal', '接受合法存檔'], ['ticket-order-accept-secret', '確認接受黑市密令']);
    return { lines, actions };
  }

  const { boughtBack, returned } = itemCustody;
  const custody = ticketCustody(order);
  if (page === ticketTransferPage) return ticketTransferScene(custody, verdict);
  const sentence = ticketSentence(order);
  const compensation = incident && sameIncident(order.compensation, incident) ? order.compensation : undefined;
  const ledgerReview = ticketLedgerReview(order);
  if (page === ticketLedgerPage) return ticketLedgerScene(order, verdict, ledgerReview);
  if (page === ticketCompensationPage) {
    const lines = ['### 首演樣票案 · 劇院賠償'];
    if (verdict?.outcome !== 'upheld' || compensation) {
      lines.push(compensation ? '劇院已收到本案賠償，可回盤查頁查看。' : '首演樣票案裁決成立後才可向劇院賠償。');
      return { lines, actions };
    }
    const balance = profile.balance ?? 0;
    lines.push(
      `**賠償金額**　向${ticketOffice}一次付清 ${compensationCost} 銀。目前現金 ${balance} 銀。`,
      '**用途**　支付更換樣票封套及補登交接紀錄的費用。票房會將收款記入本案。',
      '**案件處理**　原罰款依裁決記錄，主動服刑與交還樣票可分別辦理，合法活動照常。'
    );
    if (balance >= compensationCost) actions.push([confirmTicketCompensation, `確認賠償 · −${compensationCost} 銀`]);
    else lines.push(`現金還差 ${compensationCost - balance} 銀，可返回盤查頁，備齊後再付。`);
    return { lines, actions };
  }
  if (page === ticketSentencePage) {
    const lines = ['### 首演樣票案 · 主動服刑'];
    if (verdict?.outcome !== 'upheld' || sentence) {
      lines.push(sentence ? '本案已有服刑紀錄，可回盤查頁查看。' : '首演樣票案裁決成立後才可選擇服刑。');
      return { lines, actions };
    }
    lines.push(
      `**服刑時間**　包含確認當日與次一遊戲日，於 ${sentenceEnd(day)} 05:00（台灣時間）期滿。`,
      '**期間影響**　守衛會暫停你的錢袋案封記拓片黑市交割。合法委託、交易、生活與王陵探索照常進行。',
      '**案件處理**　罰款依原裁決結清，服刑不另收費。交還樣票照原流程辦理。',
      '確認後開始服刑。可以返回盤查頁，照原流程處理樣票。'
    );
    actions.push([confirmTicketSentence, '確認主動服刑']);
    return { lines, actions };
  }
  if (incident && page === 'ticket-order-inquiry') {
    const reaction = ticketWitnessReaction(order);
    const whereabouts = `**樣票去向**　${incident.day} 在${incident.at}由${incident.by}查扣。`;
    const response = hushOffer ? ticketHushResponse(hushOffer) : witnessResponses[reaction?.outcome];
    const opening = response ? `${whereabouts}\n**證人反應｜${reaction.source}**　${response}` : whereabouts;
    const scene = inquiryScene(profile, day, tariff, {
      incident, inquiry: order.inquiry ?? {}, details: ticketInquiryDetails(order), prefix: inquiryPrefix, opening,
      verdictHold: custody.transfer ? undefined : pendingTransferNotice
    });
    if (custody.transfer) {
      scene.lines.push(`**已移送 · ${custody.transfer.day}**　旅人與案卷已移送${custody.transfer.to}。`);
    } else if (custody.warrant && !scene.verdict) {
      if (custody.arrest) scene.lines.push(`**已登記逮捕 · ${custody.arrest.day}**　等候移送。`);
      scene.actions.push([ticketTransferPage, custody.arrest ? '續辦移送' : '查看逮捕與移送']);
    }
    if (hushOffer && !hushOffer.decision && !hushOffer.closed) {
      scene.actions.push([ticketHushPage, '查看封口費提議']);
    }
    if (boughtBack) scene.lines.push(`**買回樣票 · ${boughtBack.day}**　支付 ${boughtBack.paid} 銀，原票由${boughtBack.from}交給你代管。`);
    if (scene.verdict && returned) {
      scene.lines.push(`**補救完成 · ${returned.day}**　原票已交還${returned.to}。`);
    } else if (scene.verdict) {
      scene.lines.push(boughtBack ? '原票目前由你代管，可免費交還劇院票房。' : '原票可免費交還劇院票房。這趟密令已無報酬。');
      scene.actions.push(['ticket-order-remedy', '交還劇院樣票']);
      if (!boughtBack) scene.actions.push([ticketBuybackPage, '查看買回樣票']);
    }
    if (sentence) {
      const status = day < sentence.endsOn ? '服刑中' : '服刑期滿';
      scene.lines.push(`**${status}**　${sentence.day} 開始，${sentence.endsOn} 05:00（台灣時間）期滿。`);
    } else if (scene.verdict?.outcome === 'upheld') {
      scene.actions.push([ticketSentencePage, '查看主動服刑']);
    }
    if (compensation) {
      scene.lines.push(`**賠償完成 · ${compensation.day}**　${compensation.to}已收 ${compensation.paid} 銀，記入封套及補登費。`);
    } else if (scene.verdict?.outcome === 'upheld') {
      scene.actions.push([ticketCompensationPage, '查看劇院賠償']);
    }
    if (ledgerReview?.completedDay) {
      scene.lines.push(`**交接簿已核對 · ${ledgerReview.completedDay}**　${ledgerReview.filedAt}已補記原登記收件人與查扣去向。`);
    } else if (scene.verdict) {
      scene.actions.push([ticketLedgerPage, ledgerReview ? '續辦交接簿核對' : '查看交接簿補救任務']);
    }
    if (scene.verdict) scene.actions.push([ticketOfficeRevisitPage, '回訪劇院票房']);
    return scene;
  }

  const { recipient, destination } = order;
  lines.push(`**${order.route === 'legal' ? '合法存檔' : '黑市密令'} · ${order.day}**　交付地點為${destination}，收件人是${recipient}。`);
  if (order.delivered) {
    lines.push(`**交付完成 · ${order.delivered.day}**　已領 ${order.delivered.reward} 銀。`);
  } else if (incident) {
    if (returned) lines.push(`原票已交還${returned.to}。`);
    else if (boughtBack) lines.push('原票已買回，目前由你代管。');
    else lines.push(`原票已由${incident.by}查扣，這趟沒有報酬。`);
    actions.push(['ticket-order-inquiry', '查看樣票盤查']);
  } else {
    lines.push(`成功交付可領接案時約定的 ${order.reward} 銀。`);
    if (!order.pickup) actions.push(['ticket-order-pickup', '在劇院票房領取樣票']);
    else if (commissionAvailable(profile, day)) actions.push(['ticket-order-deliver', '交付首演樣票']);
    else lines.push('今日交差額度已用完。樣票會保留，台灣時間 05:00 後可接續交付。');
    if (order.day !== day) actions.push(['ticket-order-withdraw', '免費放棄委託']);
  }
  return { lines, actions };
}
