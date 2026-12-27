import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Collection, ComponentType as Type, ContainerBuilder, MessageFlags, Routes } from 'discord.js';
import { openGame } from '../src/store.js';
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
  const hit = click(card, '火花 · 傷害 +3');
  card = await interact(hit);
  assert.match(card.content, /已用過「火花」/);
  assert.equal(read().profile.expedition.enemyHealth, 9);
  game.close();
  now++;
  game = openGame(file, () => now);
  const resumed = read();
  assert.notEqual(resumed.day, trip.day);
  await interact(hit);
  game.apply('42', start.version, 'heart-enter-club');
  assert.deepEqual(read(), resumed);
  assert.equal(apply('heart-assist-0').version, resumed.version);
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
  assert.equal(read().version, broken.version);
  card = await press(card, '防禦');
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
  assert.equal(read().version, tethered.version);
  card = await press(card, '攻擊');
  assert.match(card.content, /引潮騎士長 14\/22[\s\S]*避開了倒懸回流/);
  assert.equal(read().profile.expedition.health, tethered.profile.expedition.health);
  assert.equal(read().profile.expedition.tethered, undefined);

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
  assert.equal(read().version, weakened.version);
  card = await press(card, '防禦');
  assert.equal(read().profile.expedition.health, weakened.profile.expedition.health - 1);
  assert.equal(read().profile.expedition.mirrorExposed, undefined);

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
  assert.match(findButton(posted, '全賣 2 份 · +36 銀').custom_id, /:sell-all:2026-12-26$/);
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
