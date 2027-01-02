import { ButtonStyle, ComponentType, escapeMarkdown } from 'discord.js';
import {
  activeExpedition, avatars, clues, dailyTrips, masks, origins, prices, residence, tripsUsed
} from './first-night.js';
import { advancedLifeAction, dailyLifeActions, deepWorkBonusPercent, deepWorkOffer, deepWorkSaleAction,
  lifeJobs, lifeProducts, lifeState, masteryLimit, workshopScene } from './life.js';
import { fishingLocationAction, fishingScene, fishingWeather } from './fishing.js';
import { eventShop, eventShopPages, eventShopPurchase, isMarketSale, marketConditions, marketQuantityAction, openEventShops } from './market.js';
import { exchangeScene } from './exchange.js';
import { newsScene } from './gazette.js';
import { boboCautionLine, guildLines, ticketTheaterLines } from './faction-standing.js';
import { canOpenGuildLedger, guildLedgerActionUsesDay, guildLedgerScene } from './guild-ledger.js';
import { canOpenPropRoom, propRoomActionUsesDay, propRoomScene } from './prop-room.js';
import { canOpenLanternReport, lanternReportActionUsesDay, lanternReportScene } from './lantern-report.js';
import { travelBook } from './travel-book.js';
import {
  activeCompanionDamageEffect, breadHealing, combatTurn, companionControlEffect, companionDamageEffect, maxHealth, salveHealing, stewHealing
} from './red-heart.js';
import { availableProfessionResponse } from './professions.js';
import { hasCourtBattles, isBossEncounter, isEliteEncounter, weeklyEliteLimit, weeklyEliteReward } from './court-battles.js';
import { battleRecord, bossAttackMultiplier, canUseBossSupport, recoveryFees, supportDeaths } from './battle-recovery.js';
import { canStartMirror, mirrorAccess, mirrorHealthBonus, mirrorLevel, mirrorVictoryTitle, mirrorVisitGoal } from './mirror-duel.js';
import { crownClueResearch, crownResearch, nextRedHeartAct, redHeartActs,
  redHeartResearchCap } from './red-heart-story.js';
import { canDine, courts, courtProgress, hasFourCrowns, hasStorybook, roomFor } from './courts.js';
import { alternateEndings, branches } from './alternate-endings.js';
import { attributeResponse, discoveries } from './investigation.js';
import { confirmBlackMarket, confirmPurseTheft, confirmSealVerdict, purseInquiryScene, purseRevisitScene, residentScene } from './residents.js';
import { inquiryVerdict } from './inquiry.js';
import { companions } from './companion-stories.js';
import { availableSkills, companionScene, isPetTalk } from './companions.js';
import { program, theaterScene } from './theater.js';
import { earnedToday, dailyExperienceLimit } from './progression.js';
import { attributeScene, character, characterScene, expeditionBonuses, levelAt, professionScene } from './character.js';
import { activeProfession } from './professions.js';
import { fieldScene, unlockedNotes } from './field-notes.js';
import { album, collectionSize, crownTrips, relicAppraisal, wishLine } from './relics.js';
import { itinerary, visitPage } from './itinerary.js';
import { achievementPage, chapters } from './achievements.js';
import { confirmHoneyDisguise, confirmHoneyVerdict, honeyScene } from './honey.js';
import { canOpenTheaterDelivery, cargoActionUsesDay, theaterDeliveryScene } from './theater-delivery.js';
import {
  canOpenTicketOrder, canRevisitTicketOffice, ticketBuybackPage, ticketCompensationPage, ticketHushPage,
  ticketLedgerPage, ticketOfficeRevisitPage, ticketOrderActionUsesDay, ticketOrderScene, ticketSentencePage, ticketTransferPage
} from './ticket-order.js';
import { walkIndex, streetScene } from './town-walks.js';
import { districts } from './street-stories.js';
import { encounters, trailScene, encounterBook } from './encounters.js';
import { buttonIcon, frameTheme } from './card-frame.js';

export const cardPrefix = 'duskbell:v2:';
export const shareItems = {
  name: '旅人名稱', level: '角色等級', title: '佩戴稱號',
  crowns: '王冠進度', memories: '正篇回憶', collection: '收藏進度'
};

const row = (...components) => ({ type: ComponentType.ActionRow, components });

function signed(silver) {
  return silver > 0 ? `+${silver}` : String(silver);
}

function receiptLine(receipt) {
  const detail = receipt.silver ? `　${signed(receipt.silver)} 銀 · 餘額 ${receipt.balance} 銀` : '';
  return `收據 #${receipt.id}　${receipt.label}${detail}`;
}

function produceStock(stock) {
  return Object.entries(lifeProducts).map(([id, item]) => `${item.name} ×${stock[id] ?? 0}`).join('　');
}

function shareLines(profile, selected) {
  const values = {
    name: () => escapeMarkdown(profile.name),
    level: () => `Lv.${levelAt(profile.experience)}`,
    title: () => profile.title ? escapeMarkdown(profile.title) : '未佩戴',
    crowns: () => `${Object.values(courts).filter(court => profile.catalog.includes(`${court.suit}王冠`)).length}/4`,
    memories: () => `${Object.keys(courts).reduce((read, key) => read + (courtProgress(profile, key).readActs ?? 0), 0)}/32`,
    collection: () => `${collectionSize(profile)}/80`
  };
  return Object.keys(shareItems).filter(item => selected.includes(item))
    .map(item => `${shareItems[item]}　${values[item]()}`);
}

function pendingTownTask(profile, day) {
  const { show, ticketOrder: ticket, theaterDelivery: cargo, purseCase: purse, honey } = profile;
  if (ticket && !ticket.withdrawn && !ticket.delivered) {
    if (!ticket.seized) return ['ticket-order', '繼續首演樣票委託'];
    if (!inquiryVerdict(ticket.inquiry, ticket.seized)) return ['ticket-order-inquiry', '繼續首演樣票盤查'];
  }
  if (cargo && !cargo.withdrawn && !cargo.delivered) {
    if (!cargo.seized) return ['cargo', '繼續紙王冠補運'];
    if (!inquiryVerdict(cargo.inquiry, cargo)) return ['cargo-inquiry', '繼續紙王冠盤查'];
  }
  if (purse && !purse.closedDay && !purse.withdrawnDay) return ['residents', '繼續查錢袋案'];
  if (!honey?.closed && (honey?.boat || honey?.slip)) return ['honey', '繼續查劇院貨單'];
  if (show?.day === day && show.phase !== 'curtain') return ['theater', '繼續今天的演出'];
}

function expeditionScene(profile, day, page, tariff) {
  const expedition = activeExpedition(profile);
  if (!expedition) {
    const key = page === 'red-heart' ? 'heart' : page.match(/^(?:visit|quiet)-(heart|club|spade|diamond)$/)?.[1];
    if (!key) return null;
    const court = courts[key];
    const act = nextRedHeartAct(courtProgress(profile, key).research);
    const room = roomFor({ court: key, act });
    const lines = [`### ${key === 'heart' ? '再探' : '探索'}${court.suit}王陵 · ${room.room}`,
      `可迎戰${court.guard}，或找出通行線索。成功探索會推進${court.suit}研究。`,
      `確認出發會花 ${tariff.entry} 銀與今日 1 趟。倒下或撤退會結束本趟。`];
    if (hasCourtBattles(key)) lines.push('正面戰鬥有 1～3 波，抵達後可看遭遇類型再選路線。');
    if (mirrorAccess(profile, key, act).qualified) lines.push('本陵符合鏡戰資格，遇到首領時可自行選擇。');
    const rescue = battleRecord(profile).departures ? `救援 ${recoveryFees.rescue} 銀` : '首次正式入陵免救援費';
    lines.push(`戰敗回城　${rescue}、醫療 ${recoveryFees.medical} 銀，合計最多 ${recoveryFees.limit} 銀並以現金為限。`);
    const { remaining, amount } = weeklyEliteReward(profile, key, day);
    lines.push(`每週精英獎　剩 ${remaining}/${weeklyEliteLimit} 次 · ${court.suit}每次 +${amount} 銀。四陵共用，台灣時間週一 05:00 恢復。`);
    lines.push(wishLine(profile, key, day));
    if (profile.companion) lines.push(`同行　${companions[profile.companion].name} · 每趟親密 +5，上限 1,000。`);
    const stats = character(profile);
    const boosts = expeditionBonuses(profile, stats);
    lines.push(`出發準備　攻擊 +${boosts.power} · 生命 +${boosts.health}${boosts.hint ? ' · 可看提示' : ''}${boosts.negotiate ? ' · 可交涉' : ''}`);
    const gearActions = [['battle', '穿上戰鬥裝'], ['travel', '穿上探索裝']]
      .filter(([mode]) => stats.gear.some(item => item.unlocked && item.mode !== mode))
      .map(([mode, label]) => [`build-wear-${mode}-${page}`, label]);
    const plan = { lines, key, scene: court.scene, actions: [], gearActions };
    if (!page.startsWith('quiet-')) plan.tip = itinerary(profile, key);
    if (tripsUsed(profile, day) >= dailyTrips) {
      lines.push('今日的王陵趟次已用完。台灣時間 05:00 補滿兩趟。');
      return plan;
    }
    if (profile.balance < tariff.entry) {
      lines.push('銀幣不足，無法支付入陵費。');
      return plan;
    }
    const entry = key === 'heart' ? 'heart-enter' : `heart-enter-${key}`;
    plan.actions.push([entry, `確認再入陵 · ${tariff.entry} 銀`]);
    return plan;
  }

  const room = roomFor(expedition);
  const lines = [];
  if (expedition.day !== day) lines.push(`-# 出發日 ${expedition.day}　·　此趟已付入陵費`);
  if (profile.companion) lines.push(`同行　${companions[profile.companion].name}`);
  switch (expedition.phase) {
    case 'approach': {
      const mirrorAvailable = canStartMirror(profile, expedition);
      if (page === 'mirror' && mirrorAvailable) {
        const key = expedition.court ?? 'heart';
        lines.push(`### ${courts[key].suit}鏡戰`,
          `鏡中有人模仿你舉起武器。末波將迎戰旅人的鏡影，生命比原首領多 ${mirrorHealthBonus} 點，敵方招式傷害增加 ${Math.round((bossAttackMultiplier - 1) * 100)}%。`,
          '沿用本趟的前兩波與探索獎勵。首次擊倒鏡影可獲得稱號。');
        if (!profile.mirrorWins?.[key]) lines.push(`首勝稱號　「${mirrorVictoryTitle(key)}」`);
        const actions = [['heart-fight-mirror', '挑戰鏡戰']];
        if (canUseBossSupport(profile, expedition, true)) {
          lines.push('可使用鏡戰首勝支援抵消末波攻擊加成，首勝照常頒發稱號。');
          actions.push(['heart-fight-mirror-supported', '接受支援並挑戰']);
        }
        actions.push(['home', '回到探索選擇']);
        return { lines, expedition, actions };
      }
      lines.push(room.approach);
      if (expedition.battle) {
        const { label, waves } = expedition.battle;
        lines.push(`**正面遭遇 · ${label}**　共 ${waves.length} 波，也可走和平調查。`);
      }
      if (isEliteEncounter(expedition)) {
        const { remaining, amount } = weeklyEliteReward(profile, expedition.court ?? 'heart', day);
        lines.push(remaining ? `本週精英獎剩 ${remaining} 次，戰勝或和平破解皆可領 +${amount} 銀。` :
          '本週精英獎已領滿。成功仍會取得本趟的材料、研究與收藏。');
      }
      const actions = [['heart-fight', '回合戰鬥'], ['heart-investigate', '和平調查']];
      const { deaths, bossWins } = battleRecord(profile);
      if (canUseBossSupport(profile, expedition)) {
        lines.push('可選首勝支援，移除末波額外攻擊加成。支援免費，首勝照常頒發稱號。');
        actions.push(['heart-fight-supported', '接受首勝支援']);
      } else if (isBossEncounter(expedition) && !bossWins[expedition.court ?? 'heart']) {
        lines.push(`四陵累計戰敗 ${deaths}/${supportDeaths} 次。本陵首勝前可在達標後選用支援。`);
      }
      if (isBossEncounter(expedition) && !mirrorAvailable) {
        const { level, visits } = mirrorAccess(profile, expedition.court ?? 'heart', expedition.act);
        lines.push(level < mirrorLevel ? `鏡戰從 Lv.${mirrorLevel} 開放。` :
          `鏡戰資格　遇第八幕首領、集齊四冠，或本陵實訪達 ${mirrorVisitGoal} 趟（目前 ${visits} 趟）。`);
      }
      return { lines, expedition, actions, mirrorAvailable };
    }
    case 'investigate': {
      const attribute = attributeResponse(profile, expedition);
      if (!expedition.observed) {
        lines.push(room.search);
        const label = room.observeLabel ?? (room === redHeartActs[0] ? '觀察停擺順序' : '查閱通行線索');
        const actions = [['heart-observe', label]];
        if (expedition.bonuses?.negotiate) actions.push(['heart-negotiate', '向守衛打聽通行方法']);
        const response = availableProfessionResponse(profile, expedition);
        if (response) actions.push([response.action, response.label]);
        if (attribute) actions.push([attribute.action, attribute.label]);
        return { lines, expedition, actions };
      }
      lines.push(room.search, `> **線索**　${room.clue}`);
      if (attribute) lines.push(`**屬性調查**　${attribute.finding}`);
      if (expedition.professionResponse === 'heart-deduce') lines.push(`**偵探筆記**　「${room.decoy}」與現場線索對不上。`);
      else if (expedition.professionResponse === 'heart-audit-invitation') {
        lines.push('**名冊覆核**　騎士指著補登欄。「第十三席是後補的，位子留著。少的是椅子。」');
      } else if (expedition.negotiated) lines.push(`**守衛指的路**　${room.bypass}`);
      else if (expedition.bonuses?.hint) lines.push(`**觀察筆記**　你劃掉了「${room.decoy}」，這和線索對不上。`);
      const answers = [['heart-door', room.bypass], ['heart-wrong', room.decoy]];
      if (expedition.act % 2 === 0) answers.reverse();
      return { lines, expedition, actions: answers };
    }
    case 'fight': {
      const turn = combatTurn(expedition, profile);
      const { enemy, intent, canInterrupt, canBreakFormation, formation, formationBroken, shielded, tide, canTether,
        mirrorSide } = turn;
      const full = maxHealth + (expedition.bonuses?.health ?? 0);
      const healing = breadHealing + (expedition.bonuses?.healing ?? 0);
      if (expedition.battle) {
        const { label, wave, waves } = expedition.battle;
        lines.push(`**${expedition.mirrorDuel ? '鏡戰' : `${label}遭遇`} · 第 ${wave + 1}/${waves.length} 波**`);
      }
      if (expedition.supported) lines.push('-# 已接受首勝支援，末波敵方招式移除攻擊加成。');
      lines.push(`**第 ${expedition.round + 1} 回合**`,
        `♥ 生命 ${expedition.health}/${full}`, `⚔ ${enemy.name} ${expedition.enemyHealth}/${enemy.health}`,
        `> **守衛意圖**　${intent}`);
      if (turn.incomingCondition) {
        const { name, attribute, score, baseTurns, turns, counter, effect, warded } = turn.incomingCondition;
        if (warded) lines.push(`**${turn.strikeName} · ${name}**　已${counter}，這次可避開${name}。`);
        else {
          const resistance = `${attribute} ${score} 可抵消 ${baseTurns - turns} 回合`;
          const duration = turns ? `實際持續 ${turns} 回合。` : '這次可完全抵抗。';
          lines.push(`**${turn.strikeName} · ${name}**　若未${counter}，且這招扣到生命，就會從下一回合起${effect}，原持續 ${baseTurns} 回合。${resistance}，${duration}`);
        }
      }
      if (turn.playerCondition) {
        const { name, effect, turns } = turn.playerCondition;
        lines.push(`**你的${name}**　${effect}，剩 ${turns} 回合。`);
      }
      if (turn.defenseBonus) lines.push(`**體質防護**　體質 ${turn.vitality}，防禦時額外減少 ${turn.defenseBonus} 點招式傷害。`);
      if (turn.criticalBonus) lines.push(`**幸運 ${turn.luck}**　這回合按「攻擊」會暴擊，傷害 +${turn.criticalBonus} 點。每趟一次。`);
      if (expedition.shield) {
        const { capacity, turns } = expedition.shield;
        lines.push(`**護盾**　還能吸收 ${capacity} 點敵方招式傷害，剩 ${turns} 回合。`);
      }
      if (expedition.regeneration) {
        const { healing, turns } = expedition.regeneration;
        lines.push(`**再生**　每回合在敵方行動前回復最多 ${healing} 點生命，剩 ${turns} 回合。`);
      }
      if (formation) {
        const stance = formationBroken ? '盾陣已破，這一波攻擊傷害 +1。' :
          shielded ? '盾陣完整，攻擊傷害 −1。' : '盾陣暫時露出空隙。';
        lines.push(canBreakFormation ? `${stance}可趁這一回合換位破陣。` : stance);
      }
      if (tide) lines.push(`**潮汐 · ${tide.label}**　${tide.hint}`);
      if (canTether) lines.push('現在可繫上纜繩，下回合抵住回流時仍能攻擊或使用補給。');
      if (mirrorSide) lines.push(`**鏡像線索**　${mirrorSide === 'left' ? '左' : '右'}鏡那本書的藍線垂出了鏡框。`);
      if (expedition.detail) lines.push(expedition.detail);
      const actions = mirrorSide ? [['heart-mirror-left', '攻擊左鏡'], ['heart-mirror-right', '攻擊右鏡']] :
        [['heart-attack', '攻擊']];
      actions.push(['heart-defend', '防禦']);
      if (turn.canEvade) {
        actions.push(['heart-evade', '側身閃避']);
        lines.push(`敏捷 ${turn.agility} 可閃避這次招式，每趟一次。`);
      }
      if (turn.canFocus) {
        actions.push(['heart-focus', '集中精神防禦']);
        lines.push(`意志 ${turn.incomingCondition.score} 可按防禦承傷，並阻止這次${turn.incomingCondition.name}。每趟一次。`);
      }
      if (turn.spellDamage !== undefined) {
        actions.push(['heart-spell', '符文術']);
        const target = turn.reflectsAttack ? '鏡面會把傷害反射給你' : '對敵人造成';
        lines.push(`符文術${target} ${turn.spellDamage} 點傷害，每趟一次。`);
      }
      if (canInterrupt) actions.push(['heart-interrupt', '打斷蓄力']);
      if (canBreakFormation) actions.push(['heart-break-formation', '破陣']);
      if (canTether) actions.push(['heart-tether', '繫上纜繩']);
      const response = availableProfessionResponse(profile, expedition, turn);
      if (response) {
        actions.push([response.action, response.label]);
        const extra = response.action === 'heart-guard-counter' ? `，依防禦承傷 ${turn.guarded} 點` : '';
        lines.push(`-# ${response.label}　可造成 ${turn.attack} 點傷害${extra}。每趟可用一次。`);
      }
      const supplies = [];
      if (profile.bread > 0 && expedition.health < full) {
        supplies.push(['heart-bread', `吃黑麥麵包 · 最多回復 ${healing}（剩 ${profile.bread}）`]);
      }
      if (profile.life?.stock?.salve && expedition.health < full) {
        supplies.push(['heart-salve', `抹藥膏 · 最多回復 ${salveHealing}（剩 ${profile.life.stock.salve}）`]);
      }
      if (profile.life?.stock?.stew && expedition.health < full) {
        supplies.push(['heart-stew', `喝魚湯 · 最多回復 ${stewHealing}（剩 ${profile.life.stock.stew}）`]);
      }
      const assists = expedition.assist || turn.playerCondition?.kind === 'fear' ? [] : availableSkills(profile);
      if (assists.length) lines.push('-# 這趟戰鬥可請夥伴援護一次，與你一起攻擊。一般援護減傷只在當回合生效。');
      for (const move of assists) {
        if (move.shield) {
          const { capacity, turns } = move.shield;
          lines.push(`**${move.name}**　總共可吸收 ${capacity} 點敵方招式傷害，從施放回合起持續 ${turns} 回合，吸收用完就消失。`);
        } else if (move.regeneration) {
          const { healing, turns } = move.regeneration;
          lines.push(`**${move.name}**　立即回復最多 ${move.heal} 點生命。從下一回合起，持續 ${turns} 回合，每回合在敵方行動前回復最多 ${healing} 點。生命已滿仍會消耗回合。`);
        } else if (move.control || move.damageEffect) {
          const effect = move.damageEffect ? companionDamageEffect(move.damageEffect, turn.boss) :
            companionControlEffect(move.control, turn.boss);
          lines.push(`**${move.name}**　${effect.preview}`);
        }
      }
      if (turn.reflectsAttack) {
        if (assists.some(move => move.control || move.damageEffect)) {
          lines.push('這回合合擊會被反射，無法對敵人附加效果。');
        }
        if (expedition.shield || assists.some(move => move.shield)) {
          lines.push('護盾可吸收敵方招式傷害，鏡面反傷仍會扣除生命。');
        }
      }
      if (turn.control) {
        const { name, reduction } = turn.control;
        const timing = reduction ? `下一次招式傷害減少 ${reduction} 點，結算後解除。` : '效果會在下一次出招時結算。';
        lines.push(`**控場**　${enemy.name}受到${name}，${timing}`);
      }
      const lingering = activeCompanionDamageEffect(expedition);
      if (lingering) {
        const { name, status: { turns, damage, attackBonus } } = lingering;
        const effect = attackBonus ? `受到詛咒，剩 ${turns} 回合。你的攻擊命中時傷害 +${attackBonus}。` :
          `還會${name} ${turns} 回合，每回合在敵方行動前受到 ${damage} 點傷害。`;
        lines.push(`**${name}**　${enemy.name}${effect}`);
      }
      if (expedition.assist) lines.push(`這趟已用過「${expedition.assist}」。`);
      return { lines, expedition, actions, supplies, assists };
    }
  }
}

function journal(profile, page) {
  const key = page.match(/^story-(club|spade|diamond)/)?.[1] ?? 'heart';
  const { suit, king, acts, ending, intro, greeting, portrait, replies } = courts[key];
  const prefix = key === 'heart' ? 'story' : `story-${key}`;
  const { readActs: read = 0, endingDay, research, bookmarks = {}, reply } = courtProgress(profile, key);
  const actions = [];
  const revisit = {};
  const branch = page.slice(prefix.length + 1);
  if (endingDay && (branch === 'ending' || Object.hasOwn(bookmarks, branch))) {
    const main = branch === 'ending';
    const story = main ? ending : alternateEndings[key][branch];
    const lines = [`### ${suit}結局 · ${story.title}`, ...story.memory];
    if (main) lines.push(`**${suit}王陵主線已完成**　圓滿`);
    else {
      lines.push(`**${branches[branch]}**`);
      actions.push([`${prefix}-ending`, '回到圓滿結局']);
    }
    lines.push('薄冊裡還夾著幾張散頁。想從哪裡再看一次？');
    for (const [id, label] of Object.entries(branches)) {
      if (id === branch) continue;
      const option = alternateEndings[key][id];
      const action = bookmarks[id] ? `${prefix}-again-${id}` : `${prefix}-${id}`;
      actions.push([action, `${label} · ${bookmarks[id] ? '重讀〈' + option.title + '〉' : option.choice}`]);
    }
    return { lines, actions, revisit, prefix };
  }
  const number = Number(page.match(/-act-([1-8])$/)?.[1]);
  const act = number <= read ? acts[number - 1] : undefined;
  const lines = act ? [`### 第 ${number} 幕 · ${act.title}`, ...act.memory] : [
    `### ${suit}遺夢錄 · ${king}`, `已讀 ${read}/${acts.length} 幕　｜　${suit}研究 ${research}/${redHeartResearchCap}`,
    greeting
  ];
  if (!act) {
    if (Object.hasOwn(replies, reply)) {
      const [choice, response] = replies[reply];
      lines.push(`**你**　${choice}`, response);
    }
    lines.push('-# 可以換個回答，不影響結局。', intro, '-# 每次成功探索增加 1 點研究，依序解鎖各幕。');
    for (let i = 0; i < read; i++) revisit[i + 1] = `第 ${i + 1} 幕 · ${acts[i].title}`;
    if (profile.catalog.includes(`${suit}王冠`)) lines.push(`圖鑑已登錄${suit}王冠。`);
    else if (research >= crownClueResearch) {
      lines.push(`已發現王冠線索。再完成 ${crownTrips(profile, key)} 趟${suit}探索可登錄王冠。`);
    }
  }
  const next = acts[read];
  if (next) {
    const threshold = redHeartActs[read].threshold;
    if (research >= threshold) actions.push([`${prefix}-read-${read + 1}`, `閱讀第 ${read + 1} 幕 · ${next.title}`]);
    else {
      lines.push(`第 ${read + 1} 幕〈${next.title}〉需 ${threshold} 點${suit}研究，目前 ${research} 點。`);
      actions.push(key === 'heart' ? ['red-heart', '再探紅心王陵'] : [`visit-${key}`, `探索${suit}王陵`]);
    }
  } else if (endingDay) actions.push([`${prefix}-ending`, `重讀${suit}結局`]);
  else actions.push([`${prefix}-finish`, `閱讀${suit}結局`]);
  let scene;
  if (!act) scene = portrait;
  else if (number === 4) scene = `fourth-${key}`;
  return { lines, actions, revisit, prefix, scene, replies: act ? undefined : replies, reply };
}

export function actionUsesDay(action) {
  return isMarketSale(action) || marketQuantityAction.test(action) || eventShopPurchase.test(action) ||
    fishingLocationAction.test(action) || advancedLifeAction.test(action) || deepWorkSaleAction.test(action) ||
    isPetTalk(action) || action === confirmBlackMarket || action === confirmPurseTheft ||
    action === confirmSealVerdict || action === confirmHoneyDisguise || action === confirmHoneyVerdict ||
    cargoActionUsesDay(action) || ticketOrderActionUsesDay(action) || guildLedgerActionUsesDay(action) ||
    propRoomActionUsesDay(action) || lanternReportActionUsesDay(action) ||
    action.startsWith('show-') || action.startsWith('heart-enter');
}

export function renderCard(player, state, page = 'home', history = [], preview) {
  const { day, quote, tariff = prices, profile, version, receipt, notice } = state;
  const id = action => {
    return `${cardPrefix}${player}:${version}:${action}${actionUsesDay(action) ? `:${day}` : ''}`;
  };
  const button = (action, label, style = ButtonStyle.Primary) => ({
    type: ComponentType.Button, style, custom_id: id(action), label, ...buttonIcon(action)
  });
  const select = (action, placeholder, options) => row({
    type: ComponentType.StringSelect, custom_id: id(action), placeholder,
    options: Object.entries(options).map(([value, option]) => typeof option === 'string'
      ? { value, label: option } : { value, label: option.name, description: option.description ?? option.keepsake })
  });
  const secondary = (action, label) => button(action, label, ButtonStyle.Secondary);
  const lines = ['## 🔔 暮鐘鎮'];
  const components = [];
  const adventure = profile?.stage === 'complete' && expeditionScene(profile, day, page, tariff);
  const trail = trailScene(adventure?.expedition);
  const inTown = profile?.stage === 'complete' && !adventure?.expedition;
  const deepWork = inTown && ['life', 'workshop', 'fishing', 'produce', 'life-deep-work'].includes(page) &&
    deepWorkOffer(profile, day, quote);
  const batchLink = deepWork ? [secondary('life-deep-work', '查看整批出售')] : [];
  const sharing = page === 'share' && inTown;
  const art = { avatar: sharing ? undefined : profile?.avatar };

  if (profile?.balance !== undefined && !sharing) {
    const title = profile.title ? `〔${profile.title}〕` : '';
    const weather = profile.stage === 'complete' ? `　·　今日天氣 ${fishingWeather(day)}` : '';
    lines.push(`${title}**${escapeMarkdown(profile.name)}**　｜　${profile.balance} 銀`,
      `-# 遊戲日 ${day}${weather}　·　王陵剩 ${dailyTrips - tripsUsed(profile, day)} 趟`);
  }
  if (notice) lines.push(notice);

  if ((page === 'bag' || page.startsWith('crown-')) && profile?.balance !== undefined) {
    lines.push(`### 角色與背包 · Lv.${levelAt(profile.experience)}`,
      `${avatars[profile.avatar]} · ${masks[profile.mask]} · ${origins[profile.origin].name}`,
      `黑麥麵包 ×${profile.bread}　火把 ×${profile.torch}　普通材料 ×${profile.materials}`,
      `${profile.tools.join('、')}　｜　${profile.keepsake}　｜　住處 ${profile.lodging}`,
      `經驗 ${profile.experience}（今日 ${earnedToday(profile, day)}/${dailyExperienceLimit}）　｜　紅心研究 ${profile.research}`,
      `圖鑑 ${profile.catalog.length ? profile.catalog.join('、') : '尚無登錄'}`);
    if (profile.stage === 'complete') {
      lines.push(produceStock(lifeState(profile, day).stock));
      const profession = activeProfession(profile);
      if (profession) lines.push(`職業　${profession.name}`);
    }
    const owned = Object.keys(courts).filter(key => profile.catalog.includes(`${courts[key].suit}王冠`));
    if (owned.length) {
      const selected = owned.find(key => page === `crown-${key}`) ?? owned[0];
      art.scene = `crown-${selected}`;
      lines.push(`### ${courts[selected].suit}王冠`, courts[selected].crownNote);
      if (owned.length > 1) {
        components.push(row(...owned.map(key => ({
          ...secondary(`crown-${key}`, `${courts[key].suit}王冠`), disabled: key === selected
        }))));
      }
    }
    if (history.length) lines.push('### 近期銀幣收據', ...history.map(item => `${item.day} · ${receiptLine(item)}`));
    if (inTown) components.push(row(button('character', '配點與裝備'), secondary('album-heart', '四陵收藏'),
      secondary('marks-town', '成就與稱號'), secondary('shelf', '旅人書架'), secondary('share', '分享預覽')));
    components.push(row(secondary('home', adventure?.expedition ? '繼續探索' : '回到城鎮')));
  } else if (sharing) {
    const selected = Array.isArray(preview) ? preview : [];
    const summary = shareLines(profile, selected);
    lines.push('### 旅人分享預覽', summary.length ? '可複製下列勾選內容。' : '勾選要分享的項目。', ...summary);
    const chooser = select('share-fields', '勾選要分享的項目', shareItems);
    const menu = chooser.components[0];
    menu.min_values = 0;
    menu.max_values = menu.options.length;
    for (const item of menu.options) if (selected.includes(item.value)) item.default = true;
    components.push(chooser, row(secondary('bag', '角色與背包')));
  } else if (inTown && page === 'shelf') {
    const scene = travelBook(profile);
    lines.push(...scene.lines);
    if (scene.next.length) components.push(row(...scene.next.map(([action, label]) => button(action, label))));
    components.push(row(secondary('tombs', '四王遺夢'), secondary('residents', '居民與案件'), secondary('notes', '生活手記')));
    components.push(row(secondary('friends', '夥伴手帳'), secondary('theater', '愚者之夜'), secondary('gazette', '本週傳聞')));
    components.push(row(secondary('bag', '角色與背包'), secondary('home', '回到城鎮')));
  } else if (inTown && page.startsWith('marks-') && Object.hasOwn(chapters, page.slice(6))) {
    const key = page.slice(6);
    const scene = achievementPage(profile, key);
    lines.push(...scene.lines);
    components.push(row(...Object.entries(chapters).map(([id, label]) => ({
      ...secondary(`marks-${id}`, label), disabled: key === id
    }))));
    if (Object.keys(scene.choices).length) components.push(select(`title-${key}`, '佩戴這一頁的稱號', scene.choices));
    const back = [secondary('bag', '角色與背包'), secondary('home', '回到城鎮')];
    if (profile.title) back.unshift(secondary(`title-${key}-off`, '收起稱號'));
    components.push(row(...back));
  } else if (inTown && /^album-(heart|club|spade|diamond)$/.test(page)) {
    const key = page.slice(6);
    const scene = album(profile, key, day);
    lines.push(...scene.lines);
    if (profile.catalog.includes(`${courts[key].suit}王冠`)) art.scene = `crown-${key}`;
    components.push(row(...Object.entries(courts).map(([id, court]) => ({
      ...secondary(`album-${id}`, court.suit), disabled: key === id
    }))));
    if (Object.keys(scene.choices).length) components.push(select(`wish-${key}`, '換一件想找的收藏', scene.choices));
    components.push(row(button(visitPage(key), `探索${courts[key].suit}王陵`),
      secondary('bag', '角色與背包'), secondary('home', '回到城鎮')));
  } else if (page === 'character' && inTown) {
    const scene = characterScene(profile);
    lines.push(...scene.lines);
    if (scene.free) components.push(select('allocate', '選一項屬性加 1 點', Object.fromEntries(scene.options)));
    const stats = scene.free ? [button('build-preset-battle', '推薦配點 · 戰鬥'), button('build-preset-travel', '推薦配點 · 探索')] : [];
    if (Object.keys(profile.attributes ?? {}).length) stats.push(secondary('build-reset', '收回全部配點'));
    stats.push(secondary('attributes', '屬性說明'));
    components.push(row(...stats));
    const gearControls = [button('build-wear-battle', '穿上戰鬥裝'), button('build-wear-travel', '穿上探索裝')];
    if (scene.canAcceptOutfitting) gearControls.push(button('build-accept-outfitting', '接下整備委託'));
    components.push(row(...gearControls));
    const slots = scene.gear.filter(g => g.unlocked).map(g => secondary(`build-toggle-${g.key}`, `換${g.slot}`));
    if (slots.length) components.push(row(...slots));
    components.push(row(secondary('profession', '職業手帳'), secondary('bag', '角色與背包'),
      secondary('tombs', '四王遺夢'), secondary('home', '回到城鎮')));
  } else if (page === 'profession' && inTown) {
    const scene = professionScene(profile);
    lines.push(...scene.lines);
    if (Object.keys(scene.options).length) components.push(select('profession', '選擇已解鎖的職業', scene.options));
    if (scene.recommendation) components.push(row(button('build-preset-profession', `推薦配點 · ${scene.recommendation}`)));
    components.push(row(secondary('character', '配點與裝備'), secondary('bag', '角色與背包')));
  } else if (page === 'attributes' && inTown) {
    lines.push(...attributeScene(profile));
    components.push(row(secondary('character', '配點與裝備'), secondary('profession', '職業手帳')));
  } else if (inTown && (page === 'friends' || page.startsWith('friend-'))) {
    const target = page.slice('friend-'.length);
    const key = Object.hasOwn(companions, target) ? target : profile.companion ?? 'slime';
    const scene = companionScene(profile, day, key);
    art.scene = `friend-${key}`;
    lines.push(...scene.lines);
    const options = Object.fromEntries(Object.entries(companions).map(([id, pet]) => [
      id, `${pet.name} · ${profile.friends?.[id] ? '親密 ' + profile.friends[id].bond : pet.ready(profile) ? '可結識' : '看線索'}`
    ]));
    components.push(select('friend', '翻到另一位夥伴', options));
    if (scene.choices.length) components.push(row(...scene.choices.map(([action, label, disabled]) =>
      ({ ...button(action, label), disabled }))));
    components.push(row(...scene.actions.map(([action, label]) => secondary(action, label)), secondary('home', '回到城鎮')));
  } else if (page === 'gazette' && inTown && state.issue) {
    const scene = newsScene(profile, day, tariff, state.issue, state.selected, state.issuePage);
    lines.push(...scene.lines);
    if (scene.actions.length) components.push(row(...scene.actions.map(([action, label]) => button(action, label))));
    if (Object.keys(scene.menu).length) {
      components.push(select(`issues-${scene.index}`, `翻閱舊刊 · ${scene.index + 1}/${scene.pages}`, scene.menu));
    }
    const archive = [];
    if (scene.index > 0) archive.push(secondary(`issues-${scene.index - 1}`, '較新的舊刊'));
    if (scene.index + 1 < scene.pages) archive.push(secondary(`issues-${scene.index + 1}`, '更早的舊刊'));
    if (scene.past) archive.push(secondary('gazette', '回本期週報'));
    if (archive.length) components.push(row(...archive));
    components.push(row(secondary(`quotes-${scene.subject}`, '看最新行情'), secondary('life', '去生活'),
      secondary('residents', '居民與案件'), secondary('guild', '商會櫃檯'), secondary('home', '回到城鎮')));
  } else if (page === 'guild' && inTown) {
    lines.push(...guildLines(profile));
    const links = [secondary('gazette', '查看本週傳聞'), secondary('residents', '居民與案件')];
    if (canOpenGuildLedger(profile)) links.push(secondary('guild-ledger', '調閱商會補運簿'));
    components.push(row(...links));
  } else if ((page === 'guild-ledger' || page === 'guild-bribe' || page === 'guild-bribe-inquiry') && inTown) {
    const scene = guildLedgerScene(profile, day, tariff, page);
    lines.push(...scene.lines);
    if (scene.actions.length) components.push(row(...scene.actions.map(([action, label]) => button(action, label))));
    components.push(row(page === 'guild-ledger' ? secondary('guild', '回到商會櫃檯') : secondary('guild-ledger', '回到補運簿')));
  } else if (page === 'exchange' && inTown && state.board) {
    const scene = exchangeScene(state.board, preview, profile, state.pending);
    lines.push(...scene.lines);
    if (scene.confirm) components.push(row(button(scene.confirm, '確認成交'), secondary('market', '取消這筆')));
    else if (Object.keys(scene.orders).length) components.push(select('order', '選擇買賣份數，先核對總額', scene.orders));
    components.push(select('contract', '選一種魔物，翻看最近的報價', scene.menu));
    const extras = [];
    if (scene.reminder) extras.push(profile.exchange?.muted
      ? secondary(`cottage-restore-${preview}`, '恢復買房提醒')
      : secondary(`cottage-mute-${preview}`, '略過買房提醒'));
    if (!scene.confirm && preview === 'frog') extras.push(profile.honey?.cargo
      ? secondary('honey', '重讀劇院貨單') : secondary('honey-cargo', '翻船運簿 · 免費'));
    if (extras.length) components.push(row(...extras));
    if (!scene.confirm) components.push(row(button('exchange', preview ? '回報價表' : '更新行情'),
      secondary('gazette', '本週傳聞'), secondary('market', '回市集'), secondary('home', '回到城鎮')));
  } else if (inTown && (page === 'market' || page === 'produce') && preview?.item) {
    const { item, name, unit, quantity, price, total } = preview;
    lines.push('### 確認出售', `**${name}**　${quantity} ${unit} · ${price} 銀／${unit}`,
      `本次實收 ${total} 銀，成交後餘額 ${profile.balance + total} 銀。`);
    components.push(row(button(`market-sell-${item}-${quantity}-${price}`, `確認出售 · +${total} 銀`),
      secondary(page, '返回價格表')));
  } else if (page === 'market' && inTown) {
    const { season, weather, bulletin } = marketConditions(day);
    lines.push('### 啵啵的雜貨店', `黑麥麵包 ${prices.bread} 銀／份　｜　火把 ${prices.torch} 銀／份`,
      `普通材料收購 ${quote.material} 銀／份　｜　台灣時間每日 05:00 更新`,
      `今日收購　${season} · ${weather} · ${bulletin}`,
      `背包　黑麥麵包 ×${profile.bread}　火把 ×${profile.torch}　普通材料 ×${profile.materials}`);
    const caution = boboCautionLine(profile);
    if (caution) lines.push(caution);
    components.push(row(button('buy-bread', `買麵包 · −${prices.bread} 銀`),
      button('buy-torch', `買火把 · −${prices.torch} 銀`)));
    if (profile.materials) {
      const sales = [button(`market-sell-material-1-${quote.material}`, `賣材料 1 份 · +${quote.material} 銀`)];
      if (profile.materials > 1) sales.push(button(`market-sell-material-${profile.materials}-${quote.material}`,
        `全賣 ${profile.materials} 份 · +${profile.materials * quote.material} 銀`),
      secondary(`market-quantity-material-${quote.material}`, '選擇材料數量'));
      components.push(row(...sales));
    }
    components.push(row(secondary('honey', '劇院貨單'), secondary('exchange', '金牙行情'),
      secondary('forge', '鐵匠鋪'), secondary('appraiser-heart', '古物商')));
    const visitors = openEventShops(profile, day);
    if (visitors.length) components.push(row(...visitors.map(([action, label]) => secondary(action, label))));
    components.push(row(button('produce', '賣生活產物'), secondary('housing', '住宅'),
      secondary('home', '回到城鎮'), secondary('bag', '角色與背包')));
  } else if (inTown && eventShopPages.test(page)) {
    const [, key] = eventShopPages.exec(page);
    const shop = eventShop(profile, key, day);
    lines.push(`### ${shop.name}`);
    if (shop.open) {
      lines.push(shop.opening, `**${shop.offer}**　${shop.contents}，共 ${shop.price} 銀。每個開店日限購一組。`);
      if (shop.purchased) lines.push('今天已買過這組補給。');
      else if (profile.balance < shop.price) lines.push('今天的銀幣不夠買這組補給。');
      else components.push(row(button(`shop-buy-${key}`, `買${shop.offer} · −${shop.price} 銀`)));
    } else if (shop.known) lines.push(`下次開店　${shop.schedule}，依遊戲日台灣時間 05:00 換日。`);
    else lines.push('這個攤位還沒在你的市集出現。');
    components.push(row(secondary('market', '回市集'), secondary('home', '回到城鎮')));
  } else if (page === 'forge' && inTown) {
    const { gear } = character(profile);
    lines.push('### 市集鐵匠鋪', '可免費調整已取得的裝備。研究進度會提升各陵裝備的品階。');
    for (const item of gear) {
      lines.push(`**${item.slot}**　${item.unlocked && !item.mode ? '未穿戴' : item.detail}`);
      if (item.options) lines.push(`-# 戰鬥裝　${item.options.battle}　｜　探索裝　${item.options.travel}`);
    }
    const owned = gear.filter(item => item.unlocked);
    if (owned.length) {
      components.push(row(button('build-wear-battle-forge', '穿上戰鬥裝'), button('build-wear-travel-forge', '穿上探索裝')));
      components.push(row(...owned.map(item => secondary(`build-toggle-${item.key}-forge`, `換${item.slot}`))));
    }
    components.push(row(secondary('market', '回市集'), secondary('character', '配點與裝備')));
  } else if (inTown && /^appraiser-(heart|club|spade|diamond)$/.test(page)) {
    const key = page.slice('appraiser-'.length);
    const scene = relicAppraisal(profile, key, preview);
    lines.push(...scene.lines);
    components.push(row(...Object.entries(courts).map(([id, court]) => ({
      ...secondary(`appraiser-${id}`, court.suit), disabled: key === id
    }))));
    if (Object.keys(scene.choices).length) components.push(select(page, '挑一件已登錄收藏鑑定', scene.choices));
    components.push(row(secondary('market', '回市集'), secondary(`album-${key}`, '看本陵收藏')));
  } else if (inTown && (page === 'notes' || page.startsWith('notes-'))) {
    const scene = fieldScene(profile, page.slice(6));
    lines.push(...scene.lines);
    if (scene.actions.length) components.push(row(...scene.actions.map(([action, label]) => button(action, label))));
    if (Object.keys(scene.menu).length) components.push(select('journal', '翻閱手記', scene.menu));
    const links = [secondary('life', '回到生活'), secondary('home', '回到城鎮')];
    if (profile.notes?.pot !== undefined) links.unshift(secondary('honey', '劇院貨單'));
    components.push(row(...links));
  } else if (page === 'life-deep-work' && inTown) {
    lines.push('### 深度作業 · 確認整批出售');
    if (deepWork) {
      const { items, base, total, experience, tripsLeft } = deepWork;
      lines.push(...items.map(({ name, quantity, unit, price }) => `${name} ${quantity} ${unit}　｜　${price} 銀／${unit}`),
        `**今天少一趟王陵，這三份產物收購價增加 ${deepWorkBonusPercent}%。**`,
        `一般收購價 ${base} 銀，加價並取整後實收 **${total} 銀**。成交後餘額 ${profile.balance + total} 銀。`,
        `取得角色經驗 ${experience}，計入 1 次經濟進度。王陵掉落、王冠、研究、裝備和鏡戰資格依實際探索結算。`,
        tripsLeft ? `今天還有 ${tripsLeft} 趟可出發，可以繼續追查心願。` : '今天的王陵趟次將用完，明早 05:00 可再追查心願。');
      components.push(row(button(`life-deep-sell-${total}`, `確認整批出售 · +${total} 銀`), secondary('produce', '返回一般出售')));
    } else {
      lines.push('完成今天三次生活作業，保留全部三份產物，再用一趟剩餘的王陵額度折抵。每日限一次。');
      components.push(row(secondary('produce', '返回一般出售'), secondary('life', '回到生活')));
    }
  } else if (page === 'life' && inTown) {
    const life = lifeState(profile, day);
    const remaining = dailyLifeActions - life.used;
    const skills = Object.entries(lifeJobs).map(([id, job]) => {
      const points = life.mastery[id] ?? 0;
      return `${job.name} ${points} · Lv.${Math.min(50, Math.floor(points / 200) + 1)}${points >= masteryLimit ? ' 宗師' : ''}`;
    }).join('　');
    const pending = unlockedNotes(profile).filter(key => profile.notes?.[key] === undefined).length;
    lines.push('### 生活', `今日生活剩 ${remaining}/${dailyLifeActions} 次　｜　台灣時間 05:00 補滿`,
      `背包　${produceStock(life.stock)}`, `熟練度　${skills}　｜　每項上限 ${masteryLimit.toLocaleString('en-US')}`,
      `製作配方　1 份${lifeProducts[lifeJobs.craft.input].name} → 1 份${lifeProducts[lifeJobs.craft.output].name}`,
      `市集收購　${Object.entries(lifeProducts).map(([id, item]) => `${item.name} ${quote[id]} 銀／${item.unit}`).join('　')}`);
    lines.push(`藥膏也可以在戰鬥時使用，最多回復 ${salveHealing} 點生命。`);
    if (pending) lines.push(`手記裡有 ${pending} 件新鮮事，忙完了去看看吧。`);
    if (remaining > 0) {
      components.push(row(...Object.entries(lifeJobs).map(([id, job]) => ({
        ...button(`life-${id}`, job.label), disabled: Boolean(job.input && !life.stock[job.input])
      }))));
    }
    components.push(row(button('notes', '生活手記'), secondary('fishing', '魚種圖鑑'), secondary('workshop', '進階採集與製作'), ...batchLink),
      row(secondary('gazette', '本週傳聞'), secondary('market', '去市集'), secondary('home', '回到城鎮')));
  } else if (page === 'workshop' && inTown) {
    const scene = workshopScene(profile, day);
    lines.push(...scene.lines, `雲岸魚湯可在戰鬥中回復最多 ${stewHealing} 點生命。鍛造胚料會存為普通材料。`);
    if (scene.actions.length) components.push(row(...scene.actions.map(([action, label, disabled]) => ({
      ...button(action, label), disabled
    }))));
    components.push(row(secondary('life', '回到生活'), secondary('market', '去市集'), ...batchLink));
  } else if (page === 'fishing' && inTown) {
    const scene = fishingScene(profile, day, dailyLifeActions - lifeState(profile, day).used);
    lines.push(...scene.lines);
    if (scene.actions.length) components.push(row(...scene.actions.map(([action, label]) => button(action, label))));
    components.push(row(secondary('life', '回到生活'), secondary('notes', '生活手記'), ...batchLink));
  } else if (page === 'produce' && inTown) {
    const { stock } = lifeState(profile, day);
    lines.push('### 啵啵收購生活產物', '-# 台灣時間每日 05:00 更新');
    for (const [id, item] of Object.entries(lifeProducts)) {
      const count = stock[id] ?? 0;
      const price = quote[id];
      lines.push(`${item.name} ×${count}　｜　${price} 銀／${item.unit}`);
      if (!count) continue;
      const sales = [button(`market-sell-${id}-1-${price}`, `賣${item.name} 1 ${item.unit} · +${price} 銀`)];
      if (count > 1) sales.push(button(`market-sell-${id}-${count}-${price}`,
        `全賣${item.name} ${count} ${item.unit} · +${count * price} 銀`),
      secondary(`market-quantity-${id}-${price}`, `選擇${item.name}數量`));
      components.push(row(...sales));
    }
    components.push(row(secondary('market', '回市集'), secondary('life', '去生活'), secondary('home', '回到城鎮'), ...batchLink));
  } else if (page === 'housing' && inTown) {
    const { current, next, invested, index } = residence(profile);
    lines.push('### 住宅', `目前住處　${profile.lodging}　｜　累計房款 ${invested.toLocaleString('en-US')} 銀`,
      current?.story, '-# 每天可搬一次家，免房租。搬家只需付差額。');
    if (next) {
      const price = next.price.toLocaleString('en-US');
      lines.push(`升級為${next.name}需 ${price} 銀。`);
      if (profile.moveDay === day) lines.push('今天剛搬過家，明天再來看房吧。');
      else if (profile.balance >= next.price) {
        lines.push(`付完房款還剩 ${profile.balance - next.price} 銀。`);
        components.push(row(button(index ? `house-upgrade-${index + 1}` : 'house-buy', `確認入住${next.name} · ${price} 銀`)));
      } else lines.push(`還差 ${(next.price - profile.balance).toLocaleString('en-US')} 銀。`);
    }
    components.push(row(secondary('market', '去市集'), secondary('home', '回到城鎮')));
  } else if ((page === 'honey' || page === 'honey-disguise' || page === 'honey-inquiry') && inTown) {
    const scene = honeyScene(profile, day, tariff, page);
    art.scene = 'theater';
    lines.push(...scene.lines);
    if (page === 'honey') {
      for (const [action, label] of scene.actions) components.push(row(button(action, label)));
      const links = [secondary('notes', '生活手記'), secondary('theater', '愚者之夜'), secondary('quotes-frog', '王冠蛙行情')];
      if (scene.followup) links.push(secondary(...scene.followup));
      if (canOpenTheaterDelivery(profile)) links.push(secondary('cargo', '查看紙王冠補運'));
      components.push(row(...links));
      const back = [secondary('residents', '居民與案件'), secondary('home', '回到城鎮')];
      if (canOpenPropRoom(profile)) back.unshift(secondary('prop-room', '查看劇院道具庫'));
      if (canOpenTicketOrder(profile)) back.unshift(secondary('ticket-order', '查看首演樣票委託'));
      components.push(row(...back));
    } else {
      if (scene.actions.length) components.push(row(...scene.actions.map(([action, label]) => button(action, label))));
      components.push(row(secondary('honey', '回到劇院貨單')));
    }
  } else if ((page === 'cargo' || page === 'cargo-inquiry') && inTown) {
    const scene = theaterDeliveryScene(profile, day, tariff, page);
    art.scene = 'theater';
    lines.push(...scene.lines);
    if (scene.actions.length) components.push(row(...scene.actions.map(([action, label]) => button(action, label))));
    components.push(row(page === 'cargo-inquiry' ? secondary('cargo', '回到補運') : secondary('honey', '回到劇院貨單')));
  } else if (page === ticketOfficeRevisitPage && inTown) {
    const scene = ticketOrderScene(profile, day, tariff, page);
    art.scene = 'theater';
    lines.push(...scene.lines, ...ticketTheaterLines(profile));
    const back = [secondary('theater', '回到劇院')];
    if (canRevisitTicketOffice(profile)) back.unshift(secondary('ticket-order-inquiry', '回到樣票盤查'));
    components.push(row(...back));
  } else if (inTown && ['ticket-order', 'ticket-order-inquiry', ticketSentencePage, ticketCompensationPage, ticketLedgerPage,
    ticketHushPage, ticketTransferPage, ticketBuybackPage].includes(page)) {
    const scene = ticketOrderScene(profile, day, tariff, page);
    art.scene = 'theater';
    lines.push(...scene.lines);
    const actions = scene.actions.map(([action, label]) => button(action, label));
    for (let index = 0; index < actions.length; index += 2) components.push(row(...actions.slice(index, index + 2)));
    if (page === 'ticket-order') components.push(row(secondary('theater', '回到劇院')));
    else if (page === 'ticket-order-inquiry') components.push(row(secondary('ticket-order', '回到樣票委託')));
    else components.push(row(secondary('ticket-order-inquiry', '回到樣票盤查')));
  } else if ((page === 'prop-room' || page === 'prop-room-sneak' || page === 'prop-room-inquiry') && inTown) {
    const scene = propRoomScene(profile, day, tariff, page);
    art.scene = 'theater';
    lines.push(...scene.lines);
    if (scene.actions.length) components.push(row(...scene.actions.map(([action, label]) => button(action, label))));
    const back = [page === 'prop-room' ? secondary('theater', '回到劇院') : secondary('prop-room', '回到庫房入口')];
    if (page === 'prop-room' && canOpenLanternReport(profile)) back.unshift(secondary('lantern-report', '回報三號燈籠'));
    components.push(row(...back));
  } else if ((page === 'lantern-report' || page === 'lantern-report-lie' || page === 'lantern-report-inquiry') && inTown) {
    const scene = lanternReportScene(profile, day, tariff, page);
    art.scene = 'theater';
    lines.push(...scene.lines);
    if (scene.actions.length) components.push(row(...scene.actions.map(([action, label]) => button(action, label))));
    components.push(row(page === 'lantern-report' ? secondary('prop-room', '回到道具庫') : secondary('lantern-report', '回到交班櫃檯')));
  } else if (inTown && page.startsWith('street-') && Object.hasOwn(districts, page.split('-')[1])) {
    const [, key, selected] = page.split('-');
    const scene = streetScene(profile, key, selected);
    if (key === 'bell') art.scene = 'tower';
    if (key === 'wings') art.scene = 'theater';
    lines.push(...scene.lines);
    if (scene.actions.length) components.push(row(...scene.actions.map(([action, label]) => button(action, label))));
    if (Object.keys(scene.menu).length) components.push(select(`reread-${key}`, '重讀這條街的故事', scene.menu));
    const routes = Object.entries(scene.labels)
      .filter(([id]) => !scene.actions.some(([action]) => action === `street-${id}`))
      .map(([id, label]) => ({ ...secondary(`street-${id}`, label), disabled: key === id }));
    components.push(row(...routes.slice(0, 2)), row(...routes.slice(2)));
    components.push(row(secondary('residents', '居民與案件'), secondary('home', '回到城鎮')));
  } else if (page === 'purse-revisit' && inTown) {
    const scene = purseRevisitScene(profile);
    lines.push(...scene.lines, `**啵啵好感**　${profile.residentAffinity?.bobo ?? 0}`);
    const caution = boboCautionLine(profile);
    if (caution) lines.push(caution);
    if (scene.actions.length) components.push(row(...scene.actions.map(([action, label]) => button(action, label))));
    components.push(row(secondary('residents', '回到案件'), secondary('market', '回到市集')));
  } else if ((page === 'residents' || page === 'black-market' || page === 'purse-theft' || page === 'seal-inquiry') && inTown) {
    const scene = page === 'seal-inquiry' ? purseInquiryScene(profile, day, tariff) : residentScene(profile, day, tariff, page);
    lines.push(...scene.lines);
    if (scene.actions.length) components.push(row(...scene.actions.map(([action, label]) => button(action, label))));
    if (page !== 'residents') components.push(row(secondary('residents', '回到案件')));
    else {
      const walks = walkIndex(profile);
      const cases = Number(Boolean(profile.purseCase?.closedDay)) + Number(Boolean(profile.honey?.closed));
      lines.push(`**城鎮奇遇**　${walks.count + cases}/30　·　${walks.available ? walks.available + ' 處有新故事' : '散步紀錄可重讀'}`);
      components.push(row(secondary('honey', '王冠上的蜂蜜'), secondary('gazette', '本週傳聞'),
        secondary('street-bell', '到鎮上散步'), secondary('guild', '商會櫃檯')));
      components.push(row(secondary('home', '回到城鎮')));
    }
  } else if (inTown && (page === 'theater' || page.startsWith('playbill-'))) {
    const scene = theaterScene(profile, day, page.slice('playbill-'.length));
    art.scene = 'theater';
    lines.push(...scene.lines);
    if (page === 'theater') lines.push(...ticketTheaterLines(profile));
    if (scene.actions.length) components.push(row(...scene.actions.map(([action, label]) => button(action, label))));
    if (Object.keys(scene.archive).length) components.push(select('playbill', '重讀謝幕後記', scene.archive));
    const back = [secondary('home', '回到城鎮')];
    if (scene.reading) back.unshift(secondary('theater', '今日節目單'));
    if (page === 'theater' && canOpenPropRoom(profile)) back.unshift(secondary('prop-room', '查看劇院道具庫'));
    if (page === 'theater' && canRevisitTicketOffice(profile)) {
      components.push(row(secondary('ticket-order', '查看首演樣票委託'), secondary(ticketOfficeRevisitPage, '回訪劇院票房')));
    } else if (page === 'theater' && canOpenTicketOrder(profile)) {
      back.unshift(secondary('ticket-order', '查看首演樣票委託'));
    }
    components.push(row(...back));
  } else if (inTown && page.startsWith('chronicle-') && Object.hasOwn(encounters, page.split('-')[1])) {
    const [, key, id] = page.split('-');
    const scene = encounterBook(profile, key, id);
    lines.push(...scene.lines);
    for (const [action, label] of scene.actions) components.push(row(button(action, label)));
    if (Object.keys(scene.menu).length) components.push(select(`entries-${key}`, '翻閱已帶回的見聞', scene.menu));
    if (Object.keys(encounters).length > 1) {
      components.push(row(...Object.keys(encounters).map(other => ({
        ...secondary(`chronicle-${other}`, courts[other].suit), disabled: other === key
      }))));
    }
    components.push(row(button(visitPage(key), `探索${courts[key].suit}王陵`), secondary('tombs', '四王遺夢'), secondary('home', '回到城鎮')));
  } else if (page === 'tombs' && inTown) {
    lines.push('### 四王遺夢', '四座王陵共用每日兩趟。選好目的地後，確認出發才扣款。');
    for (const [key, court] of Object.entries(courts)) {
      const { research, readActs = 0, endingDay } = courtProgress(profile, key);
      const prefix = key === 'heart' ? 'story' : `story-${key}`;
      const visit = visitPage(key);
      const available = research >= redHeartActs[readActs]?.threshold;
      const status = endingDay ? '已讀完結局' : readActs === 8 ? '可讀結局' : available ? '有新回憶' : '';
      lines.push(`**${court.name} · ${court.king}**　研究 ${research}/31　已讀 ${readActs}/8　${status}`);
      components.push(row(button(visit, `探索${court.suit}王陵`), secondary(prefix, `${court.suit}遺夢錄`)));
    }
    const lastCourt = profile.expedition?.court;
    const archive = Object.hasOwn(encounters, lastCourt) ? lastCourt : 'heart';
    const navigation = [secondary(`chronicle-${archive}`, '沿途見聞'), secondary('home', '回到城鎮')];
    if (hasStorybook(profile)) lines.push('三十二幕已收齊。奶油把四本薄冊裝訂成了《四王遺夢》。');
    if (hasFourCrowns(profile)) {
      lines.push('紙偶從名冊裡探出頭。「四頂都到了？跟我來，該敲鐘了。」');
      navigation.unshift(profile.finaleDay ? secondary('finale', '重讀終章') : button('story-finale', '閱讀終章'));
    }
    if (canDine(profile)) navigation.unshift(profile.dinnerDay ? secondary('dinner', '重讀晚宴') : button('story-dinner', '赴四人的晚宴'));
    components.push(row(...navigation));
  } else if (page === 'dinner' && inTown && profile.dinnerDay && canDine(profile)) {
    art.scene = 'dinner';
    lines.push('### 後記 · 四人的晚宴',
      '你循著香味走上鐘樓。四位陛下擠在一張小圓桌旁。桌腳短了一截，萬世正捏著書末的空白頁，估算得撕幾張才夠。',
      '「別撕。」優然從口袋裡摸出一片銀，彎了兩下，墊到桌腳底下。夏澄試著搖了搖桌子，魚湯總算沒再灑出來。',
      '「人齊了嗎？」瑟洛問。四個人互相看看，一起轉頭望向門口。',
      '奶油從你身後鑽了過去。「就知道你們只數自己。」牠用尾巴勾出第五張椅子，替你拍掉上頭的灰。');
    components.push(row(secondary('tombs', '四王遺夢'), secondary('home', '回到城鎮')));
  } else if (page === 'finale' && inTown && profile.finaleDay && hasFourCrowns(profile)) {
    art.scene = 'finale';
    lines.push('### 終章 · 四座空棺',
      '紙偶領你走下鐘樓的石階。四座石棺都敞著，裡頭空蕩蕩的。每座棺裡只留了一頂王冠，旁邊擺著一張入場券。',
      '午夜過了，月鐘響了四聲。你等了一會兒，正要把票放回去，頭頂又傳來一聲鐘響。',
      '票背慢慢浮出一行字。「那一年，替我們入土的，是國王這個名字。」',
      '石階上站著四個戴面具的人。最前頭那位朝你眨了眨眼。四位愚者一同欠身，讓出一條回鎮的路。');
    components.push(row(secondary('tombs', '四王遺夢'), secondary('home', '回到城鎮')));
  } else if (page.startsWith('story') && inTown) {
    const book = journal(profile, page);
    art.scene = book.scene;
    lines.push(...book.lines);
    if (book.replies) {
      components.push(row(...Object.entries(book.replies).map(([choice, [label]]) => ({
        ...secondary(`${book.prefix}-reply-${choice}`, label), disabled: choice === book.reply
      }))));
    }
    if (book.actions.length) components.push(row(...book.actions.map(([action, label]) => button(action, label))));
    if (Object.keys(book.revisit).length) components.push(select(`${book.prefix}-revisit`, '重讀已讀幕', book.revisit));
    const back = [secondary('tombs', '四王遺夢'), secondary('home', '回到城鎮')];
    if (page !== book.prefix) back.unshift(secondary(book.prefix, '回遺夢錄'));
    components.push(row(...back));
  } else if (page === 'trail' && trail) {
    lines.push(...trail.lines);
    for (const [action, label] of trail.actions) components.push(row(button(action, label)));
    components.push(row(secondary('home', '繼續探索')));
  } else if (adventure) {
    const run = adventure.expedition;
    const court = courts[run?.court ?? 'heart'];
    art.scene = run && court.sceneActs.includes(run.act ?? 1) ? court.scene : adventure.scene;
    lines.push(...adventure.lines);
    const options = adventure.actions.map(([action, label]) => button(action, label));
    if (run?.phase === 'investigate' && options.some(item => item.label.length > 7)) {
      if (options.length > 3) components.push(row(...options.splice(0, 2)));
      components.push(...options.map(item => row(item)));
    } else if (run?.phase === 'fight') {
      const supplies = adventure.supplies.map(([action, label]) => button(action, label));
      const extraActions = options.splice(5);
      components.push(row(...options));
      if (supplies.length > 2) components.push(row(...supplies.splice(0, 2)));
      if (extraActions.length) components.push(row(...extraActions, ...supplies.splice(0, 1)));
      components.push(...supplies.map(item => row(item)));
    } else if (options.length) components.push(row(...options));
    if (adventure.gearActions?.length) components.push(row(...adventure.gearActions.map(([action, label]) => secondary(action, label))));
    if (adventure.mirrorAvailable) components.push(row(secondary('mirror', '查看鏡戰')));
    if (trail && page !== 'mirror') {
      const [, title] = encounters[run.court][run.encounter];
      lines.push(`-# 沿途見聞　〈${title}〉`);
      components.push(row(secondary('trail', run.encounterChoice === undefined ? '停下來看看' : '回看剛才的選擇')));
    }
    if (adventure.tip) {
      lines.push(...adventure.tip.lines);
      components.push(row(secondary(adventure.tip.action, adventure.tip.label), secondary(`quiet-${adventure.key}`, '先照原路走')));
    } else if (page.startsWith('quiet-')) {
      components.push(row(secondary(visitPage(adventure.key), '再看看手帳')));
    }
    if (adventure.assists?.length) components.push(row(...adventure.assists.map((move, i) =>
      secondary(`heart-assist-${i}`, move.label))));
    components.push(adventure.expedition
      ? row(secondary('bag', '角色與背包'), button('heart-retreat', '撤退 · 結束本趟', ButtonStyle.Danger))
      : row(secondary('character', '配點與裝備'), secondary(`album-${adventure.key}`, '四陵收藏'),
        secondary('tombs', '四王遺夢'), secondary('home', '回到城鎮')));
  } else {
    switch (profile?.stage) {
      case undefined:
        art.scene = 'tower';
        lines.push('暮色落到鎮門，你沿著石街走到鐘樓下。', '🐈 奶油從石階上跳下來，把鐘繩遞給你。',
          '「拉一下就好。上次有人拉了三下，四位陛下都醒了。」');
        components.push(row(button('open-name', '敲一下暮鐘')));
        break;
      case 'avatar':
        if (!preview) art.scene = 'prologue';
        if (preview) {
          art.avatar = preview;
          art.preview = true;
          lines.push(`奶油把名冊轉過來。「${avatars[preview]}，像你嗎？想換就說一聲，墨水還沒乾。」`);
        } else {
          lines.push('你拉了拉鐘繩。大鐘晃了一下，卻沒響。奶油仰頭看了一會兒，翻開旅人名冊。',
            `「${escapeMarkdown(profile.name)}，對吧？挑個髮型吧，我先畫給你看。」`);
        }
        components.push(select('preview-avatar', preview ? '換個髮型看看' : '選擇髮型預覽', avatars));
        if (preview) components.push(row(button(`confirm-avatar-${preview}`, '就用這款')));
        break;
      case 'mask':
        lines.push('奶油掀開面具盒。「挑一副吧。想露臉的話，選素面就好。」');
        components.push(select('mask', '選擇面具', masks));
        break;
      case 'origin':
        lines.push('奶油在名冊下方留了一行。「進鎮前，你是做什麼的？」');
        components.push(select('origin', '選擇出身', origins));
        break;
      case 'enroll':
        lines.push('### 確認旅人資料', `${escapeMarkdown(profile.name)}　·　${avatars[profile.avatar]}　·　${masks[profile.mask]}`,
          `${origins[profile.origin].name}　｜　紀念品 ${origins[profile.origin].keepsake}`,
          '入住後領 150 銀、黑麥麵包與火把各兩份、基礎工具和免費旅館房間。');
        components.push(row(button('enroll', '確認創角並入住')));
        break;
      case 'bell':
        art.scene = 'tower';
        lines.push('### 消失的鐘聲', '奶油把耳朵貼上石牆。「上面的鐘沒響。你聽，聲音在下面。」',
          `「先收好${profile.keepsake}。」牠把鐘繩底下的黃銅齒輪推給你。`,
          '齒輪旁的石粉上留著一串腳印。你順著石階往下看，只有下去的，沒見著回來的。');
        components.push(row(...Object.entries(clues).map(([value, clue]) => button(`clue-${value}`, clue.label))));
        break;
      case 'ready':
        art.scene = 'corridor';
        lines.push('### 紅心側門', clues[profile.clue].text,
          `目的地是永夜雙兔王陵的紅心外廊。確認出發會花 ${prices.entry} 銀與今日 1 趟。`);
        components.push(row(button('enter', `確認入陵 · ${prices.entry} 銀`)));
        break;
      case 'tomb':
        art.scene = 'youran';
        lines.push('### 繼續探索 · 紅心外廊', `出發日 ${profile.departureDay}　｜　此趟已付入陵費`,
          '燭光照出一隻胸口缺了齒輪的銀兔。工坊門後的銀髮青年戴著工匠手套，把燭台往你這邊挪了挪。',
          '「我是優然。把黃銅齒輪嵌進兔胸，順著兔耳的方向轉。聽到第三聲喀噠，就能鬆手了。」');
        components.push(row(button('clear', '轉動機關')));
        break;
      case 'report':
        art.scene = 'tower';
        lines.push('### 回鐘樓交差', '第三聲喀噠響起，銀兔的連桿拉緊了上方的鐘繩。地底的敲擊停了，暮鐘在頭頂響了一下。',
          '你帶回兩份普通材料，也把銀兔齒輪的齒印拓下來，登錄到圖鑑。',
          `回報「消失的鐘聲」可領 ${prices.reward} 銀，並使用今日的委託額度。`);
        components.push(row(button('report', `交差 · +${prices.reward} 銀`)));
        break;
      case 'complete':
        art.scene = 'tower';
        const pending = pendingTownTask(profile, day);
        if (pending) {
          const [action, label] = pending;
          lines.push(`**待續**　${label}`);
          if (action !== 'residents') components.push(row(button(action, label)));
        }
        if (profile.expedition?.phase === 'ended') {
          const { room } = roomFor(profile.expedition);
          const investigated = profile.expedition.result === 'success' && profile.expedition.observed;
          lines.push(`### ${room} · 上一趟結果`, investigated ? discoveries[room].result : profile.expedition.detail);
          if (profile.expedition.result === 'success') {
            lines.push(profile.expedition.rewards);
            const key = profile.expedition.court ?? 'heart';
            if (profile.encounters?.[key]?.[profile.expedition.encounter] && encounters[key]?.[profile.expedition.encounter]) {
              const [, title] = encounters[key][profile.expedition.encounter];
              lines.push(`-# 〈${title}〉已收進「四王遺夢」的沿途見聞。`);
              components.push(row(secondary(`chronicle-${key}`, `翻開${courts[key].suit}見聞`)));
            }
            if (profile.expedition.newCrown ?? (courtProgress(profile, key).research === crownResearch &&
              profile.catalog.includes(`${courts[key].suit}王冠`))) {
              art.scene = `crown-${key}`;
              lines.push(courts[key].crownNote);
            }
          } else {
            lines.push('出發時已扣除本趟額度與入陵費。本趟未獲得材料、研究或收藏。');
            if (profile.expedition.recovery) {
              const { rescue, medical, rescueWaived } = profile.expedition.recovery;
              const waiver = rescueWaived ? '（首次正式入陵免救援費）' : '';
              lines.push(`救援 ${rescue} 銀${waiver}、醫療 ${medical} 銀，實扣 ${rescue + medical} 銀。`,
                '已回城休息，下一趟以滿生命出發。');
            }
          }
        } else {
          lines.push('### 第一晚已完成', '奶油把收據壓在旅館鑰匙旁。「聽，這回是上面的鐘。房間留好了，火把去啵啵那裡補。」',
            '優然在拓印角落畫了一扇維修門。再往紅心王陵裡走，遺夢錄的第一幕就從門後的地下工坊開始。');
        }
        const unread = redHeartActs[profile.redHeartStory?.readActs ?? 0];
        if (unread && profile.research >= unread.threshold) lines.push(`遺夢錄可讀〈${unread.title}〉。`);
        if (!unread && !profile.redHeartStory?.endingDay) lines.push('紅心遺夢錄的結局已可閱讀。');
        const weekend = program(day);
        if (weekend.preview) lines.push(`週五預告　愚者之夜〈${weekend.play.title}〉`);
        if (weekend.open) {
          const show = profile.show?.day === day ? profile.show : undefined;
          const status = !show ? '可入席' : show.phase === 'curtain' ? '已謝幕' : '可續看';
          lines.push(`愚者之夜〈${weekend.play.title}〉 · ${weekend.label}${status}`);
        }
        components.push(row(button('red-heart', '再探紅心王陵'), button('life', '生活'),
          secondary('market', '去市集'), secondary('housing', '住宅'),
          button('residents', profile.purseCase && !profile.purseCase.closedDay && !profile.purseCase.withdrawnDay ?
            '繼續查案' : '居民與案件')));
        break;
    }
    if (profile?.balance !== undefined) {
      const navigation = [secondary('bag', '角色與背包')];
      if (inTown) navigation.unshift(button('tombs', '四王遺夢'), button('story', '紅心遺夢錄'), secondary('friends', '夥伴手帳'));
      if (inTown) navigation.push(secondary('theater', '愚者之夜'));
      components.push(row(...navigation));
    }
  }

  if (receipt) lines.push(`-# ${receiptLine(receipt)}`);
  const frame = frameTheme(page, profile, adventure);
  return { content: lines.join('\n'), components, art, frame, allowedMentions: { parse: [] } };
}
