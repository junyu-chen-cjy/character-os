"use strict";

const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { digest } = require("../agent-integration/dispatch-authorization");
const { codexPool, antigravityPool } = require("../telemetry/usage-dimensions");
const { resourceFault } = require("../resource-fault");
const { flag, integer, list, key, one } = require("./agent-spec");
const { fail, find, TERMINAL } = require("./domain");

const hybrid = require("./hybrid-organization");
const durable = require("./durable-execution");
const defaults = Object.freeze({ preferred: "", alternatives: [], auto: false, waitFirst: true,
  takeover: "off", successors: [], auditAfter: false, paidFallback: false, apiCalls: 256, totalCalls: null, concurrency: 3 });
const active = new Set(["reserved", "running", "unknown"]);
const blocked = new Set([...active, "waiting", "paused"]);

// A profile is a permission boundary. An endpoint family is a conservative capacity
// boundary: two model names or keys on the same service never multiply the quota.
function apiPool(profile) {
  return "api:" + digest(profile.endpointOrigin || profile.provider || "configured-api").slice(0, 16);
}

function inventory(p, catalog, tools) {
  let service, profiles = [];
  try { service = catalog(); profiles = service.listProfiles(); } catch {}
  return p.roles.map(role => {
    const base = { id: role.id, name: role.name, driver: role.driver, provider: role.provider, model: role.model,
      effort: role.effort, readOnly: role.readOnly, files: role.files, origins: role.origins, tools: tools(role) };
    if (role.driver !== "api") {
      const pool = role.provider === "codex" ? codexPool(role.model) || "codex" : antigravityPool(role.model || "");
      return { ...base, pool, billing: "subscription", pin: digest([role.driver,role.provider,role.model,role.effort]),
        issue: role.driver === "native" && role.provider === "codex" && role.readOnly && role.model && role.effort
          ? null : role.driver !== "programmable" || !pool || role.provider==="antigravity" && pool!=="antigravity-gemini" ? "ADAPTER_SCOPE" : null };
    }
    try {
      const selected = service.resolveRoleBinding({ kind: "api", profileId: role.profileId, model: role.model, effort: role.effort });
      const profile = profiles.find(item => item.profileId === selected.profileId) ?? fail("PROFILE_CHANGED");
      const provider = profile.provider || "configured-api";
      const caps = selected.capabilities ?? profile.capabilities ?? service.capabilitiesFor?.({ kind: "api", profileId: profile.profileId });
      return { ...base, profileId: profile.profileId, model: selected.model, effort: selected.effort, provider,
        contextWindow: caps?.contextWindow, billing: "api", pool: apiPool(profile), supportsTools: caps?.tools === true,
        pin: digest([selected.identity, selected.profileId, selected.model, selected.effort, profile.credentialRevision || null]) };
    } catch {
      return { ...base, issue: "PROFILE_CHANGED", billing: "api", pool: null };
    }
  });
}

function policyFor(value, resources) {
  const alternatives = list(value.alternatives || [], key, 16);
  const preferred = value.preferred ? key(value.preferred) : "";
  if (preferred && !alternatives.includes(preferred)) alternatives.unshift(preferred);
  const pins = {};
  const successors = list(value.successors || [], key, 16);
  for (const id of new Set([...alternatives,...successors])) {
    const r = find(resources, id);
    if (r.issue || !r.pin) fail("RESOURCE_UNAVAILABLE");
    pins[id] = r.pin;
  }
  return { alternatives, preferred, pins, successors, auditAfter: flag(value.auditAfter),
    takeover: one(value.takeover || "off", ["off","wait","available","cost","quality","order"]), auto: flag(value.auto), waitFirst: flag(value.waitFirst, true),
    paidFallback: flag(value.paidFallback), apiCalls: integer(value.apiCalls ?? 256, 10000),
    totalCalls: value.totalCalls == null ? null : integer(value.totalCalls, 1000000),
    concurrency: integer(value.concurrency ?? 3, 3, 1) };
}

function compatible(primary, candidate, policy, request) {
  if (candidate.issue) return candidate.issue;
  if (candidate.id === primary.id) return null;
  if (request.type==="implement") return "WRITE_SCOPE";
  if (!policy.alternatives.includes(candidate.id) || policy.pins?.[candidate.id] !== candidate.pin) return "NOT_AUTHORIZED";
  if (candidate.driver !== primary.driver || (primary.driver !== "api" && candidate.provider !== primary.provider)) return "ADAPTER_SCOPE";
  if (candidate.billing === "api" && !policy.paidFallback) return "PAID_NOT_AUTHORIZED";
  if (candidate.readOnly && !primary.readOnly || primary.tools.some(t => !candidate.tools.includes(t))
      || primary.files.some(f => !candidate.files.includes(f)) || primary.origins.some(o => !candidate.origins.includes(o))
      || request.file && !candidate.files.includes(request.file)) return "PERMISSION_SCOPE";
  if (primary.tools.length && !candidate.supportsTools || primary.effort && candidate.effort !== primary.effort) return "CAPABILITY_MISMATCH";
  return null;
}

function publicResource(r) {
  const { id, name, provider, driver, model, effort, pool, billing, profileId } = r;
  return { id, name, provider, driver, model, effort, pool, billing, profileId };
}

// Selection is side-effect free. Exposed separately so an uncertain attempt can
// have a recommendation without entering any submission path.
function decide({ resources, request, policy = defaults, pools, usage, limits, spent = 0, pins = {}, locked = false }) {
  const primary = find(resources, request.role);
  const ensemble = request.ensemble && resources.length > 1;
  const required = ensemble ? resources : [primary];
  // Legacy projects persisted artificial small apiCalls (e.g. 6/18); treat any positive value
  // as an engineering safety ceiling (256+) while still honoring explicit 0 (disabled) or totalCalls.
  const effectiveApiCalls = policy.apiCalls === 0 ? 0 : Math.max(policy.apiCalls ?? 256, 256);
  const calls = Math.min(effectiveApiCalls, policy.totalCalls == null ? Infinity : Math.max(0, policy.totalCalls - spent));
  const budget = primary.driver === "api" && calls < required.length;
  const candidates = resources.map(r => {
    const pool = pools.get(r.pool);
    let reason = budget ? "PROJECT_BUDGET" : ensemble ? r.issue : compatible(primary, r, policy, request);
    if (!reason && pins[r.id] && pins[r.id] !== r.pin) reason = "PROFILE_CHANGED";
    if (!reason && pool?.reason) reason = pool.reason;
    const capacity = limits[r.provider] ?? limits[r.billing] ?? 1;
    const available = Math.min(policy.concurrency, capacity - (usage.get(r.provider) || 0));
    if (!reason && available <= 0) reason = "PROVIDER_BUSY";
    return { ...publicResource(r), reason: reason || null, available, resetAt: pool?.resetAt || null,
      source: pool?.source || "unknown", remaining: pool?.remaining ?? null };
  });
  const original = find(candidates, primary.id);
  const others = candidates.filter(c => c.id !== primary.id && !c.reason);
  const priority = c => c.id === policy.preferred ? 0 : c.id === primary.id ? 1 : c.billing === "subscription" ? 2 : 3;
  const choices = [original, ...others].filter(c => !c.reason).sort((a,b) => priority(a) - priority(b));
  const canSwitch = policy.auto && !policy.waitFirst && !ensemble && !locked &&
    !["AUTH_FAILED","PROFILE_CHANGED","PERMISSION_SCOPE","PROJECT_BUDGET"].includes(original.reason);
  const choice = canSwitch ? choices[0] : !original.reason ? original : null;
  const denied = ensemble ? candidates.find(c => c.reason) : !choice ? original : null;
  const selected = denied ? [] : ensemble ? candidates : [choice];
  const concurrency = Math.min(policy.concurrency, ...selected.map(r => r.available));
  const reservations = {};
  for (const r of selected) reservations[r.provider] = Math.min(concurrency, (reservations[r.provider] || 0) + 1);
  return { candidates, selected, reservations, calls, concurrency, recommendation: choices[0]?.id ?? null,
    reason: denied?.reason || (ensemble ? "ENSEMBLE" : choice.id === policy.preferred ? "PREFERRED"
      : choice.id === original.id ? "PRIMARY" : "AUTHORIZED_FALLBACK"),
    pool: denied?.pool ?? choice?.pool, resetAt: denied?.resetAt ?? null };
}

function createResourceScheduler({ store, project, catalog, tools, dispatch, observations = () => [],
  wakePlanning, wakeHybrid, continueRun, supervise, takeover, running = () => false, workspaces = () => [], occupancy = () => ({}), now = Date.now, providerLimits = {}, interval = 60000 }) {
  const db = store.scheduling;
  const limits = { codex: 1, antigravity: 1, api: 3, ...providerLimits };
  const resources = p => inventory(p, catalog, role => tools(p, role));
  const current = id => db.all().find(row => row.project === id);
  let closed = false, timer;

  function pools() {
    const at = now(), map = new Map();
    const rows = observations();
    const faults = db.faults();
    for (const pool of new Set([...rows.map(r => r.pool), ...faults.map(r => r.pool)])) {
      const slots = rows.filter(r => r.pool === pool && !r.stale && !r.disabled && Number.isFinite(r.remaining)
        && r.remaining >= 0 && r.remaining <= 100 && r.at > 0 && r.at <= at + 60000 && (!r.resetAt || r.resetAt > at));
      const live = slots.filter(r => !r.estimated);
      const depleted = live.filter(r => r.remaining === 0);
      const best = (live.length ? live : slots).sort((a,b) => a.remaining - b.remaining)[0];
      let fault = faults.find(r => r.pool === pool);
      if (fault?.reason === "AUTH_FAILED" && fault.scope) {
        try {
          if (!catalog().listProfiles().some(r => r.credentialRevision === fault.scope)) {
            db.clear(pool);
            fault = null;
          }
        } catch {}
      }
      const pending = fault?.windows?.filter(w => !live.some(r =>
        r.remaining > 0 && r.minutes === w.minutes && r.at > w.at));
      if (fault && (fault.until && at >= fault.until || pending?.length === 0 ||
          fault.requireFresh && live.some(r => r.remaining > 0 && r.at > fault.at))) {
        db.clear(pool);
        fault = null;
      }
      // A stale or expired window is not proof of replenishment.
      if ((depleted.length || pending?.length) && (!fault || fault.windows || fault.until)) {
        const windows = pending || [];
        for (const r of depleted) {
          const old = windows.find(w => w.minutes === r.minutes);
          if (old && old.at >= r.at) continue;
          if (old) windows.splice(windows.indexOf(old), 1);
          windows.push({ minutes: r.minutes, at: r.at, resetAt: r.resetAt });
        }
        const next = { pool, reason: "POOL_EMPTY", windows,
          resetAt: windows.every(w => w.resetAt) ? Math.max(...windows.map(w => w.resetAt)) : null };
        if (digest(next) !== digest(fault || null)) db.fault(next);
        fault = next;
      }
      map.set(pool, { pool, source: fault && !fault.windows ? "error" : best ? best.estimated ? "estimate" : "observed" : "unknown",
        remaining: fault?.windows && !depleted.length ? null : best?.remaining ?? null, reason: fault?.reason || null,
        resetAt: fault ? fault.resetAt : best?.resetAt ?? null });
    }
    return map;
  }

  const planning=new Map();
  function usage(exclude) {
    const total = new Map(Object.entries(occupancy()));
    for (const row of db.all()) {
      if (row.id === exclude || !active.has(row.state)) continue;
      if (row.scope?.type==="hybrid" && row.runId) {
        for (const t of store.get(row.runId).graph.tasks.filter(hybrid.lease)) {
          const key=t.branch.provider;
          total.set(key,(total.get(key)||0)+1);
        }
        continue;
      }
      for (const [provider, n] of Object.entries(row.decision.reservations)) {
        total.set(provider, ["codex","antigravity"].includes(provider) ? Math.max(total.get(provider) || 0, n) : (total.get(provider) || 0) + n);
      }
    }
    for (const provider of planning.values()) total.set(provider,(total.get(provider)||0)+1);
    return total;
  }

  // The admission row is the durable Studio lease. Compare canonical directory
  // boundaries as well as project IDs, including nested worktrees.
  function workspaceBusy(p, writing) {
    if (!p.root) return false;
    const overlaps = root => root && path.isAbsolute(root) && (root === p.root ||
      root.startsWith(p.root+path.sep) || p.root.startsWith(root+path.sep));
    if (writing && workspaces().some(overlaps)) return true;
    return db.all().some(row=>{
      if (row.project===p.id || !row.runId || !["running","unknown","paused","user-paused","intervention","waiting"].includes(row.state)) return false;
      const other=project(row.project,row.version);
      if (!overlaps(other.root)) return false;
      if (row.scope?.type==="hybrid") return store.get(row.runId).graph.tasks.some(t=>hybrid.lease(t) && (writing || t.branch.exclusive));
      const role=other.roles.find(r=>r.id===row.role);
      return writing || row.scope?.type==="implement" || !role || (role.driver==="api" && !role.readOnly);
    });
  }

  function update(row, changes) {
    return db.update({ ...row, ...changes, updatedAt: now() }, row.revision ? row : null);
  }

  function assess(p, row, supply = pools()) {
    const list = resources(p);
    return decide({ resources: list, policy: p.resources || defaults, request: row.request, pins: row.pins,
      spent: db.spent(p.root || p.id), pools: supply, usage: usage(row.id), limits, locked: !!row.resumeRun });
  }

  function evaluate(row, supply) {
    if (row.state !== "waiting" || closed) return row;
    const p = project(row.project);
    if (p.version !== row.version) return update(row, { state: "review", reason: "VERSION_CONFLICT", request: null });
    if (row.resumeRun) {
      const run = store.get(row.runId);
      if (running(row.runId) || run.durable.pause || run.durable.cancel || TERMINAL.has(run.state)
          || !run.graph.tasks.some(t => durable.quota.has(t.waitReason) && !t.holds?.length)) return row;
      try {
        resume(p, row.runId);
        continueRun(p, row.runId, {automatic:true});
      } catch (error) {
        const latest = current(p.id);
        const reason = error.code || "REVIEW_REQUIRED";
        if (latest.reason !== reason || latest.state !== "waiting") {
          update(latest, { state: latest.state === "running" ? "review" : "waiting", reason });
        }
      }
      return current(p.id);
    }
    const decision = assess(p, row, supply);
    const writing = row.scope?.type==="implement" || p.roles.some(r=>(r.id===row.role || row.request.ensemble) && r.driver==="api" && !r.readOnly);
    if (workspaceBusy(p,writing)) {
      if (row.reason==="WORKSPACE_BUSY") return row;
      return update(row,{reason:"WORKSPACE_BUSY",decision:{...decision,reason:"WORKSPACE_BUSY",selected:[],reservations:{}}});
    }
    if (row.retried && row.request.type === "api") {
      const cap = (p.resources || defaults).apiCalls === 0 ? 0 : Math.max((p.resources || defaults).apiCalls ?? 256, 256);
      decision.calls = Math.min(decision.calls, cap - 1);
      if (decision.calls < 1) {
        decision.selected = [];
        decision.reason = "PROJECT_BUDGET";
      }
    }
    if (!decision.selected.length) {
      if (row.decision && digest(row.decision) === digest(decision)) return row;
      return update(row, { decision, reason: decision.reason });
    }
    // Compare-and-swap before constructing a runtime or contacting any adapter.
    // A crash on either side of dispatch is ambiguous and cannot be replayed.
    const held = update(row, { state: "reserved", decision, reason: decision.reason });
    try {
      const runId = dispatch(p, held.request, decision);
      return update(held, { state: "running", runId, interruption: null });
    } catch (err) {
      update(held, { state: "review", request: null, reason: "ADMISSION_FAILED" });
      throw err;
    }
  }

  function submit(p, request) {
    const previous = current(p.id);
    if (previous && blocked.has(previous.state)) fail("RUN_BUSY");
    const primary = resources(p);
    const pins = Object.fromEntries(primary.map(r => [r.id, r.pin || "unavailable"]));
    if (request.type==="hybrid") {
      const decision={selected:primary.filter(r=>request.jobs.some(j=>j.id===r.id)).map(publicResource),
        reservations:{},reason:"HYBRID",concurrency:(p.resources || defaults).concurrency};
      const row=db.update({id:randomUUID(),project:p.id,name:p.name,version:p.version,scope:{type:"hybrid"},
        pins,role:request.jobs[0].id,state:"reserved",createdAt:now(),updatedAt:now(),decision},previous);
      try {
        const runId=dispatch(p,{...request,ticket:row.id},decision);
        update(row,{state:"running",runId});
        return runId;
      } catch (e) {
        update(row,{state:"review",reason:"ADMISSION_FAILED"});
        throw e;
      }
    }
    const row = db.update({ id: randomUUID(), project: p.id, name: p.name, version: p.version,
      request, role: request.role, scope: { role: request.role, type: request.type, ensemble: request.ensemble, file: request.file }, pins, state: "waiting", createdAt: now(), updatedAt: now() }, previous);
    const next = evaluate(row);
    return next.runId || next.id;
  }

  function tick() {
    if (closed) return;
    wakePlanning?.();
    const rows = db.all().filter(row => {
      if (row.scope?.type==="hybrid") {
        if (row.runId && row.state==="running" && !running(row.runId)) wakeHybrid(row);
        return false;
      }
      try { return !row.runId || !takeover?.(row); }
      catch { return false; } // a stale concurrent admission cannot authorize a wake
    });
    for (const row of rows) if (row.state === "unknown" && row.runId && !running(row.runId)) supervise?.(row);
    const waiting = rows.filter(row => row.state === "waiting");
    if (!waiting.length) return;
    const supply = pools();
    for (const row of waiting.sort((a,b) => a.createdAt - b.createdAt)) {
      try { evaluate(row, supply); } catch (err) {
        if (err.code !== "STALE_TICKET" && current(row.project)?.revision === row.revision) {
          update(row, { state: "review", request: null, reason: "ADMISSION_FAILED" });
        }
      }
    }
  }

  function control(p, id, action) {
    const row = current(p.id);
    if (!row || row.id !== id || !["waiting","paused"].includes(row.state)) fail("STALE_TICKET");
    if (action === "cancel") return update(row, { state: "cancelled", request: null, reason: "CANCELLED" }).state;
    if (action === "pause" && row.state === "waiting") return update(row, { state: "paused" }).state;
    if (action === "resume" && row.state === "paused") return evaluate(update(row, { state: "waiting" })).state;
    fail("INVALID_CONTROL");
  }

  function fault(pool, reason, retryAt, scope) {
    if (!pool || !reason || reason === "PROJECT_BUDGET") return;
    const at = now();
    const resetAt = Number.isSafeInteger(retryAt) && retryAt > at ? retryAt : null;
    const hard = reason === "QUOTA_EXHAUSTED" || reason === "QUOTA_UNAVAILABLE" ||
      (reason === "AUTH_FAILED" && !pool.startsWith("api:"));
    const until = hard ? (pool.startsWith("api:") ? resetAt : null)
      : reason === "AUTH_FAILED" ? null : resetAt || at + 60000;
    const old = db.faults().find(r => r.pool === pool);
    if (old?.windows || old?.requireFresh && !hard || !hard && old?.until > until) return;
    db.fault({ pool, at, reason, resetAt: resetAt || until, until, requireFresh: hard, scope });
  }

  async function callModel(request) {
    const row = db.all().find(item => item.state === "running" && (project(item.project).root || item.project) === request.projectId);
    if (!row) {
      if (db.all().some(r=>(r.handoff || r.scope?.type==="hybrid") && (project(r.project).root || r.project)===request.projectId)) fail("STALE_TICKET");
      return catalog().model(request);
    }
    let executor;
    if (row.scope?.type==="hybrid") {
      const p=project(row.project),run=store.get(row.runId),policy=p.resources || defaults;
      const task=run.graph.tasks.find(t=>t.agentId===request.agentId && t.state==="running");
      if (!task || task.assignment.version!==task.branch.claimVersion || row.id!==run.durable.ticket ||
          !hybrid.authorized(run,p,project(row.project,row.version)) || durable.held(task) || run.durable.pause || run.durable.cancel) fail("REVIEW_REQUIRED");
      if (policy.apiCalls===0 || policy.totalCalls!=null && db.spent(run.projectId)>policy.totalCalls ||
          task.branch.history.length && !policy.paidFallback) fail("PROJECT_BUDGET");
      if (task.snapshot) require("./handoff").excerpts(run.projectId,task.snapshot);
      executor=require("./evolution").binding(run,task.branch.executor);
    }
    if (row.handoff) {
      const p = project(row.project), run = store.get(row.runId);
      if (p.version!==row.version || durable.owner(run).agentId!==request.agentId ||
          run.durable.pause || run.durable.cancel) fail("REVIEW_REQUIRED");
      // Runtime has already reserved the current round.
      if (!p.resources?.paidFallback || p.resources.apiCalls===0 ||
          p.resources.totalCalls!=null && db.spent(run.projectId)>p.resources.totalCalls) fail("PROJECT_BUDGET");
    }
    const selected = row.decision.selected.find(s => (!executor || s.id===executor) && s.profileId === request.selection.profileId &&
      s.model === request.selection.model && (s.effort || "") === (request.selection.effort || ""));
    if (!selected) fail("PROFILE_CHANGED");
    const service = catalog();
    const profile = service.listProfiles().find(entry => entry.profileId === selected.profileId);
    if (!profile || row.pins[selected.id] !== digest([request.selection.identity, selected.profileId, request.selection.model,
        request.selection.effort, profile.credentialRevision || null])) fail("PROFILE_CHANGED");
    const denied = pools().get(selected.pool)?.reason;
    try {
      if (denied) fail(denied);
      return await service.model(request);
    } catch (err) {
      const reason = resourceFault(err) || denied;
      if (reason && !closed) {
        if (!denied) fault(selected.pool, reason, err.retryAt, profile.credentialRevision);
        const latest = current(row.project);
        if (latest?.runId === row.runId) update(latest, { interruption: {
          pool: selected.pool, reason, resetAt: err.retryAt || null, at: now(), rejected: err.rejectedBeforeStream === true,
        } });
      }
      throw err;
    }
  }

  function settled(runId) {
    if (closed) return;
    const row = db.all().find(item => item.runId === runId);
    if (!row) return;
    const run = store.get(runId);
    if (run.hybrid) {
      const pending=run.graph.tasks.some(t=>durable.unresolved(t) || durable.uncertainTool(t));
      const state=TERMINAL.has(run.state) ? (pending?"unknown":run.state) : "running";
      update(row,{state,reason:run.durable.pause?"USER_PAUSE":run.failure || null});
      if (state!=="running") queueMicrotask(tick);
      return;
    }
    const task = durable.owner(run);
    const receipt = durable.attempt(task)?.receipt;
    const preflight = task.native?.stage === "waiting-quota" && !task.program && !task.native.turnId;
    const reason = receipt?.resourceCode || (preflight ? "QUOTA_UNAVAILABLE" : resourceFault({ code: task.program?.preflightFailure }));
    const notice = reason ? { reason, pool: row.decision.pool, at: now() } : row.interruption;
    if (reason && !row.interruption) fault(row.decision.pool, reason);
    const unknown = durable.unresolved(task) || (task.edit && task.state==="awaiting-native" &&
      receipt?.stage==="completed" && !run.durable.pause && !run.durable.cancel);
    const rejected = notice?.rejected && run.state === "failed" && run.graph.tasks.length === 1 &&
      run.usage.modelCalls === 1 && !run.usage.knownTokens && !run.toolCount &&
      ["QUOTA_EXHAUSTED","RATE_LIMITED"].includes(notice.reason);
    const resumeRun = !TERMINAL.has(run.state) && run.durable && !run.durable.cancel &&
      run.graph.tasks.some(t => !t.supersededBy && durable.quota.has(t.waitReason));
    const uncertain = run.graph.tasks.some(durable.uncertainTool);
    let next = TERMINAL.has(run.state) ? run.state : run.state === "paused" ? "user-paused" : "intervention";
    if (unknown || uncertain || (run.durable?.exit && !TERMINAL.has(run.state) && !resumeRun)) next = "unknown";
    else if (resumeRun) {
      const eligible = run.graph.tasks.some(t => durable.quota.has(t.waitReason) && !t.holds?.length && !t.stop);
      next = run.durable.pause || !eligible ? "paused" : "waiting";
    } else if ((preflight || rejected) && !row.retried && !run.durable?.cancel && !run.durable?.pause) next = "waiting";
    if (!resumeRun && next === "waiting" && (row.handoff || run.handoffs?.length)) next = "review";
    const waiting = !resumeRun && next === "waiting";
    let decision = row.decision;
    if ((unknown || notice) && row.request) {
      const p = project(row.project);
      if (p.version === row.version) {
        const proposal = assess(p, row);
        decision = { ...decision, candidates: proposal.candidates, recommendation: proposal.recommendation };
      }
    }
    update(row, { state: next, resumeRun: !!resumeRun, decision, interruption: notice, request: waiting ? row.request : null,
      reason: uncertain ? "TOOL_OUTCOME_UNCERTAIN" : unknown ? "OUTCOME_UNKNOWN" : notice?.reason || (run.state === "budget-exhausted" ? "PROJECT_BUDGET" : run.failure || row.reason),
      ...(waiting ? { previousRun: runId, runId: null, retried: true } : {}) });
    if (!unknown && !uncertain) queueMicrotask(tick);
  }

  function resume(p, runId) {
    const row = current(p.id);
    if (!row) return; // legacy runs retain the original explicit recovery path
    if (row.runId !== runId) fail("STALE_TICKET");
    const run = store.get(runId);
    const list = resources(p);
    if (run.recipe === "guidance" && p.version !== row.version) fail("REVIEW_REQUIRED");
    for (const item of row.decision.selected) {
      const r = list.find(r => r.id === item.id);
      if (!r?.pin || row.pins[item.id] !== r.pin || r.issue) fail("PROFILE_CHANGED");
    }
    if (workspaceBusy(p,row.scope?.type==="implement" || list.some(r=>(r.id===row.role || row.scope?.ensemble) && r.driver==="api" && !r.readOnly))) fail("WORKSPACE_BUSY");
    const pinned = project(p.id, row.version);
    if (digest(pinned.resources || defaults) !== digest(p.resources || defaults)) fail("REVIEW_REQUIRED");
    const policy = p.resources || defaults;
    if (run.recipe === "api-harness" && policy.totalCalls != null && db.spent(run.projectId) >= policy.totalCalls) fail("PROJECT_BUDGET");
    const supply = pools(), used = usage(row.id);
    for (const item of row.decision.selected) {
      const denial = supply.get(item.pool)?.reason;
      if (denial) fail(denial);
      if ((used.get(item.provider) || 0) + row.decision.reservations[item.provider] >
          (limits[item.provider] || limits.api)) fail("PROVIDER_BUSY");
    }
    update(row, { state: "running", interruption: null, resumeRun:false, reason:row.decision.reason });
  }

  // For a prepaid service with no reset signal, an explicit operator confirmation
  // can remove the previous rejection. It cannot grant permission or add funds.
  function acknowledge(p, pool, at) {
    const error = db.faults().find(r => r.pool === pool);
    if (!error || error.at !== at || error.reason !== "QUOTA_EXHAUSTED" || error.until ||
        !resources(p).some(r => r.billing === "api" && r.pool === pool)) fail("STALE_TICKET");
    db.clear(pool);
    tick();
  }

  function report(id) {
    const supply = pools(), counts = usage();
    let profiles = [];
    try { profiles = catalog().listProfiles(); } catch {}
    const poolsView = [...supply.values()];
    for (const pool of ["codex","codex-spark","antigravity-gemini","antigravity-claude-gpt"]) {
      if (!supply.has(pool)) poolsView.push({ pool, source: "unknown" });
    }
    for (const profile of profiles) {
      const pool = apiPool(profile);
      if (!poolsView.some(item => item.pool === pool)) poolsView.push({ pool, source: "unknown" });
    }
    const jobs = db.all().filter(row => !id || row.project === id).map(row => {
      const { request, pins, scope, ...visible } = row;
      const p = project(row.project);
      const { pins: _pins, ...policy } = p.resources || defaults;
      if (active.has(row.state) && row.version === p.version && scope && scope.type!=="hybrid") {
        // Re-evaluate availability without exposing the goal or changing the actual reservation.
        const proposal = assess(p, { ...row, request: scope }, supply);
        const affected = proposal.candidates.find(c => c.reason && row.decision.selected.some(r => r.id === c.id));
        visible.decision = { ...row.decision, candidates: proposal.candidates,
          recommendation: affected && !scope.ensemble ? proposal.recommendation : null };
        if (affected && !visible.interruption) visible.interruption = {
          pool: affected.pool, reason: affected.reason, resetAt: affected.resetAt,
        };
      }
      const run = row.runId && store.get(row.runId);
      const execution = run && durable.summary(run, running(row.runId));
      if (run?.durable?.delivery?.kind==="source") {
        const h=(run.hybrid ? run.hybrid.transfers : run.handoffs)?.at(-1);
        const editTasks=run.graph.tasks.filter(t=>t.edit);
        const ownerTask=run.hybrid ? editTasks.at(-1) : durable.owner(run);
        visible.engineering={owner:ownerTask?.native?.client || null,packet:h?.packet?.sha256,state:h?.state,
          stages:editTasks.map(t=>({provider:t.native?.client,stage:t.edit.rework?"rework-"+t.edit.rework:t.edit.stage,state:t.write?.state,
            changes:t.write?.changes,build:t.write?.verification?.build,passed:t.write?.verification?.passed,failure:t.failure}))};
      }
      if (execution) execution.auto = !!row.resumeRun && row.state === "waiting" && !execution.paused &&
        !["PROFILE_CHANGED","REVIEW_REQUIRED","PROJECT_BUDGET","VERSION_CONFLICT"].includes(row.reason);
      if (run?.hybrid) {
        const {branches}=hybrid.view(run);
        if (execution) execution.auto=execution.state==="waiting" && !execution.paused && !execution.cancelled &&
          branches.some(b=>durable.quota.has(b.reason) || ["POOL_EMPTY","PROVIDER_BUSY","WORKSPACE_BUSY"].includes(b.reason));
        visible.hybrid={branches:branches.map(({history,...b})=>({...b,transfers:history.length}))};
      }
      return { ...visible, execution, policy };
    });
    return { pools: poolsView, profiles: profiles.map(r => ({ provider: r.provider, model: r.model, pool: apiPool(r) })),
      jobs, occupancy: Object.fromEntries(counts), limits };
  }

  // Crash exits retain the last committed budget and the original submission fence.
  for (let row of db.all()) if (["reserved","running"].includes(row.state) ||
      row.state==="unknown" && row.scope?.type==="implement" && row.runId && store.get(row.runId).durable?.delivery?.kind==="source") {
    if (!row.runId && row.state === "reserved") {
      const p = project(row.project);
      const latest = store.history(p.root || p.id)[0];
      if (latest && !TERMINAL.has(latest.state) && store.get(latest.id).durable?.ticket === row.id) {
        row = update(row,{runId: latest.id});
      }
    }
    if (!row.runId && row.scope?.type==="hybrid") {
      update(row,{state:"review",reason:"ADMISSION_FAILED"});
      continue;
    }
    const run = row.runId && store.get(row.runId);
    if (run && !TERMINAL.has(run.state) && ["guidance","api-harness",hybrid.name].includes(run.recipe)) {
      store.transact(row.runId, (r, emit) => {
        const d = r.durable ??= {version:1, ticket:row.id, savedAt:row.updatedAt};
        if (d.delivery?.kind==="source" && d.ticket===row.id) {
          const targets=r.hybrid ? r.graph.tasks.filter(t=>t.edit?.source && t.write?.state==="prepared") : [durable.owner(r)];
          for (const owner of targets) {
            try {
              if (require("./source-workspace").restoreOriginal(r,owner))
                emit("workspace.restored",now(),{taskId:owner.id,op:owner.write.op});
            } catch {
              d.error="WRITE_RECOVERY_CONFLICT";
              emit("workspace.conflict",now(),{taskId:owner.id});
            }
          }
        }
        if (!d.exit && !d.pause && !d.frozenAt) d.exit = "process-crash";
        durable.freeze(r, d.savedAt || now());
        for (const t of r.graph.tasks) if (durable.attempt(t)) delete durable.attempt(t).liveObserved;
        emit("execution.restored", now(), { reason:d.exit || "CHECKPOINT" });
      });
    }
    if (run?.hybrid) {
      settled(row.runId);
      continue;
    }
    if (run?.durable && !TERMINAL.has(run.state) && !run.graph.tasks.some(durable.unresolved) &&
        (run.durable.pause || run.graph.tasks.some(t => durable.quota.has(t.waitReason)))) {
      settled(row.runId);
      continue;
    }
    const state = run && TERMINAL.has(run.state) && !run.graph.tasks.some(t => durable.unresolved(t) || durable.uncertainTool(t))
      ? run.state : "unknown";
    update(row, { state, request: null, reason: state === "unknown" ? "OUTCOME_UNKNOWN" : run.failure || row.reason });
  }
  if (interval) {
    timer = setInterval(tick, Math.max(30000, interval));
    timer.unref?.();
  }
  return { planning, workspaceBusy, resources, pools, usage, limits, update, submit, control, acknowledge, tick, callModel, settled, report, current, fault, resume,
    policy: (p, value) => policyFor(value, resources(p)),
    describe(p) {
      const model = report(p.id);
      const { pins, ...policy } = p.resources || defaults;
      const list = resources(p);
      const unconfirmed = db.faults().filter(r => r.reason === "QUOTA_EXHAUSTED" && !r.until &&
        list.some(item => item.billing === "api" && item.pool === r.pool)).map(({ pool, at }) => ({ pool, at }));
      return { ...model, spent: db.spent(p.root || p.id), policy, unconfirmed,
        resources: list.map(r => ({ ...publicResource(r), issue: r.issue })) };
    },
    close() { closed = true; clearInterval(timer); } };
}

module.exports = { createResourceScheduler, decide, inventory, apiPool, defaults };
