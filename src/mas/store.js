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
    CREATE TABLE IF NOT EXISTS mas_native_sessions (
      session_key TEXT PRIMARY KEY, run_id TEXT NOT NULL, binding_id TEXT NOT NULL UNIQUE,
      FOREIGN KEY (run_id) REFERENCES mas_runs(id)
    );
    CREATE TABLE IF NOT EXISTS mas_admission (
      project TEXT PRIMARY KEY, ticket TEXT NOT NULL, revision INTEGER NOT NULL, payload TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS mas_pool_fault (
      pool TEXT PRIMARY KEY, payload TEXT NOT NULL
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

  // Retain ownership even after local release: a used conversation still contains
  // the previous identity. Replacing a binding requires a different session.
  const take = db.prepare("INSERT OR IGNORE INTO mas_native_sessions VALUES (?,?,?)");
  function claimSession(key, id, binding) {
    if (!take.run(key, id, binding).changes) throw Object.assign(new Error("SESSION_IN_USE"), { code: "SESSION_IN_USE" });
  }
  const owner = db.prepare("SELECT run_id, binding_id FROM mas_native_sessions WHERE session_key=?");
  // Older snapshots have only the parent index. Walk bound tasks on a
  // child lookup miss, restricted to this project's immutable run snapshots.
  const child = db.prepare(`SELECT s.run_id, s.binding_id, t.value ->> '$.id' AS task_id
    FROM mas_native_sessions s JOIN mas_runs r ON r.id=s.run_id,
      json_each(r.snapshot,'$.graph.tasks') t, json_each(t.value,'$.native.children') c
    WHERE r.snapshot ->> '$.projectId' = ? AND t.value ->> '$.native.bindingId' = s.binding_id
      AND (t.value ->> '$.native.client') || ':' || (c.value ->> '$.sessionId') = ? LIMIT 2`);
  function lookupSession(key, project) {
    const row = owner.get(key);
    if (row) return row;
    const rows = child.all(project, key);
    return rows.length === 1 ? rows[0] : null;
  }
  const listeners = new Map();
  function subscribe(id, callback) {
    const set = listeners.get(id) ?? new Set();
    listeners.set(id, set);
    set.add(callback);
    return () => { set.delete(callback); if (!set.size) listeners.delete(id); };
  }

  function transact(id, change, initial) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const run = initial || get(id);
      const events = [];
      const emit = (type, at, details = {}) => {
        if (run.durable) Object.assign(run.durable, { savedAt: at, lastEvent: type });
        events.push({ sequence: ++run.sequence, type, at,
          ...(run.hybrid?.evolution?{liveVersion:run.hybrid.evolution.version}:{}), ...details });
      };
      const result = change(run, emit);
      if (initial && run.hybrid?.evolution) for (const event of events) event.liveVersion??=1;
      if (initial || events.length) write.run(id, JSON.stringify(run));
      for (const event of events) writeEvent.run(id, event.sequence, JSON.stringify(event));
      db.exec("COMMIT");
      if (events.length && listeners.has(id)) {
        const cursor = run.sequence;
        for (const listener of listeners.get(id)) queueMicrotask(() => {
          if (listeners.get(id)?.has(listener)) Promise.resolve().then(() => listener({ runId: id, cursor })).catch(() => {});
        });
      }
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

  const history = db.prepare(`SELECT id, json_extract(snapshot,'$.caseId') AS revision,
    json_extract(snapshot,'$.createdAt') AS at, json_extract(snapshot,'$.state') AS state
    FROM mas_runs WHERE json_extract(snapshot,'$.projectId')=? ORDER BY rowid DESC LIMIT 100`);
  // One current admission per Studio project. A durable fence precedes any asynchronous work.
  const admissions = db.prepare("SELECT payload FROM mas_admission ORDER BY rowid");
  const faults = db.prepare("SELECT payload FROM mas_pool_fault");
  const usage = db.prepare("SELECT SUM((snapshot ->> '$.usage.modelCalls') + COALESCE(snapshot ->> '$.hybrid.evolution.plannerCalls',0)) AS calls FROM mas_runs WHERE snapshot ->> '$.projectId' = ?");
  const designCalls = db.prepare("SELECT json_extract(payload,'$.spent') AS calls FROM mas_architecture_versions WHERE project_id=? AND kind='planner' AND id='current' ORDER BY version DESC LIMIT 1");
  const planned = db.prepare("SELECT 1 FROM mas_architecture_versions WHERE project_id=? AND kind='planner' AND json_extract(payload,'$.id')=? LIMIT 1");
  const scheduling = {
    planned: (scope,id) => !!planned.get(scope,id),
    all: () => admissions.all().map(row => JSON.parse(row.payload)),
    faults: () => faults.all().map(row => JSON.parse(row.payload)),
    spent: project => (usage.get(project).calls || 0) + (designCalls.get(project)?.calls || 0),
    fault(row) {
      db.prepare("INSERT OR REPLACE INTO mas_pool_fault VALUES (?,?)").run(row.pool, JSON.stringify(row));
    },
    clear(pool) { db.prepare("DELETE FROM mas_pool_fault WHERE pool=?").run(pool); },
    update(row, expected) {
      const next = { ...row, revision: (expected?.revision || 0) + 1 };
      const payload = JSON.stringify(next);
      const result = expected
        ? db.prepare("UPDATE mas_admission SET ticket=?, revision=?, payload=? WHERE project=? AND ticket=? AND revision=?")
          .run(next.id, next.revision, payload, next.project, expected.id, expected.revision)
        : db.prepare("INSERT OR IGNORE INTO mas_admission VALUES (?,?,?,?)").run(next.project, next.id, next.revision, payload);
      if (!result.changes) throw Object.assign(new Error("STALE_TICKET"), { code: "STALE_TICKET" });
      return next;
    },
  };
  return { scheduling, history: project => history.all(project), get, transact, snapshot, claimSession, lookupSession, subscribe, definition, lookup, save,
    list: (project, kind) => catalog.all(project, kind).map(row => lookup(project, kind, row.id, row.version)).filter(Boolean),
    insertDefinition: (projectId, value) => insertDefinition.run(projectId, value.id, JSON.stringify(value)),
    close: () => { listeners.clear(); db.close(); } };
}

module.exports = { openMasStore };
