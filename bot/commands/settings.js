const { SlashCommandBuilder, PermissionFlagsBits, MessageFlags } = require('discord.js');
const settingsPanel = require('../panels/settingsPanel');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('설정')
    .setDescription('관리자 설정 패널을 엽니다')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),

  async execute(interaction) {
    const view = settingsPanel.buildView('main', interaction.guild);
    await interaction.reply({ ...view, flags: MessageFlags.Ephemeral });
  },
};
