import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Collection, ComponentType as Type, ContainerBuilder, MessageFlags, Routes } from 'discord.js';
import { openGame } from '../src/store.js';
import { fishingWeather } from '../src/fishing.js';
import { previousMarketQuote } from '../src/market.js';
import { courts, courtProgress } from '../src/courts.js';
import { alternateEndings, branches } from '../src/alternate-endings.js';
import { discoveries } from '../src/investigation.js';
import { companions } from '../src/companion-stories.js';
import { notes, answerNote, fieldScene } from '../src/field-notes.js';
import { reports } from '../src/gazette-stories.js';
import { contracts } from '../src/exchange.js';
import { advanceRedHeart, combatTurn } from '../src/red-heart.js';
import { drawCourtBattle } from '../src/court-battles.js';
import { character, xpForLevel } from '../src/character.js';
import { advanceCase } from '../src/residents.js';
import { renderCard } from '../src/town-card.js';
import { framedReply } from '../src/card-frame.js';
import { respond, readScope, checkIdentity, town } from '../src/town.js';

const app = '123456789012345678';
const scope = readScope({
  DUSKBELL_GUILD_ID: '111111111111111111',
  DUSKBELL_CHANNEL_ID: '222222222222222222'
});
const { guildId, channelId } = scope;
const basePriceTime = Date.parse('2026-12-28T12:00:00+08:00');
// Local illustrations are deliberately excluded from the public repository.
const localArt = existsSync(new URL('../docs/mockups/traveler-single-braid-v1.png', import.meta.url));

test('missing or malformed scope fails closed', () => {
  assert.throws(() => readScope({}));
  assert.throws(() => readScope({ DUSKBELL_GUILD_ID: guildId, DUSKBELL_CHANNEL_ID: '*' }));
  assert.throws(() => readScope({ DUSKBELL_CHANNEL_ID: channelId }));
});

// Read the visible content from the same components that Discord receives.
function readFrame(data) {
  assert.equal(data.flags, MessageFlags.IsComponentsV2);
  assert.ok(!data.content && !data.embeds?.length);
  assert.equal(data.components.length, 1);
  const [frame] = data.components;
  assert.equal(frame.type, Type.Container);
  new ContainerBuilder(frame).toJSON();
  const parts = frame.components;
  const content = parts.flatMap(part => part.type === Type.Section ? part.components : [part])
    .filter(part => part.type === Type.TextDisplay).map(part => part.content).join('\n');
  const components = parts.filter(part => part.type === Type.ActionRow);
  const image = parts.find(part => part.type === Type.MediaGallery)?.items[0].media;
  const thumbnail = parts.find(part => part.type === Type.Section)?.accessory.media;
  assert.ok(content.length > 0 && content.length <= 4000);
  assert.ok(parts.length <= 10);
  assert.ok(components.every(row => row.components.length <= 5));
  return { ...data, components, content, image, thumbnail, frame };
}

const input = {
  guildId, channelId, applicationId: app, commandName: '城鎮', user: { id: '42' },
  isChatInputCommand: () => true, isButton: () => false,
  isStringSelectMenu: () => false, isModalSubmit: () => false,
  showModal: data => data.toJSON(),
  async deferReply({ flags }) { this.replyFlags = flags; },
  deferUpdate: async () => {},
  editReply(data) { return { ...readFrame(data), flags: this.replyFlags }; }
};
const button = { ...input, isChatInputCommand: () => false, isButton: () => true,
  customId: 'duskbell:v2:42:0:open-name' };

test('only the intended guild, channel and application', async t => {
  const game = openGame(':memory:');
  t.after(() => game.close());
  assert.equal(guildId, '111111111111111111');
  assert.equal(channelId, '222222222222222222');
  for (const i of [input, button]) {
    for (const invalid of [{ guildId: 'other' }, { channelId: 'thread' },
      { channel: { isThread: () => true } }, { guildId: null }, { applicationId: 'other' }]) {
      assert.equal(await respond({ ...i, ...invalid }, app, scope, game), undefined);
    }
  }
});
test('one private greeting and a bound name form', async t => {
  const game = openGame(':memory:');
  t.after(() => game.close());
  assert.equal(town.toJSON().name, '城鎮');
  const first = await respond(input, app, scope, game);
  assert.equal(first.flags, MessageFlags.Ephemeral);
  assert.equal(first.components[0].components[0].custom_id, button.customId);
  const modal = await respond(button, app, scope, game);
  assert.equal(modal.custom_id, 'duskbell:v2:42:0:name');
  assert.equal(modal.components[0].component.max_length, 24);
  assert.equal(await respond({ ...button, user: { id: '7' } }, app, scope, game), undefined);
  assert.equal(await respond({ ...input, commandName: '其他' }, app, scope, game), undefined);
  assert.equal(game.read('7').profile, null);
});

test('six previews are read-only and only the confirmed portrait survives stale choices', async t => {
  const game = openGame(':memory:', () => basePriceTime);
  t.after(() => game.close());
  game.apply('42', 0, 'name', '小丘');
  const initial = game.read('42');
  const interact = event => respond(event, app, scope, game);
  const register = await interact(input);
  if (localArt) assert.equal(register.image.url, 'attachment://prologue-v1.png');
  const menu = register.components[0].components[0];
  const expected = {
    cropped: 'short-hair', braid: 'single-braid', bob: 'shoulder-length',
    tied: 'tied-hair', wavy: 'long-wavy', straight: 'long-straight'
  };
  const select = { ...button, isButton: () => false, isStringSelectMenu: () => true, customId: menu.custom_id };
  assert.deepEqual(menu.options.map(option => option.value), Object.keys(expected));
  const confirmations = {};
  for (const { value, label } of menu.options) {
    const card = await interact({ ...select, values: [value] });
    assert.ok(card.content.includes(label));
    const name = `traveler-${expected[value]}-v1.png`;
    if (localArt) {
      assert.equal(card.files.length, 1);
      assert.equal(card.files[0].name, name);
      assert.equal(card.files[0].attachment.toString('ascii', 1, 4), 'PNG');
      assert.equal(card.image.url, `attachment://${name}`);
    }
    confirmations[value] = { ...button, customId: card.components[1].components[0].custom_id };
    assert.deepEqual(game.read('42'), initial);
  }
  assert.equal(await interact({ ...select, values: ['../unknown'] }), undefined);
  assert.equal(await interact({ ...confirmations.bob, user: { id: '84' } }), undefined);
  assert.equal(game.read('84').profile, null);
  const saved = await interact(confirmations.bob);
  if (localArt) assert.equal(saved.thumbnail.url, 'attachment://traveler-shoulder-length-v1.png');
  assert.equal(game.read('42').profile.avatar, 'bob');
  for (const event of [confirmations.bob, confirmations.tied, { ...select, values: ['tied'] }, input]) {
    const reopened = await interact(event);
    assert.deepEqual(reopened.thumbnail, saved.thumbnail);
    assert.equal(game.read('42').version, initial.version + 1);
  }
});

test('retains the current portrait, drops old scenes and retries a failed upload without replaying a move', async t => {
  const game = openGame(':memory:', () => basePriceTime);
  t.after(() => game.close());
  game.apply('42', 0, 'name', '旅人');
  const attachments = new Collection([
    ['100', { id: '100', name: 'traveler-single-braid-v1.png' }],
    ['101', { id: '101', name: 'duskbell-bell-tower-v2.png' }]
  ]);
  const confirm = { ...button, message: { attachments }, customId: 'duskbell:v2:42:1:confirm-avatar-braid' };
  const calls = [];
  await respond({ ...confirm, editReply: async card => {
    calls.push(card);
    if (calls.length === 1) throw Object.assign(new Error('upload failed'), { code: 50013 });
  } }, app, scope, game);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0].attachments, [{ id: '100' }]);
  assert.deepEqual(calls[0].files, []);
  assert.equal(readFrame(calls[1]).thumbnail, undefined);
  assert.deepEqual(calls[1].attachments, []);
  assert.match(readFrame(calls[1]).content, /面具盒/);
  assert.equal(game.read('42').version, 2);
});

test('one private card completes the tutorial and views receipts', async t => {
  const game = openGame(':memory:', () => basePriceTime);
  t.after(() => game.close());
  const interact = i => respond(i, app, scope, game);
  const buttons = card => card.components.flatMap(r => r.components);
  const press = (card, label) => interact({ ...button,
    customId: buttons(card).find(component => component.label === label).custom_id });
  const pick = (card, value) => interact({ ...button, isButton: () => false, isStringSelectMenu: () => true,
    values: [value], customId: buttons(card)[0].custom_id });

  let card = await interact(input);
  if (localArt) assert.equal(card.image.url, 'attachment://duskbell-bell-tower-v2.png');
  const modal = await press(card, '敲一下暮鐘');
  const submit = {
    ...button, customId: modal.custom_id, isButton: () => false, isModalSubmit: () => true,
    isFromMessage: () => true, fields: { getTextInputValue: () => '**旅人**' }
  };
  assert.equal(await interact({ ...submit, user: { id: '7' } }), undefined);
  assert.equal(await interact({ ...submit, isFromMessage: () => false }), undefined);
  card = await interact({ ...submit, fields: { getTextInputValue: () => '  ' } });
  assert.match(card.content, /旅人名字須為/);
  card = await interact(submit);
  assert.ok(card.content.includes('\\*\\*旅人\\*\\*'));
  card = await pick(card, 'braid');
  card = await press(card, '就用這款');
  card = await pick(card, 'rabbit');
  card = await pick(card, 'scholar');
  assert.match(card.content, /借書證/);
  card = await press(card, '確認創角並入住');
  assert.match(card.content, /150 銀/);
  card = await press(card, '請守鐘人作證');
  if (localArt) assert.equal(card.image.url, 'attachment://red-heart-outer-corridor-v2.png');
  assert.match(card.content, /守鐘人說/);
  card = await press(card, '確認入陵 · 6 銀');
  if (localArt) assert.equal(card.image.url, 'attachment://youran-first-meeting-v1.png');
  assert.match(card.content, /144 銀/);
  assert.match((await interact(input)).content, /繼續探索/);
  card = await press(card, '轉動機關');
  card = await press(card, '交差 · +30 銀');
  assert.match(card.content, /174 銀/);
  card = await press(card, '去市集');
  const shop = card;
  card = await press(shop, '買火把 · −3 銀');
  assert.match(card.content, /171 銀/);
  assert.match(card.content, /火把 ×3/);
  const replay = await press(shop, '買火把 · −3 銀');
  assert.match(replay.content, /已處理/);
  assert.match(replay.content, /雜貨店/);
  assert.equal(replay.content.match(/收據 #\d+/)[0], card.content.match(/收據 #\d+/)[0]);
  const staleSale = await press(shop, '全賣 2 份 · +28 銀');
  assert.match(staleSale.content, /進度已更新/);
  card = await press(card, '角色與背包');
  assert.match(card.content, /普通材料 ×2/);
  assert.match(card.content, /圖鑑 銀兔齒輪/);
  assert.match(card.content, /近期銀幣收據/);
  assert.deepEqual(game.receipts('42').map(item => item.silver), [-3, 30, -6, 150]);
});
test('reject missing and mismatched credentials before registration', () => {
  assert.equal(Routes.currentApplication(), '/applications/@me');
  assert.throws(() => checkIdentity(undefined, undefined));
  assert.throws(() => checkIdentity(app, '123'));
  checkIdentity(app, app);
});

function completeTutorial(game, player = '42') {
  for (const [action, value] of [
    ['name', '旅人'], ['avatar', 'braid'], ['mask', 'rabbit'], ['origin', 'scholar'],
    ['enroll'], ['clue', 'gear'], ['enter'], ['clear'], ['report']
  ]) {
    game.apply(player, game.read(player).version, action, value);
  }
}

test('the private shelf opens a new walk and reflects its saved choice without granting extra rewards', async t => {
  const game = openGame(':memory:', () => basePriceTime);
  t.after(() => game.close());
  completeTutorial(game);
  completeTutorial(game, '84');
  const before = game.read('42');
  const interact = event => respond(event, app, scope, game);
  const controls = card => card.components.flatMap(row => row.components);
  const click = (card, label) => ({ ...button, customId: controls(card).find(c => c.label === label).custom_id });
  const press = (card, label) => interact(click(card, label));
  const shelf = async () => press(await press(await interact(input), '角色與背包'), '旅人書架');
  const empty = await shelf();
  assert.match(empty.content, /旅人書架 · 0\/190/);
  assert.deepEqual(game.read('42'), before);
  const link = click(empty, '去鐘樓散步');
  assert.equal(await interact({ ...link, user: { id: '84' } }), undefined);
  const walk = await interact(link);
  assert.match(walk.content, /有人比你早到/);
  const choice = controls(walk).find(c => c.custom_id.includes(':walk-bell-'));
  await interact({ ...button, customId: choice.custom_id });
  assert.match((await shelf()).content, /旅人書架 · 1\/190[\s\S]*城鎮奇遇\*\*　1\/30/);
  const { walks, ...profile } = game.read('42').profile;
  assert.equal(walks.chalk, 0);
  assert.deepEqual(profile, before.profile);
  assert.deepEqual(game.read('84'), before);
});

test('Monday restores investigation credits at five, publishes at eight and preserves a private pending story', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'news-'));
  const file = join(directory, 'test.sqlite');
  let now = Date.parse('2026-12-28T04:59:59.999+08:00');
  let game = openGame(file, () => now);
  t.after(() => {
    game.close();
    rmSync(directory, { recursive: true });
  });
  for (const id of ['42', '84']) completeTutorial(game, id);
  const read = () => game.read('42');
  const other = { id: '84' };
  const interact = event => respond(event, app, scope, game);
  const controls = card => card.components.flatMap(row => row.components);
  const click = (card, label, user = input.user) => ({ ...button, user, customId: controls(card).find(c => c.label === label).custom_id });
  const press = (card, label, user) => interact(click(card, label, user));
  const visit = async (via, user = input.user) => press(await press(await interact({ ...input, user }), via, user), '本週傳聞', user);
  const before = read();
  const old = game.exchange().issue;
  assert.equal(old.id, '2026-12-21');
  const story = reports[old.subject];
  const first = await visit('居民與案件');
  const second = await visit('生活', other);
  assert.equal(first.content, second.content);
  assert.ok(first.content.includes(old.headline));
  assert.deepEqual(read(), before);
  const witness = click(first, `${story.witness} · 查證 1 次`);
  const stale = click(second, `${story.proof} · 查證 1 次`, other);
  assert.equal(await interact({ ...witness, user: other }), undefined);
  const holding = await interact(witness);
  assert.match(holding.content, /查證剩 1\/2 次.*交差剩 0\/1/);
  assert.ok(holding.content.includes(story.testimony));
  assert.match((await interact(witness)).content, /已處理/);
  game.close();
  now++;
  game = openGame(file, () => now);
  const morning = await visit('生活');
  assert.deepEqual(game.exchange().issue, old);
  assert.ok(morning.content.includes(story.testimony));
  assert.match(morning.content, /查證剩 2\/2 次.*交差剩 1\/1/);
  now += 3 * 3_600_000 - 1;
  assert.deepEqual(game.exchange().issue, old);
  now++;
  const board = game.exchange();
  assert.equal(board.issue.id, '2026-12-28');
  const changed = await interact(stale);
  assert.match(changed.content, /已經換刊/);
  assert.equal(game.read('84').profile.investigations, undefined);
  const fresh = await visit('居民與案件');
  assert.ok(fresh.content.includes(board.headline));
  const quotes = await press(fresh, '看最新行情');
  assert.ok(quotes.content.includes(`${contracts[board.subject][0]}　${board.prices[board.subject]} 銀／份`));
  assert.equal((await press(quotes, '本週傳聞')).content, fresh.content);
  const menu = controls(fresh).find(c => c.options);
  const open = { ...input, isChatInputCommand: () => false, isStringSelectMenu: () => true,
    customId: menu.custom_id, values: [old.id] };
  assert.equal(await interact({ ...open, user: other }), undefined);
  for (const values of [[], ['constructor'], ['2027-01-04'], [old.id, old.id]]) {
    assert.equal(await interact({ ...open, values }), undefined);
  }
  const archived = await interact(open);
  assert.ok(archived.content.includes(story.testimony));
  const ready = await press(archived, `${story.proof} · 查證 1 次`);
  assert.ok(ready.content.includes(story[old.demand][1]));
  const submit = click(ready, '貼上街坊布告欄');
  const published = await interact(submit);
  assert.ok(published.content.includes(story.press));
  const done = read();
  assert.equal(done.profile.balance, before.profile.balance + 30);
  assert.deepEqual(done.profile.standing, { press: 1 });
  assert.match((await interact(submit)).content, /已處理/);
  assert.match((await press(ready, '送到商會櫃檯')).content, /進度已更新/);
  assert.deepEqual(read(), done);
  const next = await press(published, '回本期週報');
  assert.match(next.content, /查證剩 1\/2 次.*交差剩 0\/1/);
  assert.ok(game.apply('42', read().version, 'honey-boat').receipt);
  assert.match(game.apply('42', read().version, `news-proof-${board.issue.id}`).notice, /額度已用完/);
  assert.equal(read().profile.issues[board.issue.id], undefined);
  assert.equal(game.read('84').profile.issues, undefined);
  assert.deepEqual(game.exchange(), board);
});

test('the private exchange shows one shared board without changing either save', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'exchange-'));
  const file = join(directory, 'test.sqlite');
  let now = basePriceTime;
  let game = openGame(file, () => now);
  t.after(() => {
    game.close();
    rmSync(directory, { recursive: true });
  });
  const interact = event => respond(event, app, scope, game);
  const controls = card => card.components.flatMap(row => row.components);
  const visit = async id => {
    const user = { id };
    const press = (card, label) => interact({ ...button, user, customId: controls(card).find(c => c.label === label).custom_id });
    const market = await press(await interact({ ...input, user }), '去市集');
    return press(market, '金牙行情');
  };
  for (const id of ['42', '84']) completeTutorial(game, id);
  const before = ['42', '84'].map(game.read);
  const main = await visit('42');
  assert.match(main.content, /金牙魔物交易所[\s\S]*11:00[\s\S]*14:00/);
  assert.equal(main.content, (await visit('84')).content);
  const menu = controls(main).find(c => c.options);
  assert.equal(menu.options.length, 10);
  const select = { ...input, isChatInputCommand: () => false, isStringSelectMenu: () => true,
    customId: menu.custom_id, values: ['wolf'] };
  assert.equal(await interact({ ...select, user: { id: '84' } }), undefined);
  for (const values of [[], ['ghost', 'wolf'], ['constructor']]) {
    assert.equal(await interact({ ...select, values }), undefined);
  }
  const detail = await interact(select);
  assert.match(detail.content, /月影狼　180 銀／份[\s\S]*最近報價/);
  const old = game.exchange();
  game.close();
  game = openGame(file, () => now);
  assert.deepEqual(game.exchange(), old);
  now += 11 * 3_600_000;
  const close = await interact(select);
  assert.match(close.content, /已收盤[\s\S]*23:00[\s\S]*08:00 開市/);
  assert.deepEqual(['42', '84'].map(game.read), before);
});

test('frog quotes connect to the cargo record without revealing the original order or consuming an investigation', async t => {
  const game = openGame(':memory:', () => basePriceTime);
  t.after(() => game.close());
  completeTutorial(game);
  completeTutorial(game, '84');
  const read = () => game.read('42');
  const old = read();
  const board = game.exchange();
  const interact = event => respond(event, app, scope, game);
  const controls = card => card.components.flatMap(row => row.components);
  const click = (card, label) => ({ ...button, customId: controls(card).find(c => c.label === label).custom_id });
  const press = (card, label) => interact(click(card, label));
  const market = await press(await interact(input), '去市集');
  const honey = await press(market, '劇院貨單');
  const frog = await press(honey, '王冠蛙行情');
  assert.match(frog.content, /王冠蛙　20 銀／份/);
  assert.doesNotMatch(frog.content, /只登記了一隻|紙王冠一百頂/);
  const quiet = await press(frog, '略過買房提醒');
  assert.doesNotMatch(quiet.content, /還住旅館/);
  const request = click(quiet, '翻船運簿 · 免費');
  assert.equal(await interact({ ...request, user: { id: '84' } }), undefined);
  const cargo = await interact(request);
  assert.match(cargo.content, /金牙船運簿[\s\S]*只寫了一隻/);
  assert.doesNotMatch(cargo.content, /紙王冠一百頂|更正貨單並交差/);
  assert.match((await interact(request)).content, /已處理/);
  const back = await press(cargo, '王冠蛙行情');
  const restored = await press(back, '恢復買房提醒');
  assert.match(restored.content, /還住旅館/);
  assert.match((await press(restored, '重讀劇院貨單')).content, /金牙船運簿/);
  const { honey: entry, exchange, ...unchanged } = read().profile;
  assert.deepEqual(unchanged, old.profile);
  assert.deepEqual(entry, { cargo: old.day });
  assert.equal(exchange.muted, false);
  assert.equal(game.apply('42', read().version, 'honey-report').receipt, undefined);
  assert.deepEqual(game.read('84').profile, old.profile);
  assert.deepEqual(game.exchange(), board);
});

test('contract confirmation checks the slot, save version and owner and settles exactly once', async t => {
  let now = basePriceTime;
  const directory = mkdtempSync(join(tmpdir(), 'contracts-'));
  const file = join(directory, 'test.sqlite');
  let game = openGame(file, () => now);
  t.after(() => {
    game.close();
    rmSync(directory, { recursive: true });
  });
  completeTutorial(game);
  completeTutorial(game, '84');
  const read = () => game.read('42');
  const old = read();
  const interact = event => respond(event, app, scope, game);
  const controls = card => card.components.flatMap(row => row.components);
  const click = (card, label) => ({ ...button, customId: controls(card).find(c => c.label === label).custom_id });
  const choose = (card, label) => {
    const menu = controls(card).find(c => c.options?.some(opt => opt.label.startsWith(label)));
    return interact({ ...input, isChatInputCommand: () => false, isStringSelectMenu: () => true,
      customId: menu.custom_id, values: [menu.options.find(opt => opt.label.startsWith(label)).value] });
  };
  const market = await interact(click(await interact(input), '去市集'));
  const board = await interact(click(market, '金牙行情'));
  const detail = await choose(board, '史萊姆');
  const confirm = await choose(detail, '買入 1 份');
  assert.match(confirm.content, /共付 31 銀/);
  const stale = click(confirm, '確認成交');
  assert.equal(await interact({ ...stale, user: { id: '84' } }), undefined);
  assert.deepEqual(read(), old);
  now += 2 * 3_600_000;
  const updated = await interact(stale);
  assert.match(updated.content, /報價已更新/);
  assert.deepEqual(read(), old);
  const buy = click(await choose(updated, '買入 1 份'), '確認成交');
  const bought = await interact(buy);
  const settled = read();
  assert.equal(settled.profile.exchange.holdings.slime.units, 1);
  assert.equal(settled.profile.balance, old.profile.balance - game.exchange().prices.slime - 1);
  game.close();
  game = openGame(file, () => now);
  assert.match((await interact(buy)).content, /已處理/);
  assert.deepEqual(read(), settled);
  const sell = click(await choose(bought, '賣出 1 份'), '確認成交');
  await interact(sell);
  assert.equal(read().profile.exchange.realized, -2);
  assert.equal(read().profile.balance, old.profile.balance - 2);
  assert.equal(game.read('84').profile.exchange, undefined);
});

test('title selection is private, idempotent and free across card and SQLite restarts', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'titles-'));
  const file = join(directory, 'test.sqlite');
  let game = openGame(file, () => basePriceTime);
  t.after(() => {
    game.close();
    rmSync(directory, { recursive: true });
  });
  completeTutorial(game);
  completeTutorial(game, '84');
  const before = game.read('42');
  const interact = event => respond(event, app, scope, game);
  const controls = card => card.components.flatMap(row => row.components);
  const click = (card, label) => interact({ ...button, customId: controls(card).find(item => item.label === label).custom_id });
  const bag = await click(await interact(input), '角色與背包');
  const card = await click(bag, '成就與稱號');
  const choose = { ...input, isChatInputCommand: () => false, isStringSelectMenu: () => true,
    customId: controls(card).find(item => item.options).custom_id, values: ['0'] };
  assert.equal(await interact({ ...choose, user: { id: '84' } }), undefined);
  assert.match((await interact(choose)).content, /佩戴中/);
  assert.match((await interact(choose)).content, /已處理/);
  game.close();
  game = openGame(file, () => basePriceTime);
  assert.match((await interact(input)).content, /〔鐘聲又響了〕/);
  assert.deepEqual(game.read('42').profile, { ...before.profile, title: '鐘聲又響了' });
  assert.deepEqual(game.read('84'), before);
  const next = await click(card, '手藝');
  await click(next, '收起稱號');
  assert.doesNotMatch((await interact(input)).content, /〔鐘聲又響了〕/);
});

test('trail choices survive a 05:00 restart, stay private and never charge for reading or writing in town', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'red-trail-'));
  const file = join(directory, 'test.sqlite');
  let now = Date.parse('2026-12-27T04:59:59.999+08:00');
  let game = openGame(file, () => now, () => 0);
  t.after(() => {
    game.close();
    rmSync(directory, { recursive: true });
  });
  completeTutorial(game);
  completeTutorial(game, '84');
  const other = game.read('84');
  const read = () => game.read('42');
  const interact = event => respond(event, app, scope, game);
  const controls = card => card.components.flatMap(row => row.components);
  const click = (card, label) => ({ ...button, customId: controls(card).find(c => c.label === label).custom_id });
  const press = (card, label) => interact(click(card, label));
  const depart = async () => press(await press(await interact(input), '再探紅心王陵'), '確認再入陵 · 6 銀');
  const arrived = await depart();
  const trail = await press(arrived, '停下來看看');
  assert.match(trail.content, /空出來的半張凳子/);
  const choice = click(trail, '② 低頭看看凳底');
  assert.equal(await interact({ ...choice, user: { id: '84' } }), undefined);
  const decided = await interact(choice);
  assert.match(decided.content, /銀兔正推著/);
  assert.match((await interact(choice)).content, /已處理/);
  assert.match((await press(trail, '① 坐到乾淨那頭')).content, /進度已更新/);
  const held = read();
  game.close();
  now++;
  game = openGame(file, () => now, () => 0);
  const resumed = await press(await interact(input), '回看剛才的選擇');
  assert.match(resumed.content, /銀兔正推著/);
  assert.deepEqual(read().profile, held.profile);
  const clue = await press(await press(resumed, '繼續探索'), '和平調查');
  assert.match(clue.content, /等第三聲喀噠/);
  const door = click(clue, '等第三聲喀噠，推開維修門');
  const victory = await interact(door);
  const saved = read();
  assert.equal(saved.profile.encounters.heart.bench.day, saved.day);
  assert.match((await interact(door)).content, /已處理/);
  const book = await press(victory, '翻開紅心見聞');
  assert.match(book.content, /銀兔正推著/);
  assert.match(book.content, /紅心沿途見聞 · 1\/20/);
  const menu = controls(book).find(c => c.options);
  const select = { ...input, isChatInputCommand: () => false, isStringSelectMenu: () => true,
    customId: menu.custom_id, values: ['bench'] };
  assert.equal(await interact({ ...select, values: ['warm'] }), undefined);
  assert.equal(await interact({ ...select, user: { id: '84' } }), undefined);
  assert.match((await interact(select)).content, /低頭看看凳底/);
  assert.deepEqual(read(), saved);
  const second = await depart();
  assert.match(second.content, /爐邊的石頭/);
  const search = await press(second, '和平調查');
  const observed = await press(search, '觀察停擺順序');
  await press(observed, '等第三聲喀噠，推開維修門');
  const skipped = read();
  const hub = await press(await interact(input), '四王遺夢');
  const later = await press(hub, '沿途見聞');
  assert.match(later.content, /現在可以補寫一次/);
  const reply = click(later, '① 捧著暖暖手');
  assert.match((await interact(reply)).content, /暖夠了/);
  assert.match((await interact(reply)).content, /已處理/);
  const { encounters, ...rest } = read().profile;
  assert.deepEqual({ ...rest, encounters: skipped.profile.encounters }, skipped.profile);
  assert.equal(encounters.heart.warm.choice, 0);
  const empty = await press(await interact(reply), '梅花');
  assert.match(empty.content, /梅花沿途見聞 · 0\/20/);
  assert.doesNotMatch(empty.content, /暖夠了|半張船票/);
  const dock = await press(await press(empty, '探索梅花王陵'), '確認再入陵 · 6 銀');
  assert.match(dock.content, /半張船票/);
  const ticket = await press(dock, '停下來看看');
  assert.equal(game.apply('42', read().version, 'trail-heart-cup-0').receipt, undefined);
  const resting = await press(ticket, '① 把手也伸進去');
  const combat = await press(await press(resting, '繼續探索'), '回合戰鬥');
  assert.match(combat.content, /生命 14\/14/);
  let current = combat;
  for (const step of ['攻擊', '防禦', '攻擊', '攻擊', '防禦', '攻擊']) current = await press(current, step);
  const club = await press(current, '翻開梅花見聞');
  assert.match(club.content, /梅花沿途見聞 · 1\/20/);
  assert.match(club.content, /回合戰鬥[\s\S]*背風的平臺/);
  const heart = await press(club, '紅心');
  assert.match(heart.content, /紅心沿途見聞 · 2\/20/);
  assert.equal(heart.frame.accent_color, book.frame.accent_color);
  assert.notEqual(heart.frame.accent_color, club.frame.accent_color);
  assert.deepEqual(read().profile.encounters.heart, encounters.heart);
  assert.equal(read().profile.trips.count, 2);
  now += 86_400_000;
  const colors = new Set([heart.frame.accent_color, club.frame.accent_color]);
  for (const [suit, title, action, puzzle] of [
    ['黑桃', '比人高的門環', '② 瞧瞧磚頭底下', '在碟裡放塊餅乾'],
    ['方塊', '查無此貓', '② 去翻「虎」那一格', '把書放進藍線那格']
  ]) {
    const overview = await press(await interact(input), '四王遺夢');
    const journal = await press(await press(overview, '沿途見聞'), suit);
    assert.ok(journal.content.includes(`${suit}沿途見聞 · 0/20`));
    assert.ok(!journal.content.includes(title));
    colors.add(journal.frame.accent_color);
    const lobby = await press(journal, `探索${suit}王陵`);
    const enter = controls(lobby).find(c => c.label?.startsWith('確認再入陵'));
    const start = await press(lobby, enter.label);
    const choiceCard = await press(start, '停下來看看');
    assert.ok(choiceCard.content.includes(title));
    const choice = click(choiceCard, action);
    assert.equal(await interact({ ...choice, user: { id: '84' } }), undefined);
    const result = await interact(choice);
    assert.match((await interact(choice)).content, /已處理/);
    const investigation = await press(await press(result, '繼續探索'), '和平調查');
    const savedBook = await press(await press(investigation, puzzle), `翻開${suit}見聞`);
    assert.ok(savedBook.content.includes(`${suit}沿途見聞 · 1/20`));
    assert.ok(savedBook.content.includes(title));
    assert.equal(savedBook.frame.accent_color, journal.frame.accent_color);
  }
  assert.equal(colors.size, 4);
  game.close();
  game = openGame(file, () => now, () => 0);
  assert.equal(read().profile.trips.count, 2);
  const records = read().profile.encounters;
  assert.deepEqual(records.heart, encounters.heart);
  assert.equal(records.club.fare.choice, 0);
  assert.equal(records.spade.latch.choice, 1);
  assert.equal(records.diamond.index.choice, 1);
  assert.deepEqual(game.read('84').profile, other.profile);
});

test('private wish cards retain two drops after reopening, rollover and replay without leaking between players', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'relics-'));
  const filename = join(directory, 'test.sqlite');
  let now = Date.parse('2026-12-27T04:59:59.999+08:00');
  const rolls = [0.61, 0, 0.99, 0.99, 0, 0];
  let game = openGame(filename, () => now, () => rolls.shift());
  t.after(() => {
    game.close();
    rmSync(directory, { recursive: true });
  });
  completeTutorial(game);
  completeTutorial(game, '84');
  const other = game.read('84');
  const read = () => game.read('42');
  const interact = event => respond(event, app, scope, game);
  const components = card => card.components.flatMap(row => row.components);
  const click = (card, label) => interact({ ...button, customId: components(card).find(item => item.label === label).custom_id });
  const bag = await click(await interact(input), '角色與背包');
  let card = await click(bag, '四陵收藏');
  for (const suit of ['梅花', '黑桃', '方塊', '紅心']) {
    card = await click(card, suit);
    assert.ok(card.content.includes(`${suit}收藏`));
    assert.ok(card.content.length <= 2000 && card.components.length <= 5);
  }
  const menu = components(card).find(c => c.options);
  assert.equal(menu.options.length, 18);
  const choose = { ...input, isChatInputCommand: () => false, isStringSelectMenu: () => true,
    customId: menu.custom_id, values: ['5'] };
  assert.equal(await interact({ ...choose, user: { id: '84' } }), undefined);
  assert.equal(await interact({ ...choose, values: ['20'] }), undefined);
  const changed = await interact(choose);
  assert.match(changed.content, /心願 · 糖霜小匙/);
  assert.match((await interact(choose)).content, /已處理/);
  const preview = await click(changed, '探索紅心王陵');
  assert.match(preview.content, /心願 · 糖霜小匙/);
  await click(preview, '確認再入陵 · 6 銀');
  assert.deepEqual(read().profile.expedition.drops, [5, 20]);
  assert.equal(game.apply('42', read().version, 'wish-heart-3').receipt, undefined);
  game.close();
  now++;
  game = openGame(filename, () => now, () => assert.fail('unexpected reroll'));
  assert.deepEqual(read().profile.expedition.drops, [5, 20]);
  for (const action of ['heart-investigate', 'heart-observe']) game.apply('42', read().version, action);
  const version = read().version;
  const reward = game.apply('42', version, 'heart-door');
  assert.deepEqual(game.apply('42', version, 'heart-door').profile, reward.profile);
  assert.deepEqual(reward.profile.relics.heart.counts, { 5: 1, 20: 1 });
  assert.equal(reward.profile.materials, 4);
  assert.equal(reward.profile.relics.heart.target, undefined);
  assert.match((await interact(input)).content, /紅心王冠/);
  assert.deepEqual(game.read('84').profile, other.profile);
  const beforeTip = read();
  const plan = await click(await interact(input), '再探紅心王陵');
  const quiet = await click(plan, '先照原路走');
  assert.doesNotMatch(quiet.content, /梅花那一頁/);
  assert.ok(components(quiet).some(item => item.custom_id.includes(':heart-enter:')));
  const restored = await click(quiet, '再看看手帳');
  assert.match(restored.content, /梅花那一頁/);
  const detour = await click(restored, '看看梅花王陵');
  assert.match(detour.content, /探索梅花王陵/);
  assert.ok(components(detour).some(item => item.custom_id.includes(':heart-enter-club:')));
  assert.deepEqual(read(), beforeTip);
});

test('all twelve opening replies stay on their private covers, independent of trips and story progress', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'court-greetings-'));
  const filename = join(directory, 'test.sqlite');
  let now = Date.parse('2026-12-27T04:59:59.999+08:00');
  let game = openGame(filename, () => now);
  t.after(() => {
    game.close();
    rmSync(directory, { recursive: true });
  });
  const read = () => game.read('42');
  const interact = event => respond(event, app, scope, game);
  const controls = card => card.components.flatMap(row => row.components);
  const click = (card, label) => ({ ...button, customId: controls(card).find(item => item.label === label).custom_id });
  const cover = async court => {
    const hub = await interact(click(await interact(input), '四王遺夢'));
    return interact(click(hub, `${court.suit}遺夢錄`));
  };
  assert.equal(game.apply('42', 0, 'story-reply-reader').version, 0);
  completeTutorial(game);
  completeTutorial(game, '84');
  const other = game.read('84').profile;
  const before = read();
  for (const invalid of ['story-reply-rose', 'story-spade-reply-constructor', 'story-club-reply-']) {
    assert.equal(game.apply('42', before.version, invalid).version, before.version);
  }
  for (const [key, court] of Object.entries(courts)) {
    let card = await cover(court);
    assert.equal(Object.keys(court.replies).length, 3);
    const old = click(card, Object.values(court.replies)[0][0]);
    for (const [choice, [label, answer]] of Object.entries(court.replies)) {
      const event = click(card, label);
      assert.equal(await interact({ ...event, user: { id: '84' } }), undefined);
      const version = read().version;
      card = await interact(event);
      assert.ok(card.content.includes(answer));
      assert.ok(card.content.includes(court.greeting));
      assert.ok(controls(card).find(item => item.label === label).disabled);
      assert.equal(controls(card).filter(item => item.disabled).length, 1);
      assert.equal(courtProgress(read().profile, key).reply, choice);
      await interact(event);
      await interact(old);
      assert.equal(read().version, version + 1);
      assert.ok((await cover(court)).content.includes(answer));
    }
  }
  const saved = read();
  assert.deepEqual(saved.profile.trips, before.profile.trips);
  assert.equal(saved.profile.balance, before.profile.balance);
  assert.deepEqual(game.read('84').profile, other);
  game.close();
  now += 1;
  game = openGame(filename, () => now);
  assert.notEqual(read().day, saved.day);
  assert.deepEqual(read().profile, saved.profile);
  for (const [key, court] of Object.entries(courts)) {
    const { reply, research, readActs } = courtProgress(read().profile, key);
    assert.equal(research, courtProgress(before.profile, key).research);
    assert.equal(readActs, undefined);
    assert.ok((await cover(court)).content.includes(court.replies[reply][1]));
  }
  game.apply('42', read().version, 'heart-enter');
  const active = read();
  assert.ok(active.profile.expedition);
  assert.equal(game.apply('42', active.version, 'story-reply-reader').version, active.version);
});

test('companion journal previews all eight, shares one daily interaction and resumes a paid journey across 05:00', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'duskbell-companions-'));
  const file = join(directory, 'test.sqlite');
  let now = Date.parse('2026-12-27T04:59:59.999+08:00');
  let game = openGame(file, () => now, () => 0);
  t.after(() => {
    game.close();
    rmSync(directory, { recursive: true });
  });
  completeTutorial(game);
  completeTutorial(game, '84');
  const read = () => game.read('42');
  const apply = action => game.apply('42', read().version, action, read().day);
  const interact = event => respond(event, app, scope, game);
  const controls = card => card.components.flatMap(row => row.components);
  const click = (card, text) => ({ ...button, customId: controls(card).find(item => item.label === text).custom_id });
  const press = (card, text) => interact(click(card, text));
  const open = async () => press(await interact(input), '夥伴手帳');
  const preview = (card, key) => interact({ ...button, isButton: () => false, isStringSelectMenu: () => true,
    customId: controls(card).find(c => c.options).custom_id, values: [key] });
  const before = read();
  let card = await open();
  assert.equal(controls(card).find(c => c.options).options.length, 8);
  assert.equal(await preview(card, 'constructor'), undefined);
  for (const [key, story] of Object.entries(companions)) {
    card = await preview(card, key);
    assert.ok(card.content.includes(story.meeting));
    assert.ok(card.content.includes(story.condition));
    assert.equal(controls(card).some(c => c.label === story.invite), key === 'slime');
    if (localArt) {
      const name = `companion-${key}-v1.png`;
      assert.equal(card.image.url, `attachment://${name}`);
      assert.ok(card.files.find(f => f.name === name).description.includes(story.name));
    }
  }
  assert.deepEqual(read(), before);
  assert.equal(apply('pet-dragon-invite').version, before.version);
  assert.equal(apply('pet-dragon-follow').version, before.version);
  assert.equal(apply('pet-dragon-talk-0').version, before.version);
  const invite = click(await open(), companions.slime.invite);
  assert.equal(await interact({ ...invite, user: { id: '84' } }), undefined);
  card = await interact(invite);
  assert.equal(read().profile.companion, 'slime');
  const talk = click(card, companions.slime.choices[0][0]);
  const answer = await interact(talk);
  assert.ok(answer.content.includes(companions.slime.choices[0][1]));
  const afterTalk = read();
  await interact(talk);
  await interact(invite);
  assert.deepEqual(read(), afterTalk);
  assert.equal(afterTalk.profile.friends.slime.bond, 15);
  assert.equal(afterTalk.profile.experience, before.profile.experience + 5);
  apply('life-fish');
  assert.ok(game.apply('42', read().version, 'life-sell-fish-all', read().day).receipt);
  card = await press(await preview(await open(), 'dragon'), companions.dragon.invite);
  assert.equal(read().profile.companion, 'slime');
  card = await press(card, '分牠半顆蛋');
  assert.match(card.content, /蛋黃/);
  assert.equal(read().profile.friends.dragon.bond, 0);
  assert.equal(read().profile.experience, afterTalk.profile.experience + 15);
  await press(card, '下一趟帶牠同行');
  const start = read();
  const trip = apply('heart-enter-club');
  assert.equal(trip.profile.friends.dragon.bond, 5);
  assert.equal(trip.profile.friends.slime.bond, 15);
  assert.equal(apply('pet-slime-follow').version, trip.version);
  assert.equal(apply('pet-dragon-talk-2').version, trip.version);
  card = await press(await interact(input), '回合戰鬥');
  assert.match(card.content, /火花.*命中後灼燒 2 回合.*下一回合起.*2 點傷害/);
  const hit = click(card, '火花 · 傷害 +3');
  card = await interact(hit);
  assert.match(card.content, /已用過「火花」/);
  assert.equal(read().profile.expedition.enemyHealth, 9);
  assert.deepEqual(read().profile.expedition.burn, { turns: 2, damage: 2 });
  game.close();
  now++;
  game = openGame(file, () => now);
  const resumed = read();
  assert.notEqual(resumed.day, trip.day);
  const replay = await interact(hit);
  assert.equal(replay.content.match(/收據 #\d+/)?.[0], card.content.match(/收據 #\d+/)?.[0]);
  game.apply('42', start.version, 'heart-enter-club');
  assert.deepEqual(read(), resumed);
  assert.equal(apply('heart-assist-0').version, resumed.version);
  const defense = click(await interact(input), '防禦');
  const defended = await interact(defense);
  assert.match(defended.content, /受到 2 點灼燒傷害[\s\S]*還會灼燒 1 回合/);
  assert.equal(read().profile.expedition.enemyHealth, 7);
  const afterTick = read();
  await interact(defense);
  assert.deepEqual(read(), afterTick);
  card = await press(defended, '防禦');
  assert.equal(read().profile.expedition.enemyHealth, 5);
  assert.equal(read().profile.expedition.burn, undefined);
  assert.doesNotMatch(card.content, /還會灼燒/);
  apply('heart-retreat');
  assert.equal(read().profile.friends.dragon.bond, 5);
  await press(await open(), '分牠半顆蛋');
  assert.equal(read().profile.friends.dragon.bond, 20);
  await press(await open(), '讓牠休息');
  assert.equal(read().profile.companion, null);
  assert.equal(game.read('84').profile.friends, undefined);
  const extra = click(await preview(await open(), 'dragon'), '問今天誰洗碗');
  now += 86400000;
  const nextDay = read();
  assert.match((await interact(extra)).content, /還沒用掉額度/);
  assert.deepEqual(read(), nextDay);
});

test('private theatre survives pauses, restart, a 05:00 change of cast and a second traveler', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'duskbell-plays-'));
  const file = join(directory, 'theater.sqlite');
  let now = Date.parse('2026-12-27T04:59:59.999+08:00');
  let game = openGame(file, () => now);
  t.after(() => {
    game.close();
    rmSync(directory, { recursive: true });
  });
  completeTutorial(game);
  completeTutorial(game, '84');
  const read = () => game.read('42');
  const interact = event => respond(event, app, scope, game);
  const controls = card => card.components.flatMap(row => row.components);
  const event = (card, label) => ({ ...button, customId: controls(card).find(item => item.label === label).custom_id });
  const press = (card, label) => interact(event(card, label));
  const open = async () => press(await interact(input), '愚者之夜');
  const first = await open();
  if (localArt) assert.equal(first.image.url, 'attachment://theater-v1.png');
  assert.match(first.content, /週六場/);
  assert.doesNotMatch(first.content, /呱呱/);
  const seated = await press(first, '入席');
  game.close();
  game = openGame(file, () => now);
  assert.match((await open()).content, /一百隻王冠蛙/);
  const turn = await press(seated, '看向舞臺');
  await press(turn, '核對原單，替主角署名');
  const finish = event(await open(), '謝幕 · 領 40 銀');
  assert.equal(await interact({ ...finish, user: { id: '84' } }), undefined);
  const done = await interact(finish);
  const saturday = read();
  assert.equal(saturday.profile.balance, 214);
  assert.match(done.content, /呱呱/);
  now += 1;
  const sunday = await open();
  assert.match(sunday.content, /週日場/);
  assert.match(sunday.content, /蜂蜜腳印/);
  await interact(finish);
  assert.equal(read().version, saturday.version);
  assert.equal(game.read('84').profile.show, undefined);
  const day = read().day;
  assert.ok(game.apply('84', game.read('84').version, 'show-enter', day).receipt);
  assert.equal(game.apply('42', read().version, 'show-enter', saturday.day).profile.balance, 214);
  const stage = await press(await press(sunday, '入席'), '看向舞臺');
  const end = await press(await press(stage, '請牠自己簽名'), '謝幕 · 領 40 銀');
  assert.equal(read().profile.balance, 254);
  assert.equal(read().profile.experience, 40);
  const menu = controls(end).find(control => control.options);
  now += 86400000;
  const monday = read();
  const archive = values => interact({ ...button, customId: menu.custom_id, isButton: () => false,
    isStringSelectMenu: () => true, values });
  assert.equal(await archive(['moon-0']), undefined);
  assert.match((await archive(['honey-0'])).content, /蜂蜜腳印/);
  assert.match((await archive(['honey-1'])).content, /小小的荷葉/);
  assert.deepEqual(read(), monday);
});

test('a completed tutorial save opens the private red-heart card with either route', async t => {
  const game = openGame(':memory:');
  t.after(() => game.close());
  completeTutorial(game);

  const interact = i => respond(i, app, scope, game);
  const press = (card, label) => interact({ ...button, customId: card.components.flatMap(row => row.components)
    .find(component => component.label === label).custom_id });
  const home = await interact(input);
  assert.equal(home.flags, MessageFlags.Ephemeral);
  const preview = await press(home, '再探紅心王陵');
  assert.match(preview.content, /174 銀/);
  assert.match(preview.content, /王陵剩 1 趟/);
  const expedition = await press(preview, '確認再入陵 · 6 銀');
  assert.match(expedition.content, /168 銀/);
  assert.match(expedition.content, /王陵剩 0 趟/);
  assert.deepEqual(expedition.components[0].components.map(component => component.label), ['回合戰鬥', '和平調查']);

  let scene = await press(expedition, '和平調查');
  scene = await press(scene, '觀察停擺順序');
  assert.match((await interact(input)).content, /等第三聲喀噠/);
  const result = await press(scene, '等第三聲喀噠，推開維修門');
  assert.match(result.content, /材料 2 份.*紅心研究 \+1/);
  const exhausted = await press(result, '再探紅心王陵');
  assert.match(exhausted.content, /05:00 補滿兩趟/);
  assert.ok(exhausted.components.flatMap(row => row.components)
    .every(component => !component.label.startsWith('確認再入陵')));
});

test('companion control previews boss resistance and resumes one pending strike across old saves and replay', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'duskbell-companion-control-'));
  const file = join(directory, 'test.sqlite');
  let now = Date.parse('2026-12-27T04:59:59.999+08:00');
  let game = openGame(file, () => now, () => 0.5);
  t.after(() => {
    game.close();
    rmSync(directory, { recursive: true });
  });

  const slow = '42';
  const blind = '43';
  const used = '44';
  const read = (player = slow) => game.read(player);
  const act = (action, player = slow) => game.apply(player, read(player).version, action, read(player).day);
  const interact = (event = input, player = slow) => respond({ ...event, user: { id: player } }, app, scope, game);
  const control = (card, label) => card.components.flatMap(row => row.components).find(item => item.label?.startsWith(label));
  const click = (card, label) => {
    const item = control(card, label);
    assert.ok(item, label);
    return { ...button, customId: item.custom_id };
  };
  const press = (card, label, player = slow) => interact(click(card, label), player);
  const receipt = card => card.content.match(/收據 #\d+/)?.[0];

  for (const player of [slow, blind, used]) {
    completeTutorial(game, player);
    for (const action of ['pet-slime-invite', 'heart-enter', 'heart-fight']) assert.ok(act(action, player).receipt);
  }
  const oldSlow = read().profile;
  const oldBoss = read(blind).profile;
  const battle = drawCourtBattle('heart', () => 0.9);
  oldBoss.companion = 'mushroom';
  oldBoss.friends.mushroom = { bond: 300, joined: read(blind).day };
  oldBoss.expedition.battle = { ...battle, wave: battle.waves.length - 1 };
  oldBoss.expedition.enemyHealth = battle.waves.at(-1).health;
  const oldUsed = read(used).profile;
  oldUsed.expedition = { ...oldUsed.expedition, round: 1, assist: '黏液減速' };
  game.close();
  const db = new DatabaseSync(file);
  const save = db.prepare('UPDATE saves SET profile = ? WHERE player = ?');
  save.run(JSON.stringify(oldBoss), blind);
  save.run(JSON.stringify(oldUsed), used);
  db.close();
  const resume = () => openGame(file, () => now, () => assert.fail('resuming combat must not draw again'));
  now++;
  game = resume();
  assert.deepEqual(read().profile, oldSlow);
  assert.deepEqual(read(blind).profile, oldBoss);
  assert.doesNotMatch((await interact(input, used)).content, /受到減速|會因減速延後/);
  assert.equal(act('heart-assist-0', used).receipt, undefined);
  const bossWithSlime = { ...read(blind), profile: { ...read(blind).profile, companion: 'slime' } };
  assert.match(renderCard(blind, bossWithSlime).content, /首領免疫減速/);

  let card = await interact();
  assert.match(card.content, /黏液減速.*下一次招式延後一回合/);
  const slowEvent = click(card, '黏液減速');
  card = await interact(slowEvent);
  const slowReceipt = receipt(card);
  assert.ok(slowReceipt);
  assert.match(card.content, /重擊會因減速延後一回合/);
  assert.equal(read().profile.expedition.control, 'slow');

  let bossCard = await interact(input, blind);
  assert.match(bossCard.content, /致盲孢子.*首領抵抗致盲.*傷害減半/);
  const blindEvent = click(bossCard, '致盲孢子');
  bossCard = await interact(blindEvent, blind);
  const blindReceipt = receipt(bossCard);
  assert.ok(blindReceipt);
  assert.match(bossCard.content, /雙兔合擊將造成 6 點傷害，防禦可降至 2 點/);
  assert.equal(read(blind).profile.expedition.control, 'blind');
  game.close();
  now += 86_400_000;
  game = resume();
  const pendingSlow = read();
  const pendingBlind = read(blind);
  assert.equal(receipt(await interact(slowEvent)), slowReceipt);
  assert.equal(receipt(await interact(blindEvent, blind)), blindReceipt);
  assert.deepEqual(read(), pendingSlow);
  assert.deepEqual(read(blind), pendingBlind);

  const delay = click(await interact(), '防禦');
  card = await interact(delay);
  const delayReceipt = receipt(card);
  assert.ok(delayReceipt);
  assert.match(card.content, /重擊因減速延後一回合/);
  assert.equal(read().profile.expedition.health, 12);
  assert.equal(read().profile.expedition.control, undefined);
  assert.equal(read().profile.expedition.strikeDelayed, true);
  const afterDelay = read();
  assert.equal(receipt(await interact(delay)), delayReceipt);
  assert.deepEqual(read(), afterDelay);
  card = await press(card, '防禦');
  assert.equal(read().profile.expedition.health, 11);
  card = await press(card, '攻擊');
  assert.match(card.content, /第 2\/2 波/);
  assert.equal(read().profile.expedition.strikeDelayed, undefined);
  assert.equal(control(card, '黏液減速'), undefined);

  bossCard = await press(await interact(input, blind), '防禦', blind);
  assert.match(bossCard.content, /首領抵抗致盲，這次招式傷害減半/);
  assert.equal(read(blind).profile.expedition.health, 10);
  assert.equal(read(blind).profile.expedition.control, undefined);
});

test('paralyzing spores unlock at 700, preview boss immunity and survive replay through the next opening', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'duskbell-paralyzing-spores-'));
  const file = join(directory, 'test.sqlite');
  let now = Date.parse('2026-12-27T04:59:59.999+08:00');
  let game = openGame(file, () => now, () => 0.5);
  t.after(() => {
    game.close();
    rmSync(directory, { recursive: true });
  });

  const ready = '42';
  const locked = '43';
  const boss = '44';
  const used = '45';
  const read = (player = ready) => game.read(player);
  const act = (action, player = ready) => game.apply(player, read(player).version, action, read(player).day);
  const interact = (event = input, player = ready) => respond({ ...event, user: { id: player } }, app, scope, game);
  const control = (card, label) => card.components.flatMap(row => row.components).find(item => item.label?.startsWith(label));
  const click = (card, label) => {
    const item = control(card, label);
    assert.ok(item, label);
    return { ...button, customId: item.custom_id };
  };
  const press = (card, label, player = ready) => interact(click(card, label), player);
  const receipt = card => card.content.match(/收據 #\d+/)?.[0];

  const old = new Map();
  for (const [player, bond] of [[ready, 700], [locked, 699], [boss, 700], [used, 700]]) {
    completeTutorial(game, player);
    for (const action of ['heart-enter', 'heart-fight']) assert.ok(act(action, player).receipt);
    const { profile, day } = read(player);
    profile.companion = 'mushroom';
    profile.friends = { mushroom: { bond, joined: day } };
    old.set(player, profile);
  }
  const battle = drawCourtBattle('heart', () => 0.9);
  Object.assign(old.get(boss).expedition, { battle: { ...battle, wave: battle.waves.length - 1 },
    enemyHealth: battle.waves.at(-1).health, round: 1 });
  Object.assign(old.get(used).expedition, { round: 1, assist: '麻痺孢子' });
  game.close();
  const db = new DatabaseSync(file);
  const save = db.prepare('UPDATE saves SET profile = ? WHERE player = ?');
  for (const [player, profile] of old) save.run(JSON.stringify(profile), player);
  db.close();
  const resume = () => openGame(file, () => now, () => assert.fail('resuming combat must not draw again'));
  now++;
  game = resume();
  assert.deepEqual(read().profile, old.get(ready));
  assert.equal(control(await interact(input, locked), '麻痺孢子'), undefined);
  const beforeLocked = read(locked);
  assert.equal(act('heart-assist-2', locked).receipt, undefined);
  assert.deepEqual(read(locked), beforeLocked);
  assert.match((await interact(input, used)).content, /已用過「麻痺孢子」/);
  assert.equal(read(used).profile.expedition.control, undefined);
  assert.equal(act('heart-assist-2', used).receipt, undefined);

  let bossCard = await interact(input, boss);
  assert.match(bossCard.content, /麻痺孢子.*首領免疫麻痺/);
  bossCard = await press(bossCard, '麻痺孢子', boss);
  assert.match(bossCard.content, /首領免疫麻痺.*雙兔合擊造成 4 點傷害/);
  assert.equal(read(boss).profile.expedition.health, 8);
  assert.equal(read(boss).profile.expedition.control, undefined);
  assert.equal(read(boss).profile.expedition.paralysisOpening, undefined);

  let card = await interact();
  assert.match(card.content, /麻痺孢子.*下一次招式中止.*攻擊傷害 \+1/);
  const spores = click(card, '麻痺孢子');
  card = await interact(spores);
  const sporesReceipt = receipt(card);
  assert.ok(sporesReceipt);
  assert.match(card.content, /重擊會因麻痺中止/);
  assert.equal(read().profile.expedition.control, 'paralyze');
  game.close();
  now += 86_400_000;
  game = resume();
  const pending = read();
  assert.equal(receipt(await interact(spores)), sporesReceipt);
  assert.deepEqual(read(), pending);

  const canceledStrike = click(await interact(), '防禦');
  card = await interact(canceledStrike);
  const cancelReceipt = receipt(card);
  assert.ok(cancelReceipt);
  assert.match(card.content, /重擊因麻痺中止.*下一回合攻擊傷害 \+1/);
  assert.match(card.content, /現在攻擊能造成 6 點傷害/);
  assert.equal(read().profile.expedition.health, 12);
  assert.equal(read().profile.expedition.control, undefined);
  assert.equal(read().profile.expedition.paralysisOpening, true);
  game.close();
  now += 86_400_000;
  game = resume();
  const opening = read();
  assert.equal(receipt(await interact(canceledStrike)), cancelReceipt);
  assert.deepEqual(read(), opening);
  card = await press(await interact(), '攻擊');
  assert.match(card.content, /第 2\/2 波[\s\S]*造成 6 點傷害/);
  assert.equal(read().profile.expedition.paralysisOpening, undefined);
  assert.equal(read().profile.expedition.control, undefined);
  assert.equal(control(card, '麻痺孢子'), undefined);
});

test('soft shield unlocks at 300 and resumes its remaining capacity across legacy saves and replay', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'duskbell-soft-shield-'));
  const file = join(directory, 'test.sqlite');
  let now = Date.parse('2026-12-27T04:59:59.999+08:00');
  let game = openGame(file, () => now, () => 0.5);
  t.after(() => {
    game.close();
    rmSync(directory, { recursive: true });
  });

  const ready = '42';
  const locked = '43';
  const spent = '44';
  const read = (player = ready) => game.read(player);
  const act = (action, player = ready) => game.apply(player, read(player).version, action);
  const interact = (event = input, player = ready) => respond({ ...event, user: { id: player } }, app, scope, game);
  const control = (card, label) => card.components.flatMap(row => row.components).find(item => item.label?.startsWith(label));
  const click = (card, label) => {
    const item = control(card, label);
    assert.ok(item, label);
    return { ...button, customId: item.custom_id };
  };
  const press = (card, label, player = ready) => interact(click(card, label), player);
  const receipt = card => card.content.match(/收據 #\d+/)?.[0];

  const old = new Map();
  for (const [player, bond] of [[ready, 300], [locked, 299], [spent, 300]]) {
    completeTutorial(game, player);
    for (const action of ['pet-slime-invite', 'heart-enter', 'heart-fight']) assert.ok(act(action, player).receipt);
    const { profile } = read(player);
    profile.friends.slime.bond = bond;
    delete profile.expedition.battle;
    profile.expedition.enemyHealth = 14;
    if (player === spent) Object.assign(profile.expedition, { assist: '軟體護盾', round: 1 });
    old.set(player, profile);
  }
  game.close();
  const db = new DatabaseSync(file);
  const save = db.prepare('UPDATE saves SET profile = ? WHERE player = ?');
  for (const [player, profile] of old) save.run(JSON.stringify(profile), player);
  db.close();
  const resume = () => openGame(file, () => now, () => assert.fail('resuming combat must not draw again'));
  game = resume();
  assert.deepEqual(read().profile, old.get(ready));

  const lockedCard = await interact(input, locked);
  assert.equal(control(lockedCard, '軟體護盾'), undefined);
  assert.ok(control(lockedCard, '黏液減速'));
  const beforeLocked = read(locked);
  assert.equal(act('heart-assist-1', locked).receipt, undefined);
  assert.deepEqual(read(locked), beforeLocked);
  const spentCard = await interact(input, spent);
  assert.match(spentCard.content, /已用過「軟體護盾」/);
  assert.equal(control(spentCard, '軟體護盾'), undefined);
  await press(spentCard, '攻擊', spent);
  assert.equal(read(spent).profile.expedition.health, 4);
  assert.equal(read(spent).profile.expedition.shield, undefined);

  const first = await interact();
  assert.match(first.content, /軟體護盾.*可吸收 7 點敵方招式傷害.*從施放回合起持續 2 回合/);
  const cast = click(first, '軟體護盾 · 護盾 7');
  const shielded = await interact(cast);
  assert.ok(receipt(shielded));
  assert.match(shielded.content, /還能吸收 7 點敵方招式傷害，剩 1 回合/);
  assert.equal(read().profile.expedition.enemyHealth, 12);
  assert.deepEqual(read().profile.expedition.shield, { capacity: 7, turns: 1 });
  game.close();
  now++;
  game = resume();
  const pending = read();
  assert.notEqual(pending.day, pending.profile.expedition.day);
  assert.equal(receipt(await interact(cast)), receipt(shielded));
  assert.equal(act('heart-assist-1').receipt, undefined);
  assert.deepEqual(read(), pending);

  const attack = click(await interact(), '攻擊');
  let card = await interact(attack);
  assert.match(card.content, /護盾吸收了 7 點傷害。護盾已耗盡。.*重擊造成 1 點傷害/);
  const absorbed = read();
  assert.equal(absorbed.profile.expedition.health, 11);
  assert.equal(absorbed.profile.expedition.shield, undefined);
  assert.ok(receipt(card));
  assert.equal(receipt(await interact(attack)), receipt(card));
  assert.deepEqual(read(), absorbed);
  for (let i = 0; i < 3; i++) card = await press(card, '防禦');
  assert.equal(read().profile.expedition.health, 9);
  assert.doesNotMatch(card.content, /護盾吸收了/);
});

test('cell regeneration unlocks at 700 and heals only once per turn across legacy saves and replay', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'duskbell-cell-regeneration-'));
  const file = join(directory, 'test.sqlite');
  let now = Date.parse('2026-12-27T04:59:59.999+08:00');
  let game = openGame(file, () => now, () => 0.5);
  t.after(() => {
    game.close();
    rmSync(directory, { recursive: true });
  });

  const ready = '42';
  const locked = '43';
  const spent = '44';
  const read = (player = ready) => game.read(player);
  const act = (action, player = ready) => game.apply(player, read(player).version, action);
  const interact = (event = input, player = ready) => respond({ ...event, user: { id: player } }, app, scope, game);
  const control = (card, label) => card.components.flatMap(row => row.components).find(item => item.label?.startsWith(label));
  const click = (card, label) => {
    const item = control(card, label);
    assert.ok(item, label);
    return { ...button, customId: item.custom_id };
  };
  const press = (card, label, player = ready) => interact(click(card, label), player);
  const receipt = card => card.content.match(/收據 #\d+/)?.[0];

  const old = new Map();
  for (const [player, bond] of [[ready, 700], [locked, 699], [spent, 700]]) {
    completeTutorial(game, player);
    for (const action of ['pet-slime-invite', 'heart-enter', 'heart-fight']) assert.ok(act(action, player).receipt);
    const { profile } = read(player);
    profile.friends.slime.bond = bond;
    delete profile.expedition.battle;
    Object.assign(profile.expedition, { enemyHealth: 14, health: 4 });
    if (player === spent) Object.assign(profile.expedition, { assist: '細胞再生', round: 1 });
    old.set(player, profile);
  }
  game.close();
  const db = new DatabaseSync(file);
  const save = db.prepare('UPDATE saves SET profile = ? WHERE player = ?');
  for (const [player, profile] of old) save.run(JSON.stringify(profile), player);
  db.close();
  const resume = () => openGame(file, () => now, () => assert.fail('resuming combat must not draw again'));
  game = resume();
  assert.deepEqual(read().profile, old.get(ready));

  const lockedCard = await interact(input, locked);
  assert.equal(control(lockedCard, '細胞再生'), undefined);
  assert.ok(control(lockedCard, '軟體護盾'));
  const beforeLocked = read(locked);
  assert.equal(act('heart-assist-2', locked).receipt, undefined);
  assert.deepEqual(read(locked), beforeLocked);
  const spentCard = await interact(input, spent);
  assert.match(spentCard.content, /已用過「細胞再生」/);
  assert.equal(control(spentCard, '細胞再生'), undefined);
  await press(spentCard, '防禦', spent);
  assert.equal(read(spent).profile.expedition.health, 2);
  assert.equal(read(spent).profile.expedition.regeneration, undefined);

  const first = await interact();
  assert.match(first.content, /細胞再生.*立即回復最多 6 點生命.*下一回合起，持續 2 回合.*回復最多 2 點/);
  const cast = click(first, '細胞再生 · 減傷 3、回復 6');
  const restored = await interact(cast);
  assert.ok(receipt(restored));
  assert.match(restored.content, /回復最多 2 點生命，剩 2 回合/);
  assert.equal(read().profile.expedition.health, 10);
  assert.deepEqual(read().profile.expedition.regeneration, { healing: 2, turns: 2 });
  game.close();
  now++;
  game = resume();
  const pending = read();
  assert.notEqual(pending.day, pending.profile.expedition.day);
  assert.equal(receipt(await interact(cast)), receipt(restored));
  assert.equal(act('heart-assist-2').receipt, undefined);
  assert.deepEqual(read(), pending);

  const attack = click(await interact(), '攻擊');
  const struck = await interact(attack);
  assert.match(struck.content, /回復最多 2 點生命，剩 1 回合/);
  assert.match(struck.content, /再生回復 2 點生命。發條守衛的重擊造成 8 點傷害/);
  const afterFirst = read();
  assert.equal(afterFirst.profile.expedition.health, 4);
  assert.ok(receipt(struck));
  assert.equal(receipt(await interact(attack)), receipt(struck));
  assert.deepEqual(read(), afterFirst);

  const defense = click(struck, '防禦');
  const defended = await interact(defense);
  assert.match(defended.content, /再生回復 2 點生命。再生已結束/);
  const expired = read();
  assert.equal(expired.profile.expedition.health, 6);
  assert.equal(expired.profile.expedition.regeneration, undefined);
  assert.ok(receipt(defended));
  assert.equal(receipt(await interact(defense)), receipt(defended));
  assert.deepEqual(read(), expired);
  await press(defended, '防禦');
  assert.equal(read().profile.expedition.health, 6);
});

test('royal pressure unlocks at 300 and weakens only the next strike across legacy saves and replay', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'duskbell-royal-pressure-'));
  const file = join(directory, 'test.sqlite');
  let now = Date.parse('2026-12-27T04:59:59.999+08:00');
  let game = openGame(file, () => now, () => 0.5);
  t.after(() => {
    game.close();
    rmSync(directory, { recursive: true });
  });

  const ready = '42';
  const locked = '43';
  const boss = '44';
  const spent = '45';
  const read = (player = ready) => game.read(player);
  const act = (action, player = ready) => game.apply(player, read(player).version, action);
  const interact = (event = input, player = ready) => respond({ ...event, user: { id: player } }, app, scope, game);
  const control = (card, label) => card.components.flatMap(row => row.components).find(item => item.label?.startsWith(label));
  const click = (card, label) => {
    const item = control(card, label);
    assert.ok(item, label);
    return { ...button, customId: item.custom_id };
  };
  const press = (card, label, player = ready) => interact(click(card, label), player);
  const receipt = card => card.content.match(/收據 #\d+/)?.[0];

  const battle = drawCourtBattle('heart', () => 0.9);
  const old = new Map();
  for (const [player, bond] of [[ready, 300], [locked, 299], [boss, 300], [spent, 300]]) {
    completeTutorial(game, player);
    for (const action of ['heart-enter', 'heart-fight']) assert.ok(act(action, player).receipt);
    const { profile, day } = read(player);
    profile.companion = 'frog';
    profile.friends = { frog: { bond, joined: day } };
    if (player === boss) {
      Object.assign(profile.expedition, { battle: { ...battle, wave: battle.waves.length - 1 },
        enemyHealth: battle.waves.at(-1).health, round: 1 });
    } else {
      delete profile.expedition.battle;
      Object.assign(profile.expedition, { enemyHealth: 14, round: 2 });
    }
    if (player === spent) Object.assign(profile.expedition, { round: 1, assist: '王室威壓' });
    old.set(player, profile);
  }
  game.close();
  const db = new DatabaseSync(file);
  const save = db.prepare('UPDATE saves SET profile = ? WHERE player = ?');
  for (const [player, profile] of old) save.run(JSON.stringify(profile), player);
  db.close();
  const resume = () => openGame(file, () => now, () => assert.fail('resuming combat must not draw again'));
  game = resume();
  assert.deepEqual(read().profile, old.get(ready));

  const beforeLocked = read(locked);
  assert.equal(control(await interact(input, locked), '王室威壓'), undefined);
  assert.equal(act('heart-assist-1', locked).receipt, undefined);
  assert.deepEqual(read(locked), beforeLocked);
  const spentCard = await interact(input, spent);
  assert.match(spentCard.content, /已用過「王室威壓」/);
  assert.equal(control(spentCard, '王室威壓'), undefined);
  await press(spentCard, '防禦', spent);
  assert.equal(read(spent).profile.expedition.health, 10);
  assert.equal(read(spent).profile.expedition.control, undefined);

  const bossCard = await interact(input, boss);
  assert.match(bossCard.content, /王室威壓.*首領抵抗恐懼.*本波下一次出招.*該招傷害減少 1 點/);
  const resisted = await press(bossCard, '王室威壓', boss);
  assert.match(resisted.content, /雙兔合擊因恐懼降低威力.*雙兔合擊造成 7 點傷害/);
  assert.equal(read(boss).profile.expedition.health, 5);
  assert.equal(read(boss).profile.expedition.control, undefined);

  const first = await interact();
  assert.match(first.content, /王室威壓.*恐懼持續到本波下一次出招.*該招傷害減少 3 點/);
  const pressure = click(first, '王室威壓 · 傷害 +2、減傷 4');
  const frightened = await interact(pressure);
  assert.ok(receipt(frightened));
  assert.match(frightened.content, /受到恐懼.*下一次招式傷害減少 3 點，結算後解除/);
  assert.equal(read().profile.expedition.control, 'fear');
  assert.equal(read().profile.expedition.enemyHealth, 7);
  game.close();
  now++;
  game = resume();
  const pending = read();
  assert.notEqual(pending.day, pending.profile.expedition.day);
  assert.equal(receipt(await interact(pressure)), receipt(frightened));
  assert.deepEqual(read(), pending);

  const warned = await press(await interact(), '防禦');
  assert.equal(read().profile.expedition.control, 'fear');
  assert.match(warned.content, /重擊將造成 5 點傷害，防禦可降至 0 點/);
  const attack = click(warned, '攻擊');
  let card = await interact(attack);
  assert.match(card.content, /重擊因恐懼降低威力.*重擊造成 5 點傷害/);
  const resolved = read();
  assert.equal(resolved.profile.expedition.health, 7);
  assert.equal(resolved.profile.expedition.control, undefined);
  assert.ok(receipt(card));
  assert.equal(receipt(await interact(attack)), receipt(card));
  assert.deepEqual(read(), resolved);
  for (let i = 0; i < 3; i++) card = await press(card, '防禦');
  assert.equal(read().profile.expedition.health, 5);
  assert.equal(control(card, '王室威壓'), undefined);
});

test('ghost cat night vision previews curse, resumes old combat and applies each turn only once', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'duskbell-ghost-cat-curse-'));
  const file = join(directory, 'test.sqlite');
  let now = Date.parse('2026-12-26T04:59:59.999+08:00');
  let game = openGame(file, () => now, () => 0.5);
  t.after(() => {
    game.close();
    rmSync(directory, { recursive: true });
  });

  const ready = '42';
  const boss = '43';
  const spent = '44';
  const alone = '45';
  const read = (player = ready) => game.read(player);
  const act = (action, player = ready) => game.apply(player, read(player).version, action);
  const interact = (event = input, player = ready) => respond({ ...event, user: { id: player } }, app, scope, game);
  const control = (card, label) => card.components.flatMap(row => row.components).find(item => item.label?.startsWith(label));
  const click = (card, label) => {
    const item = control(card, label);
    assert.ok(item, label);
    return { ...button, customId: item.custom_id };
  };
  const press = (card, label, player = ready) => interact(click(card, label), player);
  const receipt = card => card.content.match(/收據 #\d+/)?.[0];

  for (const player of [ready, boss, spent, alone]) {
    completeTutorial(game, player);
    assert.equal(act('pet-cat-invite', player).receipt, undefined);
    if (player === alone) continue;
    for (const action of ['heart-enter-diamond', 'heart-investigate', 'heart-observe', 'heart-door', 'pet-cat-invite']) {
      assert.ok(act(action, player).receipt, action);
    }
    assert.equal(read(player).profile.friends.cat.bond, 0);
  }
  now += 86_400_000;
  const battle = drawCourtBattle('heart', () => 0.9);
  const old = new Map();
  for (const player of [ready, boss, spent, alone]) {
    for (const action of ['heart-enter', 'heart-fight']) assert.ok(act(action, player).receipt);
    const { profile } = read(player);
    const { expedition } = profile;
    if (player === boss) {
      Object.assign(expedition, { battle: { ...battle, wave: battle.waves.length - 1 }, enemyHealth: 8 });
    } else {
      delete expedition.battle;
      expedition.enemyHealth = 14;
    }
    if (player === spent) Object.assign(expedition, { assist: '夜視', round: 1 });
    old.set(player, profile);
  }
  game.close();
  const db = new DatabaseSync(file);
  const save = db.prepare('UPDATE saves SET profile = ? WHERE player = ?');
  for (const [player, profile] of old) save.run(JSON.stringify(profile), player);
  db.close();
  const resume = () => openGame(file, () => now, () => assert.fail('resuming combat must not draw again'));
  game = resume();
  assert.deepEqual(read().profile, old.get(ready));

  for (const player of [alone, spent]) {
    const before = read(player);
    assert.equal(control(await interact(input, player), '夜視'), undefined);
    assert.equal(act('heart-assist-0', player).receipt, undefined);
    assert.deepEqual(read(player), before);
  }
  await press(await interact(input, spent), '防禦', spent);
  assert.equal(read(spent).profile.expedition.curse, undefined);
  assert.equal(read(spent).profile.expedition.enemyHealth, 14);

  const first = await interact();
  assert.match(first.content, /夜視.*詛咒 2 回合.*下一回合起.*傷害 \+2/);
  const nightVision = click(first, '夜視 · 傷害 +2、減傷 1');
  const cursed = await interact(nightVision);
  assert.ok(receipt(cursed));
  assert.equal(read().profile.expedition.enemyHealth, 10);
  assert.deepEqual(read().profile.expedition.curse, { turns: 2, attackBonus: 2 });
  game.close();
  now++;
  game = resume();
  const pending = read();
  assert.notEqual(pending.day, pending.profile.expedition.day);
  assert.equal(receipt(await interact(nightVision)), receipt(cursed));
  assert.deepEqual(read(), pending);

  const defended = await press(await interact(), '防禦');
  assert.match(defended.content, /受到詛咒，剩 1 回合.*傷害 \+2/);
  assert.equal(read().profile.expedition.enemyHealth, 10);
  const attack = click(defended, '攻擊');
  const struck = await interact(attack);
  assert.match(struck.content, /造成 7 點傷害.*詛咒增加 2 點傷害/);
  const expired = read();
  assert.equal(expired.profile.expedition.enemyHealth, 3);
  assert.equal(expired.profile.expedition.curse, undefined);
  assert.ok(receipt(struck));
  assert.equal(receipt(await interact(attack)), receipt(struck));
  assert.deepEqual(read(), expired);
  await press(struck, '攻擊');
  assert.equal(read().profile.expedition.enemyHealth, 1);

  const bossCard = await interact(input, boss);
  assert.match(bossCard.content, /夜視.*首領抵抗詛咒.*縮短為 1 回合.*傷害 \+2/);
  const bossCursed = await press(bossCard, '夜視', boss);
  assert.deepEqual(read(boss).profile.expedition.curse, { turns: 1, attackBonus: 2 });
  const bossAttack = click(bossCursed, '攻擊');
  const victory = await interact(bossAttack, boss);
  assert.match(victory.content, /擊倒雙兔工坊統領/);
  assert.ok(receipt(victory));
  const settled = read(boss);
  assert.equal(settled.profile.expedition.curse, undefined);
  assert.equal(settled.profile.expedition.health, 12);
  assert.equal(receipt(await interact(bossAttack, boss)), receipt(victory));
  assert.deepEqual(read(boss), settled);
});

test('a chest companion previews poison, resumes legacy combat and records poison turns only once', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'duskbell-companion-poison-'));
  const file = join(directory, 'test.sqlite');
  let now = Date.parse('2026-12-27T04:59:59.999+08:00');
  let game = openGame(file, () => now, () => 0.5);
  t.after(() => {
    game.close();
    rmSync(directory, { recursive: true });
  });

  const ready = '42';
  const alone = '43';
  const boss = '44';
  const used = '45';
  const read = (player = ready) => game.read(player);
  const act = (action, player = ready) => game.apply(player, read(player).version, action);
  const interact = (event = input, player = ready) => respond({ ...event, user: { id: player } }, app, scope, game);
  const control = (card, label) => card.components.flatMap(row => row.components).find(item => item.label?.startsWith(label));
  const click = (card, label) => {
    const item = control(card, label);
    assert.ok(item, label);
    return { ...button, customId: item.custom_id };
  };
  const receipt = card => card.content.match(/收據 #\d+/)?.[0];
  const battle = drawCourtBattle('heart', () => 0.9);
  const old = new Map();
  for (const player of [ready, alone, boss, used]) {
    completeTutorial(game, player);
    for (const action of ['heart-enter', 'heart-fight']) assert.ok(act(action, player).receipt);
    const { profile, day } = read(player);
    if (player !== alone) {
      profile.companion = 'chest';
      profile.friends = { chest: { bond: 0, joined: day } };
    }
    delete profile.expedition.battle;
    profile.expedition.enemyHealth = 14;
    old.set(player, profile);
  }
  Object.assign(old.get(boss).expedition, { battle: { ...battle, wave: battle.waves.length - 1 }, enemyHealth: 7 });
  old.get(used).expedition.assist = '咬擊';
  game.close();
  const db = new DatabaseSync(file);
  const save = db.prepare('UPDATE saves SET profile = ? WHERE player = ?');
  for (const [player, profile] of old) save.run(JSON.stringify(profile), player);
  db.close();
  const resume = () => openGame(file, () => now, () => assert.fail('resuming combat must not draw again'));
  game = resume();
  assert.deepEqual(read().profile, old.get(ready));
  for (const player of [alone, used]) {
    const before = read(player);
    assert.equal(control(await interact(input, player), '咬擊'), undefined);
    assert.equal(act('heart-assist-0', player).receipt, undefined);
    assert.deepEqual(read(player), before);
  }

  const first = await interact();
  assert.match(first.content, /咬擊.*命中後中毒 2 回合.*下一回合起.*2 點傷害/);
  const bite = click(first, '咬擊');
  const bitten = await interact(bite);
  assert.ok(receipt(bitten));
  assert.equal(read().profile.expedition.enemyHealth, 9);
  assert.deepEqual(read().profile.expedition.poison, { turns: 2, damage: 2 });
  assert.equal(control(bitten, '咬擊'), undefined);
  game.close();
  now++;
  game = resume();
  const pending = read();
  assert.equal(receipt(await interact(bite)), receipt(bitten));
  assert.deepEqual(read(), pending);

  const defense = click(await interact(), '防禦');
  const defended = await interact(defense);
  assert.ok(receipt(defended));
  assert.match(defended.content, /中毒傷害[\s\S]*還會中毒 1 回合/);
  assert.equal(read().profile.expedition.enemyHealth, 7);
  const afterTick = read();
  assert.equal(receipt(await interact(defense)), receipt(defended));
  assert.deepEqual(read(), afterTick);
  const expired = await interact(click(defended, '防禦'));
  assert.equal(read().profile.expedition.enemyHealth, 5);
  assert.equal(read().profile.expedition.poison, undefined);
  assert.doesNotMatch(expired.content, /還會中毒/);
  await interact(click(expired, '防禦'));
  assert.equal(read().profile.expedition.enemyHealth, 5);

  const bossCard = await interact(input, boss);
  assert.match(bossCard.content, /咬擊.*首領抵抗中毒.*縮短為 1 回合.*2 點傷害/);
  const bossBitten = await interact(click(bossCard, '咬擊'), boss);
  assert.deepEqual(read(boss).profile.expedition.poison, { turns: 1, damage: 2 });
  assert.equal(read(boss).profile.expedition.enemyHealth, 2);
  const finalDefense = click(bossBitten, '防禦');
  const victory = await interact(finalDefense, boss);
  assert.match(victory.content, /擊倒雙兔工坊統領.*中毒傷害 2 點/);
  const settled = read(boss);
  assert.equal(settled.profile.expedition.result, 'success');
  assert.equal(settled.profile.expedition.poison, undefined);
  assert.equal(settled.profile.expedition.health, 12);
  assert.ok(receipt(victory));
  assert.equal(receipt(await interact(finalDefense, boss)), receipt(victory));
  assert.deepEqual(read(boss), settled);
});

test('a legacy dragon save previews weaker boss burns and does not restore a spent spark', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'duskbell-dragon-burn-'));
  const file = join(directory, 'test.sqlite');
  let game = openGame(file, () => basePriceTime, () => 0.9);
  t.after(() => {
    game.close();
    rmSync(directory, { recursive: true });
  });
  const ready = '42';
  const used = '84';
  const read = (player = ready) => game.read(player);
  const act = (player, action) => game.apply(player, read(player).version, action);
  const interact = (event = input, player = ready) => respond({ ...event, user: { id: player } }, app, scope, game);
  const control = (card, label) => card.components.flatMap(row => row.components).find(item => item.label?.startsWith(label));
  const click = (card, label) => {
    const item = control(card, label);
    assert.ok(item, label);
    return { ...button, customId: item.custom_id };
  };
  const receipt = card => card.content.match(/收據 #\d+/)?.[0];
  const old = new Map();
  for (const player of [ready, used]) {
    completeTutorial(game, player);
    for (const action of ['life-fish', 'pet-dragon-invite', 'heart-enter', 'heart-fight']) assert.ok(act(player, action).receipt);
    const { profile } = read(player);
    const { battle } = profile.expedition;
    Object.assign(profile.expedition, { battle: { ...battle, wave: battle.waves.length - 1 }, enemyHealth: 7 });
    old.set(player, profile);
  }
  Object.assign(old.get(used).expedition, { assist: '火花', round: 1 });
  game.close();
  const db = new DatabaseSync(file);
  const save = db.prepare('UPDATE saves SET profile = ? WHERE player = ?');
  for (const [player, profile] of old) save.run(JSON.stringify(profile), player);
  db.close();
  game = openGame(file, () => basePriceTime, () => assert.fail('resuming combat must not draw again'));
  assert.deepEqual(read().profile, old.get(ready));

  const spent = await interact(input, used);
  assert.match(spent.content, /已用過「火花」/);
  assert.equal(control(spent, '火花'), undefined);
  const before = read(used);
  assert.equal(act(used, 'heart-assist-0').receipt, undefined);
  assert.deepEqual(read(used), before);
  await interact(click(spent, '防禦'), used);
  assert.equal(read(used).profile.expedition.enemyHealth, 7);
  assert.equal(read(used).profile.expedition.burn, undefined);

  const bossCard = await interact();
  assert.match(bossCard.content, /火花.*首領抵抗灼燒.*每回合傷害降為 1 點.*灼燒 2 回合/);
  const spark = click(bossCard, '火花');
  const burned = await interact(spark);
  assert.equal(read().profile.expedition.enemyHealth, 2);
  assert.deepEqual(read().profile.expedition.burn, { turns: 2, damage: 1 });
  const defended = await interact(click(burned, '防禦'));
  assert.equal(read().profile.expedition.enemyHealth, 1);
  assert.match(defended.content, /受到 1 點灼燒傷害.*雙兔合擊造成 3 點傷害/);
  const lastDefense = click(defended, '防禦');
  const victory = await interact(lastDefense);
  assert.match(victory.content, /擊倒雙兔工坊統領.*灼燒傷害 1 點/);
  assert.ok(receipt(victory));
  const settled = read();
  assert.equal(settled.profile.expedition.burn, undefined);
  assert.equal(settled.profile.expedition.result, 'success');
  assert.equal(receipt(await interact(lastDefense)), receipt(victory));
  assert.deepEqual(read(), settled);
});

test('golden chick pecks preview bleeding and resistances, and survive save reloads without duplicate damage', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'duskbell-chick-bleed-'));
  const file = join(directory, 'test.sqlite');
  let now = Date.parse('2026-12-27T04:59:59.999+08:00');
  let game = openGame(file, () => now, () => 0.9);
  t.after(() => {
    game.close();
    rmSync(directory, { recursive: true });
  });

  const ready = '42';
  const boss = '43';
  const spent = '44';
  const read = (player = ready) => game.read(player);
  const act = (action, player = ready) => game.apply(player, read(player).version, action);
  const interact = (event = input, player = ready) => respond({ ...event, user: { id: player } }, app, scope, game);
  const control = (card, label) => card.components.flatMap(row => row.components).find(item => item.label?.startsWith(label));
  const click = (card, label) => {
    const item = control(card, label);
    assert.ok(item, label);
    return { ...button, customId: item.custom_id };
  };
  const receipt = card => card.content.match(/收據 #\d+/)?.[0];
  const old = new Map();
  for (const player of [ready, boss, spent]) {
    completeTutorial(game, player);
    assert.equal(act('pet-chick-invite', player).receipt, undefined);
    for (const action of ['life-gather', 'life-craft', 'pet-chick-invite', 'heart-enter', 'heart-fight']) {
      assert.ok(act(action, player).receipt, action);
    }
    const { profile } = read(player);
    const { expedition } = profile;
    if (player === boss) {
      const { battle } = expedition;
      Object.assign(expedition, { battle: { ...battle, wave: battle.waves.length - 1 }, enemyHealth: 7 });
    } else {
      delete expedition.battle;
      expedition.enemyHealth = 14;
    }
    if (player === spent) Object.assign(expedition, { assist: '啄擊', round: 1 });
    old.set(player, profile);
  }
  game.close();
  const db = new DatabaseSync(file);
  const save = db.prepare('UPDATE saves SET profile = ? WHERE player = ?');
  for (const [player, profile] of old) save.run(JSON.stringify(profile), player);
  db.close();
  const resume = () => openGame(file, () => now, () => assert.fail('resuming combat must not draw again'));
  game = resume();
  assert.deepEqual(read().profile, old.get(ready));

  const spentCard = await interact(input, spent);
  assert.equal(control(spentCard, '啄擊'), undefined);
  assert.match(spentCard.content, /已用過「啄擊」/);
  assert.equal(act('heart-assist-0', spent).receipt, undefined);
  await interact(click(spentCard, '防禦'), spent);
  assert.equal(read(spent).profile.expedition.enemyHealth, 14);
  assert.equal(read(spent).profile.expedition.bleed, undefined);

  const first = await interact();
  assert.match(first.content, /啄擊.*命中後流血 3 回合.*下一回合起.*1 點傷害/);
  const peck = click(first, '啄擊 · 傷害 +3');
  const pecked = await interact(peck);
  assert.ok(receipt(pecked));
  assert.equal(read().profile.expedition.enemyHealth, 9);
  assert.deepEqual(read().profile.expedition.bleed, { turns: 3, damage: 1 });
  game.close();
  now++;
  game = resume();
  const pending = read();
  assert.notEqual(pending.day, pending.profile.expedition.day);
  assert.equal(receipt(await interact(peck)), receipt(pecked));
  assert.deepEqual(read(), pending);
  const defense = click(await interact(), '防禦');
  const defended = await interact(defense);
  assert.match(defended.content, /受到 1 點流血傷害[\s\S]*還會流血 2 回合/);
  assert.equal(read().profile.expedition.enemyHealth, 8);
  const firstTick = read();
  assert.ok(receipt(defended));
  assert.equal(receipt(await interact(defense)), receipt(defended));
  assert.deepEqual(read(), firstTick);
  const second = await interact(click(defended, '防禦'));
  assert.equal(read().profile.expedition.enemyHealth, 7);
  assert.deepEqual(read().profile.expedition.bleed, { turns: 1, damage: 1 });
  const salve = click(second, '抹藥膏');
  const healed = await interact(salve);
  const expired = read();
  assert.equal(expired.profile.expedition.health, 12);
  assert.equal(expired.profile.expedition.enemyHealth, 6);
  assert.equal(expired.profile.expedition.bleed, undefined);
  assert.equal(receipt(await interact(salve)), receipt(healed));
  assert.deepEqual(read(), expired);

  const bossCard = await interact(input, boss);
  assert.match(bossCard.content, /啄擊.*首領抵抗流血.*縮短為 2 回合.*1 點傷害/);
  const bossPecked = await interact(click(bossCard, '啄擊'), boss);
  assert.deepEqual(read(boss).profile.expedition.bleed, { turns: 2, damage: 1 });
  const bossDefended = await interact(click(bossPecked, '防禦'), boss);
  const finalDefense = click(bossDefended, '防禦');
  const victory = await interact(finalDefense, boss);
  assert.match(victory.content, /擊倒雙兔工坊統領.*流血傷害 1 點/);
  const settled = read(boss);
  assert.equal(settled.profile.expedition.result, 'success');
  assert.equal(settled.profile.expedition.bleed, undefined);
  assert.ok(receipt(victory));
  assert.equal(receipt(await interact(finalDefense, boss)), receipt(victory));
  assert.deepEqual(read(boss), settled);
});

test('a private red-heart boss telegraphs both strikes, resumes after 05:00 and settles once', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'red-heart-boss-'));
  const file = join(directory, 'test.sqlite');
  let now = Date.parse('2026-12-27T04:59:59.999+08:00');
  let game = openGame(file, () => now, () => 0.85);
  t.after(() => {
    game.close();
    rmSync(directory, { recursive: true });
  });
  completeTutorial(game);
  const read = () => game.read('42');
  const interact = event => respond(event, app, scope, game);
  const click = (card, label) => ({ ...button, customId: card.components.flatMap(row => row.components)
    .find(component => component.label.startsWith(label)).custom_id });
  const press = (card, label) => interact(click(card, label));
  const reopen = timestamp => {
    game.close();
    now = timestamp;
    game = openGame(file, () => now, () => assert.fail('an existing trip must not draw again'));
  };

  assert.ok(game.apply('42', read().version, 'pet-slime-invite').receipt);
  let card = await press(await interact(input), '再探紅心王陵');
  card = await press(card, '確認再入陵');
  assert.match(card.content, /正面遭遇 · 首領.*共 3 波/);
  const departed = read();
  reopen(now + 1);
  assert.notEqual(read().day, departed.day);
  assert.deepEqual(read().profile, departed.profile);
  card = await press(await interact(input), '回合戰鬥');
  assert.match(card.content, /首領遭遇 · 第 1\/3 波[\s\S]*巡廊銀兔 7\/7/);
  card = await press(card, '攻擊');
  assert.match(card.content, /重擊將造成 4 點傷害，防禦可降至 1 點/);
  card = await press(card, '防禦');
  const waveClear = click(card, '黏液減速');
  card = await interact(waveClear);
  assert.match(card.content, /第 2\/3 波[\s\S]*第 1 回合[\s\S]*生命 11\/12[\s\S]*雙兔前衛 9\/9/);
  assert.match(card.content, /這趟已用過「黏液減速」/);
  const secondWave = read();
  assert.equal(secondWave.profile.research, departed.profile.research);
  assert.equal(secondWave.profile.materials, departed.profile.materials);
  assert.match((await interact(waveClear)).content, /已處理/);
  assert.deepEqual(read(), secondWave);

  await press(card, '攻擊');
  const midWave = read();
  reopen(now + 86_400_000);
  assert.notEqual(read().day, midWave.day);
  assert.deepEqual(read().profile, midWave.profile);
  card = await interact(input);
  assert.match(card.content, /第 2\/3 波[\s\S]*第 2 回合[\s\S]*雙兔前衛 7\/9/);
  assert.match(card.content, /出發日 2026-12-26/);
  assert.match(card.content, /王陵剩 2 趟/);

  for (const action of ['防禦', '攻擊', '攻擊']) card = await press(card, action);
  assert.match(card.content, /第 3\/3 波[\s\S]*下回合的雙兔合擊將造成 12 點傷害，防禦可降至 3 點/);
  const hasInterrupt = card => card.components.some(row => row.components.some(item => item.label === '打斷蓄力'));
  assert.ok(hasInterrupt(card));
  const beforeHit = read().profile.expedition.health;
  card = await press(card, '攻擊');
  assert.match(card.content, /雙兔合擊將造成 12 點傷害，防禦可降至 3 點/);
  assert.ok(!hasInterrupt(card));
  card = await press(card, '防禦');
  assert.equal(read().profile.expedition.health, beforeHit - 3);
  card = await press(card, '攻擊');
  assert.match(card.content, /下回合的落鐘震盪將造成 9 點傷害，防禦可降至 0 點/);
  assert.ok(!hasInterrupt(card));
  const locked = read();
  assert.equal(game.apply('42', locked.version, 'heart-interrupt').receipt, undefined);
  assert.deepEqual(read(), locked);
  card = await press(card, '吃黑麥麵包');
  const beforeBell = read().profile.expedition.health;
  card = await press(card, '防禦');
  assert.match(card.content, /你擋下了雙兔工坊統領的落鐘震盪/);
  assert.equal(read().profile.expedition.health, beforeBell);

  card = await press(card, '攻擊');
  const interrupt = click(card, '打斷蓄力');
  card = await interact(interrupt);
  assert.match(card.content, /露出破綻，現在攻擊能造成 5 點傷害[\s\S]*打斷雙兔工坊統領的雙兔合擊/);
  const broken = read();
  reopen(now + 86_400_000);
  assert.deepEqual(read().profile, broken.profile);
  card = await interact(interrupt);
  assert.match(card.content, /已處理/);
  assert.match(card.content, /露出破綻，現在攻擊能造成 5 點傷害/);
  assert.ok(!hasInterrupt(card));
  card = await press(card, '攻擊');
  assert.equal(read().profile.expedition.health, beforeBell);
  assert.match(card.content, /雙兔工坊統領 1\/18/);

  const lastPress = click(card, '攻擊');
  card = await interact(lastPress);
  assert.match(card.content, /擊倒雙兔工坊統領[\s\S]*普通材料 2 份/);
  const victory = read();
  assert.equal(victory.profile.expedition.result, 'success');
  assert.equal(victory.profile.research, departed.profile.research + 1);
  assert.equal(victory.profile.materials, departed.profile.materials + 2);
  assert.equal(victory.profile.balance, departed.profile.balance);
  assert.deepEqual(victory.profile.trips, departed.profile.trips);
  assert.deepEqual(victory.profile.expedition.drops, departed.profile.expedition.drops);
  assert.deepEqual(victory.profile.expedition.battle.waves, departed.profile.expedition.battle.waves);
  assert.match((await interact(lastPress)).content, /已處理/);
  assert.deepEqual(read(), victory);
});

test('a private spade boss exposes its formation windows and resumes a broken line after 05:00', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'spade-boss-'));
  const file = join(directory, 'test.sqlite');
  let now = Date.parse('2026-12-27T04:59:59.999+08:00');
  let game = openGame(file, () => now, () => 0.85);
  t.after(() => {
    game.close();
    rmSync(directory, { recursive: true });
  });
  completeTutorial(game);
  const read = () => game.read('42');
  const interact = event => respond(event, app, scope, game);
  const controls = card => card.components.flatMap(row => row.components);
  const click = (card, label) => {
    const control = controls(card).find(item => item.label.startsWith(label));
    assert.ok(control, label);
    return { ...button, customId: control.custom_id };
  };
  const press = (card, label) => interact(click(card, label));
  const hasBreak = card => controls(card).some(item => item.label === '破陣');

  const hub = await press(await interact(input), '四王遺夢');
  const preview = await press(hub, '探索黑桃王陵');
  assert.match(preview.content, /正面戰鬥有 1～3 波/);
  let card = await press(preview, '確認再入陵');
  assert.match(card.content, /正面遭遇 · 首領.*共 3 波/);
  const departed = read();
  card = await press(card, '回合戰鬥');
  assert.match(card.content, /第 1\/3 波[\s\S]*白薔門侍衛 6\/6[\s\S]*盾陣完整，攻擊傷害 −1/);
  assert.ok(hasBreak(card));
  card = await press(card, '攻擊');
  assert.match(card.content, /白薔門侍衛 5\/6[\s\S]*列盾突刺將造成 4 點傷害，防禦可降至 1 點/);
  assert.ok(!hasBreak(card));
  for (const action of ['防禦', '攻擊']) card = await press(card, action);

  assert.match(card.content, /第 2\/3 波[\s\S]*黑羽掌旗騎士 9\/9/);
  card = await press(card, '破陣');
  assert.match(card.content, /第 2 回合[\s\S]*黑羽掌旗騎士 9\/9[\s\S]*列盾突刺將造成 8 點傷害[\s\S]*盾陣已破/);
  assert.ok(!hasBreak(card));
  for (const action of ['防禦', '攻擊', '攻擊']) card = await press(card, action);

  assert.match(card.content, /第 3\/3 波[\s\S]*下回合的交盾突進將造成 12 點傷害，防禦可降至 3 點[\s\S]*盾陣完整/);
  assert.ok(hasBreak(card));
  assert.ok(!controls(card).some(item => item.label === '打斷蓄力'));
  card = await press(card, '攻擊');
  const beforeRush = read().profile.expedition.health;
  card = await press(card, '防禦');
  assert.equal(read().profile.expedition.health, beforeRush - 3);
  card = await press(card, '攻擊');
  assert.match(card.content, /下回合的黑羽回鋒將造成 10 點傷害，防禦可降至 1 點[\s\S]*盾陣完整/);
  assert.ok(!hasBreak(card));
  const locked = read();
  assert.equal(game.apply('42', locked.version, 'heart-break-formation').receipt, undefined);
  assert.deepEqual(read(), locked);
  card = await press(card, '吃黑麥麵包');
  const beforeSlash = read().profile.expedition.health;
  card = await press(card, '防禦');
  assert.equal(read().profile.expedition.health, beforeSlash - 1);
  card = await press(card, '攻擊');

  const breakAction = click(card, '破陣');
  await interact(breakAction);
  const broken = read();
  assert.equal(broken.profile.expedition.formationBroken, true);
  assert.equal(broken.profile.materials, departed.profile.materials);
  assert.equal(courtProgress(broken.profile, 'spade').research, 0);
  game.close();
  now++;
  game = openGame(file, () => now, () => assert.fail('an existing spade trip must not draw again'));
  assert.notEqual(read().day, broken.day);
  assert.deepEqual(read().profile, broken.profile);
  card = await interact(breakAction);
  assert.match(card.content, /已處理/);
  assert.match(card.content, /交盾突進將造成 12 點傷害[\s\S]*盾陣已破/);
  assert.match(card.content, /已破陣，這次可避開恐懼/);
  assert.equal(read().version, broken.version);
  card = await press(card, '防禦');
  assert.equal(read().profile.expedition.playerCondition, undefined);
  assert.match(card.content, /現在攻擊能造成 6 點傷害/);
  card = await press(card, '攻擊');
  assert.match(card.content, /黑羽團長的殘影 1\/18/);
  assert.ok(!hasBreak(card));

  const finishingBlow = click(card, '攻擊');
  card = await interact(finishingBlow);
  assert.match(card.content, /擊倒黑羽團長的殘影[\s\S]*黑桃研究 \+1/);
  const victory = read();
  assert.equal(victory.profile.materials, departed.profile.materials + 2);
  assert.equal(courtProgress(victory.profile, 'spade').research, 1);
  assert.equal(victory.profile.research, departed.profile.research);
  assert.deepEqual(victory.profile.trips, departed.profile.trips);
  assert.deepEqual(victory.profile.expedition.drops, departed.profile.expedition.drops);
  assert.deepEqual(victory.profile.expedition.battle.waves, departed.profile.expedition.battle.waves);
  assert.match((await interact(finishingBlow)).content, /已處理/);
  assert.deepEqual(read(), victory);
});

test('a private club boss forecasts both tide strikes and keeps the tether through 05:00', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'club-boss-'));
  const file = join(directory, 'test.sqlite');
  let now = Date.parse('2026-12-27T04:59:59.999+08:00');
  let game = openGame(file, () => now, () => 0.85);
  t.after(() => {
    game.close();
    rmSync(directory, { recursive: true });
  });
  completeTutorial(game);
  const read = () => game.read('42');
  const interact = event => respond(event, app, scope, game);
  const controls = card => card.components.flatMap(row => row.components);
  const click = (card, label) => {
    const control = controls(card).find(item => item.label.startsWith(label));
    assert.ok(control, label);
    return { ...button, customId: control.custom_id };
  };
  const press = (card, label) => interact(click(card, label));
  const hasTether = card => controls(card).some(item => item.label === '繫上纜繩');

  const hub = await press(await interact(input), '四王遺夢');
  const preview = await press(hub, '探索梅花王陵');
  let card = await press(preview, '確認再入陵');
  assert.match(card.content, /正面遭遇 · 首領.*共 3 波/);
  const departure = read();
  card = await press(card, '回合戰鬥');
  assert.match(card.content, /第 1\/3 波[\s\S]*懸舟守衛 7\/7[\s\S]*潮汐 · 漲潮/);
  card = await press(card, '攻擊');
  assert.match(card.content, /順潮槍擊將造成 4 點傷害[\s\S]*潮汐 · 滿潮[\s\S]*攻擊傷害 −1/);
  card = await press(card, '攻擊');
  assert.match(card.content, /懸舟守衛 4\/7[\s\S]*攻擊能造成 7 點傷害[\s\S]*潮汐 · 退潮/);
  assert.equal(read().profile.expedition.health, 8);
  card = await press(card, '攻擊');
  assert.match(card.content, /第 2\/3 波[\s\S]*潮汐 · 漲潮/);
  for (const action of ['攻擊', '防禦', '攻擊']) card = await press(card, action);

  assert.match(card.content, /第 3\/3 波[\s\S]*下回合的潮牆拍岸將造成 12 點傷害，防禦可降至 3 點/);
  assert.ok(!hasTether(card));
  const wall = read();
  assert.equal(game.apply('42', wall.version, 'heart-tether').receipt, undefined);
  assert.deepEqual(read(), wall);
  card = await press(card, '吃黑麥麵包');
  const beforeWall = read().profile.expedition.health;
  card = await press(card, '防禦');
  assert.equal(read().profile.expedition.health, beforeWall - 3);
  card = await press(card, '攻擊');
  assert.match(card.content, /下回合的倒懸回流將造成 10 點傷害，防禦可降至 6 點/);
  assert.ok(hasTether(card));

  const beforeCurrent = read();
  const exposed = advanceRedHeart(beforeCurrent.profile, 'heart-defend', beforeCurrent.day).profile;
  const braced = advanceRedHeart(exposed, 'heart-defend', beforeCurrent.day).profile;
  assert.equal(braced.expedition.health, beforeCurrent.profile.expedition.health - 6);
  const tie = click(card, '繫上纜繩');
  card = await interact(tie);
  assert.match(card.content, /倒懸回流來了，繫好的纜繩可抵消這次傷害/);
  assert.ok(!hasTether(card));
  const tethered = read();
  assert.equal(tethered.profile.materials, departure.profile.materials);
  assert.equal(courtProgress(tethered.profile, 'club').research, 0);
  game.close();
  now++;
  game = openGame(file, () => now, () => assert.fail('an existing club trip must not draw again'));
  assert.notEqual(read().day, tethered.day);
  assert.deepEqual(read().profile, tethered.profile);
  card = await interact(tie);
  assert.match(card.content, /已處理/);
  assert.match(card.content, /繫好的纜繩可抵消這次傷害/);
  assert.match(card.content, /已繫好纜繩，這次可避開中毒/);
  assert.equal(read().version, tethered.version);
  card = await press(card, '攻擊');
  assert.match(card.content, /引潮騎士長 14\/22[\s\S]*避開了倒懸回流/);
  assert.equal(read().profile.expedition.health, tethered.profile.expedition.health);
  assert.equal(read().profile.expedition.tethered, undefined);
  assert.equal(read().profile.expedition.playerCondition, undefined);

  for (const action of ['攻擊', '攻擊', '防禦']) card = await press(card, action);
  const finish = click(card, '攻擊');
  card = await interact(finish);
  assert.match(card.content, /擊倒引潮騎士長[\s\S]*梅花研究 \+1/);
  const victory = read();
  assert.equal(victory.profile.materials, departure.profile.materials + 2);
  assert.equal(courtProgress(victory.profile, 'club').research, 1);
  assert.equal(victory.profile.research, departure.profile.research);
  assert.deepEqual(victory.profile.trips, departure.profile.trips);
  assert.deepEqual(victory.profile.expedition.drops, departure.profile.expedition.drops);
  assert.deepEqual(victory.profile.expedition.battle.waves, departure.profile.expedition.battle.waves);
  assert.match((await interact(finish)).content, /已處理/);
  assert.deepEqual(read(), victory);
});

test('a private diamond boss distinguishes mirrors, reflects attacks and keeps a weakened seal through 05:00', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'diamond-boss-'));
  const file = join(directory, 'test.sqlite');
  let now = Date.parse('2026-12-27T04:59:59.999+08:00');
  let game = openGame(file, () => now, () => 0.85);
  t.after(() => {
    game.close();
    rmSync(directory, { recursive: true });
  });
  completeTutorial(game);
  const read = () => game.read('42');
  const interact = event => respond(event, app, scope, game);
  const controls = card => card.components.flatMap(row => row.components);
  const click = (card, label) => {
    const control = controls(card).find(item => item.label === label || item.label.startsWith(`${label} ·`));
    assert.ok(control, label);
    return { ...button, customId: control.custom_id };
  };
  const press = (card, label) => interact(click(card, label));

  assert.ok(game.apply('42', read().version, 'pet-slime-invite').receipt);
  const hub = await press(await interact(input), '四王遺夢');
  let card = await press(await press(hub, '探索方塊王陵'), '確認再入陵');
  assert.match(card.content, /正面遭遇 · 首領.*共 3 波/);
  const departure = read();
  card = await press(card, '回合戰鬥');
  assert.match(card.content, /第 1\/3 波[\s\S]*頁角書侍 7\/7[\s\S]*左鏡那本書的藍線垂出了鏡框/);
  card = await press(card, '攻擊右鏡');
  assert.match(card.content, /頁角書侍 7\/7[\s\S]*你打中的是倒影/);
  const attackTurn = read();
  assert.equal(game.apply('42', attackTurn.version, 'heart-mirror-left').receipt, undefined);
  assert.deepEqual(read(), attackTurn);
  for (const action of ['防禦', '攻擊']) card = await press(card, action);
  assert.match(card.content, /右鏡那本書的藍線垂出了鏡框/);
  card = await press(card, '攻擊右鏡');
  assert.match(card.content, /第 2\/3 波[\s\S]*封頁書吏 9\/9/);
  for (const action of ['攻擊右鏡', '防禦', '攻擊', '攻擊左鏡']) card = await press(card, action);

  assert.match(card.content, /第 3\/3 波[\s\S]*反照墨刃將造成 8 點傷害，防禦可降至 2 點[\s\S]*合擊的傷害會被鏡面折回/);
  card = await press(card, '攻擊左鏡');
  const reflecting = read();
  const healthy = { ...reflecting.profile, expedition: { ...reflecting.profile.expedition, health: 12 } };
  for (const [action, reflected, health] of [['heart-attack', 2, 2], ['heart-assist-0', 3, 3]]) {
    const bounced = advanceRedHeart(healthy, action, reflecting.day).profile.expedition;
    assert.equal(bounced.enemyHealth, reflecting.profile.expedition.enemyHealth);
    assert.equal(bounced.health, health);
    assert.ok(bounced.detail.includes(`鏡面把 ${reflected} 點傷害折回你身上`));
  }
  card = await press(card, '防禦');
  assert.equal(read().profile.expedition.health, reflecting.profile.expedition.health - 2);
  card = await press(card, '攻擊');
  assert.match(card.content, /蝶頁封印將造成 10 點傷害，防禦可降至 5 點[\s\S]*命中真身可讓封印降至 6 點傷害，防禦後剩 1 點/);
  assert.match(card.content, /右鏡那本書的藍線垂出了鏡框/);

  const beforeSeal = read();
  const wrongMirror = advanceRedHeart(beforeSeal.profile, 'heart-mirror-left', beforeSeal.day).profile;
  assert.equal(combatTurn(wrongMirror.expedition).guarded, 5);
  const expose = click(card, '攻擊右鏡');
  await interact(expose);
  const weakened = read();
  assert.equal(weakened.profile.materials, departure.profile.materials);
  assert.equal(courtProgress(weakened.profile, 'diamond').research, 0);
  game.close();
  now++;
  game = openGame(file, () => now, () => assert.fail('an existing diamond trip must not draw again'));
  assert.notEqual(read().day, weakened.day);
  assert.deepEqual(read().profile, weakened.profile);
  card = await interact(expose);
  assert.match(card.content, /已處理/);
  assert.match(card.content, /蝶頁封印將造成 6 點傷害，防禦可降至 1 點/);
  assert.match(card.content, /已命中真身，這次可避開詛咒/);
  assert.equal(read().version, weakened.version);
  card = await press(card, '防禦');
  assert.equal(read().profile.expedition.health, weakened.profile.expedition.health - 1);
  assert.equal(read().profile.expedition.mirrorExposed, undefined);
  assert.equal(read().profile.expedition.playerCondition, undefined);

  for (const action of ['攻擊', '攻擊左鏡', '防禦']) card = await press(card, action);
  const finish = click(card, '攻擊');
  card = await interact(finish);
  assert.match(card.content, /擊倒鏡閣主簿[\s\S]*方塊研究 \+1/);
  const victory = read();
  assert.equal(victory.profile.materials, departure.profile.materials + 2);
  assert.equal(courtProgress(victory.profile, 'diamond').research, 1);
  assert.equal(victory.profile.research, departure.profile.research);
  assert.deepEqual(victory.profile.trips, departure.profile.trips);
  assert.deepEqual(victory.profile.expedition.drops, departure.profile.expedition.drops);
  assert.deepEqual(victory.profile.expedition.battle.waves, departure.profile.expedition.battle.waves);
  assert.match((await interact(finish)).content, /已處理/);
  assert.deepEqual(read(), victory);
});

for (const [court, stat, action, label, finding, bypass, act = 1] of [
  ['heart', 'strength', 'heart-pry', '【力量】撬開檢修蓋', '卡榫每響三聲才鬆一次', '等第三聲喀噠'],
  ['diamond', 'intellect', 'heart-decode', '【智力】讀懂架號暗記', '留下藍線的架格', '把書放進藍線那格'],
  ['spade', 'agility', 'heart-lockwork', '【敏捷】輕解值星表的鎖扣', '值星表內頁刻著左肩羽記', '跟鏡中右肩別羽的人走', 2],
  ['spade', 'agility', 'heart-sneak', '【敏捷】貼著舞池邊緣潛行', '門縫在寂靜裡慢慢打開', '踏兩步，停一拍', 6],
  ['spade', 'strength', 'heart-intimidate', '【力量】托住落閘，請守衛指路', '騎士把手從劍柄上移開', '在碟裡放塊餅乾'],
  ['spade', 'sense', 'heart-inspect', '【感知】查驗東牆的視線', '隔著木板看不見人', '敲西邊的傳聲孔', 4],
  ['club', 'sense', 'heart-inspect', '【感知】察看閘門水痕', '讓潮水繞過浮村', '開宮城的引水閘', 6]
]) {
  test(`${court} chapter ${act} offers a ${stat} clue and records a replayable response from legacy attributes`, async t => {
    const directory = mkdtempSync(join(tmpdir(), `duskbell-investigation-${stat}-`));
    const file = join(directory, 'test.sqlite');
    let now = Date.parse('2026-12-27T04:59:59.999+08:00');
    let game = openGame(file, () => now, () => 0.5);
    t.after(() => {
      game.close();
      rmSync(directory, { recursive: true });
    });
    const read = (player = '42') => game.read(player);
    const interact = (event = input, player = '42') => respond({ ...event, user: { id: player } }, app, scope, game);
    const control = (card, text) => card.components.flatMap(row => row.components).find(item => item.label?.startsWith(text));
    const click = (card, text) => {
      const item = control(card, text);
      assert.ok(item, text);
      return { ...button, customId: item.custom_id };
    };
    const old = new Map();
    for (const [player, points] of [['42', 6], ['43', 5]]) {
      completeTutorial(game, player);
      const entry = court === 'heart' ? 'heart-enter' : `heart-enter-${court}`;
      for (const step of [entry, 'heart-investigate']) assert.ok(game.apply(player, read(player).version, step).receipt);
      const { profile } = read(player);
      profile.attributes = { [stat]: points };
      profile.expedition.act = act;
      profile.profession = 'detective';
      profile.purseCase = { closedDay: read(player).day };
      delete profile.expedition.bonuses[stat];
      profile.expedition.bonuses.negotiate = true;
      old.set(player, profile);
    }
    game.close();
    const db = new DatabaseSync(file);
    const save = db.prepare('UPDATE saves SET profile = ? WHERE player = ?');
    for (const [player, profile] of old) save.run(JSON.stringify(profile), player);
    db.close();
    const resume = () => openGame(file, () => now, () => assert.fail('resuming an existing investigation must not draw again'));
    game = resume();
    assert.equal(control(await interact(input, '43'), label), undefined);
    assert.equal(game.apply('43', read('43').version, action).receipt, undefined);
    const preview = await interact();
    assert.ok(control(preview, '【偵探】核對線索'));
    assert.ok(control(preview, '向守衛打聽通行方法'));
    const choose = click(preview, label);
    const clue = await interact(choose);
    assert.match(clue.content, new RegExp(finding));
    assert.equal(read().profile.expedition.attributeResponse, action);
    assert.equal(read().profile.expedition.observed, true);
    game.close();
    now++;
    game = resume();
    const pending = read();
    assert.match((await interact(choose)).content, /已處理/);
    assert.deepEqual(read(), pending);
    const done = await interact(click(await interact(), bypass));
    assert.match(done.content, /普通材料 2 份/);
    assert.equal(read().profile.expedition.result, 'success');
    assert.equal(courtProgress(read().profile, court).research, courtProgress(pending.profile, court).research + 1);
  });
}

test('a legacy fight previews its first luck critical and does not grant a second hit after replay', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'duskbell-luck-critical-'));
  const file = join(directory, 'test.sqlite');
  let now = Date.parse('2026-12-27T04:59:59.999+08:00');
  let game = openGame(file, () => now, () => 0.5);
  t.after(() => {
    game.close();
    rmSync(directory, { recursive: true });
  });
  const read = (player = '42') => game.read(player);
  const interact = (event = input, player = '42') => respond({ ...event, user: { id: player } }, app, scope, game);
  const click = (card, label) => {
    const item = card.components.flatMap(row => row.components).find(item => item.label === label);
    assert.ok(item, label);
    return { ...button, customId: item.custom_id };
  };
  const old = new Map();
  for (const [player, luck] of [['42', 6], ['43', 5]]) {
    completeTutorial(game, player);
    for (const action of ['heart-enter', 'heart-fight']) assert.ok(game.apply(player, read(player).version, action).receipt);
    const { profile } = read(player);
    profile.attributes = { luck };
    delete profile.expedition.battle;
    delete profile.expedition.bonuses.luck;
    Object.assign(profile.expedition, { round: 2, enemyHealth: 14 });
    old.set(player, profile);
  }
  game.close();
  const db = new DatabaseSync(file);
  const save = db.prepare('UPDATE saves SET profile = ? WHERE player = ?');
  for (const [player, profile] of old) save.run(JSON.stringify(profile), player);
  db.close();
  const resume = () => openGame(file, () => now, () => assert.fail('a critical hit must not draw again'));
  game = resume();

  const lucky = await interact();
  const novice = await interact(input, '43');
  assert.doesNotMatch(novice.content, /暴擊/);
  assert.match(novice.content, /現在攻擊能造成 5 點傷害/);
  assert.match(lucky.content, /現在攻擊能造成 7 點傷害[\s\S]*幸運 16.*會暴擊/);
  assert.equal(advanceRedHeart(read().profile, 'heart-defend', read().day).profile.expedition.criticalUsed, undefined);
  const strike = click(lucky, '攻擊');
  const struck = await interact(strike);
  assert.match(struck.content, /暴擊，傷害增加 2 點/);
  assert.equal(read().profile.expedition.enemyHealth, 7);
  assert.equal(read().profile.expedition.criticalUsed, true);
  game.close();
  now++;
  game = resume();
  const settled = read();
  assert.match((await interact(strike)).content, /已處理/);
  assert.deepEqual(read(), settled);
  let card = await interact();
  for (let i = 0; i < 2; i++) card = await interact(click(card, '防禦'));
  assert.match(card.content, /現在攻擊能造成 5 點傷害/);
  assert.doesNotMatch(card.content, /會暴擊/);
  await interact(click(card, '攻擊'));
  assert.equal(read().profile.expedition.enemyHealth, 2);
});

test('legacy fights preview the intellect spell once and keep the diamond mirror rules', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'duskbell-rune-spell-'));
  const file = join(directory, 'test.sqlite');
  let now = Date.parse('2026-12-27T04:59:59.999+08:00');
  let game = openGame(file, () => now, () => 0.5);
  t.after(() => {
    game.close();
    rmSync(directory, { recursive: true });
  });
  const read = (player = '42') => game.read(player);
  const interact = (event = input, player = '42') => respond({ ...event, user: { id: player } }, app, scope, game);
  const old = new Map();
  for (const [player, intellect] of [['42', 6], ['43', 5]]) {
    completeTutorial(game, player);
    for (const action of ['heart-enter', 'heart-fight']) assert.ok(game.apply(player, read(player).version, action).receipt);
    const { profile } = read(player);
    profile.attributes = { intellect };
    delete profile.expedition.battle;
    delete profile.expedition.bonuses.intellect;
    Object.assign(profile.expedition, { round: 0, enemyHealth: 14 });
    old.set(player, profile);
  }
  game.close();
  const db = new DatabaseSync(file);
  const save = db.prepare('UPDATE saves SET profile = ? WHERE player = ?');
  for (const [player, profile] of old) save.run(JSON.stringify(profile), player);
  db.close();
  const resume = () => openGame(file, () => now, () => assert.fail('a resumed fight must not draw again'));
  game = resume();

  const novice = await interact(input, '43');
  assert.doesNotMatch(novice.content, /符文術/);
  assert.equal(game.apply('43', read('43').version, 'heart-spell').receipt, undefined);
  const card = await interact();
  assert.match(card.content, /符文術對敵人造成 3 點傷害，每趟一次/);
  const spell = card.components.flatMap(row => row.components).find(item => item.label === '符文術');
  assert.ok(spell);
  const cast = { ...button, customId: spell.custom_id };
  assert.match((await interact(cast)).content, /使出符文術.*造成 3 點傷害/);
  assert.equal(read().profile.expedition.enemyHealth, 11);
  assert.equal(read().profile.expedition.spellUsed, true);
  game.close();
  now++;
  game = resume();
  const settled = read();
  assert.match((await interact(cast)).content, /已處理/);
  assert.deepEqual(read(), settled);
  const updated = await interact();
  assert.ok(!updated.components.flatMap(row => row.components).some(item => item.label === '符文術'));

  const player = old.get('42');
  const battle = drawCourtBattle('diamond', () => 0.9);
  battle.wave = battle.waves.length - 1;
  const mirrors = { ...player.expedition, battle, court: 'diamond', health: 20, round: 0 };
  assert.ok(combatTurn(mirrors, player).mirrorSide);
  assert.equal(combatTurn(mirrors, player).spellDamage, undefined);
  const reflection = { ...mirrors, round: 1 };
  const turn = combatTurn(reflection, player);
  assert.equal(turn.reflectsAttack, true);
  const result = advanceRedHeart({ ...player, expedition: reflection }, 'heart-spell', settled.day).profile.expedition;
  assert.match(result.detail, /符文術打在鏡面上/);
  assert.equal(result.enemyHealth, reflection.enemyHealth);
  assert.equal(result.health, reflection.health - turn.damage - turn.spellDamage);
});

test('a full battle card fits the native frame with focus, spell, supplies and all companion skills', t => {
  const game = openGame(':memory:', () => basePriceTime, () => 0.9);
  t.after(() => game.close());
  completeTutorial(game);
  const player = '42';
  const read = () => game.read(player);
  for (const action of ['heart-enter-spade', 'heart-fight']) {
    assert.ok(game.apply(player, read().version, action, read().day).receipt);
  }
  const state = read();
  const { profile } = state;
  const { expedition } = profile;
  const { battle } = expedition;
  Object.assign(profile, { profession: 'guardian', companion: 'slime', friends: { slime: { bond: 700 } },
    life: { stock: { salve: 1, stew: 1 } }, battleRecord: { bossWins: { heart: state.day } } });
  Object.assign(expedition, { health: 10, round: 1, enemyHealth: battle.waves.at(-1).health });
  expedition.battle.wave = battle.waves.length - 1;
  Object.assign(expedition.bonuses, { agility: 16, intellect: 16, will: 16 });
  const preview = renderCard(player, state);
  const noArt = readFrame(framedReply(preview));
  const art = readFrame(framedReply(preview, {
    thumbnail: { url: 'attachment://traveler.png', description: '旅人頭像' },
    image: { url: 'attachment://spade.png', description: '黑桃王陵' }
  }));
  assert.deepEqual(noArt.components, art.components);
  assert.equal(noArt.content, art.content);
  const labels = noArt.components.flatMap(row => row.components).map(button => button.label);
  for (const label of ['攻擊', '防禦', '側身閃避', '集中精神防禦', '符文術', '【鐵衛】防禦反擊', '吃黑麥麵包',
    '抹藥膏', '喝魚湯', '黏液減速', '軟體護盾', '細胞再生', '撤退']) {
    assert.ok(labels.some(item => item.startsWith(label)), label);
  }
});

test('a legacy fight previews vitality defense and keeps one agility dodge across 05:00', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'duskbell-traveler-defense-'));
  const file = join(directory, 'test.sqlite');
  let now = Date.parse('2026-12-27T04:59:59.999+08:00');
  let game = openGame(file, () => now, () => 0.9);
  t.after(() => {
    game.close();
    rmSync(directory, { recursive: true });
  });
  const read = (player = '42') => game.read(player);
  const interact = (event = input, player = '42') => respond({ ...event, user: { id: player } }, app, scope, game);
  const control = (card, label) => card.components.flatMap(row => row.components).find(item => item.label === label);
  const click = (card, label) => {
    const item = control(card, label);
    assert.ok(item, label);
    return { ...button, customId: item.custom_id };
  };
  const press = (card, label, player = '42') => interact(click(card, label), player);
  const old = new Map();
  for (const [player, agility, vitality] of [['42', 6, 6], ['43', 5, 12]]) {
    completeTutorial(game, player);
    for (const action of ['heart-enter-diamond', 'heart-fight']) assert.ok(game.apply(player, read(player).version, action).receipt);
    const { profile } = read(player);
    const { expedition } = profile;
    profile.attributes = { agility, vitality };
    delete expedition.bonuses.agility;
    delete expedition.bonuses.vitality;
    Object.assign(expedition, { battle: { ...expedition.battle, wave: 2 }, round: 4, enemyHealth: 20 });
    old.set(player, profile);
  }
  game.close();
  const db = new DatabaseSync(file);
  const save = db.prepare('UPDATE saves SET profile = ? WHERE player = ?');
  for (const [player, profile] of old) save.run(JSON.stringify(profile), player);
  db.close();
  const resume = () => openGame(file, () => now, () => assert.fail('resuming combat must not draw again'));
  game = resume();
  const slower = await interact(input, '43');
  assert.match(slower.content, /蝶頁封印將造成 10 點傷害，防禦可降至 3 點/);
  assert.equal(control(slower, '側身閃避'), undefined);
  assert.equal(game.apply('43', read('43').version, 'heart-evade').receipt, undefined);
  await press(slower, '防禦', '43');
  assert.equal(read('43').profile.expedition.health, 9);
  assert.deepEqual(read('43').profile.expedition.playerCondition, { kind: 'curse', turns: 2 });

  const ready = await interact();
  assert.match(ready.content, /體質 16，防禦時額外減少 1 點[\s\S]*敏捷 16 可閃避這次招式/);
  const evade = click(ready, '側身閃避');
  const dodged = await interact(evade);
  assert.match(dodged.content, /避開了蝶頁封印/);
  const settled = read();
  assert.equal(settled.profile.expedition.health, 12);
  assert.equal(settled.profile.expedition.evaded, true);
  assert.equal(settled.profile.expedition.playerCondition, undefined);
  game.close();
  now++;
  game = resume();
  const nextDay = read();
  assert.match((await interact(evade)).content, /已處理/);
  assert.deepEqual(read(), nextDay);
  let card = await interact();
  for (let i = 0; i < 2; i++) card = await press(card, '防禦');
  assert.match(card.content, /反照墨刃將造成 8 點傷害，防禦可降至 1 點/);
  assert.equal(control(card, '側身閃避'), undefined);
  await press(card, '防禦');
  assert.equal(read().profile.expedition.health, 11);
});

for (const [court, kind, name, attribute, stat, strike, guarded, warningRound, firstAttack] of [
  ['diamond', 'curse', '詛咒', 'will', '意志', '蝶頁封印', 5, 3, 3],
  ['club', 'poison', '中毒', 'vitality', '體質', '倒懸回流', 6, 3, 7],
  ['spade', 'fear', '恐懼', 'will', '意志', '交盾突進', 3, 0, 5]
]) {
  test(`${strike} previews ${kind} resistance and resumes its remaining turns without duplicate application`, async t => {
    const directory = mkdtempSync(join(tmpdir(), `duskbell-player-${kind}-`));
    const file = join(directory, 'test.sqlite');
    let now = Date.parse('2026-12-27T04:59:59.999+08:00');
    let game = openGame(file, () => now, () => 0.9);
    t.after(() => {
      game.close();
      rmSync(directory, { recursive: true });
    });
    const ready = '42';
    const partial = '43';
    const immune = '44';
    const focused = '45';
    const read = (player = ready) => game.read(player);
    const apply = (action, player) => game.apply(player, read(player).version, action);
    const interact = (event = input, player = ready) => respond({ ...event, user: { id: player } }, app, scope, game);
    const click = (card, label) => {
      const item = card.components.flatMap(row => row.components).find(item => item.label === label);
      assert.ok(item, label);
      return { ...button, customId: item.custom_id };
    };
    const receipt = card => card.content.match(/收據 #\d+/)?.[0];

    const old = new Map();
    const allocations = [[ready, 0], [partial, 6], [immune, 12]];
    if (attribute === 'will') allocations.push([focused, 6]);
    for (const [player, allocation] of allocations) {
      completeTutorial(game, player);
      for (const action of [`heart-enter-${court}`, 'heart-fight']) assert.ok(apply(action, player).receipt);
      const { profile } = read(player);
      const { expedition } = profile;
      const { battle } = expedition;
      profile.attributes = { [attribute]: allocation };
      if (kind === 'fear') {
        profile.companion = 'slime';
        profile.friends = { slime: { bond: 0, joined: expedition.day } };
      }
      delete expedition.bonuses[attribute];
      Object.assign(expedition, { battle: { ...battle, wave: battle.waves.length - 1 },
        enemyHealth: battle.waves.at(-1).health, round: warningRound });
      old.set(player, profile);
    }
    game.close();
    const db = new DatabaseSync(file);
    const save = db.prepare('UPDATE saves SET profile = ? WHERE player = ?');
    for (const [player, profile] of old) save.run(JSON.stringify(profile), player);
    db.close();
    const resume = () => openGame(file, () => now, () => assert.fail('resuming combat must not draw again'));
    game = resume();

    let applied;
    let seal;
    for (const [player, score, turns] of [[ready, 10, 2], [partial, 16, 1], [immune, 22, 0]]) {
      assert.deepEqual(read(player).profile, old.get(player));
      const preview = await interact(input, player);
      assert.match(preview.content, new RegExp(`${strike} · ${name}.*扣到生命.*原持續 2 回合`));
      assert.match(preview.content, new RegExp(`${stat} ${score} 可抵消 ${2 - turns} 回合`));
      assert.doesNotMatch(preview.content, /並阻止這次/);
      const warned = await interact(click(preview, '防禦'), player);
      if (attribute !== 'will' || score !== 16) {
        assert.equal(apply('heart-focus', player).receipt, undefined);
        assert.doesNotMatch(warned.content, /並阻止這次/);
      }
      const defended = click(warned, '防禦');
      const resolved = await interact(defended, player);
      assert.equal(read(player).profile.expedition.health, 12 - guarded + (attribute === 'vitality' ? (score - 10) / 6 : 0));
      assert.deepEqual(read(player).profile.expedition.playerCondition, turns ? { kind, turns } : undefined);
      if (turns) assert.match(resolved.content, new RegExp(`你的${name}.*剩 ${turns} 回合`));
      else assert.match(resolved.content, new RegExp(`${stat}完全抵抗了${name}`));
      if (player === ready) {
        applied = resolved;
        seal = defended;
      }
    }
    let focusEvent;
    let focusedReceipt;
    if (attribute === 'will') {
      const preview = await interact(input, focused);
      const warning = await interact(click(preview, '防禦'), focused);
      assert.match(warning.content, new RegExp(`意志 16 可按防禦承傷，並阻止這次${name}`));
      focusEvent = click(warning, '集中精神防禦');
      const response = await interact(focusEvent, focused);
      focusedReceipt = receipt(response);
      assert.ok(focusedReceipt);
      assert.match(response.content, new RegExp(`集中精神抵住${name}`));
      const { profile, day } = read(focused);
      const { expedition } = profile;
      assert.equal(expedition.focusUsed, true);
      assert.equal(expedition.health, 12 - guarded);
      assert.equal(expedition.playerCondition, undefined);
      const nextWarning = { ...profile, expedition: { ...expedition, round: warningRound + 1 } };
      assert.equal(advanceRedHeart(nextWarning, 'heart-focus', day).profile, undefined);
    }
    game.close();
    now++;
    game = resume();
    const pending = read();
    assert.notEqual(pending.day, pending.profile.expedition.day);
    assert.ok(receipt(applied));
    assert.equal(receipt(await interact(seal)), receipt(applied));
    assert.deepEqual(read(), pending);
    if (focusEvent) {
      const alreadyFocused = read(focused);
      assert.equal(receipt(await interact(focusEvent, focused)), focusedReceipt);
      assert.deepEqual(read(focused), alreadyFocused);
    }

    const resumedCard = await interact();
    if (kind === 'fear') {
      assert.ok(!resumedCard.components.flatMap(row => row.components).some(item => item.label?.startsWith('黏液減速')));
      assert.equal(apply('heart-assist-0', ready).receipt, undefined);
      assert.deepEqual(read(), pending);
    }
    const hit = click(resumedCard, '攻擊');
    const first = await interact(hit);
    const afterFirst = read();
    assert.deepEqual(afterFirst.profile.expedition.playerCondition, { kind, turns: 1 });
    assert.equal(afterFirst.profile.expedition.enemyHealth, pending.profile.expedition.enemyHealth - firstAttack);
    assert.equal(afterFirst.profile.expedition.health, pending.profile.expedition.health - (kind === 'poison' ? 1 : 0));
    assert.ok(receipt(first));
    assert.equal(receipt(await interact(hit)), receipt(first));
    assert.deepEqual(read(), afterFirst);
    const finished = await interact(click(first, '防禦'));
    assert.match(finished.content, new RegExp(`${name}已解除`));
    assert.equal(read().profile.expedition.playerCondition, undefined);
    assert.equal(read().profile.expedition.health, pending.profile.expedition.health - (kind === 'poison' ? 2 : 0));
    if (kind === 'fear') {
      assert.ok(finished.components.flatMap(row => row.components).some(item => item.label?.startsWith('黏液減速')));
    }
  });
}

test('two defeats unlock free optional boss support, keep the first-win title and restore prior results', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'boss-support-'));
  const file = join(directory, 'test.sqlite');
  let now = Date.parse('2026-12-27T12:00:00+08:00');
  let game = openGame(file, () => now, () => 0.9);
  t.after(() => {
    game.close();
    rmSync(directory, { recursive: true });
  });
  completeTutorial(game);
  const read = () => game.read('42');
  const apply = action => game.apply('42', read().version, action, read().day);
  const interact = event => respond(event, app, scope, game);
  const controls = card => card.components.flatMap(row => row.components);
  const press = (card, label) => {
    const control = controls(card).find(item => item.label === label || item.label.startsWith(`${label} ·`));
    assert.ok(control, label);
    return interact({ ...button, customId: control.custom_id });
  };
  const defeat = entry => {
    assert.ok(apply(entry).receipt);
    assert.equal(apply('heart-fight-supported').receipt, undefined);
    assert.ok(apply('heart-fight').receipt);
    let state;
    for (let i = 0; i < 5; i++) state = apply('heart-attack');
    assert.equal(state.profile.expedition.result, 'defeat');
    return state;
  };

  const first = defeat('heart-enter');
  assert.equal(first.receipt.silver, -40);
  assert.match((await interact(input)).content, /首次正式入陵免救援費[\s\S]*醫療 40 銀，實扣 40 銀/);
  now += 86_400_000;
  const second = defeat('heart-enter-club');
  assert.equal(second.receipt.silver, -60);
  assert.equal(second.profile.battleRecord.deaths, 2);

  let card = await press(await interact(input), '再探紅心王陵');
  card = await press(card, '確認再入陵');
  const entered = read();
  assert.ok(controls(card).some(control => control.label === '回合戰鬥'));
  assert.ok(controls(card).some(control => control.label === '和平調查'));
  card = await press(card, '接受首勝支援');
  assert.equal(read().profile.expedition.supported, true);
  assert.equal(read().profile.balance, entered.profile.balance);
  assert.match(card.content, /生命 12\/12/);
  card = await press(card, '攻擊');
  assert.match(card.content, /重擊將造成 4 點傷害，防禦可降至 1 點/);
  for (const action of ['防禦', '攻擊', '攻擊', '防禦', '攻擊', '攻擊']) card = await press(card, action);
  assert.match(card.content, /第 3\/3 波[\s\S]*雙兔合擊將造成 9 點傷害，防禦可降至 2 點/);
  for (let i = 0; i < 12 && read().profile.expedition.phase === 'fight'; i++) {
    const { round } = read().profile.expedition;
    card = await press(card, round % 3 === 1 ? '防禦' : '攻擊');
  }
  const victory = read();
  assert.equal(victory.profile.expedition.result, 'success');
  assert.equal(victory.profile.balance, entered.profile.balance);
  assert.equal(victory.profile.materials, entered.profile.materials + 2);
  assert.equal(victory.profile.battleRecord.bossWins.heart, victory.day);
  assert.match(card.content, /取得稱號「紅心首領首勝」/);

  const book = await press(await press(await press(card, '角色與背包'), '成就與稱號'), '往事');
  const titles = controls(book).find(item => item.options?.some(option => option.value === 'boss-heart'));
  assert.ok(titles);
  await interact({ ...button, isButton: () => false, isStringSelectMenu: () => true,
    customId: titles.custom_id, values: ['boss-heart'] });
  const dressed = read();
  assert.equal(dressed.profile.title, '紅心首領首勝');

  game.close();
  const legacy = { ...dressed.profile };
  delete legacy.battleRecord;
  const db = new DatabaseSync(file);
  db.prepare('UPDATE saves SET profile = ? WHERE player = ?').run(JSON.stringify(legacy), '42');
  db.close();
  now += 86_400_000;
  game = openGame(file, () => now, () => 0.9);
  assert.deepEqual(read().profile, dressed.profile);
  assert.ok(apply('heart-enter').receipt);
  assert.equal(apply('heart-fight-supported').receipt, undefined);
  assert.ok(apply('heart-retreat').receipt);
  assert.ok(apply('heart-enter-club').receipt);
  assert.ok(apply('heart-fight-supported').receipt);
});

test('an old boss trip can preview, decline or choose a supported mirror duel and earn its title once', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'mirror-duel-'));
  const file = join(directory, 'test.sqlite');
  let now = Date.parse('2026-12-27T04:59:59.999+08:00');
  let allowDraw = true;
  const draw = () => {
    assert.ok(allowDraw, 'an existing trip must not draw again');
    return 0.85;
  };
  let game = openGame(file, () => now, draw);
  t.after(() => {
    game.close();
    rmSync(directory, { recursive: true });
  });
  completeTutorial(game);
  const read = () => game.read('42');
  const paid = game.apply('42', read().version, 'heart-enter', read().day);
  assert.ok(paid.receipt);
  game.close();
  const legacy = { ...paid.profile, experience: xpForLevel(80), research: 19, relics: { heart: { visits: 19 } },
    battleRecord: { ...paid.profile.battleRecord, deaths: 2, bossWins: { heart: '2026-12-25' } } };
  const database = new DatabaseSync(file);
  database.prepare('UPDATE saves SET profile = ? WHERE player = ?').run(JSON.stringify(legacy), '42');
  database.close();
  allowDraw = false;
  game = openGame(file, () => now, draw);

  const interact = event => respond(event, app, scope, game);
  const controls = card => card.components.flatMap(row => row.components);
  const click = (card, label) => {
    const control = controls(card).find(item => item.label === label || item.label.startsWith(`${label} ·`));
    assert.ok(control, label);
    return { ...button, customId: control.custom_id };
  };
  const press = (card, label) => interact(click(card, label));
  const depart = async card => {
    allowDraw = true;
    const arrived = await press(await press(card, '再探紅心王陵'), '確認再入陵');
    allowDraw = false;
    return arrived;
  };
  const win = async card => {
    let finalPress;
    for (let i = 0; i < 24 && read().profile.expedition.phase === 'fight'; i++) {
      const { bread, expedition: { round, health } } = read().profile;
      const actions = [health <= 7 && bread ? '吃黑麥麵包' : '攻擊', '防禦', '攻擊'];
      finalPress = click(card, actions[round % 3]);
      card = await interact(finalPress);
    }
    assert.equal(read().profile.expedition.result, 'success');
    return { card, finalPress };
  };

  const arrived = read();
  assert.deepEqual(arrived.profile.expedition, paid.profile.expedition);
  const ordinary = advanceRedHeart(arrived.profile, 'heart-fight', arrived.day).profile.expedition;
  assert.deepEqual(ordinary.battle, arrived.profile.expedition.battle);
  assert.equal(ordinary.mirrorDuel, undefined);
  let card = await press(await interact(input), '查看鏡戰');
  assert.match(card.content, /生命比原首領多 4 點，敵方招式傷害增加 25%/);
  assert.match(card.content, /紅心鏡戰首勝/);
  assert.deepEqual(read(), arrived);
  card = await press(card, '回到探索選擇');
  assert.ok(controls(card).some(control => control.label === '和平調查'));
  assert.deepEqual(read(), arrived);
  card = await press(await press(card, '查看鏡戰'), '接受支援並挑戰');
  const started = read();
  assert.equal(started.profile.expedition.mirrorDuel, true);
  assert.equal(started.profile.expedition.supported, true);
  assert.deepEqual(started.profile.expedition.battle.waves.slice(0, -1), paid.profile.expedition.battle.waves.slice(0, -1));
  assert.deepEqual(started.profile.expedition.drops, paid.profile.expedition.drops);
  assert.deepEqual(started.profile.trips, arrived.profile.trips);
  assert.equal(started.profile.balance, arrived.profile.balance);

  for (const action of ['攻擊', '防禦', '攻擊', '攻擊', '防禦', '攻擊', '攻擊']) card = await press(card, action);
  assert.match(card.content, /鏡戰 · 第 3\/3 波[\s\S]*旅人的鏡影 22\/22[\s\S]*雙兔合擊將造成 12 點傷害/);
  const lastWave = read();
  game.close();
  now++;
  game = openGame(file, () => now, draw);
  assert.notEqual(read().day, lastWave.day);
  assert.deepEqual(read().profile, lastWave.profile);
  const first = await win(await interact(input));
  assert.match(first.card.content, /取得稱號「紅心鏡戰首勝」/);
  const won = read();
  assert.equal(won.profile.mirrorWins.heart, won.day);
  assert.deepEqual(won.profile.battleRecord.bossWins, legacy.battleRecord.bossWins);
  assert.equal(won.profile.balance, arrived.profile.balance);
  assert.equal(won.profile.materials, arrived.profile.materials + 2);
  assert.match((await interact(first.finalPress)).content, /已處理/);
  assert.deepEqual(read(), won);

  card = await press(await depart(await interact(input)), '查看鏡戰');
  assert.ok(!controls(card).some(control => control.label === '接受支援並挑戰'));
  card = await press(await press(card, '回到探索選擇'), '和平調查');
  const room = courts.heart.acts[read().profile.expedition.act - 1];
  card = await press(await press(card, '查閱通行線索'), room.bypass);
  assert.equal(read().profile.expedition.result, 'success');
  assert.deepEqual(read().profile.mirrorWins, won.profile.mirrorWins);
  assert.equal(read().profile.materials, won.profile.materials + 2);

  now += 86_400_000;
  card = await press(await press(await depart(await interact(input)), '查看鏡戰'), '挑戰鏡戰');
  for (const action of ['攻擊', '防禦', '攻擊', '攻擊', '防禦', '攻擊', '攻擊']) card = await press(card, action);
  assert.match(card.content, /雙兔合擊將造成 15 點傷害/);
  const repeat = await win(card);
  assert.doesNotMatch(repeat.card.content, /取得稱號「紅心鏡戰首勝」/);
  assert.deepEqual(read().profile.mirrorWins, won.profile.mirrorWins);

  const titles = await press(await press(await press(repeat.card, '角色與背包'), '成就與稱號'), '往事');
  const select = controls(titles).find(item => item.options?.some(option => option.value === 'mirror-heart'));
  assert.ok(select);
  await interact({ ...button, isButton: () => false, isStringSelectMenu: () => true,
    customId: select.custom_id, values: ['mirror-heart'] });
  assert.equal(read().profile.title, '紅心鏡戰首勝');
});

test('advanced gathering and recipes share quota, carry old stock, and consume a bowl only once in combat', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'duskbell-workshop-'));
  const file = join(directory, 'test.sqlite');
  let now = Date.parse('2026-12-28T12:00:00+08:00');
  let game = openGame(file, () => now, () => 0.5);
  t.after(() => {
    game.close();
    rmSync(directory, { recursive: true });
  });
  completeTutorial(game);
  const read = () => game.read('42');
  const old = read().profile;
  assert.match(game.apply('42', read().version, 'life-vein', read().day).notice, /需要採集熟練度 100/);
  old.life = { stock: { herbs: 1, fish: 2, salve: 1 }, mastery: { gather: 175, craft: 200 } };
  game.close();
  const db = new DatabaseSync(file);
  db.prepare('UPDATE saves SET profile = ? WHERE player = ?').run(JSON.stringify(old), '42');
  db.close();
  game = openGame(file, () => now, () => 0.5);

  const apply = action => game.apply('42', read().version, action, read().day);
  const interact = event => respond(event, app, scope, game);
  const control = (card, label) => card.components.flatMap(row => row.components).find(item => item.label?.startsWith(label));
  const click = (card, label) => {
    const item = control(card, label);
    assert.ok(item, label);
    return { ...button, customId: item.custom_id };
  };
  const press = (card, label) => interact(click(card, label));
  const workshop = async () => press(await press(await interact(input), '生活'), '進階採集與製作');
  let card = await workshop();
  assert.match(card.content, /本季可採霜芹/);
  assert.equal(control(card, '採集季節野菜'), undefined);
  assert.equal(control(card, '煮雲岸魚湯').disabled, true);
  const before = read();
  assert.equal(apply('life-stew').receipt, undefined);
  assert.deepEqual(read(), before);
  card = await press(card, '採集鐘樓礦脈');
  card = await press(card, '採集季節野菜');
  assert.match(card.content, /霜芹（季節野菜）/);
  const recipe = click(card, '煮雲岸魚湯');
  await interact(recipe);
  const cooked = read();
  assert.equal(cooked.profile.life.used, 3);
  assert.deepEqual(cooked.profile.life.stock, { ...old.life.stock, fish: 1, ore: 1, plant: 0, stew: 1 });
  assert.match((await interact(recipe)).content, /已處理/);
  assert.deepEqual(read(), cooked);

  now += 86_400_000;
  for (let i = 0; i < 3; i++) assert.ok(apply('life-vein').receipt);
  assert.equal(read().profile.advancedGathering, 5);
  assert.equal(read().profile.life.stock.dust, 1);
  now += 86_400_000;
  const ingot = click(await workshop(), '製作鍛造胚料');
  await interact(ingot);
  assert.equal(read().profile.materials, old.materials + 1);
  assert.equal(read().profile.life.stock.ore, 3);
  assert.equal(read().profile.life.stock.dust, 0);
  for (const action of ['pet-slime-invite', 'heart-enter', 'heart-fight', 'heart-defend', 'heart-attack']) assert.ok(apply(action).receipt);
  assert.equal(read().profile.expedition.health, 8);
  const bowl = click(await interact(input), '喝魚湯');
  card = await interact(bowl);
  assert.match(card.content, /喝了雲岸魚湯，回復 4 點生命/);
  const healed = read();
  assert.equal(healed.profile.expedition.health, 12);
  assert.equal(healed.profile.life.stock.stew, 0);
  assert.equal(healed.profile.life.stock.salve, 1);
  assert.match((await interact(bowl)).content, /已處理/);
  assert.deepEqual(read(), healed);
});

test('a fog catch from an old fishing save records and returns the lost float only once', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'duskbell-fishing-float-'));
  const file = join(directory, 'test.sqlite');
  let now = Date.parse('2026-12-26T12:00:00+08:00');
  let game = openGame(file, () => now);
  t.after(() => {
    game.close();
    rmSync(directory, { recursive: true });
  });
  completeTutorial(game);
  const read = () => game.read('42');
  while (fishingWeather(read().day) !== '河霧') now += 86_400_000;
  assert.match(game.apply('42', read().version, 'life-fish-mist', read().day).notice, /需要釣魚熟練度 200/);
  const { profile } = read();
  profile.life = { stock: { fish: 3 }, mastery: { fish: 200 } };
  game.close();
  const db = new DatabaseSync(file);
  db.prepare('UPDATE saves SET profile = ? WHERE player = ?').run(JSON.stringify(profile), '42');
  db.close();
  game = openGame(file, () => now);

  const interact = event => respond(event, app, scope, game);
  const control = (card, label) => card.components.flatMap(row => row.components).find(item => item.label?.startsWith(label));
  const click = (card, label) => {
    const item = control(card, label);
    assert.ok(item, label);
    return { ...button, customId: item.custom_id };
  };
  const press = (card, label) => interact(click(card, label));
  const life = await press(await interact(input), '生活');
  let card = await press(life, '魚種圖鑑');
  assert.match(card.content, /0\/25[\s\S]*今日釣況　河霧/);
  assert.equal(control(card, '到雨中蘆灣釣魚'), undefined);
  card = await press(card, '到霧中舊碼頭釣魚');
  card = await press(card, '到霧中舊碼頭釣魚');
  const third = click(card, '到霧中舊碼頭釣魚');
  card = await interact(third);
  assert.match(card.content, /3\/25[\s\S]*撈起船夫的紅線浮標/);
  assert.equal(read().profile.life.stock.fish, 6);
  const returnFloat = click(card, '交還紅線浮標');
  const returned = await interact(returnFloat);
  assert.match(returned.content, /紅線浮標已在 .* 交還船夫/);
  const settled = read();
  assert.equal(settled.profile.life.used, 3);
  assert.equal(settled.profile.balance, profile.balance);
  game.close();
  now += 86_400_000;
  game = openGame(file, () => now);
  const next = read();
  for (const event of [third, returnFloat]) assert.match((await interact(event)).content, /已處理/);
  assert.deepEqual(read(), next);
  assert.match(game.apply('42', next.version, 'life-fish-mist', settled.day).notice, /釣況已換日/);
  assert.equal(game.apply('42', next.version, 'life-fish-mist', next.day).receipt, undefined);
  assert.deepEqual(read(), next);
});

test('unsettled commissions can be withdrawn after 05:00 while preserving clues and the original cargo risk', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'duskbell-commission-withdrawal-'));
  const file = join(directory, 'test.sqlite');
  let now = Date.parse('2026-12-27T04:59:59.999+08:00');
  let game = openGame(file, () => now, () => 0);
  t.after(() => {
    game.close();
    rmSync(directory, { recursive: true });
  });
  completeTutorial(game);
  const read = () => game.read('42');
  const apply = (action, day = read().day) => game.apply('42', read().version, action, day);
  const interact = event => respond(event, app, scope, game);
  const control = (card, label) => card.components.flatMap(row => row.components).find(item => item.label?.startsWith(label));
  const click = (card, label) => {
    const item = control(card, label);
    assert.ok(item, label);
    return { ...button, customId: item.custom_id };
  };
  const press = (card, label) => interact(click(card, label));
  const cases = async () => {
    const home = await interact(input);
    return press(home, control(home, '繼續查案') ? '繼續查案' : '居民與案件');
  };
  const cargo = async () => press(await press(await cases(), '王冠上的蜂蜜'), '查看紙王冠補運');
  const purseWithdrawal = '免費放棄尋袋委託';
  const cargoWithdrawal = '免費交還原箱並放棄補運';
  for (const action of ['case-accept', 'case-witness', 'honey-cargo', 'honey-slip', 'cargo-depart-smuggle']) {
    assert.ok(apply(action).receipt, action);
  }
  const original = read();
  assert.equal(original.profile.theaterDelivery.willBeCaught, true);
  assert.equal(control(await cases(), purseWithdrawal), undefined);
  assert.equal(control(await cargo(), cargoWithdrawal), undefined);
  assert.equal(apply('case-withdraw').receipt, undefined);
  assert.equal(apply('cargo-withdraw').receipt, undefined);
  assert.deepEqual(read(), original);

  now++;
  game.close();
  game = openGame(file, () => now, () => assert.fail('withdrawing and reaccepting cargo must not redraw its risk'));
  const purse = click(await cases(), purseWithdrawal);
  const abandoned = await interact(purse);
  assert.match(abandoned.content, /再次接案可以沿用原本的查證紀錄/);
  assert.equal(apply('case-witness').receipt, undefined);
  const box = click(await cargo(), cargoWithdrawal);
  const returned = await interact(box);
  assert.match(returned.content, /原箱已交還葛魯/);
  const withdrawn = read();
  assert.deepEqual(withdrawn.profile, { ...original.profile,
    purseCase: { ...original.profile.purseCase, withdrawnDay: withdrawn.day },
    theaterDelivery: { ...original.profile.theaterDelivery, withdrawn: { day: withdrawn.day, returnedTo: '葛魯' } } });
  assert.equal(apply('cargo-deliver').receipt, undefined);
  for (const event of [purse, box]) assert.match((await interact(event)).content, /已處理/);
  assert.deepEqual(read(), withdrawn);

  const reopened = await press(await cases(), '接下尋袋委託');
  assert.match(reopened.content, /船夫的證詞/);
  assert.equal(read().profile.purseCase.withdrawnDay, undefined);
  assert.deepEqual(read().profile.purseCase.witness, original.profile.purseCase.witness);
  await press(await cargo(), '確認走私出發');
  assert.equal(read().profile.theaterDelivery.withdrawn, undefined);
  assert.equal(read().profile.theaterDelivery.willBeCaught, true);
});

test('private cards show the same weather as fishing and trade across the 05:00 rollover', async t => {
  let now = Date.parse('2026-12-27T04:59:59.999+08:00');
  const game = openGame(':memory:', () => now);
  t.after(() => game.close());
  completeTutorial(game);
  const read = () => game.read('42');
  const interact = event => respond(event, app, scope, game);
  const previousDay = read().day;
  assert.match((await interact(input)).content, new RegExp(`今日天氣 ${fishingWeather(previousDay)}`));
  now++;
  const today = read();
  const forecast = fishingWeather(today.day);
  assert.notEqual(forecast, fishingWeather(previousDay));
  for (const page of ['home', 'market', 'fishing']) {
    const card = renderCard('42', today, page);
    assert.match(card.content, new RegExp(`今日天氣 ${forecast}`));
  }
  assert.doesNotMatch(renderCard('42', today, 'share').content, /今日天氣/);
  assert.deepEqual(read(), today);
});

test('the home card links saved commissions and shows without displacing an active expedition', async t => {
  let now = Date.parse('2026-12-27T12:00:00+08:00');
  const game = openGame(':memory:', () => now, () => 0.5);
  t.after(() => game.close());
  completeTutorial(game);
  const read = () => game.read('42');
  const apply = action => {
    const result = game.apply('42', read().version, action, read().day);
    assert.ok(result.receipt, action);
    return result;
  };
  const interact = event => respond(event, app, scope, game);
  const controls = card => card.components.flatMap(row => row.components);
  const press = (card, label) => {
    const control = controls(card).find(item => item.label === label);
    assert.ok(control, label);
    return interact({ ...button, customId: control.custom_id });
  };
  assert.doesNotMatch((await interact(input)).content, /\*\*待續\*\*/);
  apply('show-enter');
  const seated = read();
  const programCard = await interact(input);
  assert.match(programCard.content, /\*\*待續\*\*　繼續今天的演出/);
  assert.match((await press(programCard, '繼續今天的演出')).content, /入席/);
  assert.deepEqual(read(), seated);
  now += 86_400_000;
  assert.doesNotMatch((await interact(input)).content, /繼續今天的演出/);
  apply('honey-boat');
  assert.match((await press(await interact(input), '繼續查劇院貨單')).content, /王冠上的蜂蜜/);
  apply('honey-slip');
  apply('honey-report');
  apply('ticket-order-accept-legal');
  now += 86_400_000;
  const accepted = read();
  const resume = await interact(input);
  assert.match(resume.content, /\*\*待續\*\*　繼續首演樣票委託/);
  assert.match((await press(resume, '繼續首演樣票委託')).content, /首演樣票委託/);
  assert.deepEqual(read(), accepted);
  apply('heart-enter');
  assert.doesNotMatch((await interact(input)).content, /繼續首演樣票委託/);
  apply('heart-retreat');
  apply('ticket-order-pickup');
  apply('ticket-order-deliver');
  assert.doesNotMatch((await interact(input)).content, /繼續首演樣票委託/);
});

test('share preview lists only selected public fields and does not include private card data', async t => {
  const game = openGame(':memory:', () => basePriceTime);
  t.after(() => game.close());
  completeTutorial(game);
  const read = () => game.read('42');
  const before = read();
  const interact = event => respond(event, app, scope, game);
  const controls = card => card.components.flatMap(row => row.components);
  const press = (card, label) => interact({ ...button, customId: controls(card).find(item => item.label === label).custom_id });
  const preview = await press(await press(await interact(input), '角色與背包'), '分享預覽');
  assert.match(preview.content, /旅人分享預覽/);
  assert.doesNotMatch(preview.content, /\d+ 銀|遊戲日|Lv\.|黑麥麵包|借書證/);
  assert.equal(preview.thumbnail, undefined);
  const menu = controls(preview).find(item => item.options);
  assert.equal(menu.max_values, menu.options.length);
  const select = values => ({ ...button, isButton: () => false, isStringSelectMenu: () => true, customId: menu.custom_id, values });
  const selected = await interact(select(['level', 'collection']));
  assert.match(selected.content, /角色等級　Lv\.\d+\n收藏進度　0\/80/);
  assert.doesNotMatch(selected.content, /旅人名稱　|佩戴稱號　|王冠進度　|正篇回憶　|\d+ 銀|遊戲日|收據/);
  assert.equal(await interact(select(['balance'])), undefined);
  assert.equal(await interact(select(['level', 'level'])), undefined);
  assert.equal(await interact({ ...select(['name']), user: { id: '84' } }), undefined);
  const empty = await interact(select([]));
  assert.doesNotMatch(empty.content, /Lv\.|收藏進度　/);
  assert.deepEqual(read(), before);
});

for (const [key, shop, goods, price, timestamp, story] of [
  ['ferry', '巡迴商人', { bread: 2, torch: 1 }, 9, '2026-12-26T04:59:59.999+08:00',
    ['life-fish', 'walk-quay-boot-0', 'walk-quay-parcel-0']],
  ['blue', '神祕商店', { torch: 3 }, 7, '2026-12-28T04:59:59.999+08:00', [
    'life-fish', 'note-line-0', 'heart-enter-club', 'heart-investigate', 'heart-observe', 'heart-door',
    'walk-quay-boot-0', 'walk-quay-parcel-0', 'walk-quay-mist-0', 'walk-quay-bottle-0', 'walk-quay-landing-0', 'walk-quay-dry-0'
  ]]
]) {
  test(`${key} supplies open after their town event and settle only once on a confirmed day`, async t => {
    const directory = mkdtempSync(join(tmpdir(), `duskbell-shop-${key}-`));
    const file = join(directory, 'test.sqlite');
    let now = Date.parse(timestamp);
    let game = openGame(file, () => now, () => 0.5);
    t.after(() => {
      game.close();
      rmSync(directory, { recursive: true });
    });
    const read = () => game.read('42');
    const interact = event => respond(event, app, scope, game);
    const control = (card, label) => card.components.flatMap(row => row.components).find(item => item.label?.startsWith(label));
    const click = (card, label) => {
      const item = control(card, label);
      assert.ok(item, label);
      return { ...button, customId: item.custom_id };
    };
    const market = async () => interact(click(await interact(input), '去市集'));
    completeTutorial(game);
    assert.equal(control(await market(), shop), undefined);
    assert.equal(game.apply('42', read().version, `shop-buy-${key}`, read().day).receipt, undefined);
    for (const action of story) assert.ok(game.apply('42', read().version, action).receipt, action);
    const shopCard = await interact(click(await market(), shop));
    assert.match(shopCard.content, new RegExp(`${shop}[\\s\\S]*共 ${price} 銀。每個開店日限購一組`));
    const purchase = click(shopCard, '買');
    assert.equal(await interact({ ...purchase, user: { id: '84' } }), undefined);
    const before = read();
    const bought = await interact(purchase);
    const after = read();
    assert.match(bought.content, /今天已買過這組補給/);
    const receipt = bought.content.match(/收據 #\d+/)?.[0];
    assert.ok(receipt);
    const inventory = Object.fromEntries(Object.entries(goods).map(([item, count]) => [item, before.profile[item] + count]));
    assert.deepEqual(after.profile, { ...before.profile, ...inventory,
      balance: before.profile.balance - price, eventShopOrders: { [key]: before.day } });
    assert.equal(game.apply('42', after.version, `shop-buy-${key}`, after.day).receipt, undefined);
    game.close();
    now++;
    game = openGame(file, () => now);
    const nextDay = read();
    assert.notEqual(nextDay.day, after.day);
    assert.equal((await interact(purchase)).content.match(/收據 #\d+/)?.[0], receipt);
    assert.deepEqual(read(), nextDay);
    assert.match(game.apply('42', nextDay.version, `shop-buy-${key}`, after.day).notice, /攤位已換日/);
    if (key === 'blue') assert.equal(control(await market(), shop), undefined);
    else assert.ok(control(await market(), shop));
    assert.deepEqual(read(), nextDay);
  });
}

test('the smith shows unlocked gear options and applies free fitting only once', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'duskbell-smith-'));
  const file = join(directory, 'test.sqlite');
  let game = openGame(file, () => basePriceTime);
  t.after(() => {
    game.close();
    rmSync(directory, { recursive: true });
  });
  completeTutorial(game);
  const read = () => game.read('42');
  const interact = event => respond(event, app, scope, game);
  const click = (card, label) => {
    const target = card.components.flatMap(row => row.components).find(item => item.label === label);
    assert.ok(target, label);
    return { ...button, customId: target.custom_id };
  };
  const market = await interact(click(await interact(input), '去市集'));
  const forge = await interact(click(market, '鐵匠鋪'));
  assert.match(forge.content, /鐵匠鋪[\s\S]*武器[\s\S]*銀匠短錘.*力量 \+2.*工坊探針.*感知 \+2/);
  assert.ok(!forge.components.flatMap(row => row.components).some(item => item.label === '換防具'));
  const before = read();
  assert.equal(game.apply('42', before.version, 'build-toggle-spade-forge').receipt, undefined);
  const fitting = click(forge, '換武器');
  const fitted = await interact(fitting);
  assert.match(fitted.content, /鐵匠鋪[\s\S]*收據 #\d+/);
  const armed = read();
  assert.deepEqual(armed.profile, { ...before.profile, gear: { heart: 'battle' } });
  game.close();
  game = openGame(file, () => basePriceTime);
  const replay = await interact(fitting);
  assert.match(replay.content, /已處理/);
  assert.deepEqual(read(), armed);
  const explored = await interact(click(replay, '穿上探索裝'));
  assert.match(explored.content, /鐵匠鋪[\s\S]*武器.*工坊探針/);
  assert.deepEqual(read().profile, { ...before.profile, gear: { heart: 'travel' } });
});

test('the antiquarian appraises only owned relics, including a legacy crown, without changing inventory', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'duskbell-antiquarian-'));
  const file = join(directory, 'test.sqlite');
  let game = openGame(file, () => basePriceTime);
  t.after(() => {
    game.close();
    rmSync(directory, { recursive: true });
  });
  completeTutorial(game);
  const read = () => game.read('42');
  const interact = event => respond(event, app, scope, game);
  const { profile } = read();
  profile.catalog.push('紅心王冠');
  profile.relics = { diamond: { counts: { 6: 2 } } };
  game.close();
  const db = new DatabaseSync(file);
  db.prepare('UPDATE saves SET profile = ? WHERE player = ?').run(JSON.stringify(profile), '42');
  db.close();
  game = openGame(file, () => basePriceTime);
  const before = read();
  const controls = card => card.components.flatMap(row => row.components);
  const press = (card, label) => interact({ ...button, customId: controls(card).find(item => item.label === label).custom_id });
  const market = await press(await interact(input), '去市集');
  const shop = await press(market, '古物商');
  const select = (card, value) => ({ ...button, isButton: () => false, isStringSelectMenu: () => true,
    customId: controls(card).find(item => item.options).custom_id, values: [value] });
  assert.deepEqual(controls(shop).find(item => item.options).options.map(option => option.value), ['20']);
  const crown = select(shop, '20');
  assert.match((await interact(crown)).content, /紅心王冠.*傳說.*紅心王陵[\s\S]*持有 1 件/);
  assert.equal(await interact({ ...crown, user: { id: '84' } }), undefined);
  const diamond = await press(shop, '方塊');
  assert.deepEqual(controls(diamond).find(item => item.options).options.map(option => option.value), ['6']);
  const bookmark = select(diamond, '6');
  assert.match((await interact(bookmark)).content, /蝶翼書籤.*精良.*方塊王陵[\s\S]*持有 2 件/);
  assert.doesNotMatch((await interact(select(diamond, '19'))).content, /最後一枚封蠟|持有 .* 件/);
  assert.match((await press(shop, '梅花')).content, /沒有這座王陵的收藏可供鑑定/);
  game.close();
  game = openGame(file, () => basePriceTime);
  assert.match((await interact(bookmark)).content, /持有 2 件/);
  assert.deepEqual(read(), before);
});

test('departure loadouts keep the selected tomb and charge only on a fresh departure confirmation', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'duskbell-departure-loadout-'));
  const file = join(directory, 'test.sqlite');
  let now = Date.parse('2026-12-27T04:59:59.999+08:00');
  let draws = 0;
  const random = () => { draws++; return 0.5; };
  let game = openGame(file, () => now, random);
  t.after(() => {
    game.close();
    rmSync(directory, { recursive: true });
  });
  completeTutorial(game);
  const read = () => game.read('42');
  const interact = event => respond(event, app, scope, game);
  const control = (card, label) => card.components.flatMap(row => row.components).find(item => item.label?.startsWith(label));
  const click = (card, label) => {
    const item = control(card, label);
    assert.ok(item, label);
    return { ...button, customId: item.custom_id };
  };
  const press = (card, label) => interact(click(card, label));
  for (let i = 0; i < 2; i++) assert.ok(game.apply('42', read().version, 'build-add-strength').receipt);
  assert.equal(read().profile.gear, undefined);

  const hub = await press(await interact(input), '四王遺夢');
  const preview = await press(hub, '探索方塊王陵');
  const before = read();
  const targetDraws = draws;
  const oldDeparture = click(preview, '確認再入陵');
  const wearBattle = click(preview, '穿上戰鬥裝');
  assert.equal(await interact({ ...wearBattle, user: { id: '84' } }), undefined);
  assert.deepEqual(read(), before);

  const armed = await interact(wearBattle);
  assert.match(armed.content, /探索方塊王陵[\s\S]*出發準備　攻擊 \+1/);
  assert.equal(control(armed, '穿上戰鬥裝'), undefined);
  const battle = read();
  assert.deepEqual(battle.profile, { ...before.profile, gear: { heart: 'battle' } });
  assert.equal(draws, targetDraws);
  assert.match((await interact(oldDeparture)).content, /進度已更新[\s\S]*探索方塊王陵|探索方塊王陵[\s\S]*進度已更新/);
  assert.deepEqual(read(), battle);

  const prepared = await press(armed, '穿上探索裝');
  assert.match(prepared.content, /探索方塊王陵[\s\S]*出發準備　攻擊 \+0/);
  const traveling = read();
  assert.deepEqual(traveling.profile, { ...before.profile, gear: { heart: 'travel' } });
  game.close();
  now++;
  game = openGame(file, () => now, random);
  const nextDay = read();
  assert.notEqual(nextDay.day, traveling.day);
  const replay = await interact(wearBattle);
  assert.match(replay.content, /已處理/);
  assert.match(replay.content, /探索方塊王陵[\s\S]*出發準備　攻擊 \+0/);
  assert.deepEqual(read(), nextDay);
  assert.equal(draws, targetDraws);

  const ready = await press(replay, '穿上戰鬥裝');
  const arrived = await press(ready, '確認再入陵');
  const departure = read();
  assert.equal(departure.profile.expedition.court, 'diamond');
  assert.equal(departure.profile.expedition.bonuses.power, 1);
  assert.equal(departure.profile.balance, before.profile.balance - departure.tariff.entry);
  assert.deepEqual(departure.profile.trips, { day: departure.day, count: 1 });
  assert.equal(game.apply('42', departure.version, 'build-wear-travel-visit-diamond').receipt, undefined);
  assert.deepEqual(read(), departure);
  assert.ok(control(arrived, '和平調查'));
});

test('an old traveler can choose professions from completed records and replay recommendations safely', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'duskbell-professions-'));
  const file = join(directory, 'test.sqlite');
  let now = Date.parse('2026-12-27T12:00:00+08:00');
  let game = openGame(file, () => now, () => 0);
  t.after(() => {
    game.close();
    rmSync(directory, { recursive: true });
  });
  completeTutorial(game);
  const read = () => game.read('42');
  const apply = action => game.apply('42', read().version, action, read().day);
  const interact = event => respond(event, app, scope, game);
  const controls = card => card.components.flatMap(row => row.components);
  const click = (card, label) => {
    const control = controls(card).find(item => item.label === label || item.label?.startsWith(`${label} ·`));
    assert.ok(control, label);
    return { ...button, customId: control.custom_id };
  };
  const press = (card, label) => interact(click(card, label));
  const menu = (card, action) => controls(card).find(item => item.options && item.custom_id.endsWith(`:${action}`));
  const select = (card, action, value) => {
    const target = menu(card, action);
    assert.ok(target, action);
    return { ...button, isButton: () => false, isStringSelectMenu: () => true, customId: target.custom_id, values: [value] };
  };
  const build = async () => press(await press(await interact(input), '角色與背包'), '配點與裝備');

  now += 86_400_000;
  for (const action of ['case-accept', 'case-witness', 'case-evidence']) assert.ok(apply(action).receipt);
  let card = await press(await build(), '職業手帳');
  assert.match(card.content, /偵探 · 待完成/);
  assert.equal(menu(card, 'profession'), undefined);
  assert.equal(apply('build-profession-detective').receipt, undefined);
  const report = apply('case-report');
  assert.ok(report.receipt);
  assert.equal(report.profile.profession, undefined);
  for (const action of ['life-gather', 'life-fish']) assert.ok(apply(action).receipt);
  assert.equal(apply('build-profession-artisan').receipt, undefined);
  assert.ok(apply('life-craft').receipt);
  const oldSave = read();
  assert.equal(oldSave.profile.profession, undefined);

  game.close();
  game = openGame(file, () => now, () => 0);
  assert.deepEqual(read(), oldSave);
  card = await press(await build(), '屬性說明');
  assert.match(card.content, /感知 10[\s\S]*合計達 24[\s\S]*魅力 10[\s\S]*合計達 28/);
  card = await press(card, '配點與裝備');
  assert.equal(menu(card, 'allocate').options.length, 8);
  assert.match(menu(card, 'allocate').options.find(option => option.value === 'intellect').description, /調查提示/);
  card = await interact(select(card, 'allocate', 'strength'));
  card = await press(card, '穿上探索裝');
  const beforeChoice = read();
  card = await press(card, '職業手帳');
  assert.deepEqual(menu(card, 'profession').options.map(option => option.value), ['detective', 'artisan']);
  const chooseDetective = select(card, 'profession', 'detective');
  assert.equal(await interact({ ...chooseDetective, user: { id: '84' } }), undefined);
  card = await interact(chooseDetective);
  assert.match(card.content, /目前身分　偵探/);
  const chosen = read();
  assert.deepEqual(chosen.profile, { ...beforeChoice.profile, profession: 'detective' });

  const recommendation = click(card, '推薦配點 · 偵探');
  card = await interact(recommendation);
  const allocated = read();
  assert.equal(character(allocated.profile).free, 0);
  assert.equal(allocated.profile.attributes.strength, 1);
  assert.ok(allocated.profile.attributes.sense > 0);
  assert.equal(allocated.profile.experience, chosen.profile.experience);
  assert.deepEqual(allocated.profile.gear, chosen.profile.gear);
  game.close();
  now += 86_400_000;
  game = openGame(file, () => now, () => 0);
  assert.match((await interact(recommendation)).content, /已處理/);
  assert.equal(read().version, allocated.version);
  assert.deepEqual(read().profile, allocated.profile);

  card = await press(await build(), '職業手帳');
  card = await interact(select(card, 'profession', 'artisan'));
  assert.match(card.content, /目前身分　生活職人/);
  const switched = read();
  assert.match((await interact(chooseDetective)).content, /已處理/);
  assert.deepEqual(read(), switched);
  assert.deepEqual(switched.profile.attributes, allocated.profile.attributes);
  card = await press(await interact(input), '再探紅心王陵');
  card = await press(card, '確認再入陵');
  card = await press(await press(card, '和平調查'), '觀察停擺順序');
  await press(card, '等第三聲喀噠，推開維修門');
  assert.equal(read().profile.expedition.result, 'success');
  assert.equal(read().profile.expedition.observed, true);
  assert.equal(read().profile.profession, 'artisan');
});

test('profession responses respect saved experience and scene, and replay only once after 05:00', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'duskbell-profession-responses-'));
  const file = join(directory, 'test.sqlite');
  let now = Date.parse('2026-12-28T04:59:59.999+08:00');
  let game = openGame(file, () => now);
  t.after(() => {
    game.close();
    rmSync(directory, { recursive: true });
  });

  const scenarios = [
    { player: '42', profession: 'detective', proof: { purseCase: { closedDay: '2026-12-26' } }, court: 'heart',
      action: 'heart-deduce', regular: 'heart-observe', result: /偵探筆記.*趁它剛抬手就推門/ },
    { player: '43', profession: 'merchant', proof: { exchange: { date: '2026-12-26' } }, court: 'spade',
      action: 'heart-audit-invitation', regular: 'heart-observe', result: /名冊覆核.*第十三席是後補的/ },
    { player: '44', profession: 'artisan', proof: { life: { mastery: { gather: 25, fish: 25, craft: 25 } } }, court: 'club',
      action: 'heart-rig-tether', regular: 'heart-tether', wave: 2, round: 3, result: /活結扣住石樁/ },
    { player: '45', profession: 'guardian', proof: { battleRecord: { departures: 2, deaths: 0, bossWins: { heart: '2026-12-26' } } },
      court: 'spade', action: 'heart-guard-counter', regular: 'heart-defend', wave: 0, round: 1, result: /護住要害.*反擊/ }
  ];
  const oldSaves = new Map();
  for (const scenario of scenarios) {
    const { player, profession, proof, court, wave, round } = scenario;
    completeTutorial(game, player);
    const { profile, day, tariff } = game.read(player);
    const traveler = { ...profile, ...proof, profession,
      ...(profession === 'merchant' && { courts: { spade: { research: 5 } } }) };
    const entry = court === 'heart' ? 'heart-enter' : `heart-enter-${court}`;
    const paid = advanceRedHeart(traveler, entry, day, tariff, () => 0.86).profile;
    const legacy = advanceRedHeart(paid, wave === undefined ? 'heart-investigate' : 'heart-fight', day).profile;
    if (wave !== undefined) {
      legacy.expedition.battle.wave = wave;
      legacy.expedition.enemyHealth = legacy.expedition.battle.waves[wave].health;
      legacy.expedition.round = round;
    }
    assert.equal(legacy.expedition.professionResponse, undefined);
    oldSaves.set(player, legacy);
  }

  game.close();
  const db = new DatabaseSync(file);
  const save = db.prepare('UPDATE saves SET profile = ? WHERE player = ?');
  for (const [player, profile] of oldSaves) save.run(JSON.stringify(profile), player);
  db.close();
  const reopen = () => openGame(file, () => now, () => assert.fail('A resumed trip must not draw again'));
  game = reopen();

  const control = (card, action) => card.components.flatMap(row => row.components)
    .find(item => item.custom_id?.endsWith(`:${action}`));
  const savedActions = [];
  for (const { player, profession, proof, action, regular, wave, result } of scenarios) {
    const interact = event => respond({ ...event, user: { id: player } }, app, scope, game);
    const before = game.read(player);
    assert.deepEqual(before.profile.expedition, oldSaves.get(player).expedition);
    assert.equal(before.profile.profession, profession);
    const { expedition } = before.profile;
    const rejects = profile => {
      assert.equal(control(renderCard(player, { ...before, profile }), action), undefined);
      assert.equal(advanceRedHeart(profile, action, before.day), null);
    };
    const locked = { ...before.profile };
    for (const key of Object.keys(proof)) delete locked[key];
    rejects(locked);
    rejects({ ...before.profile, profession: undefined });
    rejects({ ...before.profile, expedition: { ...expedition, phase: 'approach' } });
    if (wave === undefined) rejects({ ...before.profile, expedition: { ...expedition, observed: true } });
    else rejects({ ...before.profile, expedition: { ...expedition, round: 2 } });
    if (profession === 'merchant') rejects({ ...before.profile, expedition: { ...expedition, act: 1 } });
    if (profession === 'guardian') {
      const battle = { ...drawCourtBattle('diamond', () => 0.86), wave: 2 };
      const reflecting = { ...expedition, court: 'diamond', battle };
      assert.equal(combatTurn(reflecting).reflectsAttack, true);
      rejects({ ...before.profile, expedition: reflecting });
    }

    const card = await interact(input);
    assert.ok(control(card, regular));
    const option = control(card, action);
    assert.ok(option);
    const press = { ...button, customId: option.custom_id };
    assert.equal(await respond({ ...press, user: { id: '99' } }, app, scope, game), undefined);
    const played = await interact(press);
    assert.match(played.content, result);
    assert.equal(control(played, action), undefined);
    const after = game.read(player);
    assert.equal(after.version, before.version + 1);
    assert.equal(after.profile.expedition.professionResponse, action);
    assert.deepEqual(after.profile, { ...before.profile, expedition: after.profile.expedition });
    if (wave === undefined) {
      assert.equal(after.profile.expedition.observed, true);
      assert.ok(control(played, 'heart-door'));
      assert.ok(control(played, 'heart-wrong'));
      assert.equal(expedition.bonuses.negotiate, false);
      assert.equal(expedition.bonuses.hint, false);
    } else {
      const turn = combatTurn(expedition);
      const run = after.profile.expedition;
      assert.equal(run.round, expedition.round + 1);
      assert.equal(run.enemyHealth, expedition.enemyHealth - turn.attack);
      assert.equal(run.health, expedition.health - turn.guarded);
      if (profession === 'artisan') {
        assert.equal(run.tethered, true);
        assert.equal(combatTurn(run).damage, 0);
        assert.match(played.content, /繫好的纜繩可抵消/);
      }
      rejects({ ...after.profile, expedition: { ...expedition, professionResponse: action } });
    }
    savedActions.push({ player, press, after, before, action, wave });
  }

  game.close();
  now++;
  game = reopen();
  for (const { player, press, after, before, action, wave } of savedActions) {
    const reply = await respond({ ...press, user: { id: player } }, app, scope, game);
    assert.match(reply.content, /已處理/);
    const current = game.read(player);
    assert.notEqual(current.day, before.day);
    assert.equal(current.version, after.version);
    assert.deepEqual(current.profile, after.profile);
    assert.equal(game.apply(player, current.version, action).receipt, undefined);
    if (wave === undefined) {
      const clear = game.apply(player, current.version, 'heart-door');
      assert.equal(clear.profile.expedition.result, 'success');
      assert.equal(clear.profile.materials, current.profile.materials + 2);
      assert.equal(game.apply(player, current.version, 'heart-door').receipt.id, clear.receipt.id);
      assert.deepEqual(game.read(player).profile, clear.profile);
    }
  }
});

test('all twenty field notes gate their choices, preserve the selected text and do not consume supplies', () => {
  const empty = { stage: 'complete' };
  const profile = { ...empty, life: { mastery: { gather: 1000, fish: 1000, craft: 1000 } } };
  assert.equal(Object.keys(notes).length, 20);
  for (const [id, [, , , , ...routes]] of Object.entries(notes)) {
    assert.equal(fieldScene(empty, id).actions.length, 0);
    assert.equal(answerNote(empty, `note-${id}-0`), null);
    const card = fieldScene(profile, id);
    assert.equal(card.actions.length, 2);
    for (const [i, [action]] of card.actions.entries()) {
      const saved = answerNote(profile, action).profile;
      assert.ok(fieldScene(saved, id).lines.includes(routes[i][1]));
      assert.deepEqual(saved.life, profile.life);
      assert.equal(answerNote(saved, card.actions[1 - i][0]), null);
      assert.equal(fieldScene(saved, id).actions.length, 0);
    }
  }
});

test('field notes, salves and equipment work from the card, including retries and expired controls', async t => {
  const game = openGame(':memory:', () => basePriceTime, () => 0);
  t.after(() => game.close());
  completeTutorial(game);
  const read = () => game.read('42');
  const interact = event => respond(event, app, scope, game);
  const find = (card, label) => card.components.flatMap(r => r.components).find(c => c.label === label);
  const press = (card, label) => interact({ ...button, customId: find(card, label).custom_id });
  const select = (card, value) => interact({ ...button, isButton: () => false, isStringSelectMenu: () => true,
    customId: card.components.flatMap(r => r.components).find(c => c.options).custom_id, values: [value] });
  let card = await press(await interact(input), '生活');
  card = await press(await press(card, '採集鐘樓藥草'), '製作旅行藥膏');
  const journal = await press(card, '生活手記');
  const jar = await select(journal, 'jar');
  assert.equal(await select(journal, 'stars'), undefined);
  const saved = await press(jar, '留下爪印');
  assert.match(saved.content, /工坊/);
  await press(jar, '替牠擦腳');
  assert.equal(read().profile.notes.jar, 0);
  assert.equal(read().profile.life.used, 2);
  const setup = await press(await press(await interact(input), '角色與背包'), '配點與裝備');
  await select(setup, 'strength');
  await select(setup, 'luck');
  assert.deepEqual(read().profile.attributes, { strength: 1 });
  const equip = await press(await press(await interact(input), '角色與背包'), '配點與裝備');
  card = await press(equip, '穿上戰鬥裝');
  assert.match(card.content, /銀匠短錘/);
  card = await press(card, '推薦配點 · 戰鬥');
  assert.match(card.content, /可分配 0 點/);
  card = await press(await interact(input), '再探紅心王陵');
  card = await press(await press(card, '確認再入陵 · 6 銀'), '回合戰鬥');
  const startingHealth = read().profile.expedition.health;
  assert.equal(startingHealth, 13);
  assert.equal(game.apply('42', read().version, 'heart-salve').receipt, undefined);
  card = await press(await press(card, '攻擊'), '攻擊');
  const healed = await press(card, '抹藥膏 · 最多回復 8（剩 1）');
  assert.match(healed.content, /回復 8 點生命/);
  await press(card, '抹藥膏 · 最多回復 8（剩 1）');
  assert.equal(read().profile.life.stock.salve, 0);
  assert.equal(read().profile.expedition.round, 3);
  assert.equal(read().profile.expedition.health, startingHealth);
});

test('private town card connects three life jobs to the produce market and receipts', async t => {
  const game = openGame(':memory:', () => basePriceTime);
  t.after(() => game.close());
  completeTutorial(game);
  const interact = i => respond(i, app, scope, game);
  const findButton = (card, label) => card.components.flatMap(row => row.components)
    .find(component => component.label === label);
  const press = (card, label) => interact({ ...button, customId: findButton(card, label).custom_id });

  const home = await interact(input);
  assert.equal(home.flags, MessageFlags.Ephemeral);
  let card = await press(home, '生活');
  assert.match(card.content, /今日生活剩 3\/3 次/);
  assert.equal(findButton(card, '製作旅行藥膏').disabled, true);
  card = await press(card, '採集鐘樓藥草');
  assert.equal(findButton(card, '製作旅行藥膏').disabled, false);
  card = await press(card, '到雲海岸邊釣魚');
  card = await press(card, '製作旅行藥膏');
  assert.match(card.content, /今日生活剩 0\/3 次/);
  assert.match(card.content, /鐘樓藥草 ×0.*雲岸小魚 ×1.*旅行藥膏 ×1/);
  assert.match(card.content, /採集 25.*釣魚 25.*製作 25/);
  assert.equal(findButton(card, '採集鐘樓藥草'), undefined);

  card = await press(card, '去市集');
  card = await press(card, '賣生活產物');
  assert.match(card.content, /雲岸小魚 ×1.*14 銀／尾/);
  const posted = card;
  card = await press(posted, '賣旅行藥膏 1 份 · +28 銀');
  assert.match(card.content, /202 銀/);
  const replayed = await press(posted, '賣旅行藥膏 1 份 · +28 銀');
  assert.match(replayed.content, /這個動作已處理/);
  assert.equal(card.content.match(/收據 #\d+/)[0], replayed.content.match(/收據 #\d+/)[0]);
  card = await press(card, '賣雲岸小魚 1 尾 · +14 銀');
  assert.match(card.content, /216 銀/);
  card = await press(card, '去生活');
  assert.match(card.content, /今日生活剩 0\/3 次/);
  assert.equal(game.receipts('42')[0].silver, 14);
});

test('an old private quote refreshes at 05:00 before the sale and shows the cottage saving goal', async t => {
  let now = Date.parse('2026-12-27T04:59:59.999+08:00');
  const game = openGame(':memory:', () => now);
  t.after(() => game.close());
  completeTutorial(game);
  const interact = i => respond(i, app, scope, game);
  const findButton = (card, label) => card.components.flatMap(row => row.components)
    .find(component => component.label === label);
  const press = (card, label) => interact({ ...button, customId: findButton(card, label).custom_id });

  const posted = await press(await interact(input), '去市集');
  assert.match(posted.content, /普通材料收購 18 銀／份/);
  assert.match(findButton(posted, '全賣 2 份 · +36 銀').custom_id, /:market-sell-material-2-18:2026-12-26$/);
  now += 1;
  const refresh = await press(posted, '全賣 2 份 · +36 銀');
  assert.match(refresh.content, /請確認下方的新價格/);
  assert.match(refresh.content, /174 銀/);
  assert.match(refresh.content, /普通材料收購 10 銀／份/);
  assert.match(refresh.content, /普通材料 ×2/);
  const sold = await press(refresh, '全賣 2 份 · +20 銀');
  assert.match(sold.content, /194 銀/);
  const housing = await press(sold, '住宅');
  assert.match(housing.content, /目前住處　旅館（免費）/);
  assert.match(housing.content, /升級為溫馨小屋需 1,000 銀/);
  assert.match(housing.content, /還差 806 銀/);
  assert.equal(findButton(housing, '確認入住溫馨小屋 · 1,000 銀'), undefined);
});

test('deep work previews a full same-day batch, expires at 05:00 and settles one replayable sale', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'duskbell-deep-work-'));
  const file = join(directory, 'test.sqlite');
  let now = Date.parse('2026-12-27T04:59:59.999+08:00');
  let game = openGame(file, () => now, () => 0.5);
  t.after(() => {
    game.close();
    rmSync(directory, { recursive: true });
  });
  completeTutorial(game);
  completeTutorial(game, '43');
  const read = () => game.read('42');
  const apply = action => {
    const result = game.apply('42', read().version, action, read().day);
    assert.ok(result.receipt, action);
    return result;
  };
  const interact = event => respond(event, app, scope, game);
  const control = (card, label) => card.components.flatMap(row => row.components).find(item => item.label?.startsWith(label));
  const click = (card, label) => {
    const item = control(card, label);
    assert.ok(item, label);
    return { ...button, customId: item.custom_id };
  };
  const life = async () => interact(click(await interact(input), '生活'));
  const view = '查看整批出售';
  const confirm = '確認整批出售';
  apply('life-gather');
  apply('life-fish');
  assert.equal(control(await life(), view), undefined);
  apply('life-fish');
  let card = await interact(click(await life(), view));
  assert.match(card.content, /增加 30%/);
  assert.match(card.content, /今天的王陵趟次將用完.*明早 05:00 可再追查心願/);
  const expired = click(card, confirm);
  const old = read();
  game.close();
  now++;
  game = openGame(file, () => now, () => 0.5);
  assert.match((await interact(expired)).content, /確認卡已跨日/);
  assert.deepEqual(read().profile, old.profile);
  assert.equal(control(await life(), view), undefined);

  for (const action of ['life-gather', 'life-fish', 'life-craft']) apply(action);
  const before = read();
  card = await interact(click(await life(), view));
  const total = Math.round((before.quote.herbs + before.quote.fish + before.quote.salve) * 1.3);
  assert.match(card.content, /今天還有 1 趟可出發，可以繼續追查心願/);
  assert.match(card.content, /取得角色經驗 18，計入 1 次經濟進度/);
  assert.match(card.content, new RegExp(`實收 \\*\\*${total} 銀\\*\\*`));
  const regular = await interact(click(card, '返回一般出售'));
  assert.ok(control(regular, '賣雲岸小魚 1 尾'));
  assert.deepEqual(read(), before);
  const confirmEvent = click(card, confirm);
  assert.equal(await interact({ ...confirmEvent, user: { id: '43' } }), undefined);
  const result = await interact(confirmEvent);
  assert.match(result.content, /深度作業整批出售/);
  const settled = read();
  assert.equal(settled.profile.balance, before.profile.balance + total);
  assert.equal(settled.profile.experience, before.profile.experience + 18);
  assert.deepEqual(settled.profile.life, { ...before.profile.life, stock: { herbs: 0, fish: 2, salve: 0 } });
  assert.deepEqual(settled.profile.trips, { day: settled.day, count: 1 });
  for (const key of ['materials', 'research', 'catalog', 'relics', 'successfulTrips', 'battleRecord', 'gear', 'firstVisits', 'mirrorWins', 'expedition']) {
    assert.deepEqual(settled.profile[key], before.profile[key], key);
  }
  assert.equal(control(await life(), view), undefined);
  game.close();
  now += 86_400_000;
  game = openGame(file, () => now, () => 0.5);
  const later = read();
  assert.match((await interact(confirmEvent)).content, /已處理/);
  assert.deepEqual(read(), later);
  assert.equal(game.receipts('42').filter(row => row.label.startsWith('深度作業')).length, 1);
  const sold = apply('life-sell-fish-all');
  assert.equal(sold.receipt.silver, 2 * later.quote.fish);
});

test('custom market quantities require a current price and produce one receipt for the selected amount', async t => {
  let now = Date.parse('2026-12-27T04:59:59.999+08:00');
  const game = openGame(':memory:', () => now, () => 0.5);
  t.after(() => game.close());
  completeTutorial(game);
  const read = () => game.read('42');
  const apply = action => game.apply('42', read().version, action, read().day);
  for (const action of ['heart-enter', 'heart-investigate', 'heart-observe', 'heart-door', 'life-gather', 'life-gather', 'life-gather']) {
    assert.ok(apply(action).receipt, action);
  }
  const interact = event => respond(event, app, scope, game);
  const click = (card, label) => {
    const control = card.components.flatMap(row => row.components).find(item => item.label?.startsWith(label));
    assert.ok(control, label);
    return { ...button, customId: control.custom_id };
  };
  const press = (card, label) => interact(click(card, label));
  const market = async () => press(await interact(input), '去市集');
  const submit = (modal, amount) => ({ ...button, customId: modal.custom_id, isButton: () => false,
    isModalSubmit: () => true, isFromMessage: () => true, fields: { getTextInputValue: () => amount } });
  const before = read();
  assert.equal(before.profile.materials, 4);
  const first = await press(await market(), '選擇材料數量');
  assert.match(first.title, /出售普通材料/);
  assert.match((await interact(submit(first, '5'))).content, /可出售範圍內的整數/);
  const oldReview = await interact(submit(first, '2'));
  assert.match(oldReview.content, /2 份 · 18 銀／份[\s\S]*實收 36 銀/);
  assert.deepEqual(read(), before);
  now++;
  const reset = read();
  assert.match((await press(oldReview, '確認出售')).content, /請確認下方的新價格/);
  assert.deepEqual(read(), reset);

  const fresh = await press(await market(), '選擇材料數量');
  const review = await interact(submit(fresh, '2'));
  assert.match(review.content, /2 份 · 10 銀／份[\s\S]*實收 20 銀/);
  const confirm = click(review, '確認出售');
  const sold = await interact(confirm);
  const settled = read();
  assert.equal(settled.profile.materials, 2);
  assert.equal(settled.profile.balance, before.profile.balance + 20);
  assert.equal((await interact(confirm)).content.match(/收據 #\d+/)?.[0], sold.content.match(/收據 #\d+/)?.[0]);
  assert.deepEqual(read(), settled);
  assert.equal(apply('market-sell-material-1-99').receipt, undefined);
  assert.deepEqual(read(), settled);

  const produce = await press(await market(), '賣生活產物');
  const herbs = await press(produce, '選擇鐘樓藥草數量');
  const herbReview = await interact(submit(herbs, '2'));
  await press(herbReview, '確認出售');
  assert.equal(read().profile.life.stock.herbs, 1);
  assert.equal(read().profile.balance, settled.profile.balance + 2 * settled.quote.herbs);

  let changed = read();
  for (let i = 0; i < 365 && previousMarketQuote(changed.day, changed.tariff).material === changed.quote.material; i++) {
    now += 86_400_000;
    changed = read();
  }
  assert.notEqual(previousMarketQuote(changed.day, changed.tariff).material, changed.quote.material);
  const legacyButton = { ...button, customId: `duskbell:v2:42:${changed.version}:sell-one:${changed.day}` };
  assert.match((await interact(legacyButton)).content, /請確認下方的新價格/);
  assert.deepEqual(read(), changed);
});

test('a private street walk remembers the first response across 05:00, replay and SQLite reopen', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'town-walk-'));
  const file = join(directory, 'test.sqlite');
  let now = Date.parse('2026-12-27T04:59:59.999+08:00');
  let game = openGame(file, () => now);
  t.after(() => {
    game.close();
    rmSync(directory, { recursive: true });
  });
  completeTutorial(game);
  completeTutorial(game, '84');
  const read = () => game.read('42');
  const interact = i => respond(i, app, scope, game);
  const controls = card => card.components.flatMap(row => row.components);
  const click = (card, label) => ({ ...button, customId: controls(card).find(item => item.label === label).custom_id });
  const press = (card, label) => interact(click(card, label));
  const open = async () => press(await press(await interact(input), '居民與案件'), '到鎮上散步');
  const before = read();
  const card = await open();
  assert.equal(read().version, before.version);
  const answer = click(card, '替牠扶好粉筆');
  assert.equal(await interact({ ...answer, user: { id: '84' } }), undefined);
  const result = await interact(answer);
  assert.match(result.content, /耳尖畫了一道線/);
  assert.match((await interact(answer)).content, /已處理/);
  assert.match((await press(card, '蹲下來比一比')).content, /進度已更新/);
  game.close();
  now++;
  game = openGame(file, () => now);
  const next = await open();
  assert.match(next.content, /「沒踮腳」底下/);
  const replay = { ...input, isChatInputCommand: () => false, isStringSelectMenu: () => true,
    customId: controls(next).find(item => item.options).custom_id, values: ['chalk'] };
  assert.equal(await interact({ ...replay, values: ['boot'] }), undefined);
  const remembered = await interact(replay);
  assert.match(remembered.content, /耳尖畫了一道線/);
  assert.match((await press(remembered, '沿街走走')).content, /鬆掉的那一級/);
  assert.match((await press(next, '渡口 · 新')).content, /左腳先上岸/);
  assert.deepEqual(read().profile, { ...before.profile, walks: { chalk: 0 } });
  assert.deepEqual(game.read('84').profile, before.profile);
  assert.equal(read().version, before.version + 1);
});

test('the theatre waybill and purse case share checks and payment but keep evidence separate', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'honey-'));
  const file = join(directory, 'test.sqlite');
  let now = Date.parse('2026-12-27T04:59:59.999+08:00');
  let game = openGame(file, () => now);
  t.after(() => {
    game.close();
    rmSync(directory, { recursive: true });
  });
  completeTutorial(game);
  completeTutorial(game, '84');
  const interact = i => respond(i, app, scope, game);
  const press = (card, label) => interact({ ...button, customId:
    card.components.flatMap(row => row.components).find(item => item.label === label).custom_id });
  const read = () => game.read('42');
  const act = action => game.apply('42', read().version, action);
  for (const step of ['report', 'return', 'hide', 'net']) assert.equal(act(`honey-${step}`).receipt, undefined);
  const rumor = await press(await press(await interact(input), '居民與案件'), '王冠上的蜂蜜');
  assert.doesNotMatch(rumor.content, /紙王冠|抄寫員|呱呱/);
  const witness = await press(rumor, '問昨晚送貨的船夫 · 查證 1 次');
  assert.match(witness.content, /證詞.*天亮/);
  act('case-accept');
  act('case-witness');
  assert.match(act('honey-slip').notice, /額度已用完/);
  assert.equal(read().profile.honey.slip, undefined);
  now++;
  const market = await press(await interact(input), '去市集');
  const proof = await press(await press(market, '劇院貨單'), '向市集調閱原單 · 查證 1 次');
  assert.match(proof.content, /物證.*紙王冠一百頂/);
  assert.equal(read().profile.purseCase.evidence, undefined);
  const hidden = await press(proof, '先收起副本');
  assert.match(hidden.content, /說明副本的下落/);
  assert.equal(act('honey-report').receipt, undefined);
  assert.equal(read().profile.balance, 174);
  game.close();
  game = openGame(file, () => now);
  const resumed = await press(await press(await interact(input), '繼續查案'), '王冠上的蜂蜜');
  const ready = await press(resumed, '陪他送回副本');
  const result = await press(ready, '更正貨單並交差 · +30 銀');
  assert.match(result.content, /領銜主演「呱呱」/);
  assert.match((await press(ready, '更正貨單並交差 · +30 銀')).content, /已處理/);
  act('case-evidence');
  assert.match(act('case-report').notice, /額度已用完/);
  assert.equal(read().profile.balance, 204);
  assert.equal(game.read('84').profile.honey, undefined);
  const seated = await press(await press(result, '愚者之夜'), '入席');
  assert.match(seated.content, /你捏著那張署名海報/);
});

test('the NPC clerk disguise resumes old waybills and settles its own evidence and correction once', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'duskbell-clerk-disguise-'));
  const file = join(directory, 'test.sqlite');
  const dayLength = 86_400_000;
  let now = Date.parse('2026-12-28T04:59:59.999+08:00');
  const reopen = () => openGame(file, () => now);
  let game = reopen();
  t.after(() => {
    game.close();
    rmSync(directory, { recursive: true });
  });

  const refused = '42';
  const admitted = '43';
  const legal = '44';
  const offer = '查看偽裝選項';
  const confirm = 'honey-disguise-confirm';
  const verdict = 'honey-inquiry-verdict';
  const correct = 'honey-disguise-correct';
  const legalCopy = '向市集調閱原單 · 查證 1 次';
  const read = (player = refused) => game.read(player);
  const act = (action, player = refused) => game.apply(player, read(player).version, action, read(player).day);
  const interact = (event = input, player = refused) => respond({ ...event, user: { id: player } }, app, scope, game);
  const control = (card, label) => card.components.flatMap(row => row.components).find(item => item.label === label);
  const click = (card, label) => {
    const item = control(card, label);
    assert.ok(item, label);
    return { ...button, customId: item.custom_id };
  };
  const press = (card, label, player = refused) => interact(click(card, label), player);
  const waybill = async (player = refused) => press(await press(await interact(input, player), '去市集', player), '劇院貨單', player);
  const receipt = card => card.content.match(/收據 #\d+/)?.[0];

  for (const player of [refused, admitted, legal]) completeTutorial(game, player);
  assert.equal(control(await waybill(), offer), undefined);
  assert.equal(act(confirm).receipt, undefined);
  for (const player of [refused, admitted, legal]) assert.ok(act('honey-boat', player).receipt);
  const legacy = read();
  assert.equal(legacy.profile.honey.disguise, undefined);
  game.close();
  game = reopen();

  let card = await waybill();
  assert.ok(control(card, legalCopy));
  card = await press(card, offer);
  assert.match(card.content, /在市集帳房自稱劇院抄寫員/);
  assert.match(card.content, /合計達 28[\s\S]*當場識破[\s\S]*今日 18 銀[\s\S]*最多扣現金餘額/);
  assert.deepEqual(read(), legacy);
  const stale = click(card, '確認冒用抄寫員身分');
  assert.equal(await interact(stale, legal), undefined);
  assert.ok(control(await press(card, '回到劇院貨單'), legalCopy));
  now++;
  const newDay = read();
  card = await interact(stale);
  assert.match(card.content, /確認卡已跨日/);
  assert.deepEqual(read(), newDay);
  const attempt = click(card, '確認冒用抄寫員身分');
  card = await interact(attempt);
  const attemptedReceipt = receipt(card);
  assert.ok(attemptedReceipt);
  assert.match(card.content, /識破冒用劇院抄寫員身分，拒絕閱覽/);
  const caught = read();
  const incident = { event: 'theater-clerk-impersonation', day: caught.day, identity: '劇院抄寫員',
    location: '市集帳房', witnessScope: '受理查閱原單的帳房', admitted: false };
  assert.deepEqual(caught.profile, { ...legacy.profile, honey: { ...legacy.profile.honey, disguise: incident } });
  assert.equal(act(correct).receipt, undefined);
  assert.equal(act(verdict).receipt, undefined);

  for (const step of ['honey-slip', 'honey-report']) assert.ok(act(step, legal).receipt);
  const legalClosed = read(legal);
  assert.equal(control(await waybill(legal), offer), undefined);
  assert.equal(act(confirm, legal).receipt, undefined);

  for (let i = 0; i < 2; i++) {
    for (let j = 0; j < 3; j++) assert.ok(act('life-fish', admitted).receipt);
    if (i === 0) now += dayLength;
  }
  assert.ok(act('note-pot-0', admitted).receipt);
  for (let i = 0; i < 8; i++) assert.ok(act('build-add-charm', admitted).receipt);
  const qualified = read(admitted);
  let through = await press(await waybill(admitted), offer, admitted);
  assert.match(through.content, /可以通過帳房的問話/);
  through = await press(through, '確認冒用抄寫員身分', admitted);
  assert.match(through.content, /先准許閱覽.*事後查出/);
  const admittedState = read(admitted);
  assert.equal(admittedState.profile.honey.disguise.admitted, true);
  assert.equal(admittedState.profile.honey.slip, admittedState.day);
  assert.deepEqual(admittedState.profile.investigations, qualified.profile.investigations);
  assert.equal(admittedState.profile.balance, qualified.profile.balance);
  const optionsAfterDisguise = await waybill(admitted);
  for (const label of ['對照釣魚手記 · 免費', '查看冒名盤查', '先收起副本', '更正貨單並交差 · +30 銀']) {
    assert.ok(control(optionsAfterDisguise, label));
  }
  assert.ok(act('honey-report', admitted).receipt);

  card = await press(await waybill(), legalCopy);
  assert.equal(control(card, offer), undefined);
  assert.ok(act('honey-report').receipt);
  card = await press(await waybill(), '查看冒名盤查');
  card = await press(card, '聽帳房外的傳聞 · 免費');
  assert.match(act('honey-inquiry-check').notice, /同一起冒名/);
  card = await press(card, '詢問受理調閱的帳房 · 查證 1 次');
  assert.equal(control(card, '請守衛核對證據'), undefined);
  assert.match(act('honey-inquiry-evidence').notice, /查證額度已用完/);
  const pending = read();
  game.close();
  now += dayLength;
  game = reopen();
  assert.deepEqual(read().profile, pending.profile);
  card = await press(await waybill(), '查看冒名盤查');
  card = await press(card, '核對調閱與值班紀錄 · 查證 1 次');
  assert.match(card.content, /證詞｜市集帳房的證詞[\s\S]*物證｜調閱簿與劇院值班簿/);
  card = await press(card, '請守衛核對證據');
  assert.equal(act(verdict).receipt, undefined);
  assert.equal(read().profile.balance, pending.profile.balance);
  card = await press(card, '提交書面申辯');
  const ruling = click(card, '確認守衛裁決 · 實扣 18 銀');
  card = await interact(ruling);
  const rulingReceipt = receipt(card);
  assert.ok(rulingReceipt);
  assert.match(card.content, /冒用抄寫員身分成立/);
  const judged = read();
  assert.equal(judged.profile.balance, pending.profile.balance - 18);
  assert.equal(judged.profile.honey.disguiseInquiry.verdict.event, incident.event);

  const correction = click(card, '以旅人身分更正登記');
  card = await interact(correction);
  const correctionReceipt = receipt(card);
  assert.ok(correctionReceipt);
  assert.match(card.content, /補救完成.*更正為旅人身分/);
  const corrected = read();
  assert.equal(corrected.profile.balance, judged.profile.balance);
  assert.equal(corrected.profile.reportDay, judged.profile.reportDay);
  assert.equal(corrected.profile.honey.closed, pending.profile.honey.closed);
  assert.equal(corrected.profile.honey.disguiseInquiry.correction.event, incident.event);

  game.close();
  now += dayLength;
  game = reopen();
  for (const [event, original] of [[attempt, attemptedReceipt], [ruling, rulingReceipt], [correction, correctionReceipt]]) {
    const replay = await interact(event);
    assert.match(replay.content, /已處理/);
    assert.equal(receipt(replay), original);
  }
  assert.equal(read().version, corrected.version);
  assert.deepEqual(read().profile, corrected.profile);
  for (const action of [confirm, verdict, correct, 'honey-report']) assert.equal(act(action).receipt, undefined);
  assert.equal(game.receipts(refused).filter(item => item.label.includes('劇院抄寫員冒名裁決')).length, 1);
  assert.deepEqual(read(legal).profile, legalClosed.profile);
});

test('theater cargo resumes old waybills and settles the same shipment and seizure only once', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'duskbell-theater-cargo-'));
  const file = join(directory, 'test.sqlite');
  const dayLength = 86_400_000;
  let now = Date.parse('2026-12-27T04:59:59.999+08:00');
  let draws = 0;
  const random = () => {
    const value = [0.1, 0.9][draws++];
    assert.notEqual(value, undefined, 'only the two smuggling departures may draw');
    return value;
  };
  const reopen = () => openGame(file, () => now, random);
  let game = reopen();
  t.after(() => {
    game.close();
    rmSync(directory, { recursive: true });
  });

  const caught = '42';
  const legal = '43';
  const clear = '44';
  const offer = '查看紙王冠補運';
  const smugglersLeave = '確認走私出發';
  const turnIn = '交付原箱';
  const read = (player = caught) => game.read(player);
  const act = (action, player = caught) => game.apply(player, read(player).version, action, read(player).day);
  const interact = (event = input, player = caught) => respond({ ...event, user: { id: player } }, app, scope, game);
  const control = (card, label) => card.components.flatMap(row => row.components).find(item => item.label === label);
  const click = (card, label) => {
    const item = control(card, label);
    assert.ok(item, label);
    return { ...button, customId: item.custom_id };
  };
  const press = (card, label, player = caught) => interact(click(card, label), player);
  const waybill = async (player = caught) => press(await press(await interact(input, player), '去市集', player), '劇院貨單', player);
  const cargo = async (player = caught) => press(await waybill(player), offer, player);
  const receipt = card => card.content.match(/收據 #\d+/)?.[0];
  const replays = [];

  for (const player of [caught, legal, clear]) completeTutorial(game, player);
  assert.equal(control(await waybill(), offer), undefined);
  assert.match(act('cargo-depart-smuggle').notice, /先核對葛魯的船運簿和劇院原單/);
  for (const player of [caught, legal, clear]) assert.ok(act('honey-cargo', player).receipt);
  assert.equal(control(await waybill(), offer), undefined);
  assert.equal(act('cargo-depart-legal').receipt, undefined);
  assert.ok(act('honey-slip').receipt);
  for (const player of [legal, clear]) {
    for (const action of ['honey-boat', 'honey-slip']) assert.ok(act(action, player).receipt);
  }
  now += dayLength;
  assert.ok(act('honey-report', legal).receipt);
  const old = read();
  const oldLegal = read(legal);
  assert.equal(old.profile.theaterDelivery, undefined);
  assert.equal(oldLegal.profile.theaterDelivery, undefined);
  game.close();
  game = reopen();

  let card = await cargo();
  assert.match(card.content, /葛魯在雲岸碼頭交付一箱備用紙王冠，收件人是劇院服裝師/);
  assert.match(card.content, /合法運送.*劇院前門.*30 銀/);
  assert.match(card.content, /走私運送.*劇院卸貨口.*52 銀.*三分之一/);
  assert.match(card.content, /查獲代價.*原箱會被查扣.*今日 18 銀.*最多扣現金餘額/);
  assert.deepEqual(read(), old);
  assert.deepEqual(read(legal), oldLegal);
  const expired = click(card, smugglersLeave);
  assert.equal(await interact(expired, legal), undefined);
  const legalOnRoad = await press(await cargo(legal), '登記後出發', legal);
  assert.equal(control(legalOnRoad, turnIn), undefined);
  assert.match(act('cargo-deliver', legal).notice, /今日交差額度已用完/);
  assert.equal(draws, 0);

  now++;
  const newDay = read();
  card = await interact(expired);
  assert.match(card.content, /出發卡已跨日/);
  assert.deepEqual(read(), newDay);
  const departure = click(card, smugglersLeave);
  card = await interact(departure);
  replays.push({ player: caught, event: departure, original: receipt(card) });
  const onRoad = read();
  assert.equal(onRoad.profile.theaterDelivery.route, 'smuggled');
  assert.equal(onRoad.profile.theaterDelivery.destination, '劇院卸貨口');
  assert.equal(onRoad.profile.balance, old.profile.balance);
  assert.deepEqual(onRoad.profile.honey, old.profile.honey);
  assert.match(card.content, /成功交付可領 52 銀/);
  assert.doesNotMatch(card.content, /原箱已查扣/);
  assert.equal(act('cargo-depart-legal').receipt, undefined);
  const oldHandoff = click(card, turnIn);
  await press(await cargo(clear), smugglersLeave, clear);
  assert.equal(draws, 2);

  game.close();
  now += dayLength;
  game = reopen();
  card = await interact(oldHandoff);
  assert.match(card.content, /交付卡已跨日/);
  assert.deepEqual(read().profile, onRoad.profile);
  for (const [player, pay, place] of [[legal, 30, '劇院前門'], [clear, 52, '劇院卸貨口']]) {
    const ready = await cargo(player);
    const exchange = click(ready, turnIn);
    const delivered = await interact(exchange, player);
    replays.push({ player, event: exchange, original: receipt(delivered) });
    const saved = read(player);
    assert.deepEqual(saved.profile.theaterDelivery.delivered, { day: saved.day, to: '劇院服裝師', at: place, reward: pay });
    assert.equal(saved.profile.reportDay, saved.day);
    assert.equal(saved.profile.balance - (player === legal ? oldLegal.profile.balance : old.profile.balance), pay);
    assert.equal(act('cargo-deliver', player).receipt, undefined);
  }
  assert.match(act('honey-report', clear).notice, /交差額度已用完/);

  const handoff = click(card, turnIn);
  card = await interact(handoff);
  const seized = read();
  replays.push({ player: caught, event: handoff, original: receipt(card) });
  assert.match(card.content, /原箱已查扣.*碼頭守衛.*沒有領取運費/);
  assert.deepEqual(seized.profile.theaterDelivery.seized, { day: seized.day, from: '劇院卸貨口', by: '碼頭守衛' });
  assert.equal(seized.profile.balance, old.profile.balance);
  assert.equal(seized.profile.reportDay, old.profile.reportDay);
  assert.equal(seized.profile.theaterDelivery.delivered, undefined);
  assert.equal(draws, 2);
  assert.equal(act('cargo-remedy').receipt, undefined);

  card = await press(card, '查看走私盤查');
  card = await press(card, '聽碼頭傳聞 · 免費');
  assert.match(act('cargo-inquiry-check').notice, /同一筆走私/);
  card = await press(card, '詢問卸貨口值勤守衛 · 查證 1 次');
  assert.equal(control(card, '請守衛核對證據'), undefined);
  card = await press(card, '核對扣貨簿與封條 · 查證 1 次');
  card = await press(card, '請守衛核對證據');
  assert.equal(act('cargo-inquiry-verdict').receipt, undefined);
  assert.equal(read().profile.balance, old.profile.balance);
  card = await press(card, '提交書面申辯');
  const verdict = click(card, '確認守衛裁決 · 實扣 18 銀');
  card = await interact(verdict);
  replays.push({ player: caught, event: verdict, original: receipt(card) });
  assert.match(card.content, /未登記運送成立/);
  const remedy = click(card, '補登並交還原箱');
  card = await interact(remedy);
  replays.push({ player: caught, event: remedy, original: receipt(card) });
  assert.match(card.content, /補救完成.*劇院前門交給劇院服裝師/);
  const remedied = read();
  assert.equal(remedied.profile.balance, old.profile.balance - 18);
  assert.equal(remedied.profile.reportDay, old.profile.reportDay);
  assert.equal(remedied.profile.theaterDelivery.remedy.transferDay, onRoad.day);
  assert.equal(remedied.profile.theaterDelivery.delivered, undefined);
  assert.equal(act('cargo-remedy').receipt, undefined);

  const finished = new Map([caught, legal, clear].map(player => [player, read(player)]));
  game.close();
  now += dayLength;
  game = reopen();
  for (const { player, event, original } of replays) {
    assert.ok(original);
    const replay = await interact(event, player);
    assert.match(replay.content, /已處理/);
    assert.equal(receipt(replay), original);
  }
  for (const [player, saved] of finished) {
    assert.equal(read(player).version, saved.version);
    assert.deepEqual(read(player).profile, saved.profile);
    assert.equal(act('cargo-deliver', player).receipt, undefined);
  }
  assert.equal(game.receipts(caught).filter(item => item.label.includes('紙王冠走私裁決')).length, 1);
  assert.equal(draws, 2);
  for (const action of ['life-gather', 'buy-bread', 'honey-boat', 'honey-report']) assert.ok(act(action).receipt);
});

test('the NPC guild bribe resumes old waybills and charges each offer and verdict at most once', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'duskbell-guild-bribe-'));
  const file = join(directory, 'test.sqlite');
  const dayLength = 86_400_000;
  let now = Date.parse('2026-12-28T04:59:59.999+08:00');
  let draws = 0;
  const random = () => {
    const value = [0.1, 0.5, 0.9][draws++];
    assert.notEqual(value, undefined, 'only the three funded offers may draw');
    return value;
  };
  const reopen = () => openGame(file, () => now, random);
  let game = reopen();
  t.after(() => {
    game.close();
    rmSync(directory, { recursive: true });
  });

  const accepted = '42';
  const refused = '43';
  const caught = '44';
  const shortCash = '45';
  const ledgerLabel = '調閱商會補運簿';
  const offerLabel = '查看行賄選項';
  const confirmLabel = '確認提出 8 銀';
  const legalLabel = '合法登記查閱 · 查證 1 次';
  const inquiryLabel = '查看行賄盤查';
  const confirm = 'guild-bribe-confirm';
  const read = (player = accepted) => game.read(player);
  const act = (action, player = accepted) => game.apply(player, read(player).version, action, read(player).day);
  const interact = (event = input, player = accepted) => respond({ ...event, user: { id: player } }, app, scope, game);
  const control = (card, label) => card.components.flatMap(row => row.components).find(item => item.label === label);
  const click = (card, label) => {
    const item = control(card, label);
    assert.ok(item, label);
    return { ...button, customId: item.custom_id };
  };
  const press = (card, label, player = accepted) => interact(click(card, label), player);
  const guild = async player => press(await press(await interact(input, player), '居民與案件', player), '商會櫃檯', player);
  const ledger = async player => press(await guild(player), ledgerLabel, player);
  const receipt = card => card.content.match(/收據 #\d+/)?.[0];
  const replays = [];

  for (const player of [accepted, refused, caught, shortCash]) completeTutorial(game, player);
  assert.equal(control(await guild(accepted), ledgerLabel), undefined);
  assert.match(act(confirm).notice, /先核對葛魯的船運簿和劇院原單/);
  for (const player of [accepted, refused, caught, shortCash]) {
    for (const action of ['honey-cargo', 'honey-slip']) assert.ok(act(action, player).receipt);
  }
  const legacy = read();
  const poorProfiles = [caught, shortCash].map(player => read(player).profile);
  assert.equal(legacy.profile.guildLedger, undefined);
  game.close();
  const db = new DatabaseSync(file);
  const save = db.prepare('UPDATE saves SET profile = ? WHERE player = ?');
  save.run(JSON.stringify({ ...poorProfiles[0], balance: 11 }), caught);
  save.run(JSON.stringify({ ...poorProfiles[1], balance: 7 }), shortCash);
  db.close();
  game = reopen();

  const shortBefore = read(shortCash);
  const shortPreview = await press(await ledger(shortCash), offerLabel, shortCash);
  assert.match(shortPreview.content, /目前現金不足 8 銀/);
  assert.equal(control(shortPreview, confirmLabel), undefined);
  assert.match(act(confirm, shortCash).notice, /現金不足 8 銀/);
  assert.deepEqual(read(shortCash), shortBefore);
  assert.ok(act('guild-ledger-read', shortCash).receipt);
  assert.equal(read(shortCash).profile.balance, 7);
  assert.equal(act(confirm, shortCash).receipt, undefined);
  assert.equal(draws, 0);

  let card = await ledger(accepted);
  assert.ok(control(card, legalLabel));
  card = await press(card, offerLabel);
  assert.match(card.content, /商會登記員提出 8 銀/);
  assert.match(card.content, /收受、拒收、查獲各三分之一.*收受時才付 8 銀.*拒收時銀幣退回/);
  assert.match(card.content, /查獲代價.*裁決成立才罰.*最多扣現金/);
  assert.deepEqual(read(), legacy);
  const stale = click(card, confirmLabel);
  assert.equal(await interact(stale, refused), undefined);
  now++;
  const newDay = read();
  card = await interact(stale);
  assert.match(card.content, /確認卡已跨日/);
  assert.deepEqual(read(), newDay);
  assert.equal(draws, 0);

  const acceptedEvent = click(card, confirmLabel);
  card = await interact(acceptedEvent);
  replays.push({ player: accepted, event: acceptedEvent, original: receipt(card) });
  const paid = read();
  assert.match(card.content, /抄本.*登記員提前交付/);
  assert.deepEqual(paid.profile, { ...legacy.profile, balance: legacy.profile.balance - 8,
    guildLedger: { attempt: { event: 'guild-register-bribe', target: '商會登記員', location: '商會櫃檯',
      witness: '隔桌核帳的商會司簿', silver: 8, day: paid.day, outcome: 'accepted', paid: 8 }, copy: { day: paid.day, method: 'priority' } } });
  assert.equal(act(confirm).receipt, undefined);
  assert.equal(act('guild-ledger-read').receipt, undefined);

  for (const player of [refused, caught]) {
    const before = read(player);
    const choice = click(await press(await ledger(player), offerLabel, player), confirmLabel);
    const result = await interact(choice, player);
    replays.push({ player, event: choice, original: receipt(result) });
    const after = read(player);
    assert.equal(after.profile.guildLedger.attempt.outcome, player === refused ? 'refused' : 'caught');
    assert.equal(after.profile.guildLedger.attempt.paid, 0);
    assert.equal(after.profile.balance, before.profile.balance);
    assert.equal(after.profile.guildLedger.copy, undefined);
    assert.match(result.content, /銀幣已退回|拒收並退回銀幣/);
    assert.equal(act(confirm, player).receipt, undefined);
    assert.ok(control(await ledger(player), legalLabel));
    assert.ok(act('guild-ledger-read', player).receipt);
  }
  assert.equal(draws, 3);
  assert.equal(control(await ledger(refused), inquiryLabel), undefined);
  assert.equal(act('guild-bribe-inquiry-rumor', refused).receipt, undefined);

  card = await press(await ledger(caught), inquiryLabel, caught);
  card = await press(card, '聽櫃檯外的傳聞 · 免費', caught);
  assert.match(act('guild-bribe-inquiry-check', caught).notice, /同一起行賄/);
  card = await press(card, '詢問隔桌的商會司簿 · 查證 1 次', caught);
  assert.equal(control(card, '請守衛核對證據'), undefined);
  assert.match(act('guild-bribe-inquiry-evidence', caught).notice, /查證額度已用完/);
  assert.equal(act('guild-bribe-correct', caught).receipt, undefined);
  assert.equal(read(caught).profile.balance, 11);

  now += dayLength;
  card = await press(await ledger(caught), inquiryLabel, caught);
  card = await press(card, '核對封存的異常收件單 · 查證 1 次', caught);
  assert.match(card.content, /證詞｜商會司簿的證詞[\s\S]*物證｜櫃檯的異常收件單/);
  card = await press(card, '請守衛核對證據', caught);
  assert.equal(act('guild-bribe-inquiry-verdict', caught).receipt, undefined);
  card = await press(card, '提交書面申辯', caught);
  assert.equal(read(caught).profile.balance, 11);
  const verdict = click(card, '確認守衛裁決 · 實扣 11 銀');
  card = await interact(verdict, caught);
  replays.push({ player: caught, event: verdict, original: receipt(card) });
  assert.match(card.content, /提出行賄成立[\s\S]*罰款 18 銀，實扣 11 銀/);
  const withdrawal = click(card, '撤回優先請求');
  card = await interact(withdrawal, caught);
  replays.push({ player: caught, event: withdrawal, original: receipt(card) });
  assert.match(card.content, /補救完成.*原順序/);
  assert.equal(read(caught).profile.balance, 0);
  assert.equal(read(caught).profile.guildLedger.copy.method, 'registered');

  const settled = new Map([accepted, refused, caught, shortCash].map(player => [player, read(player)]));
  game.close();
  now += dayLength;
  game = reopen();
  for (const { player, event, original } of replays) {
    assert.ok(original);
    const replay = await interact(event, player);
    assert.match(replay.content, /已處理/);
    assert.equal(receipt(replay), original);
  }
  for (const [player, before] of settled) {
    const after = read(player);
    assert.equal(after.version, before.version);
    assert.deepEqual(after.profile, before.profile);
  }
  assert.equal(game.receipts(accepted).filter(item => item.silver === -8).length, 1);
  assert.equal(game.receipts(caught).filter(item => item.silver === -11).length, 1);
  assert.equal(act('guild-bribe-inquiry-verdict', caught).receipt, undefined);
  assert.equal(act('guild-bribe-correct', caught).receipt, undefined);
  assert.equal(draws, 3);
});

test('the NPC prop room resumes an old closed case and records entry, evidence and remedy only once', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'duskbell-prop-room-'));
  const file = join(directory, 'test.sqlite');
  const dayLength = 86_400_000;
  let now = Date.parse('2026-12-28T04:59:59.999+08:00');
  let draws = 0;
  const random = () => {
    const value = [0.1, 0.9][draws++];
    assert.notEqual(value, undefined, 'only the two confirmed entries may draw');
    return value;
  };
  const reopen = () => openGame(file, () => now, random);
  let game = reopen();
  t.after(() => {
    game.close();
    rmSync(directory, { recursive: true });
  });

  const caught = '42';
  const unseen = '43';
  const legal = '44';
  const door = '查看劇院道具庫';
  const escort = '請道具師陪同 · 查證 1 次';
  const preview = '查看潛入選項';
  const enter = '確認潛入道具庫';
  const confirm = 'prop-room-sneak-confirm';
  const read = (player = caught) => game.read(player);
  const act = (action, player = caught) => game.apply(player, read(player).version, action, read(player).day);
  const interact = (event = input, player = caught) => respond({ ...event, user: { id: player } }, app, scope, game);
  const control = (card, label) => card.components.flatMap(row => row.components).find(item => item.label === label);
  const click = (card, label) => {
    const item = control(card, label);
    assert.ok(item, label);
    return { ...button, customId: item.custom_id };
  };
  const press = (card, label, player = caught) => interact(click(card, label), player);
  const theater = async player => press(await interact(input, player), '愚者之夜', player);
  const propRoom = async player => press(await theater(player), door, player);
  const receipt = card => card.content.match(/收據 #\d+/)?.[0];
  const replays = [];

  for (const player of [caught, unseen, legal]) {
    completeTutorial(game, player);
    for (const action of ['honey-boat', 'honey-slip']) assert.ok(act(action, player).receipt);
  }
  assert.equal(control(await theater(), door), undefined);
  assert.match(act(confirm).notice, /先完成劇院貨單/);
  assert.equal(act('prop-room-escorted').receipt, undefined);
  now += dayLength;
  for (const player of [caught, unseen, legal]) assert.ok(act('honey-report', player).receipt);
  const old = read();
  assert.equal(old.profile.propRoom, undefined);
  game.close();
  game = reopen();

  let card = await propRoom();
  assert.ok(control(card, escort));
  card = await press(card, preview);
  assert.match(card.content, /未經劇院道具師同意進入劇院道具庫，抄錄待修燈籠的編號/);
  assert.match(card.content, /三分之一.*發現並請離.*拿不到抄錄/);
  assert.match(card.content, /今日 18 銀.*最多扣現金/);
  assert.deepEqual(read(), old);
  const stale = click(card, enter);
  assert.equal(await interact(stale, legal), undefined);
  assert.ok(control(await press(card, '回到庫房入口'), escort));
  now++;
  const newDay = read();
  card = await interact(stale);
  assert.match(card.content, /確認卡已跨日/);
  assert.deepEqual(read(), newDay);
  assert.equal(draws, 0);

  const caughtEntry = click(card, enter);
  card = await interact(caughtEntry);
  replays.push({ player: caught, event: caughtEntry, original: receipt(card) });
  assert.match(card.content, /被守衛發現並請離/);
  assert.ok(control(card, escort));
  const spotted = read();
  const incident = { event: 'theater-prop-room-entry', location: '劇院道具庫', objective: '抄錄待修燈籠的編號',
    host: '劇院道具師', witness: '道具庫的值勤守衛', day: spotted.day, discovered: true };
  assert.deepEqual(spotted.profile, { ...old.profile, propRoom: { attempt: incident } });
  assert.equal(act(confirm).receipt, undefined);
  assert.equal(act('prop-room-remedy').receipt, undefined);

  const beforeUnseen = read(unseen);
  const unseenEntry = click(await press(await propRoom(unseen), preview, unseen), enter);
  card = await interact(unseenEntry, unseen);
  replays.push({ player: unseen, event: unseenEntry, original: receipt(card) });
  assert.match(card.content, /抄下待修燈籠編號/);
  assert.match(card.content, /待修簿抄錄.*藍玻璃燈籠列為三號/);
  assert.deepEqual(read(unseen).profile.investigations, beforeUnseen.profile.investigations);
  assert.equal(read(unseen).profile.propRoom.note.route, 'sneak');
  assert.equal(control(card, '查看擅入盤查'), undefined);

  const beforeLegal = read(legal);
  const escorted = click(await propRoom(legal), escort);
  card = await interact(escorted, legal);
  replays.push({ player: legal, event: escorted, original: receipt(card) });
  assert.match(card.content, /由道具師陪同進入道具庫/);
  assert.deepEqual(read(legal).profile.investigations, { day: beforeLegal.day, count: 1 });
  assert.equal(read(legal).profile.propRoom.attempt, undefined);
  assert.equal(read(legal).profile.propRoom.note.route, 'escorted');
  assert.equal(act(confirm, legal).receipt, undefined);
  assert.equal(draws, 2);

  assert.ok(act('prop-room-escorted').receipt);
  card = await press(await propRoom(), '查看擅入盤查');
  assert.match(card.content, /在劇院道具庫被道具庫的值勤守衛發現並請離/);
  card = await press(card, '聽門廳傳聞 · 免費');
  assert.match(act('prop-room-inquiry-check').notice, /同一起擅入/);
  card = await press(card, '詢問庫門值勤守衛 · 查證 1 次');
  assert.equal(control(card, '請守衛核對證據'), undefined);
  assert.match(act('prop-room-inquiry-evidence').notice, /查證額度已用完/);
  assert.equal(read().profile.balance, old.profile.balance);

  game.close();
  now += dayLength;
  game = reopen();
  card = await press(await propRoom(), '查看擅入盤查');
  card = await press(card, '核對巡查紀錄與陪同簿 · 查證 1 次');
  assert.match(card.content, /證詞｜庫門值勤守衛的證詞[\s\S]*物證｜巡查紀錄與陪同簿/);
  card = await press(card, '請守衛核對證據');
  assert.equal(act('prop-room-inquiry-verdict').receipt, undefined);
  assert.equal(read().profile.balance, old.profile.balance);
  card = await press(card, '提交書面申辯');
  const verdict = click(card, '確認守衛裁決 · 實扣 18 銀');
  card = await interact(verdict);
  replays.push({ player: caught, event: verdict, original: receipt(card) });
  assert.match(card.content, /未經許可進入道具庫成立/);
  const remedy = click(card, '向道具師說明並補登');
  card = await interact(remedy);
  replays.push({ player: caught, event: remedy, original: receipt(card) });
  assert.match(card.content, /補救完成.*擅入與離場紀錄已補登/);
  assert.equal(read().profile.balance, old.profile.balance - 18);
  assert.equal(read().profile.reportDay, old.profile.reportDay);
  assert.deepEqual(read().profile.honey, old.profile.honey);
  assert.equal(read().profile.propRoom.note.route, 'escorted');

  const settled = new Map([caught, unseen, legal].map(player => [player, read(player)]));
  game.close();
  now += dayLength;
  game = reopen();
  for (const { player, event, original } of replays) {
    assert.ok(original);
    const replay = await interact(event, player);
    assert.match(replay.content, /已處理/);
    assert.equal(receipt(replay), original);
  }
  for (const [player, state] of settled) {
    const latest = read(player);
    assert.equal(latest.version, state.version);
    assert.deepEqual(latest.profile, state.profile);
    assert.equal(act('prop-room-escorted', player).receipt, undefined);
  }
  assert.equal(game.receipts(caught).filter(item => item.silver === -18).length, 1);
  assert.equal(act('prop-room-remedy').receipt, undefined);
  assert.equal(draws, 2);
});

function fileTicketTransfer(game, player = '42') {
  for (const action of ['ticket-order-inquiry-transfer-arrest', 'ticket-order-inquiry-transfer-confirm']) {
    assert.ok(game.apply(player, game.read(player).version, action).receipt);
  }
}

test('the ticket case records arrest and transfer under a warrant without applying the verdict twice', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'duskbell-ticket-transfer-'));
  const file = join(directory, 'test.sqlite');
  const dayLength = 86_400_000;
  let now = Date.parse('2026-12-27T04:59:59.999+08:00');
  const reopen = () => openGame(file, () => now, () => 0.1);
  let game = reopen();
  t.after(() => {
    game.close();
    rmSync(directory, { recursive: true });
  });

  const traveler = '42';
  const legacy = '43';
  const closed = '44';
  const viewTransfer = '查看逮捕與移送';
  const registerArrest = '辦理逮捕登記';
  const confirmTransfer = '確認移送守衛審理席';
  const arrestAction = 'ticket-order-inquiry-transfer-arrest';
  const transferAction = 'ticket-order-inquiry-transfer-confirm';
  const verdictAction = 'ticket-order-inquiry-verdict';
  const verdictLabel = '確認守衛裁決 · 實扣 18 銀';
  const read = (player = traveler) => game.read(player);
  const act = (action, player = traveler) => game.apply(player, read(player).version, action, read(player).day);
  const interact = (event = input, player = traveler) => respond({ ...event, user: { id: player } }, app, scope, game);
  const control = (card, label) => card.components.flatMap(row => row.components).find(item => item.label === label);
  const click = (card, label) => {
    const item = control(card, label);
    assert.ok(item, label);
    return { ...button, customId: item.custom_id };
  };
  const press = (card, label, player = traveler) => interact(click(card, label), player);
  const inquiry = async (player = traveler) => {
    const theater = await press(await interact(input, player), '愚者之夜', player);
    const order = await press(theater, '查看首演樣票委託', player);
    return press(order, '查看樣票盤查', player);
  };
  const receipt = card => card.content.match(/收據 #\d+/)?.[0];

  for (const player of [traveler, legacy, closed]) {
    completeTutorial(game, player);
    for (const action of ['honey-boat', 'honey-slip']) assert.ok(act(action, player).receipt);
  }
  now += dayLength;
  for (const player of [traveler, legacy, closed]) assert.ok(act('honey-report', player).receipt);
  now += dayLength;
  for (const player of [traveler, legacy, closed]) {
    for (const step of ['accept-secret', 'pickup', 'deliver', 'inquiry-rumor', 'inquiry-testimony']) {
      assert.ok(act(`ticket-order-${step}`, player).receipt);
    }
  }
  assert.equal(control(await inquiry(), viewTransfer), undefined);
  assert.match(act('ticket-order-inquiry-check').notice, /證詞與物證都要核對齊全/);
  assert.match(act(arrestAction).notice, /發出本案通緝後/);
  assert.match(act(transferAction).notice, /發出本案通緝後/);
  for (const player of [legacy, closed]) {
    for (const step of ['evidence', 'check', 'defense']) assert.ok(act(`ticket-order-inquiry-${step}`, player).receipt);
  }
  const oldWarrant = read(legacy).profile;
  assert.equal(oldWarrant.ticketOrder.arrest, undefined);
  assert.equal(oldWarrant.ticketOrder.transfer, undefined);
  fileTicketTransfer(game, closed);
  assert.ok(act(verdictAction, closed).receipt);
  const closedProfile = read(closed).profile;
  delete closedProfile.ticketOrder.arrest;
  delete closedProfile.ticketOrder.transfer;
  game.close();
  const db = new DatabaseSync(file);
  db.prepare('UPDATE saves SET profile = ? WHERE player = ?').run(JSON.stringify(closedProfile), closed);
  db.close();
  now++;
  game = reopen();

  const closedCard = await inquiry(closed);
  assert.match(closedCard.content, /擅改樣票去向成立/);
  assert.equal(control(closedCard, viewTransfer), undefined);
  assert.match(act(arrestAction, closed).notice, /已裁決/);
  assert.ok(act('ticket-order-remedy', closed).receipt);
  assert.equal(read(closed).profile.ticketOrder.transfer, undefined);

  const legacyCard = await inquiry(legacy);
  assert.equal(control(legacyCard, verdictLabel), undefined);
  assert.match(act(verdictAction, legacy).notice, /逮捕登記與移送後/);
  assert.deepEqual(read(legacy).profile, oldWarrant);
  fileTicketTransfer(game, legacy);
  assert.deepEqual(read(legacy).profile.ticketOrder.inquiry, oldWarrant.ticketOrder.inquiry);
  assert.ok(receipt(await press(await inquiry(legacy), verdictLabel, legacy)));

  let card = await press(await inquiry(), '核對樣票封套與交接簿 · 查證 1 次');
  assert.equal(control(card, viewTransfer), undefined);
  card = await press(card, '請守衛核對證據');
  assert.match(act(transferAction).notice, /先完成逮捕登記/);
  card = await press(card, '向守衛自首');
  assert.equal(control(card, verdictLabel), undefined);
  const beforeArrest = read();
  const preview = await press(card, viewTransfer);
  assert.match(preview.content, /依本案通緝登記逮捕.*移送守衛審理席/);
  assert.match(preview.content, /不扣款或消耗每日額度.*照常進行合法活動/);
  assert.match(preview.content, /可申辯、自首或請在場證人作證.*最多扣現金餘額/);
  assert.equal(control(preview, confirmTransfer), undefined);
  assert.deepEqual(read(), beforeArrest);
  const arrestEvent = click(preview, registerArrest);
  assert.equal(await interact(arrestEvent, legacy), undefined);
  card = await interact(arrestEvent);
  const arrestReceipt = receipt(card);
  assert.ok(arrestReceipt);
  assert.match(card.content, /逮捕登記.*等候移送/);
  const arrested = read();
  assert.deepEqual(arrested.profile, { ...beforeArrest.profile, ticketOrder: {
    ...beforeArrest.profile.ticketOrder,
    arrest: { day: arrested.day, event: beforeArrest.profile.ticketOrder.seized.event,
      transferDay: beforeArrest.profile.ticketOrder.seized.day,
      warrantDay: beforeArrest.profile.ticketOrder.inquiry.warrant.day, by: '酒館外值勤守衛' }
  } });
  assert.match(act(arrestAction).notice, /已登記逮捕/);
  assert.match(act(verdictAction).notice, /逮捕登記與移送後/);
  const docket = await press(card, '回到樣票盤查');
  assert.ok(receipt(await press(docket, '請劇院收票員作證')));
  assert.ok(act('buy-bread').receipt);

  game.close();
  now += dayLength;
  game = reopen();
  const beforeTransfer = read();
  const transferEvent = click(await press(await inquiry(), '續辦移送'), confirmTransfer);
  card = await interact(transferEvent);
  const transferReceipt = receipt(card);
  assert.ok(transferReceipt);
  assert.match(card.content, /移送完成.*已移送守衛審理席/);
  assert.deepEqual(read().profile, { ...beforeTransfer.profile, ticketOrder: { ...beforeTransfer.profile.ticketOrder,
    transfer: { day: read().day, event: arrested.profile.ticketOrder.seized.event,
      transferDay: arrested.profile.ticketOrder.seized.day, arrestDay: arrested.day,
      from: '酒館外值勤守衛', to: '守衛審理席' }
  } });
  assert.match(act(transferAction).notice, /已移送/);
  card = await press(await press(card, '回到樣票盤查'), '提交書面申辯');
  const verdictEvent = click(card, verdictLabel);
  card = await interact(verdictEvent);
  const verdictReceipt = receipt(card);
  assert.ok(verdictReceipt);
  assert.match(card.content, /擅改樣票去向成立/);
  assert.equal(read().profile.balance, beforeTransfer.profile.balance - 18);

  game.close();
  now += dayLength;
  game = reopen();
  const settled = read();
  for (const [event, original] of [[arrestEvent, arrestReceipt], [transferEvent, transferReceipt], [verdictEvent, verdictReceipt]]) {
    assert.equal(receipt(await interact(event)), original);
  }
  assert.deepEqual(read(), settled);
  assert.deepEqual(game.receipts(traveler).filter(entry => entry.label.includes('裁決成立')).map(entry => entry.silver), [-18]);
});

test('the ticket order resumes old theater cases and settles delivery, verdict and remedy once', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'duskbell-ticket-order-'));
  const file = join(directory, 'test.sqlite');
  const dayLength = 86_400_000;
  let now = Date.parse('2026-12-27T04:59:59.999+08:00');
  let draws = 0;
  const reopen = () => openGame(file, () => now, () => {
    const roll = [0.1, 0.9, 0.1][draws++];
    assert.notEqual(roll, undefined, 'only the two secret acceptances and the caught handoff may draw');
    return roll;
  });
  let game = reopen();
  t.after(() => {
    game.close();
    rmSync(directory, { recursive: true });
  });

  const caught = '42';
  const legal = '43';
  const clear = '44';
  const withdraws = '45';
  const players = [caught, legal, clear, withdraws];
  const offer = '查看首演樣票委託';
  const acceptSecret = '確認接受黑市密令';
  const pickup = '在劇院票房領取樣票';
  const deliver = '交付首演樣票';
  const read = (player = caught) => game.read(player);
  const act = (action, player = caught) => game.apply(player, read(player).version, action, read(player).day);
  const interact = (event = input, player = caught) => respond({ ...event, user: { id: player } }, app, scope, game);
  const control = (card, label) => card.components.flatMap(row => row.components).find(item => item.label === label);
  const click = (card, label) => {
    const item = control(card, label);
    assert.ok(item, label);
    return { ...button, customId: item.custom_id };
  };
  const press = (card, label, player = caught) => interact(click(card, label), player);
  const theater = async player => press(await interact(input, player), '愚者之夜', player);
  const contract = async player => press(await theater(player), offer, player);
  const receiptId = card => card.content.match(/收據 #\d+/)?.[0];
  const replays = [];
  const record = async (card, label, player = caught) => {
    const event = click(card, label);
    const updated = await interact(event, player);
    assert.ok(receiptId(updated), label);
    replays.push({ player, event, receipt: receiptId(updated) });
    return updated;
  };

  for (const player of players) {
    completeTutorial(game, player);
    for (const action of ['honey-boat', 'honey-slip']) assert.ok(act(action, player).receipt);
  }
  assert.equal(control(await theater(caught), offer), undefined);
  assert.match(act('ticket-order-accept-secret').notice, /劇院貨單結案後/);
  now += dayLength;
  for (const player of players) assert.ok(act('honey-report', player).receipt);
  const legacy = new Map(players.map(player => [player, read(player)]));
  assert.equal(legacy.get(caught).profile.ticketOrder, undefined);
  game.close();
  game = reopen();

  const preview = await contract(caught);
  assert.match(preview.content, /劇院票房領取封存的首演樣票/);
  assert.match(preview.content, /合法存檔.*商會櫃檯.*商會檔案員.*30 銀/);
  assert.match(preview.content, /黑市密令.*酒館交件處.*酒館掮客.*52 銀.*三分之一/);
  assert.match(preview.content, /查獲代價.*樣票會被查扣.*沒有報酬.*今日 18 銀.*最多扣現金餘額/);
  assert.deepEqual(read(), legacy.get(caught));
  const staleOffer = click(preview, acceptSecret);
  assert.equal(await interact(staleOffer, legal), undefined);

  let lawful = await record(await contract(legal), '接受合法存檔', legal);
  assert.match(act('ticket-order-deliver', legal).notice, /先在劇院票房領取/);
  lawful = await record(lawful, pickup, legal);
  assert.equal(control(lawful, deliver), undefined);
  assert.match(act('ticket-order-deliver', legal).notice, /今日交差額度已用完/);
  await record(await record(await contract(withdraws), '接受合法存檔', withdraws), pickup, withdraws);
  assert.equal(act('ticket-order-withdraw', withdraws).receipt, undefined);

  now++;
  let suspect = await interact(staleOffer);
  assert.match(suspect.content, /接案卡已跨日/);
  assert.equal(draws, 0);
  suspect = await record(suspect, acceptSecret);
  const accepted = read();
  assert.deepEqual(accepted.profile.ticketOrder, { event: 'theater-first-night-ticket', item: '首演樣票',
    day: accepted.day, route: 'secret', recipient: '酒館掮客', destination: '酒館交件處', reward: 52, willBeCaught: true });
  assert.equal(accepted.profile.balance, legacy.get(caught).profile.balance);
  assert.match(suspect.content, /接案時約定的 52 銀/);
  suspect = await record(suspect, pickup);
  assert.equal(act('ticket-order-pickup').receipt, undefined);
  const staleDelivery = click(suspect, deliver);
  await record(await record(await contract(clear), acceptSecret, clear), pickup, clear);
  assert.equal(draws, 2);

  const abandoned = await record(await contract(withdraws), '免費放棄委託', withdraws);
  assert.match(abandoned.content, /樣票由劇院票房保管/);
  assert.equal(read(withdraws).profile.ticketOrder.withdrawn.returnedTo, '劇院票房');
  assert.equal(read(withdraws).profile.balance, legacy.get(withdraws).profile.balance);
  assert.equal(read(withdraws).profile.reportDay, legacy.get(withdraws).profile.reportDay);
  assert.ok(control(abandoned, '接受合法存檔'));

  game.close();
  now += dayLength;
  game = reopen();
  assert.match((await interact(staleDelivery)).content, /交付卡已跨日/);
  for (const [player, pay, at, to] of [[legal, 30, '商會櫃檯', '商會檔案員'], [clear, 52, '酒館交件處', '酒館掮客']]) {
    await record(await contract(player), deliver, player);
    const { day, profile } = read(player);
    assert.deepEqual(profile.ticketOrder.delivered, { day, at, to, reward: pay });
    assert.equal(profile.balance, legacy.get(player).profile.balance + pay);
    assert.equal(profile.reportDay, day);
    assert.equal(act('ticket-order-deliver', player).receipt, undefined);
    assert.equal(act('ticket-order-inquiry-rumor', player).receipt, undefined);
  }

  suspect = await record(await contract(caught), deliver);
  const seizureDay = read().day;
  assert.deepEqual(read().profile.ticketOrder.seized, { event: 'theater-first-night-ticket', day: seizureDay,
    at: '酒館交件處', by: '酒館外值勤守衛' });
  assert.match(suspect.content, /原票已由酒館外值勤守衛查扣，這趟沒有報酬/);
  assert.equal(read().profile.reportDay, legacy.get(caught).profile.reportDay);
  assert.equal(act('ticket-order-remedy').receipt, undefined);
  suspect = await press(suspect, '查看樣票盤查');
  suspect = await press(suspect, '聽散場傳聞 · 免費');
  assert.equal(act('ticket-order-inquiry-check').receipt, undefined);
  suspect = await press(suspect, '詢問酒館外值勤守衛 · 查證 1 次');
  assert.equal(control(suspect, '請守衛核對證據'), undefined);
  suspect = await press(suspect, '核對樣票封套與交接簿 · 查證 1 次');
  suspect = await press(suspect, '請守衛核對證據');
  assert.equal(act('ticket-order-inquiry-verdict').receipt, undefined);
  assert.equal(read().profile.balance, legacy.get(caught).profile.balance);
  assert.ok(act('buy-bread').receipt);
  fileTicketTransfer(game, caught);
  suspect = await press(await contract(caught), '查看樣票盤查');
  suspect = await press(suspect, '提交書面申辯');
  const beforeFine = read().profile.balance;
  suspect = await record(suspect, '確認守衛裁決 · 實扣 18 銀');
  assert.match(suspect.content, /擅改樣票去向成立/);
  suspect = await record(suspect, '交還劇院樣票');
  assert.match(suspect.content, /補救完成.*原票已交還劇院票房/);
  assert.equal(read().profile.ticketOrder.remedy.transferDay, seizureDay);
  assert.equal(read().profile.balance, beforeFine - 18);
  assert.equal(read().profile.reportDay, legacy.get(caught).profile.reportDay);
  assert.equal(act('ticket-order-inquiry-verdict').receipt, undefined);
  assert.equal(act('ticket-order-remedy').receipt, undefined);

  now += dayLength;
  game.close();
  game = reopen();
  const settled = new Map(players.map(player => [player, read(player)]));
  for (const { player, event, receipt } of replays) assert.equal(receiptId(await interact(event, player)), receipt);
  for (const player of players) {
    assert.deepEqual(read(player), settled.get(player));
    assert.deepEqual(read(player).profile.honey, legacy.get(player).profile.honey);
  }
  assert.equal(draws, 3);
});

test('ticket witnesses stay silent or report once and a report still needs independent evidence', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'duskbell-ticket-witness-reaction-'));
  const file = join(directory, 'test.sqlite');
  const dayLength = 86_400_000;
  let now = Date.parse('2026-12-27T04:59:59.999+08:00');
  let draws = 0;
  const reopen = () => openGame(file, () => now, () => {
    const roll = [0.1, 0.1, 0.1, 0.1, 0.8, 0.1][draws++];
    assert.notEqual(roll, undefined, 'only the three secret acceptances and the three seizures may draw');
    return roll;
  });
  let game = reopen();
  t.after(() => {
    game.close();
    rmSync(directory, { recursive: true });
  });

  const reported = '42';
  const silent = '43';
  const lawful = '44';
  const legacy = '45';
  const deliver = '交付首演樣票';
  const inquiryLink = '查看樣票盤查';
  const rumor = '聽散場傳聞 · 免費';
  const evidence = '核對樣票封套與交接簿 · 查證 1 次';
  const guard = '詢問酒館外值勤守衛 · 查證 1 次';
  const check = '請守衛核對證據';
  const read = (player = reported) => game.read(player);
  const act = (action, player = reported) => game.apply(player, read(player).version, action, read(player).day);
  const interact = (event = input, player = reported) => respond({ ...event, user: { id: player } }, app, scope, game);
  const control = (card, label) => card.components.flatMap(row => row.components).find(item => item.label === label);
  const click = (card, label) => {
    const item = control(card, label);
    assert.ok(item, label);
    return { ...button, customId: item.custom_id };
  };
  const press = (card, label, player = reported) => interact(click(card, label), player);
  const order = async (player = reported) => press(await press(await interact(input, player), '愚者之夜', player),
    '查看首演樣票委託', player);
  const receipt = card => card.content.match(/收據 #\d+/)?.[0];

  for (const player of [reported, silent, lawful, legacy]) {
    completeTutorial(game, player);
    for (const action of ['honey-boat', 'honey-slip']) assert.ok(act(action, player).receipt);
  }
  now += dayLength;
  for (const player of [reported, silent, lawful, legacy]) assert.ok(act('honey-report', player).receipt);
  now += dayLength;
  assert.match((await order()).content, /查扣.*收票員可能保持沉默、主動告發、說謊或索取封口費/);
  for (const player of [reported, silent, lawful, legacy]) {
    assert.ok(act(`ticket-order-accept-${player === lawful ? 'legal' : 'secret'}`, player).receipt);
    assert.ok(act('ticket-order-pickup', player).receipt);
    assert.equal(read(player).profile.ticketOrder.witnessReaction, undefined);
    assert.equal(control(await order(player), inquiryLink), undefined);
  }
  assert.equal(draws, 3);
  const oldHandoff = click(await order(), deliver);
  for (const step of ['deliver', 'inquiry-rumor', 'inquiry-testimony']) assert.ok(act(`ticket-order-${step}`, legacy).receipt);
  const legacyTicket = read(legacy).profile;
  delete legacyTicket.ticketOrder.witnessReaction;
  const legacyInquiry = legacyTicket.ticketOrder.inquiry;
  assert.equal(draws, 4);
  game.close();
  const db = new DatabaseSync(file);
  db.prepare('UPDATE saves SET profile = ? WHERE player = ?').run(JSON.stringify(legacyTicket), legacy);
  db.close();
  now++;
  game = reopen();

  let card = await interact(oldHandoff);
  assert.match(card.content, /交付卡已跨日/);
  assert.equal(draws, 4);
  const handoff = click(card, deliver);
  assert.equal(await interact(handoff, silent), undefined);
  card = await interact(handoff);
  const handoffReceipt = receipt(card);
  assert.ok(handoffReceipt);
  const filed = read().profile.ticketOrder;
  assert.equal(filed.witnessReaction.outcome, 'reported');
  assert.equal(filed.witnessReaction.at, filed.seized.at);
  const { testimony } = filed.inquiry;
  assert.deepEqual(Object.keys(filed.inquiry), ['testimony']);
  assert.equal(testimony.event, filed.seized.event);
  assert.equal(testimony.transferDay, filed.seized.day);
  assert.equal(testimony.source, '劇院收票員');
  assert.ok(act('buy-bread').receipt);
  card = await press(await order(), inquiryLink);
  assert.match(card.content, /證人反應｜劇院收票員.*主動向守衛告發/);
  assert.match(card.content, /傳聞\*\*　待打聽[\s\S]*證詞｜劇院收票員[\s\S]*物證\*\*　待查證/);
  assert.equal(control(card, guard), undefined);
  assert.equal(control(card, check), undefined);
  assert.match(act('ticket-order-inquiry-check').notice, /證詞與物證都要核對齊全/);
  const evidenceEvent = click(card, evidence);
  card = await interact(evidenceEvent);
  const evidenceReceipt = receipt(card);
  assert.ok(evidenceReceipt);
  assert.equal(read().profile.ticketOrder.inquiry.rumor, undefined);
  assert.equal(read().profile.investigations.count, 1);
  assert.equal(read().profile.ticketOrder.inquiry.warrant, undefined);
  const warrantEvent = click(card, check);
  card = await interact(warrantEvent);
  const warrantReceipt = receipt(card);
  assert.ok(warrantReceipt);
  assert.equal(control(card, '請劇院收票員作證'), undefined);
  assert.ok(control(card, '向守衛自首'));
  card = await press(card, rumor);
  assert.deepEqual(read().profile.ticketOrder.inquiry.testimony, testimony);
  assert.equal(read().profile.ticketOrder.inquiry.rumor.source, '等候散場的觀眾');
  assert.equal(read().profile.ticketOrder.inquiry.evidence.source, '樣票封套與交接簿');
  fileTicketTransfer(game, reported);
  card = await press(await press(await order(), inquiryLink), '提交書面申辯');
  assert.match((await press(card, '確認守衛裁決 · 實扣 18 銀')).content, /核對了劇院收票員的告發證詞/);

  let quiet = await press(await press(await order(silent), deliver, silent), inquiryLink, silent);
  assert.match(quiet.content, /證人反應｜劇院收票員.*保持沉默/);
  assert.equal(read(silent).profile.ticketOrder.witnessReaction.outcome, 'silent');
  assert.equal(read(silent).profile.ticketOrder.inquiry, undefined);
  quiet = await press(quiet, rumor, silent);
  quiet = await press(quiet, evidence, silent);
  assert.equal(control(quiet, check), undefined);
  assert.match(act('ticket-order-inquiry-check', silent).notice, /證詞與物證都要核對齊全/);
  quiet = await press(quiet, guard, silent);
  quiet = await press(quiet, check, silent);
  assert.ok(control(quiet, '請劇院收票員作證'));

  assert.ok(receipt(await press(await order(lawful), deliver, lawful)));
  assert.equal(read(lawful).profile.ticketOrder.witnessReaction, undefined);
  assert.equal(read(lawful).profile.ticketOrder.inquiry, undefined);
  let older = await press(await order(legacy), inquiryLink, legacy);
  assert.doesNotMatch(older.content, /證人反應/);
  assert.deepEqual(read(legacy).profile.ticketOrder.inquiry, legacyInquiry);
  older = await press(older, evidence, legacy);
  older = await press(older, check, legacy);
  assert.ok(control(older, '請劇院收票員作證'));
  assert.equal(read(legacy).profile.ticketOrder.witnessReaction, undefined);

  game.close();
  now += dayLength;
  game = reopen();
  const settled = read();
  for (const [event, original] of [[handoff, handoffReceipt], [evidenceEvent, evidenceReceipt], [warrantEvent, warrantReceipt]]) {
    assert.equal(receipt(await interact(event)), original);
  }
  assert.deepEqual(read(), settled);
  assert.equal(draws, 6);
});

test('a ticket witness hush offer is optional and records payment or refusal only once', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'duskbell-ticket-witness-hush-'));
  const file = join(directory, 'test.sqlite');
  const dayLength = 86_400_000;
  let now = Date.parse('2026-12-27T04:59:59.999+08:00');
  let draws = 0;
  const reopen = () => openGame(file, () => now, () => {
    const roll = [0.1, 0.1, 0.1, 0.1, 0.1, 0.8, 0.3, 0.3, 0.3, 0.3][draws++];
    assert.notEqual(roll, undefined, 'only the five secret acceptances and five seizures may draw');
    return roll;
  });
  let game = reopen();
  t.after(() => {
    game.close();
    rmSync(directory, { recursive: true });
  });

  const pays = '42';
  const lowCash = '43';
  const ignores = '44';
  const legacy = '45';
  const refuses = '46';
  const players = [pays, lowCash, ignores, legacy, refuses];
  const offerLabel = '查看封口費提議';
  const payLabel = '付 8 銀封口費';
  const refuseLabel = '拒絕付封口費';
  const pay = 'ticket-order-inquiry-hush-pay';
  const refuse = 'ticket-order-inquiry-hush-refuse';
  const rumor = '聽散場傳聞 · 免費';
  const guard = '詢問酒館外值勤守衛 · 查證 1 次';
  const evidence = '核對樣票封套與交接簿 · 查證 1 次';
  const check = '請守衛核對證據';
  const read = (player = pays) => game.read(player);
  const act = (action, player = pays) => game.apply(player, read(player).version, action, read(player).day);
  const interact = (event = input, player = pays) => respond({ ...event, user: { id: player } }, app, scope, game);
  const control = (card, label) => card.components.flatMap(row => row.components).find(item => item.label === label);
  const click = (card, label) => {
    const item = control(card, label);
    assert.ok(item, label);
    return { ...button, customId: item.custom_id };
  };
  const press = (card, label, player = pays) => interact(click(card, label), player);
  const inquiry = async (player = pays) => {
    const theater = await press(await interact(input, player), '愚者之夜', player);
    const order = await press(theater, '查看首演樣票委託', player);
    return press(order, '查看樣票盤查', player);
  };
  const offer = async (player = pays) => press(await inquiry(player), offerLabel, player);
  const receipt = card => card.content.match(/收據 #\d+/)?.[0];

  for (const player of players) {
    completeTutorial(game, player);
    for (const action of ['honey-boat', 'honey-slip']) assert.ok(act(action, player).receipt);
  }
  now += dayLength;
  for (const player of players) assert.ok(act('honey-report', player).receipt);
  now += dayLength;
  for (const player of players) {
    assert.ok(act('ticket-order-accept-secret', player).receipt);
    assert.ok(act('ticket-order-pickup', player).receipt);
  }
  assert.equal(act(pay).receipt, undefined);
  assert.equal(act(refuse).receipt, undefined);
  assert.equal(draws, 5);
  assert.ok(act('ticket-order-deliver', legacy).receipt);
  const oldReport = read(legacy).profile.ticketOrder;
  assert.equal(oldReport.witnessReaction.outcome, 'reported');
  for (const player of [pays, lowCash, ignores, refuses]) {
    assert.ok(act('ticket-order-deliver', player).receipt);
    assert.equal(read(player).profile.ticketOrder.witnessReaction.outcome, 'demanded');
    assert.equal(read(player).profile.ticketOrder.hushDecision, undefined);
    assert.equal(read(player).profile.ticketOrder.inquiry, undefined);
  }
  const payer = read().profile;
  const poor = read(lowCash).profile;
  game.close();
  const db = new DatabaseSync(file);
  const save = db.prepare('UPDATE saves SET profile = ? WHERE player = ?');
  save.run(JSON.stringify({ ...payer, balance: 8 }), pays);
  save.run(JSON.stringify({ ...poor, balance: 7 }), lowCash);
  db.close();
  now++;
  game = reopen();

  assert.deepEqual(read(legacy).profile.ticketOrder, oldReport);
  assert.equal(control(await inquiry(legacy), offerLabel), undefined);
  assert.match(act(pay, legacy).notice, /本案沒有封口費提議/);
  const before = read();
  const preview = await offer();
  assert.match(preview.content, /劇院收票員.*付清 8 銀.*目前現金 8 銀/);
  assert.match(preview.content, /拒絕.*不扣款.*向守衛告發.*仍須核對物證/);
  assert.match(preview.content, /合法查證.*問守衛、核對封套與交接簿/);
  assert.deepEqual(read(), before);
  const payment = click(preview, payLabel);
  const competingRefusal = click(preview, refuseLabel);
  assert.equal(await interact(payment, lowCash), undefined);
  const paidCard = await interact(payment);
  const paidReceipt = receipt(paidCard);
  assert.ok(paidReceipt);
  assert.match(paidCard.content, /已收取 8 銀封口費.*保持沉默/);
  assert.equal(read().profile.balance, 0);
  assert.deepEqual(read().profile.ticketOrder.hushDecision, {
    event: payer.ticketOrder.seized.event, transferDay: payer.ticketOrder.seized.day, day: read().day,
    source: '劇院收票員', outcome: 'paid', paid: 8
  });
  assert.equal(read().profile.ticketOrder.inquiry, undefined);
  assert.match((await interact(competingRefusal)).content, /卡的進度已更新/);
  assert.match(act(pay).notice, /已有回覆/);
  let paidInquiry = await press(await inquiry(), rumor);
  paidInquiry = await press(paidInquiry, guard);
  assert.equal(control(paidInquiry, check), undefined);
  paidInquiry = await press(paidInquiry, evidence);
  assert.match((await press(paidInquiry, check)).content, /通緝 · 待陳述/);

  const beforeInsufficientCash = read(lowCash);
  const lowOffer = await offer(lowCash);
  assert.match(lowOffer.content, /現金還差 1 銀/);
  assert.equal(control(lowOffer, payLabel), undefined);
  assert.match(act(pay, lowCash).notice, /現金不足.*8 銀/);
  assert.deepEqual(read(lowCash), beforeInsufficientCash);
  let lowCard = await press(await inquiry(lowCash), rumor, lowCash);
  lowCard = await press(lowCard, guard, lowCash);
  const guardRecord = read(lowCash).profile.ticketOrder.inquiry.testimony;
  const refusal = click(await press(lowCard, offerLabel, lowCash), refuseLabel);
  lowCard = await interact(refusal, lowCash);
  const refusalReceipt = receipt(lowCard);
  assert.ok(refusalReceipt);
  assert.match(lowCard.content, /拒絕付款後.*告發[\s\S]*告發證詞｜劇院收票員/);
  const lowOrder = read(lowCash).profile.ticketOrder;
  assert.equal(lowOrder.hushDecision.outcome, 'refused');
  assert.equal(lowOrder.hushDecision.paid, 0);
  assert.equal(lowOrder.inquiry.witnessReport.transferDay, lowOrder.seized.day);
  assert.deepEqual(lowOrder.inquiry.testimony, guardRecord);
  assert.equal(lowOrder.inquiry.warrant, undefined);
  assert.equal(read(lowCash).profile.balance, 7);
  assert.match(act(refuse, lowCash).notice, /已有回覆/);

  let reported = await press(await offer(refuses), refuseLabel, refuses);
  assert.equal(control(reported, check), undefined);
  assert.match(act('ticket-order-inquiry-check', refuses).notice, /證詞與物證都要核對齊全/);
  reported = await press(reported, evidence, refuses);
  assert.match((await press(reported, check, refuses)).content, /通緝 · 待陳述/);
  assert.equal(read(refuses).profile.ticketOrder.inquiry.testimony, undefined);
  assert.equal(read(refuses).profile.ticketOrder.inquiry.rumor, undefined);

  let lawful = await press(await inquiry(ignores), rumor, ignores);
  lawful = await press(lawful, guard, ignores);
  lawful = await press(lawful, evidence, ignores);
  lawful = await press(lawful, check, ignores);
  assert.match(lawful.content, /提議已失效/);
  assert.equal(control(lawful, offerLabel), undefined);
  assert.match(act(pay, ignores).notice, /提議已失效/);
  assert.equal(read(ignores).profile.ticketOrder.hushDecision, undefined);
  assert.equal(read(ignores).profile.ticketOrder.inquiry.witnessReport, undefined);
  assert.ok(act('buy-bread', ignores).receipt);

  game.close();
  now += dayLength;
  game = reopen();
  for (const [player, event, original] of [[pays, payment, paidReceipt], [lowCash, refusal, refusalReceipt]]) {
    const settled = read(player);
    assert.equal(receipt(await interact(event, player)), original);
    assert.deepEqual(read(player), settled);
  }
  assert.deepEqual(game.receipts(pays).filter(entry => entry.label.includes('封口費')).map(entry => entry.silver), [-8]);
  assert.equal(game.receipts(lowCash).some(entry => entry.label.includes('封口費')), false);
  assert.equal(draws, 10);
});

test('a ticket witness contradiction needs matching material evidence and is filed only once', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'duskbell-ticket-witness-contradiction-'));
  const file = join(directory, 'test.sqlite');
  const dayLength = 86_400_000;
  let now = Date.parse('2026-12-27T04:59:59.999+08:00');
  let draws = 0;
  const reopen = () => openGame(file, () => now, () => {
    const roll = [0.1, 0.1, 0.1, 0.8, 0.5, 0.5][draws++];
    assert.notEqual(roll, undefined, 'only the three secret acceptances and three seizures may draw');
    return roll;
  });
  let game = reopen();
  t.after(() => {
    game.close();
    rmSync(directory, { recursive: true });
  });

  const traveler = '42';
  const legacy = '43';
  const mismatched = '44';
  const lawful = '45';
  const players = [traveler, legacy, mismatched, lawful];
  const deliver = '交付首演樣票';
  const evidence = '核對樣票封套與交接簿 · 查證 1 次';
  const guard = '詢問酒館外值勤守衛 · 查證 1 次';
  const compare = '比對收票員證詞與交接簿';
  const check = '請守衛核對證據';
  const compareAction = 'ticket-order-inquiry-compare-witness';
  const read = (player = traveler) => game.read(player);
  const act = (action, player = traveler) => game.apply(player, read(player).version, action, read(player).day);
  const interact = (event = input, player = traveler) => respond({ ...event, user: { id: player } }, app, scope, game);
  const control = (card, label) => card.components.flatMap(row => row.components).find(item => item.label === label);
  const click = (card, label) => {
    const item = control(card, label);
    assert.ok(item, label);
    return { ...button, customId: item.custom_id };
  };
  const press = (card, label, player = traveler) => interact(click(card, label), player);
  const order = async (player = traveler) => press(await press(await interact(input, player), '愚者之夜', player),
    '查看首演樣票委託', player);
  const inquiry = async (player = traveler) => press(await order(player), '查看樣票盤查', player);
  const receipt = card => card.content.match(/收據 #\d+/)?.[0];

  for (const player of players) {
    completeTutorial(game, player);
    for (const action of ['honey-boat', 'honey-slip']) assert.ok(act(action, player).receipt);
  }
  now += dayLength;
  for (const player of players) assert.ok(act('honey-report', player).receipt);
  now += dayLength;
  for (const player of players) {
    assert.ok(act(`ticket-order-accept-${player === lawful ? 'legal' : 'secret'}`, player).receipt);
    assert.ok(act('ticket-order-pickup', player).receipt);
  }
  assert.equal(act(compareAction).receipt, undefined);
  assert.equal(read().profile.ticketOrder.witnessReaction, undefined);
  assert.equal(draws, 3);

  assert.ok(act('ticket-order-deliver', legacy).receipt);
  const oldReport = read(legacy).profile.ticketOrder;
  assert.equal(oldReport.witnessReaction.outcome, 'reported');
  assert.ok(act('ticket-order-deliver', mismatched).receipt);
  for (const step of ['evidence', 'testimony']) assert.ok(act(`ticket-order-inquiry-${step}`, mismatched).receipt);
  const beforeComparison = read(mismatched);
  assert.match(act('ticket-order-inquiry-check', mismatched).notice, /先比對在場證詞與物證/);
  assert.equal(control(await inquiry(mismatched), check), undefined);
  assert.deepEqual(read(mismatched), beforeComparison);
  const unrelatedEvidence = structuredClone(beforeComparison.profile);
  unrelatedEvidence.ticketOrder.inquiry.evidence.transferDay = '2026-12-01';
  game.close();
  const db = new DatabaseSync(file);
  db.prepare('UPDATE saves SET profile = ? WHERE player = ?').run(JSON.stringify(unrelatedEvidence), mismatched);
  db.close();
  now++;
  game = reopen();

  assert.deepEqual(read(legacy).profile.ticketOrder, oldReport);
  let oldCard = await inquiry(legacy);
  assert.match(oldCard.content, /主動向守衛告發/);
  assert.equal(control(oldCard, compare), undefined);
  oldCard = await press(oldCard, evidence, legacy);
  assert.ok(receipt(await press(oldCard, check, legacy)));
  const wrongIncident = read(mismatched);
  assert.equal(control(await inquiry(mismatched), compare), undefined);
  assert.match(act(compareAction, mismatched).notice, /先查證物證/);
  assert.deepEqual(read(mismatched), wrongIncident);
  assert.ok(act('ticket-order-deliver', lawful).receipt);
  assert.equal(read(lawful).profile.ticketOrder.witnessReaction, undefined);

  const handoff = click(await order(), deliver);
  const handoffReceipt = receipt(await interact(handoff));
  assert.ok(handoffReceipt);
  const filed = read().profile.ticketOrder;
  assert.equal(filed.witnessReaction.outcome, 'lied');
  assert.deepEqual(Object.keys(filed.inquiry), ['witnessAccount']);
  assert.match(filed.inquiry.witnessAccount.text, /登記的收件人就是那位酒館掮客/);
  let card = await inquiry();
  assert.match(card.content, /在場證詞｜劇院收票員/);
  assert.doesNotMatch(card.content, /證詞矛盾/);
  assert.equal(control(card, compare), undefined);
  assert.match(act(compareAction).notice, /先查證物證/);
  assert.ok(act('buy-bread').receipt);

  card = await press(await inquiry(), '聽散場傳聞 · 免費');
  card = await press(card, evidence);
  const comparison = click(card, compare);
  assert.equal(await interact(comparison, mismatched), undefined);
  const before = read();
  card = await interact(comparison);
  const comparisonReceipt = receipt(card);
  assert.ok(comparisonReceipt);
  assert.match(card.content, /證詞矛盾.*只登記商會檔案員/);
  assert.equal(control(card, check), undefined);
  assert.equal(control(card, compare), undefined);
  assert.match(act('ticket-order-inquiry-check').notice, /證詞與物證都要核對齊全/);
  const { witnessComparison, ...originalRecords } = read().profile.ticketOrder.inquiry;
  assert.deepEqual(originalRecords, before.profile.ticketOrder.inquiry);
  assert.equal(witnessComparison.transferDay, filed.seized.day);
  assert.equal(witnessComparison.event, filed.seized.event);
  assert.equal(witnessComparison.evidenceSource, originalRecords.evidence.source);
  assert.deepEqual(read().profile.investigations, before.profile.investigations);
  assert.match(act(compareAction).notice, /矛盾已入卷/);

  card = await press(card, guard);
  assert.equal(read().profile.ticketOrder.inquiry.warrant, undefined);
  const warrant = click(card, check);
  card = await interact(warrant);
  const warrantReceipt = receipt(card);
  assert.ok(warrantReceipt);
  assert.match(card.content, /通緝 · 待陳述/);
  fileTicketTransfer(game, traveler);
  card = await press(await inquiry(), '提交書面申辯');
  assert.match((await press(card, '確認守衛裁決 · 實扣 18 銀')).content, /排除與交接簿不符的陳述/);

  game.close();
  now += dayLength;
  game = reopen();
  const settled = read();
  for (const [event, original] of [[handoff, handoffReceipt], [comparison, comparisonReceipt], [warrant, warrantReceipt]]) {
    assert.equal(receipt(await interact(event)), original);
  }
  assert.deepEqual(read(), settled);
  assert.equal(draws, 6);
});

test('wanted ticket orders accept surrender on old saves without bypassing proof or charging twice', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'duskbell-ticket-surrender-'));
  const file = join(directory, 'test.sqlite');
  const dayLength = 86_400_000;
  let now = Date.parse('2026-12-27T04:59:59.999+08:00');
  const reopen = () => openGame(file, () => now, () => 0.1);
  let game = reopen();
  t.after(() => {
    game.close();
    rmSync(directory, { recursive: true });
  });

  const lowCash = '42';
  const defended = '43';
  const mismatched = '44';
  const players = [lowCash, defended, mismatched];
  const surrenderAction = 'ticket-order-inquiry-surrender';
  const surrenderLabel = '向守衛自首';
  const defenseLabel = '提交書面申辯';
  const read = (player = lowCash) => game.read(player);
  const act = (action, player = lowCash) => game.apply(player, read(player).version, action, read(player).day);
  const interact = (event = input, player = lowCash) => respond({ ...event, user: { id: player } }, app, scope, game);
  const control = (card, label) => card.components.flatMap(row => row.components).find(item => item.label === label);
  const click = (card, label) => {
    const item = control(card, label);
    assert.ok(item, label);
    return { ...button, customId: item.custom_id };
  };
  const press = (card, label, player = lowCash) => interact(click(card, label), player);
  const inquiryCard = async (player = lowCash) => {
    let card = await press(await interact(input, player), '愚者之夜', player);
    card = await press(card, '查看首演樣票委託', player);
    return press(card, '查看樣票盤查', player);
  };
  const receipt = card => card.content.match(/收據 #\d+/)?.[0];

  for (const player of players) {
    completeTutorial(game, player);
    for (const action of ['honey-boat', 'honey-slip']) assert.ok(act(action, player).receipt);
  }
  now += dayLength;
  for (const player of players) assert.ok(act('honey-report', player).receipt);
  assert.equal(act(surrenderAction).receipt, undefined);
  now += dayLength;
  for (const player of players) {
    for (const action of ['ticket-order-accept-secret', 'ticket-order-pickup', 'ticket-order-deliver']) {
      assert.ok(act(action, player).receipt);
    }
    assert.equal(control(await inquiryCard(player), surrenderLabel), undefined);
    for (const step of ['rumor', 'testimony', 'evidence']) assert.ok(act(`ticket-order-inquiry-${step}`, player).receipt);
    assert.equal(control(await inquiryCard(player), surrenderLabel), undefined);
    assert.match(act(surrenderAction, player).notice, /發出這筆案件的通緝後/);
    assert.ok(act('ticket-order-inquiry-check', player).receipt);
  }
  assert.ok(act('ticket-order-inquiry-defense', defended).receipt);
  const legacy = new Map(players.map(player => [player, read(player).profile]));
  for (const profile of legacy.values()) assert.equal(profile.ticketOrder.inquiry.surrender, undefined);
  game.close();

  const db = new DatabaseSync(file);
  const save = db.prepare('UPDATE saves SET profile = ? WHERE player = ?');
  save.run(JSON.stringify({ ...legacy.get(lowCash), balance: 7 }), lowCash);
  const unrelatedEvidence = structuredClone(legacy.get(mismatched));
  unrelatedEvidence.ticketOrder.inquiry.evidence.transferDay = '2026-12-01';
  save.run(JSON.stringify(unrelatedEvidence), mismatched);
  db.close();
  game = reopen();

  const beforeSurrender = read().profile;
  assert.match(act('ticket-order-inquiry-verdict').notice, /書面申辯、自首或證人證詞入卷後/);
  let card = await inquiryCard();
  assert.ok(control(card, defenseLabel));
  assert.match(card.content, /自首時只記錄陳述.*核對證詞與物證後裁決/);
  const surrenderEvent = click(card, surrenderLabel);
  assert.equal(await interact(surrenderEvent, defended), undefined);
  card = await interact(surrenderEvent);
  const surrenderReceipt = receipt(card);
  assert.ok(surrenderReceipt);
  assert.match(card.content, /通緝 · 自首已入卷/);
  assert.ok(control(card, defenseLabel));
  assert.equal(control(card, surrenderLabel), undefined);
  const { surrender, ...unchangedInquiry } = read().profile.ticketOrder.inquiry;
  assert.equal(surrender.transferDay, beforeSurrender.ticketOrder.seized.day);
  assert.equal(surrender.event, beforeSurrender.ticketOrder.seized.event);
  assert.match(surrender.statement, /我來說明經過/);
  assert.deepEqual(unchangedInquiry, beforeSurrender.ticketOrder.inquiry);
  assert.equal(read().profile.balance, 7);
  assert.equal(act(surrenderAction).receipt, undefined);
  assert.equal(act('ticket-order-remedy').receipt, undefined);
  assert.ok(act('life-gather').receipt);

  const withBoth = await press(await inquiryCard(defended), surrenderLabel, defended);
  assert.match(withBoth.content, /自首與申辯已入卷/);
  assert.deepEqual(read(defended).profile.ticketOrder.inquiry.defense, legacy.get(defended).ticketOrder.inquiry.defense);
  assert.equal(read(defended).profile.balance, legacy.get(defended).balance);

  fileTicketTransfer(game, mismatched);
  const insufficient = await press(await inquiryCard(mismatched), surrenderLabel, mismatched);
  const cleared = await press(insufficient, '確認守衛裁決 · 實扣 0 銀', mismatched);
  assert.match(cleared.content, /裁決 · 證據不足/);
  assert.equal(read(mismatched).profile.balance, legacy.get(mismatched).balance);

  fileTicketTransfer(game, lowCash);
  const confirmVerdict = '確認守衛裁決 · 實扣 7 銀';
  const staleVerdict = click(await inquiryCard(), confirmVerdict);
  now++;
  card = await interact(staleVerdict);
  assert.match(card.content, /裁決確認已跨日/);
  assert.equal(read().profile.balance, 7);
  const verdictEvent = click(card, confirmVerdict);
  card = await interact(verdictEvent);
  const verdictReceipt = receipt(card);
  assert.ok(verdictReceipt);
  assert.match(card.content, /擅改樣票去向成立[\s\S]*罰款 18 銀，實扣 7 銀。通緝解除/);
  assert.equal(control(card, surrenderLabel), undefined);
  assert.equal(act(surrenderAction).receipt, undefined);
  assert.equal(act('ticket-order-inquiry-verdict').receipt, undefined);
  card = await press(card, '交還劇院樣票');
  assert.match(card.content, /補救完成.*原票已交還劇院票房/);
  assert.equal(read().profile.balance, 0);
  assert.equal(read().profile.reportDay, beforeSurrender.reportDay);

  game.close();
  now += dayLength;
  game = reopen();
  const settled = read();
  assert.equal(receipt(await interact(surrenderEvent)), surrenderReceipt);
  assert.equal(receipt(await interact(verdictEvent)), verdictReceipt);
  assert.deepEqual(read(), settled);
  const fines = game.receipts(lowCash).filter(entry => entry.label.includes('裁決成立'));
  assert.deepEqual(fines.map(entry => entry.silver), [-7]);
});

test('the theater ticket witness files once on old warrants and a judgment still requires the original proof', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'duskbell-ticket-witness-'));
  const file = join(directory, 'test.sqlite');
  const dayLength = 86_400_000;
  let now = Date.parse('2026-12-27T04:59:59.999+08:00');
  const reopen = () => openGame(file, () => now, () => 0.1);
  let game = reopen();
  t.after(() => {
    game.close();
    rmSync(directory, { recursive: true });
  });

  const traveler = '42';
  const mismatched = '43';
  const witnessAction = 'ticket-order-inquiry-witness';
  const witnessLabel = '請劇院收票員作證';
  const read = (player = traveler) => game.read(player);
  const act = (action, player = traveler) => game.apply(player, read(player).version, action, read(player).day);
  const interact = (event = input, player = traveler) => respond({ ...event, user: { id: player } }, app, scope, game);
  const control = (card, label) => card.components.flatMap(row => row.components).find(item => item.label === label);
  const click = (card, label) => {
    const item = control(card, label);
    assert.ok(item, label);
    return { ...button, customId: item.custom_id };
  };
  const press = (card, label, player = traveler) => interact(click(card, label), player);
  const inquiryCard = async (player = traveler) => {
    const theater = await press(await interact(input, player), '愚者之夜', player);
    const order = await press(theater, '查看首演樣票委託', player);
    return press(order, '查看樣票盤查', player);
  };
  const receipt = card => card.content.match(/收據 #\d+/)?.[0];

  for (const player of [traveler, mismatched]) {
    completeTutorial(game, player);
    for (const action of ['honey-boat', 'honey-slip']) assert.ok(act(action, player).receipt);
  }
  now += dayLength;
  for (const player of [traveler, mismatched]) assert.ok(act('honey-report', player).receipt);
  assert.equal(act(witnessAction).receipt, undefined);
  now += dayLength;
  for (const player of [traveler, mismatched]) {
    for (const action of ['ticket-order-accept-secret', 'ticket-order-pickup', 'ticket-order-deliver']) {
      assert.ok(act(action, player).receipt);
    }
    assert.equal(control(await inquiryCard(player), witnessLabel), undefined);
    for (const step of ['rumor', 'testimony', 'evidence']) assert.ok(act(`ticket-order-inquiry-${step}`, player).receipt);
    assert.equal(control(await inquiryCard(player), witnessLabel), undefined);
    assert.match(act(witnessAction, player).notice, /發出這筆案件的通緝後/);
    assert.ok(act('ticket-order-inquiry-check', player).receipt);
  }
  for (const step of ['surrender', 'defense']) assert.ok(act(`ticket-order-inquiry-${step}`, mismatched).receipt);
  const legacy = read().profile;
  const unrelatedTestimony = read(mismatched).profile;
  unrelatedTestimony.ticketOrder.inquiry.testimony.source = '等候散場的觀眾';
  assert.equal(legacy.ticketOrder.inquiry.witness, undefined);
  assert.equal(unrelatedTestimony.ticketOrder.inquiry.witness, undefined);
  game.close();
  const db = new DatabaseSync(file);
  db.prepare('UPDATE saves SET profile = ? WHERE player = ?').run(JSON.stringify(unrelatedTestimony), mismatched);
  db.close();
  game = reopen();

  let card = await inquiryCard();
  assert.match(card.content, /劇院收票員當時在酒館交件處.*證詞入卷不扣款/);
  const witnessEvent = click(card, witnessLabel);
  assert.equal(await interact(witnessEvent, mismatched), undefined);
  card = await interact(witnessEvent);
  const witnessReceipt = receipt(card);
  assert.ok(witnessReceipt);
  assert.match(card.content, /證人證詞已入卷[\s\S]*在場證詞｜劇院收票員/);
  assert.ok(control(card, '向守衛自首'));
  assert.ok(control(card, '提交書面申辯'));
  assert.equal(control(card, witnessLabel), undefined);
  const { witness, ...originalInquiry } = read().profile.ticketOrder.inquiry;
  assert.deepEqual(originalInquiry, legacy.ticketOrder.inquiry);
  assert.equal(witness.source, '劇院收票員');
  assert.equal(witness.at, legacy.ticketOrder.seized.at);
  assert.equal(witness.event, legacy.ticketOrder.seized.event);
  assert.equal(witness.transferDay, legacy.ticketOrder.seized.day);
  assert.match(witness.statement, /守衛當場扣下票封/);
  assert.equal(read().profile.balance, legacy.balance);
  assert.deepEqual(read().profile.investigations, legacy.investigations);
  assert.match(act(witnessAction).notice, /證詞已入卷/);
  assert.equal(receipt(await interact(witnessEvent)), witnessReceipt);
  assert.equal(act('ticket-order-remedy').receipt, undefined);
  assert.ok(act('life-gather').receipt);

  fileTicketTransfer(game, mismatched);
  const noProof = await press(await inquiryCard(mismatched), witnessLabel, mismatched);
  assert.match(noProof.content, /自首、申辯與證人證詞已入卷/);
  const cleared = await press(noProof, '確認守衛裁決 · 實扣 0 銀', mismatched);
  assert.match(cleared.content, /證人查核[\s\S]*裁決 · 證據不足/);
  assert.equal(read(mismatched).profile.balance, unrelatedTestimony.balance);

  fileTicketTransfer(game, traveler);
  const confirm = '確認守衛裁決 · 實扣 18 銀';
  const staleVerdict = click(await inquiryCard(), confirm);
  game.close();
  now++;
  game = reopen();
  card = await interact(staleVerdict);
  assert.match(card.content, /裁決確認已跨日/);
  assert.equal(read().profile.balance, legacy.balance);
  const verdictEvent = click(card, confirm);
  card = await interact(verdictEvent);
  const verdictReceipt = receipt(card);
  assert.ok(verdictReceipt);
  assert.match(card.content, /證人查核[\s\S]*擅改樣票去向成立/);
  assert.equal(read().profile.ticketOrder.inquiry.verdict.witnessReviewed, witness.source);
  assert.equal(control(card, witnessLabel), undefined);
  assert.equal(act(witnessAction).receipt, undefined);
  assert.equal(act('ticket-order-inquiry-verdict').receipt, undefined);
  assert.ok(control(card, '交還劇院樣票'));

  game.close();
  now += dayLength;
  game = reopen();
  const settled = read();
  assert.equal(receipt(await interact(witnessEvent)), witnessReceipt);
  assert.equal(receipt(await interact(verdictEvent)), verdictReceipt);
  assert.deepEqual(read(), settled);
  assert.equal(settled.profile.balance, legacy.balance - 18);
  assert.deepEqual(game.receipts(traveler).filter(entry => entry.label.includes('裁決成立')).map(entry => entry.silver), [-18]);
});

test('a voluntary ticket sentence starts once after a conviction and only pauses black-market delivery until expiry', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'duskbell-ticket-sentence-'));
  const file = join(directory, 'test.sqlite');
  const dayLength = 86_400_000;
  let now = Date.parse('2026-12-27T04:59:59.999+08:00');
  const reopen = () => openGame(file, () => now, () => 0.1);
  let game = reopen();
  t.after(() => {
    game.close();
    rmSync(directory, { recursive: true });
  });

  const serving = '42';
  const lawful = '43';
  const declining = '44';
  const cleared = '45';
  const convicted = [serving, lawful, declining];
  const players = [...convicted, cleared];
  const sentenceAction = 'ticket-order-inquiry-sentence-confirm';
  const viewSentence = '查看主動服刑';
  const confirmSentence = '確認主動服刑';
  const blackMarketAction = 'case-black-market-confirm';
  const blackMarketLabel = '確認交付拓片 · +52 銀';
  const read = (player = serving) => game.read(player);
  const act = (action, player = serving) => game.apply(player, read(player).version, action, read(player).day);
  const interact = (event = input, player = serving) => respond({ ...event, user: { id: player } }, app, scope, game);
  const control = (card, label) => card.components.flatMap(row => row.components).find(item => item.label === label);
  const click = (card, label) => {
    const item = control(card, label);
    assert.ok(item, label);
    return { ...button, customId: item.custom_id };
  };
  const press = (card, label, player = serving) => interact(click(card, label), player);
  const inquiry = async (player = serving) => {
    const theater = await press(await interact(input, player), '愚者之夜', player);
    const order = await press(theater, '查看首演樣票委託', player);
    return press(order, '查看樣票盤查', player);
  };
  const purse = async (player = serving) => press(await interact(input, player), '繼續查案', player);
  const blackMarket = async (player = serving) => press(await purse(player), '查看黑市委託', player);
  const receipt = card => card.content.match(/收據 #\d+/)?.[0];

  for (const player of players) {
    completeTutorial(game, player);
    for (const action of ['honey-boat', 'honey-slip']) assert.ok(act(action, player).receipt);
  }
  now += dayLength;
  for (const player of players) assert.ok(act('honey-report', player).receipt);
  now += dayLength;
  for (const player of players) {
    for (const action of ['ticket-order-accept-secret', 'ticket-order-pickup', 'ticket-order-deliver',
      'ticket-order-inquiry-rumor', 'ticket-order-inquiry-testimony', 'ticket-order-inquiry-evidence',
      'ticket-order-inquiry-check', 'ticket-order-inquiry-defense']) assert.ok(act(action, player).receipt);
  }
  assert.equal(control(await inquiry(), viewSentence), undefined);
  assert.match(act(sentenceAction).notice, /裁決成立後才可選擇服刑/);
  for (const player of convicted) {
    fileTicketTransfer(game, player);
    assert.ok(act('ticket-order-inquiry-verdict', player).receipt);
  }
  const legacy = read();
  assert.equal(legacy.profile.ticketOrder.sentence, undefined);
  const insufficient = read(cleared).profile;
  insufficient.ticketOrder.inquiry.evidence.source = '另一案的交接簿';
  game.close();
  const db = new DatabaseSync(file);
  db.prepare('UPDATE saves SET profile = ? WHERE player = ?').run(JSON.stringify(insufficient), cleared);
  db.close();
  game = reopen();
  assert.deepEqual(read(), legacy);
  fileTicketTransfer(game, cleared);
  assert.ok(act('ticket-order-inquiry-verdict', cleared).receipt);
  assert.equal(read(cleared).profile.ticketOrder.inquiry.verdict.outcome, 'insufficient');
  assert.equal(control(await inquiry(cleared), viewSentence), undefined);
  assert.match(act(sentenceAction, cleared).notice, /裁決成立後才可選擇服刑/);

  now += dayLength;
  for (const player of convicted) {
    for (const action of ['case-accept', 'case-witness', 'case-evidence']) assert.ok(act(action, player).receipt);
  }
  const before = read();
  const preview = await press(await inquiry(), viewSentence);
  assert.match(preview.content, /服刑時間.*包含確認當日與次一遊戲日.*2026-12-31 05:00/);
  assert.match(preview.content, /期間影響.*黑市交割.*合法委託、交易、生活與王陵探索照常/);
  assert.match(preview.content, /罰款依原裁決.*交還樣票照原流程/);
  assert.ok(control(await press(preview, '回到樣票盤查'), '交還劇院樣票'));
  assert.deepEqual(read(), before);
  assert.ok(control(await blackMarket(), blackMarketLabel));
  const stale = click(preview, confirmSentence);
  assert.equal(await interact(stale, lawful), undefined);
  now++;
  let card = await interact(stale);
  assert.match(card.content, /確認卡已跨日[\s\S]*2027-01-01 05:00/);
  assert.deepEqual(read().profile, before.profile);

  const confirm = click(card, confirmSentence);
  card = await interact(confirm);
  const originalReceipt = receipt(card);
  assert.ok(originalReceipt);
  assert.match(card.content, /服刑中.*2027-01-01 05:00/);
  assert.equal(control(card, viewSentence), undefined);
  const { sentence, ...originalOrder } = read().profile.ticketOrder;
  assert.deepEqual(sentence, { event: originalOrder.seized.event, transferDay: originalOrder.seized.day,
    day: '2026-12-30', endsOn: '2027-01-01' });
  assert.deepEqual(originalOrder, before.profile.ticketOrder);
  assert.equal(read().profile.balance, before.profile.balance);
  assert.equal(read().profile.reportDay, before.profile.reportDay);
  assert.match(act(sentenceAction).notice, /已有服刑紀錄/);
  assert.equal(receipt(await interact(confirm)), originalReceipt);
  assert.ok(await press(card, '交還劇院樣票'));
  assert.equal(read().profile.ticketOrder.remedy.to, '劇院票房');
  assert.ok(act('life-gather').receipt);

  let lawfulCard = await press(await inquiry(lawful), '交還劇院樣票', lawful);
  lawfulCard = await press(lawfulCard, viewSentence, lawful);
  assert.ok(receipt(await press(lawfulCard, confirmSentence, lawful)));
  assert.ok(receipt(await press(await purse(lawful), '歸還錢袋並交差 · +30 銀', lawful)));
  const declinePreview = await press(await inquiry(declining), viewSentence, declining);
  await press(declinePreview, '回到樣票盤查', declining);
  assert.ok(receipt(await press(await blackMarket(declining), blackMarketLabel, declining)));
  assert.equal(read(declining).profile.ticketOrder.sentence, undefined);

  for (const elapsed of [0, 2 * dayLength - 1]) {
    if (elapsed) {
      now += elapsed;
      game.close();
      game = reopen();
    }
    const paused = await blackMarket();
    assert.match(paused.content, /服刑期間暫停封記拓片的黑市交割.*2027-01-01 05:00/);
    assert.equal(control(paused, blackMarketLabel), undefined);
    const waiting = read();
    assert.match(act(blackMarketAction).notice, /服刑期間暫停/);
    assert.deepEqual(read(), waiting);
  }
  now++;
  assert.match((await inquiry()).content, /服刑期滿/);
  assert.match(act(sentenceAction).notice, /已有服刑紀錄/);
  const settled = read();
  assert.equal(receipt(await interact(confirm)), originalReceipt);
  assert.deepEqual(read(), settled);
  assert.ok(receipt(await press(await blackMarket(), blackMarketLabel)));
  assert.deepEqual(read().profile.ticketOrder.sentence, sentence);
  assert.deepEqual(game.receipts(serving).filter(entry => entry.label.includes('裁決成立')).map(entry => entry.silver), [-18]);
});

test('ticket buyback changes custody once and keeps the free return available after either verdict', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'duskbell-ticket-buyback-'));
  const file = join(directory, 'test.sqlite');
  const dayLength = 86_400_000;
  let now = Date.parse('2026-12-27T04:59:59.999+08:00');
  const reopen = () => openGame(file, () => now, () => 0.1);
  let game = reopen();
  t.after(() => {
    game.close();
    rmSync(directory, { recursive: true });
  });

  const pays = '42';
  const lowCash = '43';
  const returned = '44';
  const players = [pays, lowCash, returned];
  const viewBuyback = '查看買回樣票';
  const confirmBuyback = '確認買回樣票 · −10 銀';
  const buybackAction = 'ticket-order-inquiry-buyback-confirm';
  const returnLabel = '交還劇院樣票';
  const read = (player = pays) => game.read(player);
  const act = (action, player = pays) => game.apply(player, read(player).version, action, read(player).day);
  const interact = (event = input, player = pays) => respond({ ...event, user: { id: player } }, app, scope, game);
  const control = (card, label) => card.components.flatMap(row => row.components).find(item => item.label === label);
  const click = (card, label) => {
    const item = control(card, label);
    assert.ok(item, label);
    return { ...button, customId: item.custom_id };
  };
  const press = (card, label, player = pays) => interact(click(card, label), player);
  const order = async (player = pays) => press(await press(await interact(input, player), '愚者之夜', player),
    '查看首演樣票委託', player);
  const inquiry = async (player = pays) => press(await order(player), '查看樣票盤查', player);
  const receipt = card => card.content.match(/收據 #\d+/)?.[0];

  for (const player of players) {
    completeTutorial(game, player);
    for (const action of ['honey-boat', 'honey-slip']) assert.ok(act(action, player).receipt);
  }
  now += dayLength;
  for (const player of players) assert.ok(act('honey-report', player).receipt);
  now += dayLength;
  for (const player of players) {
    for (const action of ['ticket-order-accept-secret', 'ticket-order-pickup', 'ticket-order-deliver',
      'ticket-order-inquiry-rumor', 'ticket-order-inquiry-testimony', 'ticket-order-inquiry-evidence',
      'ticket-order-inquiry-check', 'ticket-order-inquiry-defense']) assert.ok(act(action, player).receipt);
    fileTicketTransfer(game, player);
  }
  assert.equal(control(await inquiry(), viewBuyback), undefined);
  assert.match(act(buybackAction).notice, /裁決後才可買回/);
  for (const player of [pays, returned]) assert.ok(act('ticket-order-inquiry-verdict', player).receipt);
  assert.ok(act('ticket-order-remedy', returned).receipt);
  const oldVerdict = read().profile;
  const oldReturn = read(returned).profile.ticketOrder;
  assert.equal(oldVerdict.ticketOrder.buyback, undefined);
  assert.equal(oldReturn.buyback, undefined);
  const insufficient = read(lowCash).profile;
  insufficient.ticketOrder.inquiry.evidence.source = '另一案的交接簿';
  game.close();
  const db = new DatabaseSync(file);
  const save = db.prepare('UPDATE saves SET profile = ? WHERE player = ?');
  save.run(JSON.stringify({ ...oldVerdict, balance: 10 }), pays);
  save.run(JSON.stringify({ ...insufficient, balance: 9 }), lowCash);
  db.close();
  now++;
  game = reopen();
  assert.deepEqual(read().profile.ticketOrder, oldVerdict.ticketOrder);
  assert.deepEqual(read(returned).profile.ticketOrder, oldReturn);
  assert.equal(control(await inquiry(returned), viewBuyback), undefined);
  assert.match(act(buybackAction, returned).notice, /已交還劇院票房/);

  assert.ok(act('ticket-order-inquiry-verdict', lowCash).receipt);
  assert.equal(read(lowCash).profile.ticketOrder.inquiry.verdict.outcome, 'insufficient');
  const poor = read(lowCash);
  const lowOffer = await press(await inquiry(lowCash), viewBuyback, lowCash);
  assert.match(lowOffer.content, /現金還差 1 銀/);
  assert.equal(control(lowOffer, confirmBuyback), undefined);
  assert.match(act(buybackAction, lowCash).notice, /現金不足.*10 銀/);
  assert.deepEqual(read(lowCash), poor);
  const freeReturn = await press(lowOffer, '回到樣票盤查', lowCash);
  assert.ok(receipt(await press(freeReturn, returnLabel, lowCash)));
  assert.equal(read(lowCash).profile.balance, 9);
  assert.equal(read(lowCash).profile.ticketOrder.buyback, undefined);
  assert.equal(read(lowCash).profile.ticketOrder.remedy.from, '酒館外值勤守衛');

  const beforePay = read();
  const offer = await press(await inquiry(), viewBuyback);
  assert.match(offer.content, /酒館外值勤守衛一次付清 10 銀.*目前現金 10 銀/);
  assert.match(offer.content, /樣票去向.*守衛保管.*買回後由你代管/);
  assert.match(offer.content, /後續影響.*交還劇院後才會依原規則處理聲望/);
  assert.ok(control(await press(offer, '回到樣票盤查'), returnLabel));
  assert.deepEqual(read(), beforePay);
  const payment = click(offer, confirmBuyback);
  assert.equal(await interact(payment, lowCash), undefined);
  const paid = await interact(payment);
  const paymentReceipt = receipt(paid);
  assert.ok(paymentReceipt);
  assert.match(paid.content, /買回樣票.*支付 10 銀/);
  assert.equal(control(paid, viewBuyback), undefined);
  assert.deepEqual(read().profile, { ...beforePay.profile, balance: 0, ticketOrder: {
    ...beforePay.profile.ticketOrder, buyback: {
      event: oldVerdict.ticketOrder.seized.event, transferDay: oldVerdict.ticketOrder.seized.day, day: beforePay.day,
      from: '酒館外值勤守衛', to: '旅人代管', paid: 10
    }
  } });
  assert.match(act(buybackAction).notice, /已買回原票/);
  assert.match((await order()).content, /原票已買回，目前由你代管/);
  assert.match((await press(paid, '回訪劇院票房')).content, /原票由你代管/);

  game.close();
  now += dayLength;
  game = reopen();
  const afterPay = read();
  assert.equal(receipt(await interact(payment)), paymentReceipt);
  assert.deepEqual(read(), afterPay);
  const returnEvent = click(await inquiry(), returnLabel);
  const returnReceipt = receipt(await interact(returnEvent));
  assert.ok(returnReceipt);
  assert.equal(read().profile.ticketOrder.remedy.from, '旅人代管');
  assert.equal(read().profile.ticketOrder.remedy.to, '劇院票房');
  assert.equal(read().profile.standing.theater, 0);
  assert.equal(read().profile.balance, 0);
  assert.match(act(buybackAction).notice, /已交還劇院票房/);

  game.close();
  now += dayLength;
  game = reopen();
  const settled = read();
  assert.equal(receipt(await interact(payment)), paymentReceipt);
  assert.equal(receipt(await interact(returnEvent)), returnReceipt);
  assert.deepEqual(read(), settled);
  assert.deepEqual(game.receipts(pays).filter(entry => entry.label.includes('買回首演樣票')).map(entry => entry.silver), [-10]);
});

test('ticket compensation is optional after conviction and charges the full price once on old saves', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'duskbell-ticket-compensation-'));
  const file = join(directory, 'test.sqlite');
  const dayLength = 86_400_000;
  let now = Date.parse('2026-12-27T04:59:59.999+08:00');
  const reopen = () => openGame(file, () => now, () => 0.1);
  let game = reopen();
  t.after(() => {
    game.close();
    rmSync(directory, { recursive: true });
  });

  const lowCash = '42';
  const exactCash = '43';
  const cleared = '44';
  const players = [lowCash, exactCash, cleared];
  const compensationAction = 'ticket-order-inquiry-compensation-confirm';
  const viewCompensation = '查看劇院賠償';
  const confirmCompensation = '確認賠償 · −12 銀';
  const read = (player = lowCash) => game.read(player);
  const act = (action, player = lowCash) => game.apply(player, read(player).version, action, read(player).day);
  const interact = (event = input, player = lowCash) => respond({ ...event, user: { id: player } }, app, scope, game);
  const control = (card, label) => card.components.flatMap(row => row.components).find(item => item.label === label);
  const click = (card, label) => {
    const item = control(card, label);
    assert.ok(item, label);
    return { ...button, customId: item.custom_id };
  };
  const press = (card, label, player = lowCash) => interact(click(card, label), player);
  const inquiry = async (player = lowCash) => {
    const theater = await press(await interact(input, player), '愚者之夜', player);
    const order = await press(theater, '查看首演樣票委託', player);
    return press(order, '查看樣票盤查', player);
  };
  const offer = async (player = lowCash) => press(await inquiry(player), viewCompensation, player);
  const receipt = card => card.content.match(/收據 #\d+/)?.[0];

  for (const player of players) {
    completeTutorial(game, player);
    for (const action of ['honey-boat', 'honey-slip']) assert.ok(act(action, player).receipt);
  }
  now += dayLength;
  for (const player of players) assert.ok(act('honey-report', player).receipt);
  now += dayLength;
  for (const player of players) {
    for (const action of ['ticket-order-accept-secret', 'ticket-order-pickup', 'ticket-order-deliver',
      'ticket-order-inquiry-rumor', 'ticket-order-inquiry-testimony', 'ticket-order-inquiry-evidence',
      'ticket-order-inquiry-check', 'ticket-order-inquiry-defense']) assert.ok(act(action, player).receipt);
  }
  assert.equal(control(await inquiry(), viewCompensation), undefined);
  assert.match(act(compensationAction).notice, /裁決成立後才可向劇院賠償/);
  for (const player of [lowCash, exactCash]) {
    fileTicketTransfer(game, player);
    assert.ok(act('ticket-order-inquiry-verdict', player).receipt);
  }
  assert.ok(act('ticket-order-inquiry-sentence-confirm', exactCash).receipt);
  assert.ok(act('ticket-order-remedy', exactCash).receipt);

  const lowLegacy = read().profile;
  const exactLegacy = read(exactCash).profile;
  assert.equal(lowLegacy.ticketOrder.compensation, undefined);
  assert.equal(exactLegacy.ticketOrder.compensation, undefined);
  const insufficient = read(cleared).profile;
  insufficient.ticketOrder.inquiry.evidence.source = '另一案的交接簿';
  game.close();
  const db = new DatabaseSync(file);
  const save = db.prepare('UPDATE saves SET profile = ? WHERE player = ?');
  save.run(JSON.stringify({ ...lowLegacy, balance: 11 }), lowCash);
  save.run(JSON.stringify({ ...exactLegacy, balance: 12 }), exactCash);
  save.run(JSON.stringify(insufficient), cleared);
  db.close();
  game = reopen();

  fileTicketTransfer(game, cleared);
  assert.ok(act('ticket-order-inquiry-verdict', cleared).receipt);
  assert.equal(read(cleared).profile.ticketOrder.inquiry.verdict.outcome, 'insufficient');
  assert.equal(control(await inquiry(cleared), viewCompensation), undefined);
  assert.match(act(compensationAction, cleared).notice, /裁決成立後才可向劇院賠償/);

  const poor = read();
  const lowOffer = await offer();
  assert.match(lowOffer.content, /劇院票房一次付清 12 銀.*目前現金 11 銀/);
  assert.match(lowOffer.content, /用途.*更換樣票封套及補登交接紀錄/);
  assert.match(lowOffer.content, /原罰款依裁決記錄.*主動服刑與交還樣票.*合法活動照常/);
  assert.match(lowOffer.content, /現金還差 1 銀/);
  assert.equal(control(lowOffer, confirmCompensation), undefined);
  assert.match(act(compensationAction).notice, /現金不足/);
  assert.ok(control(await press(lowOffer, '回到樣票盤查'), '交還劇院樣票'));
  assert.deepEqual(read(), poor);

  const exactEvent = click(await offer(exactCash), confirmCompensation);
  assert.equal(await interact(exactEvent), undefined);
  const exactPaid = await interact(exactEvent, exactCash);
  const exactReceipt = receipt(exactPaid);
  assert.ok(exactReceipt);
  assert.match(exactPaid.content, /賠償完成.*劇院票房已收 12 銀/);
  assert.match(exactPaid.content, /服刑中/);
  assert.match(exactPaid.content, /補救完成/);
  assert.equal(read(exactCash).profile.balance, 0);
  const { compensation: exactRecord, ...exactOrder } = read(exactCash).profile.ticketOrder;
  assert.equal(exactRecord.paid, 12);
  assert.deepEqual(exactOrder, exactLegacy.ticketOrder);
  assert.equal(control(exactPaid, viewCompensation), undefined);

  assert.ok(act('sell-one').receipt);
  const beforePay = read();
  const lowEvent = click(await offer(), confirmCompensation);
  const lowPaid = await interact(lowEvent);
  const lowReceipt = receipt(lowPaid);
  assert.ok(lowReceipt);
  assert.ok(control(lowPaid, '查看主動服刑'));
  assert.ok(control(lowPaid, '交還劇院樣票'));
  assert.deepEqual(read().profile, {
    ...beforePay.profile, balance: beforePay.profile.balance - 12,
    ticketOrder: { ...beforePay.profile.ticketOrder, compensation: {
      event: lowLegacy.ticketOrder.seized.event, transferDay: lowLegacy.ticketOrder.seized.day,
      day: beforePay.day, to: '劇院票房', paid: 12
    } }
  });
  assert.match(act(compensationAction).notice, /劇院已收到本案賠償/);

  game.close();
  now++;
  game = reopen();
  for (const [player, event, original] of [[lowCash, lowEvent, lowReceipt], [exactCash, exactEvent, exactReceipt]]) {
    const settled = read(player);
    assert.equal(receipt(await interact(event, player)), original);
    assert.deepEqual(read(player), settled);
    assert.deepEqual(game.receipts(player).filter(entry => entry.label.includes('賠償')).map(entry => entry.silver), [-12]);
    assert.deepEqual(game.receipts(player).filter(entry => entry.label.includes('裁決成立')).map(entry => entry.silver), [-18]);
  }
});

test('the ticket ledger review is optional after either verdict and records the same work only once', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'duskbell-ticket-ledger-'));
  const file = join(directory, 'test.sqlite');
  const dayLength = 86_400_000;
  let now = Date.parse('2026-12-27T04:59:59.999+08:00');
  const reopen = () => openGame(file, () => now, () => 0.1);
  let game = reopen();
  t.after(() => {
    game.close();
    rmSync(directory, { recursive: true });
  });

  const upheld = '42';
  const cleared = '43';
  const viewLedger = '查看交接簿補救任務';
  const resumeLedger = '續辦交接簿核對';
  const acceptLedger = '接受交接簿核對任務';
  const submitLedger = '把核對紀錄交給票房';
  const acceptAction = 'ticket-order-inquiry-ledger-accept';
  const submitAction = 'ticket-order-inquiry-ledger-submit';
  const read = (player = upheld) => game.read(player);
  const act = (action, player = upheld) => game.apply(player, read(player).version, action, read(player).day);
  const interact = (event = input, player = upheld) => respond({ ...event, user: { id: player } }, app, scope, game);
  const control = (card, label) => card.components.flatMap(row => row.components).find(item => item.label === label);
  const click = (card, label) => {
    const item = control(card, label);
    assert.ok(item, label);
    return { ...button, customId: item.custom_id };
  };
  const press = (card, label, player = upheld) => interact(click(card, label), player);
  const inquiry = async (player = upheld) => {
    const theater = await press(await interact(input, player), '愚者之夜', player);
    const order = await press(theater, '查看首演樣票委託', player);
    return press(order, '查看樣票盤查', player);
  };
  const receipt = card => card.content.match(/收據 #\d+/)?.[0];

  for (const player of [upheld, cleared]) {
    completeTutorial(game, player);
    for (const action of ['honey-boat', 'honey-slip']) assert.ok(act(action, player).receipt);
  }
  now += dayLength;
  for (const player of [upheld, cleared]) assert.ok(act('honey-report', player).receipt);
  now += dayLength;
  for (const player of [upheld, cleared]) {
    for (const action of ['ticket-order-accept-secret', 'ticket-order-pickup', 'ticket-order-deliver',
      'ticket-order-inquiry-rumor', 'ticket-order-inquiry-testimony', 'ticket-order-inquiry-evidence',
      'ticket-order-inquiry-check', 'ticket-order-inquiry-defense']) assert.ok(act(action, player).receipt);
  }
  assert.equal(control(await inquiry(), viewLedger), undefined);
  assert.match(act(acceptAction).notice, /裁決後才可協助劇院/);
  fileTicketTransfer(game, upheld);
  assert.ok(act('ticket-order-inquiry-verdict').receipt);
  const old = read();
  const unavailableEvidence = read(cleared).profile;
  unavailableEvidence.ticketOrder.inquiry.evidence.source = '另一份封套';
  assert.equal(old.profile.ticketOrder.ledgerReview, undefined);
  game.close();
  const db = new DatabaseSync(file);
  db.prepare('UPDATE saves SET profile = ? WHERE player = ?').run(JSON.stringify(unavailableEvidence), cleared);
  db.close();
  game = reopen();
  fileTicketTransfer(game, cleared);
  assert.ok(act('ticket-order-inquiry-verdict', cleared).receipt);
  assert.equal(read(cleared).profile.ticketOrder.inquiry.verdict.outcome, 'insufficient');

  const preview = await press(await inquiry(), viewLedger);
  assert.match(preview.content, /任務內容.*核對原登記收件人與守衛查扣紀錄.*交給票房/);
  assert.match(preview.content, /完成後.*把完成紀錄留在案卷.*無銀幣或經驗報酬.*不占每日交差或查證額度/);
  assert.ok(control(await press(preview, '回到樣票盤查'), '交還劇院樣票'));
  assert.deepEqual(read(), old);
  assert.match(act(submitAction).notice, /請先接下/);

  const accept = click(preview, acceptLedger);
  assert.equal(await interact(accept, cleared), undefined);
  let card = await interact(accept);
  const acceptedReceipt = receipt(card);
  assert.ok(acceptedReceipt);
  assert.equal(control(card, submitLedger), undefined);
  assert.match(act(submitAction).notice, /請先比對/);
  assert.match(act(acceptAction).notice, /已接下/);
  assert.ok(act('ticket-order-inquiry-compensation-confirm').receipt);
  assert.ok(act('ticket-order-inquiry-sentence-confirm').receipt);
  assert.ok(act('life-gather').receipt);

  const inProgress = read().profile.ticketOrder.ledgerReview;
  game.close();
  now++;
  game = reopen();
  assert.deepEqual(read().profile.ticketOrder.ledgerReview, inProgress);
  card = await press(await inquiry(), resumeLedger);
  const beforeWrong = read();
  card = await press(card, '酒館掮客');
  assert.match(card.content, /掮客是實際交件對象.*原登記收件人/);
  assert.deepEqual(read(), beforeWrong);
  const check = click(card, '商會檔案員');
  card = await interact(check);
  const checkedReceipt = receipt(card);
  assert.ok(checkedReceipt);
  assert.match(card.content, /原登記收件人.*商會檔案員/);

  const beforeSubmit = read().profile;
  const submit = click(card, submitLedger);
  card = await interact(submit);
  const completedReceipt = receipt(card);
  assert.ok(completedReceipt);
  assert.match(card.content, /核對完成.*劇院票房已將核對紀錄補入交接簿/);
  assert.equal(control(card, submitLedger), undefined);
  const recorded = read();
  assert.deepEqual(recorded.profile, { ...beforeSubmit, ticketOrder: { ...beforeSubmit.ticketOrder,
    ledgerReview: { ...inProgress, checked: { day: recorded.day, registeredRecipient: '商會檔案員',
      seizedAt: '酒館交件處', seizedBy: '酒館外值勤守衛' }, completedDay: recorded.day, filedAt: '劇院票房' }
  } });
  assert.match(act(submitAction).notice, /已收下本案/);
  const dossier = await press(card, '回到樣票盤查');
  assert.match(dossier.content, /交接簿已核對/);
  assert.equal(control(dossier, viewLedger), undefined);
  assert.equal(control(dossier, resumeLedger), undefined);
  assert.ok(receipt(await press(dossier, '交還劇院樣票')));

  const clearPreview = await press(await inquiry(cleared), viewLedger, cleared);
  let clearCard = await press(clearPreview, acceptLedger, cleared);
  clearCard = await press(clearCard, '商會檔案員', cleared);
  assert.match((await press(clearCard, submitLedger, cleared)).content, /核對完成/);
  assert.equal(read(cleared).profile.ticketOrder.inquiry.verdict.outcome, 'insufficient');
  assert.equal(read(cleared).profile.balance, unavailableEvidence.balance);

  game.close();
  now += dayLength;
  game = reopen();
  const settled = read();
  for (const [event, original] of [[accept, acceptedReceipt], [check, checkedReceipt], [submit, completedReceipt]]) {
    assert.equal(receipt(await interact(event)), original);
  }
  assert.deepEqual(read(), settled);
  assert.equal(game.receipts(upheld).some(entry => entry.label.includes('交接簿')), false);
});

test('the ticket office revisits old verdicts and current remedies without settling anything again', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'duskbell-ticket-revisit-'));
  const file = join(directory, 'test.sqlite');
  const dayLength = 86_400_000;
  let now = Date.parse('2026-12-27T04:59:59.999+08:00');
  const reopen = () => openGame(file, () => now, () => 0.1);
  let game = reopen();
  t.after(() => {
    game.close();
    rmSync(directory, { recursive: true });
  });

  const upheld = '42';
  const cleared = '43';
  const revisitLabel = '回訪劇院票房';
  const read = (player = upheld) => game.read(player);
  const act = (action, player = upheld) => game.apply(player, read(player).version, action, read(player).day);
  const interact = (event = input, player = upheld) => respond({ ...event, user: { id: player } }, app, scope, game);
  const control = (card, label) => card.components.flatMap(row => row.components).find(item => item.label === label);
  const click = (card, label) => {
    const item = control(card, label);
    assert.ok(item, label);
    return { ...button, customId: item.custom_id };
  };
  const press = (card, label, player = upheld) => interact(click(card, label), player);
  const theater = async (player = upheld) => press(await interact(input, player), '愚者之夜', player);
  const inquiry = async (player = upheld) => {
    const order = await press(await theater(player), '查看首演樣票委託', player);
    return press(order, '查看樣票盤查', player);
  };
  const boboDialogue = async () => {
    const residents = await press(await interact(), '居民與案件');
    const card = await press(residents, '回訪啵啵');
    return card.frame.components.filter(part => part.type === Type.TextDisplay).at(-2).content;
  };

  for (const player of [upheld, cleared]) {
    completeTutorial(game, player);
    for (const action of ['honey-boat', 'honey-slip']) assert.ok(act(action, player).receipt);
  }
  assert.equal(control(await theater(), revisitLabel), undefined);
  now += dayLength;
  for (const player of [upheld, cleared]) assert.ok(act('honey-report', player).receipt);
  for (const action of ['case-accept', 'case-witness', 'case-evidence']) assert.ok(act(action).receipt);
  now += dayLength;
  assert.ok(act('case-report').receipt);
  const originalBobo = await boboDialogue();
  assert.match(originalBobo, /啵啵好感/);
  now += dayLength;
  for (const player of [upheld, cleared]) {
    for (const action of ['ticket-order-accept-secret', 'ticket-order-pickup', 'ticket-order-deliver',
      'ticket-order-inquiry-rumor', 'ticket-order-inquiry-testimony', 'ticket-order-inquiry-evidence',
      'ticket-order-inquiry-check', 'ticket-order-inquiry-defense']) assert.ok(act(action, player).receipt);
  }
  assert.equal(control(await inquiry(), revisitLabel), undefined);
  assert.equal(control(await theater(), revisitLabel), undefined);
  fileTicketTransfer(game, upheld);
  assert.ok(act('ticket-order-inquiry-verdict').receipt);
  const old = read();
  const insufficient = read(cleared).profile;
  insufficient.ticketOrder.inquiry.evidence.source = '另一案的交接簿';
  game.close();
  const db = new DatabaseSync(file);
  db.prepare('UPDATE saves SET profile = ? WHERE player = ?').run(JSON.stringify(insufficient), cleared);
  db.close();
  game = reopen();

  const revisitEvent = click(await inquiry(), revisitLabel);
  const first = await interact(revisitEvent);
  assert.equal((await press(await theater(), revisitLabel)).content, first.content);
  assert.match(first.content, /確認樣票被送往未登記的收件人/);
  assert.match(first.content, /原票還在酒館外值勤守衛手上/);
  assert.match(first.content, /封套與補登費可以自願賠償/);
  assert.match(first.content, /可以接下交接簿的核對/);
  assert.doesNotMatch(first.content, /收據 #/);
  assert.deepEqual(read(), old);
  assert.equal(await interact(revisitEvent, cleared), undefined);
  assert.ok(control(await press(first, '回到樣票盤查'), '交還劇院樣票'));

  fileTicketTransfer(game, cleared);
  assert.ok(act('ticket-order-inquiry-verdict', cleared).receipt);
  const clearedVisit = await press(await theater(cleared), revisitLabel, cleared);
  assert.match(clearedVisit.content, /守衛說證據不足/);
  assert.match(clearedVisit.content, /原票還在酒館外值勤守衛手上/);
  assert.doesNotMatch(clearedVisit.content, /自願賠償|未登記的收件人/);
  assert.ok(act('ticket-order-remedy', cleared).receipt);
  const clearedAfterReturn = await press(await inquiry(cleared), revisitLabel, cleared);
  assert.match(clearedAfterReturn.content, /守衛說證據不足[\s\S]*原票已經交回/);

  assert.ok(act('ticket-order-inquiry-ledger-accept').receipt);
  assert.match((await interact(revisitEvent)).content, /等你回來比對/);
  assert.ok(act('ticket-order-inquiry-ledger-recipient-legal').receipt);
  assert.match((await interact(revisitEvent)).content, /已核對過兩份紀錄.*把結果交給票房/);
  assert.ok(act('ticket-order-inquiry-ledger-submit').receipt);
  const reviewed = await interact(revisitEvent);
  assert.match(reviewed.content, /補進交接簿.*查到原委/);
  assert.match(reviewed.content, /原票還在酒館外值勤守衛手上/);
  assert.match(reviewed.content, /封套與補登費可以自願賠償/);

  assert.ok(act('ticket-order-inquiry-compensation-confirm').receipt);
  assert.match((await interact(revisitEvent)).content, /你付的 12 銀已記入帳簿/);
  assert.ok(act('ticket-order-remedy').receipt);
  assert.ok(act('buy-bread').receipt);
  assert.equal(await boboDialogue(), originalBobo);
  game.close();
  now++;
  game = reopen();

  const settled = read();
  const silverReceipts = game.receipts(upheld);
  const reread = await interact(revisitEvent);
  assert.match(reread.content, /原票已經交回.*首演檔案/);
  assert.match(reread.content, /你付的 12 銀已記入帳簿[\s\S]*補進交接簿/);
  assert.doesNotMatch(reread.content, /收據 #|原票還在/);
  assert.equal((await interact(revisitEvent)).content, reread.content);
  assert.deepEqual(read(), settled);
  assert.deepEqual(game.receipts(upheld), silverReceipts);
  assert.equal(await boboDialogue(), originalBobo);
});

test('theater ticket verdicts and remedies change only the relevant faction standing once', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'duskbell-ticket-standing-'));
  const file = join(directory, 'test.sqlite');
  const dayLength = 86_400_000;
  let now = Date.parse('2026-12-27T04:59:59.999+08:00');
  const reopen = () => openGame(file, () => now, () => 0.1);
  let game = reopen();
  t.after(() => {
    game.close();
    rmSync(directory, { recursive: true });
  });

  const traveler = '42';
  const returned = '43';
  const cleared = '44';
  const repaired = '45';
  const players = [traveler, returned, cleared, repaired];
  const read = (player = traveler) => game.read(player);
  const act = (action, player = traveler) => game.apply(player, read(player).version, action, read(player).day);
  const interact = (event = input, player = traveler) => respond({ ...event, user: { id: player } }, app, scope, game);
  const click = (card, label) => {
    const item = card.components.flatMap(row => row.components).find(component => component.label === label);
    assert.ok(item, label);
    return { ...button, customId: item.custom_id };
  };
  const press = (card, label, player = traveler) => interact(click(card, label), player);
  const theater = async (player = traveler) => press(await interact(input, player), '愚者之夜', player);
  const order = async (player = traveler) => press(await theater(player), '查看首演樣票委託', player);
  const inquiry = async (player = traveler) => press(await order(player), '查看樣票盤查', player);
  const guild = async (player = traveler) => {
    const residents = await press(await interact(input, player), '居民與案件', player);
    return press(residents, '商會櫃檯', player);
  };
  const ledgerSteps = ['ledger-accept', 'ledger-recipient-legal', 'ledger-submit'];
  const reconcileLedger = player => {
    for (const step of ledgerSteps) assert.ok(act(`ticket-order-inquiry-${step}`, player).receipt);
  };
  const receipt = card => card.content.match(/收據 #\d+/)?.[0];

  for (const player of players) {
    completeTutorial(game, player);
    for (const action of ['honey-boat', 'honey-slip']) assert.ok(act(action, player).receipt);
  }
  now += dayLength;
  for (const player of players) assert.ok(act('honey-report', player).receipt);
  now += dayLength;
  assert.match((await order()).content, /劇院與商會聲望各降 1/);
  for (const player of players) {
    for (const action of ['ticket-order-accept-secret', 'ticket-order-pickup', 'ticket-order-deliver',
      'ticket-order-inquiry-rumor', 'ticket-order-inquiry-testimony', 'ticket-order-inquiry-evidence',
      'ticket-order-inquiry-check', 'ticket-order-inquiry-defense']) assert.ok(act(action, player).receipt);
  }
  assert.equal(read().profile.ticketSocialEffects, undefined);
  assert.doesNotMatch((await theater()).content, /劇院提高警戒/);
  assert.doesNotMatch((await guild()).content, /首演樣票案的裁決/);

  for (const player of [returned, repaired]) {
    fileTicketTransfer(game, player);
    assert.ok(act('ticket-order-inquiry-verdict', player).receipt);
    assert.ok(act('ticket-order-remedy', player).receipt);
  }
  reconcileLedger(repaired);
  const olderStanding = { guild: 3, theater: 2, press: 4 };
  const olderAffinity = { bobo: 5 };
  const legacyProfile = player => {
    const { ticketSocialEffects, ...profile } = read(player).profile;
    assert.ok(ticketSocialEffects.conviction);
    return { ...profile, standing: olderStanding, residentAffinity: olderAffinity };
  };
  const legacyReturned = legacyProfile(returned);
  const legacyRepaired = legacyProfile(repaired);
  const insufficient = read(cleared).profile;
  insufficient.ticketOrder.inquiry.evidence.source = '另一案的交接簿';
  game.close();
  const db = new DatabaseSync(file);
  const writeSave = db.prepare('UPDATE saves SET profile = ? WHERE player = ?');
  writeSave.run(JSON.stringify(legacyReturned), returned);
  writeSave.run(JSON.stringify(legacyRepaired), repaired);
  writeSave.run(JSON.stringify(insufficient), cleared);
  db.close();
  now++;
  game = reopen();

  const returnedState = read(returned);
  assert.deepEqual(returnedState.profile.standing, { ...olderStanding, guild: 2 });
  assert.deepEqual(returnedState.profile.residentAffinity, olderAffinity);
  assert.deepEqual(returnedState.profile.ticketOrder, legacyReturned.ticketOrder);
  assert.match((await theater(returned)).content, /劇院警戒已解除/);
  assert.match((await guild(returned)).content, /原票已交還劇院.*等票房收到交接簿核對紀錄/);
  assert.deepEqual(read(returned), returnedState);
  reconcileLedger(returned);
  assert.deepEqual(read(returned).profile.standing, olderStanding);
  assert.equal(read(returned).profile.ticketSocialEffects.guildRecovery, read(returned).day);

  const repairedState = read(repaired);
  assert.deepEqual(repairedState.profile.standing, olderStanding);
  assert.deepEqual(repairedState.profile.residentAffinity, olderAffinity);
  assert.deepEqual(repairedState.profile.ticketOrder, legacyRepaired.ticketOrder);
  assert.deepEqual(Object.keys(repairedState.profile.ticketSocialEffects).sort(), ['conviction', 'guildRecovery', 'ticketReturned']);
  assert.ok(act('buy-bread', repaired).receipt);
  assert.deepEqual(read(repaired).profile.standing, olderStanding);

  fileTicketTransfer(game, cleared);
  assert.ok(act('ticket-order-inquiry-verdict', cleared).receipt);
  assert.ok(act('ticket-order-remedy', cleared).receipt);
  reconcileLedger(cleared);
  assert.equal(read(cleared).profile.ticketSocialEffects, undefined);
  assert.deepEqual(read(cleared).profile.standing, insufficient.standing);
  assert.doesNotMatch((await theater(cleared)).content, /劇院提高警戒/);
  assert.match((await guild(cleared)).content, /證據不足.*聲望照舊/);

  fileTicketTransfer(game, traveler);
  const conviction = click(await inquiry(), '確認守衛裁決 · 實扣 18 銀');
  const convictedCard = await interact(conviction);
  const convictionReceipt = receipt(convictedCard);
  assert.ok(convictionReceipt);
  assert.deepEqual(read().profile.standing, { theater: -1, guild: -1 });
  assert.deepEqual(read().profile.ticketSocialEffects, { conviction: read().day });
  assert.equal(read().profile.residentAffinity, undefined);
  assert.match((await theater()).content, /劇院聲望\*\*　-1[\s\S]*劇院提高警戒.*合法委託照常/);
  assert.match((await guild()).content, /商會聲望\*\*　-1[\s\S]*首演樣票案的裁決/);
  assert.ok(act('ticket-order-inquiry-compensation-confirm').receipt);
  assert.ok(act('ticket-order-inquiry-sentence-confirm').receipt);
  assert.ok(act('buy-bread').receipt);
  assert.deepEqual(read().profile.standing, { theater: -1, guild: -1 });
  reconcileLedger(traveler);
  assert.deepEqual(read().profile.standing, { theater: -1, guild: -1 });
  assert.match((await guild()).content, /交接簿已核對.*等劇院收回原票/);
  assert.match((await theater()).content, /劇院提高警戒/);

  const giveBack = click(await inquiry(), '交還劇院樣票');
  const returnReceipt = receipt(await interact(giveBack));
  assert.ok(returnReceipt);
  assert.deepEqual(read().profile.standing, { theater: 0, guild: 0 });
  assert.equal(read().profile.residentAffinity, undefined);
  assert.match((await theater()).content, /劇院聲望\*\*　0[\s\S]*劇院警戒已解除/);
  assert.match((await guild()).content, /商會聲望\*\*　0[\s\S]*商會邀請 · 劇院檔案/);

  game.close();
  now += dayLength;
  game = reopen();
  const settled = read();
  assert.equal(receipt(await interact(conviction)), convictionReceipt);
  assert.equal(receipt(await interact(giveBack)), returnReceipt);
  assert.equal(act('ticket-order-remedy').receipt, undefined);
  assert.deepEqual(read(), settled);
  assert.deepEqual(read(returned).profile.standing, olderStanding);
  assert.deepEqual(read(repaired).profile.standing, olderStanding);
  assert.deepEqual(read(repaired).profile.ticketSocialEffects, repairedState.profile.ticketSocialEffects);
});

test('the NPC lantern report resumes old prop-room notes and settles a false report only once', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'duskbell-lantern-report-'));
  const file = join(directory, 'test.sqlite');
  const dayLength = 86_400_000;
  let now = Date.parse('2026-12-28T04:59:59.999+08:00');
  let draws = 0;
  const random = () => {
    const value = [0.1, 0.9][draws++];
    assert.notEqual(value, undefined, 'only the two confirmed false reports may draw');
    return value;
  };
  const reopen = () => openGame(file, () => now, random);
  let game = reopen();
  t.after(() => {
    game.close();
    rmSync(directory, { recursive: true });
  });

  const caught = '42';
  const believed = '43';
  const honest = '44';
  const reportLink = '回報三號燈籠';
  const offer = '查看說謊選項';
  const truth = '如實說明仍待修 · 查證 1 次';
  const lie = '確認謊稱燈籠已驗收';
  const confirm = 'lantern-report-confirm';
  const read = (player = caught) => game.read(player);
  const act = (action, player = caught) => game.apply(player, read(player).version, action, read(player).day);
  const interact = (event = input, player = caught) => respond({ ...event, user: { id: player } }, app, scope, game);
  const control = (card, label) => card.components.flatMap(row => row.components).find(item => item.label === label);
  const click = (card, label) => {
    const item = control(card, label);
    assert.ok(item, label);
    return { ...button, customId: item.custom_id };
  };
  const press = (card, label, player = caught) => interact(click(card, label), player);
  const propRoom = async player => {
    const theater = await press(await interact(input, player), '愚者之夜', player);
    return press(theater, '查看劇院道具庫', player);
  };
  const report = async player => press(await propRoom(player), reportLink, player);
  const receipt = card => card.content.match(/收據 #\d+/)?.[0];
  const replays = [];

  for (const player of [caught, believed, honest]) {
    completeTutorial(game, player);
    for (const action of ['honey-boat', 'honey-slip']) assert.ok(act(action, player).receipt);
  }
  now += dayLength;
  for (const player of [caught, believed, honest]) assert.ok(act('honey-report', player).receipt);
  assert.equal(control(await propRoom(), reportLink), undefined);
  assert.match(act(confirm).notice, /先在劇院道具庫取得待修簿抄錄/);
  assert.equal(act('lantern-report-truth').receipt, undefined);
  for (const player of [caught, believed, honest]) assert.ok(act('prop-room-escorted', player).receipt);
  const old = read();
  assert.equal(old.profile.lanternReport, undefined);
  game.close();
  game = reopen();

  let card = await report();
  assert.ok(control(card, truth));
  card = await press(card, offer);
  assert.match(card.content, /劇院交班櫃檯的劇院道具師/);
  assert.match(card.content, /三號藍玻璃燈籠已經修好，修繕師傅也驗過了/);
  assert.match(card.content, /三分之一.*當場拆穿.*拒收這句回報/);
  assert.match(card.content, /今日 18 銀.*最多扣現金/);
  assert.deepEqual(read(), old);
  const stale = click(card, lie);
  assert.equal(await interact(stale, honest), undefined);
  assert.ok(control(await press(card, '回到交班櫃檯'), truth));
  now++;
  const newDay = read();
  card = await interact(stale);
  assert.match(card.content, /確認卡已跨日/);
  assert.deepEqual(read(), newDay);
  assert.equal(draws, 0);

  const falseReport = click(card, lie);
  card = await interact(falseReport);
  replays.push({ player: caught, event: falseReport, original: receipt(card) });
  assert.match(card.content, /原說法被拆穿/);
  assert.ok(control(card, truth));
  const exposed = read();
  const incident = { event: 'theater-lantern-false-report', listener: '劇院道具師', location: '劇院交班櫃檯',
    witness: '在櫃檯核對交班簿的劇院司簿', statement: '三號藍玻璃燈籠已經修好，修繕師傅也驗過了。', day: exposed.day, exposed: true };
  assert.deepEqual(exposed.profile, { ...old.profile, lanternReport: { attempt: incident } });
  assert.equal(act(confirm).receipt, undefined);
  assert.equal(act('lantern-report-remedy').receipt, undefined);

  const beforeBelieved = read(believed);
  const believedEvent = click(await press(await report(believed), offer, believed), lie);
  const believedCard = await interact(believedEvent, believed);
  replays.push({ player: believed, event: believedEvent, original: receipt(believedCard) });
  assert.match(believedCard.content, /先按口頭說法登記為已驗收/);
  const acknowledged = read(believed);
  assert.equal(acknowledged.profile.lanternReport.report.route, 'lie');
  assert.equal(acknowledged.profile.balance, beforeBelieved.profile.balance);
  assert.deepEqual(acknowledged.profile.investigations, beforeBelieved.profile.investigations);
  assert.equal(act('lantern-report-inquiry-rumor', believed).receipt, undefined);

  const truthful = click(await report(honest), truth);
  const lawful = await interact(truthful, honest);
  replays.push({ player: honest, event: truthful, original: receipt(lawful) });
  assert.match(lawful.content, /三號藍玻璃燈籠仍待修/);
  assert.equal(read(honest).profile.lanternReport.report.route, 'truth');
  assert.equal(read(honest).profile.lanternReport.attempt, undefined);
  assert.deepEqual(read(honest).profile.investigations, { day: newDay.day, count: 1 });
  assert.equal(act(confirm, honest).receipt, undefined);

  card = await press(card, '查看不實回報盤查');
  card = await press(card, '聽交班櫃檯的傳聞 · 免費');
  assert.match(act('lantern-report-inquiry-check').notice, /同一次不實回報/);
  card = await press(card, '詢問在場的劇院司簿 · 查證 1 次');
  assert.equal(control(card, '請守衛核對證據'), undefined);
  card = await press(card, '比對待修簿與工坊回條 · 查證 1 次');
  assert.match(card.content, /證詞｜劇院司簿的證詞[\s\S]*物證｜待修簿與工坊回條/);
  card = await press(card, '請守衛核對證據');
  assert.equal(act('lantern-report-inquiry-verdict').receipt, undefined);
  assert.equal(read().profile.balance, old.profile.balance);
  card = await press(card, '提交書面申辯');
  const verdict = click(card, '確認守衛裁決 · 實扣 18 銀');
  card = await interact(verdict);
  replays.push({ player: caught, event: verdict, original: receipt(card) });
  assert.match(card.content, /不實回報成立/);
  const remedy = click(card, '向道具師更正回報');
  card = await interact(remedy);
  replays.push({ player: caught, event: remedy, original: receipt(card) });
  assert.match(card.content, /補救完成.*還沒有驗收/);
  const corrected = read();
  assert.equal(corrected.profile.lanternReport.report.status, 'waiting-for-repair');
  assert.equal(corrected.profile.balance, old.profile.balance - 18);
  assert.equal(corrected.profile.reportDay, old.profile.reportDay);
  assert.deepEqual(corrected.profile.propRoom, old.profile.propRoom);
  assert.equal(act('lantern-report-truth').receipt, undefined);

  const settled = new Map([caught, believed, honest].map(player => [player, read(player)]));
  game.close();
  now += dayLength;
  game = reopen();
  for (const { player, event, original } of replays) {
    assert.ok(original);
    const replay = await interact(event, player);
    assert.match(replay.content, /已處理/);
    assert.equal(receipt(replay), original);
  }
  for (const [player, state] of settled) {
    const latest = read(player);
    assert.equal(latest.version, state.version);
    assert.deepEqual(latest.profile, state.profile);
  }
  assert.equal(game.receipts(caught).filter(item => item.silver === -18).length, 1);
  assert.equal(act('lantern-report-remedy').receipt, undefined);
  assert.equal(act('lantern-report-inquiry-verdict').receipt, undefined);
  assert.equal(draws, 2);
});

test('the private resident card separates rumor, statement, evidence and settlement', async t => {
  let now = Date.parse('2026-12-27T04:59:59.999+08:00');
  const game = openGame(':memory:', () => now);
  t.after(() => game.close());
  completeTutorial(game);
  const interact = i => respond(i, app, scope, game);
  const findButton = (card, label) => card.components.flatMap(row => row.components)
    .find(component => component.label === label);
  const press = (card, label) => interact({ ...button, customId: findButton(card, label).custom_id });

  const initialVersion = game.read('42').version;
  const home = await interact(input);
  assert.equal(home.flags, MessageFlags.Ephemeral);
  let card = await press(home, '居民與案件');
  assert.match(card.content, /酒館傳聞.*\n酒館傳說.*十袋/);
  assert.match(card.content, /深入查證剩 2\/2 次.*交差剩 0\/1 次/);
  assert.equal(game.read('42').version, initialVersion);
  card = await press(card, '接下尋袋委託');
  assert.match(card.content, /證詞　待訪問船夫/);
  assert.match(card.content, /物證　待檢查櫃檯/);
  assert.equal(await interact({ ...button, user: { id: '7' },
    customId: findButton(card, '檢查櫃檯物證').custom_id }), undefined);
  card = await press(card, '問船夫證詞');
  assert.match(card.content, /證詞｜船夫的證詞/);
  assert.doesNotMatch(card.content, /青線錢袋/);
  assert.equal(findButton(card, '歸還錢袋並交差 · +30 銀'), undefined);
  card = await press(card, '檢查櫃檯物證');
  assert.match(card.content, /物證｜青線錢袋/);
  assert.match(card.content, /深入查證剩 0\/2 次.*交差剩 0\/1 次/);
  assert.match(card.content, /證詞與物證會保留/);
  assert.equal(findButton(card, '歸還錢袋並交差 · +30 銀'), undefined);

  now += 1;
  card = await press(await interact(input), '繼續查案');
  assert.match(card.content, /深入查證剩 2\/2 次.*交差剩 1\/1 次/);
  const ready = card;
  card = await press(ready, '歸還錢袋並交差 · +30 銀');
  assert.match(card.content, /已結案.*更正了十袋的傳聞/);
  assert.match(card.content, /204 銀/);
  const replayed = await press(ready, '歸還錢袋並交差 · +30 銀');
  assert.match(replayed.content, /這個動作已處理/);
  assert.equal(replayed.content.match(/收據 #\d+/)[0], card.content.match(/收據 #\d+/)[0]);
});

test('the purse black market discloses its terms, shares the daily report and settles once across restarts', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'duskbell-black-market-'));
  const file = join(directory, 'test.sqlite');
  const dayLength = 86_400_000;
  let now = Date.parse('2026-12-28T04:59:59.999+08:00');
  const reopen = () => openGame(file, () => now);
  let game = reopen();
  t.after(() => {
    game.close();
    rmSync(directory, { recursive: true });
  });
  const black = '42';
  const legal = '43';
  const offer = '查看黑市委託';
  const confirmation = '確認交付拓片 · +52 銀';
  const settle = 'case-black-market-confirm';
  const read = player => game.read(player);
  const act = (player, action, value = read(player).day) => game.apply(player, read(player).version, action, value);
  const interact = (player, event = input) => respond({ ...event, user: { id: player } }, app, scope, game);
  const control = (card, label) => card.components.flatMap(row => row.components).find(item => item.label === label);
  const click = (card, label) => {
    const item = control(card, label);
    assert.ok(item, label);
    return { ...button, customId: item.custom_id };
  };
  const press = (player, card, label) => interact(player, click(card, label));

  completeTutorial(game, black);
  completeTutorial(game, legal);
  let card = await press(black, await interact(black), '居民與案件');
  assert.equal(control(card, offer), undefined);
  assert.equal(act(black, settle).receipt, undefined);
  card = await press(black, card, '接下尋袋委託');
  card = await press(black, card, '檢查櫃檯物證');
  assert.equal(control(card, offer), undefined);
  assert.match(act(black, settle).notice, /證詞與物證都齊/);
  card = await press(black, card, '問船夫證詞');
  assert.match(act(black, settle).notice, /交差額度已用完/);
  const old = read(black);
  assert.equal(old.profile.purseCase.blackMarket, undefined);
  const blocked = await press(black, card, offer);
  assert.match(blocked.content, /今日交差額度已用完/);
  assert.equal(control(blocked, confirmation), undefined);
  assert.deepEqual(read(black), old);
  for (const action of ['case-accept', 'case-evidence', 'case-witness']) assert.ok(act(legal, action).receipt);

  game.close();
  now++;
  game = reopen();
  assert.deepEqual(read(black).profile, old.profile);
  for (const player of [black, legal]) {
    for (const action of ['honey-boat', 'honey-slip']) assert.ok(act(player, action).receipt);
  }
  assert.ok(act(legal, 'honey-report').receipt);
  const legalToday = read(legal);
  assert.match(act(legal, settle).notice, /交差額度已用完/);
  assert.match(act(legal, 'case-report').notice, /交差額度已用完/);
  assert.deepEqual(read(legal), legalToday);

  card = await press(black, await interact(black), '繼續查案');
  assert.ok(control(card, '歸還錢袋並交差 · +30 銀'));
  const beforePreview = read(black);
  card = await press(black, card, offer);
  assert.match(card.content, /黑市實收 52 銀.*啵啵交差可領 30 銀/);
  assert.match(card.content, /代價.*掮客便能仿用她的封記/);
  assert.match(card.content, /原錢袋會還給啵啵.*共用每日 1 次交差額度/);
  assert.deepEqual(read(black), beforePreview);
  const expired = click(card, confirmation);
  assert.equal(await interact(legal, expired), undefined);
  assert.match(act(black, settle, '').notice, /核對今天的黑市條件/);
  assert.ok(control(await press(black, card, '回到案件'), '歸還錢袋並交差 · +30 銀'));

  now += dayLength;
  const before = read(black);
  assert.notEqual(before.day, beforePreview.day);
  card = await interact(black, expired);
  assert.match(card.content, /核對今天的黑市條件/);
  assert.deepEqual(read(black), before);
  const confirm = click(card, confirmation);
  assert.notEqual(confirm.customId, expired.customId);
  card = await interact(black, confirm);
  const receipt = card.content.match(/收據 #\d+/)?.[0];
  assert.ok(receipt);
  assert.match(card.content, /啵啵核對封記後收回錢袋[\s\S]*青線封記拓片從啵啵的櫃檯交給了黑市掮客/);
  assert.equal(control(card, offer), undefined);
  const settled = read(black);
  assert.equal(settled.profile.balance - before.profile.balance, 52);
  assert.equal(settled.profile.experience - before.profile.experience, 12);
  assert.equal(settled.profile.reportDay, before.day);
  assert.deepEqual(settled.profile.purseCase, { ...before.profile.purseCase, closedDay: before.day,
    blackMarket: { event: 'purse-seal-rubbing', item: '青線封記拓片', source: '啵啵的櫃檯', destination: '黑市掮客', day: before.day } });
  assert.match(act(black, 'honey-report').notice, /交差額度已用完/);
  assert.equal(act(black, 'case-report').receipt, undefined);
  assert.deepEqual(read(black), settled);
  const legalClosed = act(legal, 'case-report');
  assert.equal(legalClosed.receipt.silver, 30);
  assert.equal(legalClosed.profile.purseCase.blackMarket, undefined);

  game.close();
  now += dayLength;
  game = reopen();
  const replay = await interact(black, confirm);
  assert.match(replay.content, /已處理/);
  assert.equal(replay.content.match(/收據 #\d+/)?.[0], receipt);
  assert.equal(read(black).version, settled.version);
  assert.deepEqual(read(black).profile, settled.profile);
  assert.equal(game.receipts(black).filter(item => item.silver === 52).length, 1);
  assert.equal(act(black, settle).receipt, undefined);
  assert.equal(act(black, 'case-report').receipt, undefined);
  assert.ok(act(black, 'honey-report').receipt);
  card = await press(legal, await interact(legal), '居民與案件');
  assert.match(card.content, /已結案.*更正了十袋的傳聞/);
  assert.equal(control(card, offer), undefined);
  assert.equal(act(legal, settle).receipt, undefined);
  assert.deepEqual(read(legal).profile, legalClosed.profile);
});

test('a legacy black-market case needs both linked proofs before issuing a replay-safe warrant', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'duskbell-seal-inquiry-'));
  const file = join(directory, 'test.sqlite');
  const dayLength = 86_400_000;
  let now = Date.parse('2026-12-28T04:59:59.999+08:00');
  const reopen = () => openGame(file, () => now);
  let game = reopen();
  t.after(() => {
    game.close();
    rmSync(directory, { recursive: true });
  });
  const black = '42';
  const legal = '43';
  const review = '查看封記盤查';
  const rumor = '聽酒館傳聞 · 免費';
  const testimony = '詢問油燈攤主 · 查證 1 次';
  const evidence = '核對封存的收件單 · 查證 1 次';
  const warrant = '請守衛核對證據';
  const defense = '提交書面申辯';
  const read = () => game.read(black);
  const act = action => game.apply(black, read().version, action, read().day);
  const interact = (event = input, player = black) => respond({ ...event, user: { id: player } }, app, scope, game);
  const control = (card, label) => card.components.flatMap(row => row.components).find(item => item.label === label);
  const click = (card, label) => {
    const item = control(card, label);
    assert.ok(item, label);
    return { ...button, customId: item.custom_id };
  };
  const press = (card, label) => interact(click(card, label));
  const open = async () => press(await press(await interact(), '居民與案件'), review);
  const receipt = card => card.content.match(/收據 #\d+/)?.[0];

  for (const player of [black, legal]) {
    completeTutorial(game, player);
    for (const action of ['case-accept', 'case-witness', 'case-evidence']) {
      assert.ok(game.apply(player, game.read(player).version, action).receipt);
    }
  }
  now += dayLength;
  assert.ok(act('case-black-market-confirm').receipt);
  assert.ok(game.apply(legal, game.read(legal).version, 'case-report').receipt);
  const old = read();
  assert.equal(old.profile.purseCase.sealInquiry, undefined);
  assert.ok(old.profile.purseCase.witness && old.profile.purseCase.evidence);
  game.close();
  game = reopen();

  const lawful = await interact(input, legal);
  const legalCase = await interact(click(lawful, '居民與案件'), legal);
  assert.equal(control(legalCase, review), undefined);
  assert.equal(game.apply(legal, game.read(legal).version, 'case-inquiry-rumor').receipt, undefined);
  let card = await open();
  assert.deepEqual(read(), old);
  assert.match(card.content, /拓片去向.*青線封記拓片.*黑市掮客/);
  assert.equal(control(card, testimony), undefined);
  assert.equal(control(card, evidence), undefined);
  assert.equal(act('case-inquiry-testimony').receipt, undefined);
  assert.equal(act('case-inquiry-check').receipt, undefined);
  const rumorEvent = click(card, rumor);
  assert.equal(await interact(rumorEvent, legal), undefined);
  card = await interact(rumorEvent);
  const rumorReceipt = receipt(card);
  assert.ok(rumorReceipt);
  assert.match(card.content, /傳聞｜酒館.*各有說法/);
  const afterRumor = read();
  assert.deepEqual(afterRumor.profile.investigations, old.profile.investigations);
  assert.deepEqual(Object.keys(afterRumor.profile.purseCase.sealInquiry), ['rumor']);
  assert.equal(control(card, warrant), undefined);
  assert.match(act('case-inquiry-check').notice, /證詞與物證都要核對/);

  assert.ok(act('honey-boat').receipt);
  const testimonyEvent = click(await open(), testimony);
  card = await interact(testimonyEvent);
  const testimonyReceipt = receipt(card);
  assert.ok(testimonyReceipt);
  assert.match(card.content, /證詞｜油燈攤主[\s\S]*物證.*待查證/);
  assert.equal(control(card, warrant), undefined);
  assert.equal(control(card, evidence), undefined);
  assert.match(act('case-inquiry-evidence').notice, /查證額度已用完/);
  assert.match(act('case-inquiry-check').notice, /證詞與物證都要核對/);
  const pendingProof = read();

  game.close();
  now++;
  game = reopen();
  assert.notEqual(read().day, pendingProof.day);
  assert.deepEqual(read().profile, pendingProof.profile);
  assert.equal(receipt(await interact(rumorEvent)), rumorReceipt);
  card = await interact(testimonyEvent);
  assert.equal(receipt(card), testimonyReceipt);
  assert.match(card.content, /今日深入查證剩 2\/2 次/);
  assert.equal(read().version, pendingProof.version);
  card = await press(card, evidence);
  assert.match(card.content, /物證｜掮客的收件單/);
  assert.equal(control(card, defense), undefined);
  assert.match(act('case-inquiry-defense').notice, /先交由守衛盤查/);

  const found = read();
  const { sealInquiry, ...caseBeforeInquiry } = found.profile.purseCase;
  assert.deepEqual(caseBeforeInquiry, old.profile.purseCase);
  assert.equal(sealInquiry.rumor.source, '酒館');
  assert.equal(sealInquiry.testimony.source, '油燈攤主');
  assert.equal(sealInquiry.evidence.source, '掮客的收件單');
  const unrelated = { ...found.profile, purseCase: { ...found.profile.purseCase,
    sealInquiry: { ...sealInquiry, evidence: { ...sealInquiry.evidence, transferDay: '2026-12-20' } } } };
  assert.equal(control(renderCard(black, { ...found, profile: unrelated }, 'seal-inquiry'), warrant), undefined);
  assert.match(advanceCase(unrelated, 'case-inquiry-check', found.day).notice, /同一筆交割/);

  const warrantEvent = click(card, warrant);
  card = await interact(warrantEvent);
  const warrantReceipt = receipt(card);
  assert.ok(warrantReceipt);
  assert.match(card.content, /通緝 · 待申辯.*申辯前不扣款/);
  const wanted = read();
  assert.equal(wanted.profile.purseCase.sealInquiry.warrant.day, found.day);
  assert.equal(wanted.profile.balance, old.profile.balance);
  assert.equal(wanted.profile.experience, old.profile.experience);
  assert.equal(wanted.profile.reportDay, old.profile.reportDay);
  assert.equal(act('case-inquiry-check').receipt, undefined);

  game.close();
  now += dayLength;
  game = reopen();
  card = await interact(warrantEvent);
  assert.match(card.content, /已處理/);
  assert.equal(receipt(card), warrantReceipt);
  assert.deepEqual(read().profile, wanted.profile);
  const defenseEvent = click(card, defense);
  card = await interact(defenseEvent);
  const filed = read();
  assert.match(card.content, /申辯已入卷.*等候裁決/);
  assert.match(filed.profile.purseCase.sealInquiry.defense.statement, /原錢袋已還給啵啵/);
  assert.equal(filed.profile.balance, old.profile.balance);
  assert.equal(receipt(await interact(defenseEvent)), receipt(card));
  assert.equal(read().version, filed.version);
  assert.equal(game.receipts(black).filter(item => item.silver === 52).length, 1);
  assert.ok(act('honey-slip').receipt);
  assert.ok(act('honey-report').receipt);
});

test('filed seal defenses resume at judgment and pay at most the available cash once', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'duskbell-seal-verdict-'));
  const file = join(directory, 'test.sqlite');
  const dayLength = 86_400_000;
  let now = Date.parse('2026-12-28T04:59:59.999+08:00');
  const reopen = () => openGame(file, () => now);
  let game = reopen();
  t.after(() => {
    game.close();
    rmSync(directory, { recursive: true });
  });

  const judgment = 'case-inquiry-verdict';
  const read = (player = '42') => game.read(player);
  const act = (action, player = '42') => game.apply(player, read(player).version, action, read(player).day);
  const interact = (event = input, player = '42') => respond({ ...event, user: { id: player } }, app, scope, game);
  const control = (card, label) => card.components.flatMap(row => row.components).find(item => item.label === label);
  const click = (card, label) => {
    const item = control(card, label);
    assert.ok(item, label);
    return { ...button, customId: item.custom_id };
  };
  const open = async player => {
    const home = await interact(input, player);
    const cases = await interact(click(home, '居民與案件'), player);
    return interact(click(cases, '查看封記盤查'), player);
  };
  const receipt = card => card.content.match(/收據 #\d+/)?.[0];

  completeTutorial(game);
  for (const action of ['case-accept', 'case-witness', 'case-evidence']) assert.ok(act(action).receipt);
  now += dayLength;
  for (const action of ['case-black-market-confirm', 'case-inquiry-rumor', 'case-inquiry-testimony', 'case-inquiry-evidence']) {
    assert.ok(act(action).receipt);
  }
  const beforeWarrant = read();
  assert.match(act(judgment).notice, /書面申辯入卷後/);
  assert.deepEqual(read(), beforeWarrant);
  assert.ok(act('case-inquiry-check').receipt);
  const wanted = read();
  assert.match(act(judgment).notice, /書面申辯入卷後/);
  assert.deepEqual(read(), wanted);
  assert.ok(act('case-inquiry-defense').receipt);
  const legacy = read();
  assert.equal(legacy.profile.balance, beforeWarrant.profile.balance);
  assert.equal(legacy.profile.purseCase.sealInquiry.verdict, undefined);

  const scenarios = [
    { player: '42', balance: 5, fine: 18, paid: 5, outcome: 'upheld' },
    { player: '43', balance: 0, fine: 18, paid: 0, outcome: 'upheld' },
    { player: '44', balance: 60, fine: 18, paid: 18, outcome: 'upheld' },
    { player: '45', balance: 60, fine: 0, paid: 0, outcome: 'insufficient' }
  ];
  game.close();
  const db = new DatabaseSync(file);
  const upsert = db.prepare('INSERT INTO saves (player, version, profile) VALUES (?, ?, ?) ON CONFLICT(player) DO UPDATE SET profile = excluded.profile');
  for (const { player, balance, outcome } of scenarios) {
    const profile = structuredClone(legacy.profile);
    profile.balance = balance;
    if (outcome === 'insufficient') profile.purseCase.sealInquiry.evidence.transferDay = '2026-12-20';
    upsert.run(player, legacy.version, JSON.stringify(profile));
  }
  db.close();
  game = reopen();

  const old = read();
  const stale = click(await open('42'), '確認守衛裁決 · 實扣 5 銀');
  assert.equal(await interact(stale, '43'), undefined);
  assert.deepEqual(read(), old);
  now++;
  const newDay = read();
  assert.notEqual(newDay.day, old.day);
  assert.match((await interact(stale)).content, /裁決確認已跨日/);
  assert.deepEqual(read(), newDay);

  const judgments = [];
  for (const { player, balance, fine, paid, outcome } of scenarios) {
    const before = read(player);
    const label = `確認守衛裁決 · 實扣 ${paid} 銀`;
    const preview = await open(player);
    const confirm = click(preview, label);
    assert.deepEqual(read(player), before);
    if (outcome === 'upheld') assert.match(preview.content, /合法報酬的 60%（18 銀）/);
    else assert.match(preview.content, /證詞與物證未能對上/);
    const card = await interact(confirm, player);
    const settled = read(player);
    const originalCase = before.profile.purseCase;
    const verdict = { day: before.day, event: originalCase.blackMarket.event, transferDay: originalCase.blackMarket.day,
      outcome, fine, paid };
    const social = outcome === 'upheld' ? { standing: { guild: -1 }, purseSocialEffects: { confirmedTrade: before.day } } : {};
    assert.deepEqual(settled.profile, { ...before.profile, ...social, balance: balance - paid,
      purseCase: { ...originalCase, sealInquiry: { ...originalCase.sealInquiry, verdict } } });
    assert.equal(settled.version, before.version + 1);
    assert.equal(control(card, label), undefined);
    assert.match(card.content, /通緝解除/);
    if (outcome === 'upheld') assert.match(card.content, /拓片交割成立.*啵啵確認收回錢袋/);
    else assert.match(card.content, /裁決 · 證據不足/);
    assert.ok(receipt(card));
    judgments.push({ player, confirm, settled, receiptId: receipt(card), paid, before });
  }

  game.close();
  now += dayLength;
  game = reopen();
  for (const { player, confirm, settled, receiptId, paid, before } of judgments) {
    const replay = await interact(confirm, player);
    assert.match(replay.content, /已處理/);
    assert.equal(receipt(replay), receiptId);
    assert.equal(read(player).version, settled.version);
    assert.deepEqual(read(player).profile, settled.profile);
    assert.equal(act(judgment, player).receipt, undefined);
    const charge = game.apply(player, before.version, judgment, before.day).receipt;
    assert.equal(charge.silver, paid === 0 ? 0 : -paid);
    assert.equal(game.receipts(player).filter(item => item.label.includes('青線封記裁決')).length, paid === 0 ? 0 : 1);
  }
  for (const action of ['life-gather', 'honey-boat', 'honey-slip', 'honey-report']) assert.ok(act(action).receipt);
  assert.equal(read().profile.balance, 30);
});

test('old verdicts let travelers recover and return one rubbing and revisit Bobo without resettling', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'duskbell-seal-remedy-'));
  const file = join(directory, 'test.sqlite');
  const dayLength = 86_400_000;
  let now = Date.parse('2026-12-28T04:59:59.999+08:00');
  const reopen = () => openGame(file, () => now);
  let game = reopen();
  t.after(() => {
    game.close();
    rmSync(directory, { recursive: true });
  });

  const upheld = '42';
  const legal = '43';
  const insufficient = '44';
  const recover = 'case-remedy-recover';
  const giveBack = 'case-remedy-return';
  const recoveryLabel = '取回原拓片 · 免費';
  const returnLabel = '把原拓片交還啵啵';
  const revisitLabel = '回訪啵啵';
  const read = (player = upheld) => game.read(player);
  const act = (action, player = upheld) => game.apply(player, read(player).version, action, read(player).day);
  const interact = (event = input, player = upheld) => respond({ ...event, user: { id: player } }, app, scope, game);
  const control = (card, label) => card.components.flatMap(row => row.components).find(item => item.label === label);
  const click = (card, label) => {
    const item = control(card, label);
    assert.ok(item, label);
    return { ...button, customId: item.custom_id };
  };
  const press = (card, label, player = upheld) => interact(click(card, label), player);
  const cases = async (player = upheld) => press(await interact(input, player), '居民與案件', player);
  const inquiry = async (player = upheld) => press(await cases(player), '查看封記盤查', player);
  const guild = async (player = upheld) => press(await cases(player), '商會櫃檯', player);
  const market = async (player = upheld) => press(await interact(input, player), '去市集', player);
  const receipt = card => card.content.match(/收據 #\d+/)?.[0];

  for (const player of [upheld, legal]) {
    completeTutorial(game, player);
    for (const action of ['case-accept', 'case-witness', 'case-evidence']) assert.ok(act(action, player).receipt);
  }
  now += dayLength;
  assert.ok(act('case-report', legal).receipt);
  const legalClosed = read(legal);
  const legalRevisit = await press(await cases(legal), revisitLabel, legal);
  assert.match(legalRevisit.content, /多虧你把錢袋送回來/);
  assert.match(legalRevisit.content, /啵啵好感\*\*　1/);
  assert.equal(legalClosed.profile.standing, undefined);
  assert.equal(control(legalRevisit, returnLabel), undefined);
  assert.equal(act(recover, legal).receipt, undefined);
  assert.deepEqual(read(legal), legalClosed);

  for (const action of ['case-black-market-confirm', 'case-inquiry-rumor', 'case-inquiry-testimony', 'case-inquiry-evidence',
    'case-inquiry-check', 'case-inquiry-defense']) assert.ok(act(action).receipt);
  const defended = read();
  assert.equal(defended.profile.purseSocialEffects, undefined);
  assert.doesNotMatch((await market()).content, /啵啵提高警戒/);
  assert.doesNotMatch((await guild()).content, /商會邀請/);
  assert.equal(control(await cases(), revisitLabel), undefined);
  assert.equal(control(await inquiry(), recoveryLabel), undefined);
  assert.match(act(recover).notice, /裁決後才可辦理補救/);
  assert.equal(act(giveBack).receipt, undefined);
  assert.deepEqual(read(), defended);
  assert.ok(act('case-inquiry-verdict').receipt);
  const legacy = read();
  assert.equal(legacy.profile.purseCase.sealInquiry.remedy, undefined);

  game.close();
  const db = new DatabaseSync(file);
  const alternate = structuredClone(defended.profile);
  alternate.purseCase.sealInquiry.evidence.transferDay = '2026-12-20';
  db.prepare('INSERT INTO saves (player, version, profile) VALUES (?, ?, ?)').run(insufficient, defended.version, JSON.stringify(alternate));
  db.close();
  game = reopen();
  assert.deepEqual(read(), legacy);
  assert.ok(act('case-inquiry-verdict', insufficient).receipt);
  assert.match((await press(await cases(insufficient), revisitLabel, insufficient)).content, /守衛說證據不足/);
  assert.match((await guild(insufficient)).content, /青線封記案維持原有聲望/);
  assert.doesNotMatch((await market(insufficient)).content, /啵啵提高警戒/);
  const cautious = await market();
  assert.match(cautious.content, /啵啵提高警戒.*逐筆核對/);
  assert.ok(control(cautious, '買麵包 · −4 銀'));
  assert.match((await guild()).content, /商會聲望\*\*　-1[\s\S]*照常收件/);
  let card = await press(await cases(), revisitLabel);
  assert.match(card.content, /守衛跟我說了交割的事/);
  assert.equal(control(card, returnLabel), undefined);
  assert.match(act(giveBack).notice, /先向掮客取回/);
  assert.deepEqual(read(), legacy);

  card = await press(card, '查看拓片去向');
  const recoverEvent = click(card, recoveryLabel);
  assert.equal(await interact(recoverEvent, legal), undefined);
  card = await interact(recoverEvent);
  const pickupReceipt = receipt(card);
  assert.ok(pickupReceipt);
  assert.match(card.content, /從黑市掮客取回，由你代管/);
  const recovered = read();
  const { blackMarket, sealInquiry, ...restOfCase } = legacy.profile.purseCase;
  const stamp = { day: recovered.day, event: blackMarket.event, transferDay: blackMarket.day };
  const pickup = { ...stamp, from: blackMarket.destination, to: '旅人代管' };
  assert.deepEqual(recovered.profile, { ...legacy.profile, purseCase: { ...restOfCase, blackMarket,
    sealInquiry: { ...sealInquiry, remedy: { recovered: pickup } } } });
  assert.doesNotMatch((await guild()).content, /商會邀請/);
  assert.equal(act(recover).receipt, undefined);

  game.close();
  now++;
  game = reopen();
  assert.notEqual(read().day, recovered.day);
  card = await interact(recoverEvent);
  assert.equal(receipt(card), pickupReceipt);
  assert.deepEqual(read().profile, recovered.profile);
  assert.equal(read().version, recovered.version);
  const returnEvent = click(await press(card, revisitLabel), returnLabel);
  card = await interact(returnEvent);
  assert.match(card.content, /今天這張紙是你帶回來的，我也記得/);
  assert.equal(control(card, returnLabel), undefined);
  const returnReceipt = receipt(card);
  const returned = read();
  assert.ok(returnReceipt);
  const giveBackRecord = { ...stamp, day: returned.day, from: pickup.to, to: '啵啵' };
  assert.deepEqual(returned.profile, { ...legacy.profile, standing: { guild: 0 }, residentAffinity: { bobo: 1 },
    purseSocialEffects: { confirmedTrade: legacy.day, remedyReturned: returned.day }, purseCase: { ...restOfCase, blackMarket,
    sealInquiry: { ...sealInquiry, remedy: { recovered: pickup, returned: giveBackRecord } } } });
  assert.match((await market()).content, /啵啵的警戒已解除/);
  const invitation = await guild();
  assert.match(invitation.content, /商會聲望\*\*　0[\s\S]*商會邀請/);
  assert.ok(control(await press(invitation, '查看本週傳聞'), '商會櫃檯'));

  card = await press(await inquiry(insufficient), recoveryLabel, insufficient);
  card = await press(await press(card, revisitLabel, insufficient), returnLabel, insufficient);
  assert.match(card.content, /守衛沒能查清當晚的事.*今天你把這張紙送回來/);
  assert.equal(read(insufficient).profile.purseCase.sealInquiry.verdict.outcome, 'insufficient');
  assert.equal(read(insufficient).profile.standing.guild, 1);

  game.close();
  now += dayLength;
  game = reopen();
  assert.equal(receipt(await interact(returnEvent)), returnReceipt);
  assert.deepEqual(read().profile, returned.profile);
  assert.equal(read().version, returned.version);
  assert.match((await inquiry()).content, /補救完成.*已交還啵啵/);
  for (const action of [recover, giveBack, 'case-report', 'case-black-market-confirm']) assert.equal(act(action).receipt, undefined);
  assert.equal(game.receipts(upheld).filter(item => item.silver === 52).length, 1);
  assert.equal(game.receipts(upheld).filter(item => item.silver === -18).length, 1);
  for (const action of ['life-gather', 'buy-bread', 'honey-boat', 'honey-slip', 'honey-report']) assert.ok(act(action).receipt);
  now += dayLength;
  const issue = game.exchange().issue.id;
  for (const step of ['witness', 'proof', 'guild']) assert.ok(act(`news-${step}-${issue}`).receipt);
  assert.equal(read().profile.standing.guild, 1);
  assert.equal(read().profile.residentAffinity.bobo, 1);
  assert.deepEqual(read(legal).profile, legalClosed.profile);
});

test('the NPC purse theft can resume an old case, requires its own evidence and settles once', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'duskbell-purse-theft-'));
  const file = join(directory, 'test.sqlite');
  const dayLength = 86_400_000;
  let now = Date.parse('2026-12-28T04:59:59.999+08:00');
  const reopen = () => openGame(file, () => now);
  let game = reopen();
  t.after(() => {
    game.close();
    rmSync(directory, { recursive: true });
  });

  const thief = '42';
  const legal = '43';
  const offer = '查看偷竊選項';
  const take = 'case-theft-confirm';
  const ruling = 'case-inquiry-verdict';
  const restore = 'case-remedy-return';
  const read = (player = thief) => game.read(player);
  const act = (action, player = thief) => game.apply(player, read(player).version, action, read(player).day);
  const interact = (event = input, player = thief) => respond({ ...event, user: { id: player } }, app, scope, game);
  const control = (card, label) => card.components.flatMap(row => row.components).find(item => item.label === label);
  const click = (card, label) => {
    const item = control(card, label);
    assert.ok(item, label);
    return { ...button, customId: item.custom_id };
  };
  const press = (card, label, player = thief) => interact(click(card, label), player);
  const receipt = card => card.content.match(/收據 #\d+/)?.[0];

  completeTutorial(game, thief);
  completeTutorial(game, legal);
  let card = await press(await interact(), '居民與案件');
  assert.equal(control(card, offer), undefined);
  assert.equal(act(take).receipt, undefined);
  card = await press(card, '接下尋袋委託');
  card = await press(card, '檢查櫃檯物證');
  assert.equal(control(card, offer), undefined);
  assert.match(act(take).notice, /位置和歸屬/);
  await press(card, '問船夫證詞');
  for (const action of ['case-accept', 'case-witness', 'case-evidence']) assert.ok(act(action, legal).receipt);
  const legacy = read();
  const other = read(legal);
  assert.equal(legacy.profile.purseCase.theft, undefined);
  game.close();
  game = reopen();

  card = await press(await interact(), '繼續查案');
  card = await press(card, offer);
  assert.match(card.content, /啵啵的事件物品[\s\S]*原委託的報酬不再發放/);
  assert.match(card.content, /申辯前不扣款[\s\S]*今日為 18 銀[\s\S]*最多扣現金餘額/);
  assert.match(card.content, /可免費交還原錢袋/);
  assert.deepEqual(read(), legacy);
  const stale = click(card, '確認擅取錢袋');
  assert.equal(await interact(stale, legal), undefined);
  assert.ok(control(await press(card, '回到案件'), offer));
  now++;
  const newDay = read();
  card = await interact(stale);
  assert.match(card.content, /確認卡已跨日/);
  assert.deepEqual(read(), newDay);
  const takeEvent = click(card, '確認擅取錢袋');
  card = await interact(takeEvent);
  const takeReceipt = receipt(card);
  assert.ok(takeReceipt);
  assert.match(card.content, /青線錢袋失竊盤查/);
  const taken = read();
  const transfer = { event: 'green-purse-theft', item: '青線錢袋', owner: '啵啵', source: '啵啵的櫃檯底下',
    destination: '旅人代管', location: '啵啵的雜貨店', witnessScope: '櫃檯旁歸還麻繩的船夫', day: taken.day };
  assert.deepEqual(taken.profile, { ...legacy.profile, purseCase: { ...legacy.profile.purseCase, theft: transfer } });
  assert.deepEqual(read(legal).profile, other.profile);
  assert.equal(act('case-report').receipt, undefined);
  assert.equal(act('case-black-market-confirm').receipt, undefined);
  assert.equal(act(restore).receipt, undefined);
  assert.equal(act('case-inquiry-check').receipt, undefined);
  const lawful = act('case-report', legal);
  assert.equal(lawful.receipt.silver, 30);
  assert.equal(lawful.profile.purseCase.theft, undefined);
  const lawfulCase = await press(await interact(input, legal), '居民與案件', legal);
  assert.equal(control(lawfulCase, offer), undefined);
  assert.equal(act(take, legal).receipt, undefined);

  card = await press(card, '聽錢袋失竊傳聞 · 免費');
  assert.match(act('case-inquiry-check').notice, /同一起失竊/);
  card = await press(card, '問船夫看見誰帶走錢袋 · 查證 1 次');
  assert.equal(control(card, '請守衛核對證據'), undefined);
  assert.match(act('case-inquiry-check').notice, /證詞與物證都要核對/);
  card = await press(card, '請守衛核對持有的錢袋 · 查證 1 次');
  assert.match(card.content, /證詞｜船夫的失竊證詞[\s\S]*物證｜守衛的封記核對單/);
  card = await press(card, '請守衛核對證據');
  assert.match(card.content, /通緝 · 待申辯/);
  assert.equal(act(ruling).receipt, undefined);
  assert.equal(read().profile.balance, taken.profile.balance);
  card = await press(card, '提交書面申辯');
  const verdictEvent = click(card, '確認守衛裁決 · 實扣 18 銀');
  card = await interact(verdictEvent);
  const verdictReceipt = receipt(card);
  assert.ok(verdictReceipt);
  assert.match(card.content, /錢袋失竊成立.*船夫的目擊與封記核對單/);
  const convicted = read();
  assert.equal(convicted.profile.balance, taken.profile.balance - 18);
  assert.equal(convicted.profile.purseCase.closedDay, undefined);
  assert.equal(convicted.profile.purseCase.sealInquiry.verdict.event, transfer.event);

  const returnEvent = click(await press(card, '回訪啵啵'), '把原錢袋交還啵啵');
  card = await interact(returnEvent);
  const returnedReceipt = receipt(card);
  assert.ok(returnedReceipt);
  const returned = read();
  assert.equal(returned.profile.purseCase.closedDay, returned.day);
  assert.deepEqual(returned.profile.purseCase.sealInquiry.remedy.returned, { day: returned.day, event: transfer.event,
    transferDay: transfer.day, from: transfer.destination, to: '啵啵' });
  for (const key of ['balance', 'materials', 'experience', 'reportDay', 'standing', 'residentAffinity']) {
    assert.deepEqual(returned.profile[key], convicted.profile[key], key);
  }

  game.close();
  now += dayLength;
  game = reopen();
  for (const [event, original] of [[takeEvent, takeReceipt], [verdictEvent, verdictReceipt], [returnEvent, returnedReceipt]]) {
    const replay = await interact(event);
    assert.match(replay.content, /已處理/);
    assert.equal(receipt(replay), original);
  }
  assert.equal(read().version, returned.version);
  assert.deepEqual(read().profile, returned.profile);
  for (const action of [take, ruling, restore, 'case-report', 'case-black-market-confirm']) assert.equal(act(action).receipt, undefined);
  assert.equal(game.receipts(thief).filter(item => item.label.includes('青線錢袋失竊裁決')).length, 1);
  assert.deepEqual(read(legal).profile, lawful.profile);
  assert.equal(control(await press(await interact(input, legal), '居民與案件', legal), offer), undefined);
  for (const action of ['life-gather', 'buy-bread', 'honey-boat', 'honey-slip', 'honey-report']) assert.ok(act(action).receipt);
});

test('the private red-heart journal links exploration, ordered reading and free re-reading', async t => {
  let now = Date.parse('2026-12-28T12:00:00+08:00');
  const game = openGame(':memory:', () => now);
  t.after(() => game.close());
  completeTutorial(game);
  const interact = i => respond(i, app, scope, game);
  const findButton = (card, label) => card.components.flatMap(row => row.components)
    .find(component => component.label === label);
  const press = (card, label) => interact({ ...button, customId: findButton(card, label).custom_id });

  const home = await interact(input);
  assert.equal(home.flags, MessageFlags.Ephemeral);
  let journal = await press(home, '紅心遺夢錄');
  assert.match(journal.content, /已讀 0\/8 幕.*紅心研究 1\/31/);
  assert.match(journal.content, /地下工坊〉需 3 點/);
  assert.doesNotMatch(journal.content, /伊恩接過木牌|燭燈/);
  assert.equal(findButton(journal, '閱讀第 1 幕 · 地下工坊'), undefined);

  for (let trip = 0; trip < 2; trip += 1) {
    for (const action of ['heart-enter', 'heart-investigate', 'heart-observe', 'heart-door']) {
      game.apply('42', game.read('42').version, action);
    }
    now += 86_400_000;
  }
  journal = await press(await interact(input), '紅心遺夢錄');
  const oldJournal = journal;
  const read = await press(journal, '閱讀第 1 幕 · 地下工坊');
  assert.match(read.content, /第 1 幕 · 地下工坊/);
  assert.match(read.content, /兩隻銀兔/);
  assert.match(read.content, /深夜酒館〉需 5 點/);
  const replay = await press(oldJournal, '閱讀第 1 幕 · 地下工坊');
  assert.match(replay.content, /這個動作已處理/);
  assert.match(replay.content, /第 1 幕 · 地下工坊/);
  assert.equal(replay.content.match(/收據 #\d+/)[0], read.content.match(/收據 #\d+/)[0]);

  journal = await press(read, '回遺夢錄');
  const select = journal.components.flatMap(row => row.components)
    .find(component => component.placeholder === '重讀已讀幕');
  assert.deepEqual(select.options.map(option => option.value), ['1']);
  const version = game.read('42').version;
  const reread = await interact({ ...button, isButton: () => false, isStringSelectMenu: () => true,
    customId: select.custom_id, values: ['1'] });
  assert.match(reread.content, /兩隻銀兔/);
  assert.equal(game.read('42').version, version);
});

test('two travelers keep their cards, saved progress, receipts and all daily allowances separate', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'duskbell-friends-'));
  const filename = join(directory, 'friend-test.sqlite');
  let now = Date.parse('2026-12-27T04:59:59.999+08:00');
  let game = openGame(filename, () => now);
  t.after(() => {
    game.close();
    rmSync(directory, { recursive: true });
  });

  const first = '42';
  const second = '84';
  const interact = (id, event = input) => respond({ ...event, user: { id } }, app, scope, game);
  const components = card => card.components.flatMap(row => row.components);
  const press = (id, card, label) => interact(id, { ...button,
    customId: components(card).find(component => component.label === label).custom_id });
  const pick = (id, card, value) => interact(id, { ...button,
    customId: components(card)[0].custom_id, isButton: () => false,
    isStringSelectMenu: () => true, values: [value] });

  async function register(id, name, choices) {
    const greeting = await interact(id);
    assert.equal(greeting.flags, MessageFlags.Ephemeral);
    assert.equal(components(greeting)[0].custom_id, `duskbell:v2:${id}:0:open-name`);
    const modal = await press(id, greeting, '敲一下暮鐘');
    let card = await interact(id, { ...button, customId: modal.custom_id, isButton: () => false,
      isModalSubmit: () => true, isFromMessage: () => true, fields: { getTextInputValue: () => name } });
    card = await pick(id, card, choices[0]);
    card = await press(id, card, '就用這款');
    for (const choice of choices.slice(1)) card = await pick(id, card, choice);
    return press(id, card, '確認創角並入住');
  }

  const [firstBell, secondBell] = await Promise.all([
    register(first, '小丘旅人', ['braid', 'rabbit', 'scholar']),
    register(second, '河岸旅人', ['tied', 'plain', 'farmer'])
  ]);
  assert.match(firstBell.content, /小丘旅人/);
  assert.doesNotMatch(firstBell.content, /河岸旅人/);
  assert.match(secondBell.content, /河岸旅人/);
  assert.doesNotMatch(secondBell.content, /小丘旅人/);

  const secondBefore = game.read(second);
  assert.equal(await press(second, firstBell, '追腳印'), undefined);
  assert.deepEqual(game.read(second), secondBefore);
  assert.equal(game.read(first).version, secondBefore.version);

  let firstCard = await press(first, firstBell, '追腳印');
  firstCard = await press(first, firstCard, '確認入陵 · 6 銀');
  firstCard = await press(first, firstCard, '轉動機關');
  firstCard = await press(first, firstCard, '交差 · +30 銀');
  firstCard = await press(first, firstCard, '再探紅心王陵');
  firstCard = await press(first, firstCard, '確認再入陵 · 6 銀');
  firstCard = await press(first, firstCard, '撤退 · 結束本趟');
  assert.match(firstCard.content, /王陵剩 0 趟/);
  assert.deepEqual(game.read(second), secondBefore);

  let secondCard = await press(second, secondBell, '檢查齒輪');
  assert.match(secondCard.content, /王陵剩 2 趟/);
  secondCard = await press(second, secondCard, '確認入陵 · 6 銀');
  secondCard = await press(second, secondCard, '轉動機關');
  secondCard = await press(second, secondCard, '交差 · +30 銀');
  assert.match(secondCard.content, /王陵剩 1 趟/);
  assert.equal(game.read(first).profile.balance, 168);
  assert.equal(game.read(second).profile.balance, 174);

  let life = await press(first, firstCard, '生活');
  for (let use = 0; use < 3; use += 1) life = await press(first, life, '採集鐘樓藥草');
  assert.match(life.content, /生活剩 0\/3 次/);
  let secondLife = await press(second, secondCard, '生活');
  assert.match(secondLife.content, /生活剩 3\/3 次/);
  secondLife = await press(second, secondLife, '到雲海岸邊釣魚');
  assert.match(secondLife.content, /生活剩 2\/3 次/);
  assert.match(secondLife.content, /鐘樓藥草 ×0.*雲岸小魚 ×1/);

  let caseA = await press(first, await interact(first), '居民與案件');
  caseA = await press(first, caseA, '接下尋袋委託');
  caseA = await press(first, caseA, '問船夫證詞');
  caseA = await press(first, caseA, '檢查櫃檯物證');
  assert.match(caseA.content, /查證剩 0\/2 次.*交差剩 0\/1 次/);
  let caseB = await press(second, await interact(second), '居民與案件');
  assert.match(caseB.content, /查證剩 2\/2 次.*交差剩 0\/1 次/);
  caseB = await press(second, caseB, '接下尋袋委託');
  caseB = await press(second, caseB, '檢查櫃檯物證');
  assert.match(caseB.content, /查證剩 1\/2 次/);
  assert.doesNotMatch(caseB.content, /船夫的證詞/);

  const profiles = [game.read(first).profile, game.read(second).profile];
  game.close();
  now += 1;
  game = openGame(filename, () => now);
  assert.deepEqual([game.read(first).profile, game.read(second).profile], profiles);
  if (localArt) {
    assert.equal((await interact(first)).thumbnail.url, 'attachment://traveler-single-braid-v1.png');
    assert.equal((await interact(second)).thumbnail.url, 'attachment://traveler-tied-hair-v1.png');
  }
  caseA = await press(first, await interact(first), '繼續查案');
  caseA = await press(first, caseA, '歸還錢袋並交差 · +30 銀');
  assert.match(caseA.content, /198 銀/);
  assert.match(caseA.content, /交差剩 0\/1 次/);
  caseB = await press(second, await interact(second), '繼續查案');
  assert.match(caseB.content, /查證剩 2\/2 次.*交差剩 1\/1 次/);
  assert.match(caseB.content, /174 銀/);
  caseB = await press(second, caseB, '問船夫證詞');
  caseB = await press(second, caseB, '歸還錢袋並交差 · +30 銀');
  assert.match(caseB.content, /204 銀/);
  const receiptA = game.receipts(first)[0];
  const receiptB = game.receipts(second)[0];
  assert.equal(receiptA.balance, 198);
  assert.equal(receiptB.balance, 204);
  assert.ok(!game.receipts(first).some(receipt => receipt.id === receiptB.id));
  assert.ok(!game.receipts(second).some(receipt => receipt.id === receiptA.id));
});

test('tutorial and first club visit spend both trips and leave the other courts untouched', async t => {
  const game = openGame(':memory:', () => basePriceTime);
  t.after(() => game.close());
  completeTutorial(game);
  const apply = action => game.apply('42', game.read('42').version, action);
  const entry = apply('heart-enter-club');
  assert.equal(entry.profile.trips.count, 2);
  const card = await respond(input, app, scope, game);
  if (localArt) assert.equal(card.image.url, 'attachment://club-sky-river-v1.png');
  apply('heart-investigate');
  apply('heart-observe');
  const victory = apply('heart-door');
  assert.equal(victory.profile.research, 1);
  assert.equal(victory.profile.courts.club.research, 1);
  for (const action of ['heart-enter-spade', 'heart-enter-diamond', 'heart-enter']) {
    const rejected = apply(action);
    assert.equal(rejected.version, victory.version);
    assert.match(rejected.notice, /趟次已用完/);
    assert.deepEqual(rejected.profile, victory.profile);
  }
});

test('every investigation keeps clues on the choice card, gives a specific retry and resumes its result', t => {
  let now = basePriceTime;
  const game = openGame(':memory:', () => now);
  t.after(() => game.close());
  completeTutorial(game);
  const read = () => game.read('42');
  const act = action => game.apply('42', read().version, action, read().day);
  const visited = new Set();
  for (const [key, court] of Object.entries(courts)) {
    const entry = key === 'heart' ? 'heart-enter' : `heart-enter-${key}`;
    while (courtProgress(read().profile, key).research < 31) {
      now += 86400000;
      if (read().profile.balance < read().tariff.entry) act('sell-all');
      const run = act(entry);
      assert.ok(run.receipt);
      const room = court.acts[run.profile.expedition.act - 1];
      visited.add(room.room);
      act('heart-investigate');
      const clue = act('heart-observe');
      const failure = act('heart-wrong');
      const card = renderCard('42', failure);
      const { retry, result } = discoveries[room.room];
      for (const line of [room.search, room.clue, retry]) assert.ok(card.content.includes(line));
      assert.ok(!card.content.includes(result));
      assert.equal(failure.version, clue.version);
      assert.deepEqual(read().profile, clue.profile);
      const success = act('heart-door');
      assert.ok(success.receipt);
      const replay = game.apply('42', clue.version, 'heart-door');
      assert.equal(replay.receipt.id, success.receipt.id);
      assert.ok(renderCard('42', read()).content.includes(result));
    }
  }
  assert.equal(visited.size, 32);
  assert.deepEqual(visited, new Set(Object.keys(discoveries)));
});

test('four courts keep separate books and unlock the finale before the 32nd memory', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'four-courts-'));
  const filename = join(directory, 'journey.sqlite');
  let now = basePriceTime;
  let game = openGame(filename, () => now, () => 0);
  t.after(() => {
    game.close();
    rmSync(directory, { recursive: true });
  });
  completeTutorial(game);
  const read = () => game.read('42');
  const apply = action => game.apply('42', read().version, action, read().day);
  const interact = event => respond(event, app, scope, game);
  const controls = card => card.components.flatMap(row => row.components);
  const press = async (card, label) => {
    const target = controls(card).find(component => component.label === label);
    assert.ok(target, label);
    const next = await interact({ ...button, customId: target.custom_id });
    assert.ok(next.content.length <= 2000 && next.components.length <= 5);
    assert.ok(controls(next).every(control => control.custom_id.length <= 100));
    return next;
  };
  const hub = async () => press(await interact(input), '四王遺夢');
  const startingVersion = read().version;
  const scenes = {
    heart: 'red-heart-outer-corridor-v2.png', club: 'club-sky-river-v1.png',
    spade: 'spade-rose-gate-v1.png', diamond: 'diamond-wordless-library-v1.png'
  };
  assert.equal(apply('story-finale').version, startingVersion);
  assert.equal(read().profile.finaleDay, undefined);
  for (const [key, court] of Object.entries(courts)) {
    const prefix = key === 'heart' ? 'story' : `story-${key}`;
    const entry = key === 'heart' ? 'heart-enter' : `heart-enter-${key}`;
    const progress = () => courtProgress(read().profile, key);
    const before = progress().research;
    const preview = await press(await hub(), `探索${court.suit}王陵`);
    assert.ok(preview.content.includes(court.name));
    const arrived = await press(preview, `確認再入陵 · ${read().tariff.entry} 銀`);
    assert.ok(arrived.content.includes(court.acts[0].approach));
    assert.equal(apply('heart-enter-club').receipt, undefined);
    assert.equal(apply(`${prefix}-read-1`).receipt, undefined);
    game.close();
    now += 86400000;
    game = openGame(filename, () => now, () => 0);
    const search = await press(await interact(input), '和平調查');
    const clue = await press(search, key === 'heart' ? '觀察停擺順序' : '查閱通行線索');
    assert.ok(clue.content.includes(court.acts[0].search));
    assert.ok(clue.content.includes(court.acts[0].clue));
    const retry = await press(clue, court.acts[0].decoy);
    if (localArt) {
      for (const card of [preview, arrived, search, clue, retry]) {
        assert.equal(card.image.url, `attachment://${scenes[key]}`);
        assert.equal(card.thumbnail.url, 'attachment://traveler-single-braid-v1.png');
      }
    }
    const response = discoveries[court.acts[0].room];
    assert.ok(retry.content.includes(response.retry));
    assert.ok(!retry.content.includes(response.result));
    assert.equal(progress().research, before);
    const result = await press(retry, court.acts[0].bypass);
    assert.ok(result.content.includes(response.result));
    assert.ok((await interact(input)).content.includes(response.result));
    assert.equal(progress().research, before + 1);
    const rooms = new Set();
    while (progress().research < 31) {
      if (read().profile.balance < read().tariff.entry) apply('sell-all');
      const run = apply(entry);
      assert.ok(run.receipt);
      rooms.add(run.profile.expedition.act);
      if (run.profile.trips.count === 2) now += 86400000;
      if (key === 'club' && progress().research === 3) {
        const flooded = await press(await interact(input), '和平調查');
        const gauge = await press(flooded, '查閱通行線索');
        assert.match(gauge.content, /潮尺降到那裡，石橋就露出來了/);
        const passed = await press(gauge, '等水退到最下面的魚刺');
        assert.match(passed.content, /水退到最後一根魚刺，露出整座石橋/);
      } else if (key === 'spade' && progress().research === 5) {
        const checkIn = await press(await interact(input), '和平調查');
        const seats = await press(checkIn, '出示邀請函，核對座位名冊');
        assert.match(seats.content, /騎士驗過邀請函，把座位名冊翻到末頁/);
        const passed = await press(seats, '搬回王座後的椅子');
        assert.match(passed.content, /騎士就在座位名冊上勾了一筆，側身讓路/);
      } else {
        const route = progress().research % 2 === 0
          ? ['fight', 'attack', 'defend', 'attack', 'attack', 'defend', 'attack']
          : ['investigate', 'observe', 'door'];
        for (const step of route) {
          const mirrorSide = step === 'attack' ? combatTurn(read().profile.expedition).mirrorSide : undefined;
          assert.ok(apply(`heart-${mirrorSide ? `mirror-${mirrorSide}` : step}`).receipt);
        }
      }
      assert.equal(read().profile.expedition.result, 'success');
      if (progress().research === 30) {
        const discovery = await interact(input);
        assert.ok(discovery.content.includes(court.crownNote));
        if (localArt) {
          const file = key === 'heart' ? 'red-heart' : key;
          assert.equal(discovery.image.url, `attachment://${file}-crown-v1.png`);
        }
      }
    }
    assert.equal(rooms.size, 8);
    assert.ok(read().profile.catalog.includes(`${court.suit}王冠`));
    assert.equal(apply(`${prefix}-read-2`).receipt, undefined);
    assert.equal(apply(`${prefix}-finish`).receipt, undefined);
    assert.equal(apply(`${prefix}-loss`).receipt, undefined);
    const shelf = await hub();
    assert.ok(!controls(shelf).some(control => control.label === '赴四人的晚宴'));
    if (key === 'diamond') {
      assert.doesNotMatch(shelf.content, /裝訂成/);
      const ending = await press(shelf, '閱讀終章');
      assert.match(ending.content, /四座空棺/);
      if (localArt) assert.equal(ending.image.url, 'attachment://finale-v1.png');
      const version = read().version;
      await press(shelf, '閱讀終章');
      assert.equal(read().version, version);
    } else assert.ok(!controls(shelf).some(control => control.label === '閱讀終章'));
    let book = await press(await hub(), `${court.suit}遺夢錄`);
    assert.ok(book.content.includes(court.greeting));
    if (localArt) {
      const version = key === 'spade' ? 'v2' : 'v1';
      assert.equal(book.image.url, `attachment://${court.portrait}-first-meeting-${version}.png`);
      if (key === 'spade') {
        assert.match(book.content, /紅玫瑰/);
        assert.match(book.files.find(file => file.name.startsWith('selo-')).description, /紅玫瑰/);
      }
    }
    for (const [index, chapter] of court.acts.entries()) {
      book = await press(book, `閱讀第 ${index + 1} 幕 · ${chapter.title}`);
      assert.ok(book.content.includes(chapter.memory[0]));
      if (localArt && index === 3) {
        assert.equal(book.image.url, `attachment://${court.portrait}-fourth-act-v1.png`);
        if (key === 'spade') assert.match(book.files.find(f => f.name.startsWith('selo-')).description, /紅玫瑰/);
      }
    }
    const end = await press(book, `閱讀${court.suit}結局`);
    assert.ok(end.content.includes(court.ending.title));
    const beforeEndings = read().profile.balance;
    let current = end;
    for (const [branch, label] of Object.entries(branches)) {
      const option = alternateEndings[key][branch];
      const alternate = await press(current, `${label} · ${option.choice}`);
      assert.ok(alternate.content.includes(option.memory[0]));
      current = await press(alternate, '回到圓滿結局');
      const savedVersion = read().version;
      const again = await press(current, `${label} · 重讀〈${option.title}〉`);
      assert.ok(again.content.includes(option.memory[0]));
      assert.equal(read().version, savedVersion);
      assert.equal(read().profile.balance, beforeEndings);
    }
    const shelfAgain = await press(end, '回遺夢錄');
    const menu = controls(shelfAgain).find(component => component.options);
    assert.equal(menu.options.length, 8);
    const version = read().version;
    const reread = await interact({ ...button, isButton: () => false, isStringSelectMenu: () => true,
      customId: menu.custom_id, values: ['2'] });
    assert.ok(reread.content.includes(court.acts[1].memory[0]));
    assert.equal(read().version, version);
    now += 86400000;
  }
  assert.match((await hub()).content, /裝訂成/);
  const beforeAlbum = read().version;
  let album = await press(await interact(input), '角色與背包');
  for (const [key, court] of Object.entries(courts)) {
    if (key !== 'heart') album = await press(album, `${court.suit}王冠`);
    assert.ok(album.content.includes(court.crownNote));
    assert.ok(controls(album).find(item => item.label === `${court.suit}王冠`).disabled);
    if (localArt) {
      const file = key === 'heart' ? 'red-heart' : key;
      assert.equal(album.image.url, `attachment://${file}-crown-v1.png`);
    }
    assert.equal(read().version, beforeAlbum);
  }
  assert.match((await press(await hub(), '重讀終章')).content, /四座空棺/);
  const invitation = await hub();
  const dinner = await press(invitation, '赴四人的晚宴');
  assert.match(dinner.content, /第五張椅子/);
  if (localArt) assert.equal(dinner.image.url, 'attachment://dinner-v1.png');
  const afterDinner = read().version;
  await press(invitation, '赴四人的晚宴');
  assert.match((await press(await hub(), '重讀晚宴')).content, /第五張椅子/);
  assert.equal(read().version, afterDinner);
  assert.equal(game.read('84').profile, null);
});
