"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { HISTORY_DAYS, MAX_RECORDS, localDay } = require("./core");
const { GENERATION_LIMIT } = require("./generation");

const MAX_CURSORS = 10_000;
const FLUSH_MS = 2000;
const PRUNE_MS = 60 * 60_000;
const DAY = 86_400_000;
const quotaRetention = { quota_observations: [32, 160_000], quota_cycles: [400, 24_000] };

function createTelemetryStore({ directory, now = Date.now, onError = () => {} }) {
  const records = new Map();
  const generation = new Map();
  const cursors = new Map();
  const quota = new Map(Object.keys(quotaRetention).map(table => [table, new Map()]));
  let db;
  let statements;
  let timer;
  let pruneTimer;
  let nextPrune = 0;
  let lastError = -Infinity;

  function warn() {
    if (now() - lastError < PRUNE_MS) return;
    lastError = now();
    onError();
  }

  function open(core, maintainQuota = () => {}) {
    try {
      const { DatabaseSync } = require("node:sqlite");
      fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
      const file = path.join(directory, "history.sqlite");
      db = new DatabaseSync(file);
      if (process.platform !== "win32") fs.chmodSync(file, 0o600);
      db.exec(`
        PRAGMA journal_mode = WAL;
        PRAGMA synchronous = FULL;
        PRAGMA busy_timeout = 100;
        CREATE TABLE IF NOT EXISTS usage (id TEXT PRIMARY KEY, at INTEGER NOT NULL, payload TEXT NOT NULL);
        CREATE INDEX IF NOT EXISTS usage_at ON usage(at);
        CREATE TABLE IF NOT EXISTS generation (id TEXT PRIMARY KEY, at INTEGER NOT NULL, payload TEXT NOT NULL);
        CREATE INDEX IF NOT EXISTS generation_at ON generation(at);
        CREATE TABLE IF NOT EXISTS cursors (id TEXT PRIMARY KEY, at INTEGER NOT NULL, payload TEXT NOT NULL);
        CREATE INDEX IF NOT EXISTS cursors_at ON cursors(at);
      `);
      statements = {
        write: db.prepare("INSERT OR REPLACE INTO usage VALUES (?, ?, ?)"),
        writeGeneration: db.prepare("INSERT OR REPLACE INTO generation VALUES (?, ?, ?)"),
        writeCursor: db.prepare("INSERT OR REPLACE INTO cursors VALUES (?, ?, ?)"),
        readCursor: db.prepare("SELECT payload FROM cursors WHERE id = ?"),
        oldRecords: db.prepare("DELETE FROM usage WHERE at < ?"),
        extraRecords: db.prepare("DELETE FROM usage WHERE id IN (SELECT id FROM usage ORDER BY at DESC LIMIT -1 OFFSET ?)"),
        oldGeneration: db.prepare("DELETE FROM generation WHERE at < ?"),
        extraGeneration: db.prepare("DELETE FROM generation WHERE id IN (SELECT id FROM generation ORDER BY at DESC LIMIT -1 OFFSET ?)"),
        oldCursors: db.prepare("DELETE FROM cursors WHERE at < ?"),
        extraCursors: db.prepare("DELETE FROM cursors WHERE id IN (SELECT id FROM cursors ORDER BY at DESC LIMIT -1 OFFSET ?)"),
      };
      for (const table of quota.keys()) {
        db.exec(`CREATE TABLE IF NOT EXISTS ${table} (id TEXT PRIMARY KEY, at INTEGER NOT NULL, payload TEXT NOT NULL);
          CREATE INDEX IF NOT EXISTS ${table}_at ON ${table}(at)`);
        statements[table] = {
          write: db.prepare(`INSERT OR REPLACE INTO ${table} VALUES (?, ?, ?)`),
          read: db.prepare(`SELECT id, payload FROM ${table} WHERE at >= ? ORDER BY at`),
          old: db.prepare(`DELETE FROM ${table} WHERE at < ?`),
          extra: db.prepare(`DELETE FROM ${table} WHERE id IN (SELECT id FROM ${table} ORDER BY at DESC LIMIT -1 OFFSET ?)`),
        };
      }
      flush();
      for (const table of ["usage", "generation"]) {
        for (const row of db.prepare(`SELECT payload FROM ${table} ORDER BY at`).iterate()) {
          try { core.record(JSON.parse(row.payload), { restore: true }); } catch {}
        }
      }
      pruneTimer = setInterval(() => {
        try { maintainQuota(); } catch { warn(); }
        core.prune();
        flush();
      }, PRUNE_MS);
      pruneTimer.unref?.();
    } catch {
      try { db?.close(); } catch {}
      db = null;
      warn();
    }
  }

  function flush() {
    clearTimeout(timer);
    timer = undefined;
    if (!db || !statements) return;
    if (!records.size && !generation.size && !cursors.size && ![...quota.values()].some(map => map.size)
        && now() < nextPrune) return;
    try {
      db.exec("BEGIN IMMEDIATE");
      for (const [id, row] of records) statements.write.run(id, row.at, JSON.stringify(row));
      for (const [id, row] of generation) statements.writeGeneration.run(id, row.at, JSON.stringify(row));
      for (const [id, cursor] of cursors) statements.writeCursor.run(id, cursor.at, JSON.stringify(cursor));
      for (const [table, rows] of quota) {
        for (const [id, row] of rows) statements[table].write.run(id, row.at, JSON.stringify(row));
      }
      const shouldPrune = now() >= nextPrune;
      if (shouldPrune) {
        statements.oldRecords.run(localDay(now(), -HISTORY_DAYS + 1));
        statements.extraRecords.run(MAX_RECORDS);
        statements.oldGeneration.run(localDay(now(), -HISTORY_DAYS + 1));
        statements.extraGeneration.run(GENERATION_LIMIT);
        statements.oldCursors.run(localDay(now(), -HISTORY_DAYS - 2));
        statements.extraCursors.run(MAX_CURSORS);
        for (const [table, [days, limit]] of Object.entries(quotaRetention)) {
          statements[table].old.run(now() - days * DAY);
          statements[table].extra.run(limit);
        }
      }
      db.exec("COMMIT");
      if (shouldPrune) nextPrune = now() + PRUNE_MS;
      records.clear();
      generation.clear();
      cursors.clear();
      for (const rows of quota.values()) rows.clear();
    } catch {
      try { db.exec("ROLLBACK"); } catch {}
      warn();
    }
  }

  function queue(map, id, value, limit) {
    if (!db) return;
    map.set(id, value);
    if (map.size > limit) {
      // Dropping cursors forces a reread after an extended disk outage.
      // Dropping a usage row while saving its cursor could lose that usage.
      if (map === records || map === generation) cursors.clear();
      map.delete(map.keys().next().value);
    }
    timer ??= setTimeout(flush, FLUSH_MS);
    timer.unref?.();
  }

  return {
    open,
    flush,
    record: row => row.kind === "generation" ? queue(generation, row.id, row, GENERATION_LIMIT)
      : queue(records, row.id, row, MAX_RECORDS),
    saveQuota(table, row) {
      queue(quota.get(table), row.id, row, quotaRetention[table][1]);
    },
    readQuota(table, since) {
      if (!db) return [];
      try {
        const pending = quota.get(table);
        const result = [];
        for (const row of statements[table].read.iterate(since)) {
          if (!pending.has(row.id)) result.push(JSON.parse(row.payload));
        }
        for (const row of pending.values()) if (row.at >= since) result.push(row);
        return result;
      } catch { warn(); return []; }
    },
    saveCursor: (id, cursor) => queue(cursors, id, structuredClone(cursor), MAX_CURSORS),
    loadCursor(id) {
      try {
        return cursors.get(id) || JSON.parse(statements.readCursor.get(id)?.payload ?? "null");
      } catch { return null; }
    },
    close() {
      clearInterval(pruneTimer);
      flush();
      try { db?.close(); } catch {}
      db = null;
    },
  };
}

module.exports = { createTelemetryStore };
