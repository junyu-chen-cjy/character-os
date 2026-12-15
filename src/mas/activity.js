"use strict";

// One event stream projected from committed MAS events. Timelines do not run
// agents, invoke desktop clients or write to the Telemetry accounting ledger.
function timeline(run, events, after, until) {
  const tasks = new Map(run.graph.tasks.map(t => [t.id, t]));
  const bindings = new Map(run.agents.map(a => [a.id, a.binding]));
  const causes = new Map();
  const rows = [];
  for (const e of events) {
    if (e.sequence > until) break;
    const taskId = e.taskId ?? e.byTaskId ?? null;
    const task = tasks.get(taskId);
    const agentId = e.agentId ?? e.sender ?? e.authorId ?? task?.agentId ?? e.from ?? null;
    const binding = bindings.get(agentId);
    const source = e.receipt?.transport || (e.type.startsWith("program.") && e.source) || (e.type.startsWith("native.") && e.source) || (e.type.startsWith("native.") ? "native-provider" : "mas-runtime");
    const parent = e.byTaskId ?? (e.type === "task.created" ? task?.assignment?.causedBy : null);
    const cause = causes.get(e.replyTo) ?? causes.get(e.messageId) ?? causes.get(e.attemptId)
      ?? causes.get(parent) ?? causes.get(taskId) ?? causes.get(e.parentId) ?? null;
    const eventId = run.id + ":" + e.sequence;
    for (const id of [e.messageId, e.attemptId, taskId, agentId]) if (id) causes.set(id, eventId);
    if (e.sequence <= after) continue;
    let activity = e.type;
    if (e.type === "attempt.started" || e.type === "attempt.finished") {
      const start = e.type.endsWith("started");
      activity = e.kind === "native" ? (start ? "native.preparing" : "native.preparation-finished")
        : e.kind + (start ? ".request" : ".response");
    }
    if (e.type === "blackboard.published") activity = e.entryType + ".published";
    if (e.type === "message.sent") activity = e.messageType + ".sent";
    if (e.type === "execution.requested") activity = "permission.requested";
    if (e.type === "run.verified") activity = "acceptance.verified";
    if (e.type === "run.finished" && e.state === "budget-exhausted") activity = "budget.exhausted";
    if (e.type === "organization.decision" && e.action) activity = e.action;
    const terminal = e.type === "native.observed" && ["completed", "reply-verified"].includes(e.receipt?.stage);
    if (terminal) activity = "native.response";
    const replyOnly = e.type === "native.lifecycle" && e.state === "completed" && task?.native?.stage === "reply-verified";
    rows.push({ schemaVersion: 1, id: eventId, runId: run.id, groupId: run.group?.id, sequence: e.sequence, at: e.at,
      type: e.type, activity, source, cause, agentId, taskId, specId: binding?.specId, version: binding?.version,
      ...(e.type.startsWith("program.") ? { requestId: e.requestId, detail: e.detail, sessionId: e.sessionId, turnId: e.turnId } : {}),
      attemptId: e.attemptId, messageId: e.messageId, replyTo: e.replyTo, from: e.from, to: e.to, recipients: e.recipients,
      parentId: e.parentId, dependencies: e.dependsOn, replacementId: e.replacementId, previous: e.previous,
      tool: e.tool, outcome: e.outcome, elapsedMs: e.elapsedMs, reserve: e.reserve, usage: e.tokens,
      apiRun: e.apiRun, phase: e.phase, graphVersion: e.graphVersion, topologyVersion: e.topologyVersion, messageType: e.messageType,
      verification: e.verification, refs: e.refs, resultRef: e.resultRef, model: e.reportedModel ?? e.receipt?.observed?.model, cost: e.kind === "model" ? e.cost : undefined,
      stage: replyOnly ? "reply-verified" : e.receipt?.stage ?? e.state, failure: e.failure, entryId: e.entryId, artifactId: e.artifactId,
      nativeTurn: e.receipt?.turnId, nativeSession: e.receipt?.sessionId, bindingId: e.bindingId,
      policy: e.type === "run.created" ? e.budget : undefined, action: e.action,
      ...(e.type === "agent.bound" ? { binding: e.binding, layer: e.layer } : {}),
      ...(terminal ? { completion: e.receipt.observed?.completion, tools: e.receipt.observed?.tools } : {}),
      ...(e.type === "native.activity" ? { tools: task?.native?.tools } : {}),
      ...(terminal && task?.native?.children?.length
        ? { children: task.native.children.map(c => ({ sessionId: c.sessionId, events: c.events })) } : {}),
    });
  }
  return rows;
}

function details(view, agentId) {
  const instance = view.instances.find(a => a.id === agentId);
  if (!instance) return null;
  const tasks = view.tasks.filter(t => t.recipient === agentId);
  const messages = view.messages.filter(m => m.sender === agentId || m.recipients.some(r => r.id === agentId));
  const spec = view.specs?.find(s => s.id === instance.binding?.specId && s.version === instance.binding.version);
  return { schemaVersion: 1, runId: view.runId, groupId: view.groupId, projectId: view.projectId,
    instance, spec, tasks, messages, state: view.state, failure: view.failure, budget: view.budget, runtimeCost: ["native", "programmable"].includes(spec?.driver.kind) ? null : instance.spent?.cost ?? null,
    nativeSessions: view.nativeSessions.filter(s => s.agentId === agentId),
    current: tasks.filter(t => ["running", "awaiting-native"].includes(t.state)).map(t => t.taskId),
    children: view.instances.filter(a => a.binding?.ownerId === agentId).map(a => a.id),
    outputs: view.results.filter(r => r.authorId === agentId), artifacts: view.artifacts.filter(a => tasks.some(t => t.taskId === a.taskId)),
    events: view.events.filter(e => e.agentId === agentId || e.recipients?.includes(agentId)), cursor: view.cursor };
}

// Projection only. Thread counters replace older snapshots. An invocation and a
// partial "last" measurement have different scopes and must never be summed.
function resources(run) {
  const measurements = new Map();
  for (const task of run.graph.tasks) {
    const n = task.native;
    if (!n?.bindingId || !n.turnId) continue;
    const session = run.nativeSessions?.find(s => s.id === n.bindingId);
    const observed = n.observed ?? task.program?.receipt?.observed;
    const usage = observed?.usage;
    const scope = usage?.scope ?? "unknown";
    const key = JSON.stringify([n.client, n.sessionId, scope, scope === "thread" ? null : n.turnId]);
    const previous = measurements.get(key);
    const at = observed?.endedAt ?? task.dispatch?.endedAt ?? null;
    if (previous && previous.at > at) continue;
    measurements.set(key, { provider: n.client, interface: task.program?.interface ?? n.transport,
      agentId: task.agentId, taskId: task.id, sessionId: n.sessionId, turnId: n.turnId,
      resource: task.program?.effective?.resource ?? session?.pool ?? null, plan: task.program?.effective?.plan ?? observed?.plan ?? null,
      model: observed?.model ?? null, at, scope, source: usage?.source ?? null, tokens: usage?.tokens ?? null,
      quota: task.program?.effective?.quota ?? observed?.quota ?? null, billedAmount: null });
  }
  return { schemaVersion: 1, runtime: { calls: run.usage.modelCalls, knownTokens: run.usage.knownTokens,
    unknownCalls: run.usage.unknownCalls, billedAmount: null }, nativeDispatches: run.usage.nativeDispatches ?? 0,
    providerMeasurements: [...measurements.values()] };
}

module.exports = { timeline, details, resources };
