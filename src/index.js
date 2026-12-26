import { mkdirSync } from 'node:fs';
import { Client, Events, GatewayIntentBits, PermissionFlagsBits, Routes } from 'discord.js';
import { openGame } from './store.js';
import { readScope, checkIdentity, respond, town } from './town.js';

const appId = process.env.DUSKBELL_APP_ID?.trim();
const token = process.env.DUSKBELL_BOT_TOKEN?.trim();
const scope = readScope(process.env);
const { guildId, channelId } = scope;
const client = new Client({ intents: [GatewayIntentBits.Guilds] });
const register = process.argv.includes('--register');

function fail(error) {
  console.error('啟動失敗，請檢查專用憑證、伺服器安裝與頻道可見權限。', error.code ?? error.name);
  client.destroy();
  process.exitCode = 1;
}

async function ready() {
  checkIdentity(appId, client.application.id);
  const channel = await client.channels.fetch(channelId);
  if (!channel || channel.guildId !== guildId || !channel.isTextBased() || channel.isThread() ||
      !channel.permissionsFor(client.user)?.has(PermissionFlagsBits.ViewChannel)) {
    throw new Error('測試頻道無法使用');
  }
  if (register) {
    const command = await client.application.commands.create(town.toJSON(), guildId);
    console.log('已註冊測試群指令', command.name, command.id);
    await client.destroy();
    return;
  }
  const dataDir = new URL('../data/', import.meta.url);
  mkdirSync(dataDir, { recursive: true });
  const database = new URL(`${appId}-${guildId}.sqlite`, dataDir);
  const game = openGame(database);
  client.on(Events.InteractionCreate, i => {
    respond(i, appId, scope, game).catch(error => console.warn('互動失敗', error.code ?? error.name));
  });
  console.log('暮鐘鎮測試入口在線', appId, guildId, channelId);
}

async function start() {
  if (!appId || !token) throw new Error('缺少設定');
  const app = await client.rest.setToken(token).get(Routes.currentApplication());
  checkIdentity(appId, app.id);
  if (app.interactions_endpoint_url) throw new Error('此機器人使用 Gateway');
  client.once(Events.ClientReady, () => ready().catch(fail));
  await client.login(token);
}
start().catch(fail);
