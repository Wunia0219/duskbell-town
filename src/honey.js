import { activeExpedition, change, commissionAvailable, settleCommission } from './first-night.js';
import { expeditionBonuses, negotiationThreshold } from './character.js';
import { advanceInquiry, assessFine, dailyInvestigations, investigate, investigationsUsed,
  inquiryScene, inquiryVerdict, sameIncident } from './inquiry.js';

const inquiryPrefix = 'honey-inquiry-';
export const confirmHoneyDisguise = 'honey-disguise-confirm';
export const confirmHoneyVerdict = `${inquiryPrefix}verdict`;
export const correctHoneyRegister = 'honey-disguise-correct';
const disguise = { event: 'theater-clerk-impersonation', identity: '劇院抄寫員',
  location: '市集帳房', witnessScope: '受理查閱原單的帳房' };
const disguiseDetails = {
  name: '劇院抄寫員冒名', incident: '起冒名',
  leads: {
    rumor: { source: '帳房外的候客', label: '聽帳房外的傳聞 · 免費',
      text: '有人說劇院派了一名新人來查原單，也有人說當天當值的抄寫員根本沒有出過劇院。' },
    testimony: { source: '市集帳房的證詞', label: '詢問受理調閱的帳房 · 查證 1 次',
      text: '「那天在我面前用抄寫員身分請求閱卷的，就是這位旅人。劇院後來回話，從沒派抄寫員來。」' },
    evidence: { source: '調閱簿與劇院值班簿', label: '核對調閱與值班紀錄 · 查證 1 次',
      text: '市集調閱簿留下了那次冒名申請，劇院的值班簿則記著抄寫員當時在場，沒有外派的登記。' }
  },
  defense: '我只想核清貨單上的字。請核對當日的調閱申請，以及原單是否離開過帳房。',
  finding: '冒用抄寫員身分成立', reason: '證詞與兩份登記都指向這次冒名申請。帳房確認原單仍在，裁決只處理冒用身分。'
};

const canDisguise = file => file.boat && !file.slip && !file.closed && !file.disguise;

const clues = {
  boat: ['問昨晚送貨的船夫', '船夫攤開兩隻手。「一趟就搬完了。真有一百隻，光抓回籠子就得抓到天亮。」'],
  slip: ['向市集調閱原單', '原單寫著「紙王冠一百頂」。副本上那個「隻」字底下，依稀還看得出一個「頂」。']
};

export function advanceHoney(profile, action, day, tariff, confirmationDay) {
  if (profile?.stage !== 'complete' || activeExpedition(profile)) return null;
  const file = profile.honey ?? {};
  const record = (updates, label) => change({ ...profile, honey: { ...file, ...updates } }, label);
  if (action === confirmHoneyDisguise) {
    if (file.disguise) return { notice: '這次冒名已有紀錄，可查看冒名盤查。' };
    if (!canDisguise(file)) return { notice: '先問過船夫，原單尚未調閱時才會出現這個選項。' };
    if (confirmationDay !== day) return { notice: '確認卡已跨日。請重新核對冒名的代價。' };
    const admitted = expeditionBonuses(profile).negotiate;
    return record({ disguise: { ...disguise, day, admitted }, ...(admitted && { slip: day }) }, admitted
      ? '冒用劇院抄寫員身分閱覽原單' : '冒用劇院抄寫員身分，帳房識破並拒絕閱覽');
  }
  if (action === correctHoneyRegister || action.startsWith(inquiryPrefix)) {
    const incident = file.disguise;
    const inquiry = file.disguiseInquiry ?? {};
    if (incident?.event !== disguise.event) return { notice: '查無這次冒用身分的案卷。' };
    if (action === correctHoneyRegister) {
      if (!inquiryVerdict(inquiry, incident)) return { notice: '守衛裁決後才可更正冒名紀錄。' };
      if (sameIncident(inquiry.correction, incident)) return { notice: '帳房已更正這次調閱登記。' };
      const correction = { day, event: incident.event, transferDay: incident.day };
      return record({ disguiseInquiry: { ...inquiry, correction } }, '以旅人身分向帳房更正冒名登記');
    }
    return advanceInquiry(profile, action.slice(inquiryPrefix.length), day, tariff, confirmationDay, {
      incident, inquiry, details: disguiseDetails, update: disguiseInquiry => ({ honey: { ...file, disguiseInquiry } })
    });
  }
  if (action === 'honey-cargo' && !file.cargo) {
    return record({ cargo: day }, '抄下劇院那趟船的載運紀錄');
  }
  if (action === 'honey-net') {
    if (file.net || profile.notes?.pot === undefined) return null;
    return record({ net: day }, '在釣魚手記裡畫下劇院的卸貨口');
  }
  if (file.closed) return null;
  const step = action.slice('honey-'.length);
  if (Object.hasOwn(clues, step) && !file[step]) {
    return investigate(profile, day, { honey: { ...file, [step]: day } }, clues[step][0]);
  }
  if (!file.slip || !file.boat) return null;
  if (step === 'hide' && !file.hidden) return record({ hidden: day }, '替抄寫員收起運輸單副本');
  if (step === 'return' && file.hidden && !file.returned) return record({ returned: day }, '陪抄寫員送回副本');
  if (step !== 'report' || (file.hidden && !file.returned)) return null;
  return settleCommission({ ...profile, honey: { ...file, closed: day } }, day, '替劇院更正貨單，收下署名海報', tariff);
}

export function honeyScene(profile, day, tariff, page = 'honey') {
  const file = profile.honey ?? {};
  if (page === 'honey-disguise' && canDisguise(file)) {
    const { fine } = assessFine(profile, tariff, true);
    const admitted = expeditionBonuses(profile).negotiate;
    return {
      lines: ['### 冒用劇院抄寫員身分',
        '**身分與對象**　你將在市集帳房自稱劇院抄寫員，要求查閱原單。',
        `**查驗**　魅力＋幸運合計達 ${negotiationThreshold} 可先閱覽原單。你目前${admitted ? '可以通過帳房的問話' : '會被當場識破，帳房會拒絕閱覽'}。`,
          `**代價**　帳房會記下這次冒名請求，劇院核對後可循證詞與物證盤查。申辯前不扣款，裁決成立才按當日合法委託報酬的 60% 罰款（今日 ${fine} 銀），最多扣現金餘額。`,
        '仍可用旅人身分向市集合法調閱。裁決後可免費到帳房更正登記。'],
      actions: [[confirmHoneyDisguise, '確認冒用抄寫員身分']]
    };
  }
  if (page === 'honey-inquiry' && file.disguise?.event === disguise.event) {
    const incident = file.disguise;
    const inquiry = file.disguiseInquiry ?? {};
    const opening = incident.admitted ? `**冒名紀錄**　${incident.day}，帳房先准許閱覽，事後查出是冒用${incident.identity}身分。` :
      `**冒名紀錄**　${incident.day}，帳房識破冒用${incident.identity}身分，拒絕閱覽。`;
    const { lines, actions, verdict } = inquiryScene(profile, day, tariff, {
      incident, inquiry, details: disguiseDetails, prefix: inquiryPrefix, opening
    });
    if (verdict) {
      if (sameIncident(inquiry.correction, incident)) {
        lines.push(`**補救完成 · ${inquiry.correction.day}**　帳房把冒名登記更正為旅人身分，原調閱與裁決紀錄仍在案卷。`);
      } else {
        lines.push('可免費以旅人身分回到帳房更正登記。');
        actions.push([correctHoneyRegister, '以旅人身分更正登記']);
      }
    }
    return { lines, actions };
  }
  const left = dailyInvestigations - investigationsUsed(profile, day);
  const available = commissionAvailable(profile, day);
  const lines = ['### 王冠上的蜂蜜 · 劇院貨單',
    '啵啵把一張貨單推過來。「公主訂了一百隻王冠蛙，劇院卻只收到一隻。那九十九隻呢？」',
    `今日深入查證剩 ${left}/${dailyInvestigations} 次　｜　交差剩 ${available ? 1 : 0}/1 次`,
    '-# 各案共用額度。早上 05:00 更新，已查到的線索會留下來。'];
  const actions = [];
  if (file.cargo) {
    lines.push('**金牙船運簿**　活物那欄只寫了一隻王冠蛙。另一箱裝的是道具，交給了劇院的服裝師。',
      file.slip ? '把原單攤在旁邊，兩筆貨終於都對上了。' : '船運簿沒寫道具有幾件。還得看過採購原單，才知道那個「一百」算的是什麼。');
  } else if (!file.closed) lines.push('葛魯那兒有船運簿。從王冠蛙的行情頁就能翻閱，查這一頁不花額度。');
  if (file.net) lines.push('**釣魚手記**　蜂蜜罐掛上網的地方，正好就在劇院的卸貨口。岸邊還黏著一角金紙。');
  else if (profile.notes?.pot !== undefined) {
    lines.push('你記得那罐蜜。把手記攤開，也許能對上送貨的地點。');
    actions.push(['honey-net', '對照釣魚手記 · 免費']);
  } else lines.push('-# 在雲岸釣魚，寫下〈沾了蜜的網〉後，還能回來補一條筆記。');
  for (const [id, [label, detail]] of Object.entries(clues)) {
    if (file[id]) lines.push(`**${id === 'boat' ? '證詞' : '物證'}**　${detail}`);
    else if (left) actions.push([`honey-${id}`, `${label} · 查證 1 次`]);
  }
  const followup = file.disguise ? ['honey-inquiry', '查看冒名盤查'] :
    canDisguise(file) ? ['honey-disguise', '查看偽裝選項'] : undefined;
  if (file.closed) {
    lines.push('**已結案**　道具師一數，一百頂紙冠，一頂也沒少。唯一的王冠蛙堅持等海報印上自己的名字才肯上臺。',
      '你帶回一張海報。領銜主演「呱呱」旁邊，蓋著一枚小小的蜜色掌印。');
    if (file.returned) lines.push('下回再見，抄寫員已經學會把「頂」寫得又大又圓。');
    if (profile.playbills?.['honey-1']) lines.push('你認得那枚掌印。那晚在臺上，正是你把筆遞給牠的。');
  } else if (file.boat && file.slip) {
    if (file.hidden && !file.returned) {
      lines.push('劇院捎來口信，請你去說明副本的下落。抄寫員攥著帽沿。「你陪我去，好嗎？我自己跟他們說。」');
      actions.push(['honey-return', '陪他送回副本']);
    } else {
      if (file.returned) lines.push('抄寫員站到櫃檯前。「那個字是我改的。我聽見箱子裡有蛙叫，還以為原單寫錯了。」');
      else lines.push('抄寫員低頭看著自己的鞋。「那個『隻』是我改的。你能不能先替我把副本收起來？」',
        '-# 若先收起副本，劇院會請你說明。送回副本前不能交差。');
      if (available) actions.push(['honey-report', `更正貨單並交差 · +${tariff.reward} 銀`]);
      else lines.push('今天已交過差。明早五點後再來，貨單會替你留著。');
      if (!file.hidden) actions.push(['honey-hide', '先收起副本']);
    }
  } else if (!left) lines.push('今天已查了兩次，明早五點後再接著查吧。');
  else lines.push('等船夫的證詞和市集的原單都到手，再回來對一對。');
  return { lines, actions, followup };
}
