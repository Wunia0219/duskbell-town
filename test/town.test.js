import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MessageFlags, Routes } from 'discord.js';
import { openGame } from '../src/store.js';
import { respond, readScope, checkIdentity, town } from '../src/town.js';

const app = '123456789012345678';
const scope = readScope({
  DUSKBELL_GUILD_ID: '111111111111111111',
  DUSKBELL_CHANNEL_ID: '222222222222222222'
});
const { guildId, channelId } = scope;

test('missing or malformed scope fails closed', () => {
  assert.throws(() => readScope({}));
  assert.throws(() => readScope({ DUSKBELL_GUILD_ID: guildId, DUSKBELL_CHANNEL_ID: '*' }));
  assert.throws(() => readScope({ DUSKBELL_CHANNEL_ID: channelId }));
});

const input = {
  guildId, channelId, applicationId: app, commandName: '城鎮', user: { id: '42' },
  isChatInputCommand: () => true, isButton: () => false,
  isStringSelectMenu: () => false, isModalSubmit: () => false,
  reply: data => data, update: data => data, showModal: data => data.toJSON(),
  deferUpdate: async () => {}, editReply: data => data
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

test('one private card completes the tutorial and views receipts', async t => {
  const game = openGame(':memory:');
  t.after(() => game.close());
  const interact = i => respond(i, app, scope, game);
  const buttons = card => card.components.flatMap(r => r.components);
  const press = (card, label) => interact({ ...button,
    customId: buttons(card).find(component => component.label === label).custom_id });
  const pick = (card, value) => interact({ ...button, isButton: () => false, isStringSelectMenu: () => true,
    values: [value], customId: buttons(card)[0].custom_id });

  let card = await interact(input);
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
  card = await pick(card, 'rabbit');
  card = await pick(card, 'scholar');
  assert.match(card.content, /借書證/);
  card = await press(card, '確認創角並入住');
  assert.match(card.content, /150 銀/);
  card = await press(card, '請守鐘人作證');
  assert.match(card.content, /守鐘人說/);
  card = await press(card, '確認入陵 · 6 銀');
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

function completeTutorial(game) {
  for (const [action, value] of [
    ['name', '旅人'], ['avatar', 'braid'], ['mask', 'rabbit'], ['origin', 'scholar'],
    ['enroll'], ['clue', 'gear'], ['enter'], ['clear'], ['report']
  ]) {
    game.apply('42', game.read('42').version, action, value);
  }
}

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

test('private town card connects three life jobs to the produce market and receipts', async t => {
  const game = openGame(':memory:');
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
