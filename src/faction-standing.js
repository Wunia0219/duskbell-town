import { purseSocialFacts } from './residents.js';

const purseEffects = {
  legalReturn: { affinity: 1 },
  confirmedTrade: { guild: -1 },
  remedyReturned: { guild: 1, affinity: 1 }
};

export function adjustFactionStanding(profile, faction, delta) {
  return { ...profile.standing, [faction]: (profile.standing?.[faction] ?? 0) + delta };
}

// These milestones may already exist in older saves. Mark social effects separately
// so importing a case or replaying an action cannot apply the same delta twice.
export function reconcilePurseStanding(profile) {
  if (profile?.stage !== 'complete' || !profile.purseCase?.closedDay) return profile;
  const { legalReturn, verdict, returned } = purseSocialFacts(profile);
  const milestones = {
    legalReturn,
    confirmedTrade: verdict?.outcome === 'upheld' ? verdict.day : undefined,
    remedyReturned: returned?.day
  };
  let next = profile;
  for (const [key, day] of Object.entries(milestones)) {
    if (!day || next.purseSocialEffects?.[key]) continue;
    const { guild, affinity } = purseEffects[key];
    next = { ...next, purseSocialEffects: { ...next.purseSocialEffects, [key]: day } };
    if (guild) next.standing = adjustFactionStanding(next, 'guild', guild);
    if (affinity) next.residentAffinity = { ...next.residentAffinity, bobo: (next.residentAffinity?.bobo ?? 0) + affinity };
  }
  return next;
}

export function boboCautionLine(profile) {
  const { verdict, returned } = purseSocialFacts(profile);
  if (verdict?.outcome !== 'upheld') return;
  if (returned) return '**啵啵的警戒已解除**　收回拓片後，她把賒帳簿重新放回櫃檯。';
  return '**啵啵提高警戒**　她收起賒帳簿，拿出已更換封記的帳冊逐筆核對。';
}

export function guildLines(profile) {
  const { verdict, returned } = purseSocialFacts(profile);
  const lines = ['### 商會櫃檯', `**商會聲望**　${profile.standing?.guild ?? 0}`];
  if (returned) {
    lines.push('商會登記了原拓片已交還啵啵，聲望 +1。',
      '**商會邀請**　「你有空就看看本週的帳目。拿到證詞和物證後，歡迎送稿來櫃檯。」');
  } else if (verdict?.outcome === 'upheld') {
    lines.push('商會記下守衛的裁決，聲望 −1。櫃檯照常收件，原拓片交還後可補記。');
  } else if (verdict?.outcome === 'insufficient') {
    lines.push('商會看過證據不足的裁決。青線封記案維持原有聲望，櫃檯照常收件。');
  } else {
    lines.push('「有查證過的週報，可以送到這裡。」櫃檯書記翻開收件簿。');
  }
  return lines;
}
