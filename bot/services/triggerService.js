const { EmbedBuilder } = require('discord.js');
const { db, transaction } = require('../database/sqlite');

const DEFAULT_COLOR = 0x2f6fed;
const TEXT_MAX = 1900;

const ALIASES = {
  유저이름: 'username',
  유저명: 'username',
  username: 'username',
  유저멘션: 'mention',
  멘션: 'mention',
  mention: 'mention',
  유저태그: 'tag',
  태그: 'tag',
  tag: 'tag',
  날짜: 'date',
  date: 'date',
  시간: 'time',
  time: 'time',
  서버이름: 'server',
  서버명: 'server',
  server: 'server',
  역할: 'role',
  역할이름: 'role',
  role: 'role',
};

const getByIdStmt = db.prepare('SELECT * FROM role_triggers WHERE id = ?');
const getRuleStmt = db.prepare('SELECT * FROM role_triggers WHERE guild_id = ? AND direction = ? AND role_id = ?');
const listStmt = db.prepare('SELECT * FROM role_triggers WHERE guild_id = ? ORDER BY id');
const insertStmt = db.prepare(
  'INSERT INTO role_triggers (guild_id, direction, role_id, action, channel_id, content, embed) VALUES (?, ?, ?, ?, ?, ?, ?)'
);
const updateStmt = db.prepare(
  'UPDATE role_triggers SET action = ?, channel_id = ?, content = ?, embed = ?, updated_at = datetime(\'now\') WHERE id = ?'
);
const setEmbedStmt = db.prepare('UPDATE role_triggers SET embed = ?, updated_at = datetime(\'now\') WHERE id = ? AND guild_id = ?');
const setTextStmt = db.prepare('UPDATE role_triggers SET content = ?, updated_at = datetime(\'now\') WHERE id = ? AND guild_id = ?');
const deleteStmt = db.prepare('DELETE FROM role_triggers WHERE id = ? AND guild_id = ?');

function rowToTrigger(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    guildId: row.guild_id,
    direction: row.direction,
    roleId: row.role_id,
    action: row.action,
    channelId: row.channel_id,
    content: row.content ?? null,
    embed: row.embed ? JSON.parse(row.embed) : null,
  };
}

function defaultEmbed(direction) {
  const verb = direction === 'add' ? '지급' : '해제';
  return {
    title: `{유저이름}님, 역할이 ${verb}되었습니다`,
    description: `{서버이름}에서 {역할} 역할이 ${verb}되었습니다.\n{날짜} {시간}`,
    color: '#2f6fed',
    footer: '{서버이름}',
    image: '',
  };
}

function defaultText(direction) {
  const verb = direction === 'add' ? '지급' : '해제';
  return `{유저이름}님, {서버이름}에서 {역할} 역할이 ${verb}되었습니다.`;
}

function getTriggerById(id) {
  return rowToTrigger(getByIdStmt.get(Number(id)));
}

function getTrigger(guildId, direction, roleId) {
  return rowToTrigger(getRuleStmt.get(guildId, direction, roleId));
}

function listTriggers(guildId) {
  return listStmt.all(guildId).map(rowToTrigger);
}

// 같은 (서버, 동작, 역할) 규칙은 하나만 유지한다.
function upsertTrigger({ guildId, direction, roleId, action, channelId, content, embed }) {
  if (!['add', 'remove'].includes(direction)) throw new Error(`invalid direction: ${direction}`);
  if (!['embed', 'text'].includes(action)) throw new Error(`invalid action: ${action}`);
  const existing = getTrigger(guildId, direction, roleId);
  const nextChannelId = channelId || existing?.channelId;
  if (!nextChannelId) throw new Error('channel_id required');

  let nextContent = content ?? null;
  let nextEmbed = embed ?? null;
  if (action === 'embed') {
    nextContent = null;
    nextEmbed = nextEmbed ?? (existing?.action === 'embed' ? existing.embed : defaultEmbed(direction));
  } else {
    nextEmbed = null;
    nextContent = nextContent ?? (existing?.action === 'text' ? existing.content : defaultText(direction));
  }

  const embedJson = nextEmbed ? JSON.stringify(nextEmbed) : null;
  return transaction(() => {
    if (existing) {
      updateStmt.run(action, nextChannelId, nextContent, embedJson, existing.id);
      return getTriggerById(existing.id);
    }
    const info = insertStmt.run(guildId, direction, roleId, action, nextChannelId, nextContent, embedJson);
    return getTriggerById(Number(info.lastInsertRowid));
  });
}

function setEmbed(id, guildId, embed) {
  setEmbedStmt.run(JSON.stringify(embed), Number(id), guildId);
  return getTriggerById(id);
}

function setText(id, guildId, content) {
  setTextStmt.run(content, Number(id), guildId);
  return getTriggerById(id);
}

function deleteTrigger(id, guildId) {
  return deleteStmt.run(Number(id), guildId).changes > 0;
}

function dateParts(now = new Date()) {
  const date = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
  const time = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Seoul',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(now);
  return { date, time };
}

function buildVars({ member, guild, role, now }) {
  const user = member?.user;
  const { date, time } = dateParts(now);
  return {
    username: member?.displayName || user?.globalName || user?.username || '',
    mention: member?.id ? `<@${member.id}>` : '',
    tag: user?.tag || user?.username || '',
    date,
    time,
    server: guild?.name || '',
    role: role?.name || '',
  };
}

function render(template, vars) {
  if (typeof template !== 'string' || !template) return '';
  return template.replace(/\{([^{}]+)\}/g, (match, raw) => {
    const key = ALIASES[raw.trim()];
    if (key && vars[key] != null) return String(vars[key]);
    return match;
  });
}

function parseColor(value) {
  const m = /^#?([0-9a-fA-F]{6})$/.exec(String(value || '').trim());
  return m ? parseInt(m[1], 16) : null;
}

function renderEmbed(template, vars) {
  const t = template || {};
  const embed = new EmbedBuilder().setColor(parseColor(t.color) ?? DEFAULT_COLOR);
  const title = render(t.title, vars).trim();
  const description = render(t.description, vars).trim();
  const footer = render(t.footer, vars).trim();
  const image = render(t.image, vars).trim();
  if (title) embed.setTitle(title.slice(0, 256));
  if (description) embed.setDescription(description.slice(0, 4096));
  if (footer) embed.setFooter({ text: footer.slice(0, 2048) });
  if (image) embed.setImage(image);
  return embed;
}

function buildPayload(trigger, { member, guild, role, now }) {
  const vars = buildVars({ member, guild, role, now });
  const mention = vars.mention;
  if (trigger.action === 'embed') {
    return {
      content: mention,
      embeds: [renderEmbed(trigger.embed, vars)],
    };
  }
  const text = render(trigger.content, vars);
  const body = text.slice(0, Math.max(0, 2000 - mention.length - 1));
  return { content: body ? `${mention}\n${body}` : mention };
}

const FIELD_LIMITS = {
  title: { max: 256, label: '제목' },
  description: { max: 4096, label: '본문' },
  footer: { max: 2048, label: '푸터' },
  image: { max: 2048, label: '이미지 URL' },
};

// 저장 전 검증. 문제가 없으면 null, 있으면 사용자용 오류 문구를 반환한다.
function validateEmbedTemplate(template) {
  const t = template || {};
  for (const [key, { max, label }] of Object.entries(FIELD_LIMITS)) {
    const value = t[key] ?? '';
    if (typeof value !== 'string') return `${label} 형식이 올바르지 않습니다.`;
    if (value.length > max) return `${label}은(는) ${max}자 이하여야 합니다.`;
  }
  if (t.color && parseColor(t.color) == null) return '색상은 #RRGGBB 형식으로 입력하세요.';
  if (t.image && !/^https?:\/\/\S+$/i.test(t.image)) return '이미지 URL은 http(s)://로 시작해야 합니다.';
  if (!t.title.trim() && !t.description.trim() && !t.image.trim()) {
    return '제목, 본문, 이미지 중 하나는 입력해야 합니다.';
  }
  return null;
}

function validateTextContent(content) {
  const value = String(content ?? '').trim();
  if (!value) return '텍스트 내용을 입력하세요.';
  if (value.length > TEXT_MAX) return `텍스트는 ${TEXT_MAX}자 이하여야 합니다.`;
  return null;
}

async function sendTrigger(guild, member, roleId, trigger) {
  const channelId = trigger.channelId;
  let channel = guild.channels?.cache?.get(channelId);
  if (!channel && guild.channels?.fetch) channel = await guild.channels.fetch(channelId).catch(() => null);
  if (!channel || !channel.isTextBased?.()) {
    console.warn(`[trigger] channel unavailable: ${channelId}`);
    return false;
  }
  let role = guild.roles?.cache?.get(roleId);
  if (!role && guild.roles?.fetch) role = await guild.roles.fetch(roleId).catch(() => null);
  const payload = buildPayload(trigger, { member, guild, role });
  try {
    await channel.send(payload);
    return true;
  } catch (err) {
    console.error(`[trigger] send failed (${trigger.id}):`, err.message);
    return false;
  }
}

async function handleMemberUpdate(oldMember, newMember) {
  const guild = newMember?.guild;
  if (!guild || newMember.user?.bot) return;
  // partial 멤버는 이전 역할 목록이 없어 추가/제거를 정확히 판정할 수 없다.
  if (oldMember.partial || newMember.partial) return;
  const oldIds = new Set(oldMember.roles?.cache?.keys?.() || []);
  const newIds = new Set(newMember.roles?.cache?.keys?.() || []);
  const added = [...newIds].filter((id) => !oldIds.has(id));
  const removed = [...oldIds].filter((id) => !newIds.has(id));

  for (const [direction, ids] of [['add', added], ['remove', removed]]) {
    for (const roleId of ids) {
      const trigger = getTrigger(guild.id, direction, roleId);
      if (!trigger) continue;
      await sendTrigger(guild, newMember, roleId, trigger);
    }
  }
}

module.exports = {
  ALIASES,
  TEXT_MAX,
  DEFAULT_COLOR,
  defaultEmbed,
  defaultText,
  getTriggerById,
  getTrigger,
  listTriggers,
  upsertTrigger,
  setEmbed,
  setText,
  deleteTrigger,
  buildVars,
  render,
  parseColor,
  renderEmbed,
  buildPayload,
  validateEmbedTemplate,
  validateTextContent,
  sendTrigger,
  handleMemberUpdate,
};
