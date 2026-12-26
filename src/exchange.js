import { activeExpedition, change, residence } from './first-night.js';

// Five quotations and one close per Taiwan calendar day. Before 08:00 the
// latest public information is still yesterday's close, even after game reset.
const hours = [8, 11, 14, 17, 20, 23];
const dayMs = 86_400_000;
const dateOf = day => new Date(day * dayMs).toISOString().slice(0, 10);
export const contracts = {
  slime: ['史萊姆', 30, 1, '水道工頭又來借史萊姆清淤了。', '下水道封了，清淤的活得等一等。'],
  mushroom: ['尖叫蘑菇', 45, 2, '藥鋪門口排了一整隊來買菇的人。', '雨後到處都是菇，藥鋪連籃子都裝滿了。'],
  hen: ['黃金雞', 120, 3, '金匠正挨家挨戶收金蛋呢。', '雞舍外頭掛了個牌子，說要罷工到加菜為止。'],
  wolf: ['月影狼', 180, 3, '獵隊要進山，正到處找能帶路的狼。', '今晚獵隊留在鎮上，狼也放假啦。'],
  unicorn: ['獨角獸', 350, 3, '王室遊行打算多借幾匹獨角獸。', '典禮搬進大廳，門太矮，獨角獸進不去。'],
  goblin: ['哥布林', 65, 4, '礦坑又開了一條支道，缺人推車。', '新礦脈挖到頭了，工頭正在退工具。'],
  ghost: ['幽靈', 90, 4, '守墓人想多請幾位幽靈值夜。', '墓園的長明燈修好了，夜班只留一位。'],
  dragon: ['幼龍', 500, 5, '王室窯場在招會噴火的小傢伙。', '窯場屋頂燒穿了，聽說這個月先用柴火。'],
  chest: ['寶箱怪', 150, 5, '新遺跡開門在即，門口還缺幾隻寶箱怪。', '遺跡入口塌了，寶箱怪全搬回來了。'],
  frog: ['王冠蛙', 20, 5, '有人說王子就藏在那群青蛙裡，池邊擠滿了人。', '王子親自出來闢謠了，找青蛙的人少了好多。']
};
const keys = Object.keys(contracts);
const hourLabel = hour => `${String(hour).padStart(2, '0')}:00`;

export function exchangeSlot(now) {
  const taiwan = Number(now) + 8 * 3_600_000;
  const day = Math.floor(taiwan / dayMs);
  const hour = new Date(taiwan).getUTCHours();
  return day * hours.length + hours.findLastIndex(h => hour >= h);
}

// Stable town-wide draws. A delayed opening and a continuously running bot
// advance through exactly the same slots without consuming the player's RNG.
function sample(seed, period, stream) {
  let n = (seed + Math.imul(period, 0x9e3779b1) + Math.imul(stream, 0x85ebca77)) | 0;
  n = Math.imul(n ^ (n >>> 16), 0x7feb352d);
  n = Math.imul(n ^ (n >>> 15), 0x846ca68b);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function weeklyDemand(seed, day) {
  const week = Math.floor((day - 4) / 7); // Monday
  const subject = keys[Math.floor(sample(seed, week, 0) * keys.length)];
  const direction = sample(seed, week, 1) < 0.5 ? -1 : 1;
  const rumor = direction * (sample(seed, week, 2) < 0.68 ? 1 : -1);
  return { week, subject, direction, headline: contracts[subject][rumor > 0 ? 3 : 4] };
}

function batch(seed, slot, last) {
  const day = Math.floor(slot / 6);
  const { week, subject, direction, headline } = weeklyDemand(seed, day);
  const prices = {};
  keys.forEach((key, i) => {
    const [, base, volatility] = contracts[key];
    const demand = 0.8 + 0.4 * sample(seed, Math.floor(week / 4), 10 + i);
    const weather = (sample(seed, day, 20 + i) - 0.5) * 0.025;
    const movement = (sample(seed, slot, 30 + i) - 0.5) * 0.023 * volatility;
    const target = base * (demand + (key === subject ? direction * 0.08 : 0));
    const old = last?.[key] ?? base;
    const value = old + (target - old) * 0.09 + base * (weather + movement);
    prices[key] = last ? Math.max(1, Math.round(value)) : base;
  });
  return { prices, subject, headline };
}

export function openExchange(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS exchange_quotes (
    slot INTEGER PRIMARY KEY, model INTEGER NOT NULL, seed INTEGER NOT NULL, board TEXT NOT NULL
  )`);
  const latest = db.prepare('SELECT * FROM exchange_quotes WHERE slot <= ? ORDER BY slot DESC LIMIT 6');
  const save = db.prepare('INSERT INTO exchange_quotes VALUES (?, 1, ?, ?)');
  const town = db.prepare('SELECT COALESCE((SELECT seed FROM exchange_quotes LIMIT 1), random() & 2147483647) AS seed');
  return function readBoard(now) {
    const slot = exchangeSlot(now);
    const own = !db.isTransaction;
    if (own) db.exec('BEGIN IMMEDIATE');
    try {
      let rows = latest.all(slot);
      if (rows[0]?.slot !== slot) {
        const { seed } = town.get();
        let prices = rows.length ? JSON.parse(rows[0].board).prices : undefined;
        for (let n = (rows[0]?.slot ?? slot - 1) + 1; n <= slot; n++) {
          const board = batch(seed, n, prices);
          save.run(n, seed, JSON.stringify(board));
          prices = board.prices;
        }
        rows = latest.all(slot);
      }
      const history = rows.map(row => ({
        slot: row.slot, date: dateOf(Math.floor(row.slot / 6)), time: hourLabel(hours[row.slot % 6]),
        ...JSON.parse(row.board)
      }));
      // The public headline is from the persisted quote. Only the investigation
      // handler uses the underlying demand, and only for the published week.
      const { week, direction } = weeklyDemand(rows[0].seed, Math.floor(slot / 6));
      const issue = { id: dateOf(week * 7 + 4), subject: history[0].subject,
        headline: history[0].headline, demand: direction > 0 ? 'high' : 'low' };
      if (own) db.exec('COMMIT');
      return { ...history[0], open: slot % 6 !== 5, history, issue };
    } catch (error) {
      if (own) db.exec('ROLLBACK');
      throw error;
    }
  };
}

export const orderPattern = /^trade-([a-z]+)-(buy|sell)-([1-8])-(\d+)$/;
export const reminderPattern = /^cottage-(mute|restore)-([a-z]+)$/;

export function setReminder(profile, action) {
  const match = reminderPattern.exec(action);
  if (!match || !Object.hasOwn(contracts, match[2]) || profile?.stage !== 'complete' ||
      activeExpedition(profile) || residence(profile).index !== 0) return;
  const muted = match[1] === 'mute';
  if (Boolean(profile.exchange?.muted) === muted) return;
  return change({ ...profile, exchange: { ...profile.exchange, muted } },
    muted ? '請葛魯先別提醒買房' : '請葛魯提醒你先存房款');
}

function proceeds(gross) {
  return gross - Math.ceil(gross / 50);
}

// Each species is sold as a separate order, so round each fee before summing.
export function portfolio(book, prices) {
  let net = 0;
  let cost = 0;
  for (const [id, held] of Object.entries(book?.holdings ?? {})) {
    net += proceeds(held.units * prices[id]);
    cost += held.cost;
  }
  return { net, unrealized: net - cost };
}

export function orderDetails(profile, board, action) {
  const match = orderPattern.exec(action);
  if (!match || !Object.hasOwn(contracts, match[1]) || profile?.stage !== 'complete' || activeExpedition(profile)) return;
  const [, key, side, quantity, slot] = match;
  const count = Number(quantity);
  const buy = side === 'buy';
  const book = profile.exchange ?? {};
  const held = book.holdings?.[key] ?? { units: 0, cost: 0 };
  const spent = book.date === board.date ? book.spent : 0;
  const price = board.prices[key];
  const gross = count * price;
  const fee = Math.ceil(gross / 50);
  const silver = buy ? -gross - fee : proceeds(gross);
  const balance = profile.balance + silver;
  let notice;
  if (!board.open) notice = '交易所已收盤。下次開市是早上八點。';
  else if (slot !== String(board.slot)) notice = '報價已更新。請重新選擇份數，核對新總額。';
  else if (buy && spent + gross > 600) notice = '今天買入的本金會超過 600 銀，請減少份數。';
  else if (buy && held.units + count > 8) notice = '每種契約最多持有 8 份。';
  else if (!buy && held.units < count) notice = '你手上的契約不夠賣這麼多份。';
  else if (balance < 100) notice = '成交後身上要留 100 銀。請調整份數。';
  if (notice) return { notice };
  // Keep the entire remaining cost in whole silver. A final sale takes all residual rounding.
  const cost = buy ? 0 : Math.round(held.cost * count / held.units);
  const units = held.units + (buy ? count : -count);
  const holdings = { ...book.holdings };
  if (units) holdings[key] = { units, cost: held.cost + (buy ? -silver : -cost) };
  else delete holdings[key];
  const profit = buy ? 0 : silver - cost;
  const exchange = { ...book, holdings, date: board.date, spent: spent + (buy ? gross : 0),
    realized: (book.realized ?? 0) + profit };
  const label = `${buy ? '買入' : '賣出'}${contracts[key][0]} ×${count} · 每份 ${price} 銀 · 手續費 ${fee} 銀`;
  return change({ ...profile, exchange, balance }, label, silver);
}

export function exchangeScene(board, key, profile, pending) {
  const { date, time, prices, open, history, headline, subject } = board;
  const next = open ? `${hourLabel(hours[board.slot % 6 + 1])}${board.slot % 6 === 4 ? ' 收盤' : ' 更新'}` : '08:00 開市';
  const menu = Object.fromEntries(keys.map(id => [id, `${contracts[id][0]} · ${prices[id]} 銀`]));
  const lines = ['### 葛魯的金牙魔物交易所',
    `**${open ? '開市' : '已收盤'}**　${date} ${time}　│　${next}`,
    `> **本週耳聞 · ${contracts[subject][0]}**\n> 「${headline}」`];
  const orders = {};
  const book = profile?.exchange;
  const spent = board.date === book?.date ? book.spent : 0;
  const reminder = key && profile && residence(profile).index === 0;
  lines.push(`本交易日買入 ${spent}/600 銀　│　已實現損益 ${book?.realized ?? 0} 銀`);
  if (key) {
    const [name, , risk] = contracts[key];
    lines.push(`**${name}　${prices[key]} 銀／份**　·　波動 ${risk}/5`, '最近報價　·　由新到舊',
      ...history.map(row => `${row.date.slice(5)}　${row.time}　│　${row.prices[key]} 銀`));
    const held = book?.holdings?.[key];
    if (held) {
      const value = held.units * prices[key];
      lines.push(`持有 ${held.units} 份　·　平均成本 ${(held.cost / held.units).toFixed(2)} 銀　·　全賣預估損益 ${proceeds(value) - held.cost} 銀`);
    }
    if (open) {
      for (const side of ['buy', 'sell']) {
        for (let i = 1; i <= (side === 'buy' ? 8 - (held?.units ?? 0) : held?.units ?? 0); i++) {
          const action = `trade-${key}-${side}-${i}-${board.slot}`;
          orders[action] = `${side === 'buy' ? '買入' : '賣出'} ${i} 份`;
        }
      }
    }
    if (key === 'frog') lines.push(profile?.honey?.cargo
      ? '劇院那批貨只登記了一隻王冠蛙。葛魯敲了敲帳本。「我只記上了船的。訂了多少，得看原單。」'
      : '葛魯翻出一冊船運簿。「你也聽說劇院訂了整船的蛙？來，自己數數。」');
    if (reminder && !book?.muted) lines.push('葛魯說「還住旅館啊？先攢下買小屋的錢，想好了再簽也不遲。」');
    if (pending) {
      const result = orderDetails(profile, board, pending);
      if (result?.notice) lines.push(result.notice);
      else if (result?.profile) {
        lines.push(`**請核對這筆契約**　${result.label}`,
          `含費用共${result.silver < 0 ? '付' : '收'} ${Math.abs(result.silver)} 銀　·　成交後 ${result.profile.balance} 銀`);
        return { lines, menu, confirm: pending };
      }
    }
    lines.push('-# 買賣各收 2%，無條件進位到整銀。每種最多 8 份，成交後留 100 銀。賣出不退今日額度。');
  } else {
    lines.push('**每份報價**　·　銀幣');
    for (let i = 0; i < keys.length; i += 2) lines.push(`${menu[keys[i]]}　│　${menu[keys[i + 1]]}`);
    const owned = Object.entries(book?.holdings ?? {}).map(([id, held]) => `${contracts[id][0]} ×${held.units}`);
    if (owned.length) {
      const { net, unrealized } = portfolio(book, prices);
      lines.push(`**持有**　${owned.join('、')}`,
        `扣費後估值 ${net} 銀　│　帳面損益 ${unrealized} 銀`);
    }
  }
  lines.push('-# 台灣時間　08、11、14、17、20 時更新，23 時收盤。');
  return { lines, menu, orders, reminder };
}
