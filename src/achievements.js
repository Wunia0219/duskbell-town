import { activeExpedition, change, homes, residence } from './first-night.js';
import { courtProgress, courts, hasStorybook } from './courts.js';
import { levelAt } from './character.js';
import { collectionSize } from './relics.js';
import { masteryLimit } from './life.js';
import { battleRecord, bossVictoryTitle } from './battle-recovery.js';
import { mirrorVictoryTitle } from './mirror-duel.js';

export const chapters = { town: '鎮上', courts: '往事', relics: '收藏', life: '手藝', friends: '相伴' };
const count = records => Object.keys(records ?? {}).length;
const entry = (title, hint, value, goal = 1) => ({ title, hint, value: Math.min(goal, Number(value) || 0), goal });
const flag = (title, hint, earned) => entry(title, hint, Boolean(earned));

// All evidence is permanent progress, so older travelers earn their marks without replaying a route.
export function achievements(profile) {
  const places = Object.entries(courts);
  const books = places.map(([key]) => courtProgress(profile, key));
  const endings = books.reduce((sum, book) => sum + Number(Boolean(book.endingDay)) + count(book.bookmarks), 0);
  const level = levelAt(profile.experience);
  const address = residence(profile).index;
  const size = collectionSize(profile);
  const craft = profile.life?.mastery ?? {};
  const friends = Object.values(profile.friends ?? {});
  const bond = Math.max(0, ...friends.map(friend => friend.bond));
  const tickets = Object.keys(profile.playbills ?? {});
  const titles = new Set(tickets.map(id => id.split('-')[0]));
  return {
    town: [
      flag('鐘聲又響了', '完成第一晚的委託', profile.stage === 'complete'),
      flag('親眼所見', '找到錢袋案的證詞和物證', profile.purseCase?.witness && profile.purseCase?.evidence),
      flag('物歸原主', '向啵啵交差', profile.purseCase?.closedDay),
      entry('走慣的路', '旅人等級', level, 80),
      entry('鞋底補了又補', '旅人等級', level, 100),
      ...['爐邊的雨聲', '麵包出爐以前', '請走廚房那扇門', '果園裡的小徑', '塔頂的風'].map((title, i) =>
        flag(title, `入住${homes[i + 1].name}`, address >= i + 1))
    ],
    courts: [
      ...places.flatMap(([, { king, suit }], i) => [
        flag(`${king}的第一頁`, `讀完${suit}第一幕`, books[i].readActs),
        flag(`寫給${king}的信`, `讀完${suit}圓滿結局`, books[i].endingDay)
      ]),
      flag('裝訂成冊', '讀完四陵共 32 幕', hasStorybook(profile)),
      entry('每一種可能', '讀過的不同結局', endings, 16)
    ],
    relics: [
      ...places.map(([, { suit }]) => flag(`${suit}的冠冕`, `登錄${suit}王冠`, profile.catalog.includes(`${suit}王冠`))),
      ...[1, 20, 40, 60, 80].map((goal, i) => entry(
        ['第一張標籤', '騰出一層架子', '半間收藏室', '再借一把梯子', '愚者行宮'][i], '不同的王陵收藏', size, goal)),
      flag('鐘樓來信', '讀完四冠終章', profile.finaleDay)
    ],
    life: [
      ...[['gather', '採集', '袖口的草香', '百草通'], ['fish', '釣魚', '浮標動了', '雲岸老手'],
        ['craft', '製作', '第一盒藥膏', '工坊師傅']].flatMap(([job, label, first, master]) => [
        flag(first, `第一次${label}`, craft[job]), entry(master, `${label}熟練`, craft[job], masteryLimit)
      ]),
      flag('三樣都試試', '採集、釣魚、製作各一次', craft.gather && craft.fish && craft.craft),
      ...[1, 10, 20].map((goal, i) => entry(['記得那天', '墨水用了一半', '手記的末頁'][i], '寫下的生活手記', count(profile.notes), goal))
    ],
    friends: [
      ...[1, 4, 8].map((goal, i) => entry(['多一雙腳印', '長凳坐滿了', '再添一張桌'][i], '結識的夥伴', friends.length, goal)),
      ...[300, 700, 1000].map((goal, i) => entry(['認得你的腳步', '一個眼神就懂', '留盞燈等你'][i], '與一位夥伴的親密', bond, goal)),
      flag('掌聲響起', '參加一次劇院謝幕', tickets.length),
      entry('每週的老位子', '看過的不同劇目', titles.size, 12),
      entry('再演一遍', '收錄的劇院後記', tickets.length, 24),
      flag('今晚人都到齊了', '讀完晚宴後記', profile.dinnerDay)
    ]
  };
}

const earned = item => item.value === item.goal;

function battleTitles(profile, key) {
  if (key !== 'courts') return {};
  const { bossWins } = battleRecord(profile);
  const titles = {};
  for (const court of Object.keys(courts)) {
    if (bossWins[court]) titles[`boss-${court}`] = bossVictoryTitle(court);
    if (profile.mirrorWins?.[court]) titles[`mirror-${court}`] = mirrorVictoryTitle(court);
  }
  return titles;
}

export function achievementPage(profile, key) {
  const groups = achievements(profile);
  const all = Object.values(groups).flat();
  const lines = [`### 旅人成就 · ${all.filter(earned).length}/${all.length}　｜　${chapters[key]}`];
  const choices = {};
  for (const [i, item] of groups[key].entries()) {
    const progress = item.goal === 1 ? '' : `　${item.value}/${item.goal}`;
    const wearing = item.title === profile.title;
    const label = earned(item) ? `◆ ${item.title} · ` : '◇ ';
    lines.push(`${label}${item.hint}${progress}${wearing ? '　〔佩戴中〕' : ''}`);
    if (earned(item) && !wearing) choices[i] = item.title;
  }
  for (const [id, title] of Object.entries(battleTitles(profile, key))) {
    lines.push(`◆ ${title}${profile.title === title ? '　〔佩戴中〕' : ''}`);
    if (profile.title !== title) choices[id] = title;
  }
  lines.push('-# ◆ 已達成。挑一個稱號，讓奶油替你寫在名字旁邊。換稱號不花銀幣。');
  return { lines, choices };
}

export function wearTitle(profile, action) {
  if (profile?.stage !== 'complete' || activeExpedition(profile)) return null;
  const match = /^title-([a-z]+)-([0-9]|off|(?:boss|mirror)-(?:heart|club|spade|diamond))$/.exec(action);
  if (!match || !Object.hasOwn(chapters, match[1])) return null;
  const [, key, index] = match;
  if (index === 'off') return profile.title ? change({ ...profile, title: null }, '收起稱號') : null;
  if (index.startsWith('boss-') || index.startsWith('mirror-')) {
    const title = battleTitles(profile, key)[index];
    return title && title !== profile.title ? change({ ...profile, title }, `戴上稱號「${title}」`) : null;
  }
  const item = achievements(profile)[key][index];
  if (!item || !earned(item) || item.title === profile.title) return null;
  return change({ ...profile, title: item.title }, `戴上稱號「${item.title}」`);
}
