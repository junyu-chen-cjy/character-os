"use strict";

const fs = require("node:fs");
const { randomUUID } = require("node:crypto");
const { atomicWriteJson } = require("../quota-credential-store");
const { readCodexTurns } = require("./codex-adapter");
const { readAntigravityTurns } = require("./antigravity-turns");
const { CODEX_THREAD_ID_RE: uuid } = require("../codex-thread-id");

const terminal = new Set(["completed", "failed", "interrupted", "quota_exhausted"]);
const inFlightStages = new Set(["dispatching", "locating", "switching_model"]);
const readers = { codex: readCodexTurns, antigravity: readAntigravityTurns };
function createDelegatedTasks({ file, now = Date.now, readTurns = readers, onChange = () => {} } = {}) {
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
    onChange(next[i]);
  }
  async function captureBaseline(session) {
    if (!uuid.test(session.rawSessionId || "")) return [];
    const turns = await readTurns[session.clientId](session.rawSessionId, 12);
    return turns.map(turn => turn.turnId);
  }
  const isPending = task => !terminal.has(task.stage);
  const hasPendingHandoff = task => task.stage === "completed" && task.result && task.handoff && !task.handoffStatus;
  function stop(taskId) {
    const task = load().find(t => t.taskId === taskId);
    if (!task || (!isPending(task) && !hasPendingHandoff(task)) || task.supervisionStoppedAt != null) return false;
    update(taskId, { supervisionStoppedAt: now() });
    return true;
  }
  function begin(session, prompt, request, knownIds, details = {}) {
    const rows = load();
    const taskSessionKey = session.isNewSession
      ? `${session.key}:${randomUUID().slice(0, 8)}`
      : session.key;
    if (!session.isNewSession && rows.some(t => t.sessionKey === taskSessionKey && isPending(t))) {
      throw new Error("This session already has an unresolved delegation. Check its result before sending again.");
    }
    const t = {
      ...details,
      taskId: randomUUID(), client: session.clientId, sessionKey: taskSessionKey,
      sessionId: session.rawSessionId || null, title: session.title, project: session.projectName,
      cwd: session.cwd, request, prompt, sentAt: now(), stage: "dispatching",
      priorIds: session.rawSessionId ? [] : knownIds, turnId: null, result: "", error: "",
    };
    save([...rows, t]);
    return t;
  }
  function list() {
    return load().slice().reverse().map(({ priorIds, priorTurnIds, prompt, request, result, authorization, handoff, chatOrigin, ...meta }) => ({
      ...meta, hasResult: Boolean(result),
      supervisionActive: meta.supervisionStoppedAt == null
        && (isPending(meta) || hasPendingHandoff({ ...meta, handoff, result })),
    }));
  }
  async function reconcileOne(task, sessions, newAntigravityIds) {
    const scoped = sessions.filter(s => s.clientId === task.client && s.kind === "desktop"
      && (!task.cwd || s.cwd === task.cwd)
      && (!task.project || s.projectName === task.project));
    const candidates = task.sessionId ? [task.sessionId] : [
      ...scoped.filter(s => s.updatedAt >= task.sentAt - 1000).map(s => s.rawSessionId),
      ...(task.client === "antigravity" ? newAntigravityIds.filter(s => s.updatedAt >= task.sentAt).map(s => s.id) : []),
    ].filter(id => !task.priorIds.includes(id));
    const matches = [];
    for (const id of [...new Set(candidates)].filter(id => uuid.test(id))) {
      let turns;
      try { turns = await readTurns[task.client](id, 12); } catch { continue; }
      for (const [index, turn] of turns.entries()) {
        const matched = task.turnId ? turn.turnId === task.turnId : (
          typeof turn.turnId === "string" && turn.turnId.length > 0
          && !task.priorTurnIds?.includes(turn.turnId)
          && turn.startedAt >= (task.client === "codex" && task.priorTurnIds
            ? Math.floor(task.sentAt / 1000) * 1000 : task.sentAt)
          && turn.prompt.trim() === task.prompt.trim()
        );
        if (matched) matches.push({ id, turn, latest: index === 0 });
      }
    }
    if (matches.length !== 1) return;
    const current = load().find(t => t.taskId === task.taskId);
    if (!current || current.supervisionStoppedAt != null || !isPending(current)) return;
    const { id, turn, latest } = matches[0];
    const live = scoped.find(s => s.rawSessionId === id);
    let stage = terminal.has(turn.status) || ["reply_observed", "unknown"].includes(turn.status) ? turn.status : "started";
    if (latest && live?.status === "awaiting_approval" && ["started", "unknown"].includes(stage) && live.updatedAt >= turn.startedAt) {
      stage = "awaiting_approval";
    }
    if (latest && task.client === "antigravity" && live?.lastEvent === "Stop"
        && live.updatedAt >= (turn.answerAt || turn.startedAt) && stage === "reply_observed") stage = "completed";
    update(task.taskId, { sessionId: id, sessionKey: live?.key || `${task.client}:${id}`,
      title: live?.title || task.title, turnId: turn.turnId, stage,
      result: turn.answer || current.result,
      ...(current.handoff && ["failed", "interrupted", "quota_exhausted"].includes(stage)
        ? { handoffStatus: "paused", handoffError: "The first task did not complete." } : {}),
      error: turn.error || (stage === "failed" ? "Client reported turn failure." : "") });
  }
  function refresh(sessions, recent = [], { since = -Infinity } = {}) {
    if (refreshing) return refreshing;
    refreshing = (async () => {
      for (const t of pending({ since }).filter(t => isPending(t) && (!inFlightStages.has(t.stage) || now() - t.sentAt > 35_000))) {
        await reconcileOne(t, sessions, recent);
      }
    })().finally(() => { refreshing = null; });
    return refreshing;
  }
  function pending({ since = -Infinity } = {}) {
    return load().filter(t => t.sentAt >= since && (isPending(t) || hasPendingHandoff(t)) && t.supervisionStoppedAt == null)
      .sort((a, b) => b.sentAt - a.sentAt);
  }
  function claimHandoff(taskId) {
    const task = load().find(t => t.taskId === taskId);
    if (!task || !hasPendingHandoff(task) || task.supervisionStoppedAt != null || !task.result) return null;
    update(taskId, { handoffStatus: "dispatching" });
    return task;
  }
  return { begin, captureBaseline, update, list, refresh, pending, stop, claimHandoff, get: id => load().find(t => t.taskId === id) };
}

module.exports = { createDelegatedTasks };
