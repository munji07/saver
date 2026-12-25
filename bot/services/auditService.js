const { db } = require('../database/sqlite');

const insertStmt = db.prepare('INSERT INTO audit_logs (guild_id, user_id, action) VALUES (?, ?, ?)');
const listStmt = db.prepare('SELECT user_id, action, created_at FROM audit_logs WHERE guild_id = ? ORDER BY id DESC LIMIT ?');

function log(guildId, userId, action) {
  insertStmt.run(guildId, userId, action);
}

function recent(guildId, limit = 10) {
  return listStmt.all(guildId, limit).map((r) => ({ ...r }));
}

module.exports = { log, recent };
