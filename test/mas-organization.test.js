"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { setImmediate: nextTick } = require("node:timers/promises");
const { createMasRuntime } = require("../src/mas/runtime");
const { createOrganization, organizationRecipe, organizationTool } = require("../src/mas/organization");
const { filing, roster, dispatchMatrix, organizationLimits } = require("../src/mas/organization-experiments");
const { createOrganizationNativeDriver } = require("../src/mas/organization-native");
const { createDelegatedTasks } = require("../src/agent-integration/delegated-tasks");
const { digest } = require("../src/agent-integration/dispatch-authorization");

const model = { profileId: "profile", identity: "identity", model: "fixture-model", effort: "" };
const projectId = process.platform === "win32" ? "C:\\fixture" : "/fixture";
const codexKey = "codex:00000000-0000-4000-8000-000000000010";
const turnId = "00000000-0000-4000-8000-000000000020";
const modelReply = value => ({ content: JSON.stringify(value), usage: { total: 100 } });
const jobs = (jobs, reason = "Fit the available work") => modelReply({ reason, jobs });
const job = (key, kind, goal, fields) => ({ key, kind, role: key, goal, after: [], ...fields });

function fixture(t, { call, input = filing, check = dispatchMatrix, now } = {}) {
  const runtime = createMasRuntime({ filename: ":memory:", model: request => call(JSON.parse(request.messages[1].content)),
    now, recipes: { organization: organizationRecipe }, tools: { "organization-check": organizationTool({ [input.verifier]: check }) } });
  t.after(() => runtime.close());
  const id = createOrganization(runtime, { model, projectId, limits: organizationLimits, input });
  return { runtime, id };
}

test("lead creates its own workers, preserves per-branch budgets and combines parallel work", async t => {
  const rows = [
    { room: "Atlas", desk: "East", ready: ["hdmi", "stand"], missing: ["mic"] },
    { room: "Cedar", desk: "West", ready: ["lamp", "timer"], missing: ["marker"] },
  ];
  const entries = [];
  const { runtime, id } = fixture(t, { call: async data => {
    const phase = data.organization.context.phase;
    entries.push({ phase, goal: data.goal, evidence: data.evidence.length });
    if (phase === "plan" && data.task.startsWith("For this experiment")) return jobs([job("lead", "lead", "Coordinate separate rooms")]);
    if (phase === "plan") return jobs([job("atlas", "worker", "Compute Atlas row"), job("cedar", "worker", "Compute Cedar row")]);
    if (phase === "work") {
      await nextTick();
      return modelReply({ result: rows[data.goal.includes("Atlas") ? 0 : 1] });
    }
    return modelReply({ result: data.evidence.map(item => JSON.parse(item.body).result) });
  } });
  await runtime.drive(id);
  const trace = runtime.exportTrace(id, { evidence: true });
  assert.equal(trace.state, "completed");
  assert.deepEqual(trace.agents.map(agent => agent.depth), [0, 1, 2, 2]);
  assert.equal(trace.usage.modelCalls, 5);
  assert.equal(trace.usage.peakConcurrency, 2);
  const [root, lead, ...workers] = trace.agents;
  assert.ok(lead.allocation.calls + root.spent.calls <= root.allocation.calls);
  assert.ok(workers.reduce((spent, worker) => spent + worker.allocation.calls, lead.spent.calls) <= lead.allocation.calls);
  assert.equal(entries.filter(item => item.phase === "work").length, 2);
  assert.ok(trace.events.some(event => event.type === "task.replanned" && event.graphVersion > 0));
  assert.equal(trace.blackboard.find(item => item.id === trace.resultRef).verification, "verified");
});

function nativeFixture(t, { observation, preflight, now, command, check } = {}) {
  const input = roster;
  let at = 1_890_000_000_000;
  const clock = now ?? (() => at);
  const scopedJob = job("write_summary", "native", "Write synthetic fixture only", {
    client: "codex", paths: ["summary.json"], purpose: "work",
  });
  const recipe = fixture(t, { input, now: clock, call: command ?? (async () => jobs([scopedJob])), check });
  const { runtime, id } = recipe;
  const store = createDelegatedTasks({ now: clock, requireAuthorization: true });
  const baseline = { head: "head", branch: "main", identity: "fixture", changed: {}, files: {
    "roster.json": { state: "file", hash: "fixture" }, "summary.json": { state: "absent" },
  } };
  const approvedTarget = { client: "codex", sessionKey: codexKey, cwd: projectId, selection: { model: "native-fixture", effort: "" } };
  const scope = { goal: "synthetic organization", cwd: projectId, organization: { runId: id, modelIdentity: model.identity },
    writePaths: roster.writePaths, verifyPaths: roster.verifyPaths, targets: [approvedTarget],
    shareReport: true, wakeCodex: false, budget: { dispatches: 4, reworks: 1 } };
  const origin = { planId: "plan", sessionId: "chat", branchId: "chat", userMessageId: "message", approvedVersion: "approval-version" };
  const goalId = "goal:plan";
  function approve() {
    store.recordPlanDecision({ ...origin, decision: "approved", expiresAt: at + 200_000, operations: { goal: { scopeHash: digest(scope) } } });
    store.append({ taskId: goalId, kind: "goal", stage: "waiting", scope, baseline, cwd: projectId, chatOrigin: origin,
      nextNumber: 1, deadline: at + 200_000, reworks: 0, steps: [] });
  }
  const nativeTasks = [];
  const registry = {
    async delegateMessage(args) {
      if (preflight) return preflight(args);
      assert.equal(args.backgroundOnly, true);
      const task = store.begin({ key: codexKey, clientId: "codex", rawSessionId: codexKey.slice(6), cwd: projectId },
        args.message, args.originalRequest, [], args.taskDetails, args);
      nativeTasks.push(task.taskId);
      store.update(task.taskId, { stage: "queued", deliveryTransport: "codex-queue" });
      return { taskId: task.taskId, status: "ok" };
    },
  };
  const observe = async () => observation?.(nativeTasks.length) ?? (nativeTasks.length ? {
    ...baseline, changed: { "summary.json": "??" }, files: { ...baseline.files,
      "summary.json": { state: "file", hash: `file-${nativeTasks.length}`, size: 50 } },
  } : baseline);
  const driver = createOrganizationNativeDriver({ runtime, store, registry, now: clock, observe });
  function completed(taskId, fields = {}) {
    store.update(taskId, { stage: "completed", turnId, result: "synthetic result",
      nativeEvidence: { accepted: true, turnId, completion: "completed" },
      observedExecution: { model: "native-fixture", usage: { total: 25 } }, ...fields });
  }
  return { ...recipe, driver, store, approve, goalId, completed, nativeTasks, registry, observe,
    move: ms => { at += ms; }, clock };
}

test("native acknowledgement does not satisfy dependencies; correlated file result triggers one evidence-driven repair", async t => {
  const fx = nativeFixture(t, {
    command: async data => jobs([job("native", "native", data.organization.context.phase === "revise"
      ? "Count sorted unique membership in summary.json" : "Write intentional duplicate count in summary.json", {
      client: "codex", paths: ["summary.json"], purpose: "work",
    })]),
    check: ({ dependencies, organization }) => ({
      ok: organization.context.cycle === 1,
      result: { defect: organization.context.cycle === 0 ? "Raw count used in fixture" : null },
      replaceTask: dependencies.find(item => item.kind === "native")?.taskId,
    }),
  });
  const { runtime, driver, approve, id, goalId, nativeTasks, store } = fx;
  await runtime.drive(id);
  assert.equal(runtime.nativeRequests(id).length, 1);
  await assert.rejects(driver.advance(id, goalId), { code: "ORGANIZATION_AUTHORIZATION_MISMATCH" });
  assert.equal(nativeTasks.length, 0);
  approve();
  await driver.advance(id, goalId);
  await driver.advance(id, goalId);
  assert.equal(nativeTasks.length, 1);
  assert.equal((await runtime.drive(id)).tasks.find(task => task.kind === "native").state, "awaiting-native");
  store.update(nativeTasks[0], { stage: "reply_observed", result: "I succeeded" });
  await driver.advance(id, goalId);
  assert.equal((await runtime.drive(id)).state, "running");
  fx.completed(nativeTasks[0]);
  await driver.advance(id, goalId);
  await runtime.drive(id);
  await driver.advance(id, goalId);
  assert.equal(nativeTasks.length, 2);
  assert.equal(store.getApproval("plan").consumed["goal:2"].taskId, nativeTasks[1]);
  fx.completed(nativeTasks[1], { turnId: "revision-turn", nativeEvidence: { accepted: true, turnId: "revision-turn", completion: "completed" } });
  await driver.advance(id, goalId);
  await runtime.drive(id);
  const result = runtime.exportTrace(id, { evidence: true });
  assert.equal(result.state, "completed");
  assert.equal(result.blackboard.filter(entry => entry.type === "artifact").length, 2);
  assert.ok(result.events.some(event => event.type === "task.replaced"));
  assert.ok(result.blackboard.some(entry => entry.verification === "rejected"));
  assert.ok(result.blackboard.some(entry => entry.verification === "verified" && entry.id === result.resultRef));
  assert.deepEqual(result.tasks.filter(task => task.kind === "native").map(task => task.native.taskId), nativeTasks);
  const view = runtime.architecture(projectId).inspect(id, { content: true });
  const refs = view.graph.nodes.filter(n => n.type === "native-run");
  assert.deepEqual(refs.map(n => n.nativeTaskId), nativeTasks);
  assert.ok(refs.every(n => n.childRefs === null && n.internalTeam === "unobservable" && n.parentRef === null));
  const revision = view.tasks.find(t => t.native?.runId === "revision-turn");
  assert.equal(revision.dispatch.reportedModel, "native-fixture");
  assert.equal(digest(revision.dispatch.nativeInstruction), revision.dispatch.nativeInstructionHash);
  assert.match(revision.dispatch.nativeInstruction, /Current step within the above authority/);
  assert.equal(runtime.architecture(projectId).inspect(id).tasks.find(t => t.native).dispatch.nativeInstruction, undefined);
});

test("paused organization consumes a real terminal only on resume and keeps supervision separate", async t => {
  const fx = nativeFixture(t, { check: () => ({ ok: true, result: { supported: true } }) });
  const { runtime, driver, approve, id, goalId, nativeTasks, store } = fx;
  approve();
  await runtime.drive(id);
  await driver.advance(id, goalId);
  runtime.control(id, "pause");
  fx.completed(nativeTasks[0]);
  await driver.advance(id, goalId);
  assert.equal(runtime.exportTrace(id).tasks.find(task => task.kind === "native").native.stage, "paused");
  assert.equal(store.get(nativeTasks[0]).supervisionStoppedAt, undefined);
  runtime.control(id, "resume");
  await driver.advance(id, goalId);
  assert.equal((await runtime.drive(id)).state, "completed");
});

test("unconfirmed dispatch remains fenced across a fresh driver and past its deadline", async t => {
  let attempts = 0;
  const fx = nativeFixture(t, { preflight: async () => { attempts++; throw new Error("connection interrupted"); } });
  const { runtime, driver, approve, id, goalId, store, registry, observe, clock, move } = fx;
  approve();
  await runtime.drive(id);
  await driver.advance(id, goalId);
  const restarted = createOrganizationNativeDriver({ runtime, store, registry, observe, now: clock });
  await restarted.advance(id, goalId);
  assert.equal(attempts, 1);
  move(organizationLimits.durationMs + 1);
  const result = await runtime.drive(id);
  assert.equal(result.state, "timed-out");
  const native = result.tasks.find(task => task.kind === "native");
  assert.equal(native.failure, "NATIVE_OUTCOME_UNVERIFIED");
  assert.equal(native.native.stage, "unconfirmed");
});

test("strict project guard rejects an unexpected file even when native turn reports success", async t => {
  const fx = nativeFixture(t, { observation: count => count && ({
    head: "head", branch: "main", identity: "fixture", changed: { "unapproved.json": "??" }, files: {
      "roster.json": { state: "file", hash: "fixture" }, "summary.json": { state: "file", hash: "out" },
      "unapproved.json": { state: "file", hash: "unexpected" },
    },
  }) || undefined });
  const { runtime, driver, approve, id, goalId, nativeTasks } = fx;
  approve();
  await runtime.drive(id);
  await driver.advance(id, goalId);
  fx.completed(nativeTasks[0]);
  await driver.advance(id, goalId);
  const t1 = runtime.exportTrace(id, { evidence: true });
  assert.equal(t1.tasks.find(task => task.kind === "native").failure, "WORKSPACE_SCOPE_CHANGED");
  assert.equal(t1.artifacts.length, 0);
});

test("correcting a rejected revision preserves the existing project approval and known native receipt", async t => {
  const fx = nativeFixture(t, {
    command: async input => {
      const phase = input.organization.context.phase;
      const repaired = input.task.includes("must list only files to WRITE");
      return jobs([job("native", "native", "Native fixture step", {
        client: "codex", purpose: "work",
        paths: phase === "revise" && !repaired ? ["roster.json", "summary.json"] : ["summary.json"],
      })]);
    },
    check: ({ dependencies, organization }) => ({ ok: organization.context.cycle > 0,
      result: { defect: "count" }, replaceTask: dependencies.find(item => item.kind === "native")?.taskId }),
  });
  const { runtime, driver, approve, id, goalId, nativeTasks, store } = fx;
  approve();
  await runtime.drive(id);
  await driver.advance(id, goalId);
  fx.completed(nativeTasks[0]);
  await driver.advance(id, goalId);
  assert.equal((await runtime.drive(id)).failure, "PERMISSION_SCOPE");
  await driver.advance(id, goalId);
  assert.equal(driver.recoverPlanning(id, goalId), true);
  assert.equal(driver.recoverPlanning(id, goalId), true);
  await runtime.drive(id);
  await driver.advance(id, goalId);
  assert.equal(nativeTasks.length, 2);
  fx.completed(nativeTasks[1]);
  await driver.advance(id, goalId);
  assert.equal((await runtime.drive(id)).state, "completed");
  assert.deepEqual(Object.keys(store.getApproval("plan").consumed), ["goal:1", "goal:2"]);
  assert.equal(runtime.exportTrace(id).events.filter(event => event.type === "organization.recovered").length, 1);
});
