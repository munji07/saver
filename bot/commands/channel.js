const { SlashCommandBuilder, ChannelType, PermissionFlagsBits } = require('discord.js');
const configService = require('../services/configService');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('채널설정')
    .setDescription('자기소개 감지 채널을 관리합니다')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((sub) =>
      sub
        .setName('지정')
        .setDescription('감지할 채널을 지정합니다')
        .addChannelOption((opt) =>
          opt.setName('채널').setDescription('자기소개를 감지할 텍스트 채널').addChannelTypes(ChannelType.GuildText).setRequired(true)
        )
    )
    .addSubcommand((sub) => sub.setName('확인').setDescription('현재 감지 채널을 확인합니다'))
    .addSubcommand((sub) => sub.setName('해제').setDescription('감지 채널 설정을 해제합니다')),

  async execute(interaction) {
    const guildId = interaction.guildId;
    const sub = interaction.options.getSubcommand();

    if (sub === '지정') {
      const channel = interaction.options.getChannel('채널');
      configService.setSetting(guildId, 'detect_channel_id', channel.id);
      await interaction.reply({ content: `감지 채널을 ${channel} 으로 지정했습니다.`, ephemeral: true });
    } else if (sub === '확인') {
      const id = configService.getDetectChannel(guildId);
      const current = id ? `<#${id}>` : '설정되지 않음';
      await interaction.reply({ content: `현재 감지 채널: ${current}`, ephemeral: true });
    } else if (sub === '해제') {
      configService.deleteSetting(guildId, 'detect_channel_id');
      await interaction.reply({ content: '감지 채널 설정을 해제했습니다.', ephemeral: true });
    }
  },
};
