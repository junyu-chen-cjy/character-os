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

  return { get, transact, snapshot, definition,
    insertDefinition: (projectId, value) => insertDefinition.run(projectId, value.id, JSON.stringify(value)),
    close: () => db.close() };
}

module.exports = { openMasStore };
