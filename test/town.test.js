import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MessageFlags, Routes } from 'discord.js';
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
  reply: data => data, update: data => data
};
const button = { ...input, isChatInputCommand: () => false, isButton: () => true,
  customId: 'duskbell:bell:v1:42' };

test('only the intended guild, channel and application', async () => {
  assert.equal(guildId, '111111111111111111');
  assert.equal(channelId, '222222222222222222');
  for (const i of [input, button]) {
    for (const invalid of [{ guildId: 'other' }, { channelId: 'thread' },
      { guildId: null }, { applicationId: 'other' }]) {
      assert.equal(await respond({ ...i, ...invalid }, app, scope), undefined);
    }
  }
});
test('one private greeting and a bound button', async () => {
  assert.equal(town.toJSON().name, '城鎮');
  const first = await respond(input, app, scope);
  assert.equal(first.flags, MessageFlags.Ephemeral);
  assert.equal(first.components[0].components[0].custom_id, button.customId);
  assert.deepEqual((await respond(button, app, scope)).components, []);
  assert.equal(await respond({ ...button, user: { id: '7' } }, app, scope), undefined);
  assert.equal(await respond({ ...input, commandName: '其他' }, app, scope), undefined);
});
test('reject missing and mismatched credentials before registration', () => {
  assert.equal(Routes.currentApplication(), '/applications/@me');
  assert.throws(() => checkIdentity(undefined, undefined));
  assert.throws(() => checkIdentity(app, '123'));
  checkIdentity(app, app);
});
