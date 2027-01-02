import {
  LabelBuilder, MessageFlags, ModalBuilder, SlashCommandBuilder, TextInputBuilder, TextInputStyle
} from 'discord.js';
import { cardArt } from './card-art.js';
import { framedReply } from './card-frame.js';
import { courts } from './courts.js';
import { companions } from './companion-stories.js';
import { attributes, departureGearAction, forgeGearAction } from './character.js';
import { professions } from './professions.js';
import { confirmBlackMarket, confirmPurseTheft, recoverSeal, returnSeal } from './residents.js';
import { confirmHoneyDisguise, correctHoneyRegister } from './honey.js';
import { confirmGuildBribe, withdrawGuildRequest } from './guild-ledger.js';
import { amendPropRoomRegister, confirmPropRoomEntry } from './prop-room.js';
import { confirmLanternLie, correctLanternReport } from './lantern-report.js';
import {
  confirmTicketBuyback, confirmTicketCompensation, confirmTicketSentence, ticketBuybackPage, ticketCompensationPage,
  ticketHushPage, ticketLedgerPage, ticketOfficeRevisitPage, ticketSentencePage, ticketTransferPage
} from './ticket-order.js';
import { chapters } from './achievements.js';
import { districts } from './street-stories.js';
import { streetScene } from './town-walks.js';
import { encounters } from './encounters.js';
import { unlockedNotes } from './field-notes.js';
import { activeExpedition, avatars } from './first-night.js';
import { advancedLifeAction, deepWorkSaleAction } from './life.js';
import { contracts, orderPattern, reminderPattern } from './exchange.js';
import { newsAction } from './gazette.js';
import { eventShopPurchase, isMarketSale, marketQuantityAction, marketSaleAction, marketSaleOffer, previousMarketQuote } from './market.js';
import { actionUsesDay, cardPrefix, renderCard, shareItems } from './town-card.js';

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

const pages = new Set(['home', 'bag', 'market', 'red-heart', 'life', 'produce', 'housing', 'residents', 'story', 'story-ending']);
pages.add('life-deep-work');
pages.add('black-market');
pages.add('purse-theft');
pages.add('seal-inquiry');
pages.add('purse-revisit');
pages.add('prop-room');
pages.add('prop-room-sneak');
pages.add('prop-room-inquiry');
pages.add('lantern-report');
pages.add('lantern-report-lie');
pages.add('lantern-report-inquiry');
pages.add('guild');
pages.add('guild-ledger');
pages.add('guild-bribe');
pages.add('guild-bribe-inquiry');
pages.add('tombs');
pages.add('finale');
pages.add('dinner');
pages.add('friends');
pages.add('theater');
pages.add('character');
pages.add('profession');
pages.add('attributes');
pages.add('notes');
pages.add('honey');
pages.add('honey-disguise');
pages.add('honey-inquiry');
pages.add('cargo');
pages.add('cargo-inquiry');
pages.add('ticket-order');
pages.add('ticket-order-inquiry');
pages.add(ticketSentencePage);
pages.add(ticketCompensationPage);
pages.add(ticketLedgerPage);
pages.add(ticketOfficeRevisitPage);
pages.add(ticketHushPage);
pages.add(ticketTransferPage);
pages.add(ticketBuybackPage);
pages.add('trail');
pages.add('shelf');
pages.add('mirror');
pages.add('forge');
pages.add('shop-ferry');
pages.add('shop-blue');
pages.add('share');
pages.add('fishing');
pages.add('workshop');
for (const key of Object.keys(encounters)) pages.add(`chronicle-${key}`);
for (const key of Object.keys(districts)) pages.add(`street-${key}`);
for (const key of Object.keys(chapters)) pages.add(`marks-${key}`);
for (const key of Object.keys(courts)) {
  pages.add(`crown-${key}`);
  pages.add(`album-${key}`);
  pages.add(`appraiser-${key}`);
  pages.add(`quiet-${key}`);
  if (key === 'heart') continue;
  pages.add(`visit-${key}`);
  pages.add(`story-${key}`);
  pages.add(`story-${key}-ending`);
}
const selections = new Set(['mask', 'origin']);
const townActions = new Set(['enroll', 'enter', 'clear', 'report', 'house-buy']);
const marketActions = new Set(['buy-bread', 'buy-torch', 'sell-one', 'sell-all']);

function nameModal(customId) {
  return new ModalBuilder().setCustomId(customId).setTitle('旅人名冊').addLabelComponents(
    new LabelBuilder().setLabel('旅人名字').setTextInputComponent(
      new TextInputBuilder().setCustomId('name').setStyle(TextInputStyle.Short)
        .setMinLength(1).setMaxLength(24).setRequired(true)
    )
  );
}

function quantityModal(customId, offer) {
  return new ModalBuilder().setCustomId(customId).setTitle(`出售${offer.name}`).addLabelComponents(
    new LabelBuilder().setLabel(`出售數量 · ${offer.price} 銀／${offer.unit}`).setTextInputComponent(
      new TextInputBuilder().setCustomId('quantity').setStyle(TextInputStyle.Short)
        .setMinLength(1).setMaxLength(16).setRequired(true)
    )
  );
}

async function showCard(interaction, state, page, history, preview) {
  const { art, ...card } = renderCard(interaction.user.id, state, page, history, preview);
  const images = await cardArt(art, interaction.message?.attachments);
  const legacy = Boolean(interaction.message?.content || interaction.message?.embeds?.length);
  try {
    return await interaction.editReply(framedReply(card, images, legacy));
  } catch (error) {
    // The game action has already been recorded. Retry only the display.
    if (!(images.image || images.thumbnail) || ![40005, 50013, 50035].includes(error.code)) throw error;
    return interaction.editReply(framedReply(card, {}, legacy));
  }
}

export async function respond(interaction, appId, { guildId, channelId }, game) {
  if (!appId || !guildId || !channelId || interaction.applicationId !== appId ||
      interaction.guildId !== guildId || interaction.channelId !== channelId || interaction.channel?.isThread()) return;

  const player = interaction.user.id;
  if (interaction.isChatInputCommand()) {
    if (interaction.commandName !== town.name) return;
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    return showCard(interaction, game.read(player));
  }

  if (!interaction.customId?.startsWith(cardPrefix)) return;
  const [owner, rawVersion, cardAction, cardDay, extra] = interaction.customId.slice(cardPrefix.length).split(':');
  const version = Number(rawVersion);
  if (owner !== player || extra !== undefined || !/^\d+$/.test(rawVersion ?? '') || !Number.isSafeInteger(version)) return;
  if (cardDay !== undefined && (!actionUsesDay(cardAction) || !/^\d{4}-\d{2}-\d{2}$/.test(cardDay))) return;

  let action = cardAction;
  let value = cardDay;
  const quantity = marketQuantityAction.exec(action);
  if (quantity && (interaction.isButton() || (interaction.isModalSubmit() && interaction.isFromMessage()))) {
    const [, item, price] = quantity;
    const state = game.read(player);
    if (state.profile?.stage !== 'complete' || activeExpedition(state.profile)) return;
    const page = item === 'material' ? 'market' : 'produce';
    const current = state.version === version && value === state.day && Number(price) === state.quote[item];
    if (!current) {
      await interaction.deferUpdate();
      return showCard(interaction, { ...state, notice: '數量或報價已更新，請重新確認。' }, page);
    }
    if (interaction.isButton()) {
      const offer = marketSaleOffer(state.profile, item, 1, state.quote);
      if (offer) return interaction.showModal(quantityModal(interaction.customId, offer));
      await interaction.deferUpdate();
      return showCard(interaction, state, page);
    }
    await interaction.deferUpdate();
    const amount = interaction.fields.getTextInputValue('quantity').trim();
    const offer = /^[1-9][0-9]*$/.test(amount) ? marketSaleOffer(state.profile, item, Number(amount), state.quote) : undefined;
    return showCard(interaction, offer ? state : { ...state, notice: '請輸入可出售範圍內的整數。' }, page, [], offer);
  }
  const news = newsAction.exec(action);
  const archive = /^issues-(\d{1,4})$/.exec(action);
  if ((interaction.isButton() && (action === 'gazette' || news || archive)) ||
      (interaction.isStringSelectMenu() && archive)) {
    const state = game.read(player);
    if (state.profile?.stage !== 'complete' || activeExpedition(state.profile)) return;
    const opening = interaction.isStringSelectMenu();
    const selected = opening ? interaction.values[0] : news?.[2];
    if (opening && (interaction.values.length !== 1 || !Object.hasOwn(state.profile.issues ?? {}, selected))) return;
    await interaction.deferUpdate();
    const result = news ? game.apply(player, version, action) : game.read(player);
    return showCard(interaction, { ...result, issue: game.exchange().issue,
      selected, issuePage: archive ? Number(archive[1]) : undefined }, 'gazette');
  }
  const quoteLink = /^quotes-([a-z]+)$/.exec(action);
  const trade = orderPattern.exec(action);
  const reminder = reminderPattern.exec(action);
  if ((interaction.isButton() && (action === 'exchange' || quoteLink || trade || reminder)) ||
      (interaction.isStringSelectMenu() && ['contract', 'order'].includes(action))) {
    const state = game.read(player);
    if (state.profile?.stage !== 'complete' || activeExpedition(state.profile)) return;
    const selecting = interaction.isStringSelectMenu();
    if (selecting && interaction.values.length !== 1) return;
    const pending = action === 'order' ? interaction.values[0] : undefined;
    const order = action === 'order' ? orderPattern.exec(pending) : trade;
    const key = action === 'contract' ? interaction.values[0] : quoteLink?.[1] ?? reminder?.[2] ?? order?.[1];
    if (action !== 'exchange' && !Object.hasOwn(contracts, key)) return;
    await interaction.deferUpdate();
    const result = trade || reminder ? game.apply(player, version, action) : game.read(player);
    return showCard(interaction, { ...result, board: game.exchange(), pending }, 'exchange', [], key);
  }
  if (interaction.isButton()) {
    if (action === 'open-name') {
      const state = game.read(player);
      if (state.version === version && !state.profile) {
        return interaction.showModal(nameModal(`${cardPrefix}${player}:${version}:name`));
      }
      await interaction.deferUpdate();
      return showCard(interaction, game.read(player));
    }
    if (pages.has(action)) {
      await interaction.deferUpdate();
      const history = action === 'bag' || action.startsWith('crown-') ? game.receipts(player) : [];
      return showCard(interaction, game.read(player), action, history);
    }
    if (/^story(?:-club|-spade|-diamond)?-again-(history|loss|secret)$/.test(action)) {
      await interaction.deferUpdate();
      return showCard(interaction, game.read(player), action.replace('-again-', '-'));
    }
    if (/^(trail|recall)-[a-z]+-[a-z]+-[01]$/.test(action)) {
      const [, key, id] = action.split('-');
      if (!Object.hasOwn(encounters, key) || !Object.hasOwn(encounters[key], id)) return;
    } else if (/^walk-[a-z]+-[a-z]+-[01]$/.test(action)) {
      if (!Object.hasOwn(districts, action.split('-')[1])) return;
    } else if (action?.startsWith('confirm-avatar-')) {
      value = action.slice('confirm-avatar-'.length);
      if (!Object.hasOwn(avatars, value)) return;
      action = 'avatar';
    } else if (action?.startsWith('clue-')) {
      value = action.slice('clue-'.length);
      action = 'clue';
    } else if (!townActions.has(action) && !marketActions.has(action) &&
      !action?.startsWith('heart-') && !action?.startsWith('life-') && !action?.startsWith('case-') &&
      !action?.startsWith('story-') && !action?.startsWith('pet-') && !action?.startsWith('show-') &&
      !action?.startsWith('build-') && !action?.startsWith('note-') && !action?.startsWith('honey-') && !action?.startsWith('cargo-') &&
      !action?.startsWith('guild-') && !action?.startsWith('prop-room-') && !action?.startsWith('lantern-report-') &&
      !action?.startsWith('ticket-order-') &&
      !eventShopPurchase.test(action) &&
      !marketSaleAction.test(action) &&
      !/^title-[a-z]+-off$/.test(action) &&
      !/^house-upgrade-[2-5]$/.test(action)) return;
  } else if (interaction.isStringSelectMenu() && /^entries-[a-z]+$/.test(action)) {
    const key = action.slice(8);
    const state = game.read(player);
    const [id] = interaction.values;
    if (interaction.values.length !== 1 || !Object.hasOwn(encounters, key) || !Object.hasOwn(encounters[key], id) ||
      !state.profile?.encounters?.[key]?.[id]) return;
    await interaction.deferUpdate();
    return showCard(interaction, state, `chronicle-${key}-${id}`);
  } else if (interaction.isStringSelectMenu() && /^reread-[a-z]+$/.test(action)) {
    const key = action.slice(7);
    const state = game.read(player);
    if (state.profile?.stage !== 'complete' || !Object.hasOwn(districts, key) ||
      interaction.values.length !== 1 || !Object.hasOwn(streetScene(state.profile, key).menu, interaction.values[0])) return;
    await interaction.deferUpdate();
    return showCard(interaction, state, `street-${key}-${interaction.values[0]}`);
  } else if (interaction.isStringSelectMenu() && /^title-[a-z]+$/.test(action)) {
    if (!Object.hasOwn(chapters, action.slice(6)) || interaction.values.length !== 1 ||
        !/^(?:[0-9]|(?:boss|mirror)-(?:heart|club|spade|diamond))$/.test(interaction.values[0])) return;
    action += `-${interaction.values[0]}`;
  } else if (interaction.isStringSelectMenu() && /^wish-(heart|club|spade|diamond)$/.test(action)) {
    if (interaction.values.length !== 1 || !/^([1-9]|1[0-9])$/.test(interaction.values[0])) return;
    action += `-${interaction.values[0]}`;
  } else if (interaction.isStringSelectMenu() && action === 'journal') {
    const state = game.read(player);
    if (interaction.values.length !== 1 || !state.profile || !unlockedNotes(state.profile).includes(interaction.values[0])) return;
    await interaction.deferUpdate();
    return showCard(interaction, state, `notes-${interaction.values[0]}`);
  } else if (interaction.isStringSelectMenu() && /^appraiser-(heart|club|spade|diamond)$/.test(action)) {
    const [relic] = interaction.values;
    if (interaction.values.length !== 1 || !/^(?:[1-9]|1[0-9]|20)$/.test(relic)) return;
    const state = game.read(player);
    if (state.profile?.stage !== 'complete' || activeExpedition(state.profile)) return;
    await interaction.deferUpdate();
    return showCard(interaction, state, action, [], relic);
  } else if (interaction.isStringSelectMenu() && action === 'share-fields') {
    const fields = interaction.values;
    if (fields.some(item => !Object.hasOwn(shareItems, item)) || new Set(fields).size !== fields.length) return;
    const state = game.read(player);
    if (state.profile?.stage !== 'complete' || activeExpedition(state.profile)) return;
    await interaction.deferUpdate();
    return showCard(interaction, state, 'share', [], fields);
  } else if (interaction.isStringSelectMenu() && action === 'allocate') {
    if (interaction.values.length !== 1 || !Object.hasOwn(attributes, interaction.values[0])) return;
    action = `build-add-${interaction.values[0]}`;
  } else if (interaction.isStringSelectMenu() && action === 'profession') {
    const [profession] = interaction.values;
    if (interaction.values.length !== 1 || (profession !== 'none' && !Object.hasOwn(professions, profession))) return;
    action = `build-profession-${profession}`;
  } else if (interaction.isStringSelectMenu() && action === 'playbill') {
    if (interaction.values.length !== 1 || !/^[a-z]+-[01]$/.test(interaction.values[0])) return;
    const state = game.read(player);
    if (!Object.hasOwn(state.profile?.playbills ?? {}, interaction.values[0])) return;
    await interaction.deferUpdate();
    return showCard(interaction, state, `playbill-${interaction.values[0]}`);
  } else if (interaction.isStringSelectMenu() && action === 'friend') {
    if (interaction.values.length !== 1 || !Object.hasOwn(companions, interaction.values[0])) return;
    await interaction.deferUpdate();
    return showCard(interaction, game.read(player), `friend-${interaction.values[0]}`);
  } else if (interaction.isStringSelectMenu() && /^story(?:-club|-spade|-diamond)?-revisit$/.test(action)) {
    if (interaction.values.length !== 1 || !/^[1-8]$/.test(interaction.values[0])) return;
    await interaction.deferUpdate();
    return showCard(interaction, game.read(player), action.replace('revisit', `act-${interaction.values[0]}`));
  } else if (interaction.isStringSelectMenu() && (action === 'preview-avatar' || action === 'avatar')) {
    if (interaction.values.length !== 1 || !Object.hasOwn(avatars, interaction.values[0])) return;
    await interaction.deferUpdate();
    const state = game.read(player);
    const preview = state.version === version && state.profile?.stage === 'avatar' ? interaction.values[0] : undefined;
    return showCard(interaction, state, 'home', [], preview);
  } else if (interaction.isStringSelectMenu() && selections.has(action)) {
    if (interaction.values.length !== 1) return;
    [value] = interaction.values;
  } else if (interaction.isModalSubmit() && action === 'name' && interaction.isFromMessage()) {
    value = interaction.fields.getTextInputValue('name');
  } else {
    return;
  }

  await interaction.deferUpdate();
  const sale = marketSaleAction.exec(action);
  if (!sale && isMarketSale(action) && value !== undefined) {
    const state = game.read(player);
    const item = action.startsWith('life-sell-') ? action.split('-')[2] : 'material';
    if (value === state.day && previousMarketQuote(state.day, state.tariff)[item] !== state.quote[item]) value = undefined;
  }
  const result = game.apply(player, version, action, value);
  let page = 'home';
  if (action.startsWith('trail-')) page = 'trail';
  if (action.startsWith('recall-')) page = action.replace('recall-', 'chronicle-').slice(0, -2);
  if (action.startsWith('walk-')) page = action.replace('walk-', 'street-').slice(0, -2);
  if (action.startsWith('honey-')) page = 'honey';
  if (action.startsWith('honey-inquiry-') || action === correctHoneyRegister) page = 'honey-inquiry';
  if (action === confirmHoneyDisguise) page = result.receipt ? 'honey-inquiry' : 'honey-disguise';
  if (action.startsWith('cargo-')) page = action.startsWith('cargo-inquiry-') || action === 'cargo-remedy' ? 'cargo-inquiry' : 'cargo';
  if (action.startsWith('ticket-order-')) {
    page = action.startsWith('ticket-order-inquiry-') || action === 'ticket-order-remedy' ? 'ticket-order-inquiry' : 'ticket-order';
    if (action === confirmTicketSentence && !result.receipt) page = ticketSentencePage;
    if (action === confirmTicketCompensation && !result.receipt) page = ticketCompensationPage;
    if (action === confirmTicketBuyback && !result.receipt) page = ticketBuybackPage;
    if (action.startsWith(`${ticketLedgerPage}-`)) page = ticketLedgerPage;
    if (action.startsWith(`${ticketHushPage}-`) && !result.receipt) page = ticketHushPage;
    if (action.startsWith(`${ticketTransferPage}-`)) page = ticketTransferPage;
  }
  if (action === 'guild-ledger-read') page = 'guild-ledger';
  if (action === confirmGuildBribe) {
    page = 'guild-bribe';
    if (result.receipt) {
      const caught = result.profile.guildLedger.attempt.outcome === 'caught';
      page = caught ? 'guild-bribe-inquiry' : 'guild-ledger';
    }
  }
  if (action.startsWith('guild-bribe-inquiry-') || action === withdrawGuildRequest) page = 'guild-bribe-inquiry';
  if (action === 'prop-room-escorted') page = 'prop-room';
  if (action.startsWith('prop-room-inquiry-') || action === amendPropRoomRegister) page = 'prop-room-inquiry';
  if (action === confirmPropRoomEntry) page = result.receipt ? 'prop-room' : 'prop-room-sneak';
  if (action === 'lantern-report-truth') page = 'lantern-report';
  if (action.startsWith('lantern-report-inquiry-') || action === correctLanternReport) page = 'lantern-report-inquiry';
  if (action === confirmLanternLie) page = result.receipt ? 'lantern-report' : 'lantern-report-lie';
  if (action.startsWith('title-') && Object.hasOwn(chapters, action.split('-')[1])) page = `marks-${action.split('-')[1]}`;
  if (action.startsWith('wish-')) page = `album-${action.split('-')[1]}`;
  if (marketActions.has(action)) page = 'market';
  if (sale) page = sale[1] === 'material' ? 'market' : 'produce';
  const eventOrder = eventShopPurchase.exec(action);
  if (eventOrder) page = `shop-${eventOrder[1]}`;
  if (action.startsWith('heart-enter') && !result.receipt) page = action === 'heart-enter' ? 'red-heart' : action.replace('heart-enter-', 'visit-');
  if (action.startsWith('life-')) page = action.startsWith('life-sell-') ? 'produce' : 'life';
  if (deepWorkSaleAction.test(action)) page = 'produce';
  if (action.startsWith('life-fish-')) page = 'fishing';
  if (advancedLifeAction.test(action)) page = 'workshop';
  if (action.startsWith('house-')) page = 'housing';
  if (action.startsWith('case-')) page = 'residents';
  if (action.startsWith('case-inquiry-') || action === recoverSeal) page = 'seal-inquiry';
  if (action === returnSeal) page = 'purse-revisit';
  if (action === confirmBlackMarket && !result.receipt) page = 'black-market';
  if (action === confirmPurseTheft) page = result.receipt ? 'seal-inquiry' : 'purse-theft';
  if (action.startsWith('pet-')) page = `friend-${action.split('-')[1]}`;
  if (action.startsWith('show-')) page = 'theater';
  if (action.startsWith('build-')) page = departureGearAction.exec(action)?.[2] ?? 'character';
  if (forgeGearAction.test(action)) page = 'forge';
  if (action.startsWith('build-profession-') || action === 'build-preset-profession') page = 'profession';
  if (action.startsWith('note-')) page = `notes-${action.split('-')[1]}`;
  if (action.startsWith('story-')) {
    page = action.replace(/-reply-[a-z]+$/, '').replace('-read-', '-act-').replace('-finish', '-ending');
    if (action === 'story-finale' || action === 'story-dinner') page = action.slice('story-'.length);
  }
  return showCard(interaction, result, page);
}
