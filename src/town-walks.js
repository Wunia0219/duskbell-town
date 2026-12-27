import { activeExpedition, change } from './first-night.js';
import { districts } from './street-stories.js';

function answered(profile, id) {
  return [0, 1].includes(profile.walks?.[id]);
}

// Scenes stay in order within a street. The other streets remain available while a lead is pending.
function progress(profile, key) {
  const { stories } = districts[key];
  const next = stories.findIndex(story => !answered(profile, story.id));
  const current = stories[next];
  const hint = current?.gate && !current.gate[1](profile) ? current.gate[0] : undefined;
  const count = current ? next : stories.length;
  return { count, hint, next: hint ? null : current, past: stories.slice(0, count) };
}

export function walkIndex(profile) {
  const labels = {};
  let count = 0;
  let available = 0;
  let first;
  for (const [key, district] of Object.entries(districts)) {
    const state = progress(profile, key);
    labels[key] = district.name + (state.next ? ' · 新' : '');
    count += state.count;
    if (state.next) {
      first ??= key;
      available++;
    }
  }
  return { labels, count, available, first };
}

export function chooseWalk(profile, action) {
  if (profile?.stage !== 'complete' || activeExpedition(profile)) return null;
  const match = /^walk-([a-z]+)-([a-z]+)-([01])$/.exec(action);
  if (!match || !Object.hasOwn(districts, match[1])) return null;
  const [, key, id, choice] = match;
  const { next } = progress(profile, key);
  if (!next || id !== next.id) return null;
  return change({ ...profile, walks: { ...profile.walks, [id]: Number(choice) } },
    `${districts[key].name}散步 · ${next.title}`);
}

export function streetScene(profile, key, selected) {
  const district = districts[key];
  const { past, next, hint, count } = progress(profile, key);
  const story = past.find(item => item.id === selected) ?? next ?? past.at(-1);
  const { labels } = walkIndex(profile);
  const lines = [`### ${district.name}散步 · ${count}/${district.stories.length}`];
  const actions = [];
  const menu = Object.fromEntries(past.map(item => [item.id, item.title]));
  if (story) {
    const intro = typeof story.opening === 'function' ? story.opening(profile) : story.opening;
    lines.push(`**${story.title}**`, intro);
    if (story === next) {
      lines.push('-# 選好就會記下來。散步不花銀幣，也不扣查證或交差次數。');
      story.choices.forEach(([label], i) => actions.push([`walk-${key}-${story.id}-${i}`, label]));
    } else {
      const [choice, reply] = story.choices[profile.walks[story.id]];
      lines.push(`> **你**　${choice}`, reply);
      if (next) actions.push([`street-${key}`, '沿街走走']);
    }
  }
  if (hint) lines.push(`-# 下回再來　${hint}`);
  else if (!next) lines.push('-# 這條街的七段故事都記下來了。');
  return { lines, menu, actions, labels };
}
