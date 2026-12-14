"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

function openMasStore(filename) {
  if (filename !== ":memory:") {
    fs.mkdirSync(path.dirname(filename), { recursive: true, mode: 0o700 });
    fs.closeSync(fs.openSync(filename, "a", 0o600));
    if (process.platform !== "win32") fs.chmodSync(filename, 0o600);
  }
  const db = new DatabaseSync(filename);
  db.exec(`
    PRAGMA busy_timeout = 2000;
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = FULL;
    CREATE TABLE IF NOT EXISTS mas_runs (
      id TEXT PRIMARY KEY, snapshot TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS mas_definitions (
      project_id TEXT NOT NULL, id TEXT NOT NULL, definition TEXT NOT NULL,
      PRIMARY KEY (project_id, id)
    );
    CREATE TABLE IF NOT EXISTS mas_architecture_versions (
      project_id TEXT NOT NULL, kind TEXT NOT NULL, id TEXT NOT NULL,
      version INTEGER NOT NULL, payload TEXT,
      PRIMARY KEY (project_id, kind, id, version)
    );
    CREATE TABLE IF NOT EXISTS mas_events (
      run_id TEXT NOT NULL, sequence INTEGER NOT NULL, event TEXT NOT NULL,
      PRIMARY KEY (run_id, sequence), FOREIGN KEY (run_id) REFERENCES mas_runs(id)
    );
  `);
  const read = db.prepare("SELECT snapshot FROM mas_runs WHERE id = ?");
  const write = db.prepare("INSERT INTO mas_runs VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET snapshot=excluded.snapshot");
  const writeEvent = db.prepare("INSERT INTO mas_events VALUES (?, ?, ?)");
  const readEvents = db.prepare("SELECT event FROM mas_events WHERE run_id = ? ORDER BY sequence");
  const readDefinition = db.prepare("SELECT definition FROM mas_definitions WHERE project_id = ? AND id = ?");
  const insertDefinition = db.prepare("INSERT OR IGNORE INTO mas_definitions VALUES (?, ?, ?)");

  const latest = db.prepare("SELECT version, payload FROM mas_architecture_versions WHERE project_id=? AND kind=? AND id=? ORDER BY version DESC LIMIT 1");
  const revision = db.prepare("SELECT version, payload FROM mas_architecture_versions WHERE project_id=? AND kind=? AND id=? AND version=?");
  const catalog = db.prepare("SELECT id, MAX(version) AS version FROM mas_architecture_versions WHERE project_id=? AND kind=? GROUP BY id ORDER BY id");
  const append = db.prepare("INSERT INTO mas_architecture_versions VALUES (?, ?, ?, ?, ?)");
  function lookup(project, kind, id, version) {
    const row = version == null ? latest.get(project, kind, id) : revision.get(project, kind, id, version);
    return row?.payload ? JSON.parse(row.payload) : null;
  }
  function save(project, kind, id, expected, value) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const current = latest.get(project, kind, id);
      if ((current?.version ?? 0) !== expected || current?.payload === null || (!value && !current)) {
        throw Object.assign(new Error("VERSION_CONFLICT"), { code: "VERSION_CONFLICT" });
      }
      append.run(project, kind, id, expected + 1, value ? JSON.stringify(value) : null);
      db.exec("COMMIT");
      return value;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  function definition(projectId, id) {
    const row = readDefinition.get(projectId, id);
    return row && JSON.parse(row.definition);
  }

  function get(id) {
    const row = read.get(id);
    if (!row) throw new Error("Unknown MAS run.");
    return JSON.parse(row.snapshot);
  }

  function transact(id, change, initial) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const run = initial || get(id);
      const events = [];
      const emit = (type, at, details = {}) => {
        events.push({ sequence: ++run.sequence, type, at, ...details });
      };
      const result = change(run, emit);
      if (initial || events.length) write.run(id, JSON.stringify(run));
      for (const event of events) writeEvent.run(id, event.sequence, JSON.stringify(event));
      db.exec("COMMIT");
      return result;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  function snapshot(id) {
    db.exec("BEGIN");
    try {
      const run = get(id);
      const events = readEvents.all(id).map(row => JSON.parse(row.event));
      db.exec("COMMIT");
      return { run, events };
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  return { get, transact, snapshot, definition, lookup, save,
    list: (project, kind) => catalog.all(project, kind).map(row => lookup(project, kind, row.id, row.version)).filter(Boolean),
    insertDefinition: (projectId, value) => insertDefinition.run(projectId, value.id, JSON.stringify(value)),
    close: () => db.close() };
}

module.exports = { openMasStore };
