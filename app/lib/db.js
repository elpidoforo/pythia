'use strict';
const path = require('node:path');
const fs = require('node:fs');
const { DatabaseSync } = require('node:sqlite');
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });
const file = process.env.PYTHIA_DB || path.join(DATA_DIR, 'pythia.db');
const db = new DatabaseSync(file);
db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;');
db.exec('CREATE TABLE IF NOT EXISTS _migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
const q = {
  all: (sql, ...p) => db.prepare(sql).all(...p),
  get: (sql, ...p) => db.prepare(sql).get(...p),
  run: (sql, ...p) => db.prepare(sql).run(...p),
  exec: (sql) => db.exec(sql),
  tx(fn) { db.exec('BEGIN'); try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } },
};
// Each module registers its own tables with a unique migration name. Idempotent.
function migrate(name, sql) {
  if (q.get('SELECT 1 AS x FROM _migrations WHERE name=?', name)) return false;
  q.tx(() => { db.exec(sql); q.run('INSERT INTO _migrations(name,applied_at) VALUES(?,?)', name, new Date().toISOString()); });
  return true;
}
module.exports = { db, q, migrate, file };
