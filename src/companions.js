import { activeExpedition, change } from './first-night.js';
import { companions } from './companion-stories.js';
import { experienceGain } from './progression.js';

export const maxBond = 1000;
const dailyLimit = 30;
const thresholds = [0, 300, 700];

export function isPetTalk(action) {
  return /^pet-[a-z]+-talk-[0-2]$/.test(action);
}

// One assist per expedition, alongside the traveler's attack. Guard lasts for this turn only.
function skill(name, bonus, guard = 0, heal = 0, control) {
  const effects = [bonus && `傷害 +${bonus}`, guard && `減傷 ${guard}`, heal && `回復 ${heal}`];
  return { name, bonus, guard, heal, ...(control && { control }), label: `${name} · ${effects.filter(Boolean).join('、')}` };
}

function shieldSkill(name, capacity, turns) {
  return { ...skill(name, 0), shield: { capacity, turns }, label: `${name} · 護盾 ${capacity}` };
}

const moves = {
  slime: [
    skill('黏液減速', 1, 2, 0, 'slow'), shieldSkill('軟體護盾', 7, 2),
    { ...skill('細胞再生', 0, 3, 6), regeneration: { healing: 2, turns: 2 } }
  ],
  dragon: [{ ...skill('火花', 3), damageEffect: 'burn' }, skill('肉肉護盾', 1, 6), skill('我的飯票不能死', 0, 8, 3)],
  chest: [{ ...skill('咬擊', 3), damageEffect: 'poison' }, skill('誘餌', 0, 7), skill('吞噬增益', 3, 5)],
  frog: [skill('鼓舞', 1, 0, 3), skill('王室威壓', 2, 4, 0, 'fear'), skill('朕命令你跪下', 2, 8)],
  cat: [{ ...skill('夜視', 2, 1), damageEffect: 'curse' }, skill('靈體閃避', 0, 8), skill('九命庇護', 0, 5, 5)],
  mushroom: [skill('尖叫', 2, 1), skill('致盲孢子', 1, 6, 0, 'blind'), skill('麻痺孢子', 2, 8, 0, 'paralyze')],
  chick: [{ ...skill('啄擊', 3), damageEffect: 'bleed' }, skill('金光閃耀', 2, 4), skill('黃金黎明', 3, 0, 6)],
  stone: [skill('沉默不語', 0, 4), skill('堅硬', 0, 8), skill('堅不可摧', 1, 8, 2)]
};

export function availableSkills(profile) {
  const key = profile.companion;
  const pet = profile.friends?.[key];
  if (!pet || !Object.hasOwn(moves, key)) return [];
  return moves[key].filter((_, i) => pet.bond >= thresholds[i]);
}

function addBond(profile, key, day, amount) {
  const pet = profile.friends[key];
  const earned = profile.bondToday?.day === day ? profile.bondToday.earned : 0;
  const gain = Math.max(0, Math.min(amount, dailyLimit - earned, maxBond - pet.bond));
  return { gain, profile: {
    ...profile, bondToday: { day, earned: earned + gain },
    friends: { ...profile.friends, [key]: { ...pet, bond: pet.bond + gain } }
  } };
}

export function accompany(profile, day) {
  if (!profile.companion || !profile.friends?.[profile.companion]) return { profile };
  return addBond(profile, profile.companion, day, 5);
}

export function advanceCompanion(profile, action, day) {
  if (profile?.stage !== 'complete') return null;
  if (activeExpedition(profile)) return { notice: '這趟還沒走完。回鎮後再去找夥伴吧。' };
  const match = /^pet-([a-z]+)-(invite|follow|rest|talk-([0-2]))$/.exec(action);
  if (!match || !Object.hasOwn(companions, match[1])) return null;
  const [, key, step, answer] = match;
  const story = companions[key];
  const pet = profile.friends?.[key];
  if (step === 'invite') {
    if (pet) return null;
    if (!story.ready(profile)) return { notice: `先完成這件事再來吧。需要${story.condition}。` };
    const friends = { ...profile.friends, [key]: { bond: 0, joined: day } };
    const companion = Object.keys(friends).length === 1 ? key : profile.companion;
    return change({ ...profile, friends, companion }, `結識${story.name}`);
  }
  if (!pet) return null;
  if (step === 'follow' && profile.companion !== key) {
    return change({ ...profile, companion: key }, `下趟和${story.name}同行`);
  }
  if (step === 'rest' && profile.companion === key) {
    return change({ ...profile, companion: null }, `讓${story.name}留在鎮上休息`);
  }
  if (answer === undefined) return null;
  const choice = Number(answer);
  const first = profile.petDay !== day;
  if (!first && choice === pet.choice) return null;
  const next = { ...profile, friends: { ...profile.friends, [key]: { ...pet, choice } } };
  if (!first) return change(next, `陪${story.name}聊了一會兒`);
  const result = addBond(next, key, day, 15);
  const xp = experienceGain(profile, day, 5);
  return change({ ...result.profile, petDay: day, experience: profile.experience + xp },
    `陪伴${story.name}，親密 +${result.gain}、經驗 +${xp}`);
}

export function companionScene(profile, day, key) {
  const story = companions[key];
  const pet = profile.friends?.[key];
  const active = profile.companion === key;
  const first = profile.petDay !== day;
  const lines = [`### 夥伴手帳 · ${story.name}`,
    `已結識 ${Object.keys(profile.friends ?? {}).length}/8　｜　同行　${companions[profile.companion]?.name ?? '獨自出發'}`,
    first ? `今天第一次回應可得親密最多 15、經驗 ${experienceGain(profile, day, 5)}。八位夥伴共用一次。` :
      '今天已陪伴過夥伴。還可以聊天，台灣時間 05:00 後再領獎勵。'];
  const actions = [];
  const choices = [];
  if (!pet) {
    lines.push(story.meeting, `**結識條件**　${story.condition}。不收銀幣或物品。`);
    if (story.ready(profile)) {
      if (!Object.keys(profile.friends ?? {}).length) lines.push('第一位夥伴會自動跟你出發，隨時可以讓牠留在鎮上。');
      actions.push([`pet-${key}-invite`, story.invite]);
    } else lines.push('奶油替你把線索記下來了，準備好了再來。');
  } else {
    lines.push(story.joined, `**親密 ${pet.bond}/${maxBond}**　同行出發每趟 +5，每日親密合計最多 +30。`,
      moves[key].map((move, i) => pet.bond >= thresholds[i] ? move.name : `${move.name}（${thresholds[i]}）`).join(' · '),
      `### ${story.title}`, story.moment);
    if (pet.choice !== undefined) {
      const [choice, line] = story.choices[pet.choice];
      lines.push(`**你**　${choice}`, line);
    }
    story.choices.forEach(([label], i) => choices.push([`pet-${key}-talk-${i}`, label, !first && pet.choice === i]));
    actions.push(active ? [`pet-${key}-rest`, '讓牠休息'] : [`pet-${key}-follow`, '下一趟帶牠同行']);
    if (pet.bond >= maxBond) lines.push(`### 紀念短篇 · ${story.keepsake[0]}`, story.keepsake[1]);
    else lines.push('-# 親密達 1,000 後可讀紀念短篇。');
  }
  return { lines, choices, actions };
}
