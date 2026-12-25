const fs = require('node:fs');
const path = require('node:path');
const {
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
  ChannelSelectMenuBuilder,
  RoleSelectMenuBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  ChannelType,
  AttachmentBuilder,
  MessageFlags,
  PermissionFlagsBits,
} = require('discord.js');
const labels = require('../../ai/dataset/labels.json');
const { db } = require('../database/sqlite');
const configService = require('../services/configService');
const roleService = require('../services/roleService');
const aiService = require('../services/aiService');
const auditService = require('../services/auditService');

const FIELD_LABELS = {
  nickname: '닉네임',
  age_group: '나이 구분',
  gender: '성별',
  platform: '유입 경로',
  member_type: '회원 유형',
};
const VALUE_LABELS = {
  age_group: { minor: '미자', adult: '성인' },
  gender: { male: '남자', female: '여자' },
  platform: {
    tiktok: '틱톡',
    disboard: '디스보드',
    discord: '디스코드',
    instagram: '인스타',
    youtube: '유튜브',
    twitter: '트위터',
    afreeca: '아프리카TV',
  },
  member_type: { external: '외부인', regular: '일반회원' },
};
const MENU = [
  ['channel', '채널 설정', '감지·로그 채널 선택/초기화'],
  ['role', '역할 설정', '항목-값별 역할 연결/해제'],
  ['ai', 'AI 설정', '활성화, 모델 상태, 실패 처리, 테스트'],
  ['conditions', '검사 조건 설정', '신규 가입자 기간, 수정 검사, 중복 방지'],
  ['required', '필수 항목 설정', '역할 부여에 필요한 항목 선택'],
  ['confidence', '신뢰도 설정', '역할 부여 최소 신뢰도'],
  ['log', '로그 설정', '로그 채널, 기록 종류'],
  ['data', '데이터 관리', '기록 확인/내보내기/초기화, 학습 통계'],
  ['stats', '봇 상태 및 통계', '모델 상태, 분석/역할 통계'],
];
const TOGGLES = {
  ai_enabled: { view: 'ai', label: 'AI 분석 활성화' },
  new_member_check: { view: 'conditions', label: '신규 가입자 검사' },
  check_edits: { view: 'conditions', label: '메시지 수정 재검사' },
  dedupe_check: { view: 'conditions', label: '중복 검사 방지' },
  log_analysis: { view: 'log', label: '분석 결과 기록' },
  log_role: { view: 'log', label: '역할 부여/제거 기록' },
  log_error: { view: 'log', label: '오류 기록' },
};
const REQUIRED_FIELDS = ['nickname', ...Object.keys(labels.fields)];
const ep = (payload) => ({ ...payload, flags: MessageFlags.Ephemeral });
const UNICODE_EMOJI_RE = /(?:\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20E3)/u;

// 감지 성공 이모지 설정값 파싱. 빈 값은 해제, 커스텀 이모지는 <:이름:ID> 로 정규화한다.
function parseReactionEmoji(raw) {
  const value = String(raw ?? '').trim();
  if (!value) return { value: '', error: null };
  const bracketed = /^<(a)?:(\w{2,32}):(\d{17,19})>$/.exec(value);
  if (bracketed) {
    return { value: `<${bracketed[1] ? 'a' : ''}:${bracketed[2]}:${bracketed[3]}>`, error: null };
  }
  const bare = /^(a:)?(\w{2,32}):(\d{17,19})$/.exec(value);
  if (bare) {
    return { value: `<${bare[1] ? 'a' : ''}:${bare[2]}:${bare[3]}>`, error: null };
  }
  if (value.includes(':') || value.startsWith('<') || value.endsWith('>')) {
    return { value: '', error: '커스텀 이모지는 <:이름:ID> 형식으로 입력하세요.' };
  }
  if (/\s/.test(value) || [...value].length > 16 || !UNICODE_EMOJI_RE.test(value)) {
    return { value: '', error: '유니코드 이모지 또는 <:이름:ID> 형식으로 입력하세요.' };
  }
  return { value, error: null };
}

function onOff(value) {
  return value === '0' ? '❌ 꺼짐' : '✅ 켜짐';
}

function channelText(id) {
  return id ? `<#${id}>` : '미설정';
}

function fieldLabel(field) {
  return FIELD_LABELS[field] || field;
}

function valueLabel(field, value) {
  return (VALUE_LABELS[field] && VALUE_LABELS[field][value]) || value;
}

function backRow(view, extra = []) {
  return new ActionRowBuilder().addComponents(
    ...extra,
    new ButtonBuilder().setCustomId(`set:view:${view}`).setLabel('뒤로').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('set:close').setLabel('닫기').setStyle(ButtonStyle.Danger)
  );
}

function toggleButton(guildId, key) {
  const setting = TOGGLES[key];
  return new ButtonBuilder()
    .setCustomId(`set:toggle:${key}`)
    .setLabel(`${setting.label}: ${configService.getSetting(guildId, key) === '0' ? '꺼짐' : '켜짐'}`)
    .setStyle(configService.getSetting(guildId, key) === '0' ? ButtonStyle.Secondary : ButtonStyle.Success);
}

function buildView(view, guild, param) {
  const guildId = guild.id;
  const embed = new EmbedBuilder().setColor(0x2f6fed);
  const components = [];

  if (view === 'main') {
    const model = aiService.modelInfo();
    const required = roleService.getRequiredFields(guildId);
    const mappingCount = roleService.getMappings(guildId).length;
    embed
      .setTitle('설정 패널')
      .setDescription('변경할 항목을 선택하세요. 모든 설정은 즉시 적용·저장됩니다.')
      .addFields(
        { name: '감지 채널', value: channelText(configService.getDetectChannel(guildId)), inline: true },
        { name: '로그 채널', value: channelText(configService.getLogChannel(guildId)), inline: true },
        { name: 'AI 분석', value: configService.getSetting(guildId, 'ai_enabled') === '0' ? '꺼짐' : '켜짐', inline: true },
        {
          name: 'AI 모델',
          value: model.loaded ? `${model.model} v${model.version}${model.quantized ? ' (INT8)' : ''}` : '미연결',
          inline: true,
        },
        { name: '최소 신뢰도', value: String(configService.getSetting(guildId, 'min_confidence')), inline: true },
        { name: '필수 항목', value: `${required.length}/${REQUIRED_FIELDS.length}`, inline: true },
        { name: '역할 매핑', value: `${mappingCount}개`, inline: true }
      );
    components.push(
      new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId('set:menu')
          .setPlaceholder('설정 메뉴 선택')
          .addOptions(MENU.map(([value, label, description]) => ({ value, label, description })))
      )
    );
  } else if (view === 'channel') {
    embed
      .setTitle('채널 설정')
      .addFields(
        { name: '감지 채널', value: channelText(configService.getDetectChannel(guildId)), inline: true },
        { name: '로그 채널', value: channelText(configService.getLogChannel(guildId)), inline: true }
      );
    components.push(
      new ActionRowBuilder().addComponents(
        new ChannelSelectMenuBuilder()
          .setCustomId('set:sel:detect')
          .setPlaceholder('자기소개를 감지할 채널 선택')
          .addChannelTypes(ChannelType.GuildText)
      ),
      new ActionRowBuilder().addComponents(
        new ChannelSelectMenuBuilder()
          .setCustomId('set:sel:log:channel')
          .setPlaceholder('분석·역할 로그를 보낼 채널 선택')
          .addChannelTypes(ChannelType.GuildText)
      ),
      backRow('main', [
        new ButtonBuilder().setCustomId('set:reset:channels').setLabel('채널 설정 초기화').setStyle(ButtonStyle.Danger),
      ])
    );
  } else if (view === 'role') {
    const mappings = roleService.getMappings(guildId);
    const lines = mappings.length
      ? mappings.map((m) => `${fieldLabel(m.field)} · ${valueLabel(m.field, m.value)} → <@&${m.role_id}>`)
      : ['연결된 역할 없음'];
    embed.setTitle('역할 설정').setDescription(lines.join('\n').slice(0, 3900));
    components.push(
      new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId('set:rolefield')
          .setPlaceholder('역할을 설정할 항목 선택')
          .addOptions(
            Object.keys(labels.fields).map((field) => ({ value: field, label: fieldLabel(field) }))
          )
      ),
      backRow('main')
    );
  } else if (view === 'rolevals') {
    const field = param;
    const mappings = roleService.getMappings(guildId);
    const current = Object.fromEntries(mappings.filter((m) => m.field === field).map((m) => [m.value, m.role_id]));
    const lines = Object.keys(labels.fields[field]).map(
      (value) => `${valueLabel(field, value)} → ${current[value] ? `<@&${current[value]}>` : '미설정'}`
    );
    embed.setTitle(`역할 설정 — ${fieldLabel(field)}`).setDescription(lines.join('\n'));
    components.push(
      new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId(`set:roleval:${field}`)
          .setPlaceholder(`${fieldLabel(field)} 값 선택`)
          .addOptions(
            Object.keys(labels.fields[field]).map((value) => ({
              value,
              label: valueLabel(field, value),
              description: current[value] ? '역할 연결됨' : '미설정',
            }))
          )
      ),
      backRow('role')
    );
  } else if (view === 'rolepick') {
    const { field, value } = param;
    const existing = roleService.getMappings(guildId).find((m) => m.field === field && m.value === value);
    embed
      .setTitle(`역할 설정 — ${fieldLabel(field)} · ${valueLabel(field, value)}`)
      .setDescription(existing ? `현재 역할: <@&${existing.role_id}>` : '현재 연결된 역할이 없습니다. 아래에서 역할을 선택하세요.');
    components.push(
      new ActionRowBuilder().addComponents(
        new RoleSelectMenuBuilder()
          .setCustomId(`set:roleset:${field}:${value}`)
          .setPlaceholder('연결할 역할 선택')
      ),
      backRow('role', [
        new ButtonBuilder()
          .setCustomId(`set:roledel:${field}:${value}`)
          .setLabel('역할 연결 해제')
          .setStyle(ButtonStyle.Danger),
      ])
    );
  } else if (view === 'ai') {
    const model = aiService.modelInfo();
    embed
      .setTitle('AI 설정')
      .addFields(
        { name: 'AI 분석', value: configService.getSetting(guildId, 'ai_enabled') === '0' ? '꺼짐' : '켜짐', inline: true },
        { name: '모델 상태', value: model.loaded ? '로드됨' : '미연결', inline: true },
        { name: '모델 버전', value: model.version ? `${model.model} v${model.version}` : '-', inline: true },
        { name: '신뢰도 기준', value: String(configService.getSetting(guildId, 'min_confidence')), inline: true },
        {
          name: '분석 실패 처리',
          value: configService.getSetting(guildId, 'fail_mode') === 'silent' ? '로그만 기록' : '사용자 안내 + 로그',
          inline: true,
        }
      );
    components.push(
      new ActionRowBuilder().addComponents(
        toggleButton(guildId, 'ai_enabled'),
        new ButtonBuilder().setCustomId('set:view:confidence').setLabel('신뢰도 설정').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('set:modal:aitest').setLabel('모델 테스트').setStyle(ButtonStyle.Secondary)
      ),
      new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId('set:failmode')
          .setPlaceholder('분석 실패 처리 방식')
          .addOptions(
            { label: '사용자 안내 + 로그', value: 'notice' },
            { label: '로그만 기록', value: 'silent' }
          )
      ),
      backRow('main')
    );
  } else if (view === 'conditions') {
    embed
      .setTitle('검사 조건 설정')
      .addFields(
        { name: '신규 가입자 검사', value: onOff(configService.getSetting(guildId, 'new_member_check')), inline: true },
        { name: '검사 대상 가입 기간', value: `${configService.getSetting(guildId, 'joinWindowHours')}시간`, inline: true },
        { name: '메시지 수정 재검사', value: onOff(configService.getSetting(guildId, 'check_edits')), inline: true },
        { name: '중복 검사 방지', value: onOff(configService.getSetting(guildId, 'dedupe_check')), inline: true },
        { name: '감지 성공 이모지', value: configService.getSetting(guildId, 'success_reaction') || '꺼짐', inline: true }
      );
    components.push(
      new ActionRowBuilder().addComponents(
        toggleButton(guildId, 'new_member_check'),
        toggleButton(guildId, 'check_edits')
      ),
      new ActionRowBuilder().addComponents(
        toggleButton(guildId, 'dedupe_check'),
        new ButtonBuilder()
          .setCustomId('set:modal:joinwindow')
          .setLabel('가입 기간 변경')
          .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
          .setCustomId('set:modal:reaction')
          .setLabel('성공 이모지 설정')
          .setStyle(ButtonStyle.Secondary)
      ),
      backRow('main')
    );
  } else if (view === 'required') {
    const required = new Set(roleService.getRequiredFields(guildId));
    embed
      .setTitle('필수 항목 설정')
      .setDescription(
        REQUIRED_FIELDS.map((f) => `${required.has(f) ? '✅ 필수' : '⬜ 선택'} — ${fieldLabel(f)}`).join('\n') +
          '\n\n필수 항목이 누락되면 역할을 부여하지 않습니다.'
      );
    const buttons = REQUIRED_FIELDS.map((field) =>
      new ButtonBuilder()
        .setCustomId(`set:req:${field}`)
        .setLabel(fieldLabel(field))
        .setStyle(required.has(field) ? ButtonStyle.Success : ButtonStyle.Secondary)
    );
    components.push(new ActionRowBuilder().addComponents(...buttons), backRow('main'));
  } else if (view === 'confidence') {
    const current = String(configService.getSetting(guildId, 'min_confidence'));
    embed
      .setTitle('신뢰도 설정')
      .setDescription(`현재 최소 신뢰도: **${current}**\n이 값보다 낮으면 역할을 부여하지 않습니다.`);
    components.push(
      new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId('set:confidence')
          .setPlaceholder('최소 신뢰도 선택')
          .addOptions(['0.5', '0.6', '0.7', '0.8', '0.9', '0.95'].map((v) => ({ label: v, value: v, default: v === current })))
      ),
      backRow('main')
    );
  } else if (view === 'log') {
    embed
      .setTitle('로그 설정')
      .addFields(
        { name: '로그 채널', value: channelText(configService.getLogChannel(guildId)), inline: true },
        { name: '분석 결과', value: onOff(configService.getSetting(guildId, 'log_analysis')), inline: true },
        { name: '역할 기록', value: onOff(configService.getSetting(guildId, 'log_role')), inline: true },
        { name: '오류 기록', value: onOff(configService.getSetting(guildId, 'log_error')), inline: true }
      )
      .setFooter({ text: '원문 메시지 내용은 저장하지 않습니다.' });
    components.push(
      new ActionRowBuilder().addComponents(
        new ChannelSelectMenuBuilder()
          .setCustomId('set:sel:log:log')
          .setPlaceholder('로그 채널 선택')
          .addChannelTypes(ChannelType.GuildText)
      ),
      new ActionRowBuilder().addComponents(
        toggleButton(guildId, 'log_analysis'),
        toggleButton(guildId, 'log_role'),
        toggleButton(guildId, 'log_error')
      ),
      backRow('main')
    );
  } else if (view === 'data') {
    embed
      .setTitle('데이터 관리')
      .setDescription('분석 기록 조회·내보내기, 학습 데이터 통계, 기록 초기화.\n원문 메시지는 저장하지 않습니다.');
    components.push(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('set:data:recent').setLabel('분석 기록 확인').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('set:modal:userdata').setLabel('사용자 기록 조회').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('set:data:stats').setLabel('학습 데이터 통계').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('set:data:export').setLabel('내보내기').setStyle(ButtonStyle.Secondary)
      ),
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('set:data:audit').setLabel('설정 변경 로그').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('set:dataclear').setLabel('기록 초기화').setStyle(ButtonStyle.Danger)
      ),
      backRow('main')
    );
  } else if (view === 'dataclear') {
    embed
      .setTitle('분석 기록 초기화')
      .setDescription('이 서버의 분석 기록을 전부 삭제합니다. 되돌릴 수 없습니다.');
    components.push(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('set:dataclear:confirm')
          .setLabel('삭제 확인')
          .setStyle(ButtonStyle.Danger),
        new ButtonBuilder().setCustomId('set:view:data').setLabel('취소').setStyle(ButtonStyle.Secondary)
      )
    );
  } else if (view === 'stats') {
    const s = db
      .prepare(
        "SELECT COUNT(*) total, COALESCE(SUM(status='analyzed'),0) analyzed, " +
          "COALESCE(SUM(status='skipped_no_ai'),0) failed, COALESCE(SUM(status='skipped_ai_disabled'),0) ai_off, " +
          'AVG(inference_ms) avg_ms, COALESCE(SUM(roles_assigned),0) granted, ' +
          'COALESCE(SUM(roles_removed),0) removed, MAX(analyzed_at) last_at ' +
          'FROM analyzed_messages WHERE guild_id = ?'
      )
      .get(guildId);
    const model = aiService.modelInfo();
    embed
      .setTitle('봇 상태 및 통계')
      .addFields(
        { name: 'AI 모델', value: model.loaded ? `${model.model} v${model.version}` : '미연결', inline: true },
        { name: '감지 채널', value: channelText(configService.getDetectChannel(guildId)), inline: true },
        { name: '총 분석 메시지', value: String(s.total), inline: true },
        { name: '성공 분석', value: String(s.analyzed), inline: true },
        { name: '실패/보류 분석', value: `${s.failed} (AI 비활성 ${s.ai_off})`, inline: true },
        { name: '역할 부여/제거', value: `${s.granted} / ${s.removed}`, inline: true },
        { name: '평균 추론 시간', value: s.avg_ms == null ? '-' : `${Math.round(s.avg_ms)}ms`, inline: true },
        { name: '마지막 분석', value: s.last_at || '-', inline: true }
      );
    components.push(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('set:view:stats').setLabel('새로고침').setStyle(ButtonStyle.Secondary)
      ),
      backRow('main')
    );
  }
  return { embeds: [embed], components };
}

function recordRows(guildId, limit, userId) {
  const sql = userId
    ? 'SELECT message_id, user_id, status, analyzed_at, inference_ms, roles_assigned, roles_removed FROM analyzed_messages WHERE guild_id = ? AND user_id = ? ORDER BY analyzed_at DESC LIMIT ?'
    : 'SELECT message_id, user_id, status, analyzed_at, inference_ms, roles_assigned, roles_removed FROM analyzed_messages WHERE guild_id = ? ORDER BY analyzed_at DESC LIMIT ?';
  return userId ? db.prepare(sql).all(guildId, userId, limit) : db.prepare(sql).all(guildId, limit);
}

function rowsEmbed(title, rows) {
  const embed = new EmbedBuilder().setTitle(title).setColor(0x2f6fed);
  if (!rows.length) return embed.setDescription('기록 없음');
  embed.setDescription(
    rows
      .map(
        (r) =>
          `<@${r.user_id}> · ${r.status} · ${r.analyzed_at}` +
          (r.inference_ms == null ? '' : ` · ${r.inference_ms}ms`) +
          ` · 역할 +${r.roles_assigned}/-${r.roles_removed}`
      )
      .join('\n')
      .slice(0, 4000)
  );
  return embed;
}

function datasetStats() {
  const dir = path.join(__dirname, '../../ai/dataset');
  const count = (file) => fs.readFileSync(path.join(dir, file), 'utf-8').split('\n').filter(Boolean).length;
  return {
    train: count('train.jsonl'),
    valid: count('valid.jsonl'),
    test: count('test.jsonl'),
    fields: Object.keys(labels.fields).length + 1,
  };
}

function dataView(view, guildId) {
  const embed = new EmbedBuilder().setColor(0x2f6fed);
  if (view === 'data_recent') {
    const rows = recordRows(guildId, 10);
    embed.setTitle('최근 분석 기록').setDescription(
      rows.length
        ? rows
            .map(
              (r) =>
                `<@${r.user_id}> · ${r.status} · ${r.analyzed_at}` +
                (r.inference_ms == null ? '' : ` · ${r.inference_ms}ms`) +
                ` · 역할 +${r.roles_assigned}/-${r.roles_removed}`
            )
            .join('\n')
        : '기록 없음'
    );
  } else if (view === 'data_stats') {
    const s = datasetStats();
    embed
      .setTitle('학습 데이터 통계')
      .addFields(
        { name: 'train', value: `${s.train}문장`, inline: true },
        { name: 'valid', value: `${s.valid}문장`, inline: true },
        { name: 'test', value: `${s.test}문장`, inline: true },
        { name: '추출 필드', value: `${s.fields}개`, inline: true }
      );
  } else if (view === 'data_audit') {
    const rows = auditService.recent(guildId, 15);
    embed.setTitle('설정 변경 로그').setDescription(
      rows.length ? rows.map((r) => `${r.created_at} · <@${r.user_id}> · ${r.action}`).join('\n') : '기록 없음'
    );
  }
  return { embeds: [embed], components: [backRow('data')] };
}

async function handleModal(interaction) {
  const guildId = interaction.guildId;
  if (interaction.customId === 'setm:joinwindow') {
    const raw = interaction.fields.getTextInputValue('hours').trim();
    const hours = Number(raw);
    if (!Number.isInteger(hours) || hours < 1 || hours > 720) {
      return interaction.reply(ep({ content: '가입 기간은 1~720 사이 정수(시간)로 입력하세요.' }));
    }
    configService.setSetting(guildId, 'joinWindowHours', String(hours));
    auditService.log(guildId, interaction.user.id, `검사 기간 ${hours}시간`);
    return interaction.reply(ep(buildView('conditions', interaction.guild)));
  }
  if (interaction.customId === 'setm:reaction') {
    const parsed = parseReactionEmoji(interaction.fields.getTextInputValue('emoji'));
    if (parsed.error) return interaction.reply(ep({ content: parsed.error }));
    configService.setSetting(guildId, 'success_reaction', parsed.value);
    auditService.log(guildId, interaction.user.id, `감지 성공 이모지 ${parsed.value || '해제'}`);
    return interaction.reply(ep(buildView('conditions', interaction.guild)));
  }
  if (interaction.customId === 'setm:aitest') {
    const text = interaction.fields.getTextInputValue('text');
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const result = await aiService.analyze(text);
    return interaction.editReply(`\`\`\`json\n${JSON.stringify(result, null, 2).slice(0, 1800)}\n\`\`\``);
  }
  if (interaction.customId === 'setm:userdata') {
    const userId = interaction.fields.getTextInputValue('userid').trim();
    if (!/^\d{5,25}$/.test(userId)) {
      return interaction.reply(ep({ content: '올바른 사용자 ID(숫자)를 입력하세요.' }));
    }
    const rows = recordRows(guildId, 5, userId);
    return interaction.reply(ep({ embeds: [rowsEmbed(`사용자 ${userId} 분석 기록`, rows)] }));
  }
}

async function handle(interaction) {
  if (!interaction.memberPermissions || !interaction.memberPermissions.has(PermissionFlagsBits.ManageGuild)) {
    return interaction.reply(ep({ content: '관리자 권한이 필요합니다.' }));
  }
  if (interaction.isModalSubmit()) return handleModal(interaction);

  const guild = interaction.guild;
  const guildId = guild.id;
  const [ns, action, ...rest] = interaction.customId.split(':');
  if (ns !== 'set') return;

  if (action === 'close') {
    // Discord requires every component interaction to be acknowledged within 3s.
    // A raw message.delete() does not acknowledge the button interaction.
    if (!interaction.deferred && !interaction.replied) {
      await interaction.deferUpdate();
    }
    return interaction.message?.delete().catch(() => {});
  }

  if (action === 'menu' && interaction.isStringSelectMenu()) {
    return interaction.update(buildView(interaction.values[0], guild));
  }

  if (action === 'view') {
    return interaction.update(buildView(rest[0], guild));
  }

  if (action === 'toggle') {
    const key = rest[0];
    const setting = TOGGLES[key];
    if (!setting) return interaction.reply(ep({ content: '알 수 없는 설정입니다.' }));
    const next = configService.getSetting(guildId, key) === '0' ? '1' : '0';
    configService.setSetting(guildId, key, next);
    auditService.log(guildId, interaction.user.id, `${setting.label} ${next === '1' ? '켜짐' : '꺼짐'}`);
    return interaction.update(buildView(setting.view, guild));
  }

  if (action === 'sel' && interaction.isChannelSelectMenu()) {
    const kind = rest[0];
    const view = rest[1] || 'channel';
    const key = kind === 'detect' ? 'detect_channel_id' : 'log_channel_id';
    const channelId = interaction.values[0];
    configService.setSetting(guildId, key, channelId);
    auditService.log(guildId, interaction.user.id, `${kind === 'detect' ? '감지' : '로그'} 채널 <#${channelId}>`);
    return interaction.update(buildView(view === 'log' ? 'log' : 'channel', guild));
  }

  if (action === 'reset' && rest[0] === 'channels') {
    configService.deleteSetting(guildId, 'detect_channel_id');
    configService.deleteSetting(guildId, 'log_channel_id');
    auditService.log(guildId, interaction.user.id, '채널 설정 초기화');
    return interaction.update(buildView('channel', guild));
  }

  if (action === 'rolefield' && interaction.isStringSelectMenu()) {
    return interaction.update(buildView('rolevals', guild, interaction.values[0]));
  }

  if (action === 'roleval' && interaction.isStringSelectMenu()) {
    return interaction.update(buildView('rolepick', guild, { field: rest[0], value: interaction.values[0] }));
  }

  if (action === 'roleset' && interaction.isRoleSelectMenu()) {
    const [field, value] = rest;
    const roleId = interaction.values[0];
    roleService.setMapping(guildId, field, value, roleId);
    auditService.log(guildId, interaction.user.id, `역할 매핑 ${fieldLabel(field)}·${valueLabel(field, value)} → <@&${roleId}>`);
    return interaction.update(buildView('rolepick', guild, { field, value }));
  }

  if (action === 'roledel') {
    const [field, value] = rest;
    roleService.removeMapping(guildId, field, value);
    auditService.log(guildId, interaction.user.id, `역할 연결 해제 ${fieldLabel(field)}·${valueLabel(field, value)}`);
    return interaction.update(buildView('rolepick', guild, { field, value }));
  }

  if (action === 'req') {
    const field = rest[0];
    const required = new Set(roleService.getRequiredFields(guildId));
    if (required.has(field)) required.delete(field);
    else required.add(field);
    configService.setSetting(guildId, 'required_fields', JSON.stringify(REQUIRED_FIELDS.filter((f) => required.has(f))));
    auditService.log(guildId, interaction.user.id, `필수 항목 ${fieldLabel(field)} ${required.has(field) ? '필수' : '선택'}`);
    return interaction.update(buildView('required', guild));
  }

  if (action === 'confidence' && interaction.isStringSelectMenu()) {
    const value = Number(interaction.values[0]);
    if (!(value >= 0.5 && value <= 0.99)) return interaction.reply(ep({ content: '신뢰도는 0.5~0.99 범위여야 합니다.' }));
    configService.setSetting(guildId, 'min_confidence', String(value));
    auditService.log(guildId, interaction.user.id, `최소 신뢰도 ${value}`);
    return interaction.update(buildView('confidence', guild));
  }

  if (action === 'failmode' && interaction.isStringSelectMenu()) {
    const value = interaction.values[0] === 'silent' ? 'silent' : 'notice';
    configService.setSetting(guildId, 'fail_mode', value);
    auditService.log(guildId, interaction.user.id, `분석 실패 처리 ${value === 'silent' ? '로그만' : '안내+로그'}`);
    return interaction.update(buildView('ai', guild));
  }

  if (action === 'modal') {
    const modalId = rest[0];
    if (modalId === 'joinwindow') {
      return interaction.showModal(
        new ModalBuilder()
          .setCustomId('setm:joinwindow')
          .setTitle('검사 대상 가입 기간')
          .addComponents(
            new ActionRowBuilder().addComponents(
              new TextInputBuilder()
                .setCustomId('hours')
                .setLabel('가입 후 검사 기간 (시간, 1~720)')
                .setStyle(TextInputStyle.Short)
                .setRequired(true)
                .setValue(String(configService.getSetting(guildId, 'joinWindowHours')))
            )
          )
      );
    }
    if (modalId === 'reaction') {
      const current = configService.getSetting(guildId, 'success_reaction') || '';
      const emojiInput = new TextInputBuilder()
        .setCustomId('emoji')
        .setLabel('이모지 (비우면 끄기)')
        .setStyle(TextInputStyle.Short)
        .setRequired(false)
        .setPlaceholder('✅ 또는 <:이름:ID>');
      if (current) emojiInput.setValue(current);
      return interaction.showModal(
        new ModalBuilder()
          .setCustomId('setm:reaction')
          .setTitle('감지 성공 이모지')
          .addComponents(new ActionRowBuilder().addComponents(emojiInput))
      );
    }
    if (modalId === 'aitest') {
      return interaction.showModal(
        new ModalBuilder()
          .setCustomId('setm:aitest')
          .setTitle('모델 테스트')
          .addComponents(
            new ActionRowBuilder().addComponents(
              new TextInputBuilder()
                .setCustomId('text')
                .setLabel('자기소개 문장')
                .setStyle(TextInputStyle.Paragraph)
                .setRequired(true)
            )
          )
      );
    }
    if (modalId === 'userdata') {
      return interaction.showModal(
        new ModalBuilder()
          .setCustomId('setm:userdata')
          .setTitle('사용자 분석 기록 조회')
          .addComponents(
            new ActionRowBuilder().addComponents(
              new TextInputBuilder()
                .setCustomId('userid')
                .setLabel('Discord 사용자 ID')
                .setStyle(TextInputStyle.Short)
                .setRequired(true)
            )
          )
      );
    }
  }

  if (action === 'data') {
    const sub = rest[0];
    if (['recent', 'stats', 'audit'].includes(sub)) {
      return interaction.update(dataView(`data_${sub}`, guildId));
    }
    if (sub === 'export') {
      const rows = db
        .prepare('SELECT message_id, channel_id, user_id, status, detail, inference_ms, roles_assigned, roles_removed, analyzed_at FROM analyzed_messages WHERE guild_id = ? ORDER BY analyzed_at DESC LIMIT 5000')
        .all(guildId)
        .map((r) => ({ ...r }));
      const buffer = Buffer.from(JSON.stringify(rows, null, 2), 'utf-8');
      return interaction.reply(
        ep({
          content: `분석 기록 ${rows.length}건 (최대 5000건)`,
          files: [new AttachmentBuilder(buffer, { name: `saver-export-${guildId}.json` })],
        })
      );
    }
  }

  if (action === 'dataclear') {
    if (rest[0] === 'confirm') {
      const info = db.prepare('DELETE FROM analyzed_messages WHERE guild_id = ?').run(guildId);
      auditService.log(guildId, interaction.user.id, `분석 기록 초기화 ${info.changes}건`);
      const result = dataView('data_recent', guildId);
      result.embeds[0].setDescription(`삭제 완료: ${info.changes}건`);
      return interaction.update(result);
    }
    return interaction.update(buildView('dataclear', guild));
  }
}

module.exports = { handle, buildView, REQUIRED_FIELDS, FIELD_LABELS, VALUE_LABELS, parseReactionEmoji };
