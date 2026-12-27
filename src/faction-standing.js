import { purseSocialFacts } from './residents.js';
import { ticketSocialFacts } from './ticket-order.js';

const purseEffects = {
  legalReturn: { affinity: 1 },
  confirmedTrade: { guild: -1 },
  remedyReturned: { guild: 1, affinity: 1 }
};

const ticketEffects = {
  conviction: { theater: -1, guild: -1 },
  ticketReturned: { theater: 1 },
  guildRecovery: { guild: 1 }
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

export function reconcileFactionStanding(profile) {
  let next = reconcilePurseStanding(profile);
  if (next?.stage !== 'complete') return next;
  const { verdict, returned, ledgerReview } = ticketSocialFacts(next);
  if (verdict?.outcome !== 'upheld') return next;

  const returnDay = returned?.day;
  const ledgerDay = ledgerReview?.completedDay;
  const milestones = {
    conviction: verdict.day,
    ticketReturned: returnDay,
    guildRecovery: returnDay && ledgerDay && (returnDay > ledgerDay ? returnDay : ledgerDay)
  };
  for (const [key, day] of Object.entries(milestones)) {
    if (!day || next.ticketSocialEffects?.[key]) continue;
    next = { ...next, ticketSocialEffects: { ...next.ticketSocialEffects, [key]: day } };
    for (const [faction, delta] of Object.entries(ticketEffects[key])) {
      next.standing = adjustFactionStanding(next, faction, delta);
    }
  }
  return next;
}

export function boboCautionLine(profile) {
  const { verdict, returned } = purseSocialFacts(profile);
  if (verdict?.outcome !== 'upheld') return;
  if (returned) return '**啵啵的警戒已解除**　收回拓片後，她把賒帳簿重新放回櫃檯。';
  return '**啵啵提高警戒**　她收起賒帳簿，拿出已更換封記的帳冊逐筆核對。';
}

export function ticketTheaterLines(profile) {
  const { verdict, returned } = ticketSocialFacts(profile);
  if (!verdict) return [];
  const lines = [`**劇院聲望**　${profile.standing?.theater ?? 0}`];
  if (verdict.outcome === 'upheld') {
    lines.push(returned
      ? '**劇院警戒已解除**　票房收回原票，樣票照原流程封存。'
      : '**劇院提高警戒**　票房會逐筆核對封套與登記收件人，合法委託照常受理。');
  }
  return lines;
}

export function guildLines(profile) {
  const { verdict, returned } = purseSocialFacts(profile);
  const ticket = ticketSocialFacts(profile);
  const lines = ['### 商會櫃檯', `**商會聲望**　${profile.standing?.guild ?? 0}`];
  if (returned) {
    lines.push('商會登記了原拓片已交還啵啵，聲望 +1。',
      '**商會邀請**　「你有空就看看本週的帳目。拿到證詞和物證後，歡迎送稿來櫃檯。」');
  } else if (verdict?.outcome === 'upheld') {
    lines.push('商會記下守衛的裁決，聲望 −1。櫃檯照常收件，原拓片交還後可補記。');
  } else if (verdict?.outcome === 'insufficient') {
    lines.push('商會看過證據不足的裁決。青線封記案維持原有聲望，櫃檯照常收件。');
  } else if (!ticket.verdict) {
    lines.push('「有查證過的週報，可以送到這裡。」櫃檯書記翻開收件簿。');
  }

  if (ticket.verdict?.outcome === 'insufficient') {
    lines.push('首演樣票案裁決證據不足，商會聲望照舊，櫃檯照常收件。');
  } else if (ticket.verdict?.outcome === 'upheld') {
    if (ticket.returned && ticket.ledgerReview?.completedDay) {
      lines.push('商會確認首演樣票已交還且交接簿已核對，本案聲望回補 1。',
        '**商會邀請 · 劇院檔案**　「這次的交接資料已對齊。往後有查證過的週報，也歡迎送到櫃檯。」');
    } else {
      lines.push('商會記下首演樣票案的裁決，本案聲望 −1。櫃檯照常收件。');
      if (ticket.returned) lines.push('原票已交還劇院，等票房收到交接簿核對紀錄後再補記聲望。');
      else if (ticket.ledgerReview?.completedDay) lines.push('交接簿已核對，等劇院收回原票後再補記聲望。');
      else lines.push('原票交還且交接簿核對完成後，商會會補記聲望。');
    }
  }
  return lines;
}
