import { activeExpedition, change } from './first-night.js';
import { club, spade, diamond } from './court-stories.js';
import { alternateEndings, branches } from './alternate-endings.js';
import { redHeartActs, redHeartEnding } from './red-heart-story.js';

const heart = {
  suit: '紅心', name: '永夜雙兔王陵', king: '優然', guard: '發條守衛',
  scene: 'corridor', sceneActs: [1],
  portrait: 'youran',
  greeting: '優然把燭台挪近了些。「當心袖口。上回在這兒看書的人，差點把整本書都點著了。」',
  replies: {
    reader: ['「那個人是你嗎？」', '優然抬起手，露出袖口一小塊焦痕。「說好了，別告訴別人。」'],
    sleeves: ['把袖子捲起來', '「這樣就好。」優然順手把你垂下來的袖帶也打了個結。'],
    share: ['「一起看吧。」', '「那你翻頁，我替你照著。」他搬來一張矮凳，挨著你坐下。']
  },
  crownNote: '你把細冠翻過來。扣環旁有一道淺淺的刻痕，往外一格，還有一道。',
  intro: '這本薄冊收著銀匠優然與調酒師伊恩留在王陵裡的往事。',
  acts: redHeartActs, ending: redHeartEnding
};
export const courts = { heart, club, spade, diamond };

// Red Heart saves predate the other courts. Keep their existing storage layout.
export function courtProgress(profile, key = 'heart') {
  if (key === 'heart') return { research: profile.research, ...profile.redHeartStory };
  return profile.courts?.[key] ?? { research: 0 };
}

export function saveProgress(profile, key, updates) {
  if (key === 'heart') {
    if (updates.research !== undefined) return { ...profile, research: updates.research };
    return { ...profile, redHeartStory: { ...profile.redHeartStory, ...updates } };
  }
  const progress = { ...courtProgress(profile, key), ...updates };
  return { ...profile, courts: { ...profile.courts, [key]: progress } };
}

export function roomFor({ court = 'heart', act = 1 }) {
  return courts[court].acts[act - 1];
}

export function hasFourCrowns(profile) {
  return Object.values(courts).every(court => profile.catalog.includes(`${court.suit}王冠`));
}

export function hasStorybook(profile) {
  return Object.keys(courts).every(key => courtProgress(profile, key).readActs === courts[key].acts.length);
}

export function canDine(profile) {
  return Object.keys(courts).every(key => courtProgress(profile, key).endingDay);
}

export function advanceStory(profile, action, day) {
  if (profile?.stage !== 'complete') return null;
  if (activeExpedition(profile)) return { notice: '結束這趟探索後就能打開遺夢錄。' };
  if (action === 'story-finale') {
    if (!hasFourCrowns(profile) || profile.finaleDay) return null;
    return change({ ...profile, finaleDay: day }, '讀完終章「四座空棺」');
  }
  if (action === 'story-dinner') {
    if (!canDine(profile) || profile.dinnerDay) return null;
    return change({ ...profile, dinnerDay: day }, '讀完後記「四人的晚宴」');
  }
  const reply = /^story-(?:(club|spade|diamond)-)?reply-([a-z]+)$/.exec(action);
  if (reply) {
    const [, key = 'heart', choice] = reply;
    const { king, replies } = courts[key];
    if (!Object.hasOwn(replies, choice) || courtProgress(profile, key).reply === choice) return null;
    return change(saveProgress(profile, key, { reply: choice }), `和${king}說了幾句話`);
  }
  const match = /^story-(?:(club|spade|diamond)-)?(finish|history|loss|secret|read-([1-8]))$/.exec(action);
  if (!match) return null;
  const [, key = 'heart', step, rawNumber] = match;
  const { suit, acts, ending } = courts[key];
  const { research, readActs = 0, endingDay, bookmarks = {} } = courtProgress(profile, key);
  if (Object.hasOwn(branches, step)) {
    if (!endingDay) return { notice: `先讀完${suit}結局，再回頭看看其他可能。` };
    if (bookmarks[step]) return null;
    const updated = saveProgress(profile, key, { bookmarks: { ...bookmarks, [step]: day } });
    return change(updated, `讀完${suit}・${branches[step]}「${alternateEndings[key][step].title}」`);
  }
  if (step === 'finish') {
    if (endingDay) return { notice: `這條${suit}主線已讀完，可以重讀結局。` };
    if (readActs !== acts.length) return { notice: `請先依序讀完${suit}遺夢錄的八幕。` };
    return change(saveProgress(profile, key, { endingDay: day }), `讀完${suit}結局「${ending.title}」`);
  }
  const number = Number(rawNumber);
  if (number <= readActs) return { notice: '這一幕已讀過，可以直接重讀。' };
  if (number !== readActs + 1 || research < redHeartActs[number - 1].threshold) {
    return { notice: '請依序閱讀已解鎖的幕次。' };
  }
  return change(saveProgress(profile, key, { readActs: number }), `讀過「${acts[number - 1].title}」`);
}
