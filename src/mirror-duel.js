import { isBossEncounter } from './court-battles.js';
import { levelAt } from './character.js';
import { courts, hasFourCrowns } from './courts.js';
import { courtVisits } from './relics.js';

export const mirrorLevel = 80;
export const mirrorVisitGoal = 19;
export const mirrorHealthBonus = 4;

export function mirrorAccess(profile, court, act) {
  const level = levelAt(profile.experience);
  const visits = courtVisits(profile, court);
  const deep = act === courts[court].acts.length;
  const fourCrowns = hasFourCrowns(profile);
  const qualified = level >= mirrorLevel && (deep || fourCrowns || visits >= mirrorVisitGoal);
  return { level, visits, deep, fourCrowns, qualified };
}

export function canStartMirror(profile, expedition) {
  return expedition.phase === 'approach' && isBossEncounter(expedition) &&
    mirrorAccess(profile, expedition.court ?? 'heart', expedition.act).qualified;
}

export function mirrorWaves(waves) {
  const boss = waves.at(-1);
  return [...waves.slice(0, -1), { ...boss, name: '旅人的鏡影', health: boss.health + mirrorHealthBonus }];
}

export function mirrorVictoryTitle(court) {
  return `${courts[court].suit}鏡戰首勝`;
}
