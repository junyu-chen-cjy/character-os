"use strict";

const { randomUUID } = require("node:crypto");

const MODES = ["single-agent", "independent-ensemble", "centralized", "hierarchical", "decentralized-debate", "hybrid"];
const MESSAGE_TYPES = ["task-request", "information-request", "task-response", "result", "evidence", "state", "critique",
  "resource-request", "replan-request", "audit-finding", "rework-request", "decision", "cancel", "terminate", "challenge", "rebuttal"];
const ENTRY_TYPES = ["task-state", "finding", "hypothesis", "evidence", "observation", "decision", "result", "artifact"];
const CLAIMS = ["fact", "inference", "hypothesis", "refuted"];
const VERIFICATIONS = ["unverified", "verified", "rejected"];
const TERMINAL = new Set(["completed", "failed", "cancelled", "budget-exhausted", "timed-out"]);
const MAX = {
  agents: 16, depth: 6, calls: 500, cost: 20_000_000, messages: 256,
  durationMs: 3_600_000, concurrency: 8, tasks: 128, outputTokens: 32768, callMs: 300_000,
};

function fail(code) {
  throw Object.assign(new Error(code), { code });
}

function boundedString(value, max, optional = false) {
  if (typeof value !== "string" || value.length > max || (!optional && !value.trim())) fail("INVALID_TEXT");
  return value;
}

function budget(input) {
  return Object.fromEntries(Object.entries(MAX).map(([key, max]) => {
    const value = input?.[key];
    if (!Number.isSafeInteger(value) || value < 1 || value > max) fail("INVALID_BUDGET");
    return [key, value];
  }));
}

function find(rows, id) {
  const row = rows.find(item => item.id === id);
  if (!row) fail("UNKNOWN_REFERENCE");
  return row;
}

function subset(input, ceiling) {
  if (!Array.isArray(input) || input.some(value => !ceiling.includes(value))) fail("PERMISSION_SCOPE");
  return [...new Set(input)];
}

function agentDefinition(next, id = randomUUID()) {
  const kind = next?.kind ?? "cognitive";
  if (!["cognitive", "execution"].includes(kind)) fail("INVALID_AGENT_KIND");
  if (kind === "execution" && !["codex", "antigravity"].includes(next.client)) fail("INVALID_EXECUTION_CLIENT");
  return { id, kind, client: kind === "execution" ? next.client : null,
    role: boundedString(next?.role, 100), instructions: boundedString(next?.instructions ?? "", 1200, true) };
}

function spawn(run, spec, emit, parent = null) {
  if (run.agents.length >= run.budget.agents) fail("AGENT_BUDGET");
  const depth = parent ? parent.depth + 1 : 0;
  if (depth >= run.budget.depth) fail("DEPTH_BUDGET");
  if (parent?.state === "reclaimed") fail("AGENT_RECLAIMED");
  const definition = typeof spec.definition === "string" ? find(run.definitions, spec.definition) : agentDefinition(spec.definition);
  if (!run.definitions.includes(definition)) run.definitions.push(definition);
  const ceiling = parent?.permissions ?? run.permissions;
  let allocation;
  if (run.organization) {
    const available = parent ? remainingAllocation(run, parent) : run.budget;
    allocation = spec.allocation ?? available;
    allocation = Object.fromEntries(["calls", "cost"].map(key => {
      if (!Number.isSafeInteger(allocation[key]) || allocation[key] < 0 || allocation[key] > available[key]) {
        fail("LOCAL_ALLOCATION");
      }
      return [key, allocation[key]];
    }));
  }
  const agent = {
    id: randomUUID(), definitionId: definition.id, groupId: run.group.id, parentId: parent?.id ?? null, depth,
    goal: boundedString(spec.goal, 1200), privateState: boundedString(spec.privateState ?? "", 800, true),
    permissions: subset(spec.permissions ?? ceiling, ceiling), state: "waiting",
    ...(allocation ? { allocation, spent: { calls: 0, cost: 0 } } : {}),
  };
  run.agents.push(agent);
  if (parent) run.topology.management.push({ from: parent.id, to: agent.id });
  emit("agent.created", { agentId: agent.id, definitionId: definition.id, parentId: agent.parentId, depth,
    ...(allocation ? { allocation } : {}) });
  return agent.id;
}

function remainingAllocation(run, agent) {
  if (!agent?.allocation) return run.budget;
  return Object.fromEntries(["calls", "cost"].map(key => [key,
    agent.allocation[key] - agent.spent[key] - run.agents.filter(child => child.parentId === agent.id)
      .reduce((total, child) => total + child.allocation[key], 0)]));
}

function validateGraph(tasks) {
  const byId = new Map(tasks.map(task => [task.id, task]));
  const visiting = new Set();
  const visited = new Set();
  function visit(id) {
    if (visiting.has(id)) fail("DEPENDENCY_CYCLE");
    if (visited.has(id)) return;
    const task = byId.get(id);
    if (!task) fail("UNKNOWN_DEPENDENCY");
    visiting.add(id);
    task.dependsOn.forEach(visit);
    visiting.delete(id);
    visited.add(id);
  }
  tasks.forEach(task => visit(task.id));
}

function addTask(run, spec, emit, parent = null) {
  if (run.graph.tasks.length >= run.budget.tasks) fail("TASK_BUDGET");
  const agent = find(run.agents, spec.agentId);
  const definition = find(run.definitions, agent.definitionId);
  if (agent.state === "reclaimed") fail("AGENT_RECLAIMED");
  const kind = spec.kind ?? "model";
  const native = kind === "native";
  if (!["model", "tool", "execution-request", "native"].includes(kind)
      || (native && !run.organization && !(run.architecture && spec.native?.protocol === "mas.v1"))
      || ((kind === "execution-request" || native) !== (definition.kind === "execution"))) {
    fail("INVALID_TASK_KIND");
  }
  const depth = parent ? parent.depth + 1 : 0;
  if (depth >= run.budget.depth) fail("DEPTH_BUDGET");
  const permissions = subset(spec.permissions ?? agent.permissions, agent.permissions);
  if (parent) subset(permissions, parent.permissions);
  const tool = kind === "tool" ? boundedString(spec.tool, 80) : null;
  if ((tool && !permissions.includes(`tool:${tool}`))
      || ((kind === "execution-request" || native) && !permissions.includes(`execution:${definition.client}`))) fail("PERMISSION_SCOPE");
  const { normalizeHarnessConfig, createInitialHarnessState } = require("./api-harness");
  const harnessConfig = kind === "model" && spec.harness ? normalizeHarnessConfig(spec.harness) : null;
  const task = {
    id: randomUUID(), agentId: agent.id, parentId: parent?.id ?? null, depth, kind, tool, permissions,
    name: boundedString(spec.name, 100), input: boundedString(spec.input, 2200),
    dependsOn: [...new Set(spec.dependsOn ?? [])], inboxFrom: [...new Set(spec.inboxFrom ?? [])],
    state: "pending", failure: null, result: null, claim: null, outputRefs: [],
    ...(harnessConfig ? { harness: createInitialHarnessState(harnessConfig) } : {}),
    ...(run.organization ? { context: structuredClone(spec.context ?? {}), required: spec.required !== false,
      priority: Number.isInteger(spec.priority) && spec.priority >= 0 && spec.priority <= 3 ? spec.priority : 0,
      waitForSettlement: spec.waitForSettlement === true,
      ...(native ? { native: { paths: spec.native.paths, purpose: spec.native.purpose, client: definition.client, stage: "not-requested" } } : {}) }
      : native ? { native: { paths: spec.native.paths ?? [], purpose: spec.native.purpose ?? "review", client: definition.client, stage: "not-requested" } } : {}),
  };
  if (task.inboxFrom.length > 12) fail("INBOX_SCOPE");
  for (const sender of task.inboxFrom) find(run.agents, sender);
  run.graph.tasks.push(task);
  validateGraph(run.graph.tasks);
  emit("task.created", taskMeta(task));
  return task.id;
}

function taskMeta(task) {
  const { id: taskId, name, kind, agentId, parentId, dependsOn, inboxFrom, state, failure, outputRefs } = task;
  return { taskId, name, kind, agentId, parentId, dependsOn, inboxFrom, state, failure, outputRefs,
    ...(task.context ? { required: task.required, waitForSettlement: task.waitForSettlement, phase: task.context.phase,
      priority: task.priority ?? 0,
      supersededBy: task.supersededBy ?? null } : {}),
    ...(task.native ? { native: { ...task.native } } : {}),
    ...(task.harness ? { harness: {
      status: task.harness.status,
      round: task.harness.round,
      modelCalls: task.harness.usage.modelCalls,
      toolCalls: task.harness.usage.toolCalls,
      awaitedTaskIds: [...task.harness.awaitedTaskIds],
      verification: task.harness.ledger.verification?.status ?? null,
    } } : {}) };
}

function permitLink(run, from, to, emit) {
  find(run.agents, from);
  find(run.agents, to);
  if (from === to) fail("INVALID_LINK");
  if (run.topology.communication.some(link => link.from === from && link.to === to)) return;
  run.topology.communication.push({ from, to });
  emit("topology.link", { from, to });
}

function inbox(run, agentId, pendingOnly = false) {
  return run.messages.filter(message => message.recipients.includes(agentId)
    && (!pendingOnly || !message.consumed.some(row => row.agentId === agentId)));
}

function send(run, task, spec, emit, at) {
  const sender = task.agentId;
  if (!task.permissions.includes("communicate")) fail("PERMISSION_SCOPE");
  if (!MESSAGE_TYPES.includes(spec.type)) fail("INVALID_MESSAGE_TYPE");
  const key = boundedString(spec.key, 120);
  const linked = run.topology.communication.filter(link => link.from === sender)
    .map(link => link.to).filter(id => find(run.agents, id).state !== "reclaimed");
  const recipients = spec.to === "group" ? linked : subset([spec.to], linked);
  if (!recipients.length) fail("NO_RECIPIENT");
  const replyTo = spec.replyTo ?? null;
  if (replyTo && !inbox(run, sender).some(message => message.id === replyTo && recipients.includes(message.sender))) {
    fail("INVALID_CAUSAL_REFERENCE");
  }
  const refs = [...new Set(spec.refs ?? [])];
  refs.forEach(id => find(run.blackboard, id));
  const body = boundedString(spec.body, 900);
  const payload = { taskId: task.id, type: spec.type, addressing: spec.to === "group" ? "group" : "direct",
    recipients, replyTo, refs, body };
  const existing = run.messages.find(message => message.sender === sender && message.key === key);
  if (existing) {
    if (!Object.entries(payload).every(([field, value]) => JSON.stringify(existing[field]) === JSON.stringify(value))) fail("IDEMPOTENCY_CONFLICT");
    return existing.id;
  }
  if (run.messages.length >= run.budget.messages) fail("MESSAGE_BUDGET");
  const message = { id: randomUUID(), key, sender, ...payload, at, order: run.sequence + 1, consumed: [] };
  run.messages.push(message);
  emit("message.sent", { messageId: message.id, sender, recipients, taskId: task.id, messageType: spec.type, replyTo, refs });
  return message.id;
}

function publish(run, task, spec, emit, at, verified = false) {
  if (!task.permissions.includes("publish")) fail("PERMISSION_SCOPE");
  const { type, claim } = spec;
  const verification = spec.verification ?? "unverified";
  if (!ENTRY_TYPES.includes(type) || !CLAIMS.includes(claim) || !VERIFICATIONS.includes(verification)
      || (!verified && (verification !== "unverified" || claim === "fact" || claim === "refuted"))) fail("INVALID_EVIDENCE");
  if (run.blackboard.length >= run.budget.tasks * 3 || task.outputRefs.length >= 3) fail("EVIDENCE_BUDGET");
  const refs = [...new Set(spec.refs ?? [])];
  refs.forEach(id => find(run.blackboard, id));
  const previous = spec.supersedes ? find(run.blackboard, spec.supersedes) : null;
  if (previous && previous.authorId !== task.agentId) fail("EVIDENCE_OWNER");
  const entry = {
    id: randomUUID(), taskId: task.id, authorId: task.agentId, source: task.claim?.id ?? task.id, at,
    type, claim, verification, refs, supersedes: previous?.id ?? null, version: (previous?.version ?? 0) + 1,
    body: boundedString(spec.body, 16000), artifactId: null,
    ...(spec.fullOutputId ? { fullOutputId: spec.fullOutputId, fullLength: spec.fullLength ?? spec.body.length } : {}),
  };
  if (spec.artifact) {
    const artifact = { id: randomUUID(), entryId: entry.id, taskId: task.id,
      locator: boundedString(spec.artifact.locator, 512), digest: boundedString(spec.artifact.digest, 128) };
    run.artifacts.push(artifact);
    entry.artifactId = artifact.id;
  }
  run.blackboard.push(entry);
  task.outputRefs.push(entry.id);
  emit("blackboard.published", { entryId: entry.id, taskId: task.id, authorId: task.agentId, source: entry.source,
    entryType: type, claim, verification, refs, supersedes: entry.supersedes, version: entry.version, artifactId: entry.artifactId });
  return entry.id;
}

module.exports = {
  MODES, TERMINAL, MESSAGE_TYPES, MAX, fail, boundedString, budget, find, subset, agentDefinition, spawn, validateGraph, addTask, taskMeta,
  permitLink, inbox, send, publish, remainingAllocation,
};
