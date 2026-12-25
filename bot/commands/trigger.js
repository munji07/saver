const { SlashCommandBuilder, ChannelType, PermissionFlagsBits, MessageFlags } = require('discord.js');
const triggerService = require('../services/triggerService');
const triggerPanel = require('../panels/triggerPanel');
const auditService = require('../services/auditService');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('trigger')
    .setDescription('역할 추가/제거 시 유저 멘션과 임베드 또는 텍스트를 자동 전송합니다')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addStringOption((opt) =>
      opt
        .setName('동작')
        .setDescription('언제 트리거를 실행할지 선택')
        .setRequired(true)
        .addChoices({ name: '역할 추가', value: 'add' }, { name: '역할 제거', value: 'remove' })
    )
    .addRoleOption((opt) => opt.setName('역할').setDescription('감지할 역할').setRequired(true))
    .addStringOption((opt) =>
      opt
        .setName('행동')
        .setDescription('트리거 실행 시 할 행동')
        .setRequired(true)
        .addChoices({ name: '임베드 전송', value: 'embed' }, { name: '텍스트 전송', value: 'text' })
    )
    .addChannelOption((opt) =>
      opt
        .setName('채널')
        .setDescription('메시지를 보낼 채널 (기본: 현재 채널)')
        .addChannelTypes(ChannelType.GuildText)
    ),

  async execute(interaction) {
    const guild = interaction.guild;
    const replyError = (content) => interaction.reply({ content, flags: MessageFlags.Ephemeral });

    if (!guild) return replyError('서버에서만 사용할 수 있습니다.');

    const direction = interaction.options.getString('동작');
    const role = interaction.options.getRole('역할');
    const action = interaction.options.getString('행동');
    const channel = interaction.options.getChannel('채널') || interaction.channel;

    if (!role || role.id === guild.id) return replyError('@everyone 역할은 감지할 수 없습니다.');
    if (!channel || !channel.isTextBased()) return replyError('텍스트 채널을 선택하세요.');

    const needed = action === 'embed'
      ? [PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks]
      : [PermissionFlagsBits.SendMessages];
    const perms = channel.permissionsFor?.(guild.members.me);
    if (!perms?.has?.(needed)) {
      return replyError(action === 'embed'
        ? '봇이 해당 채널에 메시지 보내기·임베드 링크 권한이 필요합니다.'
        : '봇이 해당 채널에 메시지 보내기 권한이 필요합니다.');
    }

    const trigger = triggerService.upsertTrigger({
      guildId: guild.id,
      direction,
      roleId: role.id,
      action,
      channelId: channel.id,
    });
    auditService.log(
      guild.id,
      interaction.user.id,
      `트리거 ${direction === 'add' ? '역할 추가' : '역할 제거'} <@&${role.id}> → ` +
        `${action === 'embed' ? '임베드' : '텍스트'} 전송 <#${channel.id}>`
    );

    await interaction.reply({
      ...triggerPanel.buildPanel(trigger, guild, interaction.member, role),
      flags: MessageFlags.Ephemeral,
    });
  },
};
