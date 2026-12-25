const {
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelSelectMenuBuilder,
  StringSelectMenuBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  ChannelType,
  MessageFlags,
  PermissionFlagsBits,
} = require('discord.js');
const triggerService = require('../services/triggerService');
const auditService = require('../services/auditService');

const ep = (payload) => ({ ...payload, flags: MessageFlags.Ephemeral });

const VARIABLE_HELP =
  '{유저이름} {유저멘션} {유저태그} {날짜} {시간} {서버이름} {역할}\n' +
  '영문: {username} {mention} {tag} {date} {time} {server} {role}';

function inputRow(id, label, style, value, maxLength, options = {}) {
  const input = new TextInputBuilder()
    .setCustomId(id)
    .setLabel(label)
    .setStyle(style)
    .setRequired(Boolean(options.required))
    .setMaxLength(maxLength);
  if (value) input.setValue(String(value).slice(0, maxLength));
  if (options.placeholder) input.setPlaceholder(options.placeholder);
  return new ActionRowBuilder().addComponents(input);
}

function buildEditModal(trigger) {
  if (trigger.action === 'embed') {
    const e = trigger.embed || {};
    return new ModalBuilder()
      .setCustomId(`trgm:embed:${trigger.id}`)
      .setTitle('임베드 수정')
      .addComponents(
        inputRow('title', '제목 (비우면 숨김)', TextInputStyle.Short, e.title, 256),
        inputRow('description', '본문', TextInputStyle.Paragraph, e.description, 4000),
        inputRow('color', '색상 (#RRGGBB)', TextInputStyle.Short, e.color, 7, { placeholder: '#2f6fed' }),
        inputRow('footer', '푸터', TextInputStyle.Short, e.footer, 2048),
        inputRow('image', '이미지 URL (http/https)', TextInputStyle.Short, e.image, 2048)
      );
  }
  return new ModalBuilder()
    .setCustomId(`trgm:text:${trigger.id}`)
    .setTitle('텍스트 수정')
    .addComponents(inputRow('content', '내용', TextInputStyle.Paragraph, trigger.content, triggerService.TEXT_MAX, { required: true }));
}

function directionLabel(direction) {
  return direction === 'add' ? '역할 추가 시' : '역할 제거 시';
}

function actionLabel(action) {
  return action === 'embed' ? '임베드' : '텍스트';
}

function buildListPanel(triggers, guild, notice) {
  const embed = new EmbedBuilder().setTitle('트리거 목록').setColor(0x2f6fed);
  const components = [];
  if (!triggers.length) {
    embed.setDescription('등록된 트리거가 없습니다.\n`/trigger` 명령어로 추가하세요.');
  } else {
    const lines = triggers.map((t) => {
      const role = guild.roles?.cache?.get(t.roleId);
      const roleText = role ? `<@&${t.roleId}>` : `\`${t.roleId}\``;
      return `**#${t.id}** · ${directionLabel(t.direction)} · ${roleText} → <#${t.channelId}> · ${actionLabel(t.action)}`;
    });
    if (triggers.length > 25) lines.push(`… 외 ${triggers.length - 25}개는 너무 많아 목록에 표시되지 않습니다.`);
    embed.setDescription(lines.join('\n').slice(0, 4000));

    const options = triggers.slice(0, 25).map((t) => {
      const role = guild.roles?.cache?.get(t.roleId);
      const channel = guild.channels?.cache?.get(t.channelId);
      return {
        label: `#${t.id} ${role ? role.name : t.roleId}`.slice(0, 100),
        description: `${t.direction === 'add' ? '역할 추가' : '역할 제거'} · ${actionLabel(t.action)} · ${channel ? `#${channel.name}` : t.channelId}`.slice(0, 100),
        value: String(t.id),
      };
    });
    components.push(
      new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder().setCustomId('trg:pick').setPlaceholder('수정할 트리거 선택').addOptions(options)
      )
    );
  }
  if (notice) embed.setFooter({ text: notice.slice(0, 2000) });
  return { embeds: [embed], components, allowedMentions: { parse: [] } };
}

function buildPanel(trigger, guild, member, role) {
  const payload = triggerService.buildPayload(trigger, { member, guild, role });
  const info = new EmbedBuilder()
    .setTitle('트리거 설정')
    .setColor(0x2f6fed)
    .addFields(
      { name: '동작', value: trigger.direction === 'add' ? '역할 추가 시' : '역할 제거 시', inline: true },
      { name: '감지 역할', value: `<@&${trigger.roleId}>`, inline: true },
      { name: '전송 채널', value: `<#${trigger.channelId}>`, inline: true },
      { name: '행동', value: trigger.action === 'embed' ? '임베드 전송' : '텍스트 전송', inline: true },
      { name: '사용 가능 변수', value: VARIABLE_HELP, inline: false }
    );

  const embeds = [info];
  let content;
  if (trigger.action === 'embed') {
    embeds.push(payload.embeds[0]);
  } else {
    content = `**전송될 내용 미리보기**\n${payload.content}`;
  }

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`trg:edit:${trigger.id}`)
      .setLabel(trigger.action === 'embed' ? '임베드 수정' : '텍스트 수정')
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId('trg:list').setLabel('목록').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(`trg:delete:${trigger.id}`)
      .setLabel('트리거 삭제')
      .setStyle(ButtonStyle.Danger)
  );
  const channelRow = new ActionRowBuilder().addComponents(
    new ChannelSelectMenuBuilder()
      .setCustomId(`trg:channel:${trigger.id}`)
      .setPlaceholder('전송 채널 변경')
      .addChannelTypes(ChannelType.GuildText)
  );

  return { content, embeds, components: [row, channelRow], allowedMentions: { parse: [] } };
}

async function findRole(guild, roleId) {
  const role = guild.roles.cache.get(roleId);
  if (role) return role;
  return guild.roles.fetch ? guild.roles.fetch(roleId).catch(() => null) : null;
}

async function panelAfterChange(interaction, trigger) {
  const role = await findRole(interaction.guild, trigger.roleId);
  return buildPanel(trigger, interaction.guild, interaction.member, role);
}

async function handleModal(interaction, kind, trigger) {
  const guildId = interaction.guildId;
  if (kind === 'embed') {
    const rawColor = interaction.fields.getTextInputValue('color').trim();
    let color = '';
    if (rawColor) {
      const parsed = triggerService.parseColor(rawColor);
      if (parsed == null) return interaction.reply(ep({ content: '색상은 #RRGGBB 형식으로 입력하세요.' }));
      color = `#${parsed.toString(16).padStart(6, '0')}`;
    }
    const template = {
      title: interaction.fields.getTextInputValue('title').trim(),
      description: interaction.fields.getTextInputValue('description').trim(),
      color,
      footer: interaction.fields.getTextInputValue('footer').trim(),
      image: interaction.fields.getTextInputValue('image').trim(),
    };
    const error = triggerService.validateEmbedTemplate(template);
    if (error) return interaction.reply(ep({ content: error }));
    const updated = triggerService.setEmbed(trigger.id, guildId, template);
    auditService.log(guildId, interaction.user.id, `트리거 임베드 수정 #${trigger.id}`);
    return interaction.update(await panelAfterChange(interaction, updated));
  }

  const content = interaction.fields.getTextInputValue('content').trim();
  const error = triggerService.validateTextContent(content);
  if (error) return interaction.reply(ep({ content: error }));
  const updated = triggerService.setText(trigger.id, guildId, content);
  auditService.log(guildId, interaction.user.id, `트리거 텍스트 수정 #${trigger.id}`);
  return interaction.update(await panelAfterChange(interaction, updated));
}

async function handle(interaction) {
  if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
    return interaction.reply(ep({ content: '관리자 권한이 필요합니다.' }));
  }

  const [ns, action, idRaw] = String(interaction.customId || '').split(':');
  if (ns === 'trg' && action === 'list') {
    return interaction.update(buildListPanel(triggerService.listTriggers(interaction.guildId), interaction.guild));
  }
  if (ns === 'trg' && action === 'pick' && interaction.isStringSelectMenu()) {
    const picked = triggerService.getTriggerById(Number(interaction.values[0]));
    if (!picked || picked.guildId !== interaction.guildId) {
      return interaction.reply(ep({ content: '트리거를 찾을 수 없습니다.' }));
    }
    const role = await findRole(interaction.guild, picked.roleId);
    return interaction.update(buildPanel(picked, interaction.guild, interaction.member, role));
  }

  const id = Number(idRaw);
  const trigger = Number.isInteger(id) ? triggerService.getTriggerById(id) : null;
  if (!trigger || trigger.guildId !== interaction.guildId) {
    return interaction.reply(ep({ content: '트리거를 찾을 수 없습니다. 다시 /trigger 를 실행하세요.' }));
  }

  if (ns === 'trgm' && interaction.isModalSubmit()) {
    return handleModal(interaction, action, trigger);
  }
  if (ns !== 'trg') return;

  if (action === 'edit') {
    return interaction.showModal(buildEditModal(trigger));
  }
  if (action === 'channel' && interaction.isChannelSelectMenu()) {
    const channelId = interaction.values[0];
    const updated = triggerService.upsertTrigger({
      guildId: interaction.guildId,
      direction: trigger.direction,
      roleId: trigger.roleId,
      action: trigger.action,
      channelId,
    });
    auditService.log(interaction.guildId, interaction.user.id, `트리거 #${trigger.id} 채널 <#${channelId}>`);
    return interaction.update(await panelAfterChange(interaction, updated));
  }
  if (action === 'delete') {
    triggerService.deleteTrigger(trigger.id, interaction.guildId);
    auditService.log(interaction.guildId, interaction.user.id, `트리거 삭제 #${trigger.id}`);
    const view = buildListPanel(
      triggerService.listTriggers(interaction.guildId),
      interaction.guild,
      `트리거 #${trigger.id}를 삭제했습니다.`
    );
    return interaction.update(view);
  }
}

module.exports = { handle, buildPanel, buildListPanel, buildEditModal };
