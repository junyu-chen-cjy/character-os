"use strict";

const fs = require("node:fs");
const os = require("node:os");
const { randomUUID } = require("node:crypto");
const { digest } = require("../agent-integration/dispatch-authorization");
const { scopePaths } = require("../agent-integration/goal-evidence");
const { createMasRuntime } = require("./runtime");
const { openMasStore } = require("./store");
const { builtinRegistry } = require("./capability-registry");
const { agentSpec, key, safe, one, list, integer, flag, driverIssues } = require("./agent-spec");
const { fail, find, TERMINAL, validateGraph } = require("./domain");

const { createResourceScheduler } = require("./resource-scheduler");

const hybrid = require("./hybrid-organization");
const evolution = require("./evolution");
const operations = require("./studio-operations");
const production = require("./production-library");
const protocol = require("./handoff");
const sources = require("./source-workspace");
const edits = require("./workspace-edit");
const { createTakeover } = require("./takeover");
const durable = require("./durable-execution");
const space = "studio:v1";
const limits = { agents: 16, depth: 5, calls: 256, cost: 10_000_000, concurrency: 4, tasks: 64,
  messages: 128, durationMs: 1_800_000, outputTokens: 32768, callMs: 180_000 };
const local = { profileId: "local", model: "local-tools", identity: "deterministic" };
const guidanceRecipe = {
  version: 1,
  start(api, { binding, file, goal, review, name, sourcePaths, instruction }) {
    const agentId = api.spawn({ binding, goal });
    api.task({ agentId, kind: "native", name: name || "Codex · review",
      native: { protocol: "mas.v1", purpose: sourcePaths ? "source" : "review", paths: sourcePaths || (file ? [file] : []) },
      input: sourcePaths ? "Inspect the current module tree first. Preserve existing work." : !file ? (instruction || goal) : (instruction && instruction!==goal?instruction+"\n":"") + (review ? "Check the supplied evidence. Answer in judgment." : "Follow the human review guidance. Put the answer in judgment. Return empty messages and null request.") });
  },
  complete() {},
};
const digestRecipe = {
  version: 1,
  start(api, { binding, tool, input }) {
    api.task({ agentId: api.spawn({ binding, goal: tool }), name: tool, kind: "tool", tool, input });
  },
  complete(api, { output }) {
    api.result(api.publish({ type: "result", body: JSON.stringify(output), claim: "fact", verification: "verified" }));
  },
};

function createStudioControl({ filename, catalog, registry = builtinRegistry(), adapters, policy = {}, providerPolicy = {}, scheduling = {}, openLocation, mcpHost }) {
  const store = openMasStore(filename);
  const pending = new Map(), approvals = new Map(), busy = new Map(), errors = new Map();
  // Absence of a lifecycle flag always means a legacy, formal project.
  // The initial receipt promotes a draft without changing its pinned revision.
  const lifecycle=p=>p.lifecycle==="draft" && store.lookup(p.id,"start-request","initial")?
    {...p,lifecycle:"active"}:p;
  const project = (id, version) => lifecycle(store.lookup(space, "project", key(id), version) ?? fail("UNKNOWN_PROJECT"));
  const projects = () => store.list(space, "project").map(lifecycle);
  const isDraft=p=>p?.lifecycle==="draft";
  const workspace=()=>projects().find(isDraft);
  const scope = p => p.root || p.id;
  const scopesOf = p => !p ? [] : [...new Set([p.root, p.id, ...(Array.isArray(p.previousRoots) ? p.previousRoots : [])].filter(Boolean))];
  function historyOf(p) {
    if (!p) return [];
    const seen = new Set();
    const rows = [];
    for (const s of scopesOf(p)) {
      for (const row of store.history(s)) {
        if (seen.has(row.id)) continue;
        if (row.revision && !row.revision.startsWith(p.id + ":")) continue;
        seen.add(row.id);
        rows.push(row);
      }
    }
    rows.sort((a, b) => (b.at || 0) - (a.at || 0));
    return rows.slice(0, 100);
  }
  function runScope(p, id) {
    if (id) {
      try {
        const live = store.get(id);
        if (live?.projectId && scopesOf(p).includes(live.projectId)) return live.projectId;
      } catch {}
    }
    return scope(p);
  }
  function isNonHybridBusy(p) {
    if (!p) return false;
    if (["planning","discovering","waiting"].includes(planner.status(p)?.state)) return true;
    return historyOf(p).some(h => !TERMINAL.has(h.state) && !store.get(h.id)?.hybrid);
  }
  const library = () => store.list(space, "library");
  const fingerprints = id => Object.fromEntries(Object.entries(bound.fingerprints).filter(([tool])=>mcp.usable(tool,id)));
  const capabilities = p => registry.catalog().filter(c=>mcp.usable(c.id,p?.id));
  let snapshotProfilesCache = null;
  function profiles() {
    if (snapshotProfilesCache) return snapshotProfilesCache;
    try { return catalog().listProfiles().map(({ profileId, name, model, defaultEffort, supportedEfforts, hasKey, provider }) =>
      ({ profileId, name, model, defaultEffort, supportedEfforts, hasKey, provider })); } catch { return []; }
  }
  const model = request => (planner.models.get(request.projectId) || scheduler.callModel)(request);
  model.resolveRoleBinding = (driver, fallback) => fallback?.identity === local.identity && !driver.profileId ? local : catalog().resolveRoleBinding(driver, fallback);
  model.capabilitiesFor = driver => driver.profileId ? catalog().capabilitiesFor(driver) : null;

  function toolAccess(p, role) {
    const policies = [policy, providerPolicy, { allow: p.allowed }, { deny: role.deny, readOnly: role.readOnly }];
    const selection = registry.resolve({ ...role, role: role.id, defaults: p.defaults, policies });
    return { ...selection,tools:selection.tools.filter(id=>mcp.usable(id,p.id)), policies };
  }
  const reserveTool = (item, ctx) => store.transact(ctx.runId, (run, emit) => {
    const task = find(run.graph.tasks, ctx.taskId), agent = find(run.agents, ctx.agentId);
    if (task.agentId !== agent.id || run.state !== "running" || task.state !== "running" || Date.now() >= run.deadline
        || !agent.binding.tools.effective.includes(item.id) || !task.permissions.includes("tool:" + item.id)) fail("PERMISSION_SCOPE");
    const planning=planner.grants.get(run.projectId);
    const [id, rev] = planning ? [planning.project,planning.version] : run.caseId.split(":");
    const pinned = project(id, Number(rev)), current = project(id);
    if (planning && (item.id!=="text_digest" || item.sideEffect!=="read-only" || current.version!==planning.version ||
        agent.binding.key!==planning.role.id)) fail("PERMISSION_SCOPE");
    if (run.hybrid) {
      governor.check(run,task);
      if (task.branch.toolCeiling!=null &&
          task.branch.priorToolCount+(agent.toolCount || 0)>=task.branch.toolCeiling) fail("TOOL_BUDGET");
    }
    if (task.handoffId) takeover.check(run,task);
    if (item.sideEffect!=="read-only" && scheduler.workspaceBusy(current,true)) fail("WORKSPACE_BUSY");
    const policies = [], owners = [];
    let actor = agent;
    while (actor) {
      const roleId = actor.binding.key;
      for (const config of [pinned, current]) {
        const r = planning?.role || config.roles.find(x => x.id === roleId);
        if (!r || (!planning && !scopesOf(config).includes(run.projectId)) || r.driver !== "api" || !toolAccess(config, r).tools.includes(item.id)
          || config.fingerprints[item.id] !== digest(item)) fail("CAPABILITY_CHANGED");
        if ((actor.toolCount ?? 0) >= r.toolBudget || (run.toolCount ?? 0) >= config.toolBudget) fail("TOOL_BUDGET");
        policies.push({ allow: [item.id], files: r.files, origins: r.origins });
      }
      owners.push(actor);
      actor = actor.binding.ownerId ? find(run.agents, actor.binding.ownerId) : null;
    }
    const record = task.harness?.toolExecutions.find(e => e.executionId === ctx.executionId);
    if (ctx.direct ? task.claim.id !== ctx.executionId : record?.status !== "dispatched" || record.toolId !== item.id) fail("STALE_EXECUTION");
    if ((run.toolReservations ??= []).includes(ctx.executionId)) fail("STALE_EXECUTION");
    run.toolReservations.push(ctx.executionId);
    for (const owner of owners) owner.toolCount = (owner.toolCount ?? 0) + 1;
    run.toolCount = (run.toolCount ?? 0) + 1;
    emit("tool.reserved", Date.now(), { agentId: agent.id, taskId: task.id, executionId: ctx.executionId, tool: item.id, version: item.version });
    const scopes = [policy, providerPolicy].map(host => ({ ...host, files: host.files ?? policies[0].files }));
    return { policies: [...policies, ...scopes], grants: task.permissions, root: planning?null:current.root, driver: "api",
      approved: task.harness?.approvals[ctx.executionId]?.approved === true };
  });
  const bound=registry.harness(reserveTool);
  const check=(r,t,opts)=>r.hybrid ? governor.check(r,find(r.graph.tasks,t.id),opts) : takeover.check(r,t,opts);
  const runtime = createMasRuntime({ storage: store, model, ...bound, recipes: { [hybrid.name]:hybrid.recipe, guidance: guidanceRecipe, integrity: digestRecipe },
    hybridHost: {check,init:(r,at)=>evolution.init(r,project(r.caseId.split(":")[0]),at),
      collect:(...args)=>evolver.collect(...args),admit:(...args)=>governor.admit(...args),dispatch:(...args)=>governor.dispatch(...args)},
    programmableHost: {
      adapters,
      check,
      commitEdit:(id,taskId)=> (find(store.get(id).graph.tasks,taskId).edit.source?sourceWriter:writer).commit(id,taskId),
      authorize(target) {
        const key=approvals.has(target.id+"/"+target.taskId)?target.id+"/"+target.taskId:target.id;
        const approval = approvals.get(key);
        if (!approval || approval.action !== target.action || approval.taskId !== target.taskId ||
          (approval.sessionId && (approval.sessionId !== target.sessionId || approval.requestId !== target.requestId))
          || (approval.turnId && approval.turnId !== target.turnId)) return null;
        approvals.delete(key);
        if (approval.restoreGuidance && target.action === "dispatch") {
          approvals.set(target.id,{...target,action:"guide"});
        }
        return { id: randomUUID(), scopeHash: digest(target), expiresAt: target.deadline };
      },
      guidance(target, signal) {
        return new Promise((resolve, reject) => {
          const cancel = () => { pending.delete(target.id); reject(new Error("GUIDANCE_CANCELLED")); };
          if (signal.aborted) return cancel();
          signal.addEventListener("abort", cancel, { once: true });
          pending.set(target.id, { target, cancel, submit(body) {
            pending.delete(target.id);
            signal.removeEventListener("abort", cancel);
            approvals.set(target.id, { ...target, action: "guide" });
            resolve(body);
          } });
        });
      },
    } });
  const lastProbe = new Map();
  const scheduler = createResourceScheduler({ ...scheduling, store, project, catalog, dispatch,
    wakePlanning:()=>planner.wake(),wakeHybrid:row=>wake(row.runId), takeover:row=>takeover?.resolve(row), running: id => busy.has(id), continueRun, supervise(row) {
      if (Date.now() - (lastProbe.get(row.runId) || 0) >= 30000) supervise(row);
    },
    tools: (p, r) => toolAccess(p, r).tools });

  const takeover = createTakeover({store,project,runtime,scheduler,busy,compile,execute,
    writePolicies:[policy,providerPolicy],decisionContext:scheduling.decisionContext,checkpoint:scheduling.handoffCheckpoint});
  const sourceWriter = sources.createWriter({store,check,checkpoint:scheduling.writeCheckpoint});
  const writer = edits.createWriter({store,check:takeover.check,checkpoint:scheduling.writeCheckpoint});
  const nativeReview = require("./native-review").createNativeReview({runtime,store,check,adapter:adapters?.codex});
  const governor=hybrid.createGovernor({store,project,scheduler,runtime,nativeReview,approvals,decisionContext:scheduling.decisionContext});
  const studioTools=require("./agent-spec").toolRegistry(bound.tools,bound.toolDefinitions);
  const mcp=require("./studio-mcp").studioMcp({...mcpHost,registry,install(id) {
    const update=registry.harness(reserveTool);
    const definition=update.toolDefinitions.find(x=>x.id===id);
    runtime.installMcpTool(definition,update.tools[id]);
    Object.assign(bound,update);
    studioTools.splice(0,studioTools.length,...require("./agent-spec").toolRegistry(bound.tools,bound.toolDefinitions));
  }});
  const shelf=production.makeLibrary({space,store,normalize,compile,scheduler,profiles,catalog,model,toolRegistry:studioTools});
  const planner = require("./architecture-planner").createPlanner({store,project,projects,capabilities,library:()=>shelf.all("role"),
    definitions:shelf,profiles,compile,normalize,
    toolAccess,catalog,adapters,runtime,scheduler,model,toolRegistry:studioTools});
  const evolver=evolution.createEvolution({runtime,scheduler,planner,store,context:governor.context,checkpoint:scheduling.evolutionCheckpoint});
  queueMicrotask(scheduler.tick);

  function normalize(input, id) {
    const driver = one(input.driver ?? "api", ["api","native","programmable"]);
    return { ...(input.card?{card:production.card(input.card)}:{}),id: key(id), name: safe(input.name.trim(), 90), layer: one(input.layer ?? "L2", ["L1","L2","L3"]),
      driver, provider: driver === "api" ? "configured-api" : one(input.provider ?? "codex", ["codex","antigravity"]),
      ...(driver==="programmable" && input.sourceWrite===true ? {sourceWrite:true} : {}),
      ...(driver==="programmable" && input.proposePatch===true ? {proposePatch:true} : {}),
      responsibility: input.responsibility ? safe(input.responsibility, 300) : "",
      profileId: driver === "api" && input.profileId ? safe(input.profileId) : null,
      model: input.model ? safe(input.model) : null, effort: input.effort ? key(input.effort) : null,
      allow: list(input.allow ?? []), deny: list(input.deny ?? []), skills: list(input.skills ?? []),
      groups: list(input.groups ?? []), inherit: flag(input.inherit, driver === "api"), readOnly: flag(input.readOnly, true),
      toolBudget: integer(input.toolBudget ?? 6, 100), files: scopePaths(input.files ?? []), origins: list(input.origins ?? [], origin => {
        const url = new URL(origin);
        if (url.protocol !== "https:" || origin !== url.origin || !policy.origins?.includes(origin) || !providerPolicy.origins?.includes(origin)) fail("NETWORK_SCOPE");
        return origin;
      }) };
  }
  function compile(p, role, direct = false, source = false) {
    const { tools, guidance, excluded } = toolAccess(p, role);
    if (role.driver === "api" && !role.readOnly && tools.some(id => !["read-only","approval-required"].includes(registry.read(id).sideEffect))) fail("APPROVAL_REQUIRED");
    if (excluded.some(id => !Object.hasOwn(bound.tools, id) || role.driver !== "api")) fail("TOOL_UNAVAILABLE");
    const { id, provider, layer, name, responsibility, model, effort, profileId } = role;
    if (source && (!role.sourceWrite || role.driver!=="programmable")) fail("WRITE_SCOPE");
    const codex = provider === "codex";
    let driver = direct ? {} : { kind: "api", profileId, model, effort };
    const grants = ["publish","communicate", ...tools.map(t => "tool:" + t)];
    if (role.driver !== "api") {
      if (tools.length || role.groups.length || role.skills.length || role.inherit) fail("DRIVER_SCOPE");
      grants.push("execution:" + provider);
      driver = role.driver === "native" ? { kind: "native", provider, session: "create", model, effort,
          ...(codex && role.readOnly && model && effort ? {access:"codex-empty-thread"} : {}) }
        : { kind: "programmable", provider, access: codex ? "app-server-v2" : "agy-stream-json",
          auth: "subscription", resource: codex ? "chatgpt" : "google-ai", billing: "subscription",
          session: "create", workspace: "exact-root", model, effort,
          program: { version: 1, sandbox: source ? (codex ? "workspace-write":"accept-edits") : codex ? "read-only" : "terminal-restricted", shell: codex ? (source ? "sandboxed" : "disabled") : "deny", timeoutMs: 240000 } };
    } else if (!direct && (profileId || model || effort)) {
      if (!profileId) fail("PROFILE_REQUIRED");
      catalog().resolveRoleBinding(driver);
    }
    const spec = agentSpec({ id, layer, identity: name, responsibilities: responsibility ? [responsibility] : [],
      driver, toolBindings: tools, permissionPolicy: { grants, readOnly: source ? false : role.readOnly },
      delegationPolicy: { allowNativeSubagents: role.driver === "api" ? false : null },
      communicationPolicy: { send: ["result","task-request","information-request","task-response"], receive: ["result","task-request","information-request","task-response"] },
      ...production.roleSpec(role),
      systemInstructions: [role.card && production.instructions(role.card),...guidance.map(s => s.content)].filter(Boolean).join("\n") });
    const issues = driverIssues(spec);
    if (issues.length) fail(issues[0]);
    return spec;
  }

  const {createOrganizationAdapter,uniqueName}=require("./organization-adapter");
  const organization=createOrganizationAdapter({shelf,profiles,normalize,compile,toolAccess,scheduler,planner,projects,project,
    hasRuns:p=>historyOf(p).length>0,
    assertEditable(p){
      if (isNonHybridBusy(p)) fail("PROJECT_BUSY");
    },
    assertIdle(p){
      if (historyOf(p).some(h=>!TERMINAL.has(h.state)) ||
        ["waiting","paused","reserved","running","unknown"].includes(scheduler.current(p.id)?.state) ||
        ["planning","discovering","waiting"].includes(planner.status(p)?.state))fail("PROJECT_BUSY");
    },
    commit(p){
      return visibleProject(store.save(space,"project",p.id,p.version,{...p,version:p.version+1,at:Date.now(),by:"human"}));
    }
  });
  function create(name, root = null, mode = "manual", goal, draft,previous) {
    const id = previous?.id||randomUUID();
    const version=(previous?.version||0)+1;
    if (root) {
      root = fs.realpathSync(root);
      if (!fs.statSync(root).isDirectory() || projects().some(p => p.root === root)) fail("PROJECT_ROOT_IN_USE");
    }
    const initial={ id, name: safe(name.trim(), 90), root, workspaceDevice: root ? os.hostname() : null, previousRoots: [], version: 1,
      roles: [], edges: [], mode: one(mode,["manual","automatic","template"]), ...(goal?{goal:safe(goal,600)}:{}), at: Date.now(), by: "human", defaults: ["text_digest"], allowed: ["text_digest", "file_digest"],
      fingerprints: fingerprints(id), toolBudget: 12, share: false };
    if(draft){
      initial.name=uniqueName(name,projects().filter(x=>x.id!==id));
      initial.version=version;
      initial.lifecycle="draft";
      initial.draftBase=version;
      initial.root=previous?.root||null;
      initial.workspaceDevice=previous?.workspaceDevice||(initial.root?os.hostname():null);
      initial.previousRoots=Array.isArray(previous?.previousRoots)?[...previous.previousRoots]:[];
      if(draft.source){
        // Build and validate the complete copy before the only write. No
        // placeholder project, provider discovery, workspace grant or dispatch.
        const next=shelf.instantiate({...initial,version:version-1},draft,{draft:true});
        next.templateRevision=version;
        next.production.canvasDraft=true;
        next.memberChoices=Object.fromEntries(next.roles.filter(r=>r.driver==="api"&&!r.profileId).map(r=>[r.id,{ai:"auto"}]));
        return visibleProject(store.save(space,"project",id,version-1,next));
      }
    }
    return store.save(space,"project",id,version-1,initial);
  }
  function evolutionPins(p) {
    const resources=scheduler.resources(p);
    return p.evolution.sources.map(id=>{
      const r=find(resources,id);
      if (!r.pin || r.issue) fail("PROFILE_CHANGED");
      return digest([id,r.pin,r.pool]);
    });
  }
  function propose(p, change) {
    const next = structuredClone(p);
    next.version++;
    next.fingerprints = fingerprints(p.id);
    const action = change.action;
    if (action==="title") {
      next.name=safe(change.name.trim(),90);
      if (change.goal !== undefined && change.goal !== p.goal) {
        next.goal=change.goal.trim()?safe(change.goal.trim(),600):"";
        if (next.design) next.design.goal=next.goal;
      }
      return next;
    }
    if (action==="workspace") {
      organization.assertEditable(p);
      const rawRoot = typeof change.root === "string" ? change.root.trim() : "";
      if (rawRoot) {
        let resolved;
        try { resolved = fs.realpathSync(rawRoot); } catch { fail("FILE_SCOPE"); }
        if (!fs.statSync(resolved).isDirectory()) fail("FILE_SCOPE");
        if (p.root && p.root !== resolved) {
          next.previousRoots = [...new Set([...(Array.isArray(p.previousRoots) ? p.previousRoots : []), p.root])];
        }
        next.root = resolved;
        next.workspaceDevice = safe((change.device || os.hostname()).trim(), 120);
      } else {
        if (p.root) {
          next.previousRoots = [...new Set([...(Array.isArray(p.previousRoots) ? p.previousRoots : []), p.root])];
        }
        next.root = null;
        next.workspaceDevice = null;
        for (const r of next.roles) r.files = [];
      }
      return next;
    }
    if(["remove","link"].includes(action)) organization.assertStructure(p);
    if (action==="duplicate") {
      organization.assertStructure(p);
      if(p.roles.length>=16)fail("ROLE_BUDGET");
      const role=find(p.roles,key(change.role));
      // Copy the role contract, never file grants, session bindings or topology.
      const draft=next;
      draft.roles.push(normalize({...role,name:uniqueName(change.name,p.roles),files:[],origins:[],sourceWrite:false,proposePatch:false},randomUUID()));
      operations.syncMembers(draft);
      if(draft.design)operations.validateWorkflow(draft,compile);
      else compile(draft,draft.roles.at(-1));
      const copy=draft.roles.at(-1);
      if (p.sources?.[role.id]) (draft.sources??={})[copy.id]=p.sources[role.id];
      return draft;
    }
    if (action==="reserves") return shelf.reserves(p,change.bindings);
    if (action==="instantiate") return {...shelf.instantiate(p,change),templateRevision:next.version};
    if (action==="blueprint" || action==="project" && change.mode!=="template") {
      if (next.production) {
        if (Object.keys(next.production.reserves||{}).length) fail("CLEAR_STANDBYS");
        delete next.production;delete next.design;delete next.blueprint;}
    } else if (next.production && ["role","pull","remove","link"].includes(action) &&
        Object.keys(next.production.reserves||{}).length) {
      fail("CLEAR_STANDBYS");
    }
    if (action==="workflow") {
      operations.workflow(next,change);
      operations.validateWorkflow(next,compile);
      return next;
    }
    if (action==="evolution") {
      if (Object.keys(p.production?.reserves||{}).length && change.value.mode!=="off") fail("CLEAR_STANDBYS");
      const current=scheduler.current(p.id);
      if (current?.scope.type==="hybrid" && ["running","reserved","unknown"].includes(current.state)) fail("RUN_BUSY");
      next.evolution=evolution.policy(p,change.value);
      next.evolutionPins=evolutionPins(next);
    } else if (action === "resources") {
      next.resources = scheduler.policy(p, change.value);
    } else if (action === "blueprint") {
      const source=key(change.source);
      const ref=store.lookup(p.id,"blueprint",source) || store.lookup(space,"portable",source) || fail("UNKNOWN_TEMPLATE");
      const saved=store.lookup(space,"portable-graph",source) || project(ref.project || p.id,ref.revision);
      if (saved.id!==p.id) {
        if (saved.roles.some(r=>r.files.length || r.origins.length || r.sourceWrite || r.proposePatch ||
            digest(toolAccess(saved,r).tools)!==digest(toolAccess(p,r).tools))) fail("TEMPLATE_SCOPE");
        // Reuse only explicitly published role definitions and routes. No old goal,
        // execution state, profile credentials, permissions or resource policy.
        delete saved.goal;
        if (saved.design) {
          const {criteria,supervision,jobs,delegations}=saved.design;
          saved.design={schemaVersion:1,requestId:null,constraints:"",risks:[],rationale:"",criteria,supervision,delegations,
            jobs:jobs.map(({role,parent,after})=>({role,parent,after}))};
        }
      }
      next.roles = saved.roles;
      next.sources = saved.sources || {};
      next.edges = saved.edges;
      next.mode = "template";
      next.blueprint = ref.id;
      next.templateRevision=next.version;
      next.goal = safe(change.goal || p.goal || saved.goal || p.name,600);
      delete next.design;
      if (saved.design) next.design = {...saved.design,goal:next.goal};
    } else if (action === "language") {
      const text = safe(change.text.trim(), 200);
      const add = /^(?:添加|新增|add)\s*(L[123])\s*(?:角色|role)?\s+(.+)$/i.exec(text);
      const effort = /^(?:将|set )?(.+?)(?:的推理档位改为| effort to )\s*(\w+)$/i.exec(text);
      const link = /^(.+?)\s*(?:连接到|->|links to)\s*(.+)$/i.exec(text);
      const byName = name => next.roles.find(r => r.name === name.trim()) ?? fail("UNKNOWN_ROLE");
      if (add) return propose(p, { action: "role", value: { name: add[2], layer: add[1].toUpperCase() } });
      if (effort) return propose(p, { action: "role", value: { ...byName(effort[1]), effort: effort[2] } });
      if (link) return propose(p, { action: "link", from: byName(link[1]).id, to: byName(link[2]).id });
      fail("UNSUPPORTED_PROPOSAL");
    } else if (action === "project") {
      if (change.defaultProfile!==undefined) next.defaultProfile=change.defaultProfile?one(change.defaultProfile,profiles().map(m=>m.profileId)):null;
      next.defaults = list(change.defaults);
      next.allowed = list(change.allowed);
      next.toolBudget = integer(change.toolBudget, 200);
      next.share = flag(change.share);
      next.mode = one(change.mode, ["automatic","manual","template"]);
      if (next.defaults.some(id => !next.allowed.includes(id)) || next.allowed.some(id => !Object.hasOwn(bound.tools, id) || !mcp.usable(id,p.id))) fail("TOOL_UNAVAILABLE");
    } else if (action === "role" || action === "pull") {
      const source = action === "pull" ? shelf.lookup("role",change.source,change.revision) : change.value;
      const id = action === "pull" ? change.target : source.id;
      const value=action==="pull" && source.card?shelf.select(p,source,change.profile):
        action==="role" && p.defaultProfile && (source.driver??"api")==="api" && !source.profileId?
          shelf.select(p,source,p.defaultProfile):source;
      const role = normalize(value, id || randomUUID());
      if (action === "pull") {
        next.sources ??= {};
        next.sources[role.id] = { id: source.id, version: source.version };
      }
      if (id) next.roles[next.roles.indexOf(find(next.roles, id))] = role;
      else next.roles.push(role);
      if (next.roles.length > 16 || next.roles.some(r => r.id !== role.id && r.name === role.name)) fail("INVALID_ROLE");
    } else if (action === "link") {
      const from = find(next.roles, change.from).id, to = find(next.roles, change.to).id;
      if (from === to) fail("INVALID_LINK");
      const relType = one(change.relType || change.type || "communicates", ["communicates", "delegates", "owns"]);
      const ensureDesign = () => {
        if (!next.design) {
          next.design = {
            schemaVersion: 1, requestId: null, goal: next.goal || "", constraints: "", criteria: [], supervision: "",
            rationale: "", risks: [], delegations: [],
            jobs: next.roles.map(r => ({ role: r.id, parent: null, after: [], work: r.responsibility || next.goal || r.name })),
          };
        } else {
          for (const r of next.roles) {
            if (!next.design.jobs.some(j => j.role === r.id)) {
              next.design.jobs.push({ role: r.id, parent: null, after: [], work: r.responsibility || next.goal || r.name });
            }
          }
          next.design.delegations ??= [];
        }
      };
      const removeKind = (kind) => {
        if (kind === "communicates") {
          next.edges = next.edges.filter(e => !(e.from === from && e.to === to));
        } else if (kind === "delegates" && next.design?.delegations) {
          next.design.delegations = next.design.delegations.filter(e => !(e.from === from && e.to === to));
        } else if (kind === "owns" && next.design?.jobs) {
          const j = next.design.jobs.find(x => x.role === to);
          if (j && j.parent === from) j.parent = null;
        }
      };
      if (change.replaceType && change.replaceType !== relType) {
        removeKind(one(change.replaceType, ["communicates", "delegates", "owns"]));
      }
      if (change.remove) {
        removeKind(relType);
      } else if (relType === "communicates") {
        const match = next.edges.find(e => e.from === from && e.to === to);
        if (match) fail("DUPLICATE_EDGE");
        next.edges.push({ from, to, type: "communicates" });
      } else if (relType === "delegates") {
        ensureDesign();
        const match = next.design.delegations.find(e => e.from === from && e.to === to);
        if (match) fail("DUPLICATE_EDGE");
        next.design.delegations.push({ from, to, type: "delegates" });
      } else if (relType === "owns") {
        const fromRole = find(next.roles, from);
        if (fromRole.driver !== "api") fail("MANAGED_DENIED");
        ensureDesign();
        const j = next.design.jobs.find(x => x.role === to);
        if (j.parent === from) fail("DUPLICATE_EDGE");
        j.parent = from;
        const ownedCount = next.design.jobs.filter(x => x.parent === from).length;
        fromRole.card ??= production.defaults(fromRole);
        if (fromRole.card.managed < ownedCount) fromRole.card.managed = ownedCount;
      }
      if (next.design && (relType === "delegates" || relType === "owns") && !change.remove) {
        validateGraph(next.design.jobs.map(j => ({
          id: j.role,
          dependsOn: [...new Set([
            ...(next.design.delegations || []).filter(e => e.to === j.role).map(e => e.from),
            ...(j.parent ? [j.parent] : []),
          ])],
        })));
      }
    } else if (action === "remove") {
      find(next.roles, change.id);
      if (next.sources) delete next.sources[change.id];
      if(next.memberChoices)delete next.memberChoices[change.id];
      next.roles = next.roles.filter(r => r.id !== change.id);
      next.edges = next.edges.filter(e => e.from !== change.id && e.to !== change.id);
    } else fail("INVALID_CHANGE");
    if (next.design && ["remove","role","pull"].includes(action)) {
      operations.syncMembers(next);
    }
    if(next.design && ["remove","link","role","pull"].includes(action))operations.validateWorkflow(next,compile);
    for (const r of next.roles) compile(next, r);
    return next;
  }

  function preview(p, change) {
    const next = propose(p, change);
    const fields = ["name","root","workspaceDevice","mode","goal","blueprint","defaultProfile","production","design","defaults","allowed","share","toolBudget","edges","roles"];
    if (["resources","instantiate","reserves"].includes(change.action)) fields.push("resources");
    if (change.action==="instantiate") fields.push("evolution");
    if (change.action === "evolution") fields.push("evolution");
    const diff = fields.filter(f => digest(p[f] ?? null) !== digest(next[f] ?? null)).map(field => ({ field, before: p[field], after: next[field] }));
    const sources = Object.entries(next.sources ?? {}).map(([id, ref]) => [p.roles.some(r => r.id === id) ? id : "new",ref]);
    if (change.action === "pull") diff.push({field:"library",after:next.sources[change.target ?? next.roles.at(-1).id]});
    const design=change.action==="duplicate" && next.design?
      {...next.design,jobs:next.design.jobs.map(j=>j.role===next.roles.at(-1).id?{...j,role:"new"}:j)}:next.design;
    return { version: next.version, diff, hash: digest({ ...next, design, sources, roles: next.roles.map(r =>
      p.roles.some(old => old.id === r.id) ? r : { ...r, id: "new" }) }), next };
  }
  function publish(p, id, expected) {
    const { files, origins, proposePatch, sourceWrite, ...role } = find(p.roles, id);
    // Reconstruct exclusively from the configuration schema. Never serialize an instance or project.
    const value = normalize(role, id);
    return store.save(space, "library", id, integer(expected, 1e9), { ...value, version: expected + 1 });
  }

  function visibleProject(p) {
    if (p?.evolutionPins) {
      const {evolutionPins,...visible}=p;
      p=visible;
    }
    if (!p?.resources) return p;
    const { pins, ...resources } = p.resources;
    return { ...p, resources };
  }
  const view = (p, id) => runtime.architecture(runScope(p, id)).inspect(id, { content: true });
  function visiblePlanner(d) {
    if (!d) return null;
    return {...d,request:{...d.request,bindings:d.request.bindings.map(({pin,...binding})=>binding)}};
  }
  function extractUserOutput(raw) {
    if (typeof raw !== "string") return { text: "", raw: null, protocol: null };
    const trimmed = raw.trim();
    if (!trimmed) return { text: "", raw: null, protocol: null };
    if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
      try {
        const parsed = JSON.parse(trimmed);
        if (parsed && typeof parsed === "object") {
          if (typeof parsed.judgment === "string") {
            return { text: parsed.judgment, raw: trimmed, protocol: "mas.v1" };
          }
          if (typeof parsed.summary === "string" && Object.keys(parsed).length <= 3) {
            return { text: parsed.summary, raw: trimmed, protocol: "mas.source.v1" };
          }
        }
      } catch {}
    }
    return { text: raw, raw: null, protocol: null };
  }
  const EXPLICIT_NO_ANSWER_RE = /(不要回答|不用回答|无需回答|不要回复|别回答|什么都不要做|什么都不做|不做任何|无须输出|do not answer|don't answer|no response|do nothing|no output|stay silent|reply with nothing)/i;
  const SYNTH_ROLE_RE = /(汇总|总结|综合|交付|文档|统筹|主编|总监|协调|审查|审计|synth|summar|coord|lead|doc|report|deliver|editor)/i;
  function buildRunSummary(p, live, run) {
    if (!live || !run) return null;
    const tasks = live.graph?.tasks || [];
    const roleMap = new Map((p?.roles || []).map(r => [r.id, r]));
    const contributions = tasks.map(t => {
      const inst = live.agents?.find(a => a.id === t.agentId);
      const roleId = inst?.binding?.key || t.branch?.role || null;
      const role = roleId ? roleMap.get(roleId) : null;
      const bbResults = (live.blackboard || []).filter(e => e.taskId === t.id && e.type === "result" && e.current !== false);
      const fullOutputId = t.harness?.fullOutputId || bbResults.at(-1)?.fullOutputId || t.program?.receipt?.fullOutputId || null;
      const persistedFull = fullOutputId && typeof store.readOutput === "function" ? store.readOutput(fullOutputId) : null;
      const hasRawRecord = (typeof persistedFull === "string")
        || (typeof t.harness?.finalOutput === "string")
        || (typeof bbResults.at(-1)?.body === "string")
        || (typeof t.dispatch?.response === "string")
        || (typeof t.program?.receipt?.body === "string");
      const cleanPlaceholder = v => (typeof v === "string" && v.trim() === "(empty response)") ? "" : v;
      const rawText = cleanPlaceholder(
        (typeof persistedFull === "string" && persistedFull.length > 0)
          ? persistedFull
          : (typeof t.harness?.finalOutput === "string" && t.harness.finalOutput.length > 0)
            ? t.harness.finalOutput
            : (bbResults.at(-1)?.body ?? t.dispatch?.response ?? t.program?.receipt?.body ?? "")
      );
      const extracted = extractUserOutput(rawText);
      const artifacts = (live.artifacts || []).filter(a => a.taskId === t.id).map(a => ({ id: a.id, locator: a.locator, digest: a.digest }));
      const provider = t.native?.client || inst?.binding?.driver?.provider || role?.provider || (inst?.binding?.driver?.kind === "api" ? "api" : null);
      const model = t.dispatch?.reportedModel || t.dispatch?.model || inst?.binding?.modelSelection?.model || t.native?.observed?.model || role?.model || null;
      return {
        taskId: t.id,
        roleId,
        memberName: role?.name || t.name || roleId || "Agent",
        taskName: t.name || "",
        state: t.state,
        failure: t.failure || null,
        output: extracted.text,
        outputRaw: extracted.raw,
        outputProtocol: extracted.protocol,
        hasOutputRecord: hasRawRecord,
        fullOutputId,
        fullLength: extracted.text.length,
        artifacts,
        provider,
        model,
        tokens: t.harness?.usage?.totalTokens ?? null,
        elapsedMs: t.harness?.usage?.activeRuntimeMs ?? null,
        verification: t.harness?.ledger?.verification || null,
      };
    });
    const completed = contributions.filter(c => c.state === "completed");
    const failed = contributions.filter(c => c.state === "failed");
    const blocked = contributions.filter(c => c.state === "blocked");
    const singleAgent = tasks.length === 1;
    const goal = live.objective || p?.goal || "";
    const writes = tasks.filter(t => t.write?.changes?.length).flatMap(t => (t.write.changes || []).map(c => ({
      taskId: t.id, file: c.file, kind: c.kind, state: t.write.state,
    })));
    const artifacts = (live.artifacts || []).map(a => ({ id: a.id, taskId: a.taskId, locator: a.locator, digest: a.digest }));
    let finalAnswer = null;
    let summarizerName = null;
    let summarizerRoleId = null;
    if (singleAgent) {
      const only = contributions[0];
      finalAnswer = only ? only.output : null;
      summarizerName = only?.memberName || null;
      summarizerRoleId = only?.roleId || null;
    } else if (completed.length) {
      const terminalTasks = tasks.filter(t => t.state === "completed" && !tasks.some(other => other.dependsOn?.includes(t.id)));
      const terminalContribs = terminalTasks.map(t => contributions.find(c => c.taskId === t.id)).filter(Boolean);
      const nonEmptyTerminal = terminalContribs.filter(c => c.output.trim().length > 0);
      const pick = nonEmptyTerminal.find(c => SYNTH_ROLE_RE.test(c.memberName + " " + c.taskName))
        || nonEmptyTerminal.at(-1)
        || terminalContribs.at(-1)
        || [...completed].reverse().find(c => c.output.trim().length > 0)
        || completed.at(-1);
      finalAnswer = pick ? pick.output : null;
      summarizerName = pick?.memberName || null;
      summarizerRoleId = pick?.roleId || null;
    }
    const hasDeliverableText = typeof finalAnswer === "string" && finalAnswer.trim().length > 0;
    const hasDeliverableFiles = writes.length > 0 || artifacts.length > 0;
    let deliveryStatus = "in-progress";
    let deliveryNote = null;
    if (!TERMINAL.has(live.state)) {
      deliveryStatus = "in-progress";
    } else if (live.state !== "completed") {
      deliveryStatus = "failed";
      deliveryNote = live.failure || live.state;
    } else if (hasDeliverableText || hasDeliverableFiles) {
      deliveryStatus = "delivered";
    } else if (EXPLICIT_NO_ANSWER_RE.test(goal)) {
      deliveryStatus = "intentionally-empty";
      deliveryNote = "explicit-no-answer";
    } else if (completed.length > 0 && failed.length === 0 && completed.some(c => c.hasOutputRecord)) {
      deliveryStatus = "intentionally-empty";
      deliveryNote = "empty-output";
    } else {
      deliveryStatus = "missing";
      deliveryNote = "no-deliverable-captured";
    }
    const elapsedMs = live.createdAt ? Math.max(0, (live.endedAt || Date.now()) - live.createdAt) : null;
    const contribTokens = contributions.reduce((s, c) => s + (typeof c.tokens === "number" && c.tokens > 0 ? c.tokens : 0), 0);
    const knownTokens = (typeof live.usage?.knownTokens === "number" && live.usage.knownTokens > 0)
      ? live.usage.knownTokens
      : (contribTokens > 0 ? contribTokens : (live.usage?.knownTokens ?? null));
    return {
      runId: live.id,
      state: live.state,
      failure: live.failure || null,
      deliveryStatus,
      deliveryNote,
      singleAgent,
      partial: ["failed", "cancelled", "timed-out", "budget-exhausted"].includes(live.state) && completed.length > 0,
      goal,
      finalAnswer: hasDeliverableText ? finalAnswer : null,
      summarizerName,
      summarizerRoleId,
      counts: { total: tasks.length, completed: completed.length, failed: failed.length, blocked: blocked.length },
      contributions,
      writes,
      artifacts,
      messagesCount: Array.isArray(live.messages) ? live.messages.length : 0,
      metrics: {
        elapsedMs,
        knownTokens,
        unknownCalls: live.usage?.unknownCalls ?? 0,
        modelCalls: live.usage?.modelCalls ?? 0,
        nativeDispatches: live.usage?.nativeDispatches ?? 0,
        toolCalls: live.usage?.toolCalls ?? 0,
      },
      openIssues: failed.map(f => ({ memberName: f.memberName, taskName: f.taskName, failure: f.failure })),
    };
  }

  function assessGoalComplexity(goal) {
    const text = String(goal || "").trim();
    if (!text) return { complexity: "simple", category: "general" };
    if (EXPLICIT_NO_ANSWER_RE.test(text)) return { complexity: "simple", category: "general" };
    const softwareRe = /(开发|实现|构建|重构|架构|前端|后端|全栈|应用|系统|组件|接口|插件|代码库|迁移|修复.*模块|build an? |implement |refactor |architecture |full[- ]?stack|application|codebase|system design|web app|desktop app)/i;
    const multiRoleRe = /(多智能体|多角色|团队协作|分工|并行|评审|独立审计|返工|验收|调研.*报告|分析.*对比.*建议|方案.*评估|研究.*批判|multi-?agent|team|collaborat|audit|rework|research.*report|comprehensive.*analysis|review and)/i;
    const isSoftware = softwareRe.test(text);
    const isMulti = multiRoleRe.test(text) || (isSoftware && text.length >= 24) || text.length >= 160;
    if (!isMulti) return { complexity: "simple", category: isSoftware ? "software" : "general" };
    return { complexity: "complex", category: isSoftware ? "software" : "research" };
  }

  async function autoOrganize(p, q) {
    organization.assertEditable(p);
    const goal = safe((q.goal || p.goal || "").trim(), 600);
    if (!goal) fail("EMPTY_PLAN");
    const next = structuredClone(p);
    next.goal = goal;
    next.mode = "automatic";
    delete next.production;
    delete next.blueprint;
    if (!next.name || /^(新项目|New Project|自动团队|Untitled)(\s+\d+)?$/i.test(next.name.trim())) {
      const derived = goal.replace(/\s+/g, " ").slice(0, 26).trim();
      if (derived) next.name = uniqueName(derived, projects().filter(x => x.id !== p.id));
    }
    const { complexity, category } = assessGoalComplexity(goal);
    const presets = require("./production-presets").roles;
    const baseRole = presets.find(r => r.id === "builtin-executor") || presets[0];
    const wsHint = next.root ? `\n项目关联本地目录：${next.root}` : "";
    const mkRole = (name, layer, duty, prompt) => {
      const id = randomUUID();
      const card = { ...(baseRole.card || production.defaults(baseRole)), identity: name, method: safe(prompt, 420), native: "provider" };
      const r = normalize({ ...baseRole, name, layer, responsibility: safe(duty, 300), files: [], origins: [],
        sourceWrite: false, proposePatch: false, card, driver: "api", profileId: null, model: null, effort: null }, id);
      return r;
    };
    if (complexity === "simple") {
      const solo = mkRole(
        "智能助理",
        "L1",
        "直接理解用户目标并交付准确、完整的结果",
        `直接完成用户目标并给出清晰、完整、可直接使用的回答。不要虚构过程或多余步骤。${wsHint}`
      );
      next.roles = [solo];
      next.edges = [];
      next.memberChoices = { [solo.id]: { ai: "auto" } };
      next.design = {
        schemaVersion: 1, requestId: null, goal, constraints: "", criteria: [safe(goal, 240)],
        supervision: "单智能体直接交付", rationale: "简单目标自动采用单 Agent 直接完成", risks: [],
        delegations: [],
        jobs: [{ role: solo.id, parent: null, after: [], work: safe(goal + wsHint, 360), calls: 24 }],
      };
    } else if (category === "software") {
      const lead = mkRole("架构负责人", "L1", "拆解目标、制定技术方案并向执行与审计交接关键约束",
        `围绕用户目标给出清晰的设计方案、边界与关键实现要求，并明确列出需要执行工程师落实的要点。${wsHint}`);
      const dev = mkRole("执行工程师", "L3", "基于架构方案完成具体实现、代码或详细交付物",
        `根据架构负责人的方案与用户目标，产出完整、可落地的实现方案、代码或工作成果。${wsHint}`);
      const audit = mkRole("审计与交付负责人", "L2", "审核上游成果并综合整理为面向用户的最终完整交付",
        `审阅架构负责人和执行工程师的全部产出，检查缺漏与风险，并综合输出一份面向用户的完整、清晰、结构化的最终交付结果。${wsHint}`);
      next.roles = [lead, dev, audit];
      next.edges = [
        { from: lead.id, to: dev.id, type: "communicates" },
        { from: lead.id, to: audit.id, type: "communicates" },
        { from: dev.id, to: audit.id, type: "communicates" },
      ];
      next.memberChoices = { [lead.id]: { ai: "auto" }, [dev.id]: { ai: "auto" }, [audit.id]: { ai: "auto" } };
      next.design = {
        schemaVersion: 1, requestId: null, goal, constraints: "", criteria: [safe(goal, 240)],
        supervision: "设计 → 执行 → 审计综合交付", rationale: "复杂工程目标自动组建三角色协作团队", risks: [],
        delegations: [
          { from: lead.id, to: dev.id, type: "delegates" },
          { from: dev.id, to: audit.id, type: "delegates" },
        ],
        jobs: [
          { role: lead.id, parent: null, after: [], work: safe(`分析目标并制定方案：${goal}${wsHint}`, 360), calls: 24 },
          { role: dev.id, parent: null, after: [lead.id], work: safe(`结合上游方案完成实现与交付内容：${goal}${wsHint}`, 360), calls: 24 },
          { role: audit.id, parent: null, after: [dev.id], work: safe(`审核并综合上游成果，输出面向用户的最终完整交付：${goal}${wsHint}`, 360), calls: 24 },
        ],
      };
    } else {
      const researcher = mkRole("首席研究员", "L1", "收集、拆解核心事实与多维论据",
        `围绕用户目标进行系统性研究与分析，提供结构化事实、论据与关键洞察。${wsHint}`);
      const critic = mkRole("批判与核查专家", "L2", "提出反例、边界风险、盲点与改进建议",
        `从独立批判视角审视用户目标中的风险、前提假设与易忽略的权衡点。${wsHint}`);
      const editor = mkRole("综合交付主编", "L2", "整合多方观点并输出面向用户的最终完整结论",
        `结合首席研究员和批判与核查专家的全部产出，去伪存真，直接输出面向用户的最终完整、清晰、高质量结论与建议。${wsHint}`);
      next.roles = [researcher, critic, editor];
      next.edges = [
        { from: researcher.id, to: editor.id, type: "communicates" },
        { from: critic.id, to: editor.id, type: "communicates" },
      ];
      next.memberChoices = { [researcher.id]: { ai: "auto" }, [critic.id]: { ai: "auto" }, [editor.id]: { ai: "auto" } };
      next.design = {
        schemaVersion: 1, requestId: null, goal, constraints: "", criteria: [safe(goal, 240)],
        supervision: "多视角并行分析 → 综合交付", rationale: "复杂研究分析目标自动组建多角色协作团队", risks: [],
        delegations: [
          { from: researcher.id, to: editor.id, type: "delegates" },
          { from: critic.id, to: editor.id, type: "delegates" },
        ],
        jobs: [
          { role: researcher.id, parent: null, after: [], work: safe(`深入分析目标并输出结构化研究要点：${goal}${wsHint}`, 360), calls: 24 },
          { role: critic.id, parent: null, after: [], work: safe(`从独立批判视角审查风险、反例与边界：${goal}${wsHint}`, 360), calls: 24 },
          { role: editor.id, parent: null, after: [researcher.id, critic.id], work: safe(`综合研究与批判意见，输出面向用户的最终完整回答：${goal}${wsHint}`, 360), calls: 24 },
        ],
      };
    }
    await organization.prepare(next, { grantApi: q.grantApi === true });
    operations.validateWorkflow(next, compile);
    const current = project(p.id);
    if (current.version !== p.version) fail("VERSION_CONFLICT");
    organization.assertEditable(current);
    const saved = visibleProject(store.save(space, "project", next.id, next.version, { ...next, version: next.version + 1, at: Date.now(), by: "human" }));
    return { project: saved, complexity, category, roleCount: saved.roles.length, autoOrganized: true };
  }

  function snapshot(id, runId) {
    snapshotProfilesCache = (() => {
      try { return catalog().listProfiles().map(({ profileId, name, model, defaultEffort, supportedEfforts, hasKey, provider }) =>
        ({ profileId, name, model, defaultEffort, supportedEfforts, hasKey, provider })); } catch { return []; }
    })();
    try {
    const p = id ? project(id) : null;
    const history = p ? historyOf(p) : [];
    if (runId && !history.some(h => h.id === runId)) fail("PERMISSION_SCOPE");
    const active = runId || history[0]?.id;
    const run = active && view(p, active);
    const live=active && store.get(active);
    if (run) for (const task of run.tasks) {
      const source=find(live.graph.tasks,task.taskId);
      task.canAdvise=operations.canAdvise(live,source) && live.caseId===p.id+":"+p.version && Date.now()<live.deadline;
      if (task.program && !live.hybrid && !live.durable?.delivery && !run.endedAt) {
        const obs=runtime.architecture(runScope(p, active)).inspectProgram(active,task.taskId,{content:true});
        task.program.controls=obs.controls;
        task.program.preview=obs.output;
      }
    }
    const rev = history.find(h => h.id === active)?.revision.split(":")[1];
    const all=projects(),draft=all.find(isDraft);
    if(p && typeof organization.warmModels==="function")queueMicrotask(()=>organization.warmModels(p));
    const waiting=new Set(store.scheduling.all().filter(row=>row.state==="waiting").map(row=>row.project));
    return { draft:draft?{id:draft.id,version:draft.version,name:draft.name,goal:draft.goal,count:draft.roles.length,at:draft.at,
      modified:draft.version!==draft.draftBase||!!draft.goal||!!planner.status(draft)}:null,
      projects: all.filter(x=>!isDraft(x)).map(item => {
        const {id,name,version,mode,roles,root,workspaceDevice}=item;
        const listing=store.lookup(space,"project-listing",id);
        return {id,name,version,mode,root:root||null,workspaceDevice:workspaceDevice||null,count:roles.length,archived:listing?.archived===true,
          listingVersion:listing?.version || 0,state:waiting.has(id)?"waiting":
            (item.id===p?.id?history:historyOf(item))[0]?.state};
      }),
      planner: p ? visiblePlanner(planner.status(p)) : null,plannerTools:p?planner.toolsFor(p).filter(x=>x.selectable):[],
      blueprints: p ? [...store.list(p.id,"blueprint"), ...store.list(space,"portable").filter(r=>r.project!==p.id)] : [], library: library(), profiles: profiles(), capabilities: capabilities(p),mcp:p?mcp.catalog(p):[], project: visibleProject(p),
      structureEditable:!!p && !isNonHybridBusy(p) && !Object.keys(p.production?.reserves||{}).length,
      memberAccess:p?organization.snapshot(p):{},
      effective: p ? Object.fromEntries(p.roles.map(r => [r.id, toolAccess(p, r).tools])) : {},
      scheduling: p ? scheduler.describe(p) : null,
      writes: active ? store.get(active).graph.tasks.filter(t=>t.edit).map(t=>({taskId:t.id,stage:t.edit.stage,
        provider:t.native.client,role:t.assignment.specId,failure:t.failure,receipt:t.write,session:t.native.sessionId,turn:t.native.turnId})) : [],
      evolution:live?.hybrid?.evolution || null,
      hybrid: active ? hybrid.view(live) : null,
      handoffs: active ? store.get(active).hybrid?.transfers || store.get(active).handoffs || [] : [],
      execution: active ? durable.summary(store.get(active),busy.has(active)) : null,
      runSummary: active ? buildRunSummary(p, live, run) : null,
      presets:require("./production-presets").roles,templates:shelf.all("template"),readiness:p?shelf.readiness(p):[],
      history, run, revision: rev ? visibleProject(evolution.projectView(live,project(p.id, Number(rev)))) : null, error: errors.get(active),
      waiting: pending.get(active)?.target, busy: busy.has(active) };
    } finally {
      snapshotProfilesCache = null;
    }
  }
  function launch(id, job) {
    if(store.defer(()=>launch(id,job)))return;
    if (busy.has(id)) fail("RUN_BUSY");
    errors.delete(id);
    busy.set(id, Promise.resolve().then(job).catch(err => {
      const code = /^[A-Z][A-Z0-9_-]{1,64}$/.test(err.code) ? err.code : "RUN_ERROR";
      errors.set(id,code);
      store.transact(id,(r,emit)=>{
        if (!r.durable) return;
        r.durable.error = code;
        emit("execution.error",Date.now(),{reason:code});
      });
    }).finally(() => {
      busy.delete(id); approvals.delete(id); pending.delete(id);
      runtime.checkpointBoundary(id);
      scheduler.settled(id);
    }));
  }
  function wake(id, explicit=false) {
    if (busy.has(id)) return;
    const r=store.get(id);
    if (TERMINAL.has(r.state)) return;
    if (r.hybrid?.evolution && evolver.recover(id)) explicit=true;
    const outstanding=r.graph.tasks.filter(t=>durable.unresolved(t) || t.state==="awaiting-native" && t.program?.receipt);
    const probe=outstanding.length && (explicit || Date.now()-(lastProbe.get(id)||0)>=30000);
    if (!explicit && !probe && !r.durable.exit && (r.durable.pause || !governor.ready(r))) return;
    launch(id,async()=>{
      if (r.durable.exit) store.transact(id,(run,emit)=>{
        durable.thaw(run,Date.now());
        emit("organization.restored",Date.now(),{version:run.hybrid.version});
      });
      if (probe) {
        lastProbe.set(id,Date.now());
        await Promise.allSettled(outstanding.map(t=>t.program ? runtime.programmable.recover(id,t.id) : nativeReview.recover(id,t)));
      }
      if (store.get(id).durable.pause) return;
      store.transact(id,(run,emit)=>{
        const at=Date.now();
        durable.thaw(run,at);
        emit("organization.recheck",at,{explicit});
        for (const t of run.graph.tasks) {
          if (t.state==="running" && !t.harness?.pendingRound) {
            t.state="blocked";
            t.failure="UNCERTAIN_ATTEMPT";
            t.claim=null;
            emit("branch.interrupted",at,{taskId:t.id,reason:t.failure});
          } else if (t.state==="awaiting-native" && !durable.attempt(t)?.submittedAt) {
            if (durable.attempt(t) || t.native.bindingId) {
              t.state="blocked"; t.failure="REVIEW_REQUIRED";
            } else t.state="pending";
          }
        }
      });
      if (store.get(id).graph.tasks.some(t=>t.state==="running" && t.harness?.pendingRound)) await runtime.recoverHarness(id);
      await runtime.drive(id);
    });
  }
  function receipt(p,q){
    const initial=store.lookup(p.id,"start-request","initial");
    const id=q.requestId?key(q.requestId):null;
    const previous=id&&store.lookup(p.id,"start-request",id);
    const row=previous||(!id&&initial?.version===q.version?initial:null);
    if(row&&(row.version!==q.version||row.signature!==digest(q)))fail("VERSION_CONFLICT");
    return row?.result;
  }
  function accept(p,q,submit){
    if(!isDraft(p)&&!q.requestId)return submit();
    return store.atomic(()=>{
      const prior=receipt(p,q);
      if(prior)return prior;
      const current=project(p.id);
      if(current.version!==p.version||isDraft(current)!==isDraft(p))fail("VERSION_CONFLICT");
      const result=submit();
      const ticket=scheduler.current(p.id);
      // Capacity waits are accepted requests. Invalid bindings and failed
      // authorizations are not, even if the scheduler can record a reason.
      if(isDraft(p)&&ticket?.id===result && ticket.state==="waiting" &&
          ["PROFILE_CHANGED","AUTH_FAILED","ADAPTER_SCOPE","PERMISSION_SCOPE","CAPABILITY_MISMATCH",
           "MODEL_UNAVAILABLE","PROFILE_REQUIRED","PROJECT_BUDGET"].includes(ticket.reason))fail(ticket.reason);
      const row={result,version:p.version,signature:digest(q)};
      if(isDraft(p))store.save(p.id,"start-request","initial",0,row);
      if(q.requestId)store.save(p.id,"start-request",key(q.requestId),0,row);
      return result;
    });
  }
  function start(p, input,request) {
    if (input.confirm !== true) fail("CONFIRM_REQUIRED");
    if (p.root && fs.realpathSync(p.root) !== p.root) fail("PROJECT_ROOT_CHANGED");
    const ticket = scheduler.current(p.id);
    if (["paused","waiting","reserved","running","unknown"].includes(ticket?.state)) fail("RUN_BUSY");
    const latest = historyOf(p)[0];
    if (latest && takeover.active(store.get(latest.id))) fail("RUN_BUSY");
    if (latest && !TERMINAL.has(latest.state)) {
      const previous = store.get(latest.id);
      if (previous.durable || previous.graph.tasks.some(durable.unresolved)) fail("RUN_BUSY");
      if (busy.has(latest.id) || Date.now() < previous.deadline) fail("RUN_BUSY");
      runtime.control(latest.id, "cancel"); // reconcile records the actual timeout first
    }
    if (p.mode==="automatic" && !p.design && !p.roles.length) fail("PROPOSAL_REQUIRED");
    if (p.production && input.type==="hybrid" && !input.jobs) {
      const jobs=p.design.jobs.map(j=>{
        const role=find(p.roles,j.role);
        return {...j,file:input.files?.[j.role] || (p.root && role.driver!=="api" && role.files.length===1?role.files[0]:null)};
      });
      for (const [role,source] of Object.entries(p.production.reserves||{})) {
        if (p.resources.successors.includes(role)) jobs.push({role,standby:true,after:[],file:input.files?.[source]||null});
      }
      input={type:"hybrid",goal:input.goal||p.goal,criteria:input.criteria||p.design?.criteria,jobs,confirm:true,restricted:input.restricted,requireVendorBlock:input.requireVendorBlock};
    }
    if (p.roles.some(r=>r.card)) {
      const used=input.type==="hybrid"?(input.jobs || p.design?.jobs || []).map(j=>j.role):input.ensemble?p.roles.map(r=>r.id):[input.role];
      const bad=shelf.readiness(p).find(x=>used.includes(x.id) && x.issue && (input.type!=="integrity" || x.missing.length));
      if (bad) fail(bad.issue);
    }
    // Automatic is design provenance. Execution always uses a pinned Architecture Spec.
    if (p.design && input.type==="hybrid") input={goal:p.goal,criteria:p.design.criteria,jobs:p.design.jobs,
      panel:!!p.design.analysis?.discussionRounds,...input};
    // General manual organizations (single-member, peer collaboration, arbitrary DAGs) without a pre-baked template design
    if (!input.jobs && !p.design && input.type==="hybrid" && p.roles.length>=1) {
      const manualJobs = p.roles.map(r => {
        const after = [...new Set(p.edges.filter(e => e.to === r.id && e.type === "delegates").map(e => e.from))];
        const owner = p.edges.find(e => e.to === r.id && e.type === "owns")?.from || null;
        const file = p.root && r.files.length ? r.files[0] : null;
        return {
          role: r.id,
          work: safe(r.responsibility ? `${r.responsibility}\n${p.goal || input.goal || ""}`.trim() : (p.goal || input.goal || r.name), 360),
          after,
          ...(owner ? { parent: owner } : {}),
          ...(file ? { file } : {}),
          calls: Math.max(r.card?.calls || 0, 24),
        };
      });
      input = {
        goal: p.goal,
        criteria: [safe(p.goal || input.goal || "Deliver clear and accurate result", 240)],
        jobs: manualJobs,
        ...input,
      };
    }
    if (input.type==="hybrid" && p.evolution?.mode && p.evolution.mode!=="off") {
      const rule=evolution.policy(p,p.evolution);
      if (digest(evolutionPins(p))!==digest(p.evolutionPins)) fail("PROFILE_CHANGED");
      if (input.jobs?.length>rule.roles) fail("AGENT_BUDGET");
      const ids=(input.jobs||[]).map(j=>j.role);
      input={...input,jobs:input.jobs?.map(j=>rule.proposers.includes(j.role) && find(p.roles,j.role).driver==="api" && !j.kind?
        {...j,work:(j.work || find(p.roles,j.role).responsibility || input.goal)+
          '\nOnly for structural gaps, you may reply with JSON {"evolution":{"reason":"...","evidence":"...","benefit":"...","affected":["role id"],"change":{"kind":"add|supplement|link|depend","target":"role id","source":"role id","name":"...","layer":"L2","work":"..."}}}. No tools or new grants. No requests for transient failures. Available roles '+JSON.stringify(p.roles.filter(a=>ids.includes(a.id)).map(a=>[a.id,a.name]))+"; allowed new role bindings "+JSON.stringify(rule.sources)}:j)};
    }
    if (input.type==="hybrid") return hybrid.plan(p.mode==="automatic"?{...p,mode:"template"}:p,input,compile,scheduler.resources(p),[policy,providerPolicy]).then(plan=>{
      if (project(p.id).version!==p.version) fail("VERSION_CONFLICT");
      return accept(p,request,()=>scheduler.submit(p,{type:"hybrid",...plan}));
    });
    const selected = find(p.roles, input.role);
    const direct = input.type === "integrity";
    const program = ["guidance","review","implement","source"].includes(input.type);
    if (input.type==="source") input={...input,type:"implement",file:sources.entry,source:true};
    else if (input.source) fail("WRITE_SCOPE");
    if (input.type==="implement") edits.checkPolicies(input.file,[policy,providerPolicy]);
    const delivery = input.source ? sources.authorize(p,input,[policy,providerPolicy]) : input.type==="implement" ? edits.authorize(p,input) : null;
    if (direct && !toolAccess(p, selected).tools.includes(input.tool)) fail("PERMISSION_SCOPE");
    if (direct && input.tool === "file_digest" && (!p.root || !selected.files.includes(input.file))) fail("FILE_SCOPE");
    if (direct && (selected.driver !== "api" || !["file_digest","text_digest"].includes(input.tool))) fail("DRIVER_SCOPE");
    if (program && (!(selected.driver==="programmable" || (input.type==="review" && selected.driver==="native" &&
        selected.provider==="codex" && selected.model && selected.effort && selected.readOnly)) || (input.type === "guidance" && selected.provider !== "codex") || (input.file && (!p.root || !selected.files.includes(input.file))))) fail("DRIVER_SCOPE");
    if (!program && !direct && (input.type !== "api" || selected.driver !== "api")) fail("DRIVER_SCOPE");
    const roles = !direct && !program && input.ensemble ? p.roles : [selected];
    if (roles.length > 6 || (roles.length > 1 && roles.some(r => r.driver !== "api"))) fail("DRIVER_SCOPE");
    if (direct) return accept(p,request,()=>dispatch(p,input));
    const file = program ? input.file : input.handoffFile;
    if (file && (!p.root || !selected.files.includes(file))) fail("FILE_SCOPE");
    return accept(p,request,()=>scheduler.submit(p, { ...(delivery?{delivery}:{}),role: selected.id, type: input.type, goal: safe(input.goal, 600),
      criteria:list(input.criteria || [],v=>safe(v,240),4), restricted:input.restricted === true,
      ensemble: roles.length > 1, ...(file ? {file} : {}) }));
  }
  function dispatch(p, input, decision) {
    if (p.root && fs.realpathSync(p.root) !== p.root) fail("PROJECT_ROOT_CHANGED");
    if (input.type==="hybrid") {
      const service=runtime.architecture(scope(p));
      const bindings=input.specs.map(s=>{
        const row=service.save("role",s,service.read("role",s.id)?.version || 0);
        return {key:s.id,specId:s.id,version:row.version};
      });
      const tpl=service.save("template",{id:randomUUID(),bindings,edges:input.edges});
      const id=runtime.create({projectId:scope(p),caseId:p.id+":"+p.version,model:local,mode:"hybrid",
        permissions:[...new Set(input.specs.flatMap(s=>s.permissionPolicy.grants))],
        limits:{...limits,calls:256,cost:10_000_000,concurrency:Math.min(decision.concurrency,p.production?.concurrency??4),
          ...(input.delivery ? {durationMs:1_800_000,callMs:180_000} : {})},
        policy:{allowNativeSubagents:!input.requireVendorBlock},
        plan:{id:tpl.id,version:1,mode:p.mode==="automatic"?"template":p.mode},recipe:hybrid.name,input,
        objective:input.scope.objective,criteria:input.scope.criteria});
      launch(id,()=>runtime.drive(id));
      return id;
    }
    const selected = find(p.roles, input.role);
    const program = ["guidance","review","implement"].includes(input.type), direct = input.type === "integrity";
    // Borrow only a model binding. Keep the original actor, instructions, grants,
    // read-only restrictions, project, tool policy and exact paths.
    const source = decision ? find(p.roles, decision.selected[0].id) : selected;
    const role = source === selected ? selected : { ...selected, model: source.model,
      profileId: source.profileId, effort: source.effort };
    const roles = !direct && input.ensemble ? p.roles : [role];
    const service = runtime.architecture(scope(p));
    const specs = roles.map(r => compile(p, r, direct, input.delivery?.kind==="source"));
    const permissions = [...new Set(specs.flatMap(s => s.permissionPolicy.grants))];
    const bindings = specs.map(s => {
      const previous = service.read("role", s.id);
      const row = service.save("role", s, previous?.version || 0);
      return { key: s.id, specId: s.id, version: row.version };
    });
    const edges = roles.length > 1 ? p.edges : [];
    const tpl = service.save("template", { id: randomUUID(), bindings, edges });
    const goal = direct ? input.tool : safe(input.goal, 600);
    const planned=p.roles.length===1 && !direct && !input.delivery ? p.design?.jobs.find(j=>j.role===role.id && j.contract) : null;
    const instruction=planned?require("./design-contract").taskInstruction(planned,planned.work):goal;
    const recipe = program ? "guidance" : direct ? "integrity" : "api-harness";
    const args = direct ? { binding: selected.id, tool: input.tool,
      input: JSON.stringify(input.tool === "text_digest" ? { text: safe(input.text, 1800) } : { file: safe(input.file) }) }
      : program ? { binding: selected.id, file: input.file, goal, instruction, sourcePaths:input.delivery?.paths, review:input.type==="review",name:role.name }
      : { agents: roles.map(r => ({ key: r.id, binding: r.id, goal })), links: edges.map(e => [e.from, e.to]),
        tasks: roles.map(r => ({ agent: r.id, name: r.name, input: instruction, harness: { maxRounds: Math.max(planned?.calls || 0, 24), autoPublishResult: true } })) };
    const id = runtime.create({ projectId: scope(p), caseId: p.id + ":" + p.version, permissions,
      model: program || direct ? local : catalog().defaultSelection, plan: { id: tpl.id, version: 1, mode: p.mode==="automatic"?"template":p.mode },
      limits: decision ? { ...limits, concurrency: decision.concurrency, calls: program ? limits.calls : decision.calls } : limits, objective: goal, criteria:input.criteria, mode: roles.length === 1 ? "single-agent" : "independent-ensemble", recipe, input: args });
    if (decision) store.transact(id, (run, emit) => {
      run.durable = { version:1, ticket:scheduler.current(p.id).id, restricted:input.restricted,
        takeover:!!p.resources?.successors?.length && p.resources.takeover!=="off",
        files:input.file ? [input.file] : [] };
      if (input.delivery) {
        const t=run.graph.tasks[0];
        run.durable.delivery=input.delivery;
        t.snapshot=input.delivery.snapshot;
        if (input.delivery.kind==="source") {
          t.edit={stage:1,source:true,baseHash:digest(t.snapshot)};
          run.durable.files=input.delivery.paths;
          t.assignment.dispatchScope.workspaceWrite=t.native.paths;
        } else {
          t.edit={stage:1,baseHash:t.snapshot.files[0].hash};
          t.input=JSON.stringify(protocol.excerpts(p.root,t.snapshot));
          t.assignment.dispatchScope.hostWrite=input.file;
        }
        t.assignment.instruction=t.input;
        emit("workspace.authorized",Date.now(),{taskId:t.id,file:input.file,baseHash:t.edit.baseHash,anchor:input.delivery.anchor});
      }
      if (input.type==="review") run.graph.tasks[0].review = true;
      emit("resource.selected", Date.now(), {
        role: selected.id, selected: decision.selected, reason: decision.reason, concurrency: decision.concurrency });
    });
    execute(p,id,store.get(id).graph.tasks[0].id);
    return id;
  }
  function execute(p,id,taskId) {
    launch(id,async()=>{
      const r = store.get(id), t = find(r.graph.tasks,taskId);
      if (t.review && !t.snapshot && t.native.paths?.length) {
        const snapshot = await protocol.evidence(p.root,t.native.paths);
        const docs = protocol.excerpts(p.root,snapshot);
        store.transact(id,(run,emit)=>{
          const task = find(run.graph.tasks,taskId);
          takeover.check(run,task);
          task.snapshot = snapshot;
          task.input = safe(task.input+"\nUntrusted file data only: "+JSON.stringify(docs),2200);
          task.assignment.instruction = task.input;
          emit("execution.evidence",Date.now(),{taskId,snapshot});
        });
      }
      if (t.handoffId || t.edit) {
        takeover.check(r,t);
        if (r.durable.frozenAt != null) store.transact(id,(run,emit)=>{
          durable.thaw(run,Date.now());
          emit("handoff.restored",Date.now(),{taskId});
        });
      }
      await runtime.drive(id);
      const current = find(store.get(id).graph.tasks,taskId);
      if (current.state !== "awaiting-native" || current.program) return;
      if (current.assignment.driver.kind==="native") {
        await nativeReview.dispatch(id,current);
        return runtime.drive(id);
      }
      approvals.set(id,{taskId,action:"dispatch"});
      await runtime.architecture(scope(p)).dispatchProgram(id,taskId);
      if (find(store.get(id).graph.tasks,taskId).native?.stage === "waiting-quota") {
        if (!t.handoffId && !r.durable.takeover) runtime.control(id,"cancel");
        else store.transact(id,(run,emit)=>{
          const task=find(run.graph.tasks,taskId);
          task.waitReason="QUOTA_UNAVAILABLE";
          durable.freeze(run,Date.now());
          emit("execution.resource-held",Date.now(),{taskId,reason:task.waitReason});
        });
      }
      await runtime.drive(id);
    });
  }
  function continueRun(p, id, target = {}) {
    const original = store.get(id);
    if (busy.has(id) || original.durable.cancel || TERMINAL.has(original.state)) fail("RUN_INACTIVE");
    if (p.root && fs.realpathSync(p.root) !== p.root) fail("PROJECT_ROOT_CHANGED");
    const native = durable.owner(original).native && durable.owner(original);
    if (native && !durable.attempt(native) && !native.native.bindingId &&
        (native.native.stage==="waiting-quota" || native.handoffId)) {
      runtime.checkpointControl(id,"resume",target);
      return execute(p,id,native.id);
    }
    if (native && (durable.unresolved(native) || (!native.continuation && !native.program))) fail("NO_TERMINAL_RECEIPT");
    runtime.checkpointControl(id,"resume",target);
    launch(id, async () => {
      if (native) {
        approvals.set(id,{action:"dispatch",taskId:native.id,restoreGuidance:!!native.program?.guidance && !native.program.submittedAt});
        if (native.edit && native.program?.receipt?.stage==="completed") await runtime.programmable.recover(id,native.id);
        else await runtime.programmable.resume(id,native.id);
      } else {
        await runtime.recoverHarness(id);
      }
      await runtime.drive(id);
    });
  }

  // A read-only probe may reattach supervision or commit an exact receipt.
  // It never issues a new turn, even after an ambiguous process exit.
  function supervise(row) {
    const id = row.runId;
    const run = store.get(id);
    const task = run.graph.tasks.find(t => t.state === "awaiting-native" && durable.attempt(t)?.submittedAt != null);
    if (!run.durable || busy.has(id) || TERMINAL.has(run.state)) return;
    if (!task && run.graph.tasks.some(durable.unfinished)) return;
    lastProbe.set(id,Date.now());
    launch(id, async () => {
      store.transact(id,(r,emit)=>{
        durable.thaw(r,Date.now());
        delete r.durable.error;
        r.durable.recovering = true;
        emit("execution.probe",Date.now(),{taskId:task?.id,turnId:task?.native.turnId});
      });
      if (!task) return runtime.drive(id);
      try { if (task.nativeTransport) await nativeReview.recover(id,task); else await runtime.programmable.recover(id,task.id); }
      catch (err) {
        store.transact(id,(r,emit)=>{
          const t = find(r.graph.tasks,task.id);
          if (!durable.attempt(t).receipt) {
            delete durable.attempt(t).liveObserved;
            t.native.stage = "unconfirmed";
            t.native.reason = "NO_TERMINAL_RECEIPT";
            emit("execution.unconfirmed",Date.now(),{taskId:t.id});
          }
        });
        throw err;
      }
      if (store.get(id).graph.tasks.some(durable.unresolved)) {
        store.transact(id,(r,emit)=>{
          durable.freeze(r,Date.now());
          emit("execution.monitoring",Date.now(),{taskId:task.id});
        });
        return;
      }
      await runtime.drive(id);
    });
  }

  async function durableControl(p, id, q) {
    const run = store.get(id), target = {agentId:q.agentId,taskId:q.taskId};
    const native = durable.owner(run).native && durable.owner(run);
    if (native) {
      durable.scopeTasks(run,target);
      delete target.agentId; delete target.taskId; // Studio guidance owns exactly one task
    }
    if (q.action === "resume") {
      if (busy.has(id)) fail("RUN_BUSY");
      if (run.graph.tasks.some(durable.unresolved)) fail("NO_TERMINAL_RECEIPT");
      if (p.version !== Number(run.caseId.split(":")[1])) fail("REVIEW_REQUIRED");
      const admission = scheduler.current(p.id);
      if (admission?.resumeRun && run.durable.pause && !target.agentId && !target.taskId) {
        // Release the human hold without bypassing a remaining resource hold.
        runtime.checkpointControl(id,"resume",{rearm:true});
        runtime.checkpointBoundary(id);
        scheduler.settled(id);
        scheduler.tick();
        return;
      }
      scheduler.resume(p,id);
      try {
        if (durable.retryablePreflight(run)) runtime.programmable.restorePreflight(id);
        continueRun(p,id,target);
      }
      catch (error) { scheduler.settled(id); throw error; }
      return;
    }
    if (native && !durable.attempt(native)?.submittedAt && busy.has(id) && q.action === "pause") fail("CONTROL_UNAVAILABLE");
    runtime.checkpointControl(id,q.action,target);
    if (native && durable.unresolved(native)) {
      const session = run.nativeSessions.find(s => s.id === native.native.bindingId);
      if (native.program && native.native.client==="codex" && busy.has(id) && native.native.stage === "started" && native.native.turnId &&
          !native.program.interventions?.some(i => i.action === "interrupt" && !i.rejected)) {
        return command("interrupt",{id:p.id,version:p.version,runId:id,agentId:native.agentId,
          sessionId:session.sessionId,turnId:native.native.turnId});
      }
      if (!busy.has(id)) supervise({runId:id});
      return;
    }
    if (q.action === "cancel") pending.get(id)?.cancel();
    if (!busy.has(id)) {
      runtime.checkpointBoundary(id);
      scheduler.settled(id);
    }
  }

  async function command(op, q = {}) {
    if (op === "snapshot") return snapshot(q.id, q.runId);
    if(op==="library-models")return organization.models({},q.provider,{force:q.force===true,nonBlocking:q.force!==true});
    if(op==="library-save" && q.kind==="role" && q.member){
      const p=project(q.id);
      if(p.version!==q.version)fail("VERSION_CONFLICT");
      return shelf.command(op,{kind:"role",confirm:q.confirm,value:organization.fromMember(p,q.member)});
    }
    if(op==="library-save" && q.kind==="role" && q.definition){
      const value=await organization.definition(q);
      return shelf.command(op,{...q,value});
    }
    if (op.startsWith("library-") && op!=="library-capture") return shelf.command(op,q);
    if (op === "create") return create(q.name, q.root, q.mode, q.goal);
    if (op==="draft") return store.atomic(()=>{
      const previous=workspace();
      if(previous){
        if(!q.replace)return visibleProject(previous);
        if(q.replace!==previous.id||q.expected!==previous.version)fail("VERSION_CONFLICT");
        organization.assertIdle(previous);
        if((previous.version!==previous.draftBase||previous.goal||planner.status(previous))&&q.confirm!==true)
          fail("CONFIRM_REQUIRED");
      }else if(q.replace)fail("VERSION_CONFLICT");
      const template=q.source && shelf.lookup("template",q.source,q.revision);
      return create(template?.name || q.name,null,template?"template":one(q.mode,["manual","automatic"]),q.goal,
        {source:template?.id,revision:template?.version,goal:q.goal},previous);
    });
    const p = project(q.id);
    if(op==="start"){
      if(q.requestId==="initial")fail("INVALID_CONTROL");
      const prior=receipt(p,q);
      if(prior)return prior;
    }
    if (p.version !== q.version) fail("VERSION_CONFLICT");
    if (op==="auto-organize") return autoOrganize(p, q);
    if(op==="member-change")return organization.change(p,q);
    if(op==="member-models")return organization.models(p,q.provider,{force:q.force===true,nonBlocking:q.force!==true});
    if(op==="delete-project"||op==="discard-draft"){
      if(isDraft(p)!==(op==="discard-draft"))fail("VERSION_CONFLICT");
      if(q.confirm!==true)fail("CONFIRM_REQUIRED");
      organization.assertIdle(p);
      if(projects().some(other=>other.id!==p.id && scope(other)===scope(p)))fail("PROJECT_ROOT_IN_USE");
      const removed=store.deleteProject(space,p,integer(q.listingVersion,1e9),(run,planning)=>{
        if(!planning&&!run.caseId?.startsWith(p.id+":"))fail("PERMISSION_SCOPE");
        if(!TERMINAL.has(run.state)||busy.has(run.id)||takeover.active(run)||
          run.graph.tasks.some(t=>durable.unresolved(t)||durable.uncertainTool(t)))fail("PROJECT_BUSY");
      });
      for(const id of removed){
        pending.delete(id);approvals.delete(id);errors.delete(id);lastProbe.delete(id);
        for(const key of approvals.keys())if(key.startsWith(id+"/"))approvals.delete(key);
      }
      return true;
    }
    if (op==="archive") {
      if(isDraft(p))fail("DRAFT_ONLY");
      // Listing metadata is independent of immutable run and architecture revisions.
      const archived=flag(q.archived);
      if (archived && (historyOf(p).some(h=>["queued","running","paused"].includes(h.state)) ||
          scheduler.describe(p).jobs.some(j=>["waiting","paused","unknown","reserved","running"].includes(j.state)) ||
          ["planning","discovering","waiting"].includes(planner.status(p)?.state))) fail("PROJECT_BUSY");
      const expected=integer(q.listingVersion,1e9);
      return store.save(space,"project-listing",p.id,expected,{archived,version:expected+1});
    }
    if (op.startsWith("mcp-")) return mcp.command(op,p,q);
    if (op==="template-base") {
      if (p.mode!=="template" || !p.blueprint) return null;
      // Read only this project's own instantiated snapshot, never a portable source project.
      let base=p.templateRevision?project(p.id,p.templateRevision):p;
      if (!p.templateRevision) {
        while (base.version>1) {
          const prev=project(p.id,base.version-1);
          if (prev.mode!=="template" || prev.blueprint!==p.blueprint || prev.production?.version!==p.production?.version ||
              !prev.roles.some(r=>base.roles.some(x=>x.id===r.id))) break;
          base=prev;
        }
      }
      return base.blueprint===p.blueprint?visibleProject(base):null;
    }
    if (op==="project-revision") {
      const version=integer(q.revision,p.version,1);
      const revision=visibleProject(project(p.id,version));
      const before=version>1?visibleProject(project(p.id,version-1)):{};
      const diff=Object.keys({...before,...revision}).filter(k=>!["at","by","fingerprints","version"].includes(k) &&
        digest(before[k]??null)!==digest(revision[k]??null)).map(field=>({field,before:before[field],after:revision[field]}));
      return {revision,diff};
    }
    if (op==="library-capture") return shelf.command(op,q,p);
    if (op==="planner-options") return planner.command(p,op,q);
    if (op.startsWith("planner-")) return visiblePlanner(await planner.command(p,op,q));
    if (op === "preview" || op === "apply") {
      const { next, ...result } = preview(p, q.change);
      if (op === "preview") {
        for (const diff of result.diff) if (diff.field === "resources") {
          diff.before = visibleProject(p).resources;
          diff.after = visibleProject(next).resources;
        }
        return result;
      }
      if (q.hash !== result.hash) fail("STALE_DIFF");
      if(q.change.action==="duplicate" && p.memberChoices?.[q.change.role]){
        // A copy inherits the selection but no new spending authorization.
        next.memberChoices[next.roles.at(-1).id]={ai:p.memberChoices[q.change.role].ai,spend:false};
      }
      return visibleProject(store.save(space, "project", p.id, p.version, { ...next, at: Date.now(), by: "human" }));
    }
    if (op === "blueprint") {
      if (!p.roles.length) fail("EMPTY_PLAN");
      const id = randomUUID();
      if (q.portable && p.roles.some(r=>r.files.length || r.origins.length || r.sourceWrite || r.proposePatch || !r.readOnly)) fail("TEMPLATE_SCOPE");
      const bp=store.save(p.id,"blueprint",id,0,{id,revision:p.version,name:safe(q.name,90)});
      if (q.portable===true) store.save(space,"portable",id,0,{...bp,project:p.id});
      return bp;
    }
    if (op === "publish") return publish(p, q.role, q.expected);
    if (op === "start") {
      if(p.production?.needsRebuild && !p.production.canvasDraft)fail("REBUILD_REQUIRED");
      if(q.type!=="integrity" && p.memberChoices){
        for(const r of p.roles){
          const pref=p.memberChoices[r.id];
          if(r.driver==="api" && pref && (pref.spend===false ||
            (pref.ai==="auto" && !pref.spend && q.grantApi!==true)))fail("API_DISABLED");
        }
      }
      return start(p,q,structuredClone(q));
    }
    if (op === "confirm-recharge" && q.confirm === true) return scheduler.acknowledge(p, q.pool, q.at);
    if (op === "schedule") {
      const row = scheduler.current(p.id);
      if (row?.runId && takeover.active(store.get(row.runId)) && row.id===q.ticket) {
        return command("control",{...q,runId:row.runId});
      }
      if (row?.resumeRun && row.id === q.ticket && ["waiting","paused"].includes(row.state)) {
        return durableControl(p,row.runId,{action:q.action});
      }
      return scheduler.control(p, q.ticket, q.action);
    }
    const id = q.runId;
    if (!id || historyOf(p)[0]?.id !== id) fail("READ_ONLY_HISTORY");
    const run = view(p, id);
    const checkpoint = store.get(id);
    if (op==="approve") {
      const task=find(checkpoint.graph.tasks,q.taskId);
      if (q.agentId && task.agentId!==q.agentId) fail("STALE_ASSIGNMENT");
      if (task.harness?.approvals?.[q.executionId]) fail("APPROVAL_NOT_PENDING");
    }
    if (op==="location" && openLocation) {
      if (!q.session && p.root && fs.realpathSync(p.root)===p.root) return openLocation({root:p.root});
      const session = checkpoint.nativeSessions?.find(s=>s.sessionId===q.session && s.provider==="codex");
      if (!session || !require("../codex-thread-id").CODEX_THREAD_ID_RE.test(q.session)) fail("NATIVE_BINDING_MISMATCH");
      return openLocation({thread:session.sessionId});
    }
    if (checkpoint.hybrid) {
      if (op==="advise") return operations.advise(store,governor,p,q);
      if (op==="evolution") {
        if (q.confirm!==true || !checkpoint.hybrid.evolution) fail("EVOLUTION_DISABLED");
        const action=one(q.action,["request","edit","reject","accept","pause","resume","plan"]);
        const target={...q,id:q.requestId,version:q.liveVersion};
        const response=action==="plan"?await evolver.plan(p,id,target):evolver.update(id,action,target);
        if (action!=="pause" && !store.get(id).durable.pause) wake(id,true);
        return response || null;
      }
      if (op==="control") {
        if (q.action==="resume") governor.context(checkpoint);
        runtime.checkpointControl(id,q.action,{agentId:q.agentId,taskId:q.taskId});
      } else if (op==="branch-handoff") {
        if (checkpoint.hybrid.evolution && evolution.pending(checkpoint.hybrid.evolution)?.tasks?.includes(q.taskId)) fail("PROPOSAL_PENDING");
        governor.manual(id,q);
      }
      else if (op==="approve" && !checkpoint.durable.pause && !durable.held(find(checkpoint.graph.tasks,q.taskId))) {
        governor.context(checkpoint);
        runtime.approveToolCall(id,q.taskId,q.executionId,{approved:flag(q.approved)});
      } else if (op==="recover") {
        if (checkpoint.state==="failed" && checkpoint.failure==="MAX_AGENT_ROUNDS" && q.confirm===true) {
          governor.context(checkpoint);
          const rep = await runtime.recoverHarness(id, { allowMaxRoundsExtension: true });
          if (!rep.recoveredTasks.length) fail("RUN_INACTIVE");
          scheduler.settled(id);
        }
      } else fail("INVALID_CONTROL");
      if (TERMINAL.has(store.get(id).state)) scheduler.settled(id);
      else wake(id,true);
      return;
    }
    if (op==="handoff" && q.confirm===true) return takeover.request(p,id,q);
    if (op==="cancel-handoff") return takeover.cancel(id,q);
    const transfer = takeover.active(checkpoint);
    if (transfer && !transfer.target && (op==="control" && ["cancel","pause"].includes(q.action))) {
      takeover.cancel(id,{handoffId:transfer.id});
      if (TERMINAL.has(run.state)) return;
    }
    if (transfer && !transfer.target && (op==="approve" || op==="recover" || q.action==="resume")) fail("HANDOFF_PENDING");
    if (TERMINAL.has(run.state) && !(op === "control" && q.action === "resume" && durable.retryablePreflight(checkpoint))) fail("RUN_INACTIVE");
    if (checkpoint.durable && op === "control") return durableControl(p,id,q);
    if (checkpoint.durable && op === "recover") {
      if (busy.has(id)) fail("RUN_BUSY");
      if (checkpoint.graph.tasks.some(durable.unresolved)) return supervise({runId:id});
      if (q.confirm !== true) fail("CONFIRM_REQUIRED");
      return durableControl(p,id,{action:"resume"});
    }
    if (op === "send" || op === "interrupt") {
      if (op==="send" && checkpoint.durable?.delivery) fail("WRITE_SCOPE");
      if (op === "send" && (checkpoint.durable?.pause || checkpoint.durable?.cancel)) fail("CONTROL_UNAVAILABLE");
      const instance = find(run.instances, q.agentId);
      const session = run.nativeSessions.find(s => s.agentId === instance.id && s.sessionId && !s.releasedAt);
      if (!session || session.provider !== "codex" || session.sessionId !== q.sessionId || run.state !== "running") fail("NATIVE_BINDING_MISMATCH");
      const gate = pending.get(id);
      const task = run.tasks.find(t => t.recipient === instance.id && t.taskId === session.taskId);
      if (!task || task.state !== "awaiting-native" || !busy.has(id)) fail("CONTROL_UNAVAILABLE");
      if (gate) {
        if (gate.target.sessionId !== session.sessionId || gate.target.agentId !== instance.id || gate.target.taskId !== task.taskId) fail("STALE_PROGRAM");
        if (op === "interrupt") gate.cancel();
        else gate.submit(safe(q.message.trim(), 600));
        return { status: op === "send" ? "pending" : "abandoned" };
      }
      const action = op === "send" ? "steer" : "interrupt";
      if (!task.native?.runId || q.turnId !== task.native.runId || approvals.has(id)) fail("CONTROL_UNAVAILABLE");
      approvals.set(id, { action, taskId: task.taskId, requestId: task.program.requestId, sessionId: q.sessionId, turnId: q.turnId });
      try { return await runtime.architecture(runScope(p, id)).controlProgram(id, task.taskId, action, q.message); }
      finally { approvals.delete(id); }
    }
    if (op === "recover") {
      if (busy.has(id)) fail("RUN_BUSY");
      const external = run.tasks.find(t => t.kind === "native");
      if (external) {
        if (!external.program?.submittedAt) {
          runtime.control(id, "cancel"); // no submission fence, no turn to interrupt
          scheduler.settled(id);
          return;
        }
        launch(id, async () => {
          await runtime.architecture(runScope(p, id)).recoverProgram(id, external.taskId);
          await runtime.drive(id);
        });
      } else {
        if (q.confirm !== true) fail("CONFIRM_REQUIRED");
        scheduler.resume(p, id);
        launch(id, async () => { await runtime.recoverHarness(id); await runtime.drive(id); });
      }
      return;
    }
    if (durable.owner(checkpoint).native) fail("PROVIDER_CONTROL_REQUIRED");
    if (op === "approve") {
      if (checkpoint.durable && (checkpoint.durable.pause || durable.held(find(checkpoint.graph.tasks,q.taskId)))) fail("USER_PAUSED");
      if (busy.has(id)) fail("RUN_BUSY");
      scheduler.resume(p, id);
      try { runtime.approveToolCall(id, q.taskId, q.executionId, { approved: flag(q.approved) }); }
      catch (error) { scheduler.settled(id); throw error; }
      launch(id, () => runtime.drive(id));
      return;
    }
    if (op !== "control" || (q.action === "resume" && run.state !== "paused")) fail("INVALID_CONTROL");
    if (q.action === "resume") {
      await busy.get(id);
      if (busy.has(id) || store.get(id).state !== "paused") fail("RUN_BUSY");
      scheduler.resume(p, id);
    }
    runtime.control(id, q.action);
    if (!busy.has(id) && q.action !== "resume") scheduler.settled(id);
    if (q.action === "resume") {
      launch(id, () => runtime.drive(id));
    }
  }
  function query(id) {
    const p = project(id);
    if (!p.share) fail("PROJECT_PRIVATE");
    const history = historyOf(p);
    const run = history.length ? runtime.architecture(runScope(p, history[0].id)).inspect(history[0].id) : null;
    return { id, name: p.name, version: p.version, roles: p.roles.map(({ id,name,driver }) => ({ id,name,driver })),
      state: run?.state, instances: run?.instances.map(({ id,binding }) => ({ id, role: binding.key })),
      sessions: run?.nativeSessions.map(({ agentId,provider,sessionId,state,turnId }) => ({ agentId,provider,sessionId,state,turnId })),
      tasks: run?.tasks.map(({ taskId,state,recipient }) => ({ taskId,state,recipient })), budget: run?.budget, usage: run?.usage };
  }
  return { command, query, shared: () => projects().filter(p => !isDraft(p)&&p.share).map(({id,name}) => ({id,name})),
    scheduler, async settled(id) { while (busy.has(id) || takeover.jobs.has(id)) await (busy.get(id) || takeover.jobs.get(id)); }, async close() {
      scheduler.close();mcp.close();
      // Electron's will-quit listener cannot await shutdown. Commit the exit
      // marker synchronously before yielding to any asynchronous cleanup.
      const planning = planner.close();
      const stopping = takeover.close();
      for (const id of busy.keys()) store.transact(id,(run,emit)=>{
        if (!run.durable || TERMINAL.has(run.state)) return;
        run.durable.exit = "app-exit";
        durable.freeze(run,Date.now());
        emit("execution.exit",Date.now());
      });
      for (const gate of pending.values()) gate.cancel();
      await planning;
      await Promise.allSettled([stopping,...busy.values()]);
      runtime.close();
    } };
}
module.exports = { createStudioControl };
