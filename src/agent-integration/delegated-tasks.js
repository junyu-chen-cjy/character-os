"use strict";

const fs = require("node:fs");
const { randomUUID } = require("node:crypto");
const { atomicWriteJson } = require("../quota-credential-store");
const { readCodexTurns } = require("./codex-adapter");
const { readAntigravityTurns } = require("./antigravity-turns");
const { CODEX_THREAD_ID_RE: uuid } = require("../codex-thread-id");
const { digest, targetScope, handoffScope, buildHandoffMessage } = require("./dispatch-authorization");

const terminal = new Set(["completed", "failed", "interrupted", "quota_exhausted", "cancelled"]);
const inFlightStages = new Set(["dispatching", "locating", "switching_model"]);
const readers = { codex: readCodexTurns, antigravity: readAntigravityTurns };
function createDelegatedTasks({ file, now = Date.now, readTurns = readers, onChange = () => {}, requireAuthorization = false } = {}) {
  let tasks;
  let refreshing;
  const handoffAborts = new Map();
  function load() {
    if (tasks) return tasks;
    try {
      const data = file ? JSON.parse(fs.readFileSync(file, "utf8")) : [];
      if (!Array.isArray(data) || data.some(t => !t?.taskId || !(readTurns[t.client] || ["runtime", "runtime-settings", "decision", "approval"].includes(t.kind)))) throw new Error("Invalid task ledger.");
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
  function get(id) {
    return load().find(t => t.taskId === id);
  }
  function append(task) {
    save([...load(), task]);
    onChange(task);
    return task;
  }
  const getApproval = planId => typeof planId === "string" && get(`approval:${planId}`);
  function recordPlanDecision(event) {
    if (getApproval(event.planId)) return null;
    return append({ ...event, kind: "approval", taskId: `approval:${event.planId}`, consumed: {} });
  }
  function runtimeSettings(fields) {
    const id = "character-runtime-settings";
    if (fields) {
      if (get(id)) update(id, fields);
      else append({ kind: "runtime-settings", taskId: id, ...fields });
    }
    return get(id) || {};
  }
  function update(taskId, fields) {
    const rows = load();
    const i = rows.findIndex(t => t.taskId === taskId);
    if (i < 0 || Object.entries(fields).every(([k,v]) => rows[i][k] === v)) return;
    const next = rows.slice();
    next[i] = { ...rows[i], ...fields };
    save(next);
    onChange(next[i], rows[i]);
  }
  async function captureBaseline(session) {
    if (!uuid.test(session.rawSessionId || "")) return [];
    const turns = await readTurns[session.clientId](session.rawSessionId, 12);
    return turns.map(turn => turn.turnId);
  }
  async function captureWatch(session) {
    if (!uuid.test(session.rawSessionId || "") || !Object.hasOwn(readTurns, session.clientId)) {
      throw new Error("A verified native conversation ID is required.");
    }
    const turns = await readTurns[session.clientId](session.rawSessionId, 12);
    const active = session.status === "running" || session.status === "awaiting_approval" ? turns[0] : null;
    const turnId = active && ["inProgress", "unknown"].includes(active.status) ? active.turnId : null;
    return { turnId, priorTurnIds: turns.map(turn => turn.turnId) };
  }
  const isPending = task => !terminal.has(task.stage);
  const hasPendingHandoff = task => task.stage === "completed" && task.handoff && (task.result || task.handoff.decisionId) && !task.handoffStatus;
  function stop(taskId) {
    const task = load().find(t => t.taskId === taskId);
    if (!task || task.kind || (!isPending(task) && !hasPendingHandoff(task) && task.handoffStatus !== "dispatching") || task.supervisionStoppedAt != null) return false;
    update(taskId, { supervisionStoppedAt: now() });
    handoffAborts.get(taskId)?.abort();
    return true;
  }
  function watchHandoffAbort(taskId) {
    const controller = new AbortController();
    if (get(taskId)?.supervisionStoppedAt != null) controller.abort();
    handoffAborts.set(taskId, controller);
    return { signal: controller.signal, release: () => handoffAborts.delete(taskId) };
  }

  function recoverInterruptedDispatches() {
    const rows = load();
    const next = rows.map(row => {
      if (row.kind || (!inFlightStages.has(row.stage) && row.handoffStatus !== "dispatching")) return row;
      return { ...row,
        ...(inFlightStages.has(row.stage) ? { stage: "unconfirmed", error: "Interrupted after claiming dispatch. Inspect the native conversation before any new approval." } : {}),
        ...(row.handoffStatus === "dispatching" ? { handoffStatus: "unconfirmed", handoffError: "Interrupted after claiming continuation. No automatic retry." } : {}),
      };
    });
    if (next.some((row, i) => row !== rows[i])) save(next);
  }
  function begin(session, prompt, request, knownIds, details = {}, dispatch) {
    const rows = load();
    const taskSessionKey = session.isNewSession
      ? `${session.key}:${randomUUID().slice(0, 8)}`
      : session.key;
    if (!session.isNewSession && rows.some(t => t.sessionKey === taskSessionKey && isPending(t)
        && !(t.stage === "reply_observed" && t.supervisionStoppedAt != null))) {
      throw new Error("This session already has an unresolved delegation. Check its result before sending again.");
    }
    const at = now();
    let approval;
    let slot;
    let dispatchReceipt;
    if (requireAuthorization) {
      approval = getApproval(details.chatOrigin?.planId);
      slot = details.parentTaskId ? "continuation" : "initial";
      const operation = approval?.operations?.[slot];
      const invalid = () => { throw new Error("No current, unused approval matches the exact dispatch and data scope."); };
      if (approval?.decision !== "approved" || !operation || approval.consumed?.[slot] || approval.expiresAt <= at
          || approval.sessionId !== details.chatOrigin.sessionId || approval.branchId !== details.chatOrigin.branchId
          || approval.userMessageId !== details.chatOrigin.userMessageId || approval.approvedVersion !== details.chatOrigin.approvedVersion
          || operation.target.client !== session.clientId || operation.target.sessionKey !== session.key
          || operation.target.cwd && operation.target.cwd !== session.cwd
          || digest(operation.target) !== digest(targetScope(dispatch || {}))) invalid();
      if (slot === "initial") {
        if (operation.instructionHash !== digest(prompt)) invalid();
      } else {
        const parent = get(details.parentTaskId);
        if (!parent?.handoff || parent.handoffStatus !== "dispatching" || parent.stage !== "completed" || parent.client !== "codex"
            || !parent.result || !parent.turnId || parent.supervisionStoppedAt != null || parent.watchPaused
            || parent.handoffExpiresAt <= at || runtimeSettings().globalPaused
            || (operation.sourceTaskId ? operation.sourceTaskId !== parent.taskId : approval.consumed?.initial?.taskId !== parent.taskId)
            || (operation.reportContains && !parent.result.includes(operation.reportContains))
            || digest(operation) !== digest(handoffScope(parent.handoff, operation.sourceTaskId))
            || prompt !== buildHandoffMessage(parent, dispatch?.checkpoint)) invalid();
      }
      dispatchReceipt = { approvalId: approval.taskId, planId: approval.planId, planVersion: approval.approvedVersion,
        source: slot === "continuation" ? "approved_continuation" : approval.source, approvedAt: approval.at,
        claimedAt: at, slot, data: operation.data };
    }
    const t = {
      ...details,
      ...(dispatchReceipt ? { dispatchReceipt } : {}),
      ...(details.handoff ? { handoffExpiresAt: approval?.expiresAt ?? at + 24 * 60 * 60_000 } : {}),
      taskId: randomUUID(), client: session.clientId, sessionKey: taskSessionKey,
      sessionId: session.rawSessionId || null, title: session.title, project: session.projectName,
      cwd: session.cwd, request, prompt, sentAt: now(), stage: "dispatching",
      priorIds: session.rawSessionId ? [] : knownIds, turnId: null, result: "", error: "",
    };
    const claimed = approval ? rows.map(row => row === approval ? { ...row,
      consumed: { ...row.consumed, [slot]: { taskId: t.taskId, at, messageHash: digest(prompt) } } } : row) : rows;
    save([...claimed, t]);
    return t;
  }
  function list() {
    return load().filter(t => !t.kind || t.kind === "runtime").reverse().map(({ priorIds, priorTurnIds, prompt, request, result, authorization, handoff, chatOrigin, history, action, condition, experienceFeedback, observedExecution, ...meta }) => ({
      ...meta, hasResult: Boolean(result),
      ...(condition ? { condition } : {}),
      ...(action ? { actionType: action.type } : {}),
      supervisionActive: meta.kind !== "runtime" && !meta.watchPaused && (!meta.watchOnly || authorization.expiresAt > now()) && meta.supervisionStoppedAt == null
        && (isPending(meta) || hasPendingHandoff({ ...meta, handoff, result }) || meta.handoffStatus === "dispatching"),
    }));
  }
  async function reconcileOne(task, sessions, newAntigravityIds, signal) {
    const scoped = sessions.filter(s => s.clientId === task.client && s.kind === "desktop"
      && (!task.cwd || s.cwd === task.cwd)
      && (!task.project || s.projectName === task.project));
    const candidates = task.sessionId ? [task.sessionId] : [
      ...scoped.filter(s => s.updatedAt >= task.sentAt - 1000).map(s => s.rawSessionId),
      ...(task.client === "antigravity" ? newAntigravityIds.filter(s => s.updatedAt >= task.sentAt).map(s => s.id) : []),
    ].filter(id => !task.priorIds.includes(id));
    const matches = [];
    for (const id of [...new Set(candidates)].filter(id => uuid.test(id))) {
      if (signal.aborted) return;
      let turns;
      try { turns = await readTurns[task.client](id, 12, ...(task.client === "codex" ? [{ observeExecution: true }] : [])); } catch { continue; }
      if (signal.aborted) return;
      for (const [index, turn] of turns.entries()) {
        const matched = task.turnId ? turn.turnId === task.turnId : (
          typeof turn.turnId === "string" && turn.turnId.length > 0
          && !task.priorTurnIds?.includes(turn.turnId)
          && turn.startedAt >= (task.client === "codex" && task.priorTurnIds
            ? Math.floor(task.sentAt / 1000) * 1000 : task.sentAt)
          && (task.watchOnly || turn.prompt.trim() === task.prompt.trim())
        );
        if (matched) matches.push({ id, turn, latest: index === 0 });
      }
    }
    if (matches.length !== 1) return;
    const current = load().find(t => t.taskId === task.taskId);
    if (!current || current.supervisionStoppedAt != null || current.watchPaused || !isPending(current)
        || (current.watchOnly && current.authorization.expiresAt <= now())) return;
    const { id, turn, latest } = matches[0];
    const live = scoped.find(s => s.rawSessionId === id);
    let stage = terminal.has(turn.status) || ["reply_observed", "unknown"].includes(turn.status) ? turn.status : "started";
    if (latest && live?.status === "awaiting_approval" && ["started", "unknown"].includes(stage) && live.updatedAt >= turn.startedAt) {
      stage = "awaiting_approval";
    }
    const observedExecution = {
      model: turn.modelAmbiguous ? null : turn.model || current.observedExecution?.model || null,
      modelSource: turn.modelAmbiguous ? null : turn.model ? "native_turn" : current.observedExecution?.modelSource || null,
      effort: turn.effort || current.observedExecution?.effort || null,
      startedAt: Number.isFinite(turn.startedAt) ? turn.startedAt : null,
      completedAt: Number.isFinite(turn.completedAt) ? turn.completedAt : null,
      usage: turn.usage || null,
    };
    update(task.taskId, { sessionId: id, sessionKey: live?.key || `${task.client}:${id}`,
      title: live?.title || task.title, turnId: turn.turnId, stage, result: turn.answer || current.result,
      ...(JSON.stringify(observedExecution) !== JSON.stringify(current.observedExecution) ? { observedExecution } : {}),
      ...(current.handoff && ["failed", "interrupted", "quota_exhausted"].includes(stage)
        ? { handoffStatus: "paused", handoffError: "The first task did not complete." } : {}),
      error: turn.error || (stage === "failed" ? "Client reported turn failure." : "") });
  }
  function refresh(sessions, recent = [], { since = -Infinity, signal } = {}) {
    if (refreshing) return refreshing;
    refreshing = (async () => {
      const queue = pending({ since }).filter(t => isPending(t) && (!inFlightStages.has(t.stage) || now() - t.sentAt > 35_000));
      await Promise.all(Array.from({ length: Math.min(queue.length, 3) }, async () => {
        while (queue.length && !signal?.aborted) {
          const task = queue.shift();
          const timeout = AbortSignal.timeout(15000);
          const readSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
          let abort;
          const bounded = new Promise(resolve => {
            abort = resolve;
            readSignal.addEventListener("abort", abort, { once: true });
          });
          try { await Promise.race([reconcileOne(task, sessions, recent, readSignal), bounded]); }
          catch { /* Other sessions retain their independent observation budget. */ }
          finally { readSignal.removeEventListener("abort", abort); }
        }
      }));
    })().finally(() => { refreshing = null; });
    return refreshing;
  }
  function pending({ since = -Infinity } = {}) {
    const recent = task => task.watchOnly ? task.authorization.expiresAt > now()
      : task.sentAt >= since || (task.handoff?.decisionId && !task.handoffStatus && task.handoffExpiresAt > now());
    return load().filter(task => !task.kind && !task.watchPaused && recent(task)
      && (isPending(task) || hasPendingHandoff(task)) && task.supervisionStoppedAt == null)
      .sort((a, b) => b.sentAt - a.sentAt);
  }
  function claimHandoff(taskId) {
    const task = load().find(t => t.taskId === taskId);
    if (!task || task.supervisionStoppedAt != null || task.watchPaused || (task.handoffExpiresAt && task.handoffExpiresAt <= now()) || !hasPendingHandoff(task) || !task.result) return null;
    update(taskId, { handoffStatus: "dispatching" });
    return task;
  }
  function attachHandoff(id, handoff, expiresAt) {
    const task = get(id);
    const replaceRevoked = task?.handoff?.decisionId && task.handoffStatus === "revoked" && !task.nextTaskId;
    if (!task || !task.client || task.kind || (task.handoff && !replaceRevoked) || task.supervisionStoppedAt != null
        || task.watchPaused || (terminal.has(task.stage) && task.stage !== "completed") || expiresAt <= now()) return false;
    update(id, { handoff, handoffExpiresAt: expiresAt, handoffStatus: "", handoffError: "", nextTaskId: null });
    return true;
  }
  function revokeHandoff(id, decisionId) {
    const task = get(id);
    if (!decisionId || task?.handoff?.decisionId !== decisionId || (task.handoffStatus && task.handoffStatus !== "paused") || task.nextTaskId) return false;
    update(id, { handoffStatus: "revoked", handoffError: "Authorization revoked." });
    return true;
  }
  const listDecisions = () => load().filter(t => t.kind === "decision").reverse();
  return { begin, captureBaseline, captureWatch, update, list, refresh, pending, stop, claimHandoff, attachHandoff,
    revokeHandoff, listDecisions, get, append, runtimeSettings, getApproval, recordPlanDecision, requireAuthorization,
    watchHandoffAbort, recoverInterruptedDispatches };
}

module.exports = { createDelegatedTasks };
