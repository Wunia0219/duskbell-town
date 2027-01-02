import { activeExpedition, change } from './first-night.js';
import { plays } from './playbill.js';
import { experienceGain } from './progression.js';
import { character } from './character.js';

const lineup = Object.keys(plays);
const firstFriday = Date.UTC(2026, 11, 25);
const fee = 40;
const improvisedLine = '台上的演員忘了下一句。你接住了那個停頓，臺下有人笑著替你拍了一下手。';
const canImprovise = (profile, show) => show.phase === 'climax' && !show.improvised && character(profile).values.charm >= 16;

// day is already the Taiwan game day. Friday, Saturday and Sunday share one play.
export function program(day) {
  const days = (Date.parse(day) - firstFriday) / 86400000;
  const week = Math.floor(days / 7);
  const slot = days - week * 7;
  const key = lineup[((week % lineup.length) + lineup.length) % lineup.length];
  return { key, play: plays[key], preview: slot === 0, open: slot === 1 || slot === 2,
    label: slot === 1 ? '週六場' : '週日場' };
}

export function advanceTheater(profile, action, day, cardDay) {
  if (profile?.stage !== 'complete') return null;
  if (activeExpedition(profile)) return { notice: '回鎮後再來劇院吧，座位先替你留著。' };
  if (cardDay !== day) return { notice: '場次已換，請先看今天的節目單。' };
  const { key, play, open } = program(day);
  if (!open) return { notice: '劇院週六、週日才開演。' };
  const current = profile.show?.day === day ? profile.show : undefined;
  const advance = (show, label) => change({ ...profile, show }, `〈${play.title}〉${label}`);
  if (!current) {
    if (action !== 'show-enter') return null;
    return advance({ key, day, phase: 'seated' }, '入席');
  }
  if (current.key !== key) return null;
  if (current.phase === 'seated' && action === 'show-rise') {
    return advance({ ...current, phase: 'turn' }, '揭幕');
  }
  if (current.phase === 'turn' && /^show-choose-[01]$/.test(action)) {
    const choice = Number(action.at(-1));
    return advance({ ...current, choice, phase: 'climax' }, play.routes[choice][0]);
  }
  if (action === 'show-improvise') {
    if (!canImprovise(profile, current)) return null;
    return advance({ ...current, improvised: true }, '替演員接了一句台詞');
  }
  if (current.phase !== 'climax' || action !== 'show-finish') return null;
  const xp = experienceGain(profile, day, 5);
  const show = { ...current, phase: 'curtain', xp };
  const bill = `${key}-${show.choice}`;
  const playbills = { ...profile.playbills, [bill]: day };
  const performanceNotes = current.improvised ? { playbillImprovisations: { ...profile.playbillImprovisations, [bill]: day } } : {};
  return change({ ...profile, show, playbills, ...performanceNotes, balance: profile.balance + fee, experience: profile.experience + xp },
    `〈${play.title}〉謝幕，經驗 +${xp}`, fee);
}

export function theaterScene(profile, day, replay) {
  const { key, play, open, preview, label } = program(day);
  const current = profile.show?.day === day ? profile.show : undefined;
  const lines = ['### 愚者之夜 · 暮鐘劇院'];
  const actions = [];
  const archive = {};
  const tickets = Object.entries(profile.playbills ?? {}).sort((a, b) => b[1].localeCompare(a[1]));
  for (const [id, date] of tickets) {
    const [title, choice] = id.split('-');
    const piece = plays[title];
    const [decision, result, after] = piece.routes[choice];
    archive[id] = `${piece.title} · ${decision}`;
    if (id === replay) {
      lines.push(`**${date} · 〈${piece.title}〉後記**`, piece.opening, piece.turn, `**${decision}**`, result);
      if (profile.playbillImprovisations?.[id] === date) lines.push(improvisedLine);
      lines.push(after, '-# 重讀不扣額度，也不重發謝幕禮。');
    }
  }
  if (Object.hasOwn(archive, replay)) return { lines, actions, archive, reading: true };
  if (!open) {
    lines.push(preview ? `**週五預告 · 〈${play.title}〉**` : '幕布拉上了。售票窗還亮著燈，隨時可以回來翻舊節目單。');
    if (preview) lines.push(play.opening);
    lines.push('週五公布劇目，週六、週日各演一場。台灣時間早上五點換場，兩天都能單獨入席。');
  } else {
    lines.push(`**${label} · 〈${play.title}〉**`);
    if (!current || current.phase !== 'curtain') {
      lines.push(`謝幕禮 ${fee} 銀、經驗 ${experienceGain(profile, day, 5)}。不扣王陵、生活或交差額度。`,
        '-# 可中途離席，請在台灣時間隔天 05:00 換場前回來謝幕。');
    }
    if (!current) {
      const last = tickets.find(([id]) => id.startsWith(key + '-'));
      if (last) lines.push('上次散場後，還有這麼一段。', play.routes[Number(last[0].at(-1))][2]);
      else lines.push('引座員替你掀開簾子。「還趕得上，前排有個空位。」');
      actions.push(['show-enter', '入席']);
    } else if (current.phase === 'seated') {
      lines.push('**入席**', play.opening);
      if (key === 'honey' && profile.honey?.closed) lines.push('你捏著那張署名海報，決定先不告訴啵啵。');
      else if (key === 'honey' && profile.honey?.hidden && !profile.honey.returned) {
        lines.push('抄寫員在後排朝你招手，指了指你口袋裡的副本。');
      }
      actions.push(['show-rise', '看向舞臺']);
    } else if (current.phase === 'turn') {
      lines.push('**異變**', play.turn);
      play.routes.forEach(([name], index) => actions.push([`show-choose-${index}`, name]));
    } else {
      const [decision, result, after] = play.routes[current.choice];
      if (current.phase === 'climax') {
        lines.push(`**高潮 · ${decision}**`, result);
        if (current.improvised) lines.push(improvisedLine);
        else if (canImprovise(profile, current)) actions.push(['show-improvise', '【魅力】替演員接一句']);
        actions.push(['show-finish', `謝幕 · 領 ${fee} 銀`]);
      } else {
        lines.push(`**謝幕 · ${decision}**`, after, `本場已領 ${fee} 銀、經驗 ${current.xp}。後記已收進節目單。`);
      }
    }
  }
  return { lines, actions, archive };
}
