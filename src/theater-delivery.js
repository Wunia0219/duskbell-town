import { activeExpedition, change, commissionAvailable, settleCommission } from './first-night.js';
import { advanceInquiry, assessFine, inquiryScene, inquiryVerdict, sameIncident } from './inquiry.js';

const shipment = { event: 'theater-paper-crown-cargo', item: '一箱備用紙王冠', sender: '葛魯', origin: '雲岸碼頭', recipient: '劇院服裝師' };
const departures = { 'cargo-depart-legal': 'registered', 'cargo-depart-smuggle': 'smuggled' };
const destinations = { registered: '劇院前門', smuggled: '劇院卸貨口' };
const watch = '碼頭守衛';
const caughtChance = 1 / 3;
const inquiryPrefix = 'cargo-inquiry-';
const evidenceDetails = {
  name: '紙王冠走私', incident: '筆走私',
  leads: {
    rumor: { source: '碼頭的候船人', label: '聽碼頭傳聞 · 免費',
      text: '有人說守衛在劇院卸貨口扣了一箱道具。箱子是誰送的，傳了好幾個版本。' },
    testimony: { source: '卸貨口值勤守衛', label: '詢問卸貨口值勤守衛 · 查證 1 次',
      text: '「我在劇院卸貨口攔下這位旅人。對方帶著葛魯的封箱，卻拿不出這趟補運的登記單。」' },
    evidence: { source: '扣貨簿與補運封條', label: '核對扣貨簿與封條 · 查證 1 次',
      text: '扣貨簿上的日期、地點和封條都與這箱備用紙王冠相符。碼頭的合法運送簿也找不到這次交付。' }
  },
  defense: '箱內是劇院的備用紙王冠。請核對葛魯的封條與交付紀錄，我願意補登原箱。',
  finding: '未登記運送成立', reason: '守衛核對了卸貨口的證詞和扣貨簿。原箱是劇院備品，裁決只處理這次未登記的交付。'
};

export function cargoActionUsesDay(action) {
  return Object.hasOwn(departures, action) || action === 'cargo-deliver' || action === `${inquiryPrefix}verdict`;
}

export function canOpenTheaterDelivery(profile) {
  return Boolean(profile?.theaterDelivery || (profile?.honey?.cargo && profile.honey.slip));
}

function deliveryPay(route, tariff) {
  return route === 'smuggled' ? Math.floor(tariff.reward * 176 / 100) : tariff.reward;
}

export function advanceTheaterDelivery(profile, action, day, tariff, confirmationDay, random = Math.random) {
  if (profile?.stage !== 'complete' || activeExpedition(profile)) return null;
  const trip = profile.theaterDelivery;
  if (!canOpenTheaterDelivery(profile)) return { notice: '先核對葛魯的船運簿和劇院原單，才能接下劇院補運。' };

  if (Object.hasOwn(departures, action)) {
    if (trip && !trip.withdrawn) return { notice: '這箱紙王冠已有運送紀錄，請繼續原趟。' };
    if (confirmationDay !== day) return { notice: '出發卡已跨日，請重新核對路線和代價。' };
    const route = departures[action];
    const theaterDelivery = { ...shipment, day, route, destination: destinations[route],
      ...(route === 'smuggled' && { willBeCaught: trip?.willBeCaught ?? (random() < caughtChance) }) };
    return change({ ...profile, theaterDelivery }, `${route === 'smuggled' ? '私下' : '登記後'}接運${shipment.item}`);
  }

  if (!trip || trip.withdrawn) return { notice: '先選擇運送路線並確認出發。' };
  const update = extra => ({ theaterDelivery: { ...trip, ...extra } });
  if (action === 'cargo-withdraw') {
    if (trip.delivered || trip.seized) return { notice: '已有交付或查扣紀錄，請接續原紀錄辦理。' };
    if (!(trip.day < day)) return { notice: '跨日後可免費放棄尚未交付的劇院補運。' };
    return change({ ...profile, ...update({ withdrawn: { day, returnedTo: trip.sender } }) }, `交還${trip.item}並放棄補運`);
  }
  if (action === 'cargo-deliver') {
    if (trip.delivered || trip.seized) return { notice: '這箱紙王冠已有交付或查扣紀錄。' };
    if (confirmationDay !== day) return { notice: '交付卡已跨日，請重新核對今日運費與額度。' };
    if (!commissionAvailable(profile, day)) return { notice: '今日交差額度已用完。這一箱會保留到下次交付。' };
    if (trip.willBeCaught) {
      return change({ ...profile, ...update({ seized: { day, from: trip.destination, by: watch } }) },
        `${watch}在${trip.destination}查扣${trip.item}`);
    }
    const reward = deliveryPay(trip.route, tariff);
    const delivered = { day, to: trip.recipient, at: trip.destination, reward };
    return settleCommission({ ...profile, ...update({ delivered }) }, day, `在${trip.destination}交付${trip.item}`, { reward });
  }

  if (!trip.seized) return { notice: '查無這趟運送的查扣紀錄。' };
  const inquiry = trip.inquiry ?? {};
  if (action === 'cargo-remedy') {
    if (!inquiryVerdict(inquiry, trip)) return { notice: '守衛裁決後才可補登並交還原箱。' };
    if (sameIncident(trip.remedy, trip)) return { notice: '原箱已補登交還劇院。' };
    const remedy = { day, event: trip.event, transferDay: trip.day, from: trip.seized.by, to: trip.recipient, at: destinations.registered };
    return change({ ...profile, ...update({ remedy }) }, '補登運單，在劇院前門交還原箱');
  }
  if (action.startsWith(inquiryPrefix)) {
    return advanceInquiry(profile, action.slice(inquiryPrefix.length), day, tariff, confirmationDay, {
      incident: trip, inquiry, details: evidenceDetails, update: next => update({ inquiry: next })
    });
  }
  return null;
}

export function theaterDeliveryScene(profile, day, tariff, page) {
  const trip = profile.theaterDelivery;
  const lines = ['### 劇院補運'];
  const actions = [];
  if (!canOpenTheaterDelivery(profile)) {
    return { lines: [...lines, '先到劇院貨單案核對葛魯的船運簿和劇院原單。'], actions };
  }
  if (!trip || trip.withdrawn) {
    const { fine } = assessFine(profile, tariff, true);
    if (trip?.withdrawn) lines.push(`上次委託已免費放棄，原箱已交還${trip.withdrawn.returnedTo}。`);
    lines.push(`**貨物**　${shipment.sender}在${shipment.origin}交付${shipment.item}，收件人是${shipment.recipient}。`,
      `**合法運送**　在碼頭登記後送到${destinations.registered}，成功可領 ${deliveryPay('registered', tariff)} 銀。`,
      `**走私運送**　未登記送到${destinations.smuggled}，成功可領 ${deliveryPay('smuggled', tariff)} 銀。這條路有三分之一的機會被${watch}查獲。`,
      `**查獲代價**　原箱會被查扣，當次沒有運費。申辯前不扣款。裁決成立才罰裁決日合法報酬的 60%（今日 ${fine} 銀），最多扣現金餘額。裁決後可補登並交還原箱。`,
      '路線和是否被查獲都在出發時固定。交付時需有當日交差額度，成功才使用 1 次，運費依交付當日計算。');
    actions.push(['cargo-depart-legal', '登記後出發'], ['cargo-depart-smuggle', '確認走私出發']);
    return { lines, actions };
  }

  if (trip.seized && page === 'cargo-inquiry') {
    const opening = `**原箱去向**　${trip.seized.day} 在${trip.seized.from}由${trip.seized.by}查扣。`;
    const { lines, actions, verdict } = inquiryScene(profile, day, tariff, {
      incident: trip, inquiry: trip.inquiry ?? {}, details: evidenceDetails, prefix: inquiryPrefix, opening
    });
    if (verdict && sameIncident(trip.remedy, trip)) {
      lines.push(`**補救完成 · ${trip.remedy.day}**　原箱已補登，在${trip.remedy.at}交給${trip.remedy.to}。`);
    } else if (verdict) {
      lines.push('原箱可免費補登後交還劇院。這趟查扣的運送已停止支給運費。');
      actions.push(['cargo-remedy', '補登並交還原箱']);
    }
    return { lines, actions };
  }

  lines.push(`${trip.day} 受${trip.sender}委託，從${trip.origin}運送${trip.item}。`,
    `**交付地點**　${trip.destination} · ${trip.recipient}`);
  if (trip.delivered) {
    lines.push(`**交付完成 · ${trip.delivered.day}**　已領 ${trip.delivered.reward} 銀。`);
  } else if (trip.seized) {
    if (sameIncident(trip.remedy, trip)) lines.push(`**補救完成**　原箱已交還${trip.remedy.to}。`);
    else lines.push(`**原箱已查扣**　目前由${trip.seized.by}保管，這趟沒有領取運費。`);
    actions.push(['cargo-inquiry', '查看走私盤查']);
  } else if (commissionAvailable(profile, day)) {
    lines.push(`成功交付可領 ${deliveryPay(trip.route, tariff)} 銀，占用今日 1 次交差額度。`);
    actions.push(['cargo-deliver', '交付原箱']);
  } else {
    lines.push('今日交差額度已用完。原箱和路線會保留，台灣時間 05:00 後可接續交付。');
  }
  if (!trip.seized && !trip.delivered && trip.day < day) {
    actions.push(['cargo-withdraw', '免費交還原箱並放棄補運']);
  }
  return { lines, actions };
}
