const { SlashCommandBuilder, PermissionFlagsBits, MessageFlags } = require('discord.js');
const triggerService = require('../services/triggerService');
const triggerPanel = require('../panels/triggerPanel');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('trigger-manage')
    .setDescription('Manage registered role triggers')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),

  async execute(interaction) {
    if (!interaction.guild) {
      return interaction.reply({ content: '서버에서만 사용할 수 있습니다.', flags: MessageFlags.Ephemeral });
    }
    const triggers = triggerService.listTriggers(interaction.guildId);
    await interaction.reply({
      ...triggerPanel.buildListPanel(triggers, interaction.guild),
      flags: MessageFlags.Ephemeral,
    });
  },
};
