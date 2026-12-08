"use strict";

const { randomUUID } = require("node:crypto");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { CAPABILITIES, POLICIES } = require("../decision-context");
const { digest, exactTarget, goalApprovalMatches, quoteReport } = require("./dispatch-authorization");
const { declaredOutputs, sameProject, verifyOutputs } = require("./task-deliverables");
const { scopePaths, observeProject, withinProjectScope, sameEvidence, parseReview, verifyFindings } = require("./goal-evidence");

const MINUTE = 60_000;
const activeStages = new Set(["waiting", "running"]);
const retryable = new Set(["failed", "quota_exhausted", "interrupted"]);
const preflight = new Set(["session_unavailable", "quota_exhausted", "model_unavailable", "model_not_verified",
  "quota_pool_unverified", "needs_accessibility", "accessibility_unavailable", "project_in_use"]);
const denial = error => ({ status: "error", error });

function createAutonomousGoals({ store, registry, context, nudge, getLang, now = Date.now,
  observe = observeProject, checkFindings = verifyFindings }) {
  const active = new Map();
  const zh = () => /^zh/i.test(getLang?.() || "");
  const say = (chinese, english) => zh() ? chinese : english;
  function valid(goal) {
    return goal && activeStages.has(goal.stage) && goal.deadline > now() && !store.runtimeSettings().globalPaused
      && goalApprovalMatches(store.getApproval(goal.chatOrigin?.planId), goal.chatOrigin, goal.scope, now());
  }

  async function prepare(args, ctx) {
    if (ctx.isTemporary || !ctx.autonomousRequested) return denial("An autonomous goal needs an explicit execution request in a persistent chat.");
    const goal = String(ctx.originalRequest || "").trim();
    const project = String(args.project || "").trim().replace(/^~(?=\/)/, os.homedir());
    const success = String(args.success || "").trim();
    if (!goal || goal.length > 2000 || !project || !success || success.length > 500) return denial("Specify a bounded goal, an exact project, and observable success criteria.");
    const writePaths = scopePaths(args.write_paths || []);
    const verifyPaths = scopePaths(args.verify_paths || writePaths);
    if (writePaths.some(name => !verifyPaths.includes(name))) return denial("Each writable file must be included in the review paths.");
    const shareReport = args.share_report === true;
    if (!verifyPaths.length && !shareReport) return denial("A reply-only goal needs approval to share its actual report with its reviewer.");
    const dispatches = args.max_delegations ?? 4;
    const minutes = args.max_minutes ?? 15;
    const reworks = args.max_reworks ?? (writePaths.length && dispatches >= 4 ? 1 : 0);
    if (!Number.isInteger(dispatches) || dispatches < 2 || dispatches > 6 || !Number.isInteger(minutes) || minutes < 1 || minutes > 30
        || !Number.isInteger(reworks) || reworks < 0 || reworks > 2 || reworks * 2 + 2 > dispatches) {
      return denial("Choose 2–6 dispatches, 1–30 minutes and enough dispatches for every requested rework and recheck.");
    }
    const capability = CAPABILITIES.includes(args.capability) ? args.capability : "coding";
    const policy = POLICIES.includes(args.policy) ? args.policy : "balanced";
    const facts = await context.collect({ project, capability }, { inspectModels: true });
    const matches = facts.candidates.filter(c => c.session?.cwd && (!args.client || c.client === args.client)
      && (!args.session_key || c.session.key === args.session_key))
      .filter(c => !c.exclusions.some(reason => !["session_busy", "quota_exhausted"].includes(reason)));
    if (!matches.length) return denial("No exact desktop conversation in that project could be verified.");
    const cwd = await fs.realpath(matches[0].session.cwd);
    if ((path.isAbsolute(project) && !sameProject(project, cwd)) || matches.some(c => !sameProject(c.session.cwd, cwd))) {
      return denial("Choose the exact local project path to disambiguate the authorized workspace.");
    }
    const targets = [];
    for (const c of matches) {
      ctx.signal?.throwIfAborted();
      const previous = store.list().find(row => row.sessionKey === c.session.key && row.turnId && ["completed", "reply_observed"].includes(row.stage));
      const observed = previous && store.get(previous.taskId)?.observedExecution;
      const normalize = value => String(value || "").toLowerCase().replace(/[- ](?:low|medium|high|xhigh)$/, "").replace(/[^a-z0-9]/g, "");
      const catalog = c.models || [];
      const matching = observed?.model && catalog.find(entry => [entry.id, entry.name].some(label => label && normalize(label) === normalize(observed.model)));
      const fallback = matching || catalog[0];
      const model = args.model || c.model || fallback?.id || fallback?.name;
      const effort = args.effort || c.effort || (matching ? observed.effort : undefined) || fallback?.efforts?.[0];
      if (!model) continue;
      const preview = await registry.prepareDelegation({ client: c.client, sessionKey: c.session.key,
        model, effort, project: cwd, message: goal }, { future: true });
      if (preview.confirm?.sessionKey && preview.confirm.cwd && sameProject(preview.confirm.cwd, cwd)) {
        targets.push({ ...exactTarget(preview.confirm), verifiedModel: model });
      }
    }
    if (!targets.length) return denial("No exact conversation and model could be included in the approved scope.");
    await observe(cwd, verifyPaths);
    const openablePaths = verifyPaths.filter(name => {
      try { return declaredOutputs([name]).length > 0; } catch { return false; }
    });
    const scope = { cwd, goal, success, writePaths, verifyPaths, openablePaths, targets, capability, policy, shareReport,
      wakeCodex: args.wake_codex !== false && targets.some(target => target.client === "codex"),
      publicNetwork: args.public_network === true && /联网|公开|官方来源|\b(?:web|online|public sources)\b/i.test(goal),
      memoryAllowed: !ctx.chatMemoryDisabled,
      budget: { dispatches, reworks, reroutes: Math.min(2, Math.max(0, dispatches - 2)), minutes,
        modelRequests: 0, modelTokens: 0 } };
    const lines = zh() ? [
      `目标  ${goal}`, `项目  ${cwd}`, `成功条件  ${success}`,
      `允许写入  ${writePaths.join("、") || "仅只读"}`, `核验文件  ${verifyPaths.join("、") || "实际报告"}`,
      scope.publicNetwork ? "允许只读查询公开网页。禁止部署、推送、安装及外部发布。" : "不授权联网、部署、推送、安装或外部发布。",
      `上下文  ${shareReport ? "允许在获准会话间共享实际报告，不含已识别的密钥" : "仅传指令、文件名和已核实的简短问题，不共享完整报告或原文摘录"}`,
      `最多 ${dispatches} 次委托、${reworks} 次返工、${minutes} 分钟。核验通过、证据不足或触及预算时停止。`,
      scope.wakeCodex && "允许尝试唤起准确的 Codex 会话。",
    ] : [
      goal, cwd, `Success: ${success}`, `Writable files: ${writePaths.join(", ") || "read-only"}`,
      `Review: ${verifyPaths.join(", ") || "actual report"}`, scope.publicNetwork ? "Public web research is allowed. No other external side effects." : "No network access or external side effects.",
      shareReport ? "Share bounded actual reports among the approved sessions." : "Share instructions, filenames and verified findings only. No report or file excerpts.",
      `Up to ${dispatches} deliveries, ${reworks} reworks and ${minutes} minutes. Stop at verified success, insufficient evidence, or budget.`,
      scope.wakeCodex && "May wake the exact Codex conversation.",
    ];
    return { confirm: { action: "autonomous_goal", cwd, goalScope: scope,
      message: [...lines.filter(Boolean), ...targets.map(t => [t.client, t.expectedTarget.title || t.sessionKey,
        t.selection.model, t.selection.effort].filter(Boolean).join(" · "))].join("\n") } };
  }

  async function start(_args, ctx) {
    const { confirmation: card, chatOrigin } = ctx;
    if (card?.action !== "autonomous_goal" || !goalApprovalMatches(store.getApproval(chatOrigin?.planId), chatOrigin, card.goalScope, now())) {
      return denial("The autonomous goal has no current approval.");
    }
    const taskId = `goal:${chatOrigin.planId}`;
    if (store.get(taskId)) return denial("This goal was already created.");
    const scope = card.goalScope;
    const baseline = await observe(scope.cwd, scope.verifyPaths);
    ctx.signal?.throwIfAborted();
    if (store.get(taskId)) return denial("This goal was already created.");
    const at = now();
    const approval = store.getApproval(chatOrigin.planId);
    if (!goalApprovalMatches(approval, chatOrigin, scope, at)) return denial("The goal scope expired.");
    store.append({ kind: "goal", taskId, chatOrigin, scope, baseline, sentAt: at,
      title: scope.goal.slice(0, 100), cwd: scope.cwd, deadline: Math.min(approval.expiresAt, at + scope.budget.minutes * MINUTE),
      stage: "waiting", purpose: "work", result: "", dispatchCount: 0, reworks: 0, reroutes: 0, nextNumber: 1,
      steps: [], unavailable: [] });
    nudge();
    return { status: "ok", taskId, message: say("已授权后台协调。真实结果会回到此聊天。", "Background coordination approved. Observed results will return to this chat.") };
  }

  function finish(goal, stage, error = "", fields = {}) {
    store.update(goal.taskId, { stage, error, endedAt: now(), ...fields });
  }

  function control(goalId, command) {
    const goal = store.get(goalId);
    if (goal?.kind !== "goal" || (!activeStages.has(goal.stage) && !(goal.stage === "paused" && ["cancel", "revoke"].includes(command)))) return false;
    const stages = { pause: "paused", cancel: "cancelled", revoke: "revoked" };
    if (!Object.hasOwn(stages, command)) return false;
    finish(goal, stages[command], say("协调已按用户要求停止追加投递。外部任务状态独立记录。", "Further deliveries stopped on request. External task state is tracked separately."));
    active.get(goalId)?.abort();
    return true;
  }

  function outcomeStep(action, task, evidence) {
    return { number: action.number, purpose: action.purpose, client: action.target.client,
      sessionKey: action.target.sessionKey, model: task?.observedExecution?.model || action.target.selection.model,
      taskId: task?.taskId || null, stage: task?.stage || "not_submitted", turnId: task?.turnId || null,
      evidence, usage: task?.observedExecution?.usage || null };
  }

  function reroute(goal, action, task, reason) {
    const steps = [...goal.steps, outcomeStep(action, task, "unsuccessful")];
    if (goal.reroutes >= goal.scope.budget.reroutes || goal.nextNumber > goal.scope.budget.dispatches) {
      finish(goal, "blocked", reason, { steps });
      return;
    }
    store.update(goal.taskId, { action: null, steps, reroutes: goal.reroutes + 1,
      unavailable: [...new Set([...goal.unavailable, action.target.sessionKey])], lastAdjustment: reason });
  }

  async function choose(goal, signal) {
    const { scope, purpose } = goal;
    if (goal.nextNumber > scope.budget.dispatches) return finish(goal, "blocked", "The approved delivery budget was reached.");
    const facts = await context.collect({ project: scope.cwd, capability: purpose === "review" ? "review" : scope.capability });
    if (signal.aborted || !valid(store.get(goal.taskId))) return;
    const candidates = facts.candidates.flatMap(candidate => {
      const target = scope.targets.find(item => item.sessionKey === candidate.session?.key && !goal.unavailable.includes(item.sessionKey));
      if (!target || candidate.exclusions.some(reason => reason !== "session_busy")
          || (purpose !== "review" && scope.writePaths.length && target.client !== "codex")
          || !sameProject(candidate.session.cwd, scope.cwd)) return [];
      return [{ ...candidate, target, model: target.selection.model, effort: target.selection.effort,
        models: [], catalogCanSelect: false, exclusions: [] }];
    });
    const prior = store.get(goal.workTaskId);
    const other = candidates.filter(item => item.session.key !== prior?.sessionKey);
    const ranked = context.rank({ ...facts, candidates: purpose === "review" && other.length ? other : candidates },
      { policy: scope.policy, capability: purpose === "review" ? "review" : scope.capability }, { useExperience: scope.memoryAllowed });
    const selected = ranked.selected;
    if (!selected) return finish(goal, "blocked", "No approved conversation and model is available within the current quota and project.");
    const access = purpose !== "review" && scope.writePaths.length ? "write" : "read_only";
    const challenge = purpose === "review" ? randomUUID() : "";
    const work = [
      purpose === "review" ? "Your only role is the read-only verification described below." : `Approved user goal: ${scope.goal}`,
      `Verified project: ${scope.cwd}`, `Acceptance criteria (review the artifact itself): ${scope.success}`,
      access === "write" ? `Only these paths may be changed: ${JSON.stringify(scope.writePaths)}.` : "Inspect without changing any files.",
      scope.publicNetwork ? "Public read-only web research is allowed." : "No network access.",
      "Do not commit, push, deploy, install, publish, access secrets, modify other files or work outside this project. Keep native approvals enabled.",
    ];
    if (purpose === "work") work.push("Perform only necessary artifact changes. Keep request identifiers and final-report formatting in the report unless the user explicitly asks for them in a file. Return a short report with actual evidence and mention any omitted checks.");
    if (purpose === "revise") work.push("Address only relevant findings in approved files. Return a short report with actual results.");
    if (purpose === "review") work.push(
      "Verify the listed artifact on its own. Prior task files, progress or chat reports, approval markers, and bookkeeping are outside review unless explicitly listed as deliverables. Do not turn a request identifier or final-chat formatting into an artifact requirement.",
      `Locally verified files: ${JSON.stringify(scope.verifyPaths.map(name => ({ path: name, bytes: goal.reviewBaseline.files[name]?.size })))}.`,
      "Use the available local read tools to open each listed file and any relevant supporting files in this project before judging it. You may read files and inspect Git status. Do not edit files or run project scripts. For a report, assess its actual content and verify public sources only when allowed.",
      `After inspecting, return only valid JSON with check "${challenge}", verdict "pass", "issues", or "blocked", checked (the paths inspected from ${JSON.stringify(scope.verifyPaths)}), and findings (up to four { "path": "<one checked path>", "excerpt": "<exact literal text showing the problem in that path>", "issue": "<specific factual problem>" } objects). Use [] for a pass. Use blocked and a short reason if a required check cannot run or the finding cannot be grounded in the listed artifact.`);
    let message = work.join("\n");
    if (purpose === "review" && scope.shareReport) message = quoteReport(message, prior?.result);
    if (purpose === "revise") message = quoteReport(message, JSON.stringify(goal.findings.map(({ path, issue }) => ({ path, issue }))));
    if (!message || message.length > 8000) return finish(goal, "blocked", "The report cannot be transferred within the approved scope.");
    if (signal.aborted || !valid(store.get(goal.taskId))) return;
    store.update(goal.taskId, { stage: "running", currentClient: selected.client, currentModel: selected.model,
      nextNumber: goal.nextNumber + 1, action: { number: goal.nextNumber, purpose, target: selected.target, access, challenge,
        message, messageHash: digest(message), taskId: null, selectedAt: now() },
      selection: { policy: ranked.policy, confidence: ranked.confidence, facts: ranked.facts, experienceRefs: ranked.experienceRefs } });
  }

  async function evaluate(goal, task, signal) {
    const { scope, action } = goal;
    if (!task) return finish(goal, "blocked", "The claimed delegation is missing. No automatic retry.");
    if (task.stage === "unconfirmed") return finish(goal, "blocked", "Delivery acknowledgement is uncertain. Inspect the exact conversation.");
    if (task.stage === "cancelled") return finish(goal, "blocked", "The external delivery stopped before submission.");
    if (retryable.has(task.stage)) return reroute(goal, action, task, task.error || `Native task ${task.stage}.`);
    const replyOnlyReview = task.client === "antigravity" && task.stage === "reply_observed" && action.purpose === "review"
      && action.access === "read_only" && task.turnId && task.result;
    if (task.stage !== "completed" && !replyOnlyReview) {
      if (task.stage === "awaiting_approval") store.update(goal.taskId, { waitingReason: "Native approval is required." });
      if (task.stage === "reply_observed") finish(goal, "blocked", "The worker replied without a trustworthy native completion signal.");
      return;
    }
    if (!task.turnId || !task.result) return finish(goal, "blocked", "The corresponding native report is unavailable.");
    const current = await observe(scope.cwd, scope.verifyPaths);
    if (signal.aborted || !valid(store.get(goal.taskId))) return;
    if (!withinProjectScope(goal.baseline, current, scope.writePaths)
        || (action.purpose === "review" && !withinProjectScope(goal.reviewBaseline, current, []))) {
      return finish(goal, "blocked", "Git checkpoint or working-tree changes exceed the approved scope, or files changed during review.");
    }
    const missing = scope.verifyPaths.filter(name => current.files[name]?.state !== "file" || !current.files[name].size);
    if (action.purpose !== "review") {
      if (missing.length) return reroute(goal, action, task, "Required project files are missing or empty: " + missing.join(", "));
      return store.update(goal.taskId, { purpose: "review", action: null, reviewBaseline: current, workTaskId: task.taskId,
        waitingReason: "", steps: [...goal.steps, outcomeStep(action, task, "native_report_and_local_files")] });
    }
    const review = parseReview(task.result, action, scope.verifyPaths);
    const steps = [...goal.steps, outcomeStep(action, task, review ? `review_${review.verdict}` : "unverified_review")];
    if (!review || missing.length) {
      return finish(goal, "blocked", "Independent review evidence is incomplete or could not be correlated.", { steps });
    }
    if (review.verdict === "blocked") {
      const reason = review.reason || "The reviewer reported it could not verify the deliverable.";
      if (scope.targets.some(target => target.sessionKey !== action.target.sessionKey && !goal.unavailable.includes(target.sessionKey))) {
        return reroute(goal, action, task, reason);
      }
      return finish(goal, "blocked", reason, { steps });
    }
    if (review.verdict === "issues") {
      if (replyOnlyReview || !scope.writePaths.length || review.findings.some(item => !scope.writePaths.includes(item.path))
          || goal.reworks >= scope.budget.reworks || goal.nextNumber + 1 > scope.budget.dispatches) {
        return finish(goal, "blocked", replyOnlyReview
          ? "Review found issues, but the reviewer's native turn may still be running. Further writes need a decision."
          : "Review found issues outside the remainder of the approved rework scope or budget.", { steps, findings: review.findings });
      }
      const verified = await checkFindings(scope.cwd, review.findings, current.files);
      if (signal.aborted || !valid(store.get(goal.taskId))) return;
      if (!verified) return finish(goal, "blocked", "The review did not provide verifiable evidence in the writable files. No rework was sent.",
        { steps, findings: review.findings });
      return store.update(goal.taskId, { purpose: "revise", action: null, findings: review.findings, steps,
        reworks: goal.reworks + 1, waitingReason: "" });
    }
    const artifacts = await verifyOutputs(scope.cwd, scope.openablePaths);
    if (signal.aborted || !valid(store.get(goal.taskId))) return;
    const changed = scope.verifyPaths.filter(name => !sameEvidence(goal.baseline.files[name], current.files[name]));
    const separate = task.sessionKey !== store.get(goal.workTaskId)?.sessionKey;
    const result = [
      say("目标已通过核验。", "Goal verified."),
      say(`工作与复核共 ${goal.dispatchCount} 次投递，返工 ${goal.reworks} 次。`, `${goal.dispatchCount} deliveries and ${goal.reworks} reworks.`),
      changed.length ? say("已变更 " + changed.join("、"), "Changed " + changed.join(", ")) : say("未观察到已核验文件变更。", "No verified file changes observed."),
      separate ? say("已取得独立会话的检查报告。", "A separate session provided the review.") : say("同一会话完成第二遍核对。", "The same session provided a second pass."),
      replyOnlyReview ? say("复核交付已取得，Antigravity 整轮终态仍未知。", "Review delivered; Antigravity native completion remains unknown.") : "",
    ].filter(Boolean).join("\n");
    finish(goal, "completed", "", { result, steps, artifacts, outputs: scope.openablePaths, reviewTaskId: task.taskId, changedPaths: changed });
  }

  async function advanceGoal(initial, signal) {
    let goal = store.get(initial.taskId);
    if (!valid(goal)) {
      if (!signal.aborted && activeStages.has(goal?.stage) && !store.runtimeSettings().globalPaused) finish(goal, "blocked", "The approved time or authorization has expired.");
      return;
    }
    if (goal.action?.taskId) return evaluate(goal, store.get(goal.action.taskId), signal);
    if (!goal.action) await choose(goal, signal);
    goal = store.get(goal.taskId);
    if (signal.aborted || !valid(goal) || !goal.action) return;
    const current = await observe(goal.scope.cwd, goal.scope.verifyPaths);
    if (signal.aborted || !valid(store.get(goal.taskId))) return;
    if (!withinProjectScope(goal.baseline, current, goal.scope.writePaths)
        || (goal.action.purpose === "review" && !withinProjectScope(goal.reviewBaseline, current, []))) {
      return finish(goal, "blocked", "The workspace changed outside the approved scope before dispatch.");
    }
    const action = goal.action;
    const outcome = await registry.delegateMessage({ ...action.target, message: action.message, originalRequest: goal.scope.goal,
      wakeCodex: goal.scope.wakeCodex, signal,
      taskDetails: { goalId: goal.taskId, goalStep: action.number, access: action.access, chatOrigin: goal.chatOrigin } });
    const latest = store.get(goal.taskId);
    if (signal.aborted || !valid(latest)) return;
    if (!latest.action?.taskId) {
      if (preflight.has(outcome.deliveryStatus)) reroute(latest, action, null, outcome.error || outcome.deliveryStatus);
      else finish(latest, "blocked", outcome.error || "Delivery was not claimed. Inspect the native session before continuing.");
    }
  }

  function drive({ signal } = {}) {
    const at = now();
    const goals = store.listGoals().filter(goal => activeStages.has(goal.stage));
    const projects = [];
    for (const goal of goals) {
      if (signal?.aborted || store.runtimeSettings().globalPaused) break;
      if (projects.some(project => sameProject(project, goal.cwd))) continue;
      projects.push(goal.cwd);
      if (active.size >= 2 || active.has(goal.taskId)) continue;
      const child = goal.action?.taskId && store.get(goal.action.taskId);
      const stillWaiting = goal.deadline > at && child && !["completed", "reply_observed", "unconfirmed", "cancelled", ...retryable].includes(child.stage)
        && (child.stage !== "awaiting_approval" || goal.waitingReason);
      if (stillWaiting) continue;
      const controller = new AbortController();
      const timeout = AbortSignal.timeout(Math.min(75_000, Math.max(1, goal.deadline - at)));
      const scoped = AbortSignal.any([controller.signal, timeout, ...(signal ? [signal] : [])]);
      active.set(goal.taskId, controller);
      void advanceGoal(goal, scoped).catch(() => {
        const current = store.get(goal.taskId);
        if (!signal?.aborted && !controller.signal.aborted && activeStages.has(current?.stage)) {
          finish(current, "blocked", "Project verification or dispatch failed. Inspect the recorded task before continuing.");
        }
      }).finally(() => {
        active.delete(goal.taskId);
        nudge();
      });
    }
    return Math.min(Infinity, ...goals.filter(goal => goal.deadline > at).map(goal => goal.deadline));
  }
  const ownGoals = sessionId => store.listGoals().filter(goal => goal.chatOrigin?.sessionId === sessionId);
  const str = { type: "string" };
  const array = { type: "array", items: str, maxItems: 8 };
  const int = { type: "integer" };
  const tool = (name, description, properties, required, execute, prepareConfirmation) => ({
    name, description, parameters: { type: "object", properties, required, additionalProperties: false }, execute,
    ...(prepareConfirmation ? { prepareConfirmation, persistedConfirmation: true } : {}),
  });
  const startTool = tool("prepare_autonomous_goal",
    "Create one approval for a bounded goal, then let the background coordinator perform, verify, and conditionally rework. Use the exact project path, smallest necessary writable paths, and observable success criteria. Do not choose a client or model unless the user did.",
    { project: str, success: str, write_paths: array, verify_paths: array, client: str, session_key: str, model: str, effort: str,
      capability: str, policy: str, public_network: { type: "boolean" }, share_report: { type: "boolean" },
      wake_codex: { type: "boolean" }, max_delegations: int, max_minutes: int, max_reworks: int },
    ["project", "success"], start, async (args, ctx) => {
      try { return await prepare(args, ctx); } catch (error) { return denial(error.message || "The goal scope could not be verified."); }
    });
  const listTool = tool("list_autonomous_goals", "Read autonomous goals in this chat, including observed progress and restrictions.",
    {}, [], (_args, ctx) => ({ goals: ownGoals(ctx.sessionId).slice(-8).map(goal => {
      const current = goal.action?.taskId && store.get(goal.action.taskId);
      return {
      id: goal.taskId, title: goal.title, stage: goal.stage, client: goal.currentClient, model: goal.currentModel,
      step: goal.purpose, dispatches: goal.dispatchCount, reworks: goal.reworks, reroutes: goal.reroutes, deadline: goal.deadline,
      steps: goal.steps, result: goal.result, reason: goal.error || goal.waitingReason,
      ...(current ? { current: { taskId: current.taskId, stage: current.stage, wake: current.wake, native: current.nativeEvidence } } : {}),
    }; }) }));
  const controlTool = tool("control_autonomous_goal", "Pause, cancel, or revoke further authorized deliveries for one explicit goal in this chat; external execution is not stopped.",
    { goal_id: str, command: { type: "string", enum: ["pause", "cancel", "revoke"] } }, ["command"], (args, ctx) => {
      const allowed = ctx.goalControl;
      if (allowed !== args.command) return denial("A matching explicit request to stop this goal is required.");
      const goals = ownGoals(ctx.sessionId).filter(goal => activeStages.has(goal.stage) || goal.stage === "paused");
      const selected = args.goal_id ? goals.find(item => item.taskId === args.goal_id && ctx.originalRequest?.includes(args.goal_id))
        || (goals.length === 1 && goals[0].taskId === args.goal_id ? goals[0] : null) : goals.length === 1 ? goals[0] : null;
      return selected && control(selected.taskId, args.command)
        ? { status: "ok", goalId: selected.taskId, message: say("已停止该目标的新投递。", "Further deliveries for this goal are stopped.") }
        : denial("Choose one exact active goal in this chat.");
    });
  return { prepare, start, control, drive, tools: Object.fromEntries([startTool, listTool, controlTool].map(item => [item.name, item])) };
}

module.exports = { createAutonomousGoals };
