import { courtOfBossVictory, isBossEncounter } from './court-battles.js';
import { courts } from './courts.js';

export const recoveryFees = { rescue: 20, medical: 40, limit: 60 };
export const supportDeaths = 2;
export const bossAttackMultiplier = 1.25;

export function battleRecord(profile) {
  return profile.battleRecord ?? { departures: profile.expedition ? 1 : 0, deaths: 0, bossWins: {} };
}

export function canUseBossSupport(profile, expedition, mirror = false) {
  const { deaths, bossWins } = battleRecord(profile);
  const wins = mirror ? profile.mirrorWins : bossWins;
  return isBossEncounter(expedition) && deaths >= supportDeaths && !wins?.[expedition.court ?? 'heart'];
}

export function bossVictoryTitle(court) {
  return `${courts[court].suit}首領首勝`;
}

export function recoveryCharges(profile, record) {
  const available = Math.max(0, profile.balance ?? 0);
  const rescueWaived = record.departures <= 1;
  const rescue = rescueWaived ? 0 : Math.min(recoveryFees.rescue, recoveryFees.limit, available);
  const medical = Math.min(recoveryFees.medical, recoveryFees.limit - rescue, available - rescue);
  return { rescueWaived, rescue, medical };
}

export function restoreBattleRecord(profile, receipts) {
  let departures = 0;
  let deaths = 0;
  const bossWins = {};
  for (const { action, day, label } of receipts) {
    if (action.startsWith('heart-enter')) departures++;
    else if (/^被[^　]+擊倒(?:　|$)/.test(label)) deaths++;
    else {
      const court = courtOfBossVictory(label);
      if (court) bossWins[court] ??= day;
    }
  }
  const run = profile.expedition;
  if (run?.result === 'success' && !run.observed && isBossEncounter(run)) bossWins[run.court ?? 'heart'] ??= run.day;
  return { departures: Math.max(departures, Number(Boolean(run))),
    deaths: Math.max(deaths, Number(run?.result === 'defeat')), bossWins };
}
