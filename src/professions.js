import { battleRecord } from './battle-recovery.js';
import { lifeJobs } from './life.js';

const checkingClues = run => run.phase === 'investigate' && !run.observed;

export const professions = {
  detective: {
    name: '偵探', requirement: '查清並交差錢袋案或劇院貨單。',
    unlocked: profile => Boolean(profile.purseCase?.closedDay || profile.honey?.closed),
    attributes: ['sense', 'intellect', 'charm', 'will', 'luck'],
    response: {
      action: 'heart-deduce', label: '【偵探】核對線索',
      context: '和平調查時核對現場，找出與線索矛盾的選項。',
      available: checkingClues
    }
  },
  artisan: {
    name: '生活職人', requirement: '各完成一次採集、釣魚和製作。',
    unlocked: profile => Object.keys(lifeJobs).every(job => (profile.life?.mastery?.[job] ?? 0) > 0),
    attributes: ['intellect', 'sense', 'luck', 'vitality', 'will'],
    response: {
      action: 'heart-rig-tether', label: '【生活職人】繫活結並出招',
      context: '梅花首領預警倒懸回流時，繫好纜繩的同時出招。每趟一次。',
      available: (run, turn) => run.phase === 'fight' && turn?.canTether
    }
  },
  merchant: {
    name: '契約商人', requirement: '在金牙魔物交易所完成一筆契約交易。',
    unlocked: profile => Boolean(profile.exchange?.date),
    attributes: ['charm', 'luck', 'sense', 'intellect', 'will'],
    response: {
      action: 'heart-audit-invitation', label: '【契約商人】與騎士覆核名冊',
      context: '在黑桃謊言宴會廳出示邀請函，向騎士確認第十三席。',
      available: run => checkingClues(run) && run.court === 'spade' && run.act === 3
    }
  },
  guardian: {
    name: '鐵衛', requirement: '在回合戰鬥中擊敗任一王陵首領。',
    unlocked: profile => Object.values(battleRecord(profile).bossWins).some(Boolean),
    attributes: ['vitality', 'will', 'strength', 'agility', 'luck'],
    response: {
      action: 'heart-guard-counter', label: '【鐵衛】防禦反擊',
      context: '敵方招式落下時防禦並反擊。遇到鏡面反射時不可用，每趟一次。',
      available: (run, turn) => run.phase === 'fight' && turn?.damage > 0 && !turn.reflectsAttack
    }
  }
};

export function activeProfession(profile) {
  const key = profile?.profession;
  if (!Object.hasOwn(professions, key)) return;
  const profession = professions[key];
  if (profession.unlocked(profile)) return profession;
}

export function availableProfessionResponse(profile, expedition, turn) {
  if (expedition.professionResponse) return;
  const response = activeProfession(profile)?.response;
  if (response?.available(expedition, turn)) return response;
}
