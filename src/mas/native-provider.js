"use strict";

const { randomUUID } = require("node:crypto");
const assignment = require("./assignment");
const { find, fail, TERMINAL, remainingAllocation } = require("./domain");
const { redact } = require("./architecture");
const { fields, safe, key, one, capabilities } = require("./agent-spec");
const { digest } = require("../agent-integration/dispatch-authorization");
const { CODEX_THREAD_ID_RE: uuid } = require("../codex-thread-id");
const { sameProject } = require("../agent-integration/task-deliverables");

function member(run, agentId) {
  const agent = find(run.agents, agentId);
  const role = run.specs?.find(s => s.id === agent.binding?.specId && s.version === agent.binding.version);
  if (!["native", "programmable"].includes(role?.driver.kind) || agent.state === "reclaimed") fail("NATIVE_ROLE_REQUIRED");
  return { agent, role };
}

function current(run, id) {
  return run.nativeSessions?.find(s => s.agentId === id && !s.releasedAt);
}

function transition(session, state, emit, taskId, reason = null) {
  if (session.state === state && session.taskId === taskId && session.reason === reason) return;
  Object.assign(session, { state, taskId, reason });
  emit("native.lifecycle", { agentId: session.agentId, bindingId: session.id, state, taskId, reason });
}

function lifecycle(stage) {
  return ({ "awaiting-authorization": "waiting-authorization", "waiting-quota": "waiting-resource",
    "waiting-native-resource": "waiting-resource", queued: "dispatched", delivered: "dispatched", started: "running",
    awaiting_approval: "waiting-confirmation", reply_observed: "waiting-confirmation",
    interrupted: "cancelled", cancelled: "cancelled", failed: "failed", completed: "completed",
    paused: "waiting-confirmation", blocked: "blocked", dispatching: "dispatching" })[stage] || "unknown";
}

// Only trusted desktop adapters supply discovery records. Neither a UI title nor
// a model response can establish the identity of a native session.
function exact(snapshot, provider, cwd, sessionKey) {
  const candidates = snapshot.sessions.filter(s => s.key === sessionKey && s.clientId === provider);
  const s = candidates[0];
  if (candidates.length !== 1 || !snapshot.clients.some(c => c.id === provider && c.running)
      || s.kind !== "desktop" || !s.canDelegate || s.isBlankDraft || !uuid.test(s.rawSessionId || "")
      || s.key !== provider + ":" + s.rawSessionId || !sameProject(s.cwd, cwd)
      || (provider === "antigravity" && (s.axSessionId !== s.rawSessionId || !s.nativeProjectId))
      || (provider === "codex" && (!s.source?.startsWith("app-server") || (s.nativeCwd && !sameProject(s.nativeCwd, cwd))))) fail("NATIVE_TARGET_UNVERIFIED");
  if (!["idle", "done", "completed", "resumable"].includes(s.status) || s.pendingApprovals?.length) fail("NATIVE_BUSY");
  return s;
}

function createNativeProvider({ store, mutate, discover }) {
  function reserve(id, agentId, operation, program = false) {
    return mutate(id, (run, emit, at) => {
      const { agent, role } = member(run, agentId);
      if (TERMINAL.has(run.state) || run.state === "paused" || at >= run.deadline) fail("NATIVE_INACTIVE");
      if (current(run, agentId)) fail("NATIVE_ALREADY_BOUND");
      if (program !== (role.driver.kind === "programmable")) fail("NATIVE_ROLE_REQUIRED");
      if (role.driver.session !== operation) fail("SESSION_MODE_UNAVAILABLE");
      const session = { id: randomUUID(), agentId, specId: role.id, version: role.version, specHash: agent.binding.specHash,
        identity: role.identity, layer: role.layer, groupId: run.group.id, runId: id, cwd: run.projectId,
        ...(program ? { interface: role.driver.access, visible: false } : {}),
        provider: role.driver.provider, operation, createdAt: at, sessionId: null, turnId: null, attempts: 0 };
      (run.nativeSessions ??= []).push(session);
      transition(session, "initializing", emit, null);
      return structuredClone(session);
    });
  }

  async function attach(id, ticket, sessionKey, registry, readCreation) {
    const pending = find(store.get(id).nativeSessions ?? [], ticket);
    if (pending.interface || pending.sessionId || pending.releasedAt || !sessionKey?.startsWith(pending.provider + ":")) fail("NATIVE_BINDING_MISMATCH");
    const snapshot = await registry.refresh({ force: true, project: pending.cwd, sessionKeys: [sessionKey] });
    const target = exact(snapshot, pending.provider, pending.cwd, sessionKey);
    if (pending.expectedProject && pending.expectedProject !== target.nativeProjectId) fail("NATIVE_TARGET_UNVERIFIED");
    if (pending.operation === "create") {
      const { readCodexTurns } = require("../agent-integration/codex-adapter");
      const { readAntigravityTurns } = require("../agent-integration/antigravity-turns");
      const read = readCreation ?? (pending.provider === "codex" ? readCodexTurns : readAntigravityTurns);
      const [turn, previous] = await read(target.rawSessionId, 2);
      if (previous || !turn?.prompt?.includes(ticket) || !Number.isFinite(turn.startedAt)
          || turn.startedAt < Math.floor(pending.createdAt / 1000) * 1000
          || !["completed", "reply_observed"].includes(turn.status)) fail("NATIVE_CREATION_UNVERIFIED");
    }
    return mutate(id, (run, emit, at) => {
      const s = find(run.nativeSessions, ticket);
      if (s.sessionId || s.releasedAt || TERMINAL.has(run.state) || run.state === "paused" || at >= run.deadline) fail("NATIVE_INACTIVE");
      member(run, s.agentId);
      store.claimSession(sessionKey, id, s.id);
      Object.assign(s, { sessionId: target.rawSessionId, sessionKey, boundAt: at, nativeProjectId: target.nativeProjectId ?? null,
        title: target.desktopTitle || target.title || null, basis: target.source, selection: target.currentModel ? { model: target.currentModel.model, effort: target.currentModel.effort ?? null } : null });
      transition(s, "ready", emit, null);
      return structuredClone(s);
    });
  }

  // A newly allocated, empty thread from the trusted local App Server host.
  // Desktop binding and its creation challenge stay on the separate AX path.
  function bindEmptyThread(id, ticket, response) {
    return mutate(id, (run, emit, at) => {
      const s = find(run.nativeSessions, ticket);
      const thread = response.thread;
      if (s.provider !== "codex" || s.interface || s.operation !== "create" || s.releasedAt || s.sessionId
          || run.state !== "running" || at >= run.deadline || response.cwd !== run.projectId
          || response.modelProvider !== "openai" || response.sandbox?.type !== "readOnly" || response.sandbox.networkAccess
          || response.approvalPolicy !== "never" || thread?.cwd !== run.projectId || !uuid.test(thread.id)
          || !Array.isArray(thread.turns) || thread.turns.length || thread.parentThreadId || thread.forkedFromId
          || !Number.isFinite(thread.createdAt) || thread.createdAt < Math.floor(s.createdAt / 1000)) fail("NATIVE_TARGET_UNVERIFIED");
      const sessionKey = "codex:" + thread.id;
      store.claimSession(sessionKey, id, s.id);
      Object.assign(s, { sessionId: thread.id, sessionKey, nativeProjectId: thread.projectId ?? null,
        basis: "app-server:thread/start", visible: false, boundAt: at, selection: { model: response.model, effort: response.reasoningEffort } });
      transition(s, "ready", emit, null);
      return structuredClone(s);
    });
  }

  async function provision(id, agentId, { registry, sessionKey, createSession, readCreation }) {
    const op = sessionKey ? "bind" : "create";
    if (op === "create" && typeof createSession !== "function") fail("CREATION_UNAVAILABLE");
    const ticket = reserve(id, agentId, op);
    try {
      const target = op === "bind" ? sessionKey : await createSession(ticket);
      return await attach(id, ticket.id, target, registry, readCreation);
    } catch (error) {
      mutate(id, (run, emit) => transition(find(run.nativeSessions, ticket.id), op === "bind" ? "blocked" : "unknown",
        emit, null, op === "bind" ? "BINDING_UNVERIFIED" : "CREATION_UNCONFIRMED"));
      throw error;
    }
  }

  function claimCreation(id, ticket, planId, projectId, previousFailure) {
    mutate(id, (run, emit, at) => {
      const s = find(run.nativeSessions, ticket);
      if (s.interface || run.state !== "running" || at >= run.deadline || s.sessionId || s.releasedAt
          || s.operation !== "create" || !uuid.test(projectId)) fail("NATIVE_INACTIVE");
      if (s.creationPlan && (!previousFailure || previousFailure !== s.creationPlan
          || s.expectedProject !== projectId || s.creationRetry || planId === s.creationPlan)) fail("NATIVE_CREATION_PENDING");
      s.creationRetry = !!s.creationPlan;
      s.creationPlan = key(planId);
      s.expectedProject = projectId;
      transition(s, "waiting-confirmation", emit, null, "CREATION_PENDING");
      emit("native.creation-claimed", { agentId: s.agentId, bindingId: s.id });
    });
  }

  function release(id, agentId) {
    mutate(id, (run, emit, at) => {
      const s = current(run, agentId);
      if (!s || !["ready", "completed", "reply-verified", "blocked", "failed", "cancelled"].includes(s.state)
          || run.graph.tasks.some(t => t.agentId === agentId && t.native?.bindingId === s.id && t.state === "awaiting-native")) fail("NATIVE_BUSY");
      s.releasedAt = at;
      transition(s, "released", emit, null);
    });
  }

  // Persist the fence before the external side effect. An ambiguous submit must
  // be reconciled with the existing task ledger, never blindly resubmitted.
  function claim(id, taskId, sessionKey, instruction, pool, program) {
    return mutate(id, (run, emit, at) => {
      const task = find(run.graph.tasks, taskId);
      const s = current(run, task.agentId);
      const { agent, role } = member(run, task.agentId);
      if (run.state !== "running" || at >= run.deadline || task.state !== "awaiting-native"
        || !s || Boolean(s.interface) !== Boolean(program) || (!program && !s.sessionId) || s.sessionKey !== sessionKey || task.native.bindingId
        || !["initializing", "ready", "completed", "reply-verified", "waiting-resource", "waiting-authorization"].includes(s.state)) fail("NATIVE_BINDING_MISMATCH");
      if (program && (program.approval.expiresAt <= at || run.graph.tasks.some(t =>
          t.program?.approval.id === program.approval.id || t.quotaChecks?.some(q => q.approval.id === program.approval.id)
          || t.program?.interventions?.some(i => i.id === program.approval.id)))) fail("STALE_PROGRAM");
      if (run.graph.tasks.filter(assignment.occupying).length >= run.budget.concurrency) fail("NATIVE_CAPACITY");
      if ((run.usage.nativeDispatches ?? 0) + run.usage.modelCalls >= run.budget.calls
          || remainingAllocation(run, agent).calls < 1
          || !assignment.available(run, agent, 0, "native-dispatch")) fail("NATIVE_BUDGET");
      safe(instruction, 8000);
      if (redact(instruction) !== instruction) fail("SECRET_IN_CONFIGURATION");
      if (!instruction.includes(assignment.nativeInstruction(run, task))) fail("NATIVE_INSTRUCTION_MISMATCH");
      agent.spent.calls++;
      run.usage.nativeDispatches = (run.usage.nativeDispatches ?? 0) + 1;
      s.attempts++;
      s.turnId = null;
      s.pool = pool || null;
      if (program) {
        delete s.priorInputId;
        delete task.native.reason;
        task.program = program;
        emit("program.claimed", { source: program.interface, taskId, agentId: agent.id, bindingId: s.id, requestId: program.requestId });
      }
      task.native.bindingId = s.id;
      task.native.sessionId = s.sessionId;
      task.native.initializationVersion = role.version;
      task.native.stage = "dispatching";
      task.native.instructionHash = digest(instruction);
      transition(s, "dispatching", emit, taskId);
    });
  }

  // Backfill only public observations of already accepted, exact receipts.
  // Does not change the original outcome, replay commands or count usage again.
  async function refresh(id, ticket, { registry, taskStore, activity, read } = {}) {
    const run = store.get(id);
    const s = find(run.nativeSessions ?? [], ticket);
    if (s.interface || !s.sessionKey || s.releasedAt) fail("NATIVE_BINDING_MISMATCH");
    const snapshot = await registry.refresh({ force: true, project: s.cwd, sessionKeys: [s.sessionKey] });
    const target = exact(snapshot, s.provider, s.cwd, s.sessionKey);
    if (s.nativeProjectId && target.nativeProjectId !== s.nativeProjectId) fail("NATIVE_TARGET_UNVERIFIED");
    const updates = [];
    for (const t of run.graph.tasks) {
      const n = t.native;
      if (n?.bindingId !== ticket || t.state !== "completed" || !n.turnId) continue;
      const receipt = taskStore.get(n.taskId);
      if (!receipt?.nativeEvidence?.accepted || receipt.nativeEvidence.turnId !== n.turnId || receipt.turnId !== n.turnId
          || receipt.sessionId !== s.sessionId || receipt.client !== s.provider || !sameProject(receipt.cwd, s.cwd)
          || digest(receipt.prompt) !== n.instructionHash || digest(receipt.result) !== n.replyDigest) fail("NATIVE_RECEIPT_MISMATCH");
      let data;
      if (s.provider === "codex") {
        const observe = activity ?? require("../agent-integration/native-observations").observeCodexActivity;
        data = await observe(s.sessionId, n.turnId);
      } else {
        const turns = read ?? require("../agent-integration/antigravity-turns").readAntigravityTurns;
        const [turn] = await turns(s.sessionId, 1, undefined, { turnId: n.turnId, observeTools: true });
        if (!turn?.inputIdentity || turn.inputIdentity !== receipt.nativeEvidence.inputIdentity
            || turn.turnId !== n.turnId || turn.answer !== receipt.result) fail("NATIVE_RECEIPT_MISMATCH");
        data = { tools: turn.tools ?? [] };
      }
      updates.push({ taskId: t.id, response: receipt.result, data });
    }
    mutate(id, (currentRun, emit) => {
      const binding = find(currentRun.nativeSessions, ticket);
      if (binding.releasedAt || binding.sessionKey !== s.sessionKey) fail("NATIVE_BINDING_MISMATCH");
      const metadata = { title: target.desktopTitle || target.title || null, nativeProjectId: target.nativeProjectId ?? null };
      if ((!binding.title && metadata.title) || (!binding.nativeProjectId && metadata.nativeProjectId)) {
        binding.title ||= metadata.title;
        binding.nativeProjectId ||= metadata.nativeProjectId;
        emit("native.metadata", { bindingId: ticket, agentId: s.agentId, source: target.source });
      }
      for (const { taskId, response, data } of updates) {
        const task = find(currentRun.graph.tasks, taskId);
        const n = task.native;
        if (task.dispatch.response && (n.tools?.length ?? 0) >= data.tools.length
            && (n.children?.length ?? 0) >= (data.children?.length ?? 0)) continue;
        if (data.tools.length > (n.tools?.length ?? 0)) n.tools = data.tools;
        if (data.children?.length > (n.children?.length ?? 0)) n.children = data.children;
        task.dispatch.response = redact(response);
        emit("native.activity", { bindingId: ticket, taskId, agentId: s.agentId, source: s.provider });
      }
    });
  }

  async function control(id, taskId, action, { tools, confirmation: c, chatOrigin, signal } = {}) {
    const run = store.get(id);
    const task = find(run.graph.tasks, taskId);
    const n = task.native;
    const tool = action === "interrupt" ? tools?.cancel_agent_task : action === "steer" ? tools?.supplement_agent_task : null;
    if (n?.programmable || n?.client !== "codex" || !tool || !n.turnId || n.stage !== "started") {
      return { status: "unsupported", action, reason: "EXACT_ACTIVE_CONTROL_UNAVAILABLE" };
    }
    if (!c || !chatOrigin || c.client !== "codex" || c.action !== action || c.taskId !== n.taskId || c.turnId !== n.turnId
        || c.sessionId !== n.sessionId || c.cwd !== run.projectId || (action === "steer" && run.state !== "running")) {
      fail("NATIVE_CONTROL_MISMATCH");
    }
    // Existing orchestrator claims one exact approval, then rechecks the shared active turn.
    const result = await tool.execute({}, { confirmation: c, chatOrigin, signal });
    mutate(id, (_, emit) => emit("native.control", { taskId, agentId: task.agentId, action,
      state: result.stage ?? "not_submitted", bindingId: n.bindingId }));
    return result;
  }

  return { reserve, provision, bindEmptyThread, attach, release, claim, claimCreation, control, refresh,
    sessions: id => store.get(id).nativeSessions ?? [],
    capabilities: driver => capabilities(driver, discover(driver)) };
}

function parseReply(body, task) {
  let reply;
  try {
    if (typeof body !== "string" || redact(body) !== body) fail("INVALID_REPLY");
    const json = safe(body, 4000).trim().replace(/^\x60{3}(?:json)?\s*([\s\S]*?)\s*\x60{3}$/i, "$1");
    try { reply = JSON.parse(json); } catch {
      // Some agy schema responses include both the answer and its re-serialization.
      const rows = json.split(/\r?\n/);
      if (task.native?.client !== "antigravity" || rows.length !== 2) fail("INVALID_REPLY");
      reply = JSON.parse(rows[0]);
      if (digest(reply) !== digest(JSON.parse(rows[1]))) fail("INVALID_REPLY");
    }
    fields(reply, ["taskId", "judgment", "messages", "request"]);
    if (reply.taskId !== task.id || !Array.isArray(reply.messages) || reply.messages.length > 4) fail("INVALID_REPLY");
    safe(reply.judgment, 550);
    for (const message of reply.messages) {
      fields(message, ["to", "type", "body", "replyTo", "refs"]);
      key(message.to);
      safe(message.body, 550);
      if (message.replyTo && !task.assignment.messages.includes(message.replyTo)) fail("INVALID_REPLY");
      if (message.refs && (!Array.isArray(message.refs) || message.refs.some(ref => !task.assignment.inputs.includes(ref)))) fail("INVALID_REPLY");
    }
    if (reply.request) {
      fields(reply.request, ["kind", "target", "goal"]);
      one(reply.request.kind, ["spawn", "tool", "execution", "delegate", "replan"]);
      key(reply.request.target);
      safe(reply.request.goal, 400);
    }
  } catch { fail("NATIVE_REPLY_INVALID"); }
  return reply;
}

function applyReply(api, reply, task, recipe, emit) {
  const proposals = [];
  for (const [index, m] of reply.messages.entries()) {
    const to = m.to === "group" ? "group" : api.instance(m.to);
    const messageId = api.send({ ...m, to, key: task.id + ":" + index });
    proposals.push(messageId);
  }
  const entry = api.publish({ type: "result", claim: "inference", body: reply.judgment, refs: task.assignment.inputs });
  emit("native.reply", { taskId: task.id, agentId: task.agentId, entryId: entry, messages: proposals });
  const request = reply.request;
  if (request) {
    if (request.kind === "spawn" && (task.noSpawn || !task.permissions.includes("spawn"))) fail("MANAGED_DENIED");
    if (!recipe.nativeRequest) fail("NATIVE_REQUEST_UNAUTHORIZED");
    // The trusted project recipe translates proposals into ordinary guarded commands.
    emit("native.proposal", { agentId: task.agentId, taskId: task.id, action: request.kind, entryId: entry });
    const result = recipe.nativeRequest(api, { taskId: task.id, agentId: task.agentId, request, entry });
    if (result?.then) fail("NATIVE_REQUEST_ASYNC");
  }
}

module.exports = { createNativeProvider, current, transition, lifecycle, exact, parseReply, applyReply };
