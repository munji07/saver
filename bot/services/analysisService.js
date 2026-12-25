const crypto = require('node:crypto');
const { db } = require('../database/sqlite');
const configService = require('./configService');
const aiService = require('./aiService');
const roleService = require('./roleService');

const HOUR_MS = 60 * 60 * 1000;
const NOTICE_COOLDOWN_MS = 10 * 60 * 1000;
const noticeAt = new Map();

function shouldNotify(userId, now) {
  if (now - (noticeAt.get(userId) || 0) < NOTICE_COOLDOWN_MS) return false;
  noticeAt.set(userId, now);
  return true;
}

const upsertStmt = db.prepare(
  'INSERT INTO analyzed_messages (guild_id, message_id, channel_id, user_id, content_hash, status, detail) ' +
    'VALUES (?, ?, ?, ?, ?, ?, ?) ' +
    "ON CONFLICT(guild_id, message_id) DO UPDATE SET content_hash = excluded.content_hash, " +
    "status = excluded.status, detail = excluded.detail, analyzed_at = datetime('now')"
);

function contentHash(text) {
  return crypto.createHash('sha256').update(text || '').digest('hex');
}

// 순수 판정 함수. 메시지 검사 조건 1~6을 여기서 결정한다.
function evaluate({
  detectChannelId,
  channelId,
  isBotOrWebhook,
  joinedTimestamp,
  now,
  joinWindowHours,
  contentHash: hash,
  previous,
  newMemberCheck = true,
  dedupeCheck = true,
}) {
  if (!detectChannelId) return { proceed: false, reason: 'no_detect_channel' };
  if (channelId !== detectChannelId) return { proceed: false, reason: 'other_channel' };
  if (isBotOrWebhook) return { proceed: false, reason: 'bot_or_webhook' };
  if (newMemberCheck) {
    if (joinedTimestamp == null) return { proceed: false, reason: 'unknown_join_time' };
    if (now - joinedTimestamp >= joinWindowHours * HOUR_MS) return { proceed: false, reason: 'not_new_member' };
  }
  if (dedupeCheck && previous && previous.content_hash === hash) return { proceed: false, reason: 'duplicate' };
  return { proceed: true, reason: null };
}

// 실행 프로세스 내 직렬 큐: 동시 분석·동일 사용자 동시 역할 변경 방지.
let queue = Promise.resolve();
function enqueue(task) {
  queue = queue.then(task).catch((err) => console.error('[analysis] queue error:', err));
  return queue;
}

const metricsStmt = db.prepare(
  'UPDATE analyzed_messages SET inference_ms = ?, roles_assigned = ?, roles_removed = ?, detail = ? ' +
    'WHERE guild_id = ? AND message_id = ?'
);

function record(guildId, message, hash, status, detail) {
  upsertStmt.run(
    guildId,
    message.id,
    message.channel.id,
    message.author.id,
    hash,
    status,
    detail == null ? null : String(detail)
  );
}

function updateMetrics(guildId, messageId, { inferenceMs = null, rolesAssigned = 0, rolesRemoved = 0, detail = null }) {
  metricsStmt.run(inferenceMs, rolesAssigned, rolesRemoved, detail, guildId, messageId);
}

// 로그 채널 전송용 클라이언트 참조 (index.js에서 주입)
let clientRef = null;
function setClient(client) {
  clientRef = client;
}

async function sendLog(guildId, text, category = 'analysis') {
  if (configService.getSetting(guildId, `log_${category}`) === '0') return;
  const channelId = configService.getLogChannel(guildId);
  if (!channelId || !clientRef) {
    console.log(`[log:${guildId}] ${text}`);
    return;
  }
  try {
    const channel = await clientRef.channels.fetch(channelId);
    if (channel && channel.isTextBased()) await channel.send(text);
    else console.log(`[log:${guildId}] ${text}`);
  } catch (err) {
    console.error('[analysis] log send failed:', err.message);
  }
}

// 감지·역할 부여 성공 시 설정된 이모지로 메시지에 반응한다.
async function reactSuccess(guildId, message) {
  const emoji = configService.getSetting(guildId, 'success_reaction');
  if (!emoji || typeof message.react !== 'function') return;
  try {
    await message.react(emoji);
  } catch (err) {
    console.error('[analysis] success reaction failed:', err.message);
  }
}

async function handleMessage(message) {
  if (!message.guild) return;
  if (message.author.bot || message.webhookId) return;

  const guildId = message.guild.id;
  // 판정·기록 전부를 큐 안에서: 동일 메시지 동시 이벤트 경쟁으로 중복 분석 방지.
  return enqueue(async () => {
    const previous = db
      .prepare('SELECT content_hash, status FROM analyzed_messages WHERE guild_id = ? AND message_id = ?')
      .get(guildId, message.id);

    const hash = contentHash(message.content);
    const verdict = evaluate({
      detectChannelId: configService.getDetectChannel(guildId),
      channelId: message.channel.id,
      isBotOrWebhook: message.author.bot || Boolean(message.webhookId),
      joinedTimestamp: message.member ? message.member.joinedTimestamp : null,
      now: Date.now(),
      joinWindowHours: Number(configService.getSetting(guildId, 'joinWindowHours')),
      contentHash: hash,
      previous,
      newMemberCheck: configService.getSetting(guildId, 'new_member_check') !== '0',
      dedupeCheck: configService.getSetting(guildId, 'dedupe_check') !== '0',
    });

    if (!verdict.proceed) return verdict;

    if (configService.getSetting(guildId, 'ai_enabled') === '0') {
      record(guildId, message, hash, 'skipped_ai_disabled', null);
      await sendLog(guildId, `[분석 보류] <@${message.author.id}> 메시지 감지됨 — AI 비활성`, 'analysis');
      return verdict;
    }

    record(guildId, message, hash, 'analyzing', null);
    const startedAt = Date.now();
    const result = await aiService.analyze(message.content);
    const inferenceMs = Date.now() - startedAt;

    if (result.status === 'unavailable') {
      record(guildId, message, hash, 'skipped_no_ai', result.reason);
      updateMetrics(guildId, message.id, { inferenceMs, detail: result.reason });
      await sendLog(guildId, `[분석 실패] <@${message.author.id}> 사유 ${result.reason}`, 'analysis');
      return verdict;
    }

    record(guildId, message, hash, 'analyzed', JSON.stringify(result));

    // 역할 부여는 AI 결과를 봇에서 재검증한 뒤에만 수행한다.
    if (message.member && message.guild) {
      try {
        const roleResult = await roleService.applyMessageRoles(message.guild, message.member, result);
        const detail = JSON.stringify({ ...result, roleResult });
        record(guildId, message, hash, 'analyzed', detail);
        updateMetrics(guildId, message.id, {
          inferenceMs,
          rolesAssigned: roleResult.added ? roleResult.added.length : 0,
          rolesRemoved: roleResult.removed ? roleResult.removed.length : 0,
          detail,
        });
        if (roleResult.ok) await reactSuccess(guildId, message);
        if (roleResult.ok || roleResult.reason === 'missing_permission') {
          await sendLog(
            guildId,
            `[역할 ${roleResult.ok ? '부여' : '오류'}] <@${message.author.id}> 추가 ${roleResult.added.length} 제거 ${roleResult.removed.length}` +
              (roleResult.errors.length ? ` 오류 ${roleResult.errors.join(', ')}` : '') +
              (roleResult.reason === 'missing_permission' ? ' (ManageRoles 권한 없음)' : ''),
            'role'
          );
        } else {
          await sendLog(guildId, `[역할 보류] <@${message.author.id}> 사유 ${roleResult.reason}`, 'role');
          const canNotice =
            (roleResult.reason === 'missing_required' || roleResult.reason === 'low_confidence') &&
            configService.getSetting(guildId, 'fail_mode') !== 'silent' &&
            shouldNotify(message.author.id, Date.now());
          if (canNotice) {
            await message.channel
              .send(
                roleResult.reason === 'missing_required'
                  ? `<@${message.author.id}> 자기소개에서 필수 정보를 확인하지 못했습니다. 자기소개를 수정해주세요.`
                  : `<@${message.author.id}> 자기소개를 정확하게 분석하지 못했습니다. 내용을 조금 더 명확하게 작성해주세요.`
              )
              .catch((err) => console.error('[analysis] notice send failed:', err.message));
          }
        }
      } catch (err) {
        console.error('[analysis] role apply failed:', err);
        await sendLog(guildId, `[역할 오류] <@${message.author.id}> ${err.message}`, 'error');
      }
    } else {
      record(guildId, message, hash, 'analyzed', JSON.stringify(result));
      updateMetrics(guildId, message.id, { inferenceMs, detail: JSON.stringify(result) });
    }
    return verdict;
  });
}

module.exports = { evaluate, contentHash, handleMessage, enqueue, setClient };
