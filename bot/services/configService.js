const { db, transaction } = require('../database/sqlite');
const defaults = require('../../config/default.json');

const getStmt = db.prepare('SELECT value FROM settings WHERE guild_id = ? AND key = ?');
const setStmt = db.prepare(
  'INSERT INTO settings (guild_id, key, value) VALUES (?, ?, ?) ' +
    'ON CONFLICT(guild_id, key) DO UPDATE SET value = excluded.value, updated_at = datetime(\'now\')'
);
const delStmt = db.prepare('DELETE FROM settings WHERE guild_id = ? AND key = ?');

function getSetting(guildId, key) {
  const row = getStmt.get(guildId, key);
  return row ? row.value : defaults[key];
}

function setSetting(guildId, key, value) {
  transaction(() => setStmt.run(guildId, key, String(value)));
}

function deleteSetting(guildId, key) {
  transaction(() => delStmt.run(guildId, key));
}

function getDetectChannel(guildId) {
  return getSetting(guildId, 'detect_channel_id') || null;
}

function getLogChannel(guildId) {
  return getSetting(guildId, 'log_channel_id') || null;
}

module.exports = { getSetting, setSetting, deleteSetting, getDetectChannel, getLogChannel };
