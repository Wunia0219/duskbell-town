import { activeExpedition, change } from './first-night.js';
import { courts, courtProgress, hasFourCrowns, hasStorybook, saveProgress } from './courts.js';
import { crownClueResearch, crownResearch, redHeartResearchCap } from './red-heart-story.js';

const grades = ['普通', '精良', '稀有', '史詩', '傳說'];
const crown = 20;
export const relics = {
  heart: [
    '銀兔鬍鬚', '工坊號碼牌', '磨舊的銼刀', '藍莓酒塞',
    '糖霜小匙', '銀屑玻璃瓶', '折耳懷錶', '燭台托盤',
    '伊恩的量杯', '刻花袖扣', '逆走的秒針', '雙兔印模',
    '月光酒壺', '婚禮的試戒', '永夜發條', '銀匠的刻刀',
    '兩人份的誓詞', '不熄的燭芯', '工坊第一枚門鈴', '紅心王冠'
  ],
  club: [
    '牧場銅哨', '雲岸石子', '鐘塔鉚釘', '半截綠緞帶',
    '綁腿皮扣', '雲雀尾羽', '褪色的隊旗', '騎士馬刺',
    '授勳肩章', '晴空羅盤', '風車的心軸', '雲海航圖',
    '塔頂的日晷', '倒流的瓶中河', '斷劍的劍穗', '晨光護腕',
    '天河第一滴雨', '永晝鐘舌', '飛向地面的星星', '梅花王冠'
  ],
  spade: [
    '宴會座次牌', '黑羽筆尖', '銀餐叉', '半張菜單',
    '烏鴉腳環', '薔薇花押', '蒙眼的棋兵', '空白請帖',
    '舞會面具', '藏信的杯底', '騎士團長的扣針', '緋色領巾',
    '說真話的酒杯', '第十三席的名牌', '宴廳的暗門環', '無主的爵印',
    '鏡中來客的手套', '不凋的紅玫瑰', '摘冠者的黑羽', '黑桃王冠'
  ],
  diamond: [
    '書脊布條', '銅製頁夾', '短鉛筆', '紅蠟碎片',
    '藏書票', '蝶翼書籤', '借閱木牌', '琥珀墨水瓶',
    '月曆的夾頁', '抄書人的眼鏡', '鎏金裁紙刀', '未署名的信',
    '封蠟火漆印', '倒寫的索引', '萬世的筆記', '蝴蝶標本盒',
    '無字書的扉頁', '記得名字的墨', '最後一枚封蠟', '方塊王冠'
  ]
};

// Local game days are already adjusted for the 05:00 boundary.
const elapsed = (from, day) => from ? Math.max(0, (Date.parse(day) - Date.parse(from)) / 86400000) : 0;
const age = (profile, day) => 1 + elapsed(profile.enrolledDay ?? profile.departureDay, day);
const name = (key, id) => relics[key][id - 1];
const ids = Array.from({ length: crown }, (_, i) => i + 1);

export function rollRelics(random = Math.random) {
  return Array.from({ length: 2 }, () => {
    const roll = random();
    const tier = [0.60, 0.85, 0.95, 0.99, 1].findIndex(limit => roll < limit);
    return 1 + tier * 4 + Math.floor(random() * 4);
  });
}

function ledger(profile, key) {
  const book = profile.relics?.[key] ?? {};
  const counts = { ...book.counts };
  if (profile.catalog.includes(name(key, crown))) counts[crown] ??= 1;
  return { ...book, counts, wishes: { ...book.wishes } };
}

export function collectionSize(profile) {
  return Object.keys(courts).reduce((sum, key) => sum + Object.keys(ledger(profile, key).counts).length, 0);
}

export function courtVisits(profile, key) {
  return profile.relics?.[key]?.visits ?? courtProgress(profile, key).research ?? 0;
}

export function successfulExpeditions(profile) {
  return profile.successfulTrips ?? Object.keys(courts).reduce((sum, key) => sum + courtVisits(profile, key), 0);
}

function target(book) {
  return book.target ?? ids.findLast(id => id !== crown && !book.counts[id]);
}

// Only a wish with at least one successful trip has a running clock.
function clock(record, day) {
  if (!record) return { days: 0, grace: 7, misses: 0 };
  const span = elapsed(record.since, day);
  const spent = record.paused ? Math.min(record.grace, span) : 0;
  return { days: record.days + (record.paused ? spent : span),
    grace: record.grace - spent, misses: record.misses };
}

export function switchWish(profile, action, day) {
  const match = /^wish-(heart|club|spade|diamond)-([1-9]|1[0-9])$/.exec(action);
  if (!match || profile?.stage !== 'complete' || activeExpedition(profile)) return null;
  const [, key, number] = match;
  const id = Number(number);
  const book = ledger(profile, key);
  const old = target(book);
  if (old === id || book.counts[id]) return null;
  for (const subject of [old, id]) {
    const record = book.wishes[subject];
    if (record) book.wishes[subject] = { ...clock(record, day), since: day, paused: subject === old };
  }
  book.target = id;
  return change({ ...profile, relics: { ...profile.relics, [key]: book } }, `在心願箋上寫下「${name(key, id)}」`);
}

function wishState(profile, book, day) {
  const id = target(book);
  if (!id) return {};
  const time = clock(book.wishes[id], day);
  const late = age(profile, day) >= 549 && hasFourCrowns(profile) && hasStorybook(profile) && collectionSize(profile) >= 76;
  const threshold = late ? 3 : time.days >= 56 ? 6 : 16;
  return { id, time, due: time.misses >= threshold, threshold };
}

export function wishLine(profile, key, day) {
  const { id, time, due, threshold } = wishState(profile, ledger(profile, key), day);
  if (!id) return '這座王陵的心願都已經實現了。';
  const note = due ? '下次成功就能帶回來。' : !time.misses ? '第一次平安回來，就替你記上日期。' :
    `找了 ${time.days} 天，${time.misses} 趟沒找到。滿 ${threshold} 趟後，下次成功就能帶回來。`;
  return `心願 · ${name(key, id)}　${note}`;
}

export function crownTrips(profile, key) {
  const book = ledger(profile, key);
  const done = book.afterClue ?? Math.max(0, courtProgress(profile, key).research - crownClueResearch);
  return Math.max(1, (book.returnPoints >= 4 ? 1 : crownResearch - crownClueResearch) - done);
}

export function collect(profile, key, day, drops) {
  const book = ledger(profile, key);
  const before = courtProgress(profile, key).research;
  const wish = wishState(profile, book, day);
  const days = age(profile, day);
  const catchUp = days >= 85 && (!profile.catchUpDay || elapsed(profile.catchUpDay, day) >= 7);
  const first = book.first ?? profile.firstVisits?.[key] ?? (key === 'heart' ? profile.departureDay : undefined)
    ?? profile.expedition?.day ?? day;
  const available = Math.max(0, Math.floor((elapsed(first, day) - 112) / 14) - (book.returnPoints ?? 0));
  const regular = Math.min(redHeartResearchCap, before + 1);
  const bonus = Math.min(3, available, redHeartResearchCap - regular);
  const gap = Math.min(redHeartResearchCap, Math.floor(days * 31 / 548)) - regular - bonus;
  const extra = catchUp ? Math.max(0, Math.min(2, gap)) : 0;
  const research = regular + bonus + extra;
  book.first = first;
  book.visits = (book.visits ?? before) + 1;
  book.returnPoints = (book.returnPoints ?? 0) + bonus;
  book.afterClue = before >= crownClueResearch ? (book.afterClue ?? before - crownClueResearch) + 1 : 0;
  const guarantee = before >= crownClueResearch && !book.counts[crown] &&
    (book.afterClue >= crownResearch - crownClueResearch || book.returnPoints >= 4);
  let size = collectionSize(profile);
  const targetSize = Math.min(80, Math.floor(days * 96 / 731));
  let helped = extra > 0;
  let newCrown = false;
  const rewards = [];
  if (research > before) rewards.push(`${courts[key].suit}研究 +${research - before}`);
  if (bonus + extra) rewards.push(`含補記 ${bonus + extra} 點`);
  for (const [slot, natural] of drops.entries()) {
    const fixed = slot === 0 && guarantee ? crown : slot === 1 && wish.due ? wish.id : undefined;
    let id = fixed ?? natural;
    let note = fixed ? (slot ? '心願' : '王冠線索') : '';
    if (!fixed && catchUp && size < targetSize && book.counts[id]) {
      const missing = ids.find(i => i !== crown && !book.counts[i]);
      if (missing) {
        id = missing;
        helped = true;
        note = '補登';
      }
    }
    if (!book.counts[id]) {
      size++;
      if (id === crown) newCrown = true;
      delete book.wishes[id];
      if (book.target === id) delete book.target;
      if (!note) note = '新收藏';
      if (size === 80) rewards.push('獲得稱號「愚者行宮」');
    }
    book.counts[id] = (book.counts[id] ?? 0) + 1;
    rewards.push(name(key, id) + (note ? `（${note}）` : ''));
  }
  if (wish.id && !book.counts[wish.id]) {
    book.wishes[wish.id] = { ...wish.time, since: day, misses: wish.time.misses + 1 };
  }
  const resumed = target(book);
  if (book.wishes[resumed]?.paused) book.wishes[resumed] = { ...clock(book.wishes[resumed], day), since: day };
  const next = saveProgress(profile, key, { research });
  return { profile: { ...next, successfulTrips: successfulExpeditions(profile) + 1,
    relics: { ...profile.relics, [key]: book },
    ...(newCrown && { catalog: [...profile.catalog, name(key, crown)] }),
    ...(helped && { catchUpDay: day }) }, research, rewards, newCrown };
}

export function album(profile, key, day) {
  const book = ledger(profile, key);
  const size = collectionSize(profile);
  const lines = [`### ${courts[key].suit}收藏 · ${Object.keys(book.counts).length}/20　四陵 ${size}/80`,
    `成功探索 ${book.visits ?? courtProgress(profile, key).research} 趟　｜　研究 ${courtProgress(profile, key).research}/31`];
  if (size === 80) lines.push('**稱號 · 愚者行宮**　奶油把最後一張標籤貼正。「好了。明天換你帶我逛一圈。」');
  const choices = {};
  for (const [tier, grade] of grades.entries()) {
    const row = ids.slice(4 * tier, 4 * tier + 4).map(id => {
      if (book.counts[id]) return `${name(key, id)} ×${book.counts[id]}`;
      if (id !== crown && id !== target(book)) {
        const record = clock(book.wishes[id], day);
        choices[id] = `${name(key, id)} · ${grade}` + (record.misses ? ` · 未中 ${record.misses} 趟，寬限剩 ${record.grace} 天` : '');
      }
      return `〔${name(key, id)}〕`;
    });
    lines.push(`**${grade}**　${row.join('、')}`);
  }
  lines.push(wishLine(profile, key, day), '-# 〔〕裡是缺件。每趟成功帶回兩件，王冠另有線索。換心願會保留原先的趟數，舊心願最多再計七天。');
  return { lines, choices };
}

export function relicAppraisal(profile, key, selected) {
  const { counts } = ledger(profile, key);
  const owned = ids.filter(id => counts[id] > 0);
  const grade = id => grades[Math.floor((id - 1) / 4)];
  const choices = Object.fromEntries(owned.map(id => [id, `${name(key, id)} · ${grade(id)}`]));
  const lines = [`### 市集古物商 · ${courts[key].suit}收藏`,
    `已登錄 ${owned.length}/20 件。可免費核對收藏的品階與持有份數。`];
  const id = Number(selected);
  if (owned.includes(id)) {
    lines.push(`**${name(key, id)}**　${grade(id)} · ${courts[key].suit}王陵`,
      `持有 ${counts[id]} 件，圖鑑已登錄。收藏品留在背包。`);
  } else if (!owned.length) lines.push('目前還沒有這座王陵的收藏可供鑑定。');
  return { lines, choices };
}
