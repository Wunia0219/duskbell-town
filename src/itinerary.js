import { courts, courtProgress, hasFourCrowns } from './courts.js';
import { nextRedHeartAct, redHeartActs } from './red-heart-story.js';
import { mirrorAccess } from './mirror-duel.js';

export const visitPage = key => key === 'heart' ? 'red-heart' : `visit-${key}`;

export function itinerary(profile, current) {
  const routes = Object.entries(courts).map(([key, { suit }]) => {
    const { research, readActs = 0 } = courtProgress(profile, key);
    return { key, suit, research, readActs,
      crowned: profile.catalog.includes(`${suit}王冠`),
      missing: 19 - Object.keys(profile.relics?.[key]?.counts ?? {}).filter(id => id !== '20').length };
  });
  const here = routes.find(route => route.key === current);
  const four = hasFourCrowns(profile);
  const preview = (dest, note) => {
    if (dest === here) return null;
    const lines = [`**手帳**　${note}`];
    const staying = mirrorAccess(profile, here.key, nextRedHeartAct(here.research));
    const detour = mirrorAccess(profile, dest.key, nextRedHeartAct(dest.research));
    if (staying.qualified !== detour.qualified) {
      lines.push(`鏡戰資格　${here.suit}實訪 ${staying.visits} 趟，${dest.suit}實訪 ${detour.visits} 趟。改道後${detour.qualified ? '遇首領可選鏡戰' : '尚未達到鏡戰條件'}。`);
    }
    return { lines, action: visitPage(dest.key), label: `看看${dest.suit}王陵` };
  };
  if (!four) {
    const lowest = routes.filter(route => !route.crowned).sort((a, b) => a.research - b.research)[0];
    if (!here.crowned && here.research - lowest.research < 4) return null;
    const clue = lowest.research ? `${lowest.suit}研究已經記了 ${lowest.research} 點，還沒找到王冠。` : `${lowest.suit}那一頁還是空的。`;
    return preview(lowest, `${clue}要不要去那裡看看？`);
  }
  const unfinished = routes.filter(route => route.readActs < redHeartActs.length);
  const ready = unfinished.find(route => route.research >= redHeartActs[route.readActs].threshold);
  if (ready) {
    return { lines: [`**手帳**　${ready.suit}那本薄冊裡多了一頁，回鎮就能讀，不必再花一趟。`],
      action: ready.key === 'heart' ? 'story' : `story-${ready.key}`, label: `翻開${ready.suit}遺夢錄` };
  }
  if (unfinished.length) {
    const gap = route => redHeartActs[route.readActs].threshold - route.research;
    const next = unfinished.sort((a, b) => gap(a) - gap(b))[0];
    if (unfinished.includes(here) && gap(here) === gap(next)) return null;
    return preview(next, `${next.suit}研究再記 ${gap(next)} 點，就能讀到下一幕。`);
  }
  const next = routes.sort((a, b) => b.missing - a.missing)[0];
  if (next.missing === here.missing) return null;
  return preview(next, `${next.suit}的收藏冊還空了 ${next.missing} 格。去找找看嗎？`);
}
