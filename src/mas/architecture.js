"use strict";

const { fail, boundedString, find, subset } = require("./domain");
const { fields, one, integer, flag, key, agentSpec, driverSpec, projectPolicy, projectIssues, capabilities, resolveTools } = require("./agent-spec");
const { resolveRoleModelSelection } = require("./configured-model");
const { digest } = require("../agent-integration/dispatch-authorization");

const { timeline, details, resources } = require("./activity");

const relations = ["owns", "manages", "delegates", "communicates"];
const relation = (type, from, to, extra) => ({ type, from, to, ...extra });

function template(input) {
  fields(input, ["schemaVersion", "id", "version", "bindings", "edges"]);
  if (!Array.isArray(input.bindings) || !input.bindings.length || input.bindings.length > 16
    || !Array.isArray(input.edges) || input.edges.length > 512) fail("INVALID_TEMPLATE");
  const bindings = input.bindings.map(b => {
    fields(b, ["key", "specId", "version", "optional"]);
    return { key: key(b.key), specId: key(b.specId), version: integer(b.version, 1e9, 1), optional: flag(b.optional) };
  });
  const keys = bindings.map(b => b.key);
  if (new Set(keys).size !== keys.length) fail("DUPLICATE_BINDING");
  const edges = input.edges.map(edge => {
    fields(edge, ["type", "from", "to"]);
    if (edge.from === edge.to) fail("INVALID_LINK");
    return relation(one(edge.type, relations), one(edge.from, keys), one(edge.to, keys));
  });
  if (new Set(edges.map(digest)).size !== edges.length) fail("DUPLICATE_EDGE");
  for (const type of ["owns", "manages"]) {
    for (const start of keys) {
      const seen = new Set();
      let target = start;
      while (target) {
        if (seen.has(target)) fail("TOPOLOGY_CYCLE");
        seen.add(target);
        const parents = edges.filter(e => e.type === type && e.to === target);
        if (parents.length > 1) fail("MULTIPLE_PARENTS");
        target = parents[0]?.from;
      }
    }
  }
  return { id: key(input.id), version: integer(input.version ?? 1, 1e9, 1),
    schemaVersion: one(input.schemaVersion ?? 1, [1]), bindings, edges };
}

function allowed(plan, type, from, to) {
  return plan.edges.some(e => e.type === type && e.from === from && e.to === to);
}

function compile(store, project, ref) {
  if (ref === undefined || ref?.mode === "automatic") {
    if (ref !== undefined) fields(ref, ["mode"]);
    return { schemaVersion: 1, mode: "automatic", bindings: [], edges: [] };
  }
  fields(ref, ["id", "version", "mode", "omit"]);
  const mode = one(ref.mode, ["template", "manual"]);
  const saved = store.lookup(project, "template", key(ref.id), integer(ref.version, 1e9, 1));
  if (!saved) fail("UNKNOWN_TEMPLATE");
  const omitted = subset(ref.omit ?? [], saved.bindings.filter(b => b.optional && mode === "template").map(b => b.key));
  const bindings = saved.bindings.filter(b => !omitted.includes(b.key)).map(binding => {
    const spec = store.lookup(project, "role", binding.specId, binding.version);
    if (!spec) fail("UNKNOWN_ROLE");
    return { ...binding, spec };
  });
  if (!bindings.length) fail("EMPTY_PLAN");
  if (saved.edges.some(e => e.type === "owns" && omitted.includes(e.from) && !omitted.includes(e.to))) fail("MISSING_OWNER");
  return { ...saved, mode, bindings, edges: saved.edges.filter(e => !omitted.includes(e.from) && !omitted.includes(e.to)) };
}

function issues(plan, registry, discover, {
  projectPolicy: policyScope = projectPolicy(),
  permissions,
  model,
  modelBindings,
  modelService,
  preview,
} = {}) {
  const problems = [];
  const report = (binding, code) => problems.push({ binding, code });
  for (const b of plan.bindings) {
    const s = b.spec;
    const discovered = discover(s.driver);
    for (const code of projectIssues(s, policyScope, discovered)) report(b.key, code);
    if (permissions && s.permissionPolicy.grants.some(g => !permissions.includes(g))) report(b.key, "PERMISSION_SCOPE");
    let resolvedModel = null;
    if ((model || modelBindings || modelService?.resolveRoleBinding) && s.driver.kind === "api") {
      try {
        resolvedModel = resolveRoleModelSelection({
          bindingKey: b.key,
          driver: s.driver,
          defaultSelection: model,
          modelBindings,
          modelService,
          discoveredCapabilities: discovered?.modelCapabilities ?? null,
        });
      } catch (err) {
        report(b.key, err?.code || "PROFILE_CHANGED");
      }
    }
    const owned = plan.edges.filter(e => e.type === "owns" && e.from === b.key);
    const policy = s.delegationPolicy;
    if (owned.length && (!policy.allowManagedSubagents || !s.permissionPolicy.grants.includes("spawn"))) report(b.key, "MANAGED_DENIED");
    if (owned.length > policy.maxDirect) report(b.key, "DIRECT_LIMIT");
    for (const e of plan.edges.filter(e => e.from === b.key)) {
      const peer = plan.bindings.find(other => other.key === e.to).spec;
      if (e.type === "delegates") {
        if (!s.permissionPolicy.grants.includes("delegate")) report(b.key, "DELEGATION_DENIED");
        const owner = plan.edges.find(edge => edge.type === "owns" && edge.to === b.key);
        if (owner && !plan.bindings.find(binding => binding.key === owner.from).spec.delegationPolicy.allowRedelegation) {
          report(b.key, "REDELEGATION_DENIED");
        }
      }
      if (e.type === "communicates" && (!s.permissionPolicy.grants.includes("communicate")
        || !s.communicationPolicy.layers.includes(peer.layer) || !peer.communicationPolicy.layers.includes(s.layer)
        || !peer.contextPolicy.inbox || !s.communicationPolicy.send.some(t => peer.communicationPolicy.receive.includes(t)))) report(b.key, "COMMUNICATION_DENIED");
      if (e.type !== "owns") continue;
      if (!policy.roles.includes(peer.id) || !policy.drivers.includes(peer.driver.kind)) report(b.key, "CHILD_SCOPE");
      if (peer.permissionPolicy.grants.some(g => !policy.permissionCeiling.includes(g))) report(e.to, "PERMISSION_SCOPE");
      if (!policy.allowRedelegation && peer.delegationPolicy.allowManagedSubagents) report(e.to, "REDELEGATION_DENIED");
    }
    let owner = b;
    let depth = 0;
    let inherited;
    for (;;) {
      const edge = plan.edges.find(e => e.type === "owns" && e.to === owner.key);
      if (!edge) break;
      owner = plan.bindings.find(other => other.key === edge.from);
      const p = owner.spec.delegationPolicy;
      if (++depth > p.maxDepth) report(b.key, "MANAGED_DEPTH");
      const ownerTools = resolveTools(owner.spec, registry, owner.spec.permissionPolicy.grants, inherited);
      inherited = p.inheritTools.filter(id => ownerTools.effective.includes(id));
    }
    const grants = s.permissionPolicy.grants.filter(g => !permissions || permissions.includes(g));
    const resolved = resolveTools(s, registry, grants, inherited);
    if (preview) preview.push({ binding: b.key, tools: resolved, ...(resolvedModel ? { model: resolvedModel } : {}) });
    if (resolved.unavailable.length) report(b.key, "TOOL_UNAVAILABLE");
  }
  return problems;
}

function graph(kind, plan, run, events = []) {
  const live = kind === "live";
  const nodes = new Map();
  const edges = [];
  const node = (id, type, info = {}) => nodes.set(id, { ...info, id, type });
  const link = (type, from, to, extra) => edges.push(relation(type, from, to, extra));
  const actors = live ? run.agents.map(a => ({ id: "agent:" + a.id, key: a.binding?.key,
    spec: run.specs?.find(s => s.id === a.binding?.specId && s.version === a.binding?.version), instance: a }))
    : plan.bindings.map(b => ({ ...b, id: "binding:" + b.key }));
  for (const { id, key, spec, instance } of actors) {
    node(id, live ? "instance" : "binding", { key, specId: spec?.id, version: spec?.version, identity: spec?.identity,
      ...(live ? { state: instance.state, definitionId: instance.definitionId } : {}) });
    if (!spec) continue;
    const driver = "driver:" + digest(spec.driver);
    node("layer:" + spec.layer, "layer", { layer: spec.layer });
    link("layer", id, "layer:" + spec.layer);
    node(driver, "driver", { driver: spec.driver });
    link("driver", id, driver);
    const selection = live && spec.driver.kind === "api"
      ? (instance.binding?.modelSelection ?? run.model)
      : spec.driver;
    if (selection?.model) {
      const model = { profileId: selection.profileId, name: selection.model, effort: selection.effort };
      node("model:" + digest(model), "model", model);
      link("model", id, "model:" + digest(model));
    }
    for (const tool of spec.toolBindings) {
      node("tool:" + tool, "tool", { name: tool });
      link("tool", id, "tool:" + tool, { state: !live ? "desired" : instance.binding.tools.effective.includes(tool) ? "effective" : "unavailable" });
    }
  }
  if (!live) {
    for (const e of plan.edges) link(e.type, "binding:" + e.from, "binding:" + e.to);
  } else {
    for (const [type, rows] of [["owns", run.topology.ownership], ["manages", run.topology.management],
      ["communicates", run.topology.communication]]) {
      for (const e of rows ?? []) link(type, "agent:" + e.from, "agent:" + e.to);
    }
    for (const s of run.nativeSessions ?? []) {
      if (!s.sessionId) continue;
      node("session:" + s.id, "native-session", { provider: s.provider, interface: s.interface, visible: s.visible, sessionId: s.sessionId, nativeProjectId: s.nativeProjectId,
        bindingId: s.id, state: sessionState(run, s), boundAt: s.boundAt, releasedAt: s.releasedAt });
      link("session", "agent:" + s.agentId, "session:" + s.id);
    }
    for (const task of run.graph.tasks) {
      const id = "task:" + task.id;
      node(id, "task", { state: task.state, name: redact(task.name), version: task.assignment?.version });
      link("assigned", id, "agent:" + task.agentId);
      if (task.assignment?.dispatcher && task.assignment.dispatcher !== task.agentId) link("delegates", "agent:" + task.assignment.dispatcher, "agent:" + task.agentId, { taskId: task.id });
      for (const dep of task.dependsOn) link("depends-on", id, "task:" + dep);
      if (task.program) {
        node("program:" + task.id, "program-run", { requestId: task.program.requestId, interface: task.program.interface,
          state: task.native.stage, sessionId: task.native.sessionId, turnId: task.native.turnId, taskId: task.id });
        link("program-run", id, "program:" + task.id);
      }
      if (task.native?.turnId && task.native.sessionId) {
        const ref = nativeReference(task);
        node("native:" + task.id, "native-run", ref);
        link("native-run", id, "native:" + task.id);
        if (task.native.bindingId) link("native-turn", "session:" + task.native.bindingId, "native:" + task.id);
        for (const { instruction, result, ...child } of task.native.children ?? []) {
          node("child:" + child.sessionId, "native-child", { ...child, taskId: task.id, agentId: task.agentId });
          link("native-child", "native:" + task.id, "child:" + child.sessionId);
        }
      }
    }
    for (const m of run.messages) for (const to of m.recipients) link("message", "agent:" + m.sender, "agent:" + to, { messageId: m.id });
  }
  return { schemaVersion: 1, kind, mode: plan.mode, templateId: plan.id ?? null, templateVersion: plan.version ?? null,
    version: live ? run.sequence : plan.version, nodes: [...nodes.values()], edges,
    history: events.filter(e => /^(handoff\.|agent\.|topology\.|task\.(created|replanned|reassigned|replaced)|native\.(observed|lifecycle|metadata)|message\.sent|harness\.(waiting-subtasks|resumed|verified|recovered))/.test(e.type))
      .map(({ reason, receipt, native, name, ...event }) => ({ ...event, ...(name ? { name: redact(name) } : {}) })) };
}

function sessionState(run, session) {
  const task = run.graph.tasks.find(t => t.id === session.taskId);
  return session.state === "completed" && task?.native?.stage === "reply-verified" ? "reply-verified" : session.state;
}

function nativeReference(task) {
  const n = task.native;
  return { providerId: n.client, identitySource: task.program?.identitySource, sessionId: n.sessionId, runId: n.turnId, nativeTaskId: n.taskId,
    parentRef: null, childRefs: n.children?.length ? n.children.map(c => c.sessionId) : null,
    internalTeam: n.children?.length ? "observed" : "unobservable", bindingId: n.bindingId, instanceId: task.agentId, taskId: task.id,
    status: n.stage, model:n.observed?.model, completion: n.observed?.completion, source: n.transport, createdAt: n.observed?.startedAt ?? null, completedAt: n.observed?.endedAt ?? null,
    capabilities: capabilities(n.programmable ? task.assignment.driver : { kind: "native", provider: n.client }).features };
}

function projectHarnessTask(task, { content = false } = {}) {
  const h = task.harness;
  if (!h) return null;
  return {
    version: h.version,
    status: h.status,
    round: h.round,
    maxRounds: h.config.maxRounds,
    compactionMode: h.config.compactionMode,
    awaitedTaskIds: [...h.awaitedTaskIds],
    consumedChildTaskIds: [...h.consumedChildTaskIds],
    spawnedAgentIds: [...h.spawnedAgentIds],
    delegatedTaskIds: [...h.delegatedTaskIds],
    sentMessageIds: [...h.sentMessageIds],
    publishedEntryIds: [...h.publishedEntryIds],
    context: {
      lastMetrics: h.contextState.lastMetrics,
      compactions: h.contextState.compactions,
      compactedRoundCount: h.contextState.compactedRounds?.length ?? 0,
      ...(content ? {
        pinnedState: h.contextState.pinnedState,
        compactedRounds: h.contextState.compactedRounds,
        modelSummary: h.contextState.modelSummary,
      } : {}),
    },
    workingMemory: {
      planSteps: h.taskMemory?.plan?.length ?? 0,
      noteCount: h.taskMemory?.notes?.length ?? 0,
      ...(content ? {
        plan: h.taskMemory?.plan ?? [],
        notes: h.taskMemory?.notes ?? [],
        hypotheses: h.taskMemory?.hypotheses ?? [],
        pendingChecks: h.taskMemory?.pendingChecks ?? [],
      } : {}),
    },
    toolExecutions: h.toolExecutions.map((e) => ({
      executionId: e.executionId,
      wireCallId: e.wireCallId,
      round: e.round,
      toolId: e.toolId,
      sideEffect: e.sideEffect,
      status: e.status,
      ...(h.approvals?.[e.executionId]?{decision:h.approvals[e.executionId].approved}:{}),
      deduplicated: Boolean(e.deduplicated),
      reconciled: Boolean(e.reconciled),
      argsDigest: e.argsDigest,
      resultDigest: e.resultDigest,
      error: e.error,
      startedAt: e.startedAt,
      endedAt: e.endedAt,
      ...(content ? { args: e.args, result: e.resultText } : {}),
    })),
    rounds: h.rounds.map((r) => ({
      round: r.round,
      attemptId: r.attemptId,
      requestDigest: r.requestDigest,
      contextMetrics: r.contextMetrics,
      toolCallCount: r.toolCalls?.length ?? 0,
      apiRun: r.apiRun ?? null,
      usage: r.usage ?? null,
      startedAt: r.startedAt,
      endedAt: r.endedAt,
      ...(content ? {
        visibleAssistantResponse: r.assistantContent ? redact(r.assistantContent) : "",
        modelIntent: r.modelIntent,
        approvedActions: r.approvedActions,
        rejectedActions: r.rejectedActions,
      } : {}),
    })),
    ledger: {
      modelIntents: h.ledger.modelIntents.map(({ prose, ...rest }) => content ? { ...rest, prose } : rest),
      approvedActions: h.ledger.approvedActions,
      executedActions: h.ledger.executedActions,
      observedResults: h.ledger.observedResults,
      verification: h.ledger.verification,
    },
    usage: h.usage,
    recoveryHistory: h.recoveryHistory,
    ...(content ? { finalOutput: h.finalOutput } : {}),
  };
}

function architectureService(store, registry, discover, control, native, programmable, harnessHooks = {}) {
  return project => {
    boundedString(project, 1024);
    const contracts = { role: agentSpec, template };
    const read = (kind, id, version) => store.lookup(project, one(kind, Object.keys(contracts)), key(id), version);
    function save(kind, value, expected = 0) {
      one(kind, Object.keys(contracts));
      const normalized = contracts[kind]({ ...value, version: integer(expected, 1e9) + 1 });
      if (kind === "template" && normalized.bindings.some(b => !read("role", b.specId, b.version))) fail("UNKNOWN_ROLE");
      return store.save(project, kind, normalized.id, expected, normalized);
    }
    function snapshot(id) {
      const view = store.snapshot(id);
      if (view.run.projectId !== project) fail("PERMISSION_SCOPE");
      return view;
    }
    return {
      read, save, list: (kind, layer) => store.list(project, one(kind, Object.keys(contracts))).filter(s => !layer || s.layer === layer),
      remove: (kind, id, expected) => store.save(project, one(kind, Object.keys(contracts)), key(id), integer(expected, 1e9, 1), null),
      copy(kind, id, to) {
        const value = read(kind, id);
        if (!value) fail("UNKNOWN_REFERENCE");
        return save(kind, { ...value, id: to });
      },
      exportConfig(kind, id, version) {
        const value = read(kind, id, version);
        if (!value) fail("UNKNOWN_REFERENCE");
        return JSON.stringify(value);
      },
      importConfig(kind, serialized, expected = 0) {
        return save(kind, JSON.parse(boundedString(serialized, 512000)), expected);
      },
      tools: () => structuredClone(registry),
      capabilities(input) {
        const driver = driverSpec(input);
        return capabilities(driver, discover(driver));
      },
      modelProfiles() {
        return publicData(harnessHooks.modelService?.listProfiles?.() ?? []);
      },
      verifyModelBinding(roleOrDriver, { model, modelBindings } = {}) {
        const spec = roleOrDriver?.layer ? agentSpec(roleOrDriver) : null;
        const driver = spec ? spec.driver : driverSpec(roleOrDriver);
        const discovered = discover(driver);
        const problemList = spec ? projectIssues(spec, projectPolicy(), discovered) : [];
        let selection = null;
        if (driver.kind === "api") {
          try {
            selection = resolveRoleModelSelection({
              bindingKey: spec?.id ?? null,
              driver,
              defaultSelection: model ?? harnessHooks.modelService?.defaultSelection ?? null,
              modelBindings,
              modelService: harnessHooks.modelService,
              discoveredCapabilities: discovered?.modelCapabilities ?? null,
            });
          } catch (err) {
            problemList.push(err?.code || "PROFILE_CHANGED");
          }
        }
        return publicData({
          valid: problemList.length === 0,
          issues: problemList,
          driver,
          selection,
          capabilities: capabilities(driver, discovered),
        });
      },
      bindRoleModel(roleId, expectedVersion, { profileId = null, model = null, effort = null } = {}) {
        const existing = read("role", roleId, integer(expectedVersion, 1e9, 1));
        if (!existing) fail("UNKNOWN_ROLE");
        if (existing.driver.kind !== "api") fail("INVALID_CONTRACT");
        const nextSpec = {
          ...existing,
          driver: {
            ...existing.driver,
            profileId,
            model,
            effort,
          },
        };
        if (harnessHooks.modelService?.resolveRoleBinding) {
          harnessHooks.modelService.resolveRoleBinding(nextSpec.driver);
        }
        return save("role", nextSpec, expectedVersion);
      },
      modelBindings(ref, { model, modelBindings } = {}) {
        if (typeof ref === "string") {
          const { run } = snapshot(ref);
          return publicData({
            mode: "live",
            runId: run.id,
            defaultModel: run.model,
            bindings: run.agents.map((a) => ({
              agentId: a.id,
              binding: a.binding?.key ?? a.id,
              specId: a.binding?.specId ?? null,
              version: a.binding?.version ?? null,
              layer: a.binding?.layer ?? null,
              modelSelection: a.binding?.modelSelection ?? null,
              resourceBudget: run.specs?.find((s) => s.id === a.binding?.specId && s.version === a.binding?.version)?.resourceBudget ?? null,
            })),
          });
        }
        const plan = compile(store, project, ref);
        const rows = plan.bindings.map((b) => {
          const d = b.spec.driver;
          if (d.kind !== "api") {
            return { binding: b.key, specId: b.specId, version: b.version, driverKind: d.kind, modelSelection: null };
          }
          let sel = null;
          let error = null;
          try {
            sel = resolveRoleModelSelection({
              bindingKey: b.key,
              driver: d,
              defaultSelection: model,
              modelBindings,
              modelService: harnessHooks.modelService,
              discoveredCapabilities: discover(d)?.modelCapabilities ?? null,
            });
          } catch (err) {
            error = err?.code || "PROFILE_CHANGED";
          }
          return {
            binding: b.key,
            specId: b.specId,
            version: b.version,
            driverKind: "api",
            modelSelection: sel,
            resourceBudget: b.spec.resourceBudget,
            error,
          };
        });
        return publicData({ mode: "planned", bindings: rows });
      },
      validate(ref, { policy, permissions, model, modelBindings } = {}) {
        return issues(compile(store, project, ref), registry, discover, {
          projectPolicy: projectPolicy(policy), permissions, model, modelBindings, modelService: harnessHooks.modelService,
        });
      },
      preview(ref, { policy, permissions, model, modelBindings } = {}) {
        const plan = compile(store, project, ref);
        const bindings = [];
        const problems = issues(plan, registry, discover, {
          projectPolicy: projectPolicy(policy), permissions, model, modelBindings, modelService: harnessHooks.modelService, preview: bindings,
        });
        return { graph: graph("planned", plan), bindings, problems };
      },
      graph(ref, kind) {
        if (kind === "live") {
          const { run, events } = snapshot(ref);
          return publicData(graph(kind, run.architecture ?? {}, run, events));
        }
        one(kind, ["template", "planned"]);
        if (kind === "planned" && typeof ref === "string") {
          const { run } = snapshot(ref);
          if (!run.architecture) fail("UNKNOWN_TEMPLATE");
          return graph(kind, run.architecture);
        }
        return graph(kind, compile(store, project, kind === "template" ? { id: ref.id, version: ref.version, mode: "manual" } : ref));
      },
      inspect(id, options) {
        const { run, events } = snapshot(id);
        return inspect(run, events, options);
      },
      inspectHarness(id, taskId, { content = false } = {}) {
        flag(content);
        const { run, events } = snapshot(id);
        const task = find(run.graph.tasks, taskId);
        if (!task.harness) fail("HARNESS_REQUIRED");
        const agent = find(run.agents, task.agentId);
        const spec = run.specs?.find((s) => s.id === agent.binding?.specId && s.version === agent.binding?.version) ?? null;
        return publicData({
          schemaVersion: 1,
          runId: run.id,
          projectId: run.projectId,
          taskId: task.id,
          taskState: task.state,
          failure: task.failure,
          agentId: agent.id,
          binding: agent.binding?.key ?? agent.id,
          spec: spec ? (content ? spec : { ...spec, systemInstructions: undefined }) : null,
          pinnedModel: agent.binding?.modelSelection ?? run.model,
          dispatch: content ? task.dispatch : (task.dispatch ? {
            attemptId: task.dispatch.attemptId,
            profileId: task.dispatch.profileId,
            model: task.dispatch.model,
            effort: task.dispatch.effort,
            reportedModel: task.dispatch.reportedModel,
            contextMetrics: task.dispatch.contextMetrics,
            apiRun: task.dispatch.apiRun,
          } : null),
          agentWorkingMemory: {
            entryCount: agent.workingMemory?.entries?.length ?? 0,
            ...(content ? { entries: agent.workingMemory?.entries ?? [] } : {}),
          },
          harness: projectHarnessTask(task, { content }),
          events: timeline(run, events, 0, run.sequence).filter((e) => e.taskId === taskId || e.agentId === agent.id),
        });
      },
      approveToolCall(id, taskId, executionId, decision) {
        snapshot(id);
        if (!harnessHooks.approveToolCall) fail("HARNESS_UNAVAILABLE");
        return harnessHooks.approveToolCall(id, taskId, executionId, decision);
      },
      recoverHarness(id) {
        snapshot(id);
        if (!harnessHooks.recoverRun) fail("HARNESS_UNAVAILABLE");
        return harnessHooks.recoverRun(id);
      },
      detail(id, agentId, options) {
        const { run, events } = snapshot(id);
        return details(inspect(run, events, options), agentId);
      },
      reverse(sessionKey) {
        const owner = store.lookupSession(key(sessionKey), project);
        if (!owner) return null;
        const run = store.get(owner.run_id);
        if (run.projectId !== project) return null;
        const session = find(run.nativeSessions, owner.binding_id);
        return { runId: run.id, groupId: run.group.id, agentId: session.agentId, bindingId: session.id,
          parentSession: owner.task_id ? session.sessionKey : null,
          tasks: owner.task_id ? [owner.task_id] : run.graph.tasks.filter(t => t.native?.bindingId === session.id).map(t => t.id) };
      },
      resources(id) {
        const { run } = snapshot(id);
        return publicData(resources(run));
      },
      inspectProgram(id, taskId, options) { snapshot(id); return programmable.inspect(id, taskId, options); },
      releaseProgram(id, agentId) {
        const { run } = snapshot(id);
        if (!run.nativeSessions?.some(s => s.agentId === agentId && s.interface && !s.releasedAt)) fail("PROGRAM_REQUIRED");
        return programmable.release(id, agentId);
      },
      discoverProgram(provider) { return programmable.discover(provider, project); },
      dispatchProgram(id, taskId) { snapshot(id); return programmable.dispatch(id, taskId); },
      recoverProgram(id, taskId) { snapshot(id); return programmable.recover(id, taskId); },
      controlProgram(id, taskId, action, message) { snapshot(id); return programmable.control(id, taskId, action, message); },
      controlNative(id, taskId, action, host) {
        snapshot(id);
        return native.control(id, taskId, action, host);
      },
      async inventory(id, agentId) {
        const { run } = snapshot(id);
        const member = find(run.agents, agentId);
        const session = run.nativeSessions?.find(s => s.agentId === agentId && !s.releasedAt && s.sessionId);
        if (session?.interface) {
          const effective = run.graph.tasks.find(t => t.id === session.taskId)?.program?.effective;
          return { control: "provider-session", source: session.interface, effective: effective?.tools ?? null,
            shell: effective?.shell ?? null, servers: effective?.mcpTools === 0 ? [] : null, skills: null };
        }
        if (session?.provider === "codex") return require("../agent-integration/native-observations").codexInventory(project);
        return { effective: member.binding?.tools.effective ?? [], skills: null, servers: null, control: "runtime-tools-only" };
      },
      async openNative(id, taskId, host) {
        const { run } = snapshot(id);
        const task = find(run.graph.tasks, taskId);
        if (task.native?.programmable) fail("NO_DESKTOP_BINDING");
        if (!task.native?.taskId || !task.native.sessionId || !host?.openTaskSession) fail("NATIVE_TARGET_UNVERIFIED");
        const match = host.taskStore?.get(task.native.taskId);
        if (!match || match.sessionId !== task.native.sessionId || match.client !== task.native.client
            || match.cwd !== project || match.turnId !== task.native.turnId) fail("NATIVE_TARGET_UNVERIFIED");
        return host.openTaskSession(task.native.taskId);
      },
      replay(id, { after = 0, until = Number.MAX_SAFE_INTEGER } = {}) {
        const { run, events } = snapshot(id);
        return publicData(timeline(run, events, integer(after, Number.MAX_SAFE_INTEGER), integer(until, Number.MAX_SAFE_INTEGER)));
      },
      subscribe(id, listener) {
        let cursor = snapshot(id).run.sequence;
        if (typeof listener !== "function") fail("INVALID_LISTENER");
        return store.subscribe(id, notice => {
          const { run, events } = snapshot(id);
          const batch = timeline(run, events, cursor, notice.cursor);
          cursor = notice.cursor;
          return listener({ ...notice, events: publicData(batch) });
        });
      },
      control(id, action) {
        snapshot(id);
        control(id, action);
        return { scope: "mas", state: store.get(id).state, nativeInterrupted: false };
      },
    };
  };
}

function inspect(run, events, { content = false, after = 0 } = {}) {
  flag(content);
  integer(after, Number.MAX_SAFE_INTEGER);
  const specFor = id => {
    const b = find(run.agents, id).binding;
    return b && run.specs.find(s => s.id === b.specId && s.version === b.version);
  };
  const decisions = events.filter(e => e.type === "organization.decision");
  const tasks = run.graph.tasks.map(t => ({
    taskId: t.id, name: t.name, state: t.state, kind: t.kind, failure: t.failure,
    ...(content && t.advice?.length ? {advice:t.advice} : {}),
    ...(t.priorBranch ? {prior:{agentId:t.priorBranch.agentId,dispatch:t.priorBranch.dispatch,
      harness:projectHarnessTask(t.priorBranch,{content})}} : {}),
    program: t.program && { interface: t.program.interface, requestId: t.program.requestId, submittedAt: t.program.submittedAt,
      approval: t.program.approval, processId: t.program.pid, effective: t.program.effective, schema: t.program.schema,
      identitySource: t.program.identitySource, requestHash: t.program.requestHash, providerTerminal: t.program.providerTerminal,
      interventions: t.program.interventions, guidance: content ? t.program.guidance : undefined, instruction: content ? t.program.instruction : undefined },
    providerStatus: t.native?.observed?.providerStatus, inputStep: t.native?.observed?.inputStep, nativeStage: t.native?.stage, nativeReason: t.native?.reason, nativeCompletion: t.native?.observed?.completion,
    nativeTools: t.native?.tools, quota: t.native?.observed?.quota, nativeAnswerAt: t.native?.observed?.answerAt,
    nativeChildren: t.native?.children?.map(({ instruction, result, ...child }) => content ? { ...child, instruction, result } : child),
    recipient: t.agentId, dependsOn: t.dependsOn, outputs: t.outputRefs, assignment: t.assignment ?? null,
    dispatch: t.dispatch ?? null,
    harness: projectHarnessTask(t, { content }),
    native: t.native?.turnId && t.native.sessionId ? nativeReference(t) : null,
  }));
  const messages = run.messages.map(m => {
    const consumers = m.consumed.map(c => c.taskId);
    return { id: m.id, projectId: run.projectId, taskId: m.taskId, sender: m.sender, senderLayer: specFor(m.sender)?.layer,
      recipients: m.recipients.map(id => ({ id, layer: specFor(id)?.layer, consumed: m.consumed.some(c => c.agentId === id) })),
      addressing: m.addressing, at: m.at, type: m.type, replyTo: m.replyTo, refs: m.refs,
      source: find(run.graph.tasks, m.taskId).dispatch?.attemptId ?? m.taskId,
      status: !consumers.length ? "pending" : consumers.length === m.recipients.length ? "consumed" : "partial",
      consumers, body: content ? m.body : undefined, contentRef: digest(m.body),
      tasks: tasks.filter(t => consumers.includes(t.assignment?.causedBy)).map(t => t.taskId),
      decisions: decisions.filter(e => consumers.includes(e.taskId)).map(e => e.sequence),
      decisionRefs: run.blackboard.filter(e => e.type === "decision" && consumers.includes(e.taskId)).map(e => e.id),
      published: run.blackboard.filter(e => consumers.includes(e.taskId)).map(e => e.id) };
  });
  const resourceLedger = resources(run);
  const view = { schemaVersion: 1, runId: run.id, projectId: run.projectId, state: run.state, failure: run.failure,
    groupId: run.group?.id, createdAt: run.createdAt, deadline: run.deadline, endedAt: run.endedAt,
    nativeSessions: (run.nativeSessions ?? []).map(({ title, ...s }) => ({
      ...s, state: sessionState(run, s), ...(content ? { title } : {}), completion: run.graph.tasks.find(t => t.id === s.taskId)?.native?.observed?.completion ?? null,
    })),
    artifacts: run.artifacts.map(({ locator, ...item }) => content ? { ...item, locator } : item),
    usage: run.usage, budget: run.budget, resourceLedger, pinnedModels: run.pinnedModels ?? {},
    cursor: run.sequence, graph: graph("live", run.architecture ?? {}, run, events),
    policy: run.projectPolicy, specs: run.specs?.map(({ systemInstructions, ...s }) =>
      content ? { ...s, systemInstructions } : s),
    instances: run.agents.map(a => ({
      id: a.id,
      binding: a.binding,
      pinnedModel: a.binding?.modelSelection ?? null,
      workingMemory: {
        entryCount: a.workingMemory?.entries?.length ?? 0,
        ...(content ? { entries: a.workingMemory?.entries ?? [] } : {}),
      },
      state: a.state,
      spent: a.spent,
    })),
    tasks, messages, resultRef: run.resultRef,
    results: run.blackboard.map(({ id, type, authorId, taskId, verification, refs, body, current }) =>
      ({ id, type, authorId, taskId, verification, refs, current: current !== false, body: content ? body : undefined })),
    events: timeline(run, events, after, run.sequence) };
  // Only project task metadata and explicitly selected content. Private workspaces stay in the runtime.
  return JSON.parse(JSON.stringify(view, (k, v) => {
    if (!content && ["response", "visibleInput", "visibleRequest", "visibleAssistantResponse", "instruction", "instructions", "nativeInstruction", "developerInstructions", "message", "system", "objective", "goal", "constraints", "criteria", "reason"].includes(k)) return undefined;
    return typeof v === "string" ? redact(v) : v;
  }));
}

function publicData(value) {
  return JSON.parse(JSON.stringify(value, (_, v) => typeof v === "string" ? redact(v) : v));
}

function redact(value) {
  return value.replace(/(?:\b(?:sk-|gh[pousr]_|github_pat_|AKIA)[\w-]{12,}|\bBearer\s+\S+|\b(?:api[_-]?key|password|access[_-]?token|secret|authorization|refresh[_-]?token)["']?\s*[:=]\s*["']?[^"\s,}]+|-----BEGIN [\w ]*PRIVATE KEY-----[\s\S]*)/gi, "[redacted]");
}

module.exports = { template, compile, issues, allowed, architectureService, redact, projectHarnessTask };
