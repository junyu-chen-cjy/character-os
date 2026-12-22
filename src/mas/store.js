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
    CREATE TABLE IF NOT EXISTS mas_outputs (
      id TEXT PRIMARY KEY, run_id TEXT NOT NULL, task_id TEXT NOT NULL,
      content TEXT NOT NULL, size INTEGER NOT NULL, created_at INTEGER NOT NULL
    );
  `);
  const writeOutput = db.prepare("INSERT OR REPLACE INTO mas_outputs VALUES (?, ?, ?, ?, ?, ?)");
  const getOutput = db.prepare("SELECT content FROM mas_outputs WHERE id = ?");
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
  // A Studio admission is synchronous after planning. Existing scheduler,
  // runtime and version writes share this SQLite connection. Never hold the
  // transaction across an await or dispatch a model before it commits.
  let afterCommit=null;
  function atomic(fn){
    if(afterCommit)throw Error("NESTED_ADMISSION");
    db.exec("BEGIN IMMEDIATE");
    const jobs=[];
    afterCommit=jobs;
    let result;
    try{
      result=fn();
      if(result?.then)throw Error("ASYNC_ADMISSION");
      db.exec("COMMIT");
    }catch(error){db.exec("ROLLBACK");throw error;}
    finally{afterCommit=null;}
    for(const job of jobs)job();
    return result;
  }
  function beginWrite(){db.exec(afterCommit?"SAVEPOINT studio_write":"BEGIN IMMEDIATE");}
  function endWrite(ok){
    if(!afterCommit)return db.exec(ok?"COMMIT":"ROLLBACK");
    if(!ok)db.exec("ROLLBACK TO studio_write");
    db.exec("RELEASE studio_write");
  }
  function defer(job){
    if(!afterCommit)return false;
    afterCommit.push(job);
    return true;
  }
  function save(project, kind, id, expected, value) {
    beginWrite();
    try {
      const current = latest.get(project, kind, id);
      if ((current?.version ?? 0) !== expected || current?.payload === null || (!value && !current)) {
        throw Object.assign(new Error("VERSION_CONFLICT"), { code: "VERSION_CONFLICT" });
      }
      append.run(project, kind, id, expected + 1, value ? JSON.stringify(value) : null);
      endWrite(true);
      return value;
    } catch (error) {
      endWrite(false);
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
    beginWrite();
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
      endWrite(true);
      if (events.length && listeners.has(id)) {
        const cursor = run.sequence;
        const notify=()=>{
          for (const listener of listeners.get(id)||[]) queueMicrotask(() => {
            if (listeners.get(id)?.has(listener)) Promise.resolve().then(() => listener({ runId: id, cursor })).catch(() => {});
          });
        };
        if(!defer(notify))notify();
      }
      return result;
    } catch (error) {
      endWrite(false);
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
  // Project history in the UI is paged. Deletion must check *every* run,
  // under the same write lock as the project and listing revision checks.
  function deleteProject(space,p,listingVersion,checkRun) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const current=lookup(space,"project",p.id);
      if(current?.version!==p.version || (lookup(space,"project-listing",p.id)?.version||0)!==listingVersion)
        throw Object.assign(new Error("VERSION_CONFLICT"),{code:"VERSION_CONFLICT"});
      const scopes=[...new Set([p.root,p.id,...(Array.isArray(p.previousRoots)?p.previousRoots:[])].filter(Boolean))];
      const scope=p.root||p.id;
      const runMap=new Map();
      for(const s of scopes){
        for(const row of db.prepare("SELECT id, json_extract(snapshot,'$.caseId') AS caseId FROM mas_runs WHERE json_extract(snapshot,'$.projectId')=?").all(s)){
          if(!row.caseId || row.caseId.startsWith(p.id+":")) runMap.set(row.id,{id:row.id});
        }
      }
      const runs=[...runMap.values()];
      for(const {id} of runs)checkRun(get(id));
      // Planner requests use isolated design scopes. Only receipts owned
      // by this project identify those runs, never names or filesystem paths.
      const seenPlans=new Set();
      for(const s of scopes){
        const plans=db.prepare(`SELECT DISTINCT r.id,json_extract(r.snapshot,'$.projectId') AS scope
          FROM mas_architecture_versions v JOIN mas_runs r ON r.id=json_extract(v.payload,'$.attempt.runId')
          WHERE v.project_id=? AND v.kind='planner' AND json_extract(r.snapshot,'$.projectId') LIKE 'design:%'`).all(s);
        for(const plan of plans){
          if(seenPlans.has(plan.id))continue;
          seenPlans.add(plan.id);
          checkRun(get(plan.id),true);
          db.prepare("DELETE FROM mas_architecture_versions WHERE project_id=?").run(plan.scope);
          db.prepare("DELETE FROM mas_definitions WHERE project_id=?").run(plan.scope);
          runs.push(plan);
        }
      }
      // Older published blueprints referenced a project revision. Retain only
      // their reusable graph, outside the deleted project's history.
      for(const row of catalog.all(space,"portable")){
        const ref=lookup(space,"portable",row.id);
        if(ref?.project!==p.id)continue;
        const {id,roles,edges,design,allowed,defaults,sources}=lookup(space,"project",p.id,ref.revision);
        const jobs=design?.jobs.map(({role,parent,after})=>({role,parent,after}));
        append.run(space,"portable-graph",ref.id,1,JSON.stringify({id,roles,edges,allowed,defaults,sources,
          design:design && {jobs,criteria:design.criteria,supervision:design.supervision,delegations:design.delegations}}));
      }
      for(const {id} of runs){
        db.prepare("DELETE FROM mas_outputs WHERE run_id=?").run(id);
        db.prepare("DELETE FROM mas_native_sessions WHERE run_id=?").run(id);
        db.prepare("DELETE FROM mas_events WHERE run_id=?").run(id);
        db.prepare("DELETE FROM mas_runs WHERE id=?").run(id);
      }
      db.prepare("DELETE FROM mas_admission WHERE project=?").run(p.id);
      db.prepare("DELETE FROM mas_definitions WHERE project_id=?").run(scope);
      db.prepare("DELETE FROM mas_architecture_versions WHERE project_id IN (?,?)").run(scope,p.id);
      db.prepare("DELETE FROM mas_architecture_versions WHERE project_id=? AND kind IN ('project','project-listing') AND id=?").run(space,p.id);
      db.exec("COMMIT");
      for(const {id} of runs)listeners.delete(id);
      return runs.map(r=>r.id);
    }catch(error){db.exec("ROLLBACK");throw error;}
  }
  function saveOutput(runId, taskId, content) {
    const text = typeof content === "string" ? content : JSON.stringify(content ?? "");
    const id = require("node:crypto").randomUUID();
    writeOutput.run(id, String(runId), String(taskId), text, text.length, Date.now());
    return { id, size: text.length };
  }
  function readOutput(id) {
    if (!id) return null;
    const row = getOutput.get(String(id));
    return row ? row.content : null;
  }
  return { atomic, defer, deleteProject, scheduling, saveOutput, readOutput, history: project => history.all(project), get, transact, snapshot, claimSession, lookupSession, subscribe, definition, lookup, save,
    list: (project, kind) => catalog.all(project, kind).map(row => lookup(project, kind, row.id, row.version)).filter(Boolean),
    insertDefinition: (projectId, value) => insertDefinition.run(projectId, value.id, JSON.stringify(value)),
    close: () => { listeners.clear(); db.close(); } };
}

module.exports = { openMasStore };
