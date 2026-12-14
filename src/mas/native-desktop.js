"use strict";

const { exactTarget, digest, planOperations } = require("../agent-integration/dispatch-authorization");
const { desktopSessions } = require("../agent-integration/antigravity-adapter");
const { readAntigravityTurns } = require("../agent-integration/antigravity-turns");
const { observeProject, withinProjectScope } = require("../agent-integration/goal-evidence");
const { fail } = require("./domain");

// An explicit local foreground grant is separate from Core's background-only
// path. The host owns confirmation and the existing one-use approval store.
function createDesktopBridge({ registry, store, runtime, index = desktopSessions, read = readAntigravityTurns }) {
  async function prepare(runId, ticket, taskId) {
    const scope = runtime.organizationScope(runId);
    const session = runtime.native.sessions(runId).find(s => s.id === ticket && !s.releasedAt);
    if (scope.state !== "running" || !session || session.provider !== "antigravity"
      || Date.now() >= scope.deadline || scope.writePaths.length || store.runtimeSettings().globalPaused) fail("NATIVE_INACTIVE");
    const fresh = !taskId;
    const request = !fresh && runtime.nativeRequests(runId).find(r => r.taskId === taskId && r.agentId === session.agentId);
    if (fresh ? session.operation !== "create" || session.sessionId : !request?.protocol || request.bindingId
        || !session.sessionId || request.purpose !== "review" || !request.paths.length
        || request.paths.some(f => !scope.verifyPaths.includes(f))) fail("NATIVE_BINDING_MISMATCH");
    const message = fresh ? `Character OS new isolated audit session ${ticket}. Reply only READY. No tools or changes.`
      : [`Character OS audit ${request.taskId}`, "Read only the named file. No changes, no network, no subagents. Keep native approval checks.",
        request.instruction, `Return only the JSON response for ${request.taskId}`].join("\n");
    const { confirm } = await registry.prepareDelegation({ client: session.provider, project: session.cwd, message,
      ...(fresh ? { createNewSession: true } : { sessionKey: session.sessionKey }) });
    if (!confirm?.nativeProjectId || confirm.cwd !== session.cwd || confirm.client !== session.provider
        || !confirm.willSwitchForeground || !confirm.requestForegroundConsent || confirm.message !== message
        || Boolean(confirm.isNewSession) !== fresh
        || (!fresh && (confirm.nativeProjectId !== session.nativeProjectId || confirm.sessionKey !== session.sessionKey))
        || !index(session.cwd).some(r => r.projectId === confirm.nativeProjectId && (fresh || r.id === session.sessionId && r.idle))) {
      fail("NATIVE_TARGET_UNVERIFIED");
    }
    return { ...confirm, access: "read_only", ...(fresh ? {} : { outputs: request.paths }) };
  }

  async function dispatch(runId, ticket, taskId, card, origin, previousId) {
    const target = exactTarget(card);
    if (target.foregroundGrant !== "confirmed" || !target.expectedTarget.nativeProjectId) fail("FOREGROUND_CONSENT_REQUIRED");
    const approval = store.getApproval(origin.planId);
    if (!approval || approval.decision !== "approved" || approval.consumed.initial || approval.expiresAt <= Date.now()
      || digest(approval.operations) !== digest(planOperations(card)) || store.runtimeSettings().globalPaused
      || card.access !== "read_only" || approval.operations?.initial?.instructionHash !== digest(card.message)) fail("NATIVE_APPROVAL_REQUIRED");
    const s = runtime.native.sessions(runId).find(x => x.id === ticket);
    if (!s || s.releasedAt || s.cwd !== target.cwd || s.provider !== "antigravity" || target.client !== s.provider
        || (taskId ? target.sessionKey !== s.sessionKey || s.nativeProjectId !== target.expectedTarget.nativeProjectId
          : !target.createNewSession || s.sessionId || !card.message.includes(ticket))) fail("NATIVE_BINDING_MISMATCH");
    if (taskId) runtime.native.claim(runId, taskId, target.sessionKey, card.message, target.pool);
    else {
      const prior = s.creationPlan && store.getApproval(s.creationPlan)?.consumed?.initial;
      const previous = prior && store.get(prior.taskId);
      const preKeyboard = previous?.nativeTicket === ticket && previous.stage === "failed"
        && previous.deliveryStatus === "activation_failed" && !previous.turnId;
      runtime.native.claimCreation(runId, ticket, origin.planId, card.nativeProjectId, preKeyboard ? s.creationPlan : null);
    }
    return registry.delegateMessage({ ...target, originalRequest: "Character OS isolated audit", message: card.message,
      taskDetails: { access: card.access, outputs: card.outputs, chatOrigin: origin, continuesTaskId: previousId,
        nativeTicket: ticket, nativeRunId: runId, nativeTaskId: taskId, nativeProjectId: card.nativeProjectId } });
  }

  async function observe(runId, ticket, planId, baseline) {
    const slot = store.getApproval(planId)?.consumed?.initial;
    const task = slot && store.get(slot.taskId);
    if (!task || task.nativeTicket !== ticket || task.nativeRunId !== runId || !task.dispatchReceipt
        || task.client !== "antigravity" || task.deliveryTransport === "antigravity-cli-review"
        || slot.messageHash !== digest(task.prompt)) fail("NATIVE_RECEIPT_MISMATCH");
    const s = runtime.native.sessions(runId).find(x => x.id === ticket);
    if (!s || s.releasedAt || task.cwd !== s.cwd || (s.nativeProjectId && s.nativeProjectId !== task.nativeProjectId)
        || (!task.nativeTaskId && s.creationPlan && s.creationPlan !== planId)) fail("NATIVE_RECEIPT_MISMATCH");
    const rows = index(s.cwd).filter(r => r.projectId === task.nativeProjectId
      && (s.sessionId ? r.id === s.sessionId : !task.priorIds.includes(r.id) && r.updatedAt >= task.sentAt - 1000));
    await store.refresh([], rows);
    const latest = store.get(task.taskId);
    const row = rows.find(r => r.id === latest.sessionId);
    if (task.nativeTaskId && !latest.supervisionStoppedAt && latest.stage !== "completed") {
      runtime.observeNative(runId, task.nativeTaskId, {
        taskId: task.taskId, sessionId: latest.sessionId, turnId: latest.turnId,
        stage: latest.stage, transport: "antigravity-desktop",
        dispatch: { instruction: task.prompt, hash: slot.messageHash },
      });
    }
    if (!row || !latest.nativeEvidence?.accepted || latest.stage !== "reply_observed" || !latest.result || !row.idle) {
      return { state: latest.stage, taskId: task.taskId, terminal: false };
    }
    const [turn] = await read(row.id, 1, undefined, { observeTools: true });
    if (turn?.turnId !== latest.turnId || turn.inputIdentity !== latest.nativeEvidence.inputIdentity
        || turn.status !== "reply_observed" || turn.prompt.trim() !== task.prompt.trim()
        || turn.answer !== latest.result || !Number.isFinite(turn.answerAt)) fail("NATIVE_RECEIPT_MISMATCH");
    const scope = runtime.organizationScope(runId);
    const evidence = await observeProject(s.cwd, scope.verifyPaths);
    if (!withinProjectScope(baseline, evidence, [])) fail("WORKSPACE_SCOPE_CHANGED");
    if (scope.state !== "running" || Date.now() >= scope.deadline) {
      const settled = runtime.architecture(s.cwd).inspect(runId).tasks.find(t => t.taskId === task.nativeTaskId);
      if (settled?.state !== "completed" || settled.native?.nativeTaskId !== task.taskId) return { state: scope.state, terminal: false };
    }
    if (!task.nativeTaskId) {
      if (!s.sessionId) await runtime.native.attach(runId, ticket, "antigravity:" + row.id, registry);
    } else {
      runtime.observeNative(runId, task.nativeTaskId, { taskId: latest.taskId, sessionId: row.id, turnId: latest.turnId,
        artifacts: (task.outputs ?? []).filter(name => scope.verifyPaths.includes(name) && evidence.files[name]?.hash)
          .map(locator => ({ locator, digest: evidence.files[locator].hash, size: evidence.files[locator].size })),
        stage: "reply-verified", body: turn.answer, transport: "antigravity-desktop",
        dispatch: { instruction: task.prompt, hash: slot.messageHash },
        observed: { quota: task.preflight ? { pool: task.preflight.quotaPool, state: task.preflight.quotaState, at: task.preflight.at } : null,
          model: turn.model, usage: turn.usage ?? null, startedAt: turn.startedAt, answerAt: turn.answerAt,
          tools: turn.tools ?? [], completion: "unverified", desktopIdle: true } });
    }
    store.stop(task.taskId); // Detach monitoring only. No provider terminal signal.
    return { state: "reply-verified", terminal: false, taskId: task.taskId, sessionId: row.id, turnId: turn.turnId };
  }
  return { prepare, dispatch, observe };
}

module.exports = { createDesktopBridge };
