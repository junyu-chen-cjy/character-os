"use strict";

// One event stream projected from committed MAS events. Timelines do not run
// agents, invoke desktop clients or write to the Telemetry accounting ledger.
function timeline(run, events, after, until) {
  const tasks = new Map(run.graph.tasks.map(t => [t.id, t]));
  const bindings = new Map(run.agents.map(a => [a.id, a.binding]));
  const causes = new Map(), owners=new Map();
  const rows = [];
  for (const e of events) {
    if (e.sequence > until) break;
    const taskId = e.taskId ?? e.byTaskId ?? null;
    const task = tasks.get(taskId);
    if (e.type==="task.created" || e.type==="task.reassigned") owners.set(taskId,e.agentId);
    const agentId = e.agentId ?? e.sender ?? e.authorId ?? owners.get(taskId) ?? task?.agentId ?? e.from ?? null;
    const binding = bindings.get(agentId);
    const source = (e.actor==="human" && "human") || e.receipt?.transport
      || (e.type.startsWith("program.") && e.source)
      || (e.type.startsWith("native.") && e.source)
      || (e.type.startsWith("native.") ? "native-provider"
        : (e.type.startsWith("harness.") || e.type.startsWith("context.") || e.type.startsWith("tool.")) ? "api-harness"
          : "mas-runtime");
    const parent = e.byTaskId ?? (e.type === "task.created" ? task?.assignment?.causedBy : null);
    const cause = causes.get(e.requestId) ?? causes.get(e.replyTo) ?? causes.get(e.messageId) ?? causes.get(e.executionId) ?? causes.get(e.attemptId)
      ?? causes.get(parent) ?? causes.get(taskId) ?? causes.get(e.parentId) ?? null;
    const eventId = run.id + ":" + e.sequence;
    for (const id of [e.requestId,e.messageId, e.executionId, e.attemptId, taskId, agentId]) if (id) causes.set(id, eventId);
    if (e.sequence <= after) continue;
    let activity = e.type;
    if (e.type === "attempt.started" || e.type === "attempt.finished") {
      const start = e.type.endsWith("started");
      activity = e.kind === "native" ? (start ? "native.preparing" : "native.preparation-finished")
        : e.kind + (start ? ".request" : ".response");
    }
    if (e.type === "blackboard.published") activity = e.entryType + ".published";
    if (e.type === "message.sent") activity = e.messageType + ".sent";
    if (e.type === "execution.requested" || e.type === "tool.approval-requested") activity = "permission.requested";
    if (e.type === "run.verified" || e.type === "harness.verified") activity = "acceptance.verified";
    if (e.type === "run.finished" && e.state === "budget-exhausted") activity = "budget.exhausted";
    if (e.type === "organization.decision" && e.action) activity = e.action;
    const terminal = e.type === "native.observed" && ["completed", "reply-verified"].includes(e.receipt?.stage);
    if (terminal) activity = "native.response";
    const replyOnly = e.type === "native.lifecycle" && e.state === "completed" && task?.native?.stage === "reply-verified";
    rows.push({
      schemaVersion: 1, id: eventId, runId: run.id, groupId: run.group?.id, sequence: e.sequence, at: e.at,
      ...(e.liveVersion?{liveVersion:e.liveVersion}:{}),
      ...(e.type.startsWith("execution.") && e.tasks?{scope:e.scope,taskIds:e.tasks,agents:[...new Set(e.tasks.map(id=>owners.get(id)).filter(Boolean))]}:{}),
      ...(e.type==="human.guidance"?{requestId:e.requestId,actor:e.actor,assignment:e.assignment}:{}),
      ...(e.type.startsWith("evolution.")?{requestId:e.requestId,actor:e.actor,base:e.base,error:e.error}:{}),
      type: e.type, activity, source, cause, agentId, taskId, specId: binding?.specId, version: binding?.version,
      ...(e.type.startsWith("program.") ? { requestId: e.requestId, detail: e.detail, sessionId: e.sessionId, turnId: e.turnId } : {}),
      ...(e.round !== undefined ? { round: e.round } : {}),
      ...(e.type==="tool.approval-decided"?{approved:e.approved}:{}),
      ...(e.executionId ? { executionId: e.executionId, wireCallId: e.wireCallId, sideEffect: e.sideEffect } : {}),
      ...(e.type.startsWith("context.") ? {
        metrics: e.metrics, steps: e.steps, method: e.method, compactedRoundCount: e.compactedRoundCount,
        savedTokens: e.savedTokens, compactionCost: e.compactionCost,
      } : {}),
      ...(e.type.startsWith("harness.") ? {
        awaitedTaskIds: e.awaitedTaskIds, settledTaskIds: e.settledTaskIds, resolution: e.resolution,
        verifier: e.verifier, code: e.code, scope: e.scope,
      } : {}),
      attemptId: e.attemptId, messageId: e.messageId, replyTo: e.replyTo, from: e.from, to: e.to, recipients: e.recipients,
      parentId: e.parentId, dependencies: e.dependsOn, replacementId: e.replacementId, previous: e.previous,
      tool: e.tool, outcome: e.outcome, elapsedMs: e.elapsedMs, reserve: e.reserve, usage: e.tokens,
      apiRun: e.apiRun, phase: e.phase, graphVersion: e.graphVersion, topologyVersion: e.topologyVersion, messageType: e.messageType,
      verification: e.verification, refs: e.refs, resultRef: e.resultRef,
      model: e.reportedModel ?? e.receipt?.observed?.model ?? (e.type === "agent.bound" ? e.model?.model : undefined),
      ...(e.type === "agent.bound" && e.model ? { modelBinding: e.model } : {}),
      cost: e.kind === "model" ? e.cost : undefined,
      stage: replyOnly ? "reply-verified" : e.receipt?.stage ?? e.state, failure: e.failure ?? e.reason, entryId: e.entryId, artifactId: e.artifactId,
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
  return {
    schemaVersion: 1, runId: view.runId, groupId: view.groupId, projectId: view.projectId,
    instance, spec, pinnedModel: instance.pinnedModel ?? null,
    workingMemory: instance.workingMemory ?? null,
    tasks, messages, state: view.state, failure: view.failure, budget: view.budget,
    runtimeCost: ["native", "programmable"].includes(spec?.driver.kind) ? null : instance.spent?.cost ?? null,
    resourceLedger: view.resourceLedger?.byAgent?.[agentId] ?? null,
    nativeSessions: view.nativeSessions.filter(s => s.agentId === agentId),
    current: tasks.filter(t => ["running", "awaiting-native", "awaiting-subtasks", "awaiting-approval"].includes(t.state)).map(t => t.taskId),
    children: view.instances.filter(a => a.binding?.ownerId === agentId).map(a => a.id),
    outputs: view.results.filter(r => r.authorId === agentId), artifacts: view.artifacts.filter(a => tasks.some(t => t.taskId === a.taskId)),
    events: view.events.filter(e => e.agentId === agentId || e.recipients?.includes(agentId)), cursor: view.cursor,
  };
}

function emptyUsageBucket() {
  return {
    inputTokens: 0,
    cachedInputTokens: 0,
    outputTokens: 0,
    reasoningTokens: 0,
    totalTokens: 0,
    modelCalls: 0,
    toolCalls: 0,
    compaction: { calls: 0, tokens: 0, savedTokens: 0 },
    retries: { calls: 0, tokens: 0 },
    estimatedReservation: 0,
    providerReportedTokens: 0,
    unknownUsageCalls: 0,
    billedAmount: null,
    activeRuntimeMs: 0,
  };
}

function addBuckets(target, add) {
  target.inputTokens += add.inputTokens;
  target.cachedInputTokens += add.cachedInputTokens;
  target.outputTokens += add.outputTokens;
  target.reasoningTokens += add.reasoningTokens;
  target.totalTokens += add.totalTokens;
  target.modelCalls += add.modelCalls;
  target.toolCalls += add.toolCalls;
  target.compaction.calls += add.compaction.calls;
  target.compaction.tokens += add.compaction.tokens;
  target.compaction.savedTokens += add.compaction.savedTokens;
  target.retries.calls += add.retries.calls;
  target.retries.tokens += add.retries.tokens;
  target.estimatedReservation += add.estimatedReservation;
  target.providerReportedTokens += add.providerReportedTokens;
  target.unknownUsageCalls += add.unknownUsageCalls;
  target.activeRuntimeMs += add.activeRuntimeMs;
  return target;
}

// Projection only. Thread counters replace older snapshots. An invocation and a
// partial "last" measurement have different scopes and must never be summed.
// Parent and subagent API usage are strictly separated in byAgent.{own, subagents}
// and summed ONLY from own buckets in runtime totals so child tokens are never double-counted.
function resources(run) {
  const measurements = new Map();
  const ownByAgent = new Map((run.agents ?? []).map((a) => [a.id, emptyUsageBucket()]));

  for (const task of run.graph.tasks) {
    const bucket = ownByAgent.get(task.agentId);
    // After takeover the previous receipt remains charged to its original owner.
    const prior=task.priorBranch;
    if (prior?.harness?.usage && ownByAgent.has(prior.agentId)) addBuckets(ownByAgent.get(prior.agentId),prior.harness.usage);
    if (bucket && task.harness?.usage) {
      addBuckets(bucket, task.harness.usage);
      // Include any compaction call tokens recorded outside round accumulation
      if (task.harness.usage.compaction.calls > 0) {
        bucket.modelCalls += task.harness.usage.compaction.calls;
        bucket.totalTokens += task.harness.usage.compaction.tokens;
        bucket.providerReportedTokens += task.harness.usage.compaction.tokens;
      }
    } else if (bucket && !task.native) {
      if (task.kind === "tool" && task.state === "completed") {
        bucket.toolCalls += 1;
      } else if (task.kind === "model" && task.dispatch) {
        const u = task.dispatch.usage;
        bucket.modelCalls += 1;
        if (u && typeof u === "object") {
          const inp = Number.isSafeInteger(u.input) ? u.input : 0;
          const cached = Number.isSafeInteger(u.cached) ? u.cached : 0;
          const out = Number.isSafeInteger(u.output) ? u.output : 0;
          const reas = Number.isSafeInteger(u.reasoning) ? u.reasoning : 0;
          const tot = Number.isSafeInteger(u.total) ? u.total : (inp + out || 0);
          bucket.inputTokens += inp;
          bucket.cachedInputTokens += cached;
          bucket.outputTokens += out;
          bucket.reasoningTokens += reas;
          bucket.totalTokens += tot;
          bucket.providerReportedTokens += tot;
        }
        if (task.dispatch.endedAt && task.dispatch.at) {
          bucket.activeRuntimeMs += Math.max(0, task.dispatch.endedAt - task.dispatch.at);
        }
      }
    }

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
    measurements.set(key, {
      provider: n.client, interface: task.program?.interface ?? n.transport,
      agentId: task.agentId, taskId: task.id, sessionId: n.sessionId, turnId: n.turnId,
      resource: task.program?.effective?.resource ?? session?.pool ?? null, plan: task.program?.effective?.plan ?? observed?.plan ?? null,
      model: observed?.model ?? null, at, scope, source: usage?.source ?? null, tokens: usage?.tokens ?? null,
      quota: task.program?.effective?.quota ?? observed?.quota ?? null, billedAmount: null,
    });
  }

  function descendantsOf(agentId) {
    const out = [];
    const stack = (run.agents ?? []).filter((a) => (a.binding?.ownerId ?? a.parentId) === agentId);
    while (stack.length) {
      const next = stack.pop();
      out.push(next.id);
      for (const child of run.agents ?? []) {
        if ((child.binding?.ownerId ?? child.parentId) === next.id) stack.push(child);
      }
    }
    return out;
  }

  const aggregatedOwn = emptyUsageBucket();
  const byAgent = {};
  for (const agent of run.agents ?? []) {
    const own = ownByAgent.get(agent.id) ?? emptyUsageBucket();
    addBuckets(aggregatedOwn, own);
    const subagents = emptyUsageBucket();
    for (const childId of descendantsOf(agent.id)) {
      addBuckets(subagents, ownByAgent.get(childId) ?? emptyUsageBucket());
    }
    byAgent[agent.id] = {
      agentId: agent.id,
      binding: agent.binding?.key ?? agent.id,
      model: agent.binding?.modelSelection ?? null,
      allocatedBudget: agent.allocation ?? null,
      spentEscrow: agent.spent ?? null,
      own,
      subagents,
    };
  }

  const elapsedMs = run.endedAt && run.createdAt ? Math.max(0, run.endedAt - run.createdAt) : null;

  return {
    schemaVersion: 1,
    runtime: {
      calls: run.usage?.modelCalls ?? 0,
      knownTokens: run.usage?.knownTokens ?? 0,
      unknownCalls: run.usage?.unknownCalls ?? 0,
      billedAmount: null,
      inputTokens: aggregatedOwn.inputTokens,
      cachedInputTokens: aggregatedOwn.cachedInputTokens,
      outputTokens: aggregatedOwn.outputTokens,
      reasoningTokens: aggregatedOwn.reasoningTokens,
      toolCalls: run.usage?.toolCalls ?? aggregatedOwn.toolCalls,
      compaction: aggregatedOwn.compaction,
      retries: aggregatedOwn.retries,
      estimatedReservation: aggregatedOwn.estimatedReservation || (run.usage?.cost ?? 0),
      providerReportedTokens: aggregatedOwn.providerReportedTokens || (run.usage?.knownTokens ?? 0),
      peakConcurrency: run.usage?.peakConcurrency ?? 0,
      activeRuntimeMs: aggregatedOwn.activeRuntimeMs,
      elapsedMs,
    },
    accounting: {
      reservationBasis: "estimated-pre-call-reserve",
      receiptBasis: "provider-reported-usage",
      billingBasis: "unbilled-local-ledger",
      parentSubagentDoubleCounted: false,
    },
    byAgent,
    nativeDispatches: run.usage?.nativeDispatches ?? 0,
    providerMeasurements: [...measurements.values()],
  };
}

module.exports = { timeline, details, resources };
