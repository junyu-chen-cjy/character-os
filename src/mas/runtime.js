"use strict";
const hybrid = require("./hybrid-organization");

const { randomUUID } = require("node:crypto");
const path = require("node:path");
const architecture = require("./architecture");
const nativeProvider = require("./native-provider");
const assignment = require("./assignment");
const { createApiHarnessController } = require("./api-harness");
const { clearAgentWorkingMemory } = require("./working-memory");
const { toolRegistry, safe, list, projectPolicy } = require("./agent-spec");
const { openMasStore } = require("./store");
const { digest } = require("../agent-integration/dispatch-authorization");
const {
  MODES, TERMINAL, fail, boundedString, budget, find, subset, agentDefinition, validateGraph, taskMeta,
  permitLink, inbox, send, publish, remainingAllocation,
} = require("./domain");

const TIMEOUT = "CALL_TIMEOUT";
const durable = require("./durable-execution");
const WAITING_TASKS = new Set(["pending", "running", "awaiting-native", "awaiting-subtasks", "awaiting-approval"]);
const GRAPH_CHANGES = new Set(["task.created", "task.replanned", "task.replaced", "task.reassigned"]);
const TOPOLOGY_CHANGES = new Set(["agent.created", "topology.link", "topology.unlink", "agent.reclaimed"]);
const MAX_INBOX = 12;

function emitFor(run, append, at) {
  return (type, details) => {
    if (run.organization && GRAPH_CHANGES.has(type)) details = { ...details, graphVersion: ++run.graph.version };
    if (run.organization && TOPOLOGY_CHANGES.has(type)) details = { ...details, topologyVersion: ++run.topology.version };
    append(type, at, details);
  };
}

function organizationLedger(run, owner) {
  const { objective, criteria, constraints, facts, questions, nativeClients, maxRevisions } = run.organization;
  const agents = owner ? run.agents.filter(agent => agent.id === owner.id || agent.parentId === owner.id) : run.agents;
  const ids = new Set(agents.map(agent => agent.id));
  const work = run.graph.tasks.filter(task => ids.has(task.agentId));
  const counts = Object.create(null);
  for (const task of work) counts[task.state] = (counts[task.state] || 0) + 1;
  const waiting = work.filter(task => WAITING_TASKS.has(task.state));
  return {
    taskLedger: { objective, criteria, constraints, facts, questions, nativeClients,
      subgoals: agents.map(({ id, goal, parentId }) => ({ agentId: id, goal, parentId })),
      plan: work.map(task => ({ taskId: task.id, name: task.name, dependencies: task.dependsOn, version: run.graph.version })) },
    progressLedger: { counts, pending: waiting.map(task => ({ taskId: task.id, state: task.state,
      unmet: task.dependsOn.filter(id => find(run.graph.tasks, id).state !== "completed") })),
    outcomes: work.filter(task => !WAITING_TASKS.has(task.state)).map(task => ({ taskId: task.id, state: task.state,
      reason: task.failure, evidence: task.outputRefs, supersededBy: task.supersededBy ?? null })),
    next: run.resultRef ? "verified" : waiting.some(task => task.state === "awaiting-native") ? "observe-native"
      : waiting.some(task => task.state === "running") ? "observe-attempt" : waiting.length ? "schedule-ready-work" : "review-outcomes",
    maxRevisions },
  };
}

const defaultApiHarnessRecipe = {
  version: 1,
  start(api, input = {}) {
    const actorSpecs = Array.isArray(input?.agents) && input.agents.length
      ? input.agents
      : [{ key: "main", ...(input?.binding ? { binding: input.binding } : { definition: input?.definition ?? { role: "API Agent" } }),
          goal: input?.goal ?? "Complete assigned task" }];
    const agentMap = new Map();
    for (const item of actorSpecs) {
      const id = api.spawn({
        ...(item.binding ? { binding: item.binding } : { definition: item.definition ?? { role: item.role || "API Agent", instructions: item.instructions || "" } }),
        ...(item.layer ? { layer: item.layer } : {}),
        goal: item.goal || "Complete role responsibilities",
        ...(item.permissions ? { permissions: item.permissions } : {}),
        ...(item.privateState ? { privateState: item.privateState } : {}),
        ...(item.allocation ? { allocation: item.allocation } : {}),
      });
      agentMap.set(item.key || item.binding || id, id);
    }
    for (const [from, to] of input?.links ?? []) {
      api.link(agentMap.get(from) ?? from, agentMap.get(to) ?? to);
    }
    const taskSpecs = Array.isArray(input?.tasks) && input.tasks.length
      ? input.tasks
      : [{ key: "root", agent: actorSpecs[0].key || actorSpecs[0].binding, name: input?.name || "Execute task",
          input: input?.task || input?.goal || "Complete task", harness: input?.harness ?? true }];
    const taskMap = new Map();
    for (const t of taskSpecs) {
      const tid = api.task({
        agentId: agentMap.get(t.agent) ?? t.agent ?? [...agentMap.values()][0],
        name: t.name || "Harness task",
        input: t.input,
        ...(t.goal ? { goal: t.goal } : {}),
        ...(t.reason ? { reason: t.reason } : {}),
        ...(t.kind ? { kind: t.kind } : {}),
        ...(t.tool ? { tool: t.tool } : {}),
        ...(t.permissions ? { permissions: t.permissions } : {}),
        dependsOn: (t.dependsOn ?? []).map((k) => taskMap.get(k) ?? k),
        inboxFrom: (t.inboxFrom ?? []).map((k) => agentMap.get(k) ?? k),
        ...((t.kind ?? "model") === "model" ? { harness: t.harness ?? true } : {}),
      });
      if (t.key) taskMap.set(t.key, tid);
    }
  },
  complete() {},
};

function createMasRuntime({
  filename,
  storage,
  model,
  tools = {},
  toolDefinitions = [],
  verifiers = {},
  memoryCore = null,
  hybridHost, programmableHost,
  discover: discoverHost = () => ({}),
  recipes = {},
  now = Date.now,
}) {
  recipes = { "api-harness": defaultApiHarnessRecipe, ...recipes };
  function discover(driver) {
    const host = discoverHost(driver);
    const bound = driver.kind === "api" && model?.capabilitiesFor?.(driver);
    return bound ? { ...host, modelCapabilities: bound } : host;
  }
  tools = { ...tools };
  const registry = toolRegistry(tools, toolDefinitions);
  const store = storage ?? openMasStore(filename);
  const active = new Map();
  let closed = false;

  function recipeFor(run) {
    const recipe = Object.hasOwn(recipes, run.recipe) ? recipes[run.recipe] : null;
    if (!recipe || recipe.version !== run.recipeVersion) fail("RECIPE_VERSION");
    return recipe;
  }

  function mutate(id, change) {
    if (closed) fail("RUNTIME_CLOSED");
    return store.transact(id, (run, append) => {
      const at = now();
      return change(run, emitFor(run, append, at), at);
    });
  }

  const native = nativeProvider.createNativeProvider({ store, mutate, discover });

  const programmable = require("./programmable").createProgrammable({ store, mutate, native, discover, now, host: programmableHost,
    observeNative: (id, taskId, report) => observeNative(id, taskId, report, true) });

  function unlink(run, id, emit) {
    run.topology.communication = run.topology.communication.filter(edge => {
      if (edge.from !== id && edge.to !== id) return true;
      emit("topology.unlink", edge);
      return false;
    });
  }

  function commands(run, emit, at, task = null) {
    const agent = task && find(run.agents, task.agentId);
    function canEdit(target) {
      if (!task) return;
      if (run.architecture && run.architecture.mode !== "automatic") {
        if (!task.permissions.includes("organize")) fail("PERMISSION_SCOPE");
        assignment.checkRoute(run, "manages", agent, find(run.agents, target.agentId));
        return;
      }
      if (run.organization && !agent.parentId && task.permissions.includes("organize")) return;
      if (!task.permissions.includes("organize") || (target.parentId !== task.id && target.parentId !== task.parentId)) {
        fail("PERMISSION_SCOPE");
      }
      if (run.organization && agent.parentId && target.agentId !== agent.id
          && find(run.agents, target.agentId).parentId !== agent.id) fail("PERMISSION_SCOPE");
    }
    return {
      branchParent(id) {
        if (task || run.recipe!==hybrid.name || run.hybrid) fail("ORGANIZATION_SCOPE");
        return commands(run,emit,at,find(run.graph.tasks,id));
      },
      sealBranches(config) {
        if (task || run.recipe!==hybrid.name || run.hybrid || !hybridHost) fail("ORGANIZATION_SCOPE");
        hybrid.seal(run,config,emit);
      },
      organization(spec) {
        if (task || run.organization || run.agents.length) fail("ORGANIZATION_SCOPE");
        run.organization = structuredClone(spec);
        run.topology.version = 0;
        run.graph.version = 0;
        emit("organization.created", { objective: spec.objective, criteria: spec.criteria });
      },
      // Trusted recipes only. State changes share the task settlement transaction.
      discussions() {
        if (!run.organization || !task?.context?.society) fail("PERMISSION_SCOPE");
        return run.discussions ??= [];
      },
      invalidate(refs, reason) {
        if (!task?.context?.society || !task.permissions.includes("organize")) fail("PERMISSION_SCOPE");
        const expired = new Set(refs);
        for (const entry of run.blackboard) {
          if (!expired.has(entry.id) && !entry.refs.some(ref => expired.has(ref))) continue;
          expired.add(entry.id);
          if (entry.current === false) continue;
          entry.current = false;
          if (entry.artifactId) find(run.artifacts, entry.artifactId).current = false;
          emit("blackboard.invalidated", { entryId: entry.id, reason, byTaskId: task.id });
        }
      },
      event(type, fields) {
        if (!task?.context?.society) fail("PERMISSION_SCOPE");
        emit(`society.${type}`, { ...fields, taskId: task.id, agentId: agent.id });
      },
      retire(id) {
        const member = find(run.agents, id);
        if (!task?.permissions.includes("organize") || member.parentId !== agent.id
            || run.graph.tasks.some(row => row.agentId === id && WAITING_TASKS.has(row.state))
            || run.agents.some(row => row.parentId === id)) fail("PERMISSION_SCOPE");
        if (member.state === "reclaimed") return;
        member.state = "reclaimed";
        clearAgentWorkingMemory(member);
        // Closed leaves cannot spend their unused escrow again.
        member.allocation = { ...member.spent };
        unlink(run, id, emit);
        emit("agent.reclaimed", { agentId: id, spent: member.spent });
      },
      capacity() {
        return { ...remainingAllocation(run, agent), remainingTasks: run.budget.tasks - run.graph.tasks.length,
          remainingAgents: run.budget.agents - run.agents.length, depth: agent.depth, maxDepth: run.budget.depth };
      },
      ledger() {
        return organizationLedger(run, agent);
      },
      decision(action, reason, refs = []) {
        if (!run.organization || !task) fail("ORGANIZATION_SCOPE");
        emit("organization.decision", { agentId: agent.id, taskId: task.id, action, reason: boundedString(reason, 400), refs });
      },
      spawn(spec) {
        if (task && !task.permissions.includes("spawn")) fail("PERMISSION_SCOPE");
        if (task?.noSpawn) fail("MANAGED_DENIED");
        if (typeof spec.definition === "string" && !run.definitions.some(item => item.id === spec.definition)) {
          const definition = store.definition(run.projectId, spec.definition);
          if (!definition) fail("UNKNOWN_DEFINITION");
          run.definitions.push(definition);
        }
        return assignment.bind(run, spec, task, emit, registry, discover, model);
      },
      instance(binding) {
        const instance = run.agents.find(a => a.binding?.key === binding && a.state !== "reclaimed");
        if (!instance) fail("UNKNOWN_BINDING");
        return instance.id;
      },
      task(spec) {
        if (task && !task.permissions.includes("delegate")) fail("PERMISSION_SCOPE");
        if (task && run.organization && spec.agentId !== agent.id && find(run.agents, spec.agentId).parentId !== agent.id
          && !architecture.allowed(run.architecture ?? { edges: [] }, "delegates", agent.binding?.key, find(run.agents, spec.agentId).binding?.key)) {
          fail("PERMISSION_SCOPE");
        }
        // A moderator continuation is a sibling in the same authority, not a new delegation level.
        if (spec.continuation) {
          if (!run.organization || agent?.id !== spec.agentId || agent.parentId || !task.permissions.includes("organize")) fail("PERMISSION_SCOPE");
          subset(spec.permissions ?? agent.permissions, task.permissions);
          return assignment.assign(run, { ...spec, dependsOn: [...(spec.dependsOn ?? []), task.id] }, task, emit, true);
        }
        return assignment.assign(run, spec, task, emit);
      },
      link(from, to) {
        if (task && !task.permissions.includes("organize")) fail("PERMISSION_SCOPE");
        assignment.checkRoute(run, "communicates", find(run.agents, from), find(run.agents, to));
        permitLink(run, from, to, emit);
      },
      replan(taskId, dependsOn, reason = "Updated dependencies", phase) {
        const target = find(run.graph.tasks, taskId);
        canEdit(target);
        if (target.state !== "pending" && !(run.organization && target.failure === "DEPENDENCY_FAILED")) fail("TASK_ALREADY_STARTED");
        if (!Array.isArray(dependsOn)) fail("INVALID_DEPENDENCIES");
        const previous = target.dependsOn;
        target.dependsOn = [...new Set(dependsOn)];
        if (phase && run.organization) target.context.phase = phase;
        validateGraph(run.graph.tasks);
        if (target.assignment) {
          target.assignment.dependencies = target.dependsOn;
          target.assignment.version++;
          target.assignment.reason = boundedString(reason, 400);
        }
        target.state = "pending";
        target.failure = null;
        emit("task.replanned", { taskId, previous, dependsOn: target.dependsOn, byTaskId: task?.id ?? null, reason });
      },
      replace(oldId, newId, reason) {
        if ((!run.organization && !run.architecture) || !task?.permissions.includes("organize")) fail("ORGANIZATION_SCOPE");
        const old = find(run.graph.tasks, oldId);
        const next = find(run.graph.tasks, newId);
        if (!["completed", "failed", "blocked"].includes(old.state) || old.supersededBy
            || next.parentId !== task.id || oldId === newId) fail("REPLACEMENT_SCOPE");
        const owner = find(run.agents, old.agentId);
        if (run.architecture && run.architecture.mode !== "automatic") canEdit(old);
        else if (agent.parentId && owner.id !== agent.id && owner.parentId !== agent.id) fail("REPLACEMENT_SCOPE");
        old.supersededBy = newId;
        emit("task.replaced", { taskId: oldId, replacementId: newId, byTaskId: task.id, reason: boundedString(reason, 400) });
        for (const dependent of run.graph.tasks) {
          if (dependent.id !== newId && dependent.dependsOn.includes(oldId)
              && (dependent.state === "pending" || dependent.failure === "DEPENDENCY_FAILED")) {
            this.replan(dependent.id, dependent.dependsOn.map(id => id === oldId ? newId : id), reason);
          }
        }
      },
      reassign(taskId, agentId, reason) {
        const target = find(run.graph.tasks, taskId);
        canEdit(target);
        if (!run.organization || target.state !== "pending" || target.kind !== "model") fail("REASSIGNMENT_SCOPE");
        const next = find(run.agents, agentId);
        if (next.state === "reclaimed" || find(run.definitions, next.definitionId).kind !== "cognitive"
          || (agent?.parentId && next.id !== agent.id && next.parentId !== agent.id)) fail("REASSIGNMENT_SCOPE");
        subset(target.permissions, next.permissions);
        if (target.assignment) {
          if (run.architecture.mode !== "automatic") fail("REASSIGNMENT_SCOPE");
          const spec = assignment.role(run, next);
          Object.assign(target.assignment, { recipient: agentId, specId: spec.id, specVersion: spec.version,
            version: target.assignment.version + 1, driver: spec.driver, reason: boundedString(reason, 400) });
        }
        const previous = target.agentId;
        target.agentId = agentId;
        emit("task.reassigned", { taskId, agentId, previous, byTaskId: task?.id ?? null, reason: boundedString(reason, 400) });
      },
      context() {
        return structuredClone(task.context);
      },
      publish(spec) {
        return publish(run, task, spec, emit, at, task.kind === "tool");
      },
      send(spec) {
        if (run.hybrid && spec.to!=="group") {
          const relay=run.hybrid.transfers.find(h=>h.source.agent===spec.to);
          if (relay) {
            assignment.communication(run,agent,spec.to,spec.type);
            spec={...spec,to:relay.target.agent};
          }
        }
        if (run.hybrid && spec.refs?.some(id=>!task.assignment.inputs.includes(id) && !task.outputRefs.includes(id))) fail("PERMISSION_SCOPE");
        assignment.communication(run, agent, spec.to, spec.type);
        return send(run, task, spec, emit, at);
      },
      peers() {
        return run.topology.communication.filter(link => link.from === agent.id).map(link => link.to);
      },
      remember(value) {
        if (assignment.role(run, agent)?.memoryPolicy.working === false) fail("PERMISSION_SCOPE");
        agent.privateState = boundedString(value, 800, true);
      },
      result(entryId) {
        if (task.kind !== "tool" || !task.outputRefs.includes(entryId)) fail("UNVERIFIED_RESULT");
        const entry = find(run.blackboard, entryId);
        if (assignment.role(run, agent)?.verificationPolicy.independent
          && (!task.dependsOn.length || task.dependsOn.some(id => find(run.graph.tasks, id).agentId === agent.id))) {
          fail("INDEPENDENT_REVIEW_REQUIRED");
        }
        if (entry.current === false || entry.verification !== "verified") fail("UNVERIFIED_RESULT");
        run.resultRef = entryId;
        emit("run.verified", { taskId: task.id, entryId });
      },
    };
  }

  function registerDefinition(projectId, spec) {
    if (closed) fail("RUNTIME_CLOSED");
    boundedString(projectId, 1024);
    const fields = agentDefinition(spec, "");
    const definition = { ...fields, id: digest([projectId, fields]) };
    store.insertDefinition(projectId, definition);
    return definition.id;
  }

  function create({ projectId, mode, recipe: recipeId, model: selection, modelBindings, limits, permissions, input, caseId = recipeId, plan, objective, constraints = [], criteria = [], policy }) {
    if (closed) fail("RUNTIME_CLOSED");
    if (!MODES.includes(mode)) fail("INVALID_MODE");
    if (!Array.isArray(permissions) || permissions.length > 24) fail("INVALID_PERMISSIONS");
    const at = now();
    const id = randomUUID();
    const run = {
      architecture: architecture.compile(store, projectId, plan), specs: [], projectPolicy: projectPolicy(policy),
      objective: objective == null ? null : boundedString(objective, 1200),
      constraints: list(constraints, v => safe(v, 300)), criteria: list(criteria, v => safe(v, 240)),
      id, schema: 1, recipe: boundedString(recipeId, 80), recipeVersion: recipes[recipeId]?.version,
      projectId: boundedString(projectId, 1024), caseId: boundedString(caseId, 120), mode, state: "queued", sequence: 0,
      model: {
        profileId: safe(selection.profileId, 120), model: safe(selection.model, 120),
        effort: boundedString(selection.effort ?? "", 24, true), identity: boundedString(selection.identity, 128),
      },
      ...(modelBindings ? { modelBindings: structuredClone(modelBindings) } : {}),
      pinnedModels: {},
      budget: budget(limits), permissions: [...new Set(permissions.map(permission => boundedString(permission, 100)))],
      createdAt: at, deadline: at + limits.durationMs, endedAt: null, failure: null,
      usage: { modelCalls: 0, cost: 0, knownTokens: 0, unknownCalls: 0, peakConcurrency: 0 },
      group: { id: randomUUID(), runId: id }, topology: { management: [], ownership: [], communication: [] },
      graph: { id: randomUUID(), tasks: [] }, definitions: [], agents: [],
      messages: [], blackboard: [], artifacts: [], resultRef: null,
    };
    const problems = architecture.issues(run.architecture, registry, discover, { ...run, modelService: model });
    if (problems.length) fail(problems[0].code);
    const recipe = recipeFor(run);
    store.transact(id, (record, append) => {
      const emit = emitFor(record, append, at);
      emit("run.created", { mode, recipe: recipeId, version: recipe.version, budget: run.budget, model: run.model });
      recipe.start(commands(record, emit, at), structuredClone(input));
      if (record.hybrid) hybridHost.init?.(record,at);
      if (!run.graph.tasks.length) fail("EMPTY_GRAPH");
    }, run);
    return id;
  }

  function stopClaim(run, task, reason, emit, at) {
    const claim = task.claim;
    if (task.kind === "model") run.usage.unknownCalls++;
    task.state = "failed";
    task.failure = reason;
    task.claim = null;
    emit("attempt.finished", {
      taskId: task.id, agentId: task.agentId, attemptId: claim.id, kind: task.kind,
      outcome: "unknown", reason, elapsedMs: at - claim.at, tokens: null, cost: claim.reserve,
    });
  }

  function finishRun(run, state, reason, emit, at) {
    const proposal=run.hybrid?.evolution && require("./evolution").pending(run.hybrid.evolution);
    if (proposal) {
      proposal.state="cancelled";proposal.decisionAt=at;proposal.error=reason || "RUN_ENDED";
      emit("evolution.cancelled",{requestId:proposal.id,error:proposal.error});
    }
    for (const task of run.graph.tasks) {
      if (task.state === "running") stopClaim(run, task, reason, emit, at);
      if (["pending", "awaiting-native", "awaiting-subtasks", "awaiting-approval"].includes(task.state)) {
        task.state = "blocked";
        if (task.harness) task.harness.status = "blocked";
        task.failure = task.native && reason === "RUN_TIMEOUT" ? "NATIVE_OUTCOME_UNVERIFIED" : reason;
        emit("task.blocked", taskMeta(task));
      }
    }
    if (run.hybrid) for (const task of run.graph.tasks) {
      if (state==="cancelled") task.stop ||= task.state==="blocked";
      hybrid.complete(run,task,emit,at);
      find(run.agents,task.agentId).state=task.state;
    }
    run.state = state;
    run.failure = reason;
    run.endedAt = at;
    for (const agent of run.agents) {
      if (agent.binding?.ownerId && assignment.role(run, find(run.agents, agent.binding.ownerId)).delegationPolicy.reclaim === "run-end") {
        clearAgentWorkingMemory(agent);
      }
      if (!run.hybrid && agent.state !== "reclaimed") agent.state = state === "completed" ? "completed" : state;
    }
    for (const session of run.discussions ?? []) {
      if (session.outcome) continue;
      session.outcome = state === "cancelled" ? "cancelled"
        : ["budget-exhausted", "timed-out"].includes(state) ? "budget-exhausted" : "execution-failed";
      session.reason = reason;
      emit("society.terminated", { sessionId: session.id, outcome: session.outcome, reason });
    }
    emit("run.finished", { state, reason, usage: { ...run.usage }, resultRef: run.resultRef });
  }

  function reconcile(run, emit, at) {
    if (TERMINAL.has(run.state)) return;
    if (run.durable?.frozenAt != null) return;
    if (at >= run.deadline) {
      finishRun(run, "timed-out", "RUN_TIMEOUT", emit, at);
      return;
    }
    const tasks = run.graph.tasks;
    for (const task of tasks) {
      if (task.state === "running" && at >= task.claim.until) stopClaim(run, task, "UNCERTAIN_ATTEMPT", emit, at);
    }
    let changed;
    do {
      changed = false;
      for (const task of tasks) {
        if (task.state === "awaiting-subtasks" && task.harness) {
          const allSettled = task.harness.awaitedTaskIds.every((depId) => {
            const child = tasks.find((t) => t.id === depId);
            return !child || ["completed", "failed", "blocked"].includes(child.state);
          });
          if (allSettled) {
            task.state = "pending";
            task.harness.status = "ready";
            emit("harness.resumed", {
              taskId: task.id,
              agentId: task.agentId,
              reason: "subtasks-settled",
              awaitedTaskIds: [...task.harness.awaitedTaskIds],
            });
            changed = true;
          }
          continue;
        }
        if (task.state !== "pending" || task.waitForSettlement) continue;
        if (task.dependsOn.some(id => ["failed", "blocked"].includes(find(tasks, id).state))) {
          task.state = "blocked";
          if (task.harness) task.harness.status = "blocked";
          task.failure = "DEPENDENCY_FAILED";
          emit("task.blocked", taskMeta(task));
          changed = true;
        }
      }
    } while (changed);
    for (const agent of run.agents) {
      if (agent.state === "reclaimed" || run.hybrid && agent.state==="transferred") continue;
      const owned = tasks.filter(task => task.agentId === agent.id);
      agent.state = run.state === "paused" ? "paused" : owned.some(task => task.state === "running") ? "running"
        : owned.some(task => WAITING_TASKS.has(task.state)) || !owned.length ? "waiting"
          : owned.some(task => task.state !== "completed") ? "failed" : "completed";
    }
    if (run.hybrid) for (const t of [...tasks]) if (!durable.unfinished(t)) hybrid.complete(run,t,emit,at);
    for (const member of [...run.agents].reverse()) {
      if (!member.binding?.ownerId || !["completed", "failed"].includes(member.state)) continue;
      const owner = find(run.agents, member.binding.ownerId);
      if (assignment.role(run, owner).delegationPolicy.reclaim === "on-settlement"
          && !run.agents.some(child => child.binding?.ownerId === member.id && child.state !== "reclaimed")) {
        member.state = "reclaimed";
        clearAgentWorkingMemory(member);
        if (member.allocation) member.allocation = { ...member.spent };
        unlink(run, member.id, emit);
        emit("agent.reclaimed", { agentId: member.id, ownerId: owner.id });
      }
    }
    if (run.hybrid?.evolution && run.state==="running") {
      hybridHost.collect(run,emit,at,(draft,out)=>commands(draft,out,at));
      if (!run.durable.cancel && require("./evolution").pending(run.hybrid.evolution) &&
          !run.graph.tasks.some(t=>WAITING_TASKS.has(t.state))) {
        durable.freeze(run,at);
        emit("evolution.awaiting-review",{});
        return;
      }
    }
    if (run.state !== "paused" && !run.graph.tasks.some(task => WAITING_TASKS.has(task.state))) {
      if (run.durable?.cancel) return finishRun(run, "cancelled", "CANCELLED", emit, at);
      const owner = !run.hybrid && run.durable?.delivery && durable.owner(run);
      if (owner?.edit?.stage===1 && owner.state==="completed") {
        durable.freeze(run,at);
        emit("workspace.awaiting-handoff",{taskId:owner.id});
        return;
      }
      if (run.hybrid) hybrid.finish(run,emit,at);
      const required = run.graph.tasks.filter(task => task.required !== false && !task.supersededBy);
      const reason = required.find(task => task.state === "failed")?.failure
        ?? required.find(task => task.state === "blocked")?.failure
        ?? (run.architecture?.bindings.some(b => !run.agents.some(a => a.binding.key === b.key)) ? "INCOMPLETE_PLAN" : null)
        ?? (run.organization && !run.resultRef && !run.hybrid?.receipt ? "ORGANIZATION_UNVERIFIED" : null);
      finishRun(run, reason ? "failed" : "completed", reason ?? null, emit, at);
    }
  }

  function inputFor(run, task) {
    const agent = find(run.agents, task.agentId);
    const definition = find(run.definitions, agent.definitionId);
    // Inbox contents are ordered and delivered only to the intended recipient. Dependencies share published evidence.
    const received = availableInbox(run, task);
    const evidenceIds = new Set([
      ...task.dependsOn.flatMap(id => find(run.graph.tasks, id).outputRefs),
      ...received.flatMap(message => message.refs),
    ]);
    const evidence = run.blackboard.filter(entry => entry.current !== false && evidenceIds.has(entry.id)).slice(-12);
    const input = {
      task: task.input, goal: agent.goal, privateState: agent.privateState,
      messages: received.map(({ id, sender, type, replyTo, refs, body }) => ({ id, sender, type, replyTo, refs, body })),
      evidence: evidence.map(({ id, authorId, type, claim, verification, body }) => ({ id, authorId, type, claim, verification, body })),
    };
    if (run.organization) {
      const { taskLedger, progressLedger } = organizationLedger(run, agent);
      input.organization = { criteria: taskLedger.criteria, constraints: taskLedger.constraints, context: task.context };
      if (task.kind === "model") {
        input.organization.context = { phase: task.context.phase, ...(task.context.facts ? { facts: task.context.facts } : {}),
          ...(task.context.scope?.nativeClients.length ? { writePaths: task.context.scope.writePaths, verifyPaths: task.context.scope.verifyPaths } : {}) };
      } else {
        const workers = run.graph.tasks.filter(candidate => candidate.context.phase === "work" && candidate.state === "completed"
          && find(run.agents, candidate.agentId).depth >= 2 && candidate.completedAttempt);
        input.organization.structure = { maxDepth: Math.max(...run.agents.map(member => member.depth), 0),
          parallelWorkers: workers.some(left => workers.some(right => left.agentId !== right.agentId
            && left.completedAttempt.startedAt < right.completedAttempt.endedAt
            && right.completedAttempt.startedAt < left.completedAttempt.endedAt)) };
      }
      if (["plan", "revise", "integrate"].includes(task.context.phase)) {
        Object.assign(input.organization, { taskLedger, progressLedger, remaining: remainingAllocation(run, agent) });
      }
      input.dependencies = task.dependsOn.map(id => {
        const predecessor = find(run.graph.tasks, id);
        return { taskId: id, title: predecessor.name, kind: predecessor.kind, state: predecessor.state, failure: predecessor.failure,
          outputRefs: predecessor.outputRefs };
      });
    }
    if (task.context?.packet && task.kind === "model") {
      // No implicit sharing via DAG dependencies, plan ledgers, native reports or message refs.
      delete input.organization;
      delete input.dependencies;
      input.evidence = [];
      input.discussion = structuredClone(task.context.packet);
    }
    if (task.assignment) {
      // Explicit plans propagate the restriction through all consumed data, including
      // requests disguised as evidence. Legacy moderators retain their own authority.
      const planned = run.architecture.mode !== "automatic";
      const sources = received.filter(m => planned || ["task-request", "replan-request", "rework-request", "resource-request"].includes(m.type))
        .map(m => m.taskId);
      if (planned) sources.push(...task.dependsOn);
      if (sources.some(id => {
        const source = find(run.graph.tasks, id);
        return source.noSpawn || !source.permissions.includes("spawn")
          || !assignment.role(run, find(run.agents, source.agentId)).delegationPolicy.allowManagedSubagents;
      })) task.noSpawn = true;
    }
    const prompts = assignment.context(run, task, agent, definition, input, registry);
    return { input, prompts };
  }

  function availableInbox(run, task) {
    const messages = inbox(run, task.agentId, true).filter(message => (run.hybrid || task.inboxFrom.includes(message.sender))
      && (!task.context?.messageIds || task.context.messageIds.includes(message.id)));
    const selected = new Set(task.inboxFrom.map(sender => messages.find(message => message.sender === sender)).filter(Boolean));
    for (const message of messages) {
      if (selected.size >= MAX_INBOX) break;
      selected.add(message);
    }
    return [...selected].sort((a, b) => a.order - b.order);
  }

  function claimNext(id) {
    return mutate(id, (run, emit, at) => {
      reconcile(run, emit, at);
      if (run.state !== "running" || run.durable?.frozenAt != null || run.hybrid && (run.durable.pause || run.durable.cancel)) return null;
      const tasks = run.graph.tasks;
      const concurrent = tasks.filter(run.hybrid ? hybrid.lease : assignment.occupying).length;
      if (concurrent >= Math.min(run.budget.concurrency,run.hybrid?.evolution?.policy.concurrency ?? Infinity)) return null;
      const eligible = tasks.filter(task => {
        if (task.state !== "pending" || durable.held(task) && !(run.hybrid && durable.quota.has(task.waitReason) && !task.stop && !task.holds?.length) || tasks.some(other => other.agentId === task.agentId && ["running", "awaiting-native"].includes(other.state))) return false;
        return task.dependsOn.every(dep => {
          const predecessor = find(tasks, dep);
          return task.waitForSettlement ? !WAITING_TASKS.has(predecessor.state) : predecessor.state === "completed";
        })
          && task.inboxFrom.every(sender => availableInbox(run, task).some(message => message.sender === sender));
      });
      // Local validation and bookkeeping can finish after the last admitted model call.
      const ordered = run.hybrid ? eligible.sort((a,b)=>(a.branch.since ?? at)-(b.branch.since ?? at)) : eligible.sort((left, right) => Number(left.kind === "model") - Number(right.kind === "model")
        || (right.priority ?? 0) - (left.priority ?? 0));
      let next;
      for (const task of ordered) {
        if (run.hybrid && !hybridHost.admit(run,task,emit,at)) continue;
        const agent = find(run.agents, task.agentId);
        const issue = assignment.admissionIssue(run, agent, registry, discover);
        if (issue) {
          if (run.hybrid) {
            task.failure=issue;
            task.state="failed";
            emit("task.settled",taskMeta(task));
            continue;
          }
          finishRun(run, "failed", issue, emit, at);
          return null;
        }
        const { input, prompts } = inputFor(run, task);
        const resumedHarness = Boolean(
          task.harness && (task.harness.round > 0 || task.harness.pendingRound || task.harness.usage.modelCalls > 0)
        );
        const needsFreshModelCall = task.kind === "model" && !(task.harness && task.harness.pendingRound);
        const reserve = task.kind === "model" && !resumedHarness
          ? Buffer.byteLength(JSON.stringify(prompts), "utf8") + 64 + run.budget.outputTokens
          : 0;
        const capacity = remainingAllocation(run, agent);
        const canAffordCall = !needsFreshModelCall || (
          run.usage.modelCalls + (run.usage.nativeDispatches ?? 0) < run.budget.calls
          && run.usage.cost + reserve <= run.budget.cost
          && capacity.calls > 0
          && capacity.cost >= reserve
        );
        if (assignment.available(run, agent, reserve, needsFreshModelCall ? task.kind : "tool") && canAffordCall) {
          next = { task, agent, input, prompts, reserve, resumedHarness };
          break;
        }
        if (run.hybrid && !concurrent) {
          task.failure="MODEL_BUDGET";
          task.state="failed";
          emit("task.settled",taskMeta(task));
        }
      }
      if (!next) {
        if (run.hybrid) { reconcile(run,emit,at); return null; }
        if (eligible.length && !concurrent) finishRun(run, "budget-exhausted", "MODEL_BUDGET", emit, at);
        return null;
      }
      const { task, agent, input, prompts, reserve, resumedHarness } = next;
      const agentSelection = agent.binding?.modelSelection ?? run.model;
      const attempt = { id: randomUUID(), at, until: Math.min(at + run.budget.callMs, run.deadline), reserve };
      if (task.assignment) {
        task.assignment.inputs = input.evidence.map(e => e.id);
        task.assignment.messages = input.messages.map(m => m.id);
        task.dispatch = { ...(task.dispatch ?? {}), attemptId: attempt.id, at, kind: task.kind,
          instruction: architecture.redact(task.input), tool: task.tool, managedSubagents: input.role.managedSubagents };
        if (task.kind === "model") Object.assign(task.dispatch, {
          visibleInput: { task: input.task, messageIds: task.assignment.messages, evidenceIds: task.assignment.inputs },
          role: input.role, system: architecture.redact(prompts[0].content), requestDigest: digest(prompts),
          profileId: agentSelection.profileId, model: agentSelection.model, effort: agentSelection.effort, tools: input.tools.map(t => t.id),
        });
      }
      if (task.branch) {
        task.branch.claimVersion=task.assignment.version;
        task.branch.startedAt ??= at;
        task.branch.turn++;
      }
      task.claim = attempt;
      task.state = "running";
      agent.state = "running";
      if (task.kind === "model" && !resumedHarness) {
        run.usage.modelCalls++;
        if (agent.spent) {
          agent.spent.calls++;
          agent.spent.cost += reserve;
        }
      }
      run.usage.cost += reserve;
      run.usage.peakConcurrency = Math.max(run.usage.peakConcurrency, concurrent + 1);
      if (!resumedHarness) {
        emit("attempt.started", { taskId: task.id, agentId: task.agentId, attemptId: attempt.id,
          kind: task.kind, ...(task.harness ? { round: 1 } : {}), tool: task.tool, reserve, leaseUntil: attempt.until,
          inbox: input.messages.map(message => message.id) });
      } else {
        emit("harness.claimed", {
          taskId: task.id,
          agentId: task.agentId,
          attemptId: attempt.id,
          round: task.harness.round + (task.harness.pendingRound ? 0 : 1),
          leaseUntil: attempt.until,
        });
      }
      const wireSelection = {
        profileId: agentSelection.profileId,
        model: agentSelection.model,
        effort: agentSelection.effort,
        identity: agentSelection.identity,
      };
      return { task: structuredClone(task), attempt, input, prompts, selection: wireSelection, projectId: run.projectId,
        maxOutputTokens: run.budget.outputTokens, client: find(run.definitions, find(run.agents, task.agentId).definitionId).client };
    });
  }

  function settle(id, work, response, error) {
    const { task: claimed, attempt, input } = work;
    function commit(failure) {
      mutate(id, (run, emit, at) => {
        const task = find(run.graph.tasks, claimed.id);
        if (task.claim?.id !== attempt.id || run.state !== "running") return;
        if (task.dispatch) Object.assign(task.dispatch, { endedAt: at, apiRun: response?.apiRun, reportedModel: response?.reportedModel ?? null,
          usage: response?.usage ?? null, resultDigest: response?.content == null ? null : digest(response.content) });
        if (task.dispatch && response?.content != null && task.kind === "model" && !input.privateState && !input.discussion) {
          task.dispatch.response = architecture.redact(response.content).slice(0, 6000);
        }
        const tokens = response?.usage ?? null;
        const total = Number.isSafeInteger(tokens?.total) && tokens.total >= 0 ? tokens.total : null;
        const cost = total ?? attempt.reserve;
        if (task.kind === "model") {
          run.usage.cost += cost - attempt.reserve;
          const agent = find(run.agents, task.agentId);
          if (agent.spent) {
            agent.spent.cost += cost - attempt.reserve;
            if (remainingAllocation(run, agent).cost < 0 || !assignment.available(run, agent, 0, task.kind, true)) failure = "PROVIDER_BUDGET_OVERRUN";
          }
          if (total === null) run.usage.unknownCalls++;
          else run.usage.knownTokens += total;
        }
        if (at >= run.deadline) failure = "RUN_TIMEOUT";
        else if (at >= attempt.until) failure = TIMEOUT;
        else if (run.usage.cost > run.budget.cost) failure = "PROVIDER_BUDGET_OVERRUN";
        emit("attempt.finished", {
          taskId: task.id, agentId: task.agentId, attemptId: attempt.id, kind: task.kind, tool: task.tool,
          outcome: failure ? "failed" : "completed", reason: failure, elapsedMs: at - attempt.at,
          tokens, cost, apiRun: response?.apiRun, reportedModel: response?.reportedModel ?? null,
        });
        if (!failure) {
          const api = commands(run, emit, at, task);
          if (task.kind === "execution-request" || task.kind === "native") {
            task.result = { client: work.client, approval: "required" };
            if (task.native) task.native.stage = "awaiting-authorization";
            emit("execution.requested", { taskId: task.id, agentId: task.agentId, client: work.client, review: "required" });
          } else {
            recipeFor(run).complete(api, { ...taskMeta(task), input, output: response.content });
          }
          if (task.native?.protocol) {
            const session = nativeProvider.current(run, task.agentId);
            if (session && (session.sessionId || !session.creationPlan)) nativeProvider.transition(session, "waiting-authorization", emit, task.id);
          }
          for (const message of task.native?.protocol ? [] : input.messages) {
            find(run.messages, message.id).consumed.push({ agentId: task.agentId, taskId: task.id, at });
            emit("message.consumed", { messageId: message.id, agentId: task.agentId, taskId: task.id });
          }
        }
        task.claim = null;
        task.state = failure ? "failed" : task.native ? "awaiting-native" : "completed";
        task.failure = failure;
        if (run.organization && !failure) task.completedAttempt = { startedAt: attempt.at, endedAt: at };
        emit("task.settled", taskMeta(task));
        if (["MODEL_BUDGET", "MESSAGE_BUDGET", "AGENT_BUDGET", "TASK_BUDGET", "DEPTH_BUDGET", "EVIDENCE_BUDGET",
          "PROVIDER_BUDGET_OVERRUN"].includes(failure)) finishRun(run, "budget-exhausted", failure, emit, at);
        else reconcile(run, emit, at);
      });
    }
    try {
      commit(error);
    } catch (failure) {
      // A rejected recipe result rolls back all proposed side effects, including message acknowledgements.
      const hardRequirement = /^HARD_REQUIREMENT:[A-Za-z]+$/.test(failure.code);
      commit(RECIPE_FAILURES.has(failure.code) || hardRequirement ? failure.code : "RESULT_REJECTED");
    }
  }

  function settleHarnessTask(run, task, response, failure, emit, at, options = {}) {
    const startedAt = task.claim?.at ?? at;
    if (!failure) {
      try {
        const api = commands(run, emit, at, task);
        const output = typeof task.harness.finalOutput === "string"
          ? task.harness.finalOutput
          : JSON.stringify(task.harness.finalOutput ?? {});
        if (task.handoffId && /^\s*CONFLICT:/i.test(output)) {
          failure = "HANDOFF_CONFLICT";
          task.harness.status = "failed";
        } else recipeFor(run).complete(api, { ...taskMeta(task), input: inputFor(run, task).input, output });
      } catch (recipeErr) {
        const hardRequirement = /^HARD_REQUIREMENT:[A-Za-z]+$/.test(recipeErr?.code);
        failure = RECIPE_FAILURES.has(recipeErr?.code) || hardRequirement ? recipeErr.code : "RESULT_REJECTED";
        task.harness.status = "failed";
      }
    }
    task.claim = null;
    task.state = failure ? "failed" : "completed";
    task.failure = failure;
    if (run.organization && !failure) task.completedAttempt = { startedAt, endedAt: at };
    emit("task.settled", taskMeta(task));
    if ((!run.hybrid || failure==="PROVIDER_BUDGET_OVERRUN") && ["MODEL_BUDGET", "MESSAGE_BUDGET", "AGENT_BUDGET", "TASK_BUDGET", "DEPTH_BUDGET", "EVIDENCE_BUDGET",
      "PROVIDER_BUDGET_OVERRUN"].includes(failure)) finishRun(run, "budget-exhausted", failure, emit, at);
    else reconcile(run, emit, at);
  }

  const harnessController = createApiHarnessController({
    store,
    mutate,
    model,
    tools,
    registry,
    discover,
    commandsForTask: commands,
    checkBranch: hybridHost?.check,
    availableInbox,
    memoryCore,
    verifiers,
    onSettled: settleHarnessTask,
    now,
  });

  async function execute(id, work) {
    const controller = new AbortController();
    active.set(work.attempt.id, { runId: id, controller });
    const timer = setTimeout(() => controller.abort(new DOMException("MAS attempt timed out", "TimeoutError")),
      Math.max(1, work.attempt.until - now()));
    const { signal } = controller;
    let onAbort;
    const interrupted = new Promise((resolve, reject) => {
      onAbort = () => reject(signal.reason);
      signal.addEventListener("abort", onAbort, { once: true });
    });
    if (work.task.kind === "model" && work.task.harness) {
      try {
        signal.throwIfAborted();
        await Promise.race([interrupted, harnessController.executeHarnessTask(id, work, { signal })]);
      } catch (err) {
        if (!closed) {
          const code = signal.aborted && signal.reason?.name === "TimeoutError" ? TIMEOUT
            : RECIPE_FAILURES.has(err?.code) ? err.code : "MODEL_ERROR";
          mutate(id, (run, emit, at) => {
            const task = find(run.graph.tasks, work.task.id);
            if (task.state !== "running" || task.claim?.id !== work.attempt.id || run.state !== "running") return;
            task.harness.status = "failed";
            task.harness.inFlightAttemptId = null;
            task.harness.inFlightRound = null;
            settleHarnessTask(run, task, null, code, emit, at);
          });
        }
      } finally {
        clearTimeout(timer);
        signal.removeEventListener("abort", onAbort);
        active.delete(work.attempt.id);
      }
      return;
    }
    let response;
    let failure = null;
    try {
      signal.throwIfAborted();
      if (work.task.kind === "model") {
        const result = await Promise.race([interrupted, model({ selection: work.selection, messages: work.prompts, signal,
          maxOutputTokens: work.maxOutputTokens, projectId: work.projectId, agentId: work.task.agentId })]);
        response = result;
        boundedString(result.content, 6000);
      }
      if (work.task.kind === "tool") {
        if (work.task.assignment && !work.input.tools.some(t => t.id === work.task.tool)) fail("PERMISSION_SCOPE");
        const tool = Object.hasOwn(tools, work.task.tool) && tools[work.task.tool];
        if (!tool) fail("TOOL_UNAVAILABLE");
        response = { content: await Promise.race([interrupted, tool(work.input, { signal, runId: id, taskId: work.task.id, agentId: work.task.agentId,
          executionId: work.attempt.id, direct: true })]) };
      }
      signal.throwIfAborted();
    } catch (error) {
      if (work.task.kind === "model" && error.apiRun) {
        response = { apiRun: error.apiRun, reportedModel: error.apiRun.reportedModel, usage: error.apiRun.usage };
      }
      failure = signal.aborted ? TIMEOUT : RECIPE_FAILURES.has(error.code) ? error.code
        : work.task.kind === "model" ? "MODEL_ERROR" : "TOOL_ERROR";
    } finally {
      try {
        if (!closed) settle(id, work, response, failure);
      } finally {
        clearTimeout(timer);
        signal.removeEventListener("abort", onAbort);
        active.delete(work.attempt.id);
      }
    }
  }

  async function drive(id) {
    mutate(id, (run, emit, at) => {
      reconcile(run, emit, at);
      if (run.state === "queued") {
        recipeFor(run);
        run.state = "running";
        emit("run.started");
      }
      if (run.state === "running") recipeFor(run);
    });
    const workers = new Set();
    try {
      while (!closed) {
        const work = claimNext(id);
        if (work) {
          const worker = execute(id, work).then(()=>
            work.task.branch && work.task.native ? hybridHost.dispatch(id,work.task.id) : undefined
          ).finally(() => workers.delete(worker));
          workers.add(worker);
        } else if (workers.size) {
          if (TERMINAL.has(store.get(id).state)) abortWork(id);
          await Promise.race(workers);
        }
        else break;
      }
    } finally {
      await Promise.allSettled(workers);
    }
    return exportTrace(id);
  }

  function abortWork(id) {
    for (const worker of active.values()) if (worker.runId === id) worker.controller.abort();
  }

  function control(id, action) {
    if (!["pause", "resume", "cancel"].includes(action)) fail("INVALID_CONTROL");
    mutate(id, (run, emit, at) => {
      reconcile(run, emit, at);
      if (TERMINAL.has(run.state)) return;
      if (action === "cancel") finishRun(run, "cancelled", "CANCELLED", emit, at);
      else if (action === "pause" && run.state !== "paused") {
        run.state = "paused";
        for (const task of run.graph.tasks) {
          if (task.state !== "running") continue;
          if (task.harness) {
            const reserve = task.claim?.reserve ?? 0;
            if (reserve > 0 && task.harness.usage.modelCalls === 0) {
              run.usage.modelCalls = Math.max(0, run.usage.modelCalls - 1);
              run.usage.cost = Math.max(0, run.usage.cost - reserve);
              const ag = find(run.agents, task.agentId);
              if (ag.spent) {
                ag.spent.calls = Math.max(0, ag.spent.calls - 1);
                ag.spent.cost = Math.max(0, ag.spent.cost - reserve);
              }
            }
            task.claim = null;
            task.state = "pending";
            task.harness.status = "paused";
            task.harness.inFlightAttemptId = null;
            task.harness.inFlightRound = null;
            emit("harness.paused", { taskId: task.id, agentId: task.agentId, round: task.harness.round });
          } else {
            stopClaim(run, task, "PAUSED_IN_FLIGHT", emit, at);
          }
        }
        emit("run.paused");
        reconcile(run, emit, at);
      } else if (action === "resume" && run.state === "paused") {
        run.state = "running";
        emit("run.resumed");
        reconcile(run, emit, at);
      }
    });
    if (action === "pause" || action === "cancel") abortWork(id);
  }

  function checkpointControl(id, action, scope) {
    mutate(id, (run, emit, at) => {
      const owner=run.durable?.delivery && durable.owner(run);
      if (owner?.edit?.stage===1 && owner.state==="completed" && action==="cancel") run.durable.cancel=true;
      else durable.control(run, emit, at, action, scope);
      if (run.hybrid && action==="cancel" && !run.durable.cancel) {
        durable.thaw(run,at);
        reconcile(run,emit,at);
      }
      if (run.durable.cancel && !run.graph.tasks.some(t => durable.unresolved(t) || t.state === "running")) {
        finishRun(run, "cancelled", "CANCELLED", emit, at);
      } else if (action === "resume") emit("execution.recovering", { scope });
    });
  }

  function checkpointBoundary(id) {
    mutate(id, (run, emit, at) => {
      const d = run.durable;
      if (!d) return;
      const open = run.graph.tasks.filter(durable.unfinished);
      if (d.recovering) {
        delete d.recovering;
        d.recovery = { at, state: run.state, reason: d.error || run.failure || open.find(t => t.waitReason)?.waitReason };
        emit("execution.reconciled", d.recovery);
      }
      if (TERMINAL.has(run.state) || open.some(durable.unresolved)) return;
      if (d.cancel) return finishRun(run, "cancelled", "CANCELLED", emit, at);
      if (!open.length && !d.pause) {
        durable.thaw(run,at);
        reconcile(run,emit,at);
      } else if (open.length && (open.every(durable.held) || run.hybrid && !open.some(t=>t.state==="running"))) {
        durable.freeze(run, at);
        if (d.pause) run.state = "paused";
        emit("execution.parked", { reason: d.pause ? "USER_PAUSE" : open[0].waitReason || "SCOPE_PAUSE" });
      }
    });
  }

  function reclaim(id, agentId) {
    mutate(id, (run, emit) => {
      const agent = find(run.agents, agentId);
      if (agent.state === "reclaimed") return;
      if (run.graph.tasks.some(task => task.agentId === agentId && WAITING_TASKS.has(task.state))) fail("AGENT_BUSY");
      clearAgentWorkingMemory(agent);
      agent.state = "reclaimed";
      unlink(run, agentId, emit);
      emit("agent.reclaimed", { agentId });
    });
  }

  // Called by a trusted local host after an explicit user action. The existing confirmation
  // and approval store own all dispatch, native session checks and supervision.
  async function prepareExecutionApproval(id, taskId, { chat, sessionId, sessionKey, signal }) {
    boundedString(sessionId, 180);
    boundedString(sessionKey, 240);
    signal?.throwIfAborted();
    const request = mutate(id, (run, emit, at) => {
      const task = find(run.graph.tasks, taskId);
      if (task.kind !== "execution-request" || task.state !== "completed" || task.result.approval !== "required"
          || run.failure || run.state === "paused" || at >= run.deadline || !path.isAbsolute(run.projectId)) {
        fail("EXECUTION_REQUEST_UNAVAILABLE");
      }
      task.result.approval = "preparing";
      emit("execution.approval-preparing", { taskId });
      return { client: task.result.client, cwd: run.projectId, instruction: assignment.nativeInstruction(run, task), deadline: run.deadline };
    });
    const plan = await chat.prepareCorePlan({
      sessionId, toolName: "send_agent_message", text: `Review MAS execution request ${taskId}`,
      args: { client: request.client, project: request.cwd, session_key: sessionKey, message: request.instruction, access: "read_only" },
      requiredTarget: { client: request.client, cwd: request.cwd, sessionKey }, approvalDeadline: request.deadline, signal,
      beforePersist() {
        const run = store.get(id);
        if (run.failure || run.state === "paused" || now() >= run.deadline) fail("EXECUTION_REQUEST_UNAVAILABLE");
      },
    });
    mutate(id, (run, emit) => {
      const task = find(run.graph.tasks, taskId);
      task.result.approval = "prepared";
      task.result.planId = plan.id;
      emit("execution.approval-prepared", { taskId, planId: plan.id });
    });
    return plan;
  }

  function nativeRequests(id, program = false) {
    const run = store.get(id);
    if ((!run.organization && !run.architecture) || run.state !== "running" || now() >= run.deadline) return [];
    return run.graph.tasks.filter(task => task.state === "awaiting-native" && Boolean(task.native?.programmable) === program)
      .sort((left, right) => (right.priority ?? 0) - (left.priority ?? 0)).map(task => ({
      ...task.native, sessionKey: nativeProvider.current(run, task.agentId)?.sessionKey, nativeTaskId: task.native.taskId ?? null, taskId: task.id, agentId: task.agentId, parentId: task.parentId, instruction: assignment.nativeInstruction(run, task),
    }));
  }

  function organizationScope(id) {
    const run = store.get(id);
    if (!run.organization) fail("ORGANIZATION_SCOPE");
    return { id, projectId: run.projectId, nativeBindings: (run.nativeSessions ?? []).filter(s => s.sessionId && !s.interface && !s.releasedAt)
      .map(({ agentId, sessionKey, specHash, id }) => ({ agentId, sessionKey, specHash, bindingId: id })), deadline: run.deadline, state: run.state,
      model: run.model, budget: run.budget, ...run.organization };
  }

  function retryOrganizationPlanning(id) {
    return mutate(id, (run, emit, at) => {
      if (!run.organization || at >= run.deadline) return false;
      const tasks = run.graph.tasks;
      if (run.state === "running" && tasks.some(task => task.context?.recoveryOf && WAITING_TASKS.has(task.state))) return true;
      // One fresh audit may replace a rejected response format. Never replay a native job,
      // an unknown attempt, an accepted blocking finding, or an exhausted budget.
      if (run.state === "failed" && run.failure === "ORGANIZATION_UNVERIFIED" && run.discussions?.length) {
        const last = run.discussions.at(-1);
        const check = tasks.find(t => t.context?.society === last.id && t.context.phase === "check");
        if (!check || !last.audit || last.outcome !== "execution-failed" || !last.failed.length
          || last.findings.some(f => f.blocking) || last.requests.length || last.checks.at(-1)?.unavailable
          || run.discussions.some(s => s.retryOf) || run.usage.modelCalls >= run.budget.calls
          || run.usage.cost >= run.budget.cost || tasks.some(t => WAITING_TASKS.has(t.state))
          || last.failed.some(id => find(tasks, id).failure !== "RESULT_REJECTED")
          || !recipeFor(run).retryAudit) return false;
        recipeFor(run).retryAudit(commands(run, emit, at, check), check.agentId, last.id);
        run.state = "running";
        run.failure = null;
        run.endedAt = null;
        emit("organization.audit-recovered", { sessionId: last.id });
        return true;
      }
      if (run.state !== "failed" || !["RESULT_REJECTED", "PERMISSION_SCOPE"].includes(run.failure)
          || tasks.some(task => task.state === "awaiting-native" || task.native?.stage === "unconfirmed")
          || run.usage.modelCalls >= run.budget.calls || run.usage.cost >= run.budget.cost) return false;
      const failure = tasks.find(task => task.required && task.context?.phase === "revise" && task.state === "failed"
        && task.failure === run.failure && !task.supersededBy && !task.context.recoveryOf);
      if (!failure) return false;
      const scope = run.organization;
      const correction = scope.nativeClients.length && scope.writePaths.length ? [
        "The first repair proposal did not match the permitted task contract.",
        `Submit exactly one native work job targeting one of: ${JSON.stringify(scope.nativeClients)}.`,
        `The job paths array must list only files to WRITE from ${JSON.stringify(scope.writePaths)}. Read-only inputs belong in the goal text, never in paths. Set purpose to "work".`,
        "Use job key 'fix', a role under 60 chars, goal under 700 chars, after: []. Prefer deterministic check evidence over suggestions. Return only reason and jobs.",
      ].join(" ") : "The previous proposal did not satisfy the task contract. Correct the plan using the exact JSON schema above.";
      const next = assignment.assign(run, { ...failure, name: "Repair rejected revision plan",
        input: boundedString(`${failure.input}\n${correction}`, 2200),
        context: { ...failure.context, recoveryOf: failure.id } },
      failure.parentId ? find(tasks, failure.parentId) : null, emit);
      failure.supersededBy = next;
      run.state = "running";
      run.failure = null;
      run.endedAt = null;
      emit("task.replaced", { taskId: failure.id, replacementId: next, reason: "Retry one rejected planning reply within the original authorization and budget" });
      emit("organization.recovered", { previousTaskId: failure.id, taskId: next });
      return true;
    });
  }

  function observeNative(id, taskId, report, program = false) {
    try { recordNative(id, taskId, report, program); }
    catch (error) {
      if (!error.nativeReply) throw error;
      // Roll back the entire effect batch. Keep the actual receipt and an explicit rejection.
      recordNative(id, taskId, { ...report, rejected: error.code || "NATIVE_REPLY_INVALID" }, program);
    }
  }

  function recordNative(id, taskId, report, program) {
    mutate(id, (run, emit, at) => {
      const task = find(run.graph.tasks, taskId);
      if (!task.native || !["awaiting-native", "blocked"].includes(task.state)) return;
      if (Boolean(task.native.programmable) !== program) fail("PROGRAM_RECEIPT_REQUIRED");
      const { stage, taskId: nativeTaskId, sessionId, turnId, transport, observed, reason } = report;
      const session = task.native.protocol && nativeProvider.current(run, task.agentId);
      if (task.native.protocol && (nativeTaskId || turnId || stage === "completed" || stage === "reply-verified") && (!session || !task.native.bindingId
          || session.id !== task.native.bindingId || session.sessionId !== sessionId
          || !nativeTaskId || task.native.instructionHash !== report.dispatch?.hash
          || run.graph.tasks.some(t => t.id !== taskId && (t.native?.taskId === nativeTaskId
            || (turnId && t.native?.sessionId === sessionId && t.native.turnId === turnId))))) {
        fail("NATIVE_RECEIPT_MISMATCH");
      }
      if (task.native.taskId && task.native.taskId !== nativeTaskId) fail("NATIVE_RECEIPT_MISMATCH");
      const replyOnly = stage === "reply-verified" && task.native.protocol && task.native.client === "antigravity"
        && observed?.completion === "unverified" && observed?.desktopIdle === true && !!turnId;
      if (stage === "reply-verified" && !replyOnly) fail("NATIVE_TERMINAL_UNVERIFIED");
      if (stage === "completed" && (!nativeTaskId || !sessionId || !turnId || observed?.completion !== "completed")) {
        fail("NATIVE_TERMINAL_UNVERIFIED");
      }
      if ((task.native.sessionId && sessionId && task.native.sessionId !== sessionId) || (task.native.turnId && task.native.turnId !== turnId)) {
        fail("NATIVE_RECEIPT_MISMATCH");
      }
      if (task.dispatch && report.dispatch) {
        const { instruction, hash } = report.dispatch;
        if (typeof instruction !== "string" || digest(instruction) !== hash) fail("NATIVE_RECEIPT_MISMATCH");
        task.dispatch.nativeInstruction = architecture.redact(instruction);
        task.dispatch.nativeInstructionHash = hash;
      }
      if (session && ["started", "reply_observed"].includes(task.native.stage) && ["queued", "delivered", "dispatching"].includes(stage)) return;
      const latest = { ...task.native, stage, taskId: nativeTaskId ?? null, sessionId: sessionId ?? task.native.sessionId ?? null,
        turnId: turnId ?? null, transport: transport ?? null, reason: reason ?? null, observed: observed ?? null };
      if (session) {
        if (turnId) session.turnId = turnId;
        nativeProvider.transition(session, replyOnly ? "reply-verified" : nativeProvider.lifecycle(stage), emit, taskId, reason);
      }
      if (digest(latest) !== digest(task.native)) {
        task.native = latest;
        emit("native.observed", { taskId, agentId: task.agentId, receipt: latest });
      }
      if (run.state !== "running" || task.state !== "awaiting-native" || at >= run.deadline) return;
      if (task.dispatch && observed && ["completed", "reply-verified", "interrupted", "failed", "cancelled"].includes(stage)) {
        Object.assign(task.dispatch, { reportedModel: observed.model ?? null, effort: observed.effort ?? null,
          usage: observed.usage ?? null, endedAt: observed.endedAt ?? at });
      }
      if (task.nativeTransport && ["completed","failed","interrupted","cancelled"].includes(stage)) {
        task.nativeTransport.receipt={stage,resourceCode:report.resourceCode,turnId,sessionId};
      }
      if (stage === "completed" || replyOnly) {
        const base = { claim: "fact", verification: "verified" };
        for (const artifact of report.artifacts ?? []) {
          publish(run, task, { ...base, type: "artifact", body: JSON.stringify(artifact), artifact }, emit, at, true);
        }
        if (task.edit && !report.rejected) {
          const v=task.write?.verification;
          if (task.write?.state!=="verified" || !v || digest(v)!==digest(report.verification)) fail("UNVERIFIED_WRITE");
          const ref=publish(run,task,{...base,type:"evidence",body:JSON.stringify({
            op:task.write.op,verifier:v.verifier,passed:v.passed,results:digest(v.cases)})},emit,at,true);
          if (task.edit.stage===2) run.resultRef=ref;
        }
        if (task.native.protocol) {
          if (!report.rejected && typeof report.body === "string") task.dispatch.response = architecture.redact(report.body);
          task.native.replyDigest = digest(typeof report.body === "string" ? report.body : null);
          task.native.children = report.children ?? [];
          task.native.tools = observed.tools ?? [];
          if (report.rejected) {
            task.failure = report.rejected;
            task.state = "failed";
            nativeProvider.transition(session, "failed", emit, taskId, task.failure);
            emit("native.rejected", { agentId: task.agentId, taskId, reason: task.failure });
          } else {
            try {
              const reply = nativeProvider.parseReply(report.body, task);
              if (task.handoffId && /^\s*CONFLICT:/i.test(reply.judgment)) {
                task.failure = "HANDOFF_CONFLICT";
                task.state = "failed";
                publish(run,task,{type:"result",claim:"inference",body:reply.judgment},emit,at);
              } else nativeProvider.applyReply(commands(run, emit, at, task), reply, task, recipeFor(run), emit);
              for (const messageId of task.assignment.messages) {
                const message = find(run.messages, messageId);
                message.consumed.push({ agentId: task.agentId, taskId, at });
                emit("message.consumed", { messageId, taskId, agentId: task.agentId });
              }
            } catch (error) { error.nativeReply = true; throw error; }
          }
        } else publish(run, task, { type: "result", claim: "inference", body: JSON.stringify({ ...observed, report: report.body ?? null }),
          refs: task.outputRefs.slice() }, emit, at);
        if (!task.failure) task.state = "completed";
      } else if (["failed", "cancelled", "interrupted"].includes(stage)) {
        task.state = "failed";
        task.failure = reason ?? "NATIVE_FAILED";
      } else return;
      if (task.branch && task.stop) {
        task.state="blocked";
        task.failure="CANCELLED";
      }
      emit("task.settled", taskMeta(task));
      if (!run.hybrid && task.failure === "NATIVE_BUDGET") finishRun(run, "budget-exhausted", task.failure, emit, at);
      else reconcile(run, emit, at);
    });
  }

  function exportTrace(id, { evidence = false } = {}) {
    const { run, events } = store.snapshot(id);
    return {
      schema: "character-os.mas.trace.v1", runId: id, caseId: run.caseId, recipe: run.recipe, recipeVersion: run.recipeVersion,
      mode: run.mode, state: run.state, failure: run.failure, createdAt: run.createdAt,
      deadline: run.deadline, endedAt: run.endedAt, model: { profileId: run.model.profileId, model: run.model.model, effort: run.model.effort },
      budget: run.budget, usage: run.usage, group: run.group, topology: run.topology, graphId: run.graph.id,
      definitions: run.definitions.map(({ instructions, ...definition }) => definition),
      agents: run.agents.map(({ goal, privateState, workingMemory, ...agent }) => agent),
      ...(run.pinnedModels && Object.keys(run.pinnedModels).length ? { pinnedModels: run.pinnedModels } : {}),
      tasks: run.graph.tasks.map(taskMeta), resultRef: run.resultRef, events,
      ...(run.organization ? { organization: { ...organizationLedger(run), rootId: run.agents[0]?.id ?? null,
        graphVersion: run.graph.version, topologyVersion: run.topology.version, state: run.state } } : {}),
      ...(run.discussions ? { discussions: run.discussions.map(session => evidence ? session : {
        id: session.id, round: session.round, outcome: session.outcome, reason: session.reason,
        decisionRef: session.decisionRef, participantCount: session.participants.length,
      }) } : {}),
      ...(evidence ? { blackboard: run.blackboard, messages: run.messages.map(({ key, ...message }) => message), artifacts: run.artifacts } : {}),
    };
  }

  function close() {
    if (active.size) fail("RUNTIME_BUSY");
    programmable.close();
    closed = true;
    store.close();
  }
  // Only the trusted project host supplies the reservation callback. Store CAS,
  // assignment, ownership and acknowledgement commit in the same transaction.
  function acceptHandoff(id, reserve) {
    return mutate(id, (run, emit, at) => {
      const { ticket, spec, input, edges, paths } = reserve(run, at);
      const prior = durable.owner(run);
      if (prior.id !== ticket.source.task || prior.supersededBy || prior.stop || prior.holds?.length ||
          run.durable.cancel || run.durable.pause || run.graph.tasks.some(t => durable.unresolved(t) ||
            durable.uncertainTool(t) || t.state === "running" || t !== prior && durable.unfinished(t))) fail("STALE_HANDOFF");
      if (run.endedAt != null) durable.freeze(run, run.endedAt);
      durable.thaw(run, at);
      if (at >= run.deadline) fail("RUN_TIMEOUT");
      run.state = "running";
      run.endedAt = run.failure = null;
      delete run.durable.error;
      run.architecture.bindings.push({key:spec.id, specId:spec.id, version:spec.version, spec});
      const api = commands(run,emit,at);
      // The new executor gets only the host-approved spec, never a union of grants.
      const ceiling = run.permissions;
      run.permissions = spec.permissionPolicy.grants;
      const agentId = api.spawn({binding:spec.id,goal:run.objective});
      run.permissions = ceiling;
      for (const e of edges) {
        if (![e.from,e.to].includes(spec.id) || ![e.from,e.to].every(k=>run.agents.some(a=>a.binding.key===k))) continue;
        run.architecture.edges.push(e);
        api.link(api.instance(e.from),api.instance(e.to));
      }
      const taskId = api.task({agentId, name:spec.identity, input,
        ...(spec.driver.kind === "api" ? {harness:{maxRounds:6,autoPublishResult:true}} :
          {kind:"native",native:{protocol:"mas.v1",purpose:prior.edit?.source?"source":"review",paths}})});
      const next = find(run.graph.tasks,taskId);
      next.assignment.causedBy = prior.id;
      next.assignment.criteria = [...new Set([...prior.assignment.criteria,...next.assignment.criteria])];
      next.handoffId = ticket.id;
      next.snapshot = ticket.packet.data.facts.files;
      if (run.durable.delivery) {
        if (prior.edit?.stage!==1 || prior.write?.state!=="verified" || spec.driver.kind!=="programmable") fail("WRITE_SCOPE");
        if (prior.edit.source) {
          next.edit={stage:2,source:true,baseHash:digest(next.snapshot)};
          next.assignment.dispatchScope.workspaceWrite=paths;
        } else {
          next.edit={stage:2,baseHash:next.snapshot.files[0].hash};
          next.assignment.dispatchScope.hostWrite=run.durable.delivery.file;
        }
      }
      prior.supersededBy = taskId;
      if (durable.unfinished(prior)) prior.state = "blocked";
      run.durable.ownerTask = taskId;
      ticket.target = {role:spec.id,agent:agentId,task:taskId,driver:spec.driver.kind,provider:spec.driver.provider};
      ticket.state = "accepted";
      ticket.history.push({state:ticket.state,at});
      emit("handoff.accepted",{handoffId:ticket.id,taskId,agentId,from:prior.id,sha256:ticket.packet.sha256});
    });
  }

  const architectureSvc = architecture.architectureService(store, registry, discover, control, native, programmable, {
    modelService: model,
    approveToolCall: harnessController.approveToolCall,
    recoverRun: harnessController.recoverRun,
  });
  return {
    architecture: architectureSvc, acceptHandoff,
    // Host-only. Keep the registry object shared by architecture and the harness.
    installMcpTool(definition,fn) {
      const [entry]=toolRegistry({[definition.id]:fn},[definition]);
      const previous=registry.find(t=>t.id===entry.id);
      if (entry.kind!=="mcp" || entry.sideEffect!=="approval-required" || !entry.implemented ||
          previous && (previous.provider!==entry.provider || previous.kind!=="mcp")) fail("MCP_NOT_APPROVED");
      if (previous) Object.assign(previous,entry); else registry.push(entry);
      tools[entry.id]=fn;
    },
    validateEvolution(r) {
      const {bindings,edges}=r.architecture;
      architecture.template({id:"live",bindings:bindings.map(({key,specId,version})=>({key,specId,version})),edges});
      const problems=architecture.issues(r.architecture,registry,discover,{...r,modelService:model});
      if (problems.length) fail(problems[0].code);
    },
    evolve:(id,change)=>mutate(id,(r,emit,at)=>change(r,emit,at,(draft,out)=>commands(draft,out,at))),
    registerDefinition, create, drive, control, checkpointControl, checkpointBoundary, reclaim, prepareExecutionApproval, exportTrace, close,
    approveToolCall: harnessController.approveToolCall,
    recoverHarness: harnessController.recoverRun,
    native: { ...native, reserve: (id, agentId, op) => native.reserve(id, agentId, op),
      claim: (id, taskId, sessionKey, instruction, pool) => native.claim(id, taskId, sessionKey, instruction, pool) },
    programmable, nativeRequests, observeNative: (id, taskId, report) => observeNative(id, taskId, report),
    organizationScope, retryOrganizationPlanning,
  };
}

const RECIPE_FAILURES = new Set([
  "MODEL_BUDGET",
  "INDEPENDENT_REVIEW_REQUIRED", "DRIVER_SCOPE", "MANAGED_DENIED", "DIRECT_LIMIT", "MANAGED_DEPTH", "CHILD_SCOPE", "REDELEGATION_DENIED", "RELATION_DENIED",
  "UNPLANNED_BINDING", "OWNERSHIP_SCOPE", "COMMUNICATION_DENIED", "SESSION_UNAVAILABLE",
  "AGENT_BUDGET", "MESSAGE_BUDGET", "TASK_BUDGET", "DEPTH_BUDGET", "EVIDENCE_BUDGET", "PERMISSION_SCOPE",
  "RESULT_REJECTED", "VERIFICATION_FAILED", "PROFILE_CHANGED", "MODEL_CREDENTIAL_REQUIRED", "UNSUPPORTED_EFFORT",
  "TOOL_UNAVAILABLE", "DEPENDENCY_CYCLE", "LOCAL_ALLOCATION", "REPLACEMENT_SCOPE", "REASSIGNMENT_SCOPE",
  "CONTEXT_BUDGET_EXCEEDED", "DUPLICATE_TOOL_CALL_LOOP", "READ_ONLY_VIOLATION", "UNREGISTERED_TOOL",
  "TOOL_SCHEMA_INVALID", "TOOL_OUTCOME_UNCERTAIN", "UNVERIFIED_COMPLETION", "OUTPUT_FORMAT_ERROR",
  "MAX_AGENT_ROUNDS", "AUTH_FAILED", "QUOTA_EXHAUSTED", "STREAM_INTERRUPTED", "NETWORK_ERROR", "MODEL_PROVIDER_FAULT",
]);

module.exports = { createMasRuntime };
