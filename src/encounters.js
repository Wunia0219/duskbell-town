import { activeExpedition, change } from './first-night.js';
import { courts } from './courts.js';
import { heartEncounters } from './heart-encounters.js';
import { clubEncounters } from './club-encounters.js';
import { spadeEncounters } from './spade-encounters.js';
import { diamondEncounters } from './diamond-encounters.js';

export const encounters = {
  heart: heartEncounters, club: clubEncounters, spade: spadeEncounters, diamond: diamondEncounters
};
const benefits = ['本趟戰鬥生命上限 +2，進場時補滿', '本趟和平調查可直接讀到通行線索'];
const hasStory = (key, id) => Object.hasOwn(encounters, key) && Object.hasOwn(encounters[key], id);

// Draw only unrecorded scenes. The save holds the ID, not the random seed or the ending.
export function drawEncounter(profile, key, act, random = Math.random) {
  if (!Object.hasOwn(encounters, key)) return;
  const options = Object.keys(encounters[key]).filter(id =>
    encounters[key][id][0] <= act && !profile.encounters?.[key]?.[id]);
  if (options.length) return options[Math.floor(random() * options.length)];
}

function remember(profile, key, id, record) {
  const book = { ...profile.encounters?.[key], [id]: record };
  return { ...profile, encounters: { ...profile.encounters, [key]: book } };
}

// Called only in the same transaction as a successful room clear.
export function logEncounter(profile, expedition, day) {
  const { court: key, encounter: id, encounterChoice: choice, observed } = expedition;
  if (!hasStory(key, id) || profile.encounters?.[key]?.[id]) return profile;
  return remember(profile, key, id, { day, route: observed ? '和平調查' : '回合戰鬥',
    ...(choice !== undefined && { choice }) });
}

export function chooseEncounter(profile, action) {
  if (profile?.stage !== 'complete') return null;
  const match = /^(trail|recall)-([a-z]+)-([a-z]+)-([01])$/.exec(action);
  if (!match) return null;
  const [, mode, key, id, index] = match;
  if (!hasStory(key, id)) return null;
  const choice = Number(index);
  const event = encounters[key][id];
  const label = `〈${event[1]}〉· ${event[3 + choice][0]}`;
  const run = activeExpedition(profile);
  const recorded = profile.encounters?.[key]?.[id];
  if (mode === 'recall') {
    if (run || !recorded || recorded.choice !== undefined) return null;
    return change(remember(profile, key, id, { ...recorded, choice }), `補記${label}`);
  }
  if (run?.phase !== 'approach' || run.court !== key || run.encounter !== id ||
      run.encounterChoice !== undefined || recorded) return null;
  const bonuses = { ...run.bonuses };
  if (choice === 0) bonuses.health = (bonuses.health ?? 0) + 2;
  return change({ ...profile, expedition: { ...run, bonuses, encounterChoice: choice } }, label);
}

function scene(key, id, choice, mode) {
  const [, title, intro, ...routes] = encounters[key][id];
  const live = mode === 'trail';
  const lines = [`**${title}**`, intro];
  const actions = [];
  if (choice === undefined) {
    if (live) lines.push(`> ① ${benefits[0]}\n> ② ${benefits[1]}`, '-# 選一次即可。也能直接趕路，成功回鎮後再補寫見聞。');
    else lines.push('-# 那天你趕著過門。現在可以補寫一次，留在見聞裡，不影響已結束的探索。');
    routes.forEach(([label], index) => actions.push([`${mode}-${key}-${id}-${index}`, `${index ? '②' : '①'} ${label}`]));
  } else {
    const [label, result] = routes[choice];
    lines.push(`> **你**　${label}`, result);
    if (live) lines.push(`-# ${benefits[choice]}。回合戰鬥和和平調查都能走。`);
  }
  return { lines, actions };
}

export function trailScene(run) {
  if (run?.phase !== 'approach' || !hasStory(run.court, run.encounter)) return null;
  return scene(run.court, run.encounter, run.encounterChoice, 'trail');
}

export function encounterBook(profile, key, selected) {
  const saved = profile.encounters?.[key] ?? {};
  const ids = Object.keys(saved).filter(id => hasStory(key, id));
  const menu = Object.fromEntries(ids.map(id => [id, `${saved[id].choice === undefined ? '待補記' : '已記'} · ${encounters[key][id][1]}`]));
  const id = ids.includes(selected) ? selected : ids.find(item => saved[item].choice === undefined) ?? ids.at(-1);
  const lines = [`### ${courts[key].suit}沿途見聞 · ${ids.length}/${Object.keys(encounters[key]).length}`];
  if (!id) return { lines: [...lines, '下次入陵，試著在門前停一停。平安回來，就能把路上的小事記在這裡。'], actions: [], menu };
  const record = saved[id];
  const entry = scene(key, id, record.choice, 'recall');
  lines.push(`-# ${record.day}　·　${record.route}`, ...entry.lines);
  return { lines, actions: entry.actions, menu };
}
