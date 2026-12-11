"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

function openRelayStore(directory) {
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const file = path.join(directory, "relay.sqlite");
  const fd = fs.openSync(file, fs.constants.O_CREAT | fs.constants.O_RDWR | (fs.constants.O_NOFOLLOW || 0), 0o600);
  try { fs.fchmodSync(fd, 0o600); } finally { fs.closeSync(fd); }
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = FULL;
    CREATE TABLE IF NOT EXISTS clients (
      device TEXT NOT NULL,
      client TEXT NOT NULL,
      refresh_hash TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      PRIMARY KEY (device, client)
    ) STRICT;
  `);
  const remove = db.prepare("DELETE FROM clients WHERE device = ?");
  const get = db.prepare("SELECT refresh_hash AS hash, expires_at AS expiresAt FROM clients WHERE device = ? AND client = ?");
  const save = db.prepare("INSERT INTO clients VALUES (?, ?, ?, ?) ON CONFLICT (device, client) DO UPDATE SET refresh_hash=excluded.refresh_hash, expires_at=excluded.expires_at");
  const prune = db.prepare("DELETE FROM clients WHERE expires_at <= ?");
  return {
    get: (device, client) => get.get(device, client),
    add: (device, row) => save.run(device, row.id, row.hash, row.expiresAt),
    prune: time => prune.run(time),
    sync(device, clients) {
      db.exec("BEGIN IMMEDIATE");
      try {
        remove.run(device);
        for (const row of clients) save.run(device, row.id, row.hash, row.expiresAt);
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
    close: () => db.close(),
  };
}

module.exports = { openRelayStore };
