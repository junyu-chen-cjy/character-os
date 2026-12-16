"use strict";

const { find, fail, TERMINAL } = require("./domain");
const quota = new Set(["QUOTA_EXHAUSTED", "RATE_LIMITED", "QUOTA_UNAVAILABLE"]);
const network = new Set(["NETWORK_ERROR", "MODEL_PROVIDER_FAULT", "STREAM_INTERRUPTED", "CALL_TIMEOUT"]);
const unfinished = t => !["completed","blocked","failed"].includes(t.state);
const attempt = t => t?.program || t?.nativeTransport;
const unresolved = t => attempt(t)?.submittedAt != null && !attempt(t).receipt;
const uncertainTool = t => t.failure === "TOOL_OUTCOME_UNCERTAIN" ||
  t.harness?.toolExecutions.some(e => e.status === "dispatched" || e.status === "uncertain");

function scopeTasks(run, { agentId, taskId }) {
  if (taskId) {
    const first = find(run.graph.tasks, taskId);
    if (agentId && first.agentId !== agentId) fail("PERMISSION_SCOPE");
    const ids = new Set([taskId]);
    if (run.hybrid) {
      // An upstream hold may reach an aggregator; do not fan back out to its other children.
      for (let n=0; n!==ids.size;) {
        n=ids.size;
        for (const t of run.graph.tasks) if (ids.has(t.parentId)) ids.add(t.id);
      }
    }
    // Include dependents and child work, never unrelated peers.
    for (let size = 0; size !== ids.size;) {
      size = ids.size;
      for (const task of run.graph.tasks) {
        if (task.dependsOn.some(d => ids.has(d)) || ids.has(task.parentTaskId)) ids.add(task.id);
        if (ids.has(task.id)) for (const id of task.harness?.awaitedTaskIds || []) ids.add(id);
      }
    }
    return run.graph.tasks.filter(t => ids.has(t.id));
  }
  if (agentId) find(run.agents, agentId);
  return run.graph.tasks.filter(t => !agentId || agentId === t.agentId);
}

function freeze(run, at) {
  run.durable.frozenAt ??= Math.min(run.deadline, at);
}

function thaw(run, at) {
  const d = run.durable;
  if (d.frozenAt != null) run.deadline += Math.max(0, at - d.frozenAt);
  delete d.frozenAt;
  delete d.exit;
}

function held(task) {
  return !!(task.holds?.length || task.stop || task.waitReason);
}

// A user hold takes effect between operations. Never discard an issued tool's receipt.
function park(task, emit) {
  if (!held(task)) return false;
  task.claim = null;
  task.state = task.stop ? "blocked" : "pending";
  if (task.stop) task.failure = "CANCELLED";
  if (task.harness) {
    task.harness.status = task.stop ? "blocked" : "paused";
    task.harness.inFlightAttemptId = null;
    task.harness.inFlightRound = null;
  }
  emit("execution.boundary", { taskId: task.id, agentId: task.agentId, reason: task.waitReason || (task.stop ? "CANCELLED" : "USER_PAUSE") });
  return true;
}

function control(run, emit, at, action, target = {}) {
  if (!run.durable || TERMINAL.has(run.state) || !["pause","resume","cancel"].includes(action)) fail("INVALID_CONTROL");
  const key = target.taskId || target.agentId || "project";
  const tasks = scopeTasks(run, target).filter(unfinished).filter(t =>
    !target.automatic || (quota.has(t.waitReason) && !t.holds?.length && !t.stop));
  if (!tasks.length) fail("RUN_INACTIVE");
  const d = run.durable;
  if (action === "resume") {
    if (d.cancel || ((key !== "project" || target.automatic) && d.pause)) fail("INVALID_CONTROL");
    if (key !== "project" && !tasks.some(t => t.holds?.includes(key))) fail("INVALID_CONTROL");
    if (key === "project") d.pause = false;
    thaw(run, at);
    delete d.error;
    d.recovering = true;
    run.state = "running";
  } else if (key === "project") {
    if (action === "cancel") d.cancel = true;
    else d.pause = true;
  }
  for (const task of tasks) {
    if (action === "resume") {
      if (task.stop) continue;
      task.holds = (task.holds || []).filter(id => id !== key);
      if (!task.holds.length && !target.rearm && (!run.hybrid || network.has(task.waitReason))) delete task.waitReason;
    } else if (action === "pause") {
      task.holds = [...new Set([...(task.holds || []), key])];
    } else {
      task.stop = true;
      if ((task.harness || run.hybrid && !unresolved(task)) && task.state !== "running" && !uncertainTool(task)) park(task, emit);
    }
  }
  emit("execution." + action, { scope: key, tasks: tasks.map(t => t.id) });
}

// A transient preflight failure on thread/resume is before the submission
// fence. Restore only an independently receipted, unfinished previous turn.
function owner(run) {
  return run.durable?.ownerTask ? find(run.graph.tasks, run.durable.ownerTask) : run.graph.tasks[0];
}

function retryablePreflight(run) {
  const t = run.graph.tasks[0], p = t.program, prior = t.previousAttempts?.at(-1)?.receipt;
  return !!(run.durable && !run.durable.cancel && run.recipe === "guidance" && run.state === "failed" &&
    run.graph.tasks.length === 1 && t.continuation && prior?.turnId === t.continuation &&
    prior.sessionId === t.native.sessionId && (prior.stage === "interrupted" || quota.has(prior.resourceCode)) &&
    !p?.submittedAt && !p?.receipt && !t.native.turnId && run.failure === p?.preflightFailure &&
    /^(RPC_.*_-32603|RPC_TIMEOUT|PROVIDER_EXIT|SUPERVISION_TIMEOUT)$/.test(run.failure));
}

function summary(run, busy = false) {
  if (!run?.durable) return null;
  const d = run.durable, tasks = run.graph.tasks, native = run.durable.ownerTask ? (attempt(owner(run)) ? owner(run) : null) : tasks.find(unresolved) || tasks.find(attempt);
  const open = tasks.filter(unfinished);
  const pending = tasks.some(unresolved);
  const external = pending ? attempt(native)?.liveObserved ? "external-running" : "external-unknown"
    : attempt(native)?.receipt ? "external-stopped" : null;
  const waiting = open.find(t => quota.has(t.waitReason)) || open.find(t => t.waitReason);
  const stopping = open.some(t => (t.stop || t.holds?.length) && (unresolved(t) || t.state === "running"));
  const uncertain = tasks.some(uncertainTool) && !busy;
  const state = pending && (d.cancel || d.pause) ? "stop-requested"
    : pending ? external : uncertain ? "tool-unknown" : TERMINAL.has(run.state) ? run.state
    : stopping && busy ? "stop-requested" : d.pause ? "user-paused"
    : d.exit ? d.exit : d.recovering && busy ? "recovering"
    : waiting && quota.has(waiting.waitReason) ? "waiting"
    : waiting && network.has(waiting.waitReason) ? "network-interrupted"
    : run.hybrid && !waiting ? open.some(t=>t.holds?.length) ? "partial-pause"
      : open.some(t=>t.state==="running") ? "running" : open.some(t=>t.state==="awaiting-approval") ? "intervention"
      : open.some(t=>t.branch.reason) ? "waiting" : run.state
    : waiting || attempt(native)?.receipt ? "external-stopped" : open.some(t => t.holds?.length) ? "partial-pause"
    : !busy && open.some(t => t.state === "awaiting-approval") ? "intervention" : run.state;
  return { state, retryable: retryablePreflight(run), savedAt: d.savedAt, lastEvent: d.lastEvent, recovery: d.recovery, external, exit:d.exit,
    reason: d.error || waiting?.waitReason || native?.native.reason || run.failure, stopping, uncertain,
    paused: !!d.pause, cancelled: !!d.cancel, pending, sessionId: native?.native.sessionId, turnId: native?.native.turnId,
    completed: tasks.filter(t => t.state === "completed").length, total: tasks.length,
    scopes: open.map(t => ({taskId:t.id, agentId:t.agentId, holds:t.holds || [], stop:!!t.stop, round:t.harness?.round})) };
}

module.exports = { attempt, owner, retryablePreflight, scopeTasks, quota, network, unfinished, uncertainTool, unresolved, freeze, thaw, held, park, control, summary };
