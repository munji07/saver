const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');

const dbPath = process.env.DB_PATH || path.join(__dirname, '../../data/bot.db');
fs.mkdirSync(path.dirname(dbPath), { recursive: true });

const db = new DatabaseSync(dbPath);
db.exec('PRAGMA journal_mode = WAL;');

db.exec(`
CREATE TABLE IF NOT EXISTS settings (
  guild_id  TEXT NOT NULL,
  key       TEXT NOT NULL,
  value     TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, key)
);

CREATE TABLE IF NOT EXISTS analyzed_messages (
  guild_id     TEXT NOT NULL,
  message_id   TEXT NOT NULL,
  channel_id   TEXT NOT NULL,
  user_id      TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  status       TEXT NOT NULL,
  detail       TEXT,
  inference_ms INTEGER,
  roles_assigned INTEGER NOT NULL DEFAULT 0,
  roles_removed  INTEGER NOT NULL DEFAULT 0,
  analyzed_at  TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, message_id)
);

CREATE TABLE IF NOT EXISTS role_mappings (
  guild_id  TEXT NOT NULL,
  field     TEXT NOT NULL,
  value     TEXT NOT NULL,
  role_id   TEXT NOT NULL,
  PRIMARY KEY (guild_id, field, value)
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id   TEXT NOT NULL,
  user_id    TEXT NOT NULL,
  action     TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS role_triggers (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id   TEXT NOT NULL,
  direction  TEXT NOT NULL,
  role_id    TEXT NOT NULL,
  action     TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  content    TEXT,
  embed      TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (guild_id, direction, role_id)
);
`);

// 기존 DB에 추가된 컬럼 반영
const analyzedCols = db.prepare('PRAGMA table_info(analyzed_messages)').all().map((c) => c.name);
for (const [name, ddl] of [
  ['inference_ms', 'INTEGER'],
  ['roles_assigned', 'INTEGER NOT NULL DEFAULT 0'],
  ['roles_removed', 'INTEGER NOT NULL DEFAULT 0'],
]) {
  if (!analyzedCols.includes(name)) db.exec(`ALTER TABLE analyzed_messages ADD COLUMN ${name} ${ddl}`);
}

function transaction(fn) {
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

module.exports = { db, transaction, dbPath };
