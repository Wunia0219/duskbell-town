import { activeExpedition, change, commissionAvailable, settleCommission } from './first-night.js';
import { lifeJobs } from './life.js';
import { dailyInvestigations, investigate, investigationsUsed } from './residents.js';
import { reports } from './gazette-stories.js';
import { contracts } from './exchange.js';
import { adjustFactionStanding } from './faction-standing.js';

export const newsAction = /^news-(witness|proof|note|press|guild)-(\d{4}-\d{2}-\d{2})$/;
const factions = { press: '街坊', guild: '商會' };
const pageSize = 20;
const canAnnotate = (profile, story) => (profile.life?.mastery?.[story.job] ?? 0) > 0;

// Freeze the issue on the first saved lead. A new week may change the market,
// but it must never change what an older witness saw or who received that report.
export function advanceNews(profile, action, day, tariff, current) {
  const match = newsAction.exec(action);
  if (!match || profile?.stage !== 'complete' || activeExpedition(profile)) return;
  const [, step, id] = match;
  const saved = profile.issues?.[id];
  if (!saved && id !== current.id) return { notice: '這期已經換刊。先看看新一期吧，這次沒有扣額度。' };
  const file = saved ?? current;
  const story = reports[file.subject];
  const update = extra => ({ issues: { ...profile.issues, [id]: { ...file, ...extra } } });
  const title = `〈${story.title}〉`;
  if (step === 'note') {
    if (file.note || !canAnnotate(profile, story)) return;
    return change({ ...profile, ...update({ note: day }) }, `替${title}補上${lifeJobs[story.job].name}筆記`);
  }
  if (file.closed) return;
  if (step === 'proof' || step === 'witness') {
    if (file[step]) return;
    return investigate(profile, day, update({ [step]: day }), title + story[step]);
  }
  if (!file.witness || !file.proof) return;
  const standing = adjustFactionStanding(profile, step, 1);
  return settleCommission({ ...profile, ...update({ closed: day, sent: step }), standing }, day,
    `${title}交給${factions[step]}，聲望 +1`, tariff);
}

export function newsScene(profile, day, tariff, current, selected, page) {
  const issues = profile.issues ?? {};
  const file = issues[selected] ?? issues[current.id] ?? current;
  const { id, subject, headline } = file;
  const story = reports[subject];
  const [proof, finding] = story[file.demand];
  const left = dailyInvestigations - investigationsUsed(profile, day);
  const available = commissionAvailable(profile, day);
  const lines = [`### ${story.title}`,
    `**${id === current.id ? '本期' : '舊刊'} · ${id}　│　${contracts[subject][0]}**`,
    `> 酒館裡有人說「${headline}」`,
    `今日深入查證剩 ${left}/${dailyInvestigations} 次　│　交差剩 ${available ? 1 : 0}/1 次`];
  const actions = [];
  const offer = (step, label) => actions.push([`news-${step}-${id}`, label]);
  if (file.witness) lines.push(`**證詞**　${story.testimony}`);
  else if (left) offer('witness', `${story.witness} · 查證 1 次`);
  if (file.proof) lines.push(`**物證**　${proof}`);
  else if (left) offer('proof', `${story.proof} · 查證 1 次`);
  if (file.note) lines.push(`**生活旁註**　${story.note}`);
  else if (canAnnotate(profile, story)) offer('note', `補上${lifeJobs[story.job].name}筆記 · 免費`);
  else lines.push(`-# 做過一次${lifeJobs[story.job].name}就能補寫旁註，交差後也能寫。`);
  if (file.witness && file.proof) {
    lines.push(`**查證結果**　${finding}`);
    if (file.closed) {
      lines.push(`**${file.closed} 已交給${factions[file.sent]}**　${story[file.sent]}`);
    } else if (available) {
      lines.push(`這次的稿費是 ${tariff.reward} 銀。挑一處送去，能替你在那兒添 1 點聲望。`);
      offer('press', '貼上街坊布告欄');
      offer('guild', '送到商會櫃檯');
    } else lines.push('今天已交過差。明早五點後再來送稿，這期會替你留著。');
  } else if (!left) lines.push('今天已查了兩次。明早五點後再接著查吧。');
  else if (file.witness) lines.push('證詞記好了。再找件物證，看看兩邊說的能不能對上。');
  else if (file.proof) lines.push('物證到手了。還得找個在場的人，問清楚那天的情形。');
  else lines.push('先問問在場的人，再找件物證。兩樣都有了，就能把消息寫成報導。');
  lines.push(`**聲望**　街坊 ${profile.standing?.press ?? 0}　·　商會 ${profile.standing?.guild ?? 0}`,
    '-# 週一 08:00 隨行情換刊。查過或寫過旁註的舊刊都能續查。各案共用額度，每天 05:00 恢復。');
  const ids = Object.keys(issues).filter(key => key !== current.id).sort().reverse();
  const pages = Math.ceil(ids.length / pageSize);
  const requested = page ?? Math.floor(ids.indexOf(id) / pageSize);
  const index = Math.max(0, Math.min(requested, pages - 1));
  const menu = Object.fromEntries(ids.slice(index * pageSize, (index + 1) * pageSize).map(key => {
    const item = issues[key];
    return [key, `${key} · ${item.closed ? '已交' : '待續'} · ${reports[item.subject].title}`];
  }));
  return { lines, actions, menu, pages, index, subject, past: id !== current.id };
}
