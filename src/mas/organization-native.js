"use strict";

const { randomUUID } = require("node:crypto");
const { fail } = require("./domain");
const { digest, goalApprovalMatches, quoteReport } = require("../agent-integration/dispatch-authorization");
const { observeProject, withinProjectScope } = require("../agent-integration/goal-evidence");
const { sameProject } = require("../agent-integration/task-deliverables");

const { observeCodexActivity } = require("../agent-integration/native-observations");

const activeGoal = new Set(["waiting", "running"]);
const failures = new Set(["failed", "interrupted", "quota_exhausted", "cancelled", "blocked"]);
const temporary = new Set(["session_unavailable", "project_in_use", "quota_exhausted"]);

function createOrganizationNativeDriver({ runtime, store, registry, getQuota, observe = observeProject, activity = observeCodexActivity, now = Date.now }) {
  const moving = new Set();

  async function prepare(runId, { chat, sessionId, sessionKeys, shareReport = false, signal }) {
    const run = runtime.organizationScope(runId);
    if (!run.nativeClients.length || !Array.isArray(sessionKeys) || !sessionKeys.length || sessionKeys.length > 4
      || sessionKeys.some(key => typeof key !== "string" || key.length > 240
        || !run.nativeClients.some(client => key.startsWith(`${client}:`)))) fail("ORGANIZATION_TARGETS_REQUIRED");
    if (run.nativeBindings?.length && (!shareReport || run.nativeBindings.some(b => !sessionKeys.includes(b.sessionKey))
        || sessionKeys.some(key => !run.nativeBindings.some(b => b.sessionKey === key)))) fail("NATIVE_BINDING_MISMATCH");
    const existing = store.listGoals().find(goal => goal.scope?.organization?.runId === runId);
    if (existing) fail("ORGANIZATION_ALREADY_AUTHORIZED");
    return chat.prepareCorePlan({
      sessionId, toolName: "prepare_autonomous_goal", text: run.objective,
      args: { project: run.projectId, success: run.criteria.join(" ").slice(0, 500), write_paths: run.writePaths,
        verify_paths: run.verifyPaths, share_report: shareReport, max_delegations: Math.min(6, 2 + run.maxRevisions * 2),
        max_reworks: run.maxRevisions, max_minutes: Math.ceil(run.budget.durationMs / 60_000), wake_codex: true, local_checks: true },
      approvalDeadline: run.deadline, organizationBinding: { runId, modelIdentity: run.model.identity, modelCalls: run.budget.calls,
        modelCost: run.budget.cost, deadline: run.deadline, sessionKeys: [...new Set(sessionKeys)], nativeBindings: run.nativeBindings }, signal,
    });
  }

  function currentGoal(run, goalId) {
    const goal = store.get(goalId);
    if (goal?.kind !== "goal" || goal.scope.organization?.runId !== run.id || goal.scope.organization.modelIdentity !== run.model.identity
      || !sameProject(goal.scope.cwd, run.projectId)
      || digest(goal.scope.writePaths) !== digest(run.writePaths) || digest(goal.scope.verifyPaths) !== digest(run.verifyPaths)) {
      fail("ORGANIZATION_AUTHORIZATION_MISMATCH");
    }
    return goal;
  }

  function authorized(run, goal) {
    return run.state === "running" && now() < Math.min(run.deadline, goal.deadline)
      && activeGoal.has(goal.stage) && !store.runtimeSettings().globalPaused
      && goalApprovalMatches(store.getApproval(goal.chatOrigin.planId), goal.chatOrigin, goal.scope, now());
  }

  function receiptFor(task) {
    const observed = task.observedExecution ?? {};
    return { taskId: task.taskId, sessionId: task.sessionId, turnId: task.turnId, transport: task.deliveryTransport,
      observed: { quota: task.preflight ? { pool: task.preflight.quotaPool, state: task.preflight.quotaState, at: task.preflight.at } : null,
        model: observed.model ?? null, effort: observed.effort ?? null, usage: observed.usage ?? null,
        startedAt: observed.startedAt ?? null, endedAt: observed.completedAt ?? null,
        completion: task.nativeEvidence?.completion ?? "unverified" } };
  }

  async function inspect(run, goal, signal) {
    const action = goal.action;
    const native = action?.taskId && store.get(action.taskId);
    if (!native || action.settled) return false;
    if (native.organizationRunId !== run.id || native.organizationTaskId !== action.organizationTaskId
        || native.goalId !== goal.taskId || native.goalStep !== action.number || native.client !== action.target.client
        || native.sessionKey !== action.target.sessionKey || !sameProject(native.cwd, goal.scope.cwd)
        || store.getApproval(goal.chatOrigin.planId)?.consumed?.[`goal:${action.number}`]?.taskId !== native.taskId) {
      fail("NATIVE_RECEIPT_MISMATCH");
    }
    const observed = receiptFor(native);
    if (action.message && action.messageHash) observed.dispatch = { instruction: action.message, hash: action.messageHash };
    if (!failures.has(native.stage) && native.stage !== "completed") {
      runtime.observeNative(run.id, action.organizationTaskId, { ...observed, stage: native.stage,
        reason: native.supervisionStoppedAt ? "SUPERVISION_STOPPED" : null });
      return true;
    }
    if (run.state === "paused" || (run.state === "running" && goal.stage === "paused")) {
      runtime.observeNative(run.id, action.organizationTaskId, { ...observed, stage: "paused",
        reason: "NATIVE_TERMINAL_AWAITING_RESUME" });
      return true;
    }
    let reason = null;
    let artifacts = [];
    let body = null;
    if (failures.has(native.stage)) {
      reason = `NATIVE_${native.stage.toUpperCase()}`;
    } else if (native.nativeEvidence?.accepted !== true || observed.observed.completion !== "completed"
        || native.nativeEvidence.turnId !== native.turnId || !native.sessionId || !native.turnId) {
      runtime.observeNative(run.id, action.organizationTaskId, { ...observed, stage: "unconfirmed", reason: "NATIVE_TERMINAL_UNVERIFIED" });
      return true;
    } else {
      const attested = await observe(goal.scope.cwd, goal.scope.verifyPaths);
      signal?.throwIfAborted();
      const fresh = currentGoal(runtime.organizationScope(run.id), goal.taskId);
      if (fresh.action?.taskId !== action.taskId || fresh.action.settled || fresh.stage === "paused") return true;
      if (!withinProjectScope(goal.baseline, attested, goal.scope.writePaths)
          || !withinProjectScope(action.baseline, attested, action.access === "write" ? action.outputs : [])) {
        reason = "WORKSPACE_SCOPE_CHANGED";
      } else {
        artifacts = action.outputs.filter(name => attested.files[name]?.hash)
          .map(name => ({ locator: name, digest: attested.files[name].hash, size: attested.files[name].size }));
        if (artifacts.length !== action.outputs.length) reason = "OUTPUT_MISSING";
        if (goal.scope.shareReport && typeof native.result === "string" && quoteReport("", native.result)) body = native.result.slice(0, action.protocol ? 4001 : 750);
      }
    }
    if (!reason && action.protocol && native.client === "codex") {
      const data = await activity(native.sessionId, native.turnId).catch(() => null);
      observed.children = data?.children ?? [];
      observed.observed.tools = data?.tools ?? [];
      const afterRead = currentGoal(runtime.organizationScope(run.id), goal.taskId);
      if (afterRead.action?.taskId !== action.taskId || afterRead.action.settled || afterRead.stage === "paused"
          || runtime.organizationScope(run.id).state === "paused") return;
    }
    runtime.observeNative(run.id, action.organizationTaskId, { ...observed, stage: reason ? "failed" : "completed",
      reason, artifacts, body });
    const latest = currentGoal(runtime.organizationScope(run.id), goal.taskId);
    store.update(goal.taskId, { action: { ...action, settled: true }, steps: [...latest.steps, {
      number: action.number, taskId: native.taskId, client: native.client, purpose: action.purpose,
      stage: reason ? "failed" : "completed", turnId: native.turnId, error: reason ?? "",
    }] });
    return false;
  }

  function endPreflight(runId, goal, action, reason) {
    runtime.observeNative(runId, action.organizationTaskId, { stage: "failed", reason });
    store.update(goal.taskId, { action: { ...action, settled: true, error: reason } });
  }

  async function pickTarget(goal, request) {
    const matches = goal.scope.targets.filter(target => target.client === request.client
      && (!request.protocol || request.sessionKey === target.sessionKey)
      && !target.createNewSession && !target.foregroundGrant && !target.requestForegroundConsent
      && (!target.projectReviewOnly || request.purpose === "review"));
    let retryAt = Infinity;
    for (const target of matches) {
      const info = target.pool && getQuota ? await getQuota(target.pool) : null;
      const windows = [info?.shortWindow, info?.weeklyWindow].filter(window => window?.status === "ok"
        && window.remainingPercent <= 0 && Date.parse(window.resetAt) > now());
      if (!windows.length) return { target };
      retryAt = Math.min(retryAt, Math.max(...windows.map(window => Date.parse(window.resetAt))));
    }
    return { target: null, retryAt, reason: matches.length ? "NATIVE_QUOTA_EXHAUSTED" : "NO_APPROVED_NATIVE_TARGET" };
  }

  async function dispatch(run, goal, request, signal) {
    const scope = goal.scope;
    if (request.protocol) {
      const binding = run.nativeBindings.find(b => b.agentId === request.agentId);
      if (!binding || !scope.organization.nativeBindings?.some(b => digest(b) === digest(binding))
          || !scope.shareReport || !request.sessionKey) fail("NATIVE_BINDING_MISMATCH");
      if (request.bindingId) {
        // Crash after SQLite claim but before external ledger write.
        if (!request.nativeTaskId) runtime.observeNative(run.id, request.taskId, {
          stage: "unconfirmed", reason: "NATIVE_DISPATCH_UNCONFIRMED" });
        return;
      }
    }
    const access = request.purpose === "review" ? "read_only" : "write";
    const allowed = access === "write" ? scope.writePaths : scope.verifyPaths;
    const number = goal.action?.organizationTaskId === request.taskId ? goal.action.number : goal.nextNumber;
    const attempts = goal.action?.organizationTaskId === request.taskId ? (goal.action.preflights || 0) : 0;
    const proposed = { organizationTaskId: request.taskId, number, purpose: request.purpose, protocol: request.protocol };
    const prior = digest([goal.action ?? null, goal.nextNumber]);
    const canDispatch = candidate => authorized(runtime.organizationScope(run.id), candidate)
      && digest([candidate.action ?? null, candidate.nextNumber]) === prior;
    if (number > scope.budget.dispatches || (request.purpose === "revise" && attempts === 0 && (goal.reworks ?? 0) >= scope.budget.reworks)
        || !request.paths.length || request.paths.some(name => !allowed.includes(name))) {
      return endPreflight(run.id, goal, proposed, "NATIVE_SCOPE_OR_BUDGET");
    }
    const selected = await pickTarget(goal, request);
    signal?.throwIfAborted();
    goal = currentGoal(runtime.organizationScope(run.id), goal.taskId);
    if (!canDispatch(goal)) return;
    if (!selected.target) {
      if (selected.retryAt < Math.min(run.deadline, goal.deadline)) {
        store.update(goal.taskId, { retryAt: selected.retryAt, waitingReason: selected.reason });
        runtime.observeNative(run.id, request.taskId, { stage: "waiting-quota", reason: selected.reason });
        return;
      }
      return endPreflight(run.id, goal, proposed, selected.reason);
    }
    const baseline = await observe(scope.cwd, scope.verifyPaths);
    signal?.throwIfAborted();
    goal = currentGoal(runtime.organizationScope(run.id), goal.taskId);
    if (!canDispatch(goal)) return;
    if (!withinProjectScope(goal.baseline, baseline, scope.writePaths)) {
      return endPreflight(run.id, goal, proposed, "WORKSPACE_SCOPE_CHANGED");
    }
    const challenge = selected.target.client === "antigravity" && request.purpose === "review" ? randomUUID() : null;
    const correlationMarker = challenge ? `Character OS review receipt ${challenge}` : null;
    const message = [
      ...(correlationMarker ? [correlationMarker] : []),
      `Organization ${run.id}, approved task ${request.taskId}.`,
      `Verified project: ${scope.cwd}`,
      access === "write" ? `Only modify these files: ${JSON.stringify(request.paths)}.` : `Read only: ${JSON.stringify(request.paths)}.`,
      "Keep native approvals enabled. Use local headless tools only. Do not commit, push, publish, deploy, access credentials or modify any other files.",
      scope.publicNetwork ? "Use only public read-only research if necessary." : "No network access.",
      request.protocol ? request.instruction : `Current step within the above authority: ${JSON.stringify(request.instruction)}`,
      request.protocol ? "Return the requested mas.v1 JSON only." : challenge ? `Return JSON with check "${challenge}", verdict "pass", "issues" or "blocked", checked paths, and findings grounded in the artifact.`
        : "Return a brief report of the work and actual checks.",
      ...(correlationMarker ? [correlationMarker] : []),
    ].join("\n");
    if (request.protocol) {
      if (message.length > 8000) return endPreflight(run.id, goal, proposed, "NATIVE_INSTRUCTION_LIMIT");
      try {
        runtime.native.claim(run.id, request.taskId, selected.target.sessionKey, message, selected.target.pool);
      } catch (error) {
        if (error.code === "NATIVE_CAPACITY") {
          runtime.observeNative(run.id, request.taskId, { stage: "waiting-native-resource", reason: error.code });
          return;
        }
        if (error.code === "NATIVE_BUDGET") return endPreflight(run.id, goal, proposed, error.code);
        throw error;
      }
    }
    const action = { ...proposed, baseline, access, outputs: request.paths, target: selected.target,
      message, messageHash: digest(message), taskId: null, dispatching: true, preflights: attempts + 1,
      ...(challenge ? { challenge, correlationMarker } : {}) };
    const isRework = request.purpose === "revise" && attempts === 0;
    store.update(goal.taskId, { stage: "running", action, nextNumber: Math.max(goal.nextNumber, number + 1),
      retryAt: null, waitingReason: "", reworks: (goal.reworks ?? 0) + (isRework ? 1 : 0) });
    let outcome;
    try {
      const expiration = AbortSignal.timeout(Math.max(1, Math.min(run.deadline, goal.deadline) - now()));
      outcome = await registry.delegateMessage({ ...action.target, message, originalRequest: scope.goal,
        wakeCodex: scope.wakeCodex, backgroundOnly: true, signal: signal ? AbortSignal.any([signal, expiration]) : expiration,
        taskDetails: { goalId: goal.taskId, goalStep: number,
          organizationRunId: run.id, organizationTaskId: request.taskId, outputs: action.outputs, access, chatOrigin: goal.chatOrigin } });
    } catch {
      runtime.observeNative(run.id, request.taskId, { stage: "unconfirmed", reason: "NATIVE_DISPATCH_UNCONFIRMED" });
      return;
    }
    const latest = currentGoal(runtime.organizationScope(run.id), goal.taskId);
    if (latest.action.taskId) return;
    if (outcome?.taskId) fail("NATIVE_RECEIPT_MISMATCH");
    if (!request.protocol && temporary.has(outcome?.deliveryStatus) && action.preflights < 2 && now() + 2500 < Math.min(run.deadline, goal.deadline)) {
      store.update(goal.taskId, { action: { ...action, dispatching: false }, retryAt: now() + 2500, waitingReason: outcome.deliveryStatus });
      runtime.observeNative(run.id, request.taskId, { stage: "waiting-native-resource", reason: outcome.deliveryStatus });
      return;
    }
    endPreflight(run.id, latest, action, temporary.has(outcome?.deliveryStatus) ? `NATIVE_${outcome.deliveryStatus.toUpperCase()}`
      : outcome?.deliveryStatus === "foreground_required" ? "NATIVE_FOREGROUND_REQUIRED" : "NATIVE_PREFLIGHT_BLOCKED");
  }

  async function advance(runId, goalId, { signal } = {}) {
    if (moving.has(goalId)) return;
    moving.add(goalId);
    try {
      signal?.throwIfAborted();
      let run = runtime.organizationScope(runId);
      const goal = currentGoal(run, goalId);
      if (goal.stage === "paused" && run.state === "running") runtime.control(runId, "pause");
      if (["cancelled", "revoked"].includes(goal.stage)) runtime.control(runId, "cancel");
      run = runtime.organizationScope(runId);
      if (await inspect(run, goal, signal)) return;
      const latest = currentGoal(runtime.organizationScope(runId), goalId);
      if (!authorized(runtime.organizationScope(runId), latest)) {
        if (["completed", "failed", "cancelled", "timed-out", "budget-exhausted"].includes(run.state) && activeGoal.has(latest.stage)) {
          store.update(goalId, { stage: run.state === "completed" ? "completed" : run.state === "cancelled" ? "cancelled" : "blocked", endedAt: now() });
        }
        return;
      }
      if (latest.retryAt > now()) return;
      const requests = runtime.nativeRequests(runId);
      if (!requests.length) return;
      if (latest.action?.dispatching && !latest.action.taskId && !latest.action.settled) {
        runtime.observeNative(runId, latest.action.organizationTaskId, { stage: "unconfirmed", reason: "NATIVE_DISPATCH_UNCONFIRMED" });
        return;
      }
      const request = requests.find(item => item.taskId === latest.action?.organizationTaskId) ?? requests[0];
      await dispatch(run, latest, request, signal);
    } finally {
      moving.delete(goalId);
    }
  }

  function recoverPlanning(runId, goalId) {
    const run = runtime.organizationScope(runId);
    const goal = currentGoal(run, goalId);
    const prior = goal.action?.taskId && store.get(goal.action.taskId);
    if (!["blocked", "running"].includes(goal.stage) || !goal.action?.settled || prior?.stage !== "completed"
        || prior.nativeEvidence?.completion !== "completed" || store.runtimeSettings().globalPaused
        || now() >= Math.min(run.deadline, goal.deadline)
        || !goalApprovalMatches(store.getApproval(goal.chatOrigin.planId), goal.chatOrigin, goal.scope, now())) return false;
    if (!runtime.retryOrganizationPlanning(runId)) return false;
    store.update(goalId, { stage: "running", endedAt: null, error: "" });
    return true;
  }

  return { prepare, advance, recoverPlanning };
}

module.exports = { createOrganizationNativeDriver };
