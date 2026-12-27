import { achievements } from './achievements.js';
import { branches } from './alternate-endings.js';
import { companions } from './companion-stories.js';
import { maxBond } from './companions.js';
import { courtProgress, courts } from './courts.js';
import { encounters } from './encounters.js';
import { notes, unlockedNotes } from './field-notes.js';
import { plays } from './playbill.js';
import { collectionSize, relics } from './relics.js';
import { districts } from './street-stories.js';
import { walkIndex } from './town-walks.js';

const count = obj => Object.keys(obj).length;
const sum = (rows, value) => rows.reduce((total, row) => total + value(row), 0);
const places = Object.keys(courts);
const size = {
  acts: sum(places, key => courts[key].acts.length),
  trails: sum(places, key => count(encounters[key])),
  town: sum(Object.values(districts), district => district.stories.length) + 2,
  life: count(notes), friends: count(companions) * 2, theater: count(plays)
};

// Rebuild the index from permanent records. Opening the book never awards a
// second point for a replay, an alternate ending, or another copy of a relic.
export function travelBook(profile) {
  const walks = walkIndex(profile);
  const books = places.map(key => courtProgress(profile, key));
  const entries = places.flatMap(key => Object.keys(encounters[key])
    .map(id => profile.encounters?.[key]?.[id]).filter(Boolean));
  const friends = Object.keys(companions).map(id => profile.friends?.[id]).filter(Boolean);
  const achieved = Object.values(achievements(profile)).flat();
  const endings = sum(books, book => Number(Boolean(book.endingDay)) +
    Object.keys(branches).filter(id => book.bookmarks?.[id]).length);
  const filled = {
    acts: sum(books, book => book.readActs ?? 0),
    trails: entries.length,
    town: walks.count + Number(Boolean(profile.purseCase?.closedDay)) + Number(Boolean(profile.honey?.closed)),
    life: Object.keys(notes).filter(id => profile.notes?.[id] !== undefined).length,
    friends: sum(friends, pet => Number(pet.choice !== undefined) + Number(pet.bond >= maxBond)),
    theater: Object.keys(plays).filter(id => profile.playbills?.[`${id}-0`] || profile.playbills?.[`${id}-1`]).length
  };
  const total = sum(Object.keys(size), key => size[key]);
  const read = sum(Object.keys(size), key => filled[key]);
  const waiting = entries.filter(record => record.choice === undefined).length;
  const pending = unlockedNotes(profile).filter(id => profile.notes?.[id] === undefined).length;
  const page = key => `${filled[key]}/${size[key]}`;
  const lines = [`### 旅人書架 · ${read}/${total}`,
    read === total ? '奶油把書脊上的線收緊，留了張空白扉頁給你。「這一頁，寫你的名字。」'
      : '奶油把一枚小銅鈴夾在書頁間。「讀到哪兒，就把它挪到哪兒。下次一搖就找著了。」',
    `**四王遺夢**　${page('acts')} 幕　·　**沿途見聞**　${page('trails')} 則`,
    `**城鎮奇遇**　${page('town')} 則　·　**生活手記**　${page('life')} 則`,
    `**夥伴短篇**　${page('friends')} 篇　·　**愚者之夜**　${page('theater')} 齣`,
    '-# 每位夥伴的第一次談心和滿親密紀念各算一篇。同一齣戲只收一次。',
    `**另冊**　結局 ${endings}/${places.length * (1 + count(branches))}　│　收藏 ${collectionSize(profile)}/${sum(places, key => relics[key].length)}　│　成就 ${achieved.filter(item => item.value === item.goal).length}/${achieved.length}`];
  const next = [];
  if (waiting) {
    const court = places.find(key => Object.keys(encounters[key]).some(id => {
      const entry = profile.encounters?.[key]?.[id];
      return entry && entry.choice === undefined;
    }));
    lines.push(`> 有 ${waiting} 則見聞已經帶回來了，還能補寫當時的選擇。`);
    next.push([`chronicle-${court}`, `補寫${courts[court].suit}見聞`]);
  }
  if (pending) lines.push(`> 還有 ${pending} 則生活手記可以動筆，不花生活次數。`);
  if (walks.available) lines.push(`> 鎮上有 ${walks.available} 處能聽到新故事。`);
  if (!read && !pending) lines.push('> 想寫第一頁？去鐘樓附近散散步，或採一把藥草回來。');
  if (walks.first) next.push([`street-${walks.first}`, `去${districts[walks.first].name}散步`]);
  return { lines, next, read, total, filled };
}
