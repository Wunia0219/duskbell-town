import { activeExpedition, change } from './first-night.js';
import { advanceInquiry, assessFine, dailyInvestigations, investigate, investigationsUsed,
  inquiryScene, inquiryVerdict, sameIncident } from './inquiry.js';

const inquiryPrefix = 'prop-room-inquiry-';
export const confirmPropRoomEntry = 'prop-room-sneak-confirm';
export const amendPropRoomRegister = 'prop-room-remedy';
const entry = { event: 'theater-prop-room-entry', location: '劇院道具庫', objective: '抄錄待修燈籠的編號',
  host: '劇院道具師', witness: '道具庫的值勤守衛' };
export const repairLantern = { number: '三號', name: '藍玻璃燈籠', condition: '把手鬆了' };
const repairNote = `待修簿把${repairLantern.name}列為${repairLantern.number}，備註說${repairLantern.condition}。道具師要拿三號去修，別把它放回演出的那一排。`;
const discoveryChance = 1 / 3;
const details = {
  name: '道具庫擅入', incident: '起擅入',
  leads: {
    rumor: { source: '劇院門廳的候客', label: '聽門廳傳聞 · 免費',
      text: '有人說值勤守衛請一位旅人離開道具庫，卻沒人知道那位旅人是否得到道具師的同意。' },
    testimony: { source: '庫門值勤守衛的證詞', label: '詢問庫門值勤守衛 · 查證 1 次',
      text: '「我在庫內看見這位旅人站在待修簿旁。道具師沒有陪同，我請旅人先離開庫房。」' },
    evidence: { source: '巡查紀錄與陪同簿', label: '核對巡查紀錄與陪同簿 · 查證 1 次',
      text: '巡查紀錄記著當時從道具庫請離的旅人，陪同簿上沒有同一時段的准入登記。' }
  },
  defense: '我進去是為了核對待修燈籠。請對照巡查紀錄，確認守衛請我離開時，燈籠和原簿都仍在庫房。',
  finding: '未經許可進入道具庫成立', reason: '守衛的目擊和陪同簿指向同一次擅入。劇院確認道具和原簿都仍在庫內。'
};

export function canOpenPropRoom(profile) {
  return Boolean(profile?.propRoom || profile?.honey?.closed);
}

export function propRoomActionUsesDay(action) {
  return action === confirmPropRoomEntry || action === `${inquiryPrefix}verdict`;
}

export function advancePropRoom(profile, action, day, tariff, confirmationDay, random = Math.random) {
  if (profile?.stage !== 'complete' || activeExpedition(profile)) return null;
  if (!canOpenPropRoom(profile)) return { notice: '先完成劇院貨單的交差，道具師才會請你核對待修簿。' };
  const file = profile.propRoom ?? {};
  const update = changes => ({ propRoom: { ...file, ...changes } });

  if (action === 'prop-room-escorted') {
    if (file.note) return { notice: '待修燈籠的編號已抄在案卷，可直接重讀。' };
    return investigate(profile, day, update({ note: { day, route: 'escorted' } }), '由道具師陪同進入道具庫，抄下待修燈籠編號');
  }
  if (action === confirmPropRoomEntry) {
    if (file.note || file.attempt) return { notice: '這次核對待修簿已有紀錄。' };
    if (confirmationDay !== day) return { notice: '確認卡已跨日，請重新核對潛入的代價。' };
    const discovered = random() < discoveryChance;
    const attempt = { ...entry, day, discovered };
    return change({ ...profile, ...update({ attempt, ...(!discovered && { note: { day, route: 'sneak' } }) }) }, discovered
      ? '擅入劇院道具庫，被守衛發現並請離' : '潛入劇院道具庫，抄下待修燈籠編號');
  }

  const incident = file.attempt;
  if (!incident?.discovered) return { notice: '查無這次擅入的盤查紀錄。' };
  const inquiry = file.inquiry ?? {};
  if (action === amendPropRoomRegister) {
    if (!inquiryVerdict(inquiry, incident)) return { notice: '守衛裁決後才可補登當次擅入紀錄。' };
    if (sameIncident(file.amendment, incident)) return { notice: '道具師已收下這次補登。' };
    const amendment = { day, event: incident.event, transferDay: incident.day };
    return change({ ...profile, ...update({ amendment }) }, '向道具師說明並補登當次擅入及離場紀錄');
  }
  if (action.startsWith(inquiryPrefix)) {
    return advanceInquiry(profile, action.slice(inquiryPrefix.length), day, tariff, confirmationDay, {
      incident, inquiry, details, update: next => update({ inquiry: next })
    });
  }
  return null;
}

export function propRoomScene(profile, day, tariff, page) {
  const lines = ['### 劇院道具庫'];
  const actions = [];
  if (!canOpenPropRoom(profile)) return { lines: [...lines, '先完成劇院貨單的交差。'], actions };
  const file = profile.propRoom ?? {};
  const incident = file.attempt;
  if (page === 'prop-room-sneak' && !file.note && !incident) {
    const { fine } = assessFine(profile, tariff, true);
    lines.push(`**地點與目的**　未經${entry.host}同意進入${entry.location}，${entry.objective}。`,
      '**被發現的代價**　有三分之一機會被值勤守衛發現並請離。這次拿不到抄錄，守衛會留下盤查紀錄。',
      `證詞與物證核對齊全後才會通緝。完成申辯且裁決成立才扣罰款，按裁決日合法委託報酬的 60% 計（今日 ${fine} 銀），最多扣現金。裁決後可免費補登。`,
      '每人只有一次潛入機會。可返回請道具師陪同，使用 1 次深入查證額度。');
    actions.push([confirmPropRoomEntry, '確認潛入道具庫']);
    return { lines, actions };
  }

  if (page === 'prop-room-inquiry' && incident?.discovered) {
    const opening = `**擅入紀錄**　${incident.day}在${incident.location}被${incident.witness}發現並請離。`;
    const scene = inquiryScene(profile, day, tariff, { incident, inquiry: file.inquiry ?? {}, details, prefix: inquiryPrefix, opening });
    if (scene.verdict && sameIncident(file.amendment, incident)) {
      scene.lines.push(`**補救完成 · ${file.amendment.day}**　道具師已收下說明，擅入與離場紀錄已補登。`);
    } else if (scene.verdict) {
      scene.lines.push('可免費向道具師說明，補登當次擅入與離場紀錄。');
      scene.actions.push([amendPropRoomRegister, '向道具師說明並補登']);
    }
    return scene;
  }

  if (file.note) {
    lines.push(`**待修簿抄錄 · ${file.note.day}**　${repairNote}`);
  } else {
    const left = dailyInvestigations - investigationsUsed(profile, day);
    lines.push(`道具師想確認哪盞燈籠要送修。請道具師陪同可合法進入庫房，今日深入查證剩 ${left}/${dailyInvestigations} 次。`);
    if (left > 0) actions.push(['prop-room-escorted', '請道具師陪同 · 查證 1 次']);
    if (!incident) actions.push(['prop-room-sneak', '查看潛入選項']);
  }
  if (incident?.discovered) {
    lines.push(sameIncident(file.amendment, incident)
      ? '**擅入紀錄已補登。**'
      : '**擅入紀錄**　值勤守衛曾請你離開道具庫。');
    actions.push(['prop-room-inquiry', '查看擅入盤查']);
  }
  return { lines, actions };
}
