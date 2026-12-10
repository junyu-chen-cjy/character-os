"use strict";

const { randomUUID } = require("node:crypto");
const { CAPABILITIES, LIMITS, POLICIES, statusOf } = require("./decision-context");
const { exactTarget } = require("./agent-integration/delegation-handoff");

const str = { type: "string" };
const choice = values => ({ type: "string", enum: values });
const route = {
  client: choice(["codex", "antigravity"]), session_key: str, project: str, model: str, effort: str, pool: str,
  capability: choice(CAPABILITIES), policy: choice(POLICIES),
};
const failure = error => ({ status: "error", error });

function text(input, max, name, required = true) {
  const value = typeof input === "string" ? input.trim() : "";
  if ((required && !value) || value.length > max) throw new Error(name + " must be within " + max + " characters.");
  return value;
}

function createDecisionTools({ context, store, registry, delegate, nudge, getLang, now = Date.now }) {
  const tools = {};
  const zh = () => /^zh/i.test(getLang?.() || "");
  function add(name, description, properties, required, execute, prepareConfirmation, planClosed) {
    tools[name] = {
      name, description, parameters: { type: "object", properties, required, additionalProperties: false },
      execute, ...(prepareConfirmation ? { prepareConfirmation, persistedConfirmation: true, onPlanClosed: planClosed } : {}),
    };
  }
  function outcome(decision) {
    if (decision.sourceTaskId) {
      const source = store.get(decision.sourceTaskId);
      if (source?.handoff?.decisionId !== decision.taskId) return { state: decision.stage };
      if (source?.handoffStatus === "revoked") return { state: "revoked", reason: source.handoffError };
      if (source?.handoffStatus === "paused") return { state: "paused", reason: source.handoffError };
      if (source?.handoffStatus === "unconfirmed") return { state: "paused", reason: "Handoff delivery is uncertain." };
      if (source?.handoffStatus === "failed" && !source.nextTaskId) return { state: "replan_available", reason: source.handoffError };
      if (source?.nextTaskId) return statusOf(store.get(source.nextTaskId));
      if (!source?.handoffStatus && decision.expiresAt <= now()) return { state: "expired", reason: "Continuation authorization expired." };
      if (source?.handoffStatus === "dispatching") return { state: "waiting", reason: "Handoff dispatch claimed; no retry." };
      return { state: source?.stage === "unknown" || source?.stage === "reply_observed" ? "paused" : "waiting",
        reason: source?.stage === "awaiting_approval" ? "Native approval is needed." : "Waiting for the exact completed source report." };
    }
    const executionId = decision.executionTaskId || store.list().find(row => row.decisionId === decision.taskId)?.taskId;
    if (executionId) {
      const task = store.get(executionId);
      if (task?.stage === "completed" && (!task.result || (decision.replyContains && !task.result.includes(decision.replyContains)))) {
        return { state: "replan_available", reason: "The completed report did not meet the approved success condition." };
      }
      return statusOf(task);
    }
    if (decision.stage === "proposed" && decision.approvalExpiresAt <= now()) return { state: "expired" };
    if (decision.stage === "dispatch_claimed") return { state: "paused", reason: "Dispatch outcome is unresolved. No automatic retry." };
    if (decision.stage === "failed") return { state: "replan_available", reason: decision.reason };
    return { state: decision.stage, reason: decision.reason };
  }
  function compact(c) {
    const { client, session, model, effort, modelState, pools, quotaState, exclusions, preferences, status, limits } = c;
    return { client, session, model, effort, modelState, pools, quotaState, exclusions, preferences, status, limits };
  }
  async function routeWithEvidence(args, ctx = {}) {
    const facts = await context.collect(args, { inspectModels: true, characterModel: ctx.characterModel });
    return { facts, routing: context.rank(facts, args, { useExperience: !ctx.chatMemoryDisabled }) };
  }
  function record({ facts, routing, goal, ctx, details = {} }) {
    const createdAt = now();
    return store.append({
      kind: "decision", taskId: randomUUID(), sessionId: ctx.sessionId || "", sentAt: createdAt,
      stage: "proposed", approvalExpiresAt: createdAt + 15 * 60_000, goal: text(goal, 32000, "Goal"),
      policy: routing.policy, selected: routing.selected ? compact(routing.selected) : null,
      candidates: facts.candidates.map(compact), sources: facts.sources, performance: facts.performance,
      taskType: facts.taskType, experienceRefs: routing.experienceRefs || [],
      observedAt: facts.observedAt, constraints: LIMITS, confidence: routing.confidence, ...details,
    });
  }
  function closed(confirmation, reason) {
    const id = confirmation?.decisionChange?.id;
    if (store.get(id)?.stage === "proposed") store.update(id, { stage: "cancelled", reason });
  }
  function replanSource(id) {
    const source = store.get(id);
    if (source?.kind !== "decision" || source.sourceTaskId || outcome(source).state !== "replan_available") {
      throw new Error("Only a verified unsuccessful decision can be replaced. Uncertain deliveries are paused.");
    }
    const rootId = source.rootId || source.taskId;
    const count = store.listDecisions().filter(d => d.rootId === rootId && Number.isFinite(d.approvedAt)).length;
    if (count >= LIMITS.replans) throw new Error("The replan budget is exhausted.");
    if (store.listDecisions().some(d => d.replacesId === id && Number.isFinite(d.approvedAt))) {
      throw new Error("This decision already has an approved replacement.");
    }
    return { replacesId: id, rootId, replanReason: outcome(source).reason };
  }

  add("get_decision_context", "Read bounded real decision context for a task. Includes native session and model evidence, current quota windows, measured telemetry, task stages and user preferences. This does not authorize action.",
    route, [], (args, ctx) => context.collect(args, { inspectModels: true, characterModel: ctx?.characterModel }));

  add("recommend_agent", "Rank exact available desktop executors from native state, model evidence, quota and user preferences. Honor an explicit client/model/effort; return alternatives with reasons if unavailable. This never dispatches.",
    route, [], async (args, ctx) => {
      const { facts, routing } = await routeWithEvidence(args, ctx);
      const saved = record({ facts, routing, goal: ctx.originalRequest || "Executor recommendation", ctx, details: { stage: "recommendation" } });
      const { experienceRefs, ...publicRouting } = routing;
      return { decisionId: saved.taskId, ...publicRouting,
        ...(ctx.isRemoteEndpoint === false ? { experienceRefs } : {}), experienceReferenceCount: experienceRefs.length,
        candidates: facts.candidates.map(compact), performance: facts.performance, observedAt: facts.observedAt };
    });

  async function prepareExact(selected, args, instruction) {
    const prepared = await registry.prepareDelegation({
      client: selected.client, sessionKey: selected.session.key, message: instruction,
      model: args.model || (selected.applyModel ? selected.model : undefined),
      effort: args.effort || (selected.applyModel ? selected.effort : undefined),
    });
    if (prepared?.confirm?.sessionKey !== selected.session.key || prepared.confirm.client !== selected.client) {
      throw new Error(prepared?.error || "The exact selected destination could not be verified.");
    }
    const confirmation = { ...prepared.confirm, ...(args.pool ? { quotaPool: args.pool } : {}) };
    return { target: exactTarget(confirmation), card: confirmation };
  }

  function preview({ goal, selected, instruction, success, replyContains, dependency, dataScope, handoff, experienceRefs }) {
    const actor = [selected.client, selected.model, selected.effort, selected.session.key].filter(Boolean).join(" · ");
    const observed = [selected.session.status, selected.quotaState, selected.modelState].join(" · ");
    return [
      goal,
      dependency ? (zh() ? "前置任务 " : "Prerequisite ") + dependency : "",
      actor,
      instruction,
      (zh() ? "成功条件 " : "Success condition ") + success,
      replyContains ? (zh() ? (handoff ? "原任务报告必须包含 " : "本次报告必须包含 ")
        : (handoff ? "Source report must contain " : "Report must contain ")) + JSON.stringify(replyContains) : "",
      (zh() ? "数据范围 " : "Data scope ") + dataScope,
      (zh() ? "依据 " : "Observed evidence ") + observed,
      experienceRefs?.length ? (zh() ? "本地经验依据 " : "Local experience evidence ") +
        experienceRefs.map(ref => ref.id).join(" · ") : "",
      zh() ? "最多一次投递 · 授权 30 分钟 · 后台模型请求 0 次 · 失败或未知时暂停"
        : "One dispatch maximum · 30-minute authorization · zero background model requests · pause on failure or uncertainty",
      handoff ? (zh() ? "仅在前置回合明确完成后投递。" : "Dispatch only after verified prerequisite completion.") : "",
    ].filter(Boolean).join("\n\n");
  }

  add("prepare_decision_plan", "Prepare an executable, one-dispatch plan for the current goal. Use when the user asks you to act but leaves the executor choice to you, or explicitly asks for an approved replan. Set a project or exact session when required. Never call for a recommendation-only request.",
    { ...route, instruction: str, success_condition: str, reply_contains: str, replaces_decision_id: str },
    ["instruction", "success_condition"], async (_args, ctx) => {
      const data = ctx.confirmation?.decisionChange;
      const decision = store.get(data?.id);
      if (ctx.confirmation?.action !== "decision_plan" || decision?.stage !== "proposed" || decision.approvalExpiresAt <= now() || decision.sessionId !== ctx.chatOrigin?.sessionId) {
        return failure("This decision has no valid approval.");
      }
      ctx.signal?.throwIfAborted();
      if (store.runtimeSettings().globalPaused) return failure("Runtime is paused. Resume before approving a decision dispatch.");
      if (decision.replacesId) replanSource(decision.replacesId);
      store.update(decision.taskId, { stage: "dispatch_claimed", approvedAt: now(), expiresAt: now() + LIMITS.authorizationMinutes * 60000, planId: ctx.chatOrigin.planId });
      try {
        const result = await delegate({}, { ...ctx, decisionId: decision.taskId, confirmation: data.nativeConfirmation });
        const ambiguous = result.stage === "unconfirmed";
        store.update(decision.taskId, { stage: ambiguous ? "unknown" : result.status === "ok" ? "submitted" : "failed",
          executionTaskId: result.taskId || null, reason: result.error || "" });
        return { ...result, decisionId: decision.taskId, message: result.status === "ok"
          ? (zh() ? "已按批准的计划投递。实际回复将回到本聊天。" : "Submitted using the approved plan. Observed replies will appear here.") : undefined };
      } catch {
        store.update(decision.taskId, { stage: "unknown", reason: "Dispatch could not be verified. No automatic retry." });
        return failure("Dispatch could not be verified. No automatic retry.");
      }
    }, async (args, ctx) => {
      try {
        const instruction = text(args.instruction, 8000, "Instruction");
        const success = text(args.success_condition, 500, "Success condition");
        const replyContains = text(args.reply_contains, 120, "Reply marker", false);
        const link = args.replaces_decision_id ? replanSource(args.replaces_decision_id) : {};
        const { facts, routing } = await routeWithEvidence(args, ctx);
        if (!routing.selected) return { ...failure("No eligible exact target. Check live exclusions or ask the user."), candidates: facts.candidates.map(compact) };
        const { card } = await prepareExact(routing.selected, args, instruction);
        const decision = record({ facts, routing, goal: ctx.originalRequest, ctx, details: {
          ...link, instruction, success, replyContains, authorization: "pending",
          steps: [{ target: routing.selected.session.key, dependsOn: null, permission: "one confirmed native message" }],
        } });
        return { confirm: { action: "decision_plan", client: card.client, sessionTitle: card.sessionTitle, cwd: card.cwd,
          message: preview({ goal: decision.goal, selected: routing.selected, instruction, success, replyContains,
            dataScope: zh() ? "只发送上面这段指令" : "Only the instruction shown above", experienceRefs: decision.experienceRefs }),
          decisionChange: { id: decision.taskId, nativeConfirmation: card } } };
      } catch (e) { return failure(e.message); }
    }, closed);

  add("prepare_agent_followup", "Attach one approved continuation to an already submitted exact task ID. Does not resend that task. Require native completion and a real report. Share the source reply only when explicitly authorized.",
    { ...route, source_task_id: str, instruction: str, success_condition: str,
      reply_contains: { ...str, description: "Optional literal the USER explicitly wants the already submitted SOURCE task reply to contain. Omit when unspecified. Never put a marker for the new continuation here." },
      include_reply: { type: "boolean" } }, ["source_task_id", "instruction", "success_condition"],
    async (_args, ctx) => {
      const data = ctx.confirmation?.decisionChange;
      const decision = store.get(data?.id);
      if (ctx.confirmation?.action !== "decision_followup" || decision?.stage !== "proposed"
          || decision.approvalExpiresAt <= now() || decision.sessionId !== ctx.chatOrigin?.sessionId) return failure("This follow-up has no valid approval.");
      ctx.signal?.throwIfAborted();
      const expiresAt = now() + LIMITS.authorizationMinutes * 60000;
      const handoff = { target: data.target, instruction: decision.instruction, shareReply: decision.shareReply,
        replyContains: decision.replyContains, decisionId: decision.taskId, chatOrigin: ctx.chatOrigin };
      if (!store.attachHandoff(decision.sourceTaskId, handoff, expiresAt)) return failure("The exact source task changed or already has a continuation.");
      store.update(decision.taskId, { stage: "armed", approvedAt: now(), planId: ctx.chatOrigin.planId, expiresAt });
      nudge();
      return { status: "ok", decisionId: decision.taskId, message: zh()
        ? "已授权接续。将等待原任务明确完成并核实本次实际回复。" : "Continuation authorized. Waiting for verified completion and the exact source reply." };
    }, async (args, ctx) => {
      try {
        const parent = store.get(args.source_task_id);
        const replaceRevoked = parent?.handoff?.decisionId && parent.handoffStatus === "revoked" && !parent.nextTaskId;
        if (!parent?.client || parent.kind || (parent.handoff && !replaceRevoked) || parent.supervisionStoppedAt != null || parent.watchPaused
            || ["failed", "interrupted", "quota_exhausted", "dispatching", "locating"].includes(parent.stage)) {
          return failure("Select an existing supervised task with no continuation and a verifiable source.");
        }
        const instruction = text(args.instruction, 6500, "Instruction");
        const success = text(args.success_condition, 500, "Success condition");
        const replyContains = text(args.reply_contains, 120, "Reply marker", false);
        const { facts, routing } = await routeWithEvidence(args, ctx);
        if (!routing.selected || routing.selected.session.key === parent.sessionKey) {
          return failure("Choose a different exact available destination for the continuation.");
        }
        const { target, card } = await prepareExact(routing.selected, args, instruction);
        const shareReply = args.include_reply === true;
        const recorded = record({ facts, routing, goal: ctx.originalRequest, ctx, details: {
          sourceTaskId: parent.taskId, instruction, success, replyContains, shareReply,
          steps: [{ target: routing.selected.session.key, dependsOn: parent.taskId, permission: "one confirmed continuation" }],
        } });
        return { confirm: { action: "decision_followup", client: card.client, sessionTitle: card.sessionTitle, cwd: card.cwd,
          message: preview({ goal: recorded.goal, selected: routing.selected, instruction, success, replyContains, dependency: parent.taskId,
            dataScope: shareReply ? (zh() ? "以上指令和原任务的实际回复" : "Instruction and the exact source reply")
              : (zh() ? "只发送以上指令" : "Only the instruction shown above"), handoff: true, experienceRefs: recorded.experienceRefs }),
          decisionChange: { id: recorded.taskId, target, sourceTaskId: parent.taskId, instruction, shareReply, replyContains } } };
      } catch (e) { return failure(e.message); }
    }, closed);

  add("revoke_decision_authorization", "Revoke an approved continuation before it is claimed for dispatch. Requires confirmation and the exact decision ID.",
    { decision_id: str }, ["decision_id"], (_a, ctx) => {
      const id = ctx.confirmation?.decisionChange?.id;
      const decision = store.get(id);
      if (ctx.confirmation?.action !== "decision_revoke" || !store.revokeHandoff(decision?.sourceTaskId, id)) {
        return failure("The continuation could not be revoked. Check whether it was already claimed.");
      }
      store.update(id, { stage: "revoked", reason: "User revoked authorization." });
      return { status: "ok", message: zh() ? "接续授权已撤销。" : "Continuation authorization revoked." };
    }, async args => {
      const d = store.get(args.decision_id);
      const parent = store.get(d?.sourceTaskId);
      if (parent?.handoff?.decisionId !== d?.taskId || !parent || parent.nextTaskId || (parent.handoffStatus && parent.handoffStatus !== "paused")) return failure("No unclaimed continuation for this decision.");
      return { confirm: { action: "decision_revoke", message: (zh() ? "撤销接续 " : "Revoke continuation ") + d.taskId,
        decisionChange: { id: d.taskId } } };
    });

  add("list_decisions", "Explain selection, sources, modeled constraints, and execution outcome. Query an exact decision ID or the recent decisions in this chat. No raw client replies or reasoning traces.",
    { decision_id: str }, [], (args, ctx) => ({ decisions: store.listDecisions()
      .filter(d => args.decision_id ? d.taskId === args.decision_id : d.sessionId === ctx.sessionId)
      .slice(0, args.decision_id ? 1 : 4).map(d => ({
        id: d.taskId, goal: d.goal, policy: d.policy, observedAt: d.observedAt, selected: d.selected, candidates: d.candidates,
        sources: d.sources, performance: d.performance, confidence: d.confidence, steps: d.steps,
        experienceReferenceCount: d.experienceRefs?.length || 0,
        ...(ctx.isRemoteEndpoint === false && !ctx.chatMemoryDisabled ? { experienceRefs: d.experienceRefs || [] } : {}),
        authorization: d.stage === "armed" || d.planId ? { planId: d.planId, expiresAt: d.expiresAt || null } : "not approved",
        execution: outcome(d), sourceTaskId: d.sourceTaskId, executionTaskId: d.executionTaskId, replanReason: d.replanReason,
      })) }));

  add("set_decision_preference", "Record or clear an explicit user-stated model capability preference. User preference is not observed verification.",
    { client: route.client, model: str, capability: choice([...CAPABILITIES, "low_cost"]), remove: { type: "boolean" } },
    ["client", "capability"], (_a, ctx) => {
      if (ctx.confirmation?.action !== "decision_preference") return failure("Preference approval required.");
      const pref = ctx.confirmation.decisionPreference;
      const current = store.runtimeSettings().decisionPreferences || [];
      const prefs = current.filter(p => p.client !== pref.client || p.model !== pref.model || p.capability !== pref.capability);
      if (!pref.remove && prefs.length >= 32) return failure("Preference limit reached.");
      store.runtimeSettings({ decisionPreferences: pref.remove ? prefs : [...prefs, {
        client: pref.client, model: pref.model, capability: pref.capability, source: "user",
      }] });
      return { status: "ok", message: zh() ? "模型偏好已更新。" : "Model preference updated." };
    }, async args => {
      if (!["codex", "antigravity"].includes(args.client) || ![...CAPABILITIES, "low_cost"].includes(args.capability)) {
        return failure("Choose a supported client and capability.");
      }
      const model = text(args.model, 120, "Model", false);
      return { confirm: { action: "decision_preference", message: [args.remove ? "Remove preference" : "Save preference",
        args.client, model, args.capability].filter(Boolean).join(" · "),
      decisionPreference: { client: args.client, model, capability: args.capability, remove: args.remove === true } } };
    });

  return tools;
}

module.exports = { createDecisionTools };
