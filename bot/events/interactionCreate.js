const { PermissionFlagsBits, MessageFlags } = require('discord.js');
const settingsPanel = require('../panels/settingsPanel');
const triggerPanel = require('../panels/triggerPanel');

async function safeError(interaction) {
  console.error(`[interaction] ${interaction.commandName || interaction.customId} failed`);
  const payload = { content: '처리 중 오류가 발생했습니다.', ephemeral: true };
  if (interaction.replied || interaction.deferred) await interaction.followUp(payload).catch(() => {});
  else await interaction.reply(payload).catch(() => {});
}

module.exports = {
  name: 'interactionCreate',
  async execute(interaction) {
    try {
      if (interaction.isChatInputCommand()) {
        const command = interaction.client.commands.get(interaction.commandName);
        if (!command) return;
        // Discord 권한 설정과 무관하게 모든 명령어는 관리자 권한을 다시 확인한다.
        if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
          await interaction.reply({ content: '관리자 권한이 필요합니다.', flags: MessageFlags.Ephemeral });
          return;
        }
        await command.execute(interaction);
        return;
      }
      const customId = interaction.customId || '';
      if (customId.startsWith('set:') || customId.startsWith('setm:')) {
        await settingsPanel.handle(interaction);
      } else if (customId.startsWith('trg:') || customId.startsWith('trgm:')) {
        await triggerPanel.handle(interaction);
      }
    } catch (err) {
      console.error(`[interaction] ${interaction.commandName || interaction.customId} failed:`, err);
      await safeError(interaction);
    }
  },
};
