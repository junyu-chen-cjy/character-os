"use strict";
const durable = require("./durable-execution");

const { randomUUID } = require("node:crypto");
const { digest } = require("../agent-integration/dispatch-authorization");
const { fail, find, boundedString, remainingAllocation } = require("./domain");
const { redact } = require("./architecture");
const assignment = require("./assignment");
const {
  DEFAULT_TOOL_TIMEOUT_MS,
  normalizeToolSchema,
  parseAndValidateToolArguments,
  serializeGovernedToolResult,
  isParallelSafe,
  buildOpenAiToolDefinition,
  toolDedupeKey,
  canExecuteToolInRole,
  runWithTimeout,
  reconcileInterruptedTools,
  newExecutionId,
} = require("./tool-governance");
const {
  upsertPrivateMemory,
  deletePrivateMemory,
  updateTaskWorkingMemory,
  retrieveWorkingMemory,
} = require("./working-memory");
const {
  estimatePayloadTokens,
  buildRoleContext,
} = require("./context-manager");

const DEFAULT_MAX_ROUNDS = 16;
const MAX_HARNESS_ROUNDS = 64;
const HARNESS_TOOL_PREFIX = "mas_";

function normalizeHarnessConfig(input) {
  if (!input) return null;
  const raw = input === true ? {} : input;
  if (typeof raw !== "object" || Array.isArray(raw)) fail("INVALID_CONTRACT");
  const allowed = [
    "enabled", "maxRounds", "maxIdenticalCalls", "maxFormatRetries", "maxContextTokens",
    "compactionMode", "requireTools", "requireEvidence", "verifier", "outputSchema",
    "enableHarnessActions", "autoPublishResult",
  ];
  if (Object.keys(raw).some((k) => !allowed.includes(k))) fail("INVALID_CONTRACT");
  if (raw.enabled === false) return null;
  const maxRounds = raw.maxRounds ?? DEFAULT_MAX_ROUNDS;
  if (!Number.isSafeInteger(maxRounds) || maxRounds < 1 || maxRounds > MAX_HARNESS_ROUNDS) fail("INVALID_LIMIT");
  const maxIdenticalCalls = raw.maxIdenticalCalls ?? 2;
  if (!Number.isSafeInteger(maxIdenticalCalls) || maxIdenticalCalls < 1 || maxIdenticalCalls > 8) fail("INVALID_LIMIT");
  const maxFormatRetries = raw.maxFormatRetries ?? 1;
  if (!Number.isSafeInteger(maxFormatRetries) || maxFormatRetries < 0 || maxFormatRetries > 3) fail("INVALID_LIMIT");
  const maxContextTokens = raw.maxContextTokens == null ? null : raw.maxContextTokens;
  if (maxContextTokens !== null && (!Number.isSafeInteger(maxContextTokens) || maxContextTokens < 256 || maxContextTokens > 2_000_000)) {
    fail("INVALID_LIMIT");
  }
  const compactionMode = raw.compactionMode ?? "deterministic";
  if (!["deterministic", "model-assisted"].includes(compactionMode)) fail("INVALID_CONTRACT");
  const requireTools = Array.isArray(raw.requireTools)
    ? [...new Set(raw.requireTools.map((t) => boundedString(t, 100)))]
    : [];
  return {
    enabled: true,
    maxRounds,
    maxIdenticalCalls,
    maxFormatRetries,
    maxContextTokens,
    compactionMode,
    requireTools,
    requireEvidence: raw.requireEvidence === true,
    verifier: raw.verifier == null ? null : boundedString(raw.verifier, 80),
    outputSchema: raw.outputSchema ? normalizeToolSchema(raw.outputSchema) : null,
    enableHarnessActions: raw.enableHarnessActions !== false,
    autoPublishResult: raw.autoPublishResult === true,
  };
}

function createInitialHarnessState(config) {
  return {
    version: 1,
    config,
    status: "ready",
    round: 0,
    formatRetries: 0,
    inFlightAttemptId: null,
    inFlightRound: null,
    pendingPromptNote: null,
    rounds: [],
    pendingRound: null,
    toolExecutions: [],
    approvals: {},
    awaitedTaskIds: [],
    consumedChildTaskIds: [],
    spawnedAgentIds: [],
    delegatedTaskIds: [],
    sentMessageIds: [],
    publishedEntryIds: [],
    pinnedEvidenceRefs: [],
    taskMemory: { plan: [], notes: [], hypotheses: [], pendingChecks: [], updatedAt: null },
    contextState: {
      pinnedState: null,
      compactedRounds: [],
      modelSummary: null,
      lastMetrics: null,
      compactions: [],
    },
    ledger: {
      modelIntents: [],
      approvedActions: [],
      executedActions: [],
      observedResults: [],
      verification: null,
    },
    usage: {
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
    },
    recoveryHistory: [],
    finalOutput: null,
  };
}

function classifyModelFailure(error, signal) {
  if (signal?.aborted) {
    return signal.reason?.name === "TimeoutError" ? "CALL_TIMEOUT" : "ABORTED";
  }
  const code = error?.code || "";
  const apiError = error?.apiRun?.error || "";
  const status = error?.httpStatus || (/^HTTP_(\d+)$/.exec(apiError) ? Number(RegExp.$1) : 0);
  const msg = String(error?.message || "");
  if (code === "PROFILE_CHANGED" || code === "MODEL_CREDENTIAL_REQUIRED" || code === "UNSUPPORTED_EFFORT") return code;
  const resource = require("../resource-fault").resourceFault(error);
  if (resource) return resource;
  if (/connection closed before the model finished|invalid stream event|oversized stream/i.test(msg)) return "STREAM_INTERRUPTED";
  if (apiError === "REQUEST_FAILED" || /fetch failed|ECONNRESET|ENOTFOUND|ETIMEDOUT|socket|network/i.test(msg)) return "NETWORK_ERROR";
  if (status >= 500) return "MODEL_PROVIDER_FAULT";
  return code && /^[A-Z][A-Z0-9_]{2,60}$/.test(code) ? code : "MODEL_ERROR";
}

function accumulateUsage(usageLedger, tokens, reserve, elapsedMs, { isRetry = false } = {}) {
  usageLedger.modelCalls++;
  usageLedger.estimatedReservation += reserve;
  usageLedger.activeRuntimeMs += Math.max(0, elapsedMs);
  const input = Number.isSafeInteger(tokens?.input) && tokens.input >= 0 ? tokens.input : 0;
  const cached = Number.isSafeInteger(tokens?.cached) && tokens.cached >= 0 ? tokens.cached : 0;
  const output = Number.isSafeInteger(tokens?.output) && tokens.output >= 0 ? tokens.output : 0;
  const reasoning = Number.isSafeInteger(tokens?.reasoning) && tokens.reasoning >= 0 ? tokens.reasoning : 0;
  const total = Number.isSafeInteger(tokens?.total) && tokens.total >= 0
    ? tokens.total
    : (tokens && (input || output) ? input + output : null);
  usageLedger.inputTokens += input;
  usageLedger.cachedInputTokens += cached;
  usageLedger.outputTokens += output;
  usageLedger.reasoningTokens += reasoning;
  if (total !== null) {
    usageLedger.totalTokens += total;
    usageLedger.providerReportedTokens += total;
  } else {
    usageLedger.unknownUsageCalls++;
  }
  if (isRetry) {
    usageLedger.retries.calls++;
    usageLedger.retries.tokens += total ?? 0;
  }
  return total;
}

// Built-in governed MAS runtime tools exposed inside the API Agent Loop strictly
// according to the role's AgentSpec and task permissions.
function buildGovernedRuntimeTools({ run, agent, task, spec }) {
  if (!task.harness?.config?.enableHarnessActions) return [];
  const readOnly = Boolean(spec?.permissionPolicy?.readOnly);
  const defs = [];

  if (spec?.memoryPolicy?.working !== false) {
    defs.push({
      id: "mas_working_memory",
      kind: "character",
      sideEffect: "idempotent",
      description: "Read, search, or update your isolated working memory and current task plan without polluting user long-term memory.",
      parameters: {
        type: "object",
        properties: {
          action: { type: "string", enum: ["search", "write_private", "delete_private", "update_plan"] },
          query: { type: "string", maxLength: 240 },
          key: { type: "string", maxLength: 80 },
          content: { type: "string", maxLength: 600 },
          tags: { type: "array", items: { type: "string", maxLength: 40 }, maxItems: 8 },
          plan: { type: "array", items: { type: "string", maxLength: 240 }, maxItems: 12 },
          note: { type: "string", maxLength: 600 },
        },
        required: ["action"],
        additionalProperties: false,
      },
    });
  }

  if (!readOnly && task.permissions.includes("communicate") && (spec?.communicationPolicy?.send?.length ?? 1) > 0) {
    defs.push({
      id: "mas_send_message",
      kind: "character",
      sideEffect: "side-effecting",
      description: "Send a governed message over the MAS Message Bus to a permitted peer role or group.",
      parameters: {
        type: "object",
        properties: {
          to: { type: "string", maxLength: 120 },
          toBinding: { type: "string", maxLength: 100 },
          type: { type: "string", maxLength: 40 },
          key: { type: "string", maxLength: 120 },
          body: { type: "string", maxLength: 900 },
          replyTo: { type: ["string", "null"], maxLength: 120 },
          refs: { type: "array", items: { type: "string", maxLength: 120 }, maxItems: 8 },
        },
        required: ["type", "key", "body"],
        additionalProperties: false,
      },
    });
  }

  if (!readOnly && task.permissions.includes("publish")) {
    defs.push({
      id: "mas_publish_blackboard",
      kind: "character",
      sideEffect: "side-effecting",
      description: "Publish an observation, hypothesis, finding, decision, or result entry to the shared project Blackboard.",
      parameters: {
        type: "object",
        properties: {
          type: { type: "string", enum: ["task-state", "finding", "hypothesis", "evidence", "observation", "decision", "result"] },
          claim: { type: "string", enum: ["inference", "hypothesis"] },
          body: { type: "string", maxLength: 1500 },
          refs: { type: "array", items: { type: "string", maxLength: 120 }, maxItems: 8 },
          supersedes: { type: ["string", "null"], maxLength: 120 },
        },
        required: ["type", "claim", "body"],
        additionalProperties: false,
      },
    });
  }

  const canSpawn = !readOnly && task.permissions.includes("spawn") && !task.noSpawn
    && (!spec || spec.delegationPolicy.allowManagedSubagents);
  if (canSpawn) {
    defs.push({
      id: "mas_spawn_subagent",
      kind: "character",
      sideEffect: "side-effecting",
      description: "Create an authorized subagent (API, Native, or Programmable driver within parent policy, permission ceiling, and child budget).",
      parameters: {
        type: "object",
        properties: {
          binding: { type: "string", maxLength: 100 },
          role: { type: "string", maxLength: 100 },
          instructions: { type: "string", maxLength: 1200 },
          layer: { type: "string", enum: ["L1", "L2", "L3"] },
          driverKind: { type: "string", enum: ["api", "native", "programmable"] },
          client: { type: "string", enum: ["codex", "antigravity"] },
          goal: { type: "string", maxLength: 1200 },
          permissions: { type: "array", items: { type: "string", maxLength: 100 }, maxItems: 24 },
          callsBudget: { type: "integer", minimum: 0, maximum: 64 },
          costBudget: { type: "integer", minimum: 0, maximum: 1_000_000 },
        },
        required: ["goal"],
        additionalProperties: false,
      },
    });
  }

  if (!readOnly && task.permissions.includes("delegate")) {
    defs.push({
      id: "mas_delegate_task",
      kind: "character",
      sideEffect: "side-effecting",
      description: "Assign a structured subtask, independent verification task, or defect rework task to an authorized subagent or peer, and optionally await its completion.",
      parameters: {
        type: "object",
        properties: {
          agentId: { type: "string", maxLength: 120 },
          binding: { type: "string", maxLength: 100 },
          name: { type: "string", maxLength: 100 },
          input: { type: "string", maxLength: 2200 },
          goal: { type: "string", maxLength: 1200 },
          reason: { type: "string", maxLength: 400 },
          kind: { type: "string", enum: ["model", "tool", "native", "execution-request"] },
          tool: { type: "string", maxLength: 80 },
          harness: { type: "boolean" },
          dependsOn: { type: "array", items: { type: "string", maxLength: 120 }, maxItems: 12 },
          permissions: { type: "array", items: { type: "string", maxLength: 100 }, maxItems: 24 },
          nativePaths: { type: "array", items: { type: "string", maxLength: 240 }, maxItems: 8 },
          nativePurpose: { type: "string", enum: ["work", "review", "revise"] },
          nativeProtocol: { type: "string", enum: ["mas.v1"] },
          replaceTaskId: { type: "string", maxLength: 120 },
          awaitResult: { type: "boolean" },
        },
        required: ["name", "input"],
        additionalProperties: false,
      },
    });
  }

  return defs;
}

function parseJsonCandidate(rawText) {
  if (typeof rawText !== "string") return { ok: false, value: null };
  const trimmed = rawText.trim().replace(/^\x60{3}(?:json)?\s*([\s\S]*?)\s*\x60{3}$/i, "$1").trim();
  if (!trimmed) return { ok: false, value: null };
  try {
    return { ok: true, value: JSON.parse(trimmed) };
  } catch {
    return { ok: false, value: null };
  }
}

function summarizeSettledSubtasks(run, task, harness) {
  const newlySettled = [];
  for (const childId of harness.awaitedTaskIds) {
    if (harness.consumedChildTaskIds.includes(childId)) continue;
    const child = run.graph.tasks.find((t) => t.id === childId);
    if (!child || !["completed", "failed", "blocked"].includes(child.state)) continue;
    harness.consumedChildTaskIds.push(childId);
    const outputs = child.outputRefs
      .map((refId) => run.blackboard.find((e) => e.id === refId))
      .filter(Boolean)
      .map((e) => ({
        id: e.id,
        type: e.type,
        claim: e.claim,
        verification: e.verification,
        body: redact(e.body).slice(0, 600),
      }));
    const childOutcome = {
      taskId: child.id,
      name: redact(child.name),
      agentId: child.agentId,
      kind: child.kind,
      driver: child.native?.programmable ? "programmable" : child.native ? "native" : "api",
      state: child.state,
      failure: child.failure,
      outputRefs: [...child.outputRefs],
      outputs,
      finalOutput: child.harness?.finalOutput ?? child.result ?? null,
    };
    newlySettled.push(childOutcome);
    harness.ledger.observedResults.push({
      kind: "subtask-settled",
      taskId: child.id,
      driver: childOutcome.driver,
      state: child.state,
      outputRefs: [...child.outputRefs],
    });
  }
  return newlySettled;
}

function createApiHarnessController({
  store,
  mutate,
  model,
  tools,
  registry,
  discover,
  commandsForTask,
  availableInbox,
  checkBranch,
  memoryCore = null,
  verifiers = {},
  onSettled,
  now = Date.now,
}) {
  function hasUnsettledAwaitedTasks(run, harness) {
    return harness.awaitedTaskIds.some((childId) => {
      const child = run.graph.tasks.find((t) => t.id === childId);
      return child && !["completed", "failed", "blocked"].includes(child.state);
    });
  }

  async function executeBuiltInAction({ toolId, args, runId, taskId, round }) {
    if (checkBranch) {
      const r=store.get(runId);
      if (r.hybrid) checkBranch(r,find(r.graph.tasks,taskId));
    }
    if (toolId === "mas_working_memory") {
      if (args.action === "search") {
        const snap = store.get(runId);
        const task = find(snap.graph.tasks, taskId);
        const agent = find(snap.agents, task.agentId);
        const spec = assignment.role(snap, agent);
        const found = await retrieveWorkingMemory({
          run: snap,
          agent,
          task,
          spec,
          harness: task.harness,
          query: args.query || "",
          memoryCore,
          isRemoteEndpoint: true,
        });
        return { status: "ok", memory: found };
      }
      return mutate(runId, (run, emit, at) => {
        const task = find(run.graph.tasks, taskId);
        const agent = find(run.agents, task.agentId);
        const spec = assignment.role(run, agent);
        if (args.action === "write_private") {
          if (!args.key || !args.content) fail("TOOL_SCHEMA_INVALID");
          const saved = upsertPrivateMemory(agent, spec, {
            key: args.key,
            content: args.content,
            tags: args.tags,
            taskId: task.id,
            round,
          }, at);
          emit("harness.memory-updated", { taskId: task.id, agentId: agent.id, scope: "agent-private", key: saved.key, round });
          return { status: "ok", saved };
        }
        if (args.action === "delete_private") {
          if (!args.key) fail("TOOL_SCHEMA_INVALID");
          const removed = deletePrivateMemory(agent, spec, args.key, at);
          emit("harness.memory-updated", { taskId: task.id, agentId: agent.id, scope: "agent-private", key: args.key, deleted: removed, round });
          return { status: "ok", deleted: removed };
        }
        if (args.action === "update_plan") {
          const updated = updateTaskWorkingMemory(task.harness, spec, {
            plan: args.plan,
            note: args.note,
            round,
          }, at);
          emit("harness.memory-updated", { taskId: task.id, agentId: agent.id, scope: "task-working", round });
          return { status: "ok", taskMemory: updated };
        }
        fail("TOOL_SCHEMA_INVALID");
      });
    }

    return mutate(runId, (run, emit, at) => {
      const task = find(run.graph.tasks, taskId);
      const api = commandsForTask(run, emit, at, task);
      if (toolId === "mas_send_message") {
        const to = args.to ?? (args.toBinding ? api.instance(args.toBinding) : null);
        if (!to) fail("NO_RECIPIENT");
        const messageId = api.send({
          to,
          type: args.type,
          key: args.key,
          body: args.body,
          replyTo: args.replyTo ?? null,
          refs: args.refs ?? [],
        });
        task.harness.sentMessageIds.push(messageId);
        return { status: "ok", messageId, recipient: to };
      }
      if (toolId === "mas_publish_blackboard") {
        const entryId = api.publish({
          type: args.type,
          claim: args.claim,
          body: args.body,
          refs: args.refs ?? [],
          supersedes: args.supersedes ?? undefined,
        });
        task.harness.publishedEntryIds.push(entryId);
        if (!task.harness.pinnedEvidenceRefs.includes(entryId)) {
          task.harness.pinnedEvidenceRefs.push(entryId);
        }
        return { status: "ok", entryId, verification: "unverified" };
      }
      if (toolId === "mas_spawn_subagent") {
        const spawnSpec = args.binding
          ? {
              binding: args.binding,
              goal: args.goal,
              ...(args.permissions ? { permissions: args.permissions } : {}),
              ...(args.callsBudget != null || args.costBudget != null
                ? { allocation: { calls: args.callsBudget ?? 1, cost: args.costBudget ?? 2000 } }
                : {}),
            }
          : {
              ...(args.layer ? { layer: args.layer } : {}),
              definition: {
                role: args.role || "Managed Subagent",
                instructions: args.instructions || "",
                ...(["native", "programmable"].includes(args.driverKind)
                  ? { kind: "execution", client: args.client }
                  : {}),
              },
              goal: args.goal,
              ...(args.permissions ? { permissions: args.permissions } : {}),
              ...(args.callsBudget != null || args.costBudget != null
                ? { allocation: { calls: args.callsBudget ?? 1, cost: args.costBudget ?? 2000 } }
                : {}),
            };
        const subagentId = api.spawn(spawnSpec);
        task.harness.spawnedAgentIds.push(subagentId);
        return { status: "ok", agentId: subagentId, binding: args.binding ?? subagentId };
      }
      if (toolId === "mas_delegate_task") {
        const targetAgentId = args.agentId ?? (args.binding ? api.instance(args.binding) : null);
        if (!targetAgentId) fail("UNKNOWN_REFERENCE");
        const taskSpec = {
          agentId: targetAgentId,
          name: args.name,
          input: args.input,
          ...(args.goal ? { goal: args.goal } : {}),
          ...(args.reason ? { reason: args.reason } : {}),
          ...(args.kind ? { kind: args.kind } : {}),
          ...(args.tool ? { tool: args.tool } : {}),
          ...(args.harness ? { harness: true } : {}),
          ...(args.dependsOn ? { dependsOn: args.dependsOn } : {}),
          ...(args.permissions ? { permissions: args.permissions } : {}),
          ...(args.kind === "native"
            ? {
                native: {
                  paths: args.nativePaths ?? [],
                  purpose: args.nativePurpose ?? "review",
                  ...(args.nativeProtocol ? { protocol: args.nativeProtocol } : {}),
                },
              }
            : {}),
        };
        const childTaskId = api.task(taskSpec);
        if (args.replaceTaskId) {
          api.replace(args.replaceTaskId, childTaskId, args.reason || "Rework defective subtask");
        }
        task.harness.delegatedTaskIds.push(childTaskId);
        if (args.awaitResult !== false && !task.harness.awaitedTaskIds.includes(childTaskId)) {
          task.harness.awaitedTaskIds.push(childTaskId);
        }
        return {
          status: "ok",
          taskId: childTaskId,
          agentId: targetAgentId,
          awaiting: args.awaitResult !== false,
          replacedTaskId: args.replaceTaskId ?? null,
        };
      }
      fail("TOOL_UNAVAILABLE");
    });
  }

  // Reconcile any interrupted tool executions or completed subtasks on task wake-up / recovery.
  async function recoverTaskIfNeeded(runId, taskId) {
    const initialRun = store.get(runId);
    const initialTask = find(initialRun.graph.tasks, taskId);
    if (!initialTask.harness) return { ok: true };

    const dispatched = initialTask.harness.toolExecutions.filter((e) => e.status === "dispatched");
    if (dispatched.length > 0) {
      const workingCopy = structuredClone(initialTask.harness.toolExecutions);
      const reconciliation = await reconcileInterruptedTools({
        executions: workingCopy,
        tools,
        registry,
        context: { runId, taskId, projectId: initialRun.projectId, now },
      });
      return mutate(runId, (run, emit, at) => {
        const task = find(run.graph.tasks, taskId);
        task.harness.toolExecutions = workingCopy;
        task.harness.recoveryHistory.push({
          at,
          kind: "tool-reconciliation",
          actions: reconciliation.actions,
          blocked: reconciliation.blocked,
        });
        for (const act of reconciliation.actions) {
          if (act.resolution === "blocked-uncertain") {
            emit("tool.uncertain", { taskId, agentId: task.agentId, executionId: act.executionId, tool: act.toolId });
          } else {
            emit("harness.recovered", { taskId, agentId: task.agentId, executionId: act.executionId, resolution: act.resolution });
          }
        }
        if (reconciliation.blocked) {
          task.harness.status = "blocked";
          task.claim = null;
          task.state = "blocked";
          task.failure = "TOOL_OUTCOME_UNCERTAIN";
          emit("task.blocked", { taskId: task.id, agentId: task.agentId, failure: task.failure });
          return { ok: false, blocked: true, reason: "TOOL_OUTCOME_UNCERTAIN" };
        }
        return { ok: true };
      });
    }
    return { ok: true };
  }

  // Execute or resume the pendingRound's tool calls with pre-execution fencing, parallel safe
  // batching, deduplication, approval gating, and immediate post-execution receipt persistence.
  async function processPendingToolRound(runId, taskId, signal) {
    const snap = store.get(runId);
    const snapTask = find(snap.graph.tasks, taskId);
    const pending = snapTask.harness?.pendingRound;
    if (!pending) return { status: "no-pending-round" };
    const snapAgent = find(snap.agents, snapTask.agentId);
    const snapSpec = assignment.role(snap, snapAgent);
    const readOnly = Boolean(snapSpec?.permissionPolicy?.readOnly);
    const effectiveTools = snapAgent.binding?.tools?.effective?.filter((id) => snapTask.permissions.includes(`tool:${id}`))
      ?? Object.keys(tools).filter((id) => snapTask.permissions.includes(`tool:${id}`));
    const builtIns = buildGovernedRuntimeTools({ run: snap, agent: snapAgent, task: snapTask, spec: snapSpec });
    const builtInMap = new Map(builtIns.map((d) => [d.id, d]));

    // Step 1: Plan & validate any tool calls in pending.toolCalls that don't yet have an execution record
    const approvalNeeded = mutate(runId, (run, emit, at) => {
      const task = find(run.graph.tasks, taskId);
      const harness = task.harness;
      const currentPending = harness.pendingRound;
      let waitingApproval = false;

      for (const call of currentPending.toolCalls) {
        let record = harness.toolExecutions.find((e) => e.round === currentPending.round && e.wireCallId === call.id);
        if (record) {
          if (record.status === "pending-approval") {
            const decision = harness.approvals[record.executionId];
            if (!decision) {
              waitingApproval = true;
              continue;
            }
            if (decision.approved === false) {
              const deniedPayload = serializeGovernedToolResult({
                ok: false,
                code: "TOOL_APPROVAL_DENIED",
                reason: decision.reason || "Denied by user/host policy",
              });
              record.status = "failed";
              record.error = "TOOL_APPROVAL_DENIED";
              record.receiptCommitted = true;
              record.resultText = deniedPayload.text;
              record.resultDigest = deniedPayload.digest;
              record.endedAt = at;
              emit("tool.denied", { taskId: task.id, agentId: task.agentId, executionId: record.executionId, tool: record.toolId });
            } else {
              record.status = "planned";
              record.approvalId = decision.approvalId ?? "approved";
              currentPending.approvedActions.push({ executionId: record.executionId, toolId: record.toolId, sideEffect: record.sideEffect, approved: true });
              harness.ledger.approvedActions.push({ executionId: record.executionId, round: currentPending.round, toolId: record.toolId, sideEffect: record.sideEffect, approved: true });
              emit("tool.approved", { taskId: task.id, agentId: task.agentId, executionId: record.executionId, tool: record.toolId });
            }
          }
          continue;
        }

        const toolId = call.name;
        const builtIn = builtInMap.get(toolId);
        const regMeta = registry.find((t) => t.id === toolId);
        const meta = builtIn || regMeta;
        const sideEffect = meta?.sideEffect ?? "read-only";
        const executionId = newExecutionId();

        // Check registration & permissions (blocks unregistered command attempts!)
        if (!builtIn) {
          if (!regMeta) {
            const errPayload = serializeGovernedToolResult({ ok: false, code: "UNREGISTERED_TOOL", tool: toolId });
            record = {
              executionId, wireCallId: call.id, round: currentPending.round, toolId, sideEffect: "unknown",
              args: null, argsDigest: digest(call.arguments || ""), dedupeKey: null,
              status: "failed", receiptCommitted: true, resultText: errPayload.text, resultDigest: errPayload.digest,
              error: "UNREGISTERED_TOOL", startedAt: at, endedAt: at,
            };
            harness.toolExecutions.push(record);
            currentPending.rejectedActions.push({ wireCallId: call.id, toolId, reason: "UNREGISTERED_TOOL" });
            emit("tool.rejected", { taskId: task.id, agentId: task.agentId, executionId, tool: toolId, reason: "UNREGISTERED_TOOL" });
            continue;
          }
          const perm = canExecuteToolInRole({
            toolMeta: { ...regMeta, sideEffect },
            effectiveTools,
            taskPermissions: task.permissions,
            readOnly,
          });
          if (!perm.ok) {
            const errPayload = serializeGovernedToolResult({ ok: false, code: perm.code, tool: toolId });
            record = {
              executionId, wireCallId: call.id, round: currentPending.round, toolId, sideEffect,
              args: null, argsDigest: digest(call.arguments || ""), dedupeKey: null,
              status: "failed", receiptCommitted: true, resultText: errPayload.text, resultDigest: errPayload.digest,
              error: perm.code, startedAt: at, endedAt: at,
            };
            harness.toolExecutions.push(record);
            currentPending.rejectedActions.push({ wireCallId: call.id, toolId, reason: perm.code });
            emit("tool.rejected", { taskId: task.id, agentId: task.agentId, executionId, tool: toolId, reason: perm.code });
            continue;
          }
        }

        // JSON Schema argument validation
        const parsed = parseAndValidateToolArguments(call.arguments, meta.parameters);
        if (!parsed.ok) {
          const errPayload = serializeGovernedToolResult({ ok: false, code: parsed.code, error: parsed.error });
          record = {
            executionId, wireCallId: call.id, round: currentPending.round, toolId, sideEffect,
            args: null, argsDigest: digest(call.arguments || ""), dedupeKey: null,
            status: "failed", receiptCommitted: true, resultText: errPayload.text, resultDigest: errPayload.digest,
            error: parsed.code, startedAt: at, endedAt: at,
          };
          harness.toolExecutions.push(record);
          currentPending.rejectedActions.push({ wireCallId: call.id, toolId, reason: parsed.code });
          emit("tool.rejected", { taskId: task.id, agentId: task.agentId, executionId, tool: toolId, reason: parsed.code });
          continue;
        }

        const argsDigest = digest(parsed.value);
        const dedupeKey = toolDedupeKey(task.id, toolId, parsed.value);

        // Side-effect deduplication: never repeat an already completed non-idempotent side effect with identical args!
        if (!isParallelSafe(sideEffect) && !toolId.startsWith(HARNESS_TOOL_PREFIX)) {
          const priorCompleted = harness.toolExecutions.find(
            (e) => e.dedupeKey === dedupeKey && e.status === "completed" && e.receiptCommitted
          );
          if (priorCompleted) {
            record = {
              executionId, wireCallId: call.id, round: currentPending.round, toolId, sideEffect,
              args: parsed.value, argsDigest, dedupeKey,
              status: "completed", receiptCommitted: true, deduplicated: true,
              deduplicatedFrom: priorCompleted.executionId,
              resultText: priorCompleted.resultText, resultDigest: priorCompleted.resultDigest,
              startedAt: at, endedAt: at,
            };
            harness.toolExecutions.push(record);
            currentPending.approvedActions.push({ executionId, toolId, sideEffect, deduplicated: true });
            harness.ledger.approvedActions.push({ executionId, round: currentPending.round, toolId, sideEffect, deduplicated: true });
            emit("tool.deduplicated", {
              taskId: task.id, agentId: task.agentId, executionId, priorExecutionId: priorCompleted.executionId, tool: toolId,
            });
            continue;
          }
        }

        // Duplicate identical read-only/idempotent call loop guard across rounds
        const priorIdenticalCount = harness.toolExecutions.filter(
          (e) => e.dedupeKey === dedupeKey && e.round < currentPending.round
        ).length;
        if (priorIdenticalCount >= harness.config.maxIdenticalCalls) {
          fail("DUPLICATE_TOOL_CALL_LOOP");
        }

        const needsApproval = sideEffect === "approval-required";
        record = {
          executionId,
          wireCallId: call.id,
          round: currentPending.round,
          toolId,
          sideEffect,
          args: parsed.value,
          argsDigest,
          dedupeKey,
          status: needsApproval ? "pending-approval" : "planned",
          receiptCommitted: false,
          deduplicated: false,
          reconciled: false,
          resultText: null,
          resultDigest: null,
          error: null,
          startedAt: at,
          endedAt: null,
        };
        harness.toolExecutions.push(record);
        if (needsApproval) {
          waitingApproval = true;
          emit("tool.approval-requested", {
            taskId: task.id, agentId: task.agentId, executionId, tool: toolId, argsDigest,
          });
        } else {
          currentPending.approvedActions.push({ executionId, toolId, sideEffect });
          harness.ledger.approvedActions.push({ executionId, round: currentPending.round, toolId, sideEffect });
        }
      }

      if (waitingApproval) {
        harness.status = "awaiting-approval";
        task.claim = null;
        task.state = "awaiting-approval";
        emit("harness.waiting-approval", { taskId: task.id, agentId: task.agentId, round: currentPending.round });
        return true;
      }
      harness.status = "executing-tools";
      emit("harness.tools-planned", { taskId: task.id, agentId: task.agentId, round: currentPending.round });
      return false;
    });

    if (approvalNeeded) return { status: "awaiting-approval" };

    // Step 2: Execute planned/retryable tool records (parallelizing read-only/idempotent calls, fencing side-effecting calls)
    const afterPlanSnap = store.get(runId);
    const plannedTask = find(afterPlanSnap.graph.tasks, taskId);
    const toRun = plannedTask.harness.toolExecutions.filter(
      (e) => e.round === plannedTask.harness.pendingRound.round && ["planned", "retryable"].includes(e.status)
    );

    const parallelBatch = toRun.filter((e) => isParallelSafe(e.sideEffect) && !e.toolId.startsWith(HARNESS_TOOL_PREFIX));
    const sequentialBatch = toRun.filter((e) => !parallelBatch.includes(e));

    async function executeOneRecord(record) {
      signal?.throwIfAborted();
      const startedAt = now();
      // Durable pre-execution fence in SQLite BEFORE side effect occurs
      const claimed = mutate(runId, (run, emit, at) => {
        const task = find(run.graph.tasks, taskId);
        const target = task.harness.toolExecutions.find((e) => e.executionId === record.executionId);
        if (durable.held(task) || run.state !== 'running' || at >= run.deadline || !target || !["planned", "retryable"].includes(target.status)) return false;
        target.status = "dispatched";
        target.startedAt = at;
        emit("tool.dispatched", {
          taskId: task.id, agentId: task.agentId, executionId: target.executionId,
          wireCallId: target.wireCallId, tool: target.toolId, sideEffect: target.sideEffect,
        });
        return true;
      });
      if (!claimed) return;

      const regMeta = registry.find((t) => t.id === record.toolId);
      const timeoutMs = Math.min(
        regMeta?.timeoutMs ?? DEFAULT_TOOL_TIMEOUT_MS,
        Math.max(50, afterPlanSnap.deadline - now())
      );

      let outcomeStatus = "completed";
      let outcomeError = null;
      let rawOutput;
      try {
        if (record.toolId.startsWith(HARNESS_TOOL_PREFIX)) {
          rawOutput = await runWithTimeout(
            () => executeBuiltInAction({
              toolId: record.toolId,
              args: record.args,
              runId,
              taskId,
              round: record.round,
            }),
            signal,
            timeoutMs
          );
        } else {
          const fn = Object.hasOwn(tools, record.toolId) ? tools[record.toolId] : null;
          if (!fn) fail("TOOL_UNAVAILABLE");
          rawOutput = await runWithTimeout(
            (toolSignal) => fn(structuredClone(record.args), {
              signal: toolSignal,
              executionId: record.executionId,
              taskId,
              agentId: plannedTask.agentId,
              runId,
              projectId: afterPlanSnap.projectId,
              round: record.round,
            }),
            signal,
            timeoutMs
          );
        }
      } catch (err) {
        if (signal?.aborted) throw err;
        // Policy / scope / budget errors raised by built-in MAS commands fail the task closed
        if (record.toolId.startsWith(HARNESS_TOOL_PREFIX) && err?.code) {
          throw err;
        }
        if (store.get(runId).durable && !isParallelSafe(record.sideEffect) &&
            (err?.name === "TimeoutError" || ["ETIMEDOUT","ECONNRESET","NETWORK_ERROR"].includes(err?.code))) {
          // A timeout is not a negative receipt. Keep the durable dispatch fence.
          mutate(runId, (run, emit) => {
            const t = find(run.graph.tasks,taskId);
            t.waitReason = "TOOL_OUTCOME_UNCERTAIN";
            emit("tool.uncertain",{taskId,executionId:record.executionId,tool:record.toolId});
          });
          return;
        }
        outcomeStatus = "failed";
        outcomeError = err?.name === "TimeoutError" ? "TOOL_TIMEOUT" : (err?.code || "TOOL_EXECUTION_ERROR");
        rawOutput = {
          ok: false,
          code: outcomeError,
          error: redact(String(err?.message || outcomeError)).slice(0, 400),
        };
      }

      const formatted = serializeGovernedToolResult(rawOutput);
      // Immediate post-execution receipt commit to SQLite BEFORE next tool or next model round!
      mutate(runId, (run, emit, at) => {
        const task = find(run.graph.tasks, taskId);
        const harness = task.harness;
        const target = harness.toolExecutions.find((e) => e.executionId === record.executionId);
        if (!target) return;
        target.status = outcomeStatus;
        target.receiptCommitted = true;
        target.resultText = formatted.text;
        target.resultDigest = formatted.digest;
        target.truncated = formatted.truncated;
        target.error = outcomeError;
        target.endedAt = at;
        harness.usage.toolCalls++;
        run.usage.toolCalls = (run.usage.toolCalls ?? 0) + 1;
        harness.ledger.executedActions.push({
          executionId: target.executionId,
          round: target.round,
          toolId: target.toolId,
          sideEffect: target.sideEffect,
          status: outcomeStatus,
          durationMs: Math.max(0, at - startedAt),
        });
        harness.ledger.observedResults.push({
          kind: "tool-receipt",
          executionId: target.executionId,
          toolId: target.toolId,
          status: outcomeStatus,
          resultDigest: formatted.digest,
        });
        emit(outcomeStatus === "completed" ? "tool.completed" : "tool.failed", {
          taskId: task.id,
          agentId: task.agentId,
          executionId: target.executionId,
          wireCallId: target.wireCallId,
          tool: target.toolId,
          sideEffect: target.sideEffect,
          outcome: outcomeStatus,
          reason: outcomeError,
          resultDigest: formatted.digest,
          elapsedMs: Math.max(0, at - startedAt),
        });
      });
    }

    if (parallelBatch.length > 0) {
      await Promise.all(parallelBatch.map((rec) => executeOneRecord(rec)));
    }
    for (const rec of sequentialBatch) {
      await executeOneRecord(rec);
    }

    // Step 3: Commit completed pendingRound into harness.rounds and check if awaiting async subtasks
    return mutate(runId, (run, emit, at) => {
      const task = find(run.graph.tasks, taskId);
      const harness = task.harness;
      if (durable.park(task, emit)) return { status: "parked" };
      const doneRound = harness.pendingRound;
      if (!doneRound) return { status: "ready" };
      const roundExecs = doneRound.toolCalls.map((call) =>
        harness.toolExecutions.find((e) => e.round === doneRound.round && e.wireCallId === call.id)
      );
      const toolResults = roundExecs.map((e) => ({
        executionId: e.executionId,
        wireCallId: e.wireCallId,
        toolId: e.toolId,
        sideEffect: e.sideEffect,
        status: e.status,
        resultDigest: e.resultDigest,
        content: e.resultText ?? JSON.stringify({ ok: false, code: "MISSING_RECEIPT" }),
      }));
      harness.rounds.push({
        round: doneRound.round,
        attemptId: doneRound.attemptId,
        requestDigest: doneRound.requestDigest,
        contextMetrics: doneRound.contextMetrics,
        assistantContent: doneRound.assistantContent,
        reasoningContent: doneRound.reasoningContent ?? null,
        modelIntent: doneRound.modelIntent,
        approvedActions: doneRound.approvedActions,
        rejectedActions: doneRound.rejectedActions,
        toolCalls: doneRound.toolCalls,
        toolResults,
        apiRun: doneRound.apiRun,
        usage: doneRound.usage,
        startedAt: doneRound.startedAt,
        endedAt: at,
      });
      harness.pendingRound = null;
      harness.pendingPromptNote = null;
      emit("harness.checkpoint", {
        taskId: task.id,
        agentId: task.agentId,
        round: doneRound.round,
        phase: "tools-settled",
        toolCount: toolResults.length,
      });

      if (hasUnsettledAwaitedTasks(run, harness)) {
        harness.status = "awaiting-subtasks";
        task.claim = null;
        task.state = "awaiting-subtasks";
        emit("harness.waiting-subtasks", {
          taskId: task.id,
          agentId: task.agentId,
          awaitedTaskIds: [...harness.awaitedTaskIds],
        });
        return { status: "awaiting-subtasks" };
      }

      harness.status = "ready";
      return { status: "continue" };
    });
  }

  // Objective acceptance check on proposed completion — never trusts model prose alone!
  async function evaluateCompletion(runId, taskId, rawContent, roundNum) {
    const snap = store.get(runId);
    const task = find(snap.graph.tasks, taskId);
    const agent = find(snap.agents, task.agentId);
    const spec = assignment.role(snap, agent);
    const harness = task.harness;
    const cfg = harness.config;

    // 1. Validate structured output schema if configured
    let parsedValue = null;
    const jsonAttempt = parseJsonCandidate(rawContent);
    if (cfg.outputSchema) {
      if (!jsonAttempt.ok) {
        return { ok: false, retryableFormat: true, code: "OUTPUT_FORMAT_ERROR", reason: "Expected valid JSON object matching outputSchema." };
      }
      const validated = parseAndValidateToolArguments(jsonAttempt.value, cfg.outputSchema);
      if (!validated.ok) {
        return { ok: false, retryableFormat: true, code: "OUTPUT_FORMAT_ERROR", reason: validated.error };
      }
      parsedValue = validated.value;
    } else if (jsonAttempt.ok) {
      parsedValue = jsonAttempt.value;
    }

    // 2. Check required tool executions
    for (const reqTool of cfg.requireTools) {
      const executed = harness.toolExecutions.some((e) => e.toolId === reqTool && e.status === "completed");
      if (!executed) {
        return {
          ok: false,
          retryableVerification: true,
          code: "UNVERIFIED_COMPLETION",
          reason: `Required tool "${reqTool}" has not been executed successfully.`,
        };
      }
    }

    // 3. Check independent verification policy (role cannot self-certify without independent agent evidence)
    if (spec?.verificationPolicy?.independent) {
      const independentSources = [
        ...task.dependsOn,
        ...harness.consumedChildTaskIds,
      ]
        .map((id) => snap.graph.tasks.find((t) => t.id === id))
        .filter((t) => t && t.state === "completed" && t.agentId !== task.agentId);
      if (!independentSources.length) {
        return {
          ok: false,
          retryableVerification: false,
          code: "INDEPENDENT_REVIEW_REQUIRED",
          reason: "Role verificationPolicy.independent requires completed evidence from an independent agent.",
        };
      }
    }

    // 4. Check required evidence gate
    const completedToolCount = harness.toolExecutions.filter((e) => e.status === "completed").length;
    const hasEvidence = completedToolCount > 0
      || harness.consumedChildTaskIds.length > 0
      || harness.publishedEntryIds.length > 0
      || task.dependsOn.some((id) => (snap.graph.tasks.find((t) => t.id === id)?.outputRefs?.length ?? 0) > 0);
    if (cfg.requireEvidence && !hasEvidence) {
      return {
        ok: false,
        retryableVerification: true,
        code: "UNVERIFIED_COMPLETION",
        reason: "Model self-reported completion without any tool execution, child receipt, or Blackboard evidence.",
      };
    }

    // 5. Run deterministic acceptance verifier if configured
    if (cfg.verifier) {
      const verifierFn = Object.hasOwn(verifiers, cfg.verifier)
        ? verifiers[cfg.verifier]
        : (Object.hasOwn(tools, cfg.verifier) ? tools[cfg.verifier] : null);
      if (!verifierFn) fail("TOOL_UNAVAILABLE");
      const verdict = await verifierFn({
        run: snap,
        task,
        agent,
        output: parsedValue ?? rawContent,
        rawContent,
        toolExecutions: structuredClone(harness.toolExecutions),
        childOutcomes: harness.consumedChildTaskIds.map((id) => find(snap.graph.tasks, id)),
        blackboard: snap.blackboard.filter((e) => e.current !== false),
        criteria: harness.contextState.pinnedState?.acceptanceCriteria ?? [],
      });
      if (!verdict || verdict.ok !== true) {
        return {
          ok: false,
          retryableVerification: verdict?.allowRetry === true,
          code: "VERIFICATION_FAILED",
          reason: verdict?.reason || "Deterministic acceptance verifier rejected the proposed output.",
          details: verdict?.result ?? null,
        };
      }
      return {
        ok: true,
        parsedValue,
        verification: {
          status: "verified",
          verified: true,
          verifier: cfg.verifier,
          round: roundNum,
          details: verdict.result ?? null,
          artifact: verdict.artifact ?? null,
        },
      };
    }

    return {
      ok: true,
      parsedValue,
      verification: {
        status: hasEvidence ? "evidence-backed" : "model-self-reported",
        verified: false,
        verifier: null,
        round: roundNum,
      },
    };
  }

  // Main execution loop for a claimed API Harness task
  async function executeHarnessTask(runId, work, { signal }) {
    const taskId = work.task.id;

    // 1. Reconcile any interrupted tool executions from a previous crash/restart
    const rec = await recoverTaskIfNeeded(runId, taskId);
    if (rec.blocked) return;

    // 2. If there is an unfinished pendingRound (e.g. resumed after tool approval or crash after model response),
    // finish its tool executions first without re-calling the previous model round!
    if (store.get(runId).graph.tasks.find((t) => t.id === taskId)?.harness?.pendingRound) {
      const pendingRes = await processPendingToolRound(runId, taskId, signal);
      if (pendingRes.status === "awaiting-approval" || pendingRes.status === "awaiting-subtasks") return;
    }

    // 3. Multi-round Agent Loop
    for (;;) {
      signal?.throwIfAborted();
      const snap = store.get(runId);
      if (snap.state !== "running") return;
      const snapTask = find(snap.graph.tasks, taskId);
      if (snapTask.state !== "running") return;
      if (durable.held(snapTask)) {
        mutate(runId, (run, emit) => durable.park(find(run.graph.tasks, taskId), emit));
        return;
      }
      const snapAgent = find(snap.agents, snapTask.agentId);
      const snapSpec = assignment.role(snap, snapAgent);
      const snapDef = find(snap.definitions, snapAgent.definitionId);
      const harness = snapTask.harness;

      // Consume any newly settled child subtask outcomes before building context
      mutate(runId, (run, emit) => {
        const t = find(run.graph.tasks, taskId);
        const newlySettled = summarizeSettledSubtasks(run, t, t.harness);
        if (newlySettled.length) {
          t.harness.pendingPromptNote = `Subtasks settled: ${JSON.stringify(newlySettled)}`;
          emit("harness.subtasks-consumed", {
            taskId: t.id,
            agentId: t.agentId,
            settledTaskIds: newlySettled.map((s) => s.taskId),
          });
        }
      });

      const currentSnap = store.get(runId);
      const currentTask = find(currentSnap.graph.tasks, taskId);
      const currentAgent = find(currentSnap.agents, currentTask.agentId);
      const currentSpec = assignment.role(currentSnap, currentAgent);
      const currentHarness = currentTask.harness;

      if (hasUnsettledAwaitedTasks(currentSnap, currentHarness)) {
        mutate(runId, (run, emit) => {
          const t = find(run.graph.tasks, taskId);
          t.harness.status = "awaiting-subtasks";
          t.claim = null;
          t.state = "awaiting-subtasks";
          emit("harness.waiting-subtasks", { taskId: t.id, agentId: t.agentId, awaitedTaskIds: [...t.harness.awaitedTaskIds] });
        });
        return;
      }

      if (currentHarness.round >= currentHarness.config.maxRounds) {
        mutate(runId, (run, emit, at) => {
          const t = find(run.graph.tasks, taskId);
          t.harness.status = "failed";
          onSettled(run, t, null, "MAX_AGENT_ROUNDS", emit, at);
        });
        return;
      }

      const nextRound = currentHarness.round + 1;
      const pinnedSelection = currentAgent.binding?.modelSelection ?? currentSnap.model;
      const selection = {
        profileId: pinnedSelection.profileId,
        model: pinnedSelection.model,
        effort: pinnedSelection.effort,
        identity: pinnedSelection.identity,
      };
      const discovered = currentSpec ? discover(currentSpec.driver) : {};
      const capabilities = pinnedSelection?.capabilities ?? discovered?.modelCapabilities ?? model?.capabilitiesFor?.({ kind: "api", ...selection }) ?? null;

      // Retrieve Working Memory across the 5 distinct scopes
      const workingMemory = await retrieveWorkingMemory({
        run: currentSnap,
        agent: currentAgent,
        task: currentTask,
        spec: currentSpec,
        harness: currentHarness,
        memoryCore,
        isRemoteEndpoint: true,
      });

      // Assemble effective domain tools + governed MAS runtime tools
      const effectiveToolIds = currentAgent.binding?.tools?.effective?.filter((id) => currentTask.permissions.includes(`tool:${id}`))
        ?? Object.keys(tools).filter((id) => currentTask.permissions.includes(`tool:${id}`));
      const domainToolDefs = registry
        .filter((t) => effectiveToolIds.includes(t.id))
        .map(buildOpenAiToolDefinition);
      const runtimeToolDefs = buildGovernedRuntimeTools({
        run: currentSnap,
        agent: currentAgent,
        task: currentTask,
        spec: currentSpec,
      }).map(buildOpenAiToolDefinition);
      const allToolSchemas = capabilities?.tools === false ? [] : [...domainToolDefs, ...runtimeToolDefs];
      const isFinalRound = nextRound >= currentHarness.config.maxRounds;
      const missingRequiredTools = (currentHarness.config.requireTools || []).some(
        (reqId) => !currentHarness.toolExecutions.some((e) => e.toolId === reqId && e.status === "completed")
      );
      // On the final allowed reasoning round (when no required tools remain unexecuted),
      // withhold optional tool schemas so the model synthesizes its final response cleanly
      // instead of invoking another tool and terminating with MAX_AGENT_ROUNDS.
      const roundToolSchemas = isFinalRound && !missingRequiredTools ? [] : allToolSchemas;
      const effectivePendingNote = isFinalRound && !missingRequiredTools && currentHarness.round > 0
        ? [currentHarness.pendingPromptNote, "Final reasoning round: synthesize your findings and provide your complete final answer now without calling additional tools."]
            .filter(Boolean).join("\n")
        : currentHarness.pendingPromptNote;

      const inboxMessages = availableInbox(currentSnap, currentTask);
      const remainingCap = remainingAllocation(currentSnap, currentAgent);

      // Optional budgeted model-assisted compaction callback (charges real budget, NEVER hidden!)
      const summarizeFn = currentHarness.config.compactionMode === "model-assisted"
        ? async ({ compactedRounds, goal }) => {
            const sumPrompt = [
              { role: "system", content: "Summarize prior tool round outcomes into concise factual bullet points under 120 words. Preserve exact numbers and IDs." },
              { role: "user", content: JSON.stringify({ goal, compactedRounds }) },
            ];
            const sumReserve = estimatePayloadTokens(sumPrompt, []) + 160;
            const admitted = mutate(runId, (run, emit) => {
              const ag = find(run.agents, currentTask.agentId);
              const cap = remainingAllocation(run, ag);
              if (
                !assignment.available(run, ag, sumReserve, "model")
                || run.usage.modelCalls + (run.usage.nativeDispatches ?? 0) >= run.budget.calls
                || run.usage.cost + sumReserve > run.budget.cost
                || cap.calls < 1
                || cap.cost < sumReserve
              ) {
                return false;
              }
              run.usage.modelCalls++;
              run.usage.cost += sumReserve;
              if (ag.spent) {
                ag.spent.calls++;
                ag.spent.cost += sumReserve;
              }
              emit("context.compaction-request", { taskId, agentId: ag.id, reserve: sumReserve });
              return true;
            });
            if (!admitted) return null;
            const res = await model({
              selection,
              messages: sumPrompt,
              signal,
              maxOutputTokens: 160,
              projectId: currentSnap.projectId,
              agentId: currentTask.agentId,
            });
            const actualTokens = Number.isSafeInteger(res?.usage?.total) ? res.usage.total : sumReserve;
            mutate(runId, (run, emit) => {
              const t = find(run.graph.tasks, taskId);
              const ag = find(run.agents, t.agentId);
              run.usage.cost += actualTokens - sumReserve;
              if (ag.spent) ag.spent.cost += actualTokens - sumReserve;
              if (Number.isSafeInteger(res?.usage?.total)) run.usage.knownTokens += res.usage.total;
              else run.usage.unknownCalls++;
              t.harness.usage.compaction.calls++;
              t.harness.usage.compaction.tokens += actualTokens;
              run.usage.compactionCalls = (run.usage.compactionCalls ?? 0) + 1;
              run.usage.compactionTokens = (run.usage.compactionTokens ?? 0) + actualTokens;
              emit("context.compaction-finished", { taskId, agentId: ag.id, tokens: actualTokens });
            });
            return { summary: res.content, tokens: actualTokens };
          }
        : null;

      let builtContext;
      try {
        builtContext = await buildRoleContext({
          run: currentSnap,
          agent: currentAgent,
          task: currentTask,
          spec: currentSpec,
          definition: snapDef,
          harness: {
            ...currentHarness,
            pendingPromptNote: effectivePendingNote,
            maxContextTokens: currentHarness.config.maxContextTokens,
            compactionMode: currentHarness.config.compactionMode,
          },
          workingMemory,
          inboxMessages,
          toolSchemas: roundToolSchemas,
          effectiveTools: roundToolSchemas.map((d) => d.function.name),
          capabilities,
          maxOutputTokens: currentSnap.budget.outputTokens,
          remainingBudget: remainingCap,
          summarizeFn,
        });
      } catch (ctxErr) {
        mutate(runId, (run, emit, at) => {
          const t = find(run.graph.tasks, taskId);
          t.harness.status = "failed";
          onSettled(run, t, null, ctxErr?.code || "CONTEXT_BUDGET_EXCEEDED", emit, at);
        });
        return;
      }

      // Reserve model round budget (round 1 uses work.attempt.reserve if first claim; subsequent rounds reserve fresh budget!)
      const isInitialClaimRound = nextRound === 1 && currentHarness.usage.modelCalls === 0 && work.attempt?.usedForRound1 !== true;
      if (isInitialClaimRound && work.attempt) work.attempt.usedForRound1 = true;
      const roundReserve = isInitialClaimRound
        ? work.attempt.reserve
        : builtContext.metrics.estimatedInputTokens + builtContext.metrics.reservedOutputTokens + 32;
      const roundAttemptId = isInitialClaimRound ? work.attempt.id : randomUUID();

      const budgetAdmitted = mutate(runId, (run, emit, at) => {
        const t = find(run.graph.tasks, taskId);
        const ag = find(run.agents, t.agentId);
        t.harness.contextState.pinnedState = builtContext.pinnedState;
        t.harness.contextState.compactedRounds = builtContext.compactedRounds;
        t.harness.contextState.modelSummary = builtContext.modelSummary;
        t.harness.contextState.lastMetrics = builtContext.metrics;
        emit("context.built", {
          taskId: t.id,
          agentId: ag.id,
          round: nextRound,
          metrics: builtContext.metrics,
        });
        if (builtContext.metrics.pruned) {
          emit("context.pruned", {
            taskId: t.id,
            agentId: ag.id,
            round: nextRound,
            steps: builtContext.metrics.pruningSteps,
          });
        }
        if (builtContext.compactionEvent) {
          t.harness.contextState.compactions.push({ round: nextRound, ...builtContext.compactionEvent });
          t.harness.usage.compaction.savedTokens += builtContext.compactionEvent.savedTokens;
          emit("context.compacted", {
            taskId: t.id,
            agentId: ag.id,
            round: nextRound,
            ...builtContext.compactionEvent,
          });
        }

        if (!isInitialClaimRound) {
          const cap = remainingAllocation(run, ag);
          if (
            !assignment.available(run, ag, roundReserve, "model", true)
            || run.usage.modelCalls + (run.usage.nativeDispatches ?? 0) >= run.budget.calls
            || run.usage.cost + roundReserve > run.budget.cost
            || cap.calls < 1
            || cap.cost < roundReserve
          ) {
            return { ok: false, reason: "MODEL_BUDGET" };
          }
          run.usage.modelCalls++;
          run.usage.cost += roundReserve;
          if (ag.spent) {
            ag.spent.calls++;
            ag.spent.cost += roundReserve;
          }
          emit("attempt.started", {
            taskId: t.id,
            agentId: ag.id,
            attemptId: roundAttemptId,
            kind: "model",
            round: nextRound,
            reserve: roundReserve,
            leaseUntil: t.claim?.until ?? run.deadline,
            inbox: inboxMessages.map((m) => m.id),
          });
        }

        t.harness.status = "running-model";
        t.harness.inFlightAttemptId = roundAttemptId;
        t.harness.inFlightRound = nextRound;
        if (t.dispatch) {
          Object.assign(t.dispatch, {
            profileId: selection.profileId,
            model: selection.model,
            effort: selection.effort,
            requestDigest: digest(builtContext.messages),
            contextMetrics: builtContext.metrics,
            visibleRequest: {
              round: nextRound,
              system: redact(builtContext.messages[0].content),
              pinnedTask: builtContext.pinnedState.originalTask,
              effectivePermissions: builtContext.pinnedState.effectivePermissions,
              toolNames: roundToolSchemas.map((d) => d.function.name),
              messageCount: builtContext.messages.length,
            },
          });
        }
        return { ok: true, startedAt: at };
      });

      if (!budgetAdmitted.ok) {
        mutate(runId, (run, emit, at) => {
          const t = find(run.graph.tasks, taskId);
          t.harness.status = "failed";
          onSettled(run, t, null, budgetAdmitted.reason, emit, at, { alreadySettledAttempt: !isInitialClaimRound });
        });
        return;
      }

      // Execute Model HTTP Call for this round
      const roundStartedAt = budgetAdmitted.startedAt;
      let modelRes;
      let modelErr = null;
      try {
        modelRes = await model({
          selection,
          messages: builtContext.messages,
          ...(roundToolSchemas.length ? { tools: roundToolSchemas } : {}),
          signal,
          maxOutputTokens: builtContext.metrics.reservedOutputTokens,
          projectId: currentSnap.projectId,
          agentId: currentTask.agentId,
        });
      } catch (err) {
        modelErr = err;
      }

      if (modelErr) {
        const failureCode = classifyModelFailure(modelErr, signal);
        const errApiRun = modelErr.apiRun ?? null;
        mutate(runId, (run, emit, at) => {
          const t = find(run.graph.tasks, taskId);
          if (run.state === "paused") {
            // Preserve completed tool rounds cleanly when user pauses mid-flight!
            t.harness.status = "ready";
            t.harness.inFlightAttemptId = null;
            t.harness.inFlightRound = null;
            run.usage.cost -= roundReserve;
            const ag = find(run.agents, t.agentId);
            if (ag.spent) ag.spent.cost -= roundReserve;
            t.claim = null;
            t.state = "pending";
            emit("harness.paused", { taskId: t.id, agentId: t.agentId, round: nextRound });
            return;
          }
          if (run.state !== "running") return;
          const elapsed = Math.max(0, at - roundStartedAt);
          const tokens = errApiRun?.usage ?? null;
          const actualTotal = accumulateUsage(t.harness.usage, tokens, roundReserve, elapsed);
          const settledCost = actualTotal ?? roundReserve;
          run.usage.cost += settledCost - roundReserve;
          const ag = find(run.agents, t.agentId);
          if (ag.spent) ag.spent.cost += settledCost - roundReserve;
          if (actualTotal === null) run.usage.unknownCalls++;
          else run.usage.knownTokens += actualTotal;

          t.harness.inFlightAttemptId = null;
          t.harness.inFlightRound = null;
          t.harness.status = "failed";
          t.harness.recoveryHistory.push({ at, round: nextRound, fault: failureCode });
          emit("harness.interrupted", {
            taskId: t.id,
            agentId: t.agentId,
            round: nextRound,
            reason: failureCode,
            preservedToolCount: t.harness.toolExecutions.filter((e) => e.status === "completed").length,
          });
          emit("attempt.finished", {
            taskId: t.id,
            agentId: t.agentId,
            attemptId: roundAttemptId,
            kind: "model",
            round: nextRound,
            outcome: "failed",
            reason: failureCode,
            elapsedMs: elapsed,
            tokens,
            cost: settledCost,
            apiRun: errApiRun,
            reportedModel: errApiRun?.reportedModel ?? null,
          });
          // First-turn rejections without progress remain under the original
          // admission policy. Later rounds stay on this exact Harness instance.
          const quotaWait = durable.quota.has(failureCode) && modelErr.rejectedBeforeStream &&
            (t.harness.round > 0 || run.graph.tasks.length > 1 || run.durable?.takeover) && !t.quotaRetry;
          if (run.durable && (quotaWait || durable.network.has(failureCode) || durable.held(t))) {
            if (quotaWait) t.quotaRetry = true;
            t.waitReason = failureCode;
            durable.park(t, emit);
            return;
          }
          onSettled(run, t, { apiRun: errApiRun, usage: tokens }, failureCode, emit, at, { alreadySettledAttempt: true });
        });
        return;
      }

      // Settle model round usage & checkpoint response immediately BEFORE executing any tools!
      const toolCalls = Array.isArray(modelRes?.toolCalls)
        ? modelRes.toolCalls.map((tc, idx) => ({
            id: tc.id || `call_r${nextRound}_${idx}`,
            name: tc.function?.name || tc.name || "",
            arguments: tc.function?.arguments ?? (typeof tc.arguments === "string" ? tc.arguments : JSON.stringify(tc.arguments ?? {})),
          }))
        : [];

      const roundSettlement = mutate(runId, (run, emit, at) => {
        const t = find(run.graph.tasks, taskId);
        if (run.state !== "running") return { stopped: true };
        const ag = find(run.agents, t.agentId);
        const elapsed = Math.max(0, at - roundStartedAt);
        const tokens = modelRes?.usage ?? null;
        const isRetry = t.harness.formatRetries > 0 && !toolCalls.length;
        const actualTotal = accumulateUsage(t.harness.usage, tokens, roundReserve, elapsed, { isRetry });
        const settledCost = actualTotal ?? roundReserve;
        run.usage.cost += settledCost - roundReserve;
        if (ag.spent) ag.spent.cost += settledCost - roundReserve;
        if (actualTotal === null) run.usage.unknownCalls++;
        else run.usage.knownTokens += actualTotal;

        let budgetFailure = null;
        if (at >= run.deadline) budgetFailure = "RUN_TIMEOUT";
        else if (run.usage.cost > run.budget.cost) budgetFailure = "PROVIDER_BUDGET_OVERRUN";
        else if (ag.spent && (remainingAllocation(run, ag).cost < 0 || !assignment.available(run, ag, 0, "model", true))) {
          budgetFailure = "PROVIDER_BUDGET_OVERRUN";
        }

        delete t.quotaRetry;
        t.harness.round = nextRound;
        t.harness.inFlightAttemptId = null;
        t.harness.inFlightRound = null;
        if (t.dispatch) {
          Object.assign(t.dispatch, {
            endedAt: at,
            apiRun: modelRes?.apiRun,
            reportedModel: modelRes?.reportedModel ?? null,
            usage: structuredClone(t.harness.usage),
            response: modelRes?.content ? redact(modelRes.content).slice(0, 6000) : t.dispatch.response,
          });
        }
        emit("attempt.finished", {
          taskId: t.id,
          agentId: t.agentId,
          attemptId: roundAttemptId,
          kind: "model",
          round: nextRound,
          outcome: budgetFailure ? "failed" : "completed",
          reason: budgetFailure,
          elapsedMs: elapsed,
          tokens,
          cost: settledCost,
          apiRun: modelRes?.apiRun,
          reportedModel: modelRes?.reportedModel ?? null,
        });

        if (budgetFailure) {
          t.harness.status = "failed";
          onSettled(run, t, modelRes, budgetFailure, emit, at, { alreadySettledAttempt: true });
          return { stopped: true };
        }

        // Consume addressed inbox messages on the first successful model round that read them
        for (const msg of inboxMessages) {
          const storedMsg = find(run.messages, msg.id);
          if (!storedMsg.consumed.some((c) => c.agentId === t.agentId && c.taskId === t.id)) {
            storedMsg.consumed.push({ agentId: t.agentId, taskId: t.id, at });
            emit("message.consumed", { messageId: msg.id, agentId: t.agentId, taskId: t.id });
          }
        }

        const intent = toolCalls.length
          ? {
              round: nextRound,
              type: "tool-calls",
              prose: modelRes?.content ? redact(modelRes.content).slice(0, 600) : null,
              requestedTools: toolCalls.map((c) => ({ wireCallId: c.id, tool: c.name })),
            }
          : {
              round: nextRound,
              type: "propose-completion",
              selfReported: true,
              prose: redact(modelRes?.content || "").slice(0, 1200),
            };
        t.harness.ledger.modelIntents.push(intent);

        if (toolCalls.length > 0) {
          t.harness.pendingRound = {
            round: nextRound,
            attemptId: roundAttemptId,
            requestDigest: digest(builtContext.messages),
            contextMetrics: builtContext.metrics,
            assistantContent: modelRes?.content || "",
            // Keep DeepSeek reasoningContent ONLY while the task is active for tool-turn continuation
            reasoningContent: modelRes?.reasoningContent ?? null,
            modelIntent: intent,
            approvedActions: [],
            rejectedActions: [],
            toolCalls,
            apiRun: modelRes?.apiRun ?? null,
            usage: tokens,
            startedAt: roundStartedAt,
          };
          emit("harness.checkpoint", {
            taskId: t.id,
            agentId: t.agentId,
            round: nextRound,
            phase: "model-responded-tool-calls",
            toolCallCount: toolCalls.length,
          });
          return { hasTools: true };
        }
        return { hasTools: false };
      });

      if (roundSettlement.stopped) return;

      if (roundSettlement.hasTools) {
        let toolOutcome;
        try {
          toolOutcome = await processPendingToolRound(runId, taskId, signal);
        } catch (policyErr) {
          mutate(runId, (run, emit, at) => {
            const t = find(run.graph.tasks, taskId);
            t.harness.status = "failed";
            onSettled(run, t, null, policyErr?.code || "PERMISSION_SCOPE", emit, at, { alreadySettledAttempt: true });
          });
          return;
        }
        if (toolOutcome.status === "awaiting-approval" || toolOutcome.status === "awaiting-subtasks") {
          return;
        }
        continue;
      }

      // No tool calls -> Model proposed final completion. Run objective verification gate!
      const check = await evaluateCompletion(runId, taskId, modelRes?.content || "", nextRound);
      if (!check.ok) {
        const canRetryFormat = check.retryableFormat
          && store.get(runId).graph.tasks.find((t) => t.id === taskId).harness.formatRetries < currentHarness.config.maxFormatRetries
          && nextRound < currentHarness.config.maxRounds;
        const canRetryVerify = check.retryableVerification && nextRound < currentHarness.config.maxRounds;

        if (canRetryFormat || canRetryVerify) {
          mutate(runId, (run, emit) => {
            const t = find(run.graph.tasks, taskId);
            if (canRetryFormat) t.harness.formatRetries++;
            t.harness.rounds.push({
              round: nextRound,
              attemptId: roundAttemptId,
              requestDigest: digest(builtContext.messages),
              contextMetrics: builtContext.metrics,
              assistantContent: modelRes?.content || "",
              modelIntent: t.harness.ledger.modelIntents.at(-1),
              approvedActions: [],
              rejectedActions: [{ reason: check.code, detail: check.reason }],
              toolCalls: [],
              toolResults: [],
              apiRun: modelRes?.apiRun ?? null,
              usage: modelRes?.usage ?? null,
              startedAt: roundStartedAt,
              endedAt: now(),
            });
            t.harness.pendingPromptNote = `Completion rejected (${check.code}): ${check.reason}. Resolve using real tools/evidence or return valid output.`;
            emit("harness.verification-rejected", {
              taskId: t.id,
              agentId: t.agentId,
              round: nextRound,
              code: check.code,
              reason: redact(check.reason),
              retrying: true,
            });
          });
          continue;
        }

        mutate(runId, (run, emit, at) => {
          const t = find(run.graph.tasks, taskId);
          t.harness.status = "failed";
          t.harness.ledger.verification = {
            status: "rejected",
            verified: false,
            code: check.code,
            reason: redact(check.reason),
            details: check.details ?? null,
            checkedAt: at,
          };
          emit("harness.verification-failed", {
            taskId: t.id,
            agentId: t.agentId,
            round: nextRound,
            code: check.code,
            reason: redact(check.reason),
          });
          onSettled(run, t, modelRes, check.code, emit, at, { alreadySettledAttempt: true });
        });
        return;
      }

      // Objective verification / acceptance check passed! Finalize task cleanly.
      mutate(runId, (run, emit, at) => {
        const t = find(run.graph.tasks, taskId);
        if (run.state !== "running") return;
        const h = t.harness;
        // Strip transient reasoningContent from persisted rounds once the task completes!
        for (const r of h.rounds) delete r.reasoningContent;
        h.rounds.push({
          round: nextRound,
          attemptId: roundAttemptId,
          requestDigest: digest(builtContext.messages),
          contextMetrics: builtContext.metrics,
          assistantContent: redact(modelRes?.content || ""),
          modelIntent: h.ledger.modelIntents.at(-1),
          approvedActions: [],
          rejectedActions: [],
          toolCalls: [],
          toolResults: [],
          apiRun: modelRes?.apiRun ?? null,
          usage: modelRes?.usage ?? null,
          startedAt: roundStartedAt,
          endedAt: at,
        });
        h.pendingPromptNote = null;
        h.status = "completed";
        h.finalOutput = check.parsedValue ?? redact(modelRes?.content || "");
        h.ledger.verification = {
          ...check.verification,
          checkedAt: at,
        };
        if (check.verification.verified) {
          emit("harness.verified", {
            taskId: t.id,
            agentId: t.agentId,
            round: nextRound,
            verifier: check.verification.verifier,
          });
        }
        if (h.config.autoPublishResult && t.permissions.includes("publish")) {
          const api = commandsForTask(run, emit, at, t);
          const isFact = check.verification.verified === true;
          const rawFinal = typeof h.finalOutput === "string" ? h.finalOutput : JSON.stringify(h.finalOutput ?? "");
          const nonEmptyFinal = rawFinal.trim() ? rawFinal : "(empty response)";
          let savedFull = null;
          if (typeof store.saveOutput === "function") {
            savedFull = store.saveOutput(run.id, t.id, nonEmptyFinal);
            h.fullOutputId = savedFull.id;
            h.fullOutputLength = savedFull.size;
          }
          const safeBody = nonEmptyFinal.slice(0, 15900);
          const fullMeta = savedFull ? { fullOutputId: savedFull.id, fullLength: savedFull.size } : {};
          const entryId = isFact
            ? require("./domain").publish(run, t, {
                type: "result",
                claim: "fact",
                verification: "verified",
                body: boundedString(safeBody, 16000),
                ...fullMeta,
                refs: [...new Set([...h.publishedEntryIds, ...t.outputRefs])].slice(0, 6),
                ...(check.verification.artifact ? { artifact: check.verification.artifact } : {}),
              }, emit, at, true)
            : api.publish({
                type: "result",
                claim: "inference",
                body: boundedString(safeBody, 16000),
                ...fullMeta,
                refs: [...new Set(h.publishedEntryIds)].slice(0, 6),
              });
          h.publishedEntryIds.push(entryId);
          if (isFact && !run.resultRef) {
            const spec = assignment.role(run, find(run.agents, t.agentId));
            const independentOk = !spec?.verificationPolicy?.independent
              || [...t.dependsOn, ...h.consumedChildTaskIds].some(
                (id) => find(run.graph.tasks, id).agentId !== t.agentId
              );
            if (independentOk) {
              run.resultRef = entryId;
              emit("run.verified", { taskId: t.id, entryId });
            }
          }
        }
        onSettled(run, t, modelRes, null, emit, at, {
          alreadySettledAttempt: true,
          alreadyConsumedMessages: true,
        });
      });
      return;
    }
  }

  function approveToolCall(runId, taskId, executionId, { approved = true, reason = "", approvalId = null } = {}) {
    return mutate(runId, (run, emit, at) => {
      if ( ["completed", "failed", "cancelled", "budget-exhausted", "timed-out"].includes(run.state)) {
        fail("HARNESS_INACTIVE");
      }
      const task = find(run.graph.tasks, taskId);
      if (!task.harness) fail("HARNESS_REQUIRED");
      const exec = task.harness.toolExecutions.find((e) => e.executionId === executionId);
      if (!exec || exec.status !== "pending-approval") fail("APPROVAL_NOT_PENDING");
      task.harness.approvals[executionId] = {
        approved: Boolean(approved),
        reason: boundedString(reason || (approved ? "Approved" : "Denied"), 240, true),
        approvalId: approvalId ?? `appr_${randomUUID()}`,
        at,
      };
      emit("tool.approval-decided", {
        taskId: task.id,
        agentId: task.agentId,
        executionId,
        tool: exec.toolId,
        approved: Boolean(approved),
      });
      const stillPending = task.harness.toolExecutions.some(
        (e) => e.status === "pending-approval" && !task.harness.approvals[e.executionId]
      );
      if (!stillPending && task.state === "awaiting-approval") {
        task.state = "pending";
        task.harness.status = "ready";
        emit("harness.resumed", { taskId: task.id, agentId: task.agentId, reason: "tool-approval-decided" });
      }
      return { taskId: task.id, executionId, approved: Boolean(approved), taskState: task.state };
    });
  }

  // Recover an interrupted/restarted API Harness run: identifies exact interrupted super-steps,
  // reconciles tool side effects safely (never re-running completed or uncertain side effects),
  // preserves still-running external Native tasks fenced, and wakes resumable API Harness tasks.
  async function recoverRun(runId, opts = {}) {
    const snap = store.get(runId);
    const harnessTasks = snap.graph.tasks.filter((t) => Boolean(t.harness));
    const report = {
      runId,
      stateBefore: snap.state,
      recoveredTasks: [],
      blockedTasks: [],
      fencedNativeTasks: snap.graph.tasks
        .filter((t) => t.state === "awaiting-native")
        .map((t) => ({ taskId: t.id, stage: t.native?.stage ?? "unknown", client: t.native?.client })),
    };

    const safeMaxRoundsExtend = (ht) => opts.allowMaxRoundsExtension === true
      && ht.state === "failed"
      && ht.failure === "MAX_AGENT_ROUNDS"
      && ht.harness.config.maxRounds < MAX_HARNESS_ROUNDS
      && !(ht.harness.toolExecutions || []).some(e =>
        e.status === "dispatched" || e.status === "pending-approval" ||
        (e.sideEffect && e.sideEffect !== "read-only" && e.sideEffect !== "idempotent")
      );

    for (const ht of harnessTasks) {
      const canExtendRounds = safeMaxRoundsExtend(ht);
      if (snap.hybrid && ht.state==="failed" && !canExtendRounds) continue;
      if (snap.durable && (ht.stop || ht.holds?.length || ht.waitReason)) continue;
      if (ht.state === "pending" && ht.harness.toolExecutions.some(e => e.status === "dispatched")) {
        const rec = await recoverTaskIfNeeded(runId,ht.id);
        if (rec.blocked) report.blockedTasks.push({taskId:ht.id,reason:rec.reason});
        continue;
      }
      if (canExtendRounds || (["running", "failed"].includes(ht.state) && (
        ht.state === "running"
        || ["NETWORK_ERROR", "STREAM_INTERRUPTED", "MODEL_PROVIDER_FAULT", "CALL_TIMEOUT", "UNCERTAIN_ATTEMPT"].includes(ht.failure)
      ))) {
        const rec = await recoverTaskIfNeeded(runId, ht.id);
        if (rec.blocked) {
          report.blockedTasks.push({ taskId: ht.id, reason: rec.reason });
          continue;
        }
        mutate(runId, (run, emit, at) => {
          const t = find(run.graph.tasks, ht.id);
          if (t.state === "blocked") return;
          if (canExtendRounds) {
            t.harness.config.maxRounds = Math.min(MAX_HARNESS_ROUNDS, t.harness.config.maxRounds + 2);
            const ag = find(run.agents, t.agentId);
            if (ag?.allocation && Number.isSafeInteger(ag.allocation.calls)) {
              ag.allocation.calls = Math.max(ag.allocation.calls, (ag.spent?.calls || 0) + 2);
            }
          }
          t.claim = null;
          t.failure = null;
          t.state = "pending";
          t.harness.status = "ready";
          t.harness.inFlightAttemptId = null;
          t.harness.inFlightRound = null;
          if (t.branch) t.branch.endedAt = null;
          t.harness.recoveryHistory.push({
            at,
            kind: canExtendRounds ? "max-rounds-continuation" : "checkpoint-resume",
            fromRound: t.harness.round,
            hasPendingToolRound: Boolean(t.harness.pendingRound),
          });
          if (canExtendRounds) {
            // Unblock downstream tasks that never started and were only blocked by DEPENDENCY_FAILED.
            for (const dep of run.graph.tasks) {
              if (dep.state === "blocked" && dep.failure === "DEPENDENCY_FAILED"
                && !dep.dispatch && !dep.program && (!dep.harness || dep.harness.round === 0)) {
                dep.state = "pending";
                dep.failure = null;
                if (dep.harness) dep.harness.status = "ready";
                if (dep.branch) dep.branch.endedAt = null;
              }
            }
          }
          if (run.state === "failed" && (canExtendRounds || ["NETWORK_ERROR", "STREAM_INTERRUPTED", "MODEL_PROVIDER_FAULT", "CALL_TIMEOUT", "UNCERTAIN_ATTEMPT"].includes(run.failure))) {
            run.state = "running";
            run.failure = null;
            run.endedAt = null;
          }
          emit("harness.recovered", {
            taskId: t.id,
            agentId: t.agentId,
            round: t.harness.round,
            hasPendingToolRound: Boolean(t.harness.pendingRound),
            ...(canExtendRounds ? { extendedMaxRounds: t.harness.config.maxRounds } : {}),
          });
        });
        report.recoveredTasks.push({
          taskId: ht.id,
          resumeAtRound: ht.harness.round + (ht.harness.pendingRound ? 0 : 1),
          completedToolCount: ht.harness.toolExecutions.filter((e) => e.status === "completed").length,
        });
      }
    }
    report.stateAfter = store.get(runId).state;
    return report;
  }

  return {
    executeHarnessTask,
    approveToolCall,
    recoverRun,
    hasUnsettledAwaitedTasks,
  };
}

module.exports = {
  DEFAULT_MAX_ROUNDS,
  MAX_HARNESS_ROUNDS,
  normalizeHarnessConfig,
  createInitialHarnessState,
  classifyModelFailure,
  createApiHarnessController,
};
