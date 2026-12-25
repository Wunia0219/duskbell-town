import { ButtonStyle, ComponentType, MessageFlags, SlashCommandBuilder } from 'discord.js';

export function readScope(env) {
  const guildId = env.DUSKBELL_GUILD_ID?.trim();
  const channelId = env.DUSKBELL_CHANNEL_ID?.trim();
  if (![guildId, channelId].every(id => /^\d{17,20}$/.test(id ?? ''))) {
    throw new Error('請設定測試伺服器與頻道 ID。');
  }
  return { guildId, channelId };
}
export const town = new SlashCommandBuilder().setName('城鎮').setDescription('進入暮鐘鎮的測試入口');
const bell = 'duskbell:bell:v1:';

export function checkIdentity(expected, actual) {
  if (!/^\d{17,20}$/.test(expected ?? '') || expected !== actual) {
    throw new Error('請核對暮鐘鎮專用的 Application ID 與 Bot Token。');
  }
}

export async function respond(interaction, appId, { guildId, channelId }) {
  if (!appId || !guildId || !channelId || interaction.applicationId !== appId ||
      interaction.guildId !== guildId || interaction.channelId !== channelId) return;
  if (interaction.isChatInputCommand() && interaction.commandName === town.name) {
    return interaction.reply({
      flags: MessageFlags.Ephemeral,
      content: '## 🔔 暮鐘鎮　｜　測試入口\n🐈 奶油把鐘繩遞給你。\n「拉一下就好。上次有人拉了三下，四位陛下都醒了。」',
      components: [{ type: ComponentType.ActionRow, components: [{
        type: ComponentType.Button, style: ButtonStyle.Primary,
        custom_id: bell + interaction.user.id, label: '敲一下暮鐘'
      }] }],
      allowedMentions: { parse: [] }
    });
  }
  if (interaction.isButton() && interaction.customId === bell + interaction.user.id) {
    return interaction.update({
      content: '## 🔔 噹——\n🐈 奶油低頭數了數。\n「只醒了一位。算你過關。」\n-# 暮鐘鎮測試成功，尚未建立角色或扣除次數。',
      components: [], allowedMentions: { parse: [] }
    });
  }
}
