import { DatabaseSync } from 'node:sqlite';
import { advance, gameDay } from './first-night.js';
import { advanceLife } from './life.js';
import { advanceRedHeart } from './red-heart.js';

function advanceGame(profile, action, value, day) {
  if (action.startsWith('heart-')) return advanceRedHeart(profile, action, day);
  if (action.startsWith('life-')) return advanceLife(profile, action, day);
  return advance(profile, action, value, day);
}

export function openGame(filename, now = Date.now) {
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
  `);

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

  function read(player, day = gameDay(now())) {
    const row = load.get(player);
    return row ? { day, version: row.version, profile: JSON.parse(row.profile) }
      : { day, version: 0, profile: null };
  }

  function apply(player, expectedVersion, action, value) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const state = read(player);
      // A name can only be recorded once, even if two name forms were open.
      const choice = action === 'avatar' || action === 'mask' || action === 'origin' ||
        action === 'clue' ? value : '';
      const previous = priorReceipt.get(player, expectedVersion, action, choice ?? '');
      let result = { ...state, notice: '這張卡的進度已更新，請使用下方選項。' };
      if (previous) {
        result = { ...state, receipt: previous, notice: '這個動作已處理。' };
      } else if (expectedVersion === state.version) {
        const next = advanceGame(state.profile, action, value, state.day);
        if (next?.profile) {
          const version = state.version + 1;
          save.run(player, version, JSON.stringify(next.profile));
          const receipt = writeReceipt.get(player, expectedVersion, action, choice ?? '', state.day,
            next.label, next.silver, next.profile.balance ?? null);
          result = { ...state, version, profile: next.profile, receipt };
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

  return { read, apply, receipts: player => silverReceipts.all(player), close: () => db.close() };
}
