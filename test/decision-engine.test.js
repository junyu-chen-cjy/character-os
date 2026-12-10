"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createDecisionContext, isDecisionRequest, statusOf, LIMITS } = require("../src/decision-context");
const { createDecisionTools } = require("../src/decision-tools");
const { createDelegatedTasks } = require("../src/agent-integration/delegated-tasks");
const { advanceHandoffs } = require("../src/agent-integration/delegation-handoff");
const { runAgentTurn } = require("../src/personal-agent-core");
const { createAgentRegistry } = require("../src/agent-integration/agent-registry");

test("project decisions refresh scoped sessions and preserve native identity through background preflight", async () => {
  const cwd = "/fixture";
  const session = { key: "codex:exact", clientId: "codex", kind: "desktop", rawSessionId: "exact",
    source: "app-server", canDelegate: true, cwd, status: "idle" };
  const client = { id: "codex", running: true, controls: ["confirmed_send"] };
  const registry = createAgentRegistry({ adapters: [{
    id: "codex",
    discover: async ({ project, sessionKeys }) => ({ client, sessions: project === cwd
      && (!sessionKeys || sessionKeys.includes(session.key)) ? [session] : [] }),
    willRequireForeground: async ({ session: target }) => !(target.rawSessionId === session.rawSessionId
      && target.kind === session.kind && target.source === session.source),
  }] });
  const context = createDecisionContext({ registry, capabilities: async () => [client], store: createDelegatedTasks() });
  assert.equal((await registry.refresh()).sessions.length, 0);
  const visible = await context.collect({ project: cwd });
  assert.equal(visible.candidates[0].session.key, session.key);
  assert.equal(visible.candidates[0].session.rawSessionId, undefined);
  const internal = await context.collect({ project: cwd, sessionKeys: [session.key] }, { nativeSessions: true });
  assert.equal((await registry.inspectDeliveryMode({ session: internal.candidates[0].session })).allowed, true);
  assert.equal((await context.collect({ project: cwd, sessionKeys: ["codex:elsewhere"] },
    { nativeSessions: true })).candidates[0].session, undefined);
});

function harness() {
  let at = Date.parse("2026-12-05T16:00:00Z");
  const now = () => at;
  const store = createDelegatedTasks({ now });
  const sessions = ["codex", "antigravity"].map(id => ({
    key: id + ":exact", kind: "desktop", canDelegate: true, clientId: id, projectName: "Fixture",
    status: "idle", model: id + "-model", updatedAt: at,
  }));
  const excluded = new Set();
  const quotaWindows = { codex: 0, antigravity: 50 };
  const registry = {
    refresh: async () => ({ sessions }),
    prepareDelegation: async ({ sessionKey, client, message, model, effort }) => ({
      confirm: { action: "send_agent_message", sessionKey, client, message, model, effort },
    }),
  };
  const capabilities = async () => sessions.map(s => ({
    id: s.clientId, running: !excluded.has(s.clientId), status: "online", controls: ["confirmed_send"], taskTypes: ["coding"],
    quotaPools: [{ id: s.clientId === "codex" ? "codex" : "antigravity-gemini",
      shortWindow: { status: "ok", resetAt: new Date(now() + 120000).toISOString(), remainingPercent: quotaWindows[s.clientId] } }],
  }));
  const context = createDecisionContext({ registry, store, now, capabilities, models: async ({ client }) => ({
    status: "ok", models: [{ id: client + "-model", efforts: ["medium"] }],
  }) });
  const sent = [];
  const delegate = async (_a, ctx) => {
    sent.push(ctx.confirmation);
    const task = store.begin({ clientId: ctx.confirmation.client, key: ctx.confirmation.sessionKey, isNewSession: true },
      ctx.confirmation.message, ctx.originalRequest, [], { decisionId: ctx.decisionId });
    return { status: "ok", stage: "delivered", taskId: task.taskId };
  };
  const tools = createDecisionTools({ context, store, registry, delegate, nudge() {}, now });
  const user = { sessionId: "chat", originalRequest: "Review the project.", chatOrigin: { sessionId: "chat", branchId: "chat", userMessageId: "user", planId: "plan" } };
  return { store, tools, user, sent, registry, quotaWindows, excluded, now, advance: ms => { at += ms; } };
}

test("ranking uses observed availability, honors explicit model, and never invents an alternative delivery", async () => {
  const h = harness();
  const r = await h.tools.recommend_agent.execute({}, h.user);
  assert.equal(r.selected.client, "antigravity");
  assert.equal(r.candidates.find(c => c.client === "codex").exclusions[0], "quota_exhausted");
  assert.equal(r.confidence, "limited");
  const unavailable = await h.tools.recommend_agent.execute({ client: "antigravity", model: "unknown-model" }, h.user);
  assert.equal(unavailable.selected, null);
  assert.ok(unavailable.candidates.find(c => c.client === "antigravity").exclusions.includes("model_unavailable"));
  assert.equal(h.sent.length, 0);
});

test("verified failures allow at most two newly approved replacements; unknown completion never authorizes retry", async () => {
  const h = harness();
  h.quotaWindows.codex = 70;
  const tool = h.tools.prepare_decision_plan;
  const recipe = { client: "codex", session_key: "codex:exact", model: "codex-model", effort: "medium",
    instruction: "Read a fixture", success_condition: "Native completion and exact reply marker", reply_contains: "MARK" };
  const prepare = args => tool.prepareConfirmation(args, h.user);
  const exec = confirmation => tool.execute({}, { ...h.user, confirmation });
  const initial = (await prepare(recipe)).confirm;
  assert.equal((await exec(null)).status, "error");
  h.store.runtimeSettings({ globalPaused: true });
  assert.match((await exec(initial)).error, /paused/i);
  h.store.runtimeSettings({ globalPaused: false });
  const first = await exec(initial);
  assert.equal(h.sent[0].model, "codex-model");
  assert.equal(h.sent[0].effort, "medium");
  assert.equal((await exec(initial)).status, "error");
  h.store.update(first.taskId, { stage: "unknown" });
  assert.match((await prepare({ ...recipe, replaces_decision_id: first.decisionId })).error, /uncertain/i);
  h.store.update(first.taskId, { stage: "quota_exhausted" });
  h.quotaWindows.codex = 0;
  const alt = { ...recipe, client: "antigravity", model: undefined, effort: undefined, session_key: "antigravity:exact" };
  const second = await exec((await prepare({ ...alt, replaces_decision_id: first.decisionId })).confirm);
  h.store.update(second.taskId, { stage: "failed" });
  const third = await exec((await prepare({ ...alt, replaces_decision_id: second.decisionId })).confirm);
  h.store.update(third.taskId, { stage: "completed", result: "Wrong marker." });
  assert.match((await prepare({ ...alt, replaces_decision_id: third.decisionId })).error, /budget/i);
  assert.equal(h.sent.length, 3);
  assert.equal(statusOf({ stage: "reply_observed" }).state, "paused");
  h.excluded.add("antigravity");
  assert.equal((await h.tools.recommend_agent.execute({}, h.user)).selected, null);
});

test("an existing task can receive a revoked or one-shot continuation without replacing its original prompt", async () => {
  const h = harness();
  const parent = h.store.begin({ clientId: "codex", key: "codex:exact", isNewSession: true }, "Original instruction", "Old goal", []);
  const tool = h.tools.prepare_agent_followup;
  const source = { source_task_id: parent.taskId, session_key: "antigravity:exact", client: "antigravity", instruction: "Polish.",
    success_condition: "Native completion with MARK", reply_contains: "MARK", include_reply: true };
  h.store.update(parent.taskId, { stage: "delivered" });
  const prep = await tool.prepareConfirmation(source, h.user);
  const armed = await tool.execute({}, { ...h.user, confirmation: prep.confirm });
  const calls = [];
  const advance = () => advanceHandoffs({ taskStore: h.store, now: h.now,
    registry: { delegateMessage: async options => { calls.push(options); return { stage: "delivered", taskId: "child" }; } } });
  h.store.update(parent.taskId, { stage: "reply_observed", result: "MARK" });
  await advance();
  assert.equal(calls.length, 0);
  h.store.update(parent.taskId, { stage: "completed" });
  await Promise.all([advance(), advance()]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].taskDetails.decisionId, armed.decisionId);
  assert.equal(h.store.get(parent.taskId).prompt, "Original instruction");
  assert.match(calls[0].message, /"MARK"/);

  const other = h.store.begin({ clientId: "codex", key: "codex:other" }, "Keep", "goal", []);
  h.store.update(other.taskId, { stage: "delivered" });
  const prepared = (await tool.prepareConfirmation({ ...source, source_task_id: other.taskId }, h.user)).confirm;
  const pending = await tool.execute({}, { ...h.user, confirmation: prepared });
  const revoke = h.tools.revoke_decision_authorization;
  const confirm = (await revoke.prepareConfirmation({ decision_id: pending.decisionId })).confirm;
  assert.equal((await revoke.execute({}, { confirmation: confirm })).status, "ok");
  h.store.update(other.taskId, { stage: "completed", result: "MARK" });
  await advance();
  assert.equal(calls.length, 1);
  assert.equal(h.store.get(other.taskId).handoffStatus, "revoked");
});

test("planning budget caps rounds, output allowance and cumulative input without running more tools", async () => {
  let requested = 0;
  const options = {
    messages: [{ role: "user", content: "Plan a task." }], endpoint: "http://127.0.0.1", model: "fixture",
    registry: { read: { name: "read", execute: () => ({ status: "ok" }) } },
    maxLoops: LIMITS.planningRounds, decisionBudget: LIMITS,
    streamReplyFn: async request => {
      requested++;
      assert.equal(request.maxOutputTokens, LIMITS.outputTokensPerRound);
      return { toolCalls: [{ id: "read-" + requested, type: "function", function: { name: "read", arguments: "{}" } }] };
    },
  };
  assert.equal((await runAgentTurn(options)).decisionLimitReached, true);
  assert.equal(requested, LIMITS.planningRounds);
  requested = 0;
  assert.equal((await runAgentTurn({ ...options, decisionBudget: { ...LIMITS, estimatedInputTokens: 10 } })).decisionLimitReached, true);
  assert.equal(requested, 0);
});

test("a completed prerequisite with the wrong report marker pauses without dispatch", async () => {
  const h = harness();
  const task = h.store.begin({ clientId: "codex", key: "codex:wrong-report" }, "Original", "Goal", []);
  h.store.update(task.taskId, { stage: "delivered" });
  const tool = h.tools.prepare_agent_followup;
  const prepared = await tool.prepareConfirmation({ source_task_id: task.taskId, client: "antigravity",
    session_key: "antigravity:exact", instruction: "Continue", success_condition: "Native completion with expected marker",
    reply_contains: "VERIFIED" }, h.user);
  const approved = await tool.execute({}, { ...h.user, confirmation: prepared.confirm });
  h.store.update(task.taskId, { stage: "completed", result: "A different response" });
  await advanceHandoffs({ taskStore: h.store, now: h.now,
    registry: { delegateMessage: () => assert.fail("A mismatched report must not launch a child.") } });
  assert.equal(h.store.get(task.taskId).handoffStatus, "paused");
  const summary = await h.tools.list_decisions.execute({ decision_id: approved.decisionId }, h.user);
  assert.match(summary.decisions[0].execution.reason, /did not meet/);
});

test("explicit attachment and revocation requests receive the decision planning budget", () => {
  assert.equal(isDecisionRequest("给任务追加一个授权步骤。"), true);
  assert.equal(isDecisionRequest("用 prepare_agent_followup，给现有任务增加检查。"), true);
  assert.equal(isDecisionRequest("用 revoke_decision_authorization 撤销授权。"), true);
  assert.equal(isDecisionRequest("P72 是什么？"), false);
});

test("an explicit approval-plan request gets one bounded retry when the model replies in prose", async () => {
  let calls = 0;
  let parked = false;
  await runAgentTurn({
    messages: [{ role: "user", content: "Prepare an approval plan." }], endpoint: "http://127.0.0.1", model: "fixture",
    decisionBudget: LIMITS, requiredDecisionTool: "prepare_decision_plan", maxLoops: LIMITS.planningRounds,
    registry: { prepare_decision_plan: { name: "prepare_decision_plan", persistedConfirmation: true,
      prepareConfirmation: async () => ({ confirm: { action: "decision_plan" } }), execute: () => assert.fail("Approval cannot be bypassed.") } },
    parkDelegation: () => { parked = true; },
    streamReplyFn: async request => {
      if (++calls === 1) return { content: "A prose answer", toolCalls: [] };
      assert.equal(request.toolChoice.function.name, "prepare_decision_plan");
      return { toolCalls: [{ id: "plan", type: "function", function: { name: "prepare_decision_plan", arguments: "{}" } }] };
    },
  });
  assert.equal(calls, 2);
  assert.equal(parked, true);
});
