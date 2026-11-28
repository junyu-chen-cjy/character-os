"use strict";

const fs = require("node:fs");
const { randomUUID } = require("node:crypto");
const { atomicWriteJson } = require("../quota-credential-store");
const { readCodexTurns } = require("./codex-adapter");
const { readAntigravityTurns } = require("./antigravity-turns");
const { CODEX_THREAD_ID_RE: uuid } = require("../codex-thread-id");

const terminal = new Set(["completed", "failed", "interrupted", "reply_observed"]);
const inFlightStages = new Set(["dispatching", "locating", "switching_model"]);
const readers = { codex: readCodexTurns, antigravity: readAntigravityTurns };
function createDelegatedTasks({ file, now = Date.now, readTurns = readers } = {}) {
  let tasks;
  let refreshing;
  function load() {
    if (tasks) return tasks;
    try {
      const data = file ? JSON.parse(fs.readFileSync(file, "utf8")) : [];
      if (!Array.isArray(data) || data.some(t => !t?.taskId || !readTurns[t.client])) throw new Error("Invalid task ledger.");
      tasks = data;
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
      tasks = [];
    }
    return tasks;
  }
  function save(next) {
    if (file) atomicWriteJson(file, next);
    tasks = next;
  }
  function update(taskId, fields) {
    const rows = load();
    const i = rows.findIndex(t => t.taskId === taskId);
    if (i < 0 || Object.entries(fields).every(([k,v]) => rows[i][k] === v)) return;
    const next = rows.slice();
    next[i] = { ...rows[i], ...fields };
    save(next);
  }
  function begin(session, prompt, request, knownIds) {
    const rows = load();
    const taskSessionKey = session.isNewSession
      ? `${session.key}:${randomUUID().slice(0, 8)}`
      : session.key;
    if (!session.isNewSession && rows.some(t => t.sessionKey === taskSessionKey && !terminal.has(t.stage))) {
      throw new Error("This session already has an unresolved delegation. Check its result before sending again.");
    }
    const t = {
      taskId: randomUUID(), client: session.clientId, sessionKey: taskSessionKey,
      sessionId: session.rawSessionId || null, title: session.title, project: session.projectName,
      cwd: session.cwd, request, prompt, sentAt: now(), stage: "dispatching",
      priorIds: session.rawSessionId ? [] : knownIds, turnId: null, result: "", error: "",
    };
    save([...rows, t]);
    return t;
  }
  function list() {
    return load().slice().reverse().map(({ priorIds, prompt, request, result, ...meta }) => ({
      ...meta, hasResult: Boolean(result),
    }));
  }
  async function reconcileOne(task, sessions, newAntigravityIds) {
    const scoped = sessions.filter(s => s.clientId === task.client && s.kind === "desktop"
      && (!task.cwd || !s.cwd || s.cwd === task.cwd)
      && (!task.project || !s.projectName || s.projectName === task.project));
    const candidates = task.sessionId ? [task.sessionId] : [
      ...scoped.filter(s => s.updatedAt >= task.sentAt - 1000).map(s => s.rawSessionId),
      ...(task.client === "antigravity" ? newAntigravityIds.filter(s => s.updatedAt >= task.sentAt).map(s => s.id) : []),
    ].filter(id => !task.priorIds.includes(id));
    const matches = [];
    for (const id of [...new Set(candidates)].filter(id => uuid.test(id)).slice(0, 5)) {
      let turns;
      try { turns = await readTurns[task.client](id, 4); } catch { continue; }
      for (const turn of turns) {
        const matched = task.turnId ? turn.turnId === task.turnId : (
          turn.startedAt >= task.sentAt - 999 && turn.startedAt < task.sentAt + 5 * 60_000
          && turn.prompt.trim() === task.prompt.trim()
        );
        if (matched) matches.push({ id, turn });
      }
    }
    if (matches.length !== 1) return;
    const { id, turn } = matches[0];
    const live = scoped.find(s => s.rawSessionId === id);
    let stage = terminal.has(turn.status) ? turn.status : "started";
    if (live?.status === "awaiting_approval" && stage === "started" && live.updatedAt >= turn.startedAt) {
      stage = "awaiting_approval";
    }
    if (task.client === "antigravity" && live?.lastEvent === "Stop"
        && live.updatedAt >= turn.startedAt && stage === "reply_observed") stage = "completed";
    update(task.taskId, { sessionId: id, sessionKey: live?.key || `${task.client}:${id}`,
      title: live?.title || task.title, turnId: turn.turnId, stage,
      result: turn.answer, error: stage === "failed" ? "Client reported turn failure." : "" });
  }
  function refresh(sessions, recent = []) {
    if (refreshing) return refreshing;
    refreshing = (async () => {
      for (const t of load().filter(t => (!inFlightStages.has(t.stage) || now() - t.sentAt > 35_000) && !terminal.has(t.stage))) {
        await reconcileOne(t, sessions, recent);
      }
    })().finally(() => { refreshing = null; });
    return refreshing;
  }
  return { begin, update, list, refresh, get: id => load().find(t => t.taskId === id) };
}

module.exports = { createDelegatedTasks };
