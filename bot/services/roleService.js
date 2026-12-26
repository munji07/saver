const { db, transaction } = require('../database/sqlite');
const configService = require('./configService');
const labels = require('../../ai/dataset/labels.json');

// 역할 지급에 실제로 필요한 자기소개 항목만 필수로 검사한다.
const DEFAULT_REQUIRED_FIELDS = ['age_group', 'gender'];
const DEFAULT_MIN_CONFIDENCE = 0.7;

const listStmt = db.prepare('SELECT field, value, role_id FROM role_mappings WHERE guild_id = ? ORDER BY field, value');
const upsertStmt = db.prepare(
  'INSERT INTO role_mappings (guild_id, field, value, role_id) VALUES (?, ?, ?, ?) ' +
    'ON CONFLICT(guild_id, field, value) DO UPDATE SET role_id = excluded.role_id'
);
const deleteStmt = db.prepare('DELETE FROM role_mappings WHERE guild_id = ? AND field = ? AND value = ?');

function getMappings(guildId) {
  return listStmt.all(guildId).map((row) => ({ field: row.field, value: row.value, role_id: row.role_id }));
}

function setMapping(guildId, field, value, roleId) {
  if (!(field in labels.fields) || !(value in labels.fields[field])) {
    throw new Error(`invalid mapping field/value: ${field}/${value}`);
  }
  transaction(() => upsertStmt.run(guildId, field, String(value), String(roleId)));
}

function removeMapping(guildId, field, value) {
  transaction(() => deleteStmt.run(guildId, field, String(value)));
}

function getRequiredFields(guildId) {
  const raw = configService.getSetting(guildId, 'required_fields');
  if (!raw) return DEFAULT_REQUIRED_FIELDS;
  try {
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return DEFAULT_REQUIRED_FIELDS;

    // 이전 버전의 기본값이 저장된 서버는 새 기본값으로 자연스럽게 전환한다.
    const legacyDefaults = ['nickname', ...Object.keys(labels.fields)];
    if (legacyDefaults.length === arr.length && legacyDefaults.every((field) => arr.includes(field))) {
      return DEFAULT_REQUIRED_FIELDS;
    }
    return arr;
  } catch {
    return DEFAULT_REQUIRED_FIELDS;
  }
}

// 순수 판정: AI 결과 + 매핑 + 현재 보유 역할 -> 추가/제거할 역할 ID.
function planRoleChanges({ result, mappings, memberRoleIds, requiredFields, minConfidence, removeConflicts }) {
  if (!result || result.status !== 'ok') return { ok: false, reason: 'no_analysis' };

  const missing = (requiredFields || DEFAULT_REQUIRED_FIELDS).filter((f) => result[f] == null);
  if (missing.length) return { ok: false, reason: 'missing_required', missing };

  const min = minConfidence == null ? DEFAULT_MIN_CONFIDENCE : minConfidence;
  if (typeof result.confidence !== 'number' || result.confidence < min) {
    return { ok: false, reason: 'low_confidence' };
  }

  const held = new Set(memberRoleIds || []);
  const toAdd = new Set();
  const toRemove = new Set();

  for (const mapping of mappings || []) {
    const extracted = result[mapping.field];
    if (extracted == null) continue;
    if (mapping.value === extracted) {
      if (!held.has(mapping.role_id)) toAdd.add(mapping.role_id);
    } else if (removeConflicts && held.has(mapping.role_id)) {
      toRemove.add(mapping.role_id);
    }
  }
  // 같은 필드의 새 역할과 기존 상충 역할이 겹치면 추가를 우선한다.
  for (const id of toAdd) toRemove.delete(id);

  return { ok: true, toAdd: [...toAdd], toRemove: [...toRemove] };
}

async function resolveRole(guild, roleId, botHighest) {
  let role = guild.roles.cache.get(roleId);
  if (!role) {
    try {
      role = await guild.roles.fetch(roleId);
    } catch {
      return { error: `role_not_found:${roleId}` };
    }
  }
  if (!role) return { error: `role_not_found:${roleId}` };
  if (role.managed) return { error: `role_managed:${roleId}` };
  if (role.position >= botHighest) return { error: `role_above_bot:${roleId}` };
  return { role };
}

// 실제 적용. 실패는 역할별로 기록하고 계속 진행한다.
async function applyMessageRoles(guild, member, result) {
  const guildId = guild.id;
  const requiredFields = getRequiredFields(guildId);
  const minConfidence = Number(configService.getSetting(guildId, 'min_confidence') ?? DEFAULT_MIN_CONFIDENCE);
  const removeConflicts = configService.getSetting(guildId, 'remove_conflicts') !== '0';

  const plan = planRoleChanges({
    result,
    mappings: getMappings(guildId),
    memberRoleIds: [...member.roles.cache.keys()],
    requiredFields,
    minConfidence,
    removeConflicts,
  });
  if (!plan.ok) return { ...plan, added: [], removed: [], errors: [] };

  const me = guild.members.me;
  if (!me || !me.permissions.has('ManageRoles')) {
    return { ok: false, reason: 'missing_permission', added: [], removed: [], errors: [] };
  }
  const botHighest = me.roles.highest.position;
  const added = [];
  const removed = [];
  const errors = [];

  for (const roleId of plan.toRemove) {
    const { role, error } = await resolveRole(guild, roleId, botHighest);
    if (error) {
      errors.push(error);
      continue;
    }
    try {
      await member.roles.remove(role.id, '자기소개 분석 결과 갱신');
      removed.push(role.id);
    } catch (err) {
      errors.push(`remove_failed:${role.id}:${err.message}`);
    }
  }
  for (const roleId of plan.toAdd) {
    const { role, error } = await resolveRole(guild, roleId, botHighest);
    if (error) {
      errors.push(error);
      continue;
    }
    try {
      await member.roles.add(role.id, '자기소개 분석 결과 자동 부여');
      added.push(role.id);
    } catch (err) {
      errors.push(`add_failed:${role.id}:${err.message}`);
    }
  }
  return { ok: true, reason: null, added, removed, errors };
}

module.exports = {
  getMappings,
  setMapping,
  removeMapping,
  getRequiredFields,
  planRoleChanges,
  applyMessageRoles,
  DEFAULT_REQUIRED_FIELDS,
  DEFAULT_MIN_CONFIDENCE,
};
