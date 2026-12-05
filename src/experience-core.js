"use strict";

const { createHash } = require("node:crypto");

const PREFIX = "experience-v1/";
const MAX_AGE_MS = 90 * 86400000;
const MIN_SAMPLES = 3;
const FINAL = new Set(["completed", "failed", "interrupted", "quota_exhausted"]);
const CLIENTS = ["codex", "antigravity"];
const TASK_TYPES = ["coding", "frontend", "review", "project_status", "computer_use", "general"];
const CAUSES = ["network", "authorization", "client", "quota", "result_quality", "other", "unknown"];
const STRATEGIES = ["preference", "workflow", "planning", "recovery"];
const clean = (value, max) => typeof value === "string" ? value.trim().slice(0, max) : "";
const norm = value => clean(value, 120).toLowerCase();
const hash = value => createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 24);

function isExperience(memory) {
  return memory?.category === "experience" && memory.sourceEventRef?.startsWith(PREFIX);
}

function failureCause(task) {
  if (task.experienceFeedback?.cause) return task.experienceFeedback.cause;
  if (task.stage === "quota_exhausted") return "quota";
  if (["needs_accessibility", "accessibility_unavailable"].includes(task.deliveryStatus)) return "authorization";
  if (["compose_failed", "model_unavailable", "unsupported_platform", "activation_failed", "session_mismatch"].includes(task.deliveryStatus)) return "client";
  return null;
}

function createExperienceCore({ memory, store, now = Date.now }) {
  function evidence(task) {
    const decision = store.get(task?.decisionId);
    if (!CLIENTS.includes(task?.client) || !FINAL.has(task.stage) || task.deliveryStatus === "cancelled"
        || !(task.chatOrigin?.experienceAllowed || task.experienceFeedback)) return null;
    // A completion or interruption is usable only after exact native turn correlation.
    if (["completed", "interrupted"].includes(task.stage) && !(task.sessionId && task.turnId)) return null;
    const execution = task.observedExecution || {};
    const completed = task.stage === "completed";
    const feedback = task.experienceFeedback || null;
    const requiredMarker = decision?.sourceTaskId ? "" : decision?.replyContains;
    const criteria = completed && requiredMarker
      ? Boolean(task.result?.includes(requiredMarker)) : null;
    const cause = failureCause(task);
    const nativeOutcome = completed ? "completed" : task.stage;
    // Approved quality assessments are kept separate from native completion.
    const quality = completed && task.result && criteria !== false && (feedback?.verdict === "accepted"
      || (feedback?.verdict === "rejected" && (!cause || cause === "result_quality"))) ? feedback.verdict : null;
    const duration = Number.isFinite(execution.completedAt) && Number.isFinite(execution.startedAt)
      && execution.completedAt >= execution.startedAt ? execution.completedAt - execution.startedAt : null;
    return {
      taskId: task.taskId, decisionId: task.decisionId || null, at: execution.completedAt || task.sentAt,
      turnKey: task.sessionId && task.turnId ? JSON.stringify([task.client, task.sessionId, task.turnId]) : task.taskId,
      client: task.client, model: clean(execution.model, 64) || null, modelSource: execution.modelSource || null,
      effort: clean(execution.effort, 32) || null, taskType: TASK_TYPES.includes(feedback?.taskType || decision?.taskType)
        ? feedback?.taskType || decision.taskType : "general",
      project: task.project || null, environment: task.deliveryTransport || task.deliveryStatus || null,
      planning: task.parentTaskId ? "continuation" : task.handoff && !task.handoff.decisionId ? "with_dependency" : "direct",
      approved: Boolean(task.authorization?.sessionKey && task.chatOrigin?.planId),
      nativeOutcome, resultPresent: Boolean(task.result), criteria, durationMs: duration,
      usage: execution.usage || null, cause, feedback: feedback?.verdict || null, quality, rework: feedback?.rework ?? null,
      routePolicy: decision?.policy || null, selectedQuota: decision?.selected?.quotaState || null,
    };
  }

  function cohorts() {
    const byTurn = new Map();
    for (const row of store.list()) {
      if (!row.client) continue;
      const item = evidence(store.get(row.taskId));
      if (!item || !Number.isFinite(item.at) || now() - item.at > MAX_AGE_MS) continue;
      const existing = byTurn.get(item.turnKey);
      if (!existing || (item.feedback && !existing.feedback)) byTurn.set(item.turnKey, item);
    }
    const groups = new Map();
    const add = (category, scope, item) => {
      const ref = PREFIX + category + "/" + hash(scope);
      if (!groups.has(ref)) groups.set(ref, { ref, category, ...scope, samples: [] });
      groups.get(ref).samples.push(item);
    };
    for (const item of byTurn.values()) {
      const { client, taskType, model, effort, planning, cause } = item;
      add("agent", { client, taskType }, item);
      if (model && item.modelSource === "native_turn") add("model", { client, model, effort, taskType }, item);
      if (item.decisionId) add("planning", { client, planning, taskType }, item);
      if (cause && cause !== "unknown") add("recovery", { client, cause, taskType }, item);
    }
    return groups;
  }

  function cards(status = "active") {
    const result = [];
    for (let offset = 0; ; offset += 100) {
      const page = memory.listMemories({ category: "experience", status, limit: 100, offset });
      result.push(...page.items.filter(isExperience));
      if (page.nextOffset == null) return result;
    }
  }

  function metrics(group) {
    const accepted = group.samples.filter(x => x.quality === "accepted").length;
    const rejected = group.samples.filter(x => x.quality === "rejected").length;
    const completed = group.samples.filter(x => x.nativeOutcome === "completed").length;
    const failures = group.samples.filter(x => x.nativeOutcome === "failed").length;
    const reviewed = accepted + rejected;
    return { samples: group.samples.length, completed, failures, accepted, rejected,
      confidence: reviewed >= MIN_SAMPLES ? "supported" : "limited",
      signal: reviewed >= MIN_SAMPLES && accepted >= 2 * rejected + 1 ? 1
        : reviewed >= MIN_SAMPLES && rejected >= 2 * accepted + 1 ? -1 : 0 };
  }

  function syncAll() {
    const groups = cohorts();
    const existing = new Map(cards("all").map(card => [card.sourceEventRef, card]));
    for (const group of groups.values()) {
      const prior = existing.get(group.ref);
      if (prior && (prior.status !== "active" || prior.userExplicit)) continue;
      const value = metrics(group);
      const scope = [group.category, group.client, group.model, group.effort, group.taskType, group.planning, group.cause].filter(Boolean).join(" · ");
      const content = `${scope}. ${value.samples} exact task observations, ${value.completed} native completions, ${value.failures} failures, ${value.accepted} user-accepted and ${value.rejected} user-rejected results. Confidence ${value.confidence}. Reference ${group.ref.split("/").at(-1)}.`;
      const confidence = value.confidence === "supported" ? 0.75 : 0.35;
      if (!prior) {
        const saved = memory.remember({ category: "experience", layer: "deep", sourceType: "agent_observed",
          content, summary: scope, sourceEventRef: group.ref, subjectKey: group.ref, allowRemote: false,
          importance: group.category === "recovery" ? 0.65 : 0.55, confidence, tags: ["work-experience"] });
        if (saved.memory && value.samples > 1) memory.updateMemory(saved.memory.id, { evidenceCount: value.samples },
          { userExplicit: false, sourceType: "agent_observed", reason: "experience_evidence_sync" });
      } else if (prior.content !== content || prior.evidenceCount !== value.samples) {
        memory.updateMemory(prior.id, { content, summary: scope, confidence, evidenceCount: value.samples },
          { userExplicit: false, sourceType: "agent_observed", reason: "experience_evidence_sync" });
      }
    }
    for (const card of existing.values()) {
      if (card.status === "active" && !card.pinned && !card.userExplicit
          && !groups.has(card.sourceEventRef)) {
        memory.updateMemory(card.id, { status: "archived" }, { userExplicit: false, sourceType: "agent_observed", reason: "experience_aged" });
      }
    }
  }

  function taskChanged(task, previous) {
    if (!task?.client || task.chatOrigin?.experienceAllowed === false || task.deliveryStatus === "cancelled" || !FINAL.has(task.stage)) return;
    if (task.stage !== previous?.stage) {
      if (evidence(task)) syncAll();
    }
  }

  function feedbackFor(taskId, feedback) {
    const task = store.get(taskId);
    if (!task?.client || task.chatOrigin?.experienceAllowed === false || task.deliveryStatus === "cancelled" || !FINAL.has(task.stage)
        || ((task.stage === "completed" || task.stage === "interrupted") && !(task.sessionId && task.turnId))) {
      throw new Error("Feedback needs an exact terminal Agent task with verifiable evidence.");
    }
    if (feedback.verdict && !["accepted", "rejected"].includes(feedback.verdict)) throw new Error("Unknown feedback verdict.");
    if (feedback.cause && !CAUSES.includes(feedback.cause)) throw new Error("Unknown failure cause.");
    if (feedback.taskType && !TASK_TYPES.includes(feedback.taskType)) throw new Error("Unknown task type.");
    if (feedback.verdict === "accepted" && !(task.stage === "completed" && task.result)) {
      throw new Error("A task without a confirmed completed result cannot be marked accepted.");
    }
    store.update(taskId, { experienceFeedback: { ...task.experienceFeedback, ...feedback, at: now(), source: "user_confirmed" } });
    syncAll();
    return evidence(store.get(taskId));
  }

  function saveStrategy(input) {
    const { category, client, taskType, direction, pool } = input;
    const model = clean(input.model, 64);
    if (!STRATEGIES.includes(category) || !TASK_TYPES.includes(taskType) || !["prefer", "avoid", "reference"].includes(direction)
        || (client && !CLIENTS.includes(client)) || (direction !== "reference" && !client) || (pool && !client)) {
      throw new Error("A routing strategy needs a supported task type and an exact Client.");
    }
    const guidance = clean(input.note, 500);
    if (!guidance) throw new Error("Enter the work strategy.");
    const ref = PREFIX + "strategy/" + hash({ category, client, model: norm(model), taskType, pool: pool || "" });
    const prior = cards("all").find(row => row.sourceEventRef === ref);
    const scope = { category, client: client || "any", model: norm(model) || "any", taskType,
      direction, pool: clean(pool, 48) || "any" };
    const entities = Object.entries(scope).map(([key, value]) => `${key}=${value}`);
    const content = `${guidance}\n\n[${Object.values(scope).join(" · ")}] [${ref.split("/").at(-1)}]`;
    const patch = { content, entities, allowRemote: false, category: "experience",
      status: "active", ...(typeof input.pinned === "boolean" ? { pinned: input.pinned } : {}) };
    if (prior) return memory.updateMemory(prior.id, patch, { reason: "experience_strategy_user_confirmed" });
    return memory.remember({ ...patch, layer: "deep", sourceEventRef: ref, subjectKey: ref,
      sourceType: "user_explicit", userExplicit: true, tags: ["work-experience", "work-strategy"], importance: 0.8 });
  }

  function related(candidate, args, snapshot = { groups: cohorts(), cards: cards() }) {
    const type = args.capability || "coding";
    const { groups } = snapshot;
    const refs = [];
    let agentSignal = 0;
    let modelSignal = 0;
    let preference = null;
    for (const card of snapshot.cards) {
      const group = groups.get(card.sourceEventRef);
      if (group) {
        if (group.client !== candidate.client || group.taskType !== type) continue;
        if (group.category === "model" && (norm(candidate.model) !== norm(group.model)
            || (group.effort && norm(candidate.effort) !== norm(group.effort)))) continue;
        if (!["agent", "model"].includes(group.category)) continue;
        const value = metrics(group);
        refs.push({ id: card.id, category: group.category, ...value, source: "exact task outcomes and user-confirmed ratings" });
        if (value.signal && group.category === "model") modelSignal = value.signal;
        if (group.category === "agent") agentSignal = value.signal;
      } else if (card.userExplicit && card.sourceEventRef.startsWith(PREFIX + "strategy/")) {
        const scope = Object.fromEntries(card.entities.filter(entity => entity.includes("=")).map(entity => {
          const separator = entity.indexOf("=");
          return [entity.slice(0, separator), entity.slice(separator + 1)];
        }));
        const { client, model, taskType, direction, pool } = scope;
        if (!model || !pool) continue;
        if (client !== candidate.client || taskType !== type || (model !== "any" && model !== norm(candidate.model))
            || (pool !== "any" && (args.pool ? pool !== args.pool : !candidate.pools?.some(p => p.id === pool && p.state === "available")))) continue;
        if (direction === "prefer" || direction === "avoid") {
          const specificity = Number(model !== "any") + Number(pool !== "any");
          if (!preference || specificity > preference.specificity || (specificity === preference.specificity && card.updatedAt > preference.at)) {
            preference = { id: card.id, direction, specificity, at: card.updatedAt };
          }
        }
      }
    }
    if (preference) refs.unshift({ id: preference.id, category: "strategy", direction: preference.direction,
      source: "user-confirmed scoped strategy" });
    return { score: preference ? (preference.direction === "prefer" ? 1 : -1) * (3 + preference.specificity) : modelSignal * 2 || agentSignal,
      refs: refs.slice(0, 12) };
  }

  function list({ query = "", includeRemoteOnly = false } = {}) {
    const groups = cohorts();
    return cards("all").filter(m => !includeRemoteOnly || m.allowRemote).flatMap(m => {
      const g = groups.get(m.sourceEventRef);
      const item = { id: m.id, status: m.status, pinned: m.pinned, updatedAt: m.updatedAt, source: m.sourceType,
        summary: m.summary || m.content, category: g?.category || (m.userExplicit ? "strategy" : "observation"),
        ...(g ? { ...metrics(g), taskIds: g.samples.slice(0, 8).map(x => x.taskId) } : {}) };
      return !query || item.id === query || norm([item.category, item.summary].join(" ")).includes(norm(query)) ? [item] : [];
    }).slice(0, 25);
  }

  function ranker() {
    const snapshot = { groups: cohorts(), cards: cards() };
    return (candidate, args) => related(candidate, args, snapshot);
  }

  return { evidence, taskChanged, syncAll, feedbackFor, saveStrategy, related, ranker, list, isExperience };
}

module.exports = { createExperienceCore, TASK_TYPES, STRATEGIES, CAUSES };
