import {
  LabelBuilder, MessageFlags, ModalBuilder, SlashCommandBuilder, TextInputBuilder, TextInputStyle
} from 'discord.js';
import { cardPrefix, renderCard } from './town-card.js';

export function readScope(env) {
  const guildId = env.DUSKBELL_GUILD_ID?.trim();
  const channelId = env.DUSKBELL_CHANNEL_ID?.trim();
  if (![guildId, channelId].every(id => /^\d{17,20}$/.test(id ?? ''))) {
    throw new Error('請設定測試伺服器與頻道 ID。');
  }
  return { guildId, channelId };
}
export const town = new SlashCommandBuilder().setName('城鎮').setDescription('進入暮鐘鎮或繼續旅程');

export function checkIdentity(expected, actual) {
  if (!/^\d{17,20}$/.test(expected ?? '') || expected !== actual) {
    throw new Error('請核對暮鐘鎮專用的 Application ID 與 Bot Token。');
  }
}

const pages = new Set(['home', 'bag', 'market', 'red-heart', 'life', 'produce']);
const selections = new Set(['avatar', 'mask', 'origin']);
const storyActions = new Set(['enroll', 'enter', 'clear', 'report']);
const marketActions = new Set(['buy-bread', 'buy-torch', 'sell-one', 'sell-all']);

function nameModal(customId) {
  return new ModalBuilder().setCustomId(customId).setTitle('旅人名冊').addLabelComponents(
    new LabelBuilder().setLabel('旅人名字').setTextInputComponent(
      new TextInputBuilder().setCustomId('name').setStyle(TextInputStyle.Short)
        .setMinLength(1).setMaxLength(24).setRequired(true)
    )
  );
}

export async function respond(interaction, appId, { guildId, channelId }, game) {
  if (!appId || !guildId || !channelId || interaction.applicationId !== appId ||
      interaction.guildId !== guildId || interaction.channelId !== channelId || interaction.channel?.isThread()) return;

  const player = interaction.user.id;
  if (interaction.isChatInputCommand()) {
    if (interaction.commandName !== town.name) return;
    return interaction.reply({
      flags: MessageFlags.Ephemeral,
      ...renderCard(player, game.read(player))
    });
  }

  if (!interaction.customId?.startsWith(cardPrefix)) return;
  const [owner, rawVersion, cardAction, extra] = interaction.customId.slice(cardPrefix.length).split(':');
  const version = Number(rawVersion);
  if (owner !== player || extra !== undefined || !/^\d+$/.test(rawVersion ?? '') || !Number.isSafeInteger(version)) return;

  let action = cardAction;
  let value;
  if (interaction.isButton()) {
    if (action === 'open-name') {
      const state = game.read(player);
      if (state.version === version && !state.profile) {
        return interaction.showModal(nameModal(`${cardPrefix}${player}:${version}:name`));
      }
      return interaction.update(renderCard(player, state));
    }
    if (pages.has(action)) {
      const history = action === 'bag' ? game.receipts(player) : [];
      return interaction.update(renderCard(player, game.read(player), action, history));
    }
    if (action?.startsWith('clue-')) {
      value = action.slice('clue-'.length);
      action = 'clue';
    } else if (!storyActions.has(action) && !marketActions.has(action) &&
      !action?.startsWith('heart-') && !action?.startsWith('life-')) return;
  } else if (interaction.isStringSelectMenu() && selections.has(action)) {
    if (interaction.values.length !== 1) return;
    [value] = interaction.values;
  } else if (interaction.isModalSubmit() && action === 'name' && interaction.isFromMessage()) {
    value = interaction.fields.getTextInputValue('name');
  } else {
    return;
  }

  await interaction.deferUpdate();
  const result = game.apply(player, version, action, value);
  let page = 'home';
  if (marketActions.has(action)) page = 'market';
  if (action === 'heart-enter' && !result.receipt) page = 'red-heart';
  if (action.startsWith('life-')) page = action.startsWith('life-sell-') ? 'produce' : 'life';
  return interaction.editReply(renderCard(player, result, page));
}
