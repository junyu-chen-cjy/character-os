"use strict";

const POLICIES = ["balanced", "quality", "low_cost", "reset_soon", "continue_session"];
const CAPABILITIES = ["coding", "frontend", "review", "project_status", "computer_use"];
const LIMITS = Object.freeze({ planningRounds: 5, outputTokensPerRound: 1800, estimatedInputTokens: 72000,
  externalDispatches: 1, replans: 2, authorizationMinutes: 30 });
const { readCheckpoint } = require("./agent-integration/delegation-handoff");
const { sameProject } = require("./agent-integration/task-deliverables");
const path = require("node:path");
const { codexPool } = require("./telemetry/quota-observations");

const normalized = value => String(value || "").trim().toLowerCase();
const equal = (a, b) => normalized(a) === normalized(b);
const busy = status => ["running", "awaiting_approval"].includes(status);

function quotaEvidence(pools, now) {
  return pools.map(pool => {
    const windows = [pool.shortWindow, pool.weeklyWindow].flatMap((window, index) => {
      if (window?.status !== "ok" || !Number.isFinite(window.remainingPercent) || !(Date.parse(window.resetAt) > now)) return [];
      return [{ kind: index ? "weekly" : "short", remaining: window.remainingPercent, resetAt: window.resetAt }];
    });
    const state = windows.some(window => window.remaining <= 0) ? "exhausted" : windows.length ? "available" : "unknown";
    return { id: pool.id, state, windows };
  });
}

function statusOf(task) {
  if (!task) return { state: "unknown", reason: "No correlated execution evidence." };
  if (task.supervisionStoppedAt != null) return { state: "paused", reason: "Task supervision was stopped." };
  if (["failed", "quota_exhausted", "interrupted"].includes(task.stage)) {
    return { state: "replan_available", reason: task.stage };
  }
  if (["unknown", "reply_observed", "unconfirmed"].includes(task.stage)) {
    return { state: "paused", reason: "Completion or delivery is still unverified." };
  }
  if (task.stage === "awaiting_approval") return { state: "paused", reason: "The native client requires approval." };
  if (task.stage === "completed") return { state: "completed", reason: "Verified client completion." };
  return { state: "waiting", reason: task.stage };
}

function createDecisionContext({ registry, capabilities, models, getCharacterModel, getPerformance, getExperienceRanker,
  getQuotaAdvisory, store, now = Date.now }) {
  function quotaAdvisory(candidate, capability) {
    try { return getQuotaAdvisory?.({ ...candidate, pool: candidate.quotaPool, capability }) ?? []; } catch { return []; }
  }
  async function collect(args = {}, { inspectModels = false, nativeSessions = false, characterModel } = {}) {
    const at = now();
    const projectPath = (args.project || "").trim();
    const [snapshot, clients] = await Promise.all([
      registry.refresh({ project: path.isAbsolute(projectPath) ? projectPath : undefined,
        sessionKeys: args.sessionKeys || (args.session_key ? [args.session_key] : undefined) }),
      capabilities(),
    ]);
    const preferences = store.runtimeSettings().decisionPreferences || [];
    const project = normalized(args.project);
    const poolFilter = normalized(args.pool);
    const relevantSessions = snapshot.sessions.filter(s => (s.kind === "desktop" || (nativeSessions && s.projectReviewOnly))
      && s.canDelegate && !s.isBlankDraft
      && (!args.sessionKeys || args.sessionKeys.includes(s.key))
      && (!project || (path.isAbsolute(projectPath) ? sameProject(s.cwd, projectPath) : equal(s.projectName, project))));
    const candidates = await Promise.all(clients.slice(0, 8).map(async client => {
      const options = relevantSessions.filter(s => s.clientId === client.id)
        .sort((a, b) => Number(b.key === args.session_key) - Number(a.key === args.session_key)
          || Number(busy(a.status)) - Number(busy(b.status))
          || Number(Boolean(b.projectReviewOnly)) - Number(Boolean(a.projectReviewOnly)) || b.updatedAt - a.updatedAt);
      const session = options[0];
      let catalog = null;
      if (inspectModels && client.running) {
        try { catalog = await models({ client: client.id, session_key: session?.key }); } catch {}
      }
      const selected = session?.currentModel?.model || session?.model || catalog?.current?.model || "";
      const rows = (catalog?.models || []).map(m => ({ id: m.id, name: m.name, efforts: m.efforts || [],
        source: catalog.catalogSource || catalog.source || "native catalog" }));
      const wanted = normalized(args.model);
      const advertised = wanted && rows.find(m => [m.id, m.name].some(value => equal(value, wanted)));
      const knownUnavailable = wanted && catalog?.unavailableModels?.some(m => [m.id, m.name].some(value => equal(value, wanted)));
      const explicitUnknown = Boolean(wanted && !advertised && !equal(selected, wanted));
      const modelState = knownUnavailable || (explicitUnknown && catalog?.status === "ok" && !catalog.requiresExecutionVerification && rows.length)
        ? "unavailable" : explicitUnknown || (wanted && catalog?.requiresExecutionVerification) ? "verify_in_client"
          : advertised ? "advertised" : selected ? "session_observed" : "unknown";
      const model = args.model || selected || null;
      const matchingPrefs = preferences.filter(p => p.client === client.id && (!p.model || equal(p.model, model)));
      const pools = quotaEvidence((client.quotaPools || []).filter(p => !poolFilter || equal(p.id, poolFilter)), at);
      const quotaPool = poolFilter || (client.id === "codex" ? codexPool(model) || "codex" : null);
      const applicable = pools.filter(p => p.id === quotaPool);
      const quotaState = applicable.some(p => p.state === "available") ? "available"
        : applicable.length && applicable.every(p => p.state === "exhausted") ? "exhausted" : "unknown";
      const required = args.capability || "coding";
      const userFit = matchingPrefs.filter(p => p.capability === required || p.capability === "low_cost");
      const eligibleCapability = required !== "computer_use" || userFit.some(p => p.capability === required);
      const requestedEffort = normalized(args.effort);
      const effortUnavailable = requestedEffort && advertised?.efforts?.length && !advertised.efforts.some(x => equal(x, requestedEffort));
      const exclusions = [
        !client.running && "client_offline",
        !client.controls?.includes("confirmed_send") && "delivery_unavailable",
        !session && "no_exact_desktop_session",
        args.session_key && session?.key !== args.session_key && "different_session",
        session && busy(session.status) && "session_busy",
        modelState === "unavailable" && "model_unavailable",
        effortUnavailable && "effort_unavailable",
        quotaState === "exhausted" && "quota_exhausted",
        poolFilter && !pools.length && "different_quota_pool",
        !eligibleCapability && "computer_use_not_verified_or_user_declared",
      ].filter(Boolean);
      const effort = args.effort || session?.currentModel?.effort || session?.effort || null;
      const quotaAnalysis = quotaAdvisory({ client: client.id, model, effort, quotaPool }, required);
      return { client: client.id, status: client.status, workStatus: client.workStatus, session: nativeSessions ? session : session && {
        key: session.key, project: session.projectName, cwd: session.cwd, status: session.status,
        currentModel: session.currentModel || (selected ? { model: selected, effort: session.effort || null } : null),
      }, model, effort, modelState, quotaPool, quotaAnalysis,
      models: rows.slice(0, 10), catalogCanSelect: catalog?.status === "ok" && !catalog.requiresExecutionVerification, quotaState, pools, preferences: userFit, exclusions,
      limits: client.id === "antigravity" ? ["reply_may_not_prove_completion", "model_menu_can_require_live_verification"] : [],
      controls: client.controls, capabilityEvidence: { native: client.taskTypes, userDeclared: userFit } };
    }));
    const projectRoots = [...new Set(relevantSessions.map(s => s.cwd).filter(Boolean))];
    const checkpoint = project && projectRoots.length === 1 ? await readCheckpoint(projectRoots[0]) : null;
    const taskRows = store.list().filter(t => t.client && (!project || [t.cwd, t.project].some(x => equal(x, project))));
    const tasks = taskRows.slice(0, 6)
      .map(t => ({ taskId: t.taskId, client: t.client, project: t.project, sessionKey: t.sessionKey, stage: t.stage, hasReport: t.hasResult }));
    const samples = await Promise.resolve().then(() => getPerformance?.()).catch(() => []);
    const context = {
      observedAt: new Date(at).toISOString(), taskType: CAPABILITIES.includes(args.capability) ? args.capability : "coding", project: args.project || null,
      checkpoint: checkpoint?.commit ? { ...checkpoint, source: "local Git read" } : null, characterModel: characterModel || getCharacterModel?.() || null,
      authorization: "none until confirmed", runtimePaused: store.runtimeSettings().globalPaused === true,
      budget: LIMITS, candidates, tasks,
      performance: (samples || []).slice(0, 10), preferences, sources: ["agent-registry", "native-model-catalog-when-requested",
        "account-quota", "Task Store", "recent measured telemetry", "user-entered preferences"],
    };
    return context;
  }

  function rank(context, args = {}, { useExperience = true } = {}) {
    const policy = POLICIES.includes(args.policy) ? args.policy : "balanced";
    const requested = args.client;
    const eligible = context.candidates.filter(c => !c.exclusions.length);
    let rankExperience;
    try { if (useExperience) rankExperience = getExperienceRanker?.(); } catch {}
    const experience = new Map(eligible.map(candidate => [candidate, rankExperience?.(candidate, args) || { score: 0, refs: [] }]));
    if (rankExperience && !args.model) {
      for (const base of [...eligible]) {
        if (!base.catalogCanSelect) continue;
        const alternatives = [];
        for (const model of base.models) {
          const modelName = model.id || model.name;
          if (!modelName) continue;
          const efforts = args.effort ? model.efforts.filter(effort => equal(effort, args.effort))
            : [...new Set([null, ...model.efforts.slice(0, 6)])];
          for (const effort of efforts) {
            if (equal(modelName, base.model) && equal(effort, base.effort)) continue;
            const quotaPool = base.client === "codex" ? codexPool(modelName) || "codex" : base.quotaPool;
            const quotaState = base.pools.find(pool => pool.id === quotaPool)?.state ?? "unknown";
            if (quotaState === "exhausted" || (args.pool && !equal(args.pool, quotaPool))) continue;
            const variant = { ...base, model: modelName, effort, modelState: "advertised", applyModel: true,
              quotaPool, quotaState, quotaAnalysis: quotaAdvisory({ client: base.client, model: modelName, effort, quotaPool }, args.capability),
              preferences: (context.preferences || []).filter(p => p.client === base.client && (!p.model || equal(p.model, modelName))) };
            const ranking = rankExperience(variant, args);
            if (ranking.score > Math.max(0, experience.get(base).score)) alternatives.push({ variant, ranking });
          }
        }
        alternatives.sort((a, b) => b.ranking.score - a.ranking.score
          || Number(Boolean(b.variant.effort)) - Number(Boolean(a.variant.effort)));
        const best = alternatives[0];
        if (best) {
          eligible.push(best.variant);
          experience.set(best.variant, best.ranking);
        }
      }
    }
    const fit = c => c.preferences.some(p => p.capability === (args.capability || "coding"));
    const cost = c => c.preferences.some(p => p.capability === "low_cost");
    const quota = c => c.quotaState === "available" ? 1 : 0;
    const reset = c => Math.min(Infinity, ...c.pools.filter(p => p.state === "available" &&
      (c.client === "codex" || args.pool || p.id === c.quotaPool)).flatMap(p => p.windows.map(w => Date.parse(w.resetAt))));
    const continuation = c => c.session?.currentModel ? 1 : 0;
    const sample = c => context.performance.find(value => value.agent === c.client && equal(value.model, c.model)
      && value.count >= 3 && Number.isFinite(value.averageMs));
    const comparableLatency = (a, b) => {
      const x = sample(a);
      const y = sample(b);
      return x && y && x.source === y.source && x.scope === y.scope ? x.averageMs - y.averageMs : 0;
    };
    eligible.sort((a, b) => {
      const strategy = policy === "quality" ? Number(fit(b)) - Number(fit(a))
        : policy === "low_cost" ? Number(cost(b)) - Number(cost(a))
          : policy === "reset_soon" ? (reset(a) === reset(b) ? 0 : reset(a) < reset(b) ? -1 : 1)
            : policy === "continue_session" ? continuation(b) - continuation(a) : 0;
      return strategy || experience.get(b).score - experience.get(a).score || quota(b) - quota(a) || Number(fit(b)) - Number(fit(a))
        || Number(b.modelState === "advertised") - Number(a.modelState === "advertised")
        || continuation(b) - continuation(a) || comparableLatency(a, b) || a.client.localeCompare(b.client);
    });
    const selected = eligible.find(c => !requested || c.client === requested) || null;
    const confidence = !selected ? "unknown"
      : selected.quotaState !== "available" || !sample(selected) || ["unknown", "verify_in_client"].includes(selected.modelState)
          || (args.capability && !["coding", "project_status"].includes(args.capability)) ? "limited" : "supported";
    return { policy, selected, alternatives: [...new Set(eligible.filter(c => c.client !== selected?.client).map(c => c.client))], confidence,
      facts: selected ? [selected.session.status, selected.quotaState, selected.modelState] : [],
      experienceRefs: eligible.filter(c => !requested || c.client === requested).flatMap(c =>
        experience.get(c).refs.map(ref => ({ ...ref, candidate: c.client, model: c.model, effort: c.effort, score: experience.get(c).score }))),
      note: "Quota is an account observation. Telemetry describes measured performance, not capability, price or quality." };
  }
  return { collect, rank, quotaAdvisory };
}

function isDecisionRequest(text) {
  if (/(?:为什么|為什麼|为啥).{0,16}(?:选择|選擇|选了|選了|路由).{0,12}(?:agent|codex|antigravity|执行者|執行者)|\bwhy did you (?:choose|select|route).{0,32}(?:agent|codex|antigravity)\b/i.test(text)) return true;
  return /(?:规划|規劃|制定.{0,12}(?:计划|計畫)|结构化.{0,8}(?:方案|计划)|結構化.{0,8}(?:方案|計畫)|执行计划|執行計畫|选择.{0,12}(?:执行者|模型|档位)|合适的\s*(?:agent|模型)|推荐.{0,12}(?:执行者|agent|模型)|追加.{0,12}(?:步骤|步驟|接续|接續)|prepare_decision_plan|prepare_agent_followup|revoke_decision_authorization|recommend_agent|接手|接续|接續|重新规划|继续推进|继续推進|剩余额度.{0,10}安排|下一步|\b(?:plan|replan|handoff|recommend an agent|choose an agent|next step)\b)/i.test(text);
}

module.exports = { CAPABILITIES, LIMITS, POLICIES, createDecisionContext, isDecisionRequest, statusOf };
