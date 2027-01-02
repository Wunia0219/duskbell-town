import { DatabaseSync } from 'node:sqlite';
import { advance, gameDay } from './first-night.js';
import { advanceLife, advancedLifeAction, deepWorkSaleAction, reconcileLifeBatch, sellDeepWork } from './life.js';
import { fishingLocationAction } from './fishing.js';
import { buyEventSupplies, eventShopPurchase, isMarketSale, marketQuote, marketSaleAction, sellMarketQuantity, tariffFor } from './market.js';
import { advanceRedHeart } from './red-heart.js';
import { advanceStory } from './courts.js';
import { advanceCase } from './residents.js';
import { advanceCompanion, isPetTalk } from './companions.js';
import { advanceTheater } from './theater.js';
import { advanceCharacter } from './character.js';
import { answerNote } from './field-notes.js';
import { successfulExpeditions, switchWish } from './relics.js';
import { wearTitle } from './achievements.js';
import { advanceHoney } from './honey.js';
import { advanceTheaterDelivery } from './theater-delivery.js';
import { advanceTicketOrder } from './ticket-order.js';
import { advanceGuildLedger } from './guild-ledger.js';
import { advancePropRoom } from './prop-room.js';
import { advanceLanternReport } from './lantern-report.js';
import { chooseWalk } from './town-walks.js';
import { chooseEncounter } from './encounters.js';
import { openExchange, orderDetails, setReminder } from './exchange.js';
import { advanceNews } from './gazette.js';
import { restoreBattleRecord } from './battle-recovery.js';
import { reconcileFactionStanding } from './faction-standing.js';

function advanceGame({ profile, day, quote, tariff }, action, value, random, board) {
  const eventOrder = eventShopPurchase.exec(action);
  if (eventOrder) return buyEventSupplies(profile, eventOrder[1], day, value);
  if (action.startsWith('trade-')) return orderDetails(profile, board(), action);
  if (action.startsWith('news-')) return advanceNews(profile, action, day, tariff, board().issue);
  if (action.startsWith('cottage-')) return setReminder(profile, action);
  if (action.startsWith('trail-') || action.startsWith('recall-')) return chooseEncounter(profile, action);
  if (action.startsWith('walk-')) return chooseWalk(profile, action);
  if (action.startsWith('wish-')) return switchWish(profile, action, day);
  if (action.startsWith('title-')) return wearTitle(profile, action);
  if (action.startsWith('honey-')) return advanceHoney(profile, action, day, tariff, value);
  if (action.startsWith('cargo-')) return advanceTheaterDelivery(profile, action, day, tariff, value, random);
  if (action.startsWith('ticket-order-')) return advanceTicketOrder(profile, action, day, tariff, value, random);
  if (action.startsWith('guild-')) return advanceGuildLedger(profile, action, day, tariff, value, random);
  if (action.startsWith('prop-room-')) return advancePropRoom(profile, action, day, tariff, value, random);
  if (action.startsWith('lantern-report-')) return advanceLanternReport(profile, action, day, tariff, value, random);
  if (action.startsWith('note-')) return answerNote(profile, action);
  if (action.startsWith('build-')) return advanceCharacter(profile, action);
  if (action.startsWith('show-')) return advanceTheater(profile, action, day, value);
  if (isPetTalk(action) && value !== day) {
    return { notice: '已經過了早上五點。今天想陪哪一位夥伴？請重新選擇，這次還沒用掉額度。' };
  }
  if (isMarketSale(action) && value !== day) {
    return { notice: '收購報價已更新，請確認下方的新價格後再出售。' };
  }
  const sale = marketSaleAction.exec(action);
  if (sale) return sellMarketQuantity(profile, day, quote, sale[1], Number(sale[2]), Number(sale[3]));
  if (action.startsWith('heart-enter') && value !== day && (value !== undefined || tariff.min > 0)) {
    return { notice: '今天的入陵費已更新，請重新確認後再出發。' };
  }
  if (fishingLocationAction.test(action) && value !== day) {
    return { notice: '釣況已換日，請確認今天可以使用的釣點。' };
  }
  const batchSale = deepWorkSaleAction.exec(action);
  if (batchSale) return sellDeepWork(profile, day, quote, value, Number(batchSale[1]));
  if (advancedLifeAction.test(action) && value !== day) return { notice: '生活卡已換日，請確認今天的作業。' };
  if (action.startsWith('heart-')) return advanceRedHeart(profile, action, day, tariff, random);
  if (action.startsWith('life-')) return advanceLife(profile, action, day, quote);
  if (action.startsWith('case-')) return advanceCase(profile, action, day, tariff, value);
  if (action.startsWith('pet-')) return advanceCompanion(profile, action, day);
  if (action.startsWith('story-')) return advanceStory(profile, action, day);
  return advance(profile, action, value, day, quote);
}

export function openGame(filename, now = Date.now, random = Math.random) {
  const db = new DatabaseSync(filename);
  db.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS saves (
      player TEXT PRIMARY KEY,
      version INTEGER NOT NULL,
      profile TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS receipts (
      id INTEGER PRIMARY KEY,
      player TEXT NOT NULL REFERENCES saves(player),
      version INTEGER NOT NULL,
      action TEXT NOT NULL,
      choice TEXT NOT NULL,
      day TEXT NOT NULL,
      label TEXT NOT NULL,
      silver INTEGER NOT NULL,
      balance INTEGER,
      UNIQUE (player, version, action, choice)
    );
    CREATE INDEX IF NOT EXISTS receipts_progress ON receipts(player, action, day);
  `);

  const readBoard = openExchange(db);
  const load = db.prepare('SELECT version, profile FROM saves WHERE player = ?');
  const save = db.prepare(`
    INSERT INTO saves (player, version, profile) VALUES (?, ?, ?)
    ON CONFLICT (player) DO UPDATE SET version = excluded.version, profile = excluded.profile
  `);
  const priorReceipt = db.prepare(`
    SELECT id, day, label, silver, balance FROM receipts
    WHERE player = ? AND version = ? AND action = ? AND choice = ?
  `);
  const writeReceipt = db.prepare(`
    INSERT INTO receipts (player, version, action, choice, day, label, silver, balance)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id, day, label, silver, balance
  `);
  const silverReceipts = db.prepare(`
    SELECT id, day, label, silver, balance FROM receipts
    WHERE player = ? AND silver != 0 ORDER BY version DESC LIMIT 5
  `);

  // Count receipts rather than inventory: sold goods and old saves still count,
  // and a replay cannot advance tomorrow's price tier a second time.
  const priorActivities = db.prepare(`
    SELECT count(*) AS total FROM receipts
    WHERE player = ? AND day < ? AND (action IN (
      'enter', 'heart-enter', 'heart-enter-club', 'heart-enter-spade', 'heart-enter-diamond',
      'life-gather', 'life-fish', 'life-craft', 'life-vein', 'life-season', 'life-stew', 'life-billet'
    ) OR (action LIKE 'life-fish-%' AND action <> 'life-fish-return-float') OR action LIKE 'life-deep-sell-%')
  `);
  const historicalBattles = db.prepare(`
    SELECT action, day, label FROM receipts WHERE player = ? AND (
      action IN ('heart-enter', 'heart-enter-club', 'heart-enter-spade', 'heart-enter-diamond')
      OR label LIKE '被%擊倒%' OR label LIKE '擊倒%'
    ) ORDER BY version
  `);
  const historicalClears = db.prepare(`
    SELECT count(*) AS total FROM receipts WHERE player = ? AND (
      action = 'clear' OR (action LIKE 'heart-%' AND instr(label, '　普通材料 2 份') > 0)
    )
  `);

  function readAt(player, timestamp) {
    const day = gameDay(timestamp);
    const row = load.get(player);
    const tariff = tariffFor(priorActivities.get(player, day).total);
    const profile = row ? JSON.parse(row.profile) : null;
    if (profile?.stage === 'complete' && !profile.battleRecord && (profile.expedition || profile.firstVisits)) {
      profile.battleRecord = restoreBattleRecord(profile, historicalBattles.all(player));
    }
    if (profile?.stage === 'complete' && profile.successfulTrips === undefined && (profile.expedition || profile.relics)) {
      // Earlier research caps could hide additional clears before visits were saved.
      profile.successfulTrips = Math.max(successfulExpeditions(profile), historicalClears.get(player).total);
    }
    return { day, tariff, quote: marketQuote(day, tariff), version: row?.version ?? 0, profile: reconcileFactionStanding(profile) };
  }

  function apply(player, expectedVersion, action, value) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const timestamp = now();
      const state = readAt(player, timestamp);
      // A name can only be recorded once, even if two name forms were open.
      const choice = action === 'avatar' || action === 'mask' || action === 'origin' ||
        action === 'clue' ? value : '';
      const previous = priorReceipt.get(player, expectedVersion, action, choice ?? '');
      let result = { ...state, notice: '這張卡的進度已更新，請使用下方選項。' };
      if (previous) {
        result = { ...state, receipt: previous, notice: '這個動作已處理。' };
      } else if (expectedVersion === state.version) {
        const next = advanceGame(state, action, value, random, () => readBoard(timestamp));
        if (next?.profile) {
          const version = state.version + 1;
          const profile = reconcileFactionStanding(reconcileLifeBatch(next.profile, state.day));
          save.run(player, version, JSON.stringify(profile));
          const receipt = writeReceipt.get(player, expectedVersion, action, choice ?? '', state.day,
            next.label, next.silver, profile.balance ?? null);
          result = { ...state, version, profile, receipt };
        } else if (next?.notice) {
          result = { ...state, notice: next.notice };
        }
      }
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  return { read: player => readAt(player, now()), apply, exchange: () => readBoard(now()),
    receipts: player => silverReceipts.all(player), close: () => db.close() };
}
