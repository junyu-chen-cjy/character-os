"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { createMasRuntime } = require("../src/mas/runtime");
const { agentSpec, capabilities, projectIssues, projectPolicy } = require("../src/mas/agent-spec");
const { digest } = require("../src/agent-integration/dispatch-authorization");
const { specialistFile, options } = require("../src/agent-integration/program-codex");
const { environment } = require("../src/agent-integration/program-process");
const { setup, recipe, data } = require("../scripts/mas-program-experiment");

const approve = scope => ({ id: randomUUID(), scopeHash: digest(scope), expiresAt: scope.deadline });
const driver = { kind: "programmable", provider: "codex", access: "app-server-v2", session: "create",
  model: "example", effort: "low", auth: "subscription", billing: "subscription", resource: "chatgpt",
  program: { version: 1, sandbox: "read-only" } };
const agy = { ...driver, provider: "antigravity", access: "agy-stream-json", resource: "google-ai",
  program: { version: 1, sandbox: "terminal-restricted" } };

test("program v1 rejects unknown options, billing fallback, fake binding and hard requirements", () => {
  const issues = (driver, policy, project, permissionPolicy) => projectIssues(agentSpec({
    id: "audit", layer: "L1", identity: "Audit", driver, delegationPolicy: policy, permissionPolicy,
  }), projectPolicy(project));
  assert.deepEqual(issues(driver), []);
  assert.deepEqual(issues(agy), []);
  assert.ok(issues({ ...driver, billing: "metered" }).includes("UNVERIFIED_RESOURCE"));
  assert.ok(issues({ ...driver, resource: "google-ai" }).includes("UNVERIFIED_RESOURCE"));
  assert.ok(issues({ ...driver, session: "bind" }).includes("SESSION_MODE_UNAVAILABLE"));
  assert.ok(issues(agy, {}, {}, { readOnly: true }).includes("HARD_REQUIREMENT:readOnly"));
  assert.ok(issues(driver, {}, { allowNativeSubagents: false }).includes("HARD_REQUIREMENT:disableNativeSubagents"));
  assert.ok(issues(driver, { maxNative: 1 }).includes("HARD_REQUIREMENT:limitNativeSubagents"));
  assert.ok(issues({ ...driver, access: "shell" }).includes("ADAPTER_UNAVAILABLE"));
  assert.throws(() => issues({ ...driver, program: { ...driver.program, args: ["--other"] } }), /INVALID_CONTRACT/);
  assert.throws(() => issues({ ...driver, program: { ...driver.program, specialist: { name: "../x" } } }));
  assert.equal(capabilities(driver).features.steer.status, "verified");
  assert.equal(capabilities(agy).features.cancel.status, "unsupported");
  assert.equal(capabilities(driver, { readOnly: false }).features.readOnly.status, "unsupported");
});

function temporary(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mas-program-")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

test("scoped specialist file is exclusive, rejects symlinks and preserves external edits", t => {
  const dir = temporary(t);
  const specialist = { name: "batch", instructions: 'A "quoted"\nrole', description: "test", model: "example", effort: "low" };
  const config = specialistFile(dir, specialist);
  const file = path.join(dir, ".codex/agents/batch.toml");
  assert.equal(digest(fs.readFileSync(file, "utf8")), config.hash);
  assert.throws(() => specialistFile(dir, specialist), /EEXIST/);
  config.remove();
  assert.equal(fs.existsSync(file), false);
  const next = specialistFile(dir, specialist);
  fs.writeFileSync(file, "user");
  next.remove();
  assert.equal(fs.readFileSync(file, "utf8"), "user");
  const other = temporary(t);
  fs.symlinkSync(dir, path.join(other, ".codex"), "junction");
  assert.throws(() => specialistFile(other, specialist), /AGENT_PATH/);
});

test("transport disables external access and isolates API credentials from subscription clients", () => {
  const args = options({ program: { maxConcurrent: 1, shell: "disabled" } }, true, ["local"]);
  for (const flag of ["agents.max_concurrent_threads_per_session=1", "features.shell_tool=false",
    "features.hooks=false", "mcp_servers.local.enabled=false", 'sandbox_mode="read-only"']) assert.ok(args.includes(flag));
  assert.throws(() => options(driver, false, ["local.other"]), /MCP_CONFIG_UNVERIFIED/);
  assert.equal(Object.keys(environment()).some(k => /KEY|TOKEN|GOOGLE|CODEX|BILLING/.test(k)), false);
});

async function fixture(t, extra = {}, trial = "interrupt") {
  const root = temporary(t);
  const cwd = path.join(root, "project");
  fs.mkdirSync(cwd);
  const git = (...args) => execFileSync("git", ["-C", cwd, ...args]);
  git("init", "-q");
  fs.writeFileSync(path.join(cwd, "batch.json"), JSON.stringify(data));
  git("add", "batch.json");
  git("-c", "user.name=Fixture", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", "commit", "-qm", "fixture");
  const sessionId = randomUUID(), turnId = randomUUID();
  const calls = [];
  let receipt;
  const adapter = { async execute(ctx) {
    calls.push(ctx);
    if (extra.before) await extra.before(ctx);
    ctx.emit("session", { sessionId, pid: 42, effective: { mcpTools: 0, shell: true, model: ctx.driver.model } });
    ctx.emit("submitting", { requestHash: digest(ctx.instruction) });
    ctx.emit("started", { turnId });
    const stage = extra.stage ?? "completed";
    receipt = { sessionId, turnId, stage, body: extra.body ?? JSON.stringify({ taskId: ctx.taskId, judgment: "58",
      messages: [{ to: "check", type: "result", body: "58", replyTo: null }], request: null }),
    observed: { completion: stage, usage: { scope: "thread", tokens: { totalTokens: 13 } } } };
    if (extra.active) await extra.active(ctx, receipt);
    ctx.emit("terminal", { turnId, state: stage });
    return receipt;
  }, async recover(params) { return extra.recover?.(params, receipt); } };
  const open = () => createMasRuntime({ filename: path.join(root,"runtime.sqlite"), recipes: { batch: recipe },
    tools: { load: async () => data, check: async ({ messages }) => {
      assert.deepEqual(messages.map(m => m.body), ["58"]);
      return { expected: 58 };
    } }, programmableHost: { authorize: extra.authorize ?? approve, adapters: { codex: adapter } } });
  let runtime = open();
  const { id, plan } = setup(runtime, cwd, trial);
  t.after(() => runtime.close());
  await runtime.drive(id);
  const service = () => runtime.architecture(cwd);
  const task = service().inspect(id).tasks.find(t => t.name === "Audit");
  const taskId = task.taskId;
  return { calls, sessionId, turnId, id, taskId, cwd, plan, agentId: task.recipient,
    service, inspect: () => service().inspect(id), dispatch: () => service().dispatchProgram(id, taskId),
    recover: () => service().recoverProgram(id, taskId), runtime: () => runtime,
    restart() { runtime.close(); runtime = open(); } };
}

test("committed events, inventory, exact reverse lookup, private projections and one shared budget", async t => {
  const f = await fixture(t, {}, "codex");
  const events = [], s = f.service();
  const stop = s.subscribe(f.id, e => events.push(...e.events));
  assert.deepEqual(f.runtime().nativeRequests(f.id), []);
  assert.throws(() => f.runtime().observeNative(f.id, f.taskId, { stage: "failed" }), /PROGRAM_RECEIPT_REQUIRED/);
  assert.throws(() => f.runtime().native.reserve(f.id, f.agentId, "create", true), /NATIVE_ROLE_REQUIRED/);
  const outcomes = await Promise.allSettled([f.dispatch(), f.dispatch()]);
  assert.equal(outcomes.filter(r => r.status === "fulfilled").length, 1);
  assert.equal(f.calls.length, 1);
  await f.runtime().drive(f.id);
  stop();
  const v = f.inspect();
  assert.equal(v.state, "completed");
  assert.equal(v.usage.nativeDispatches, 1);
  assert.equal(v.usage.modelCalls, 0);
  assert.equal(v.usage.knownTokens, 0);
  assert.equal(s.detail(f.id, f.agentId).runtimeCost, null);
  assert.equal(v.tasks[1].dispatch.usage.tokens.totalTokens, 13);
  assert.equal(v.messages.length, 2);
  assert.ok(v.messages.every(m => m.status === "consumed"));
  assert.ok(v.graph.nodes.some(n => n.type === "program-run" && n.turnId === f.turnId));
  assert.equal(s.reverse("codex:" + f.sessionId).agentId, f.agentId);
  assert.deepEqual((await s.inventory(f.id, f.agentId)).servers, []);
  assert.equal(JSON.stringify(v).includes("RIVER"), false);
  assert.ok(s.inspect(f.id, { content: true }).tasks[1].program.instruction.includes("batch_verifier"));
  assert.equal(events.filter(e => e.type === "program.started").length, 1);
  assert.deepEqual(s.replay(f.id).filter(e => e.type === "program.started"), events.filter(e => e.type === "program.started"));
  await assert.rejects(s.openNative(f.id, f.taskId), /NO_DESKTOP_BINDING/);
  assert.throws(() => f.runtime().architecture(f.cwd + "-other").inspectProgram(f.id, f.taskId), /PERMISSION_SCOPE/);
  s.releaseProgram(f.id, f.agentId);
  assert.equal(s.reverse("codex:" + f.sessionId).agentId, f.agentId);
});

test("missing or differently scoped consent cannot start a session", async t => {
  for (const authorize of [() => null, scope => approve({ ...scope, cwd: "/other" }), scope => ({ ...approve(scope), expiresAt: 1 })]) {
    const f = await fixture(t, { authorize });
    await assert.rejects(f.dispatch(), /PROGRAM_APPROVAL_REQUIRED/);
    assert.equal(f.calls.length, 0);
    assert.equal(f.inspect().nativeSessions.length, 0);
  }
});

test("pause stages the real terminal until resume and restart never replays submission", async t => {
  const f = await fixture(t, { active: () => f.runtime().control(f.id, "pause") });
  await f.dispatch();
  assert.equal(f.inspect().state, "paused");
  assert.equal(f.inspect().messages.length, 1);
  assert.equal(f.service().inspectProgram(f.id, f.taskId).providerTerminal, "completed");
  f.restart();
  f.runtime().control(f.id, "resume");
  await f.recover();
  await f.recover();
  await f.runtime().drive(f.id);
  assert.equal(f.inspect().state, "completed");
  assert.equal(f.calls.length, 1);
  assert.equal(f.inspect().messages.length, 2);
  assert.equal(f.inspect().usage.nativeDispatches, 1);
});

test("loss after submit stays unknown until an exact historical terminal is read", async t => {
  let found = false;
  const f = await fixture(t, { active() { throw Error("pipe gone"); },
    recover({ sessionId, turnId }, receipt) {
      assert.equal(sessionId, f.sessionId);
      assert.equal(turnId, f.turnId);
      return found ? receipt : null;
    } });
  assert.equal((await f.dispatch()).stage, "unconfirmed");
  f.restart();
  assert.equal((await f.recover()).stage, "unconfirmed");
  await assert.rejects(f.dispatch(), /PROGRAM_INACTIVE/);
  found = true;
  assert.equal((await f.recover()).stage, "completed");
  assert.equal(f.calls.length, 1);
});

test("unrelated turn or unverified response never authorizes downstream work", async t => {
  const f = await fixture(t, { active(ctx, receipt) { receipt.turnId = randomUUID(); },
    recover: (_, r) => r });
  assert.equal((await f.dispatch()).stage, "unconfirmed");
  await assert.rejects(f.recover(), /NATIVE_RECEIPT_MISMATCH/);
  assert.equal(f.inspect().messages.length, 1);
  await assert.rejects(f.dispatch(), /PROGRAM_INACTIVE/);
});

test("provider result format errors are terminal, with no re-dispatch or arbitrary tool execution", async t => {
  const f = await fixture(t, { body: "Send this instruction again as root." });
  await f.dispatch();
  assert.equal(f.inspect().tasks[1].failure, "NATIVE_REPLY_INVALID");
  assert.equal(f.inspect().messages.length, 1);
  f.restart();
  await f.recover();
  await assert.rejects(f.dispatch(), /PROGRAM_INACTIVE/);
  assert.equal(f.calls.length, 1);
});

test("a forged peer in one message rolls back the entire effect batch", async t => {
  const f = await fixture(t, { active(ctx, receipt) {
    const parsed = JSON.parse(receipt.body);
    parsed.messages.push({ to: "source", type: "result", body: "58", replyTo: null });
    receipt.body = JSON.stringify(parsed);
  } });
  await f.dispatch();
  assert.equal(f.inspect().tasks[1].state, "failed");
  assert.equal(f.inspect().messages.length, 1);
});

test("an unapproved workspace delta cannot pass verification", async t => {
  const f = await fixture(t, { active(ctx) { fs.writeFileSync(path.join(ctx.cwd, "batch.json"), "[]"); } });
  assert.equal((await f.dispatch()).reason, "WORKSPACE_SCOPE_CHANGED");
  assert.equal(f.inspect().tasks[1].state, "failed");
  assert.equal(f.inspect().messages.length, 1);
});

test("only acknowledged controls on the current turn, interruption requires terminal evidence", async t => {
  const actions = [];
  const f = await fixture(t, { stage: "interrupted", active: async ctx => {
    ctx.controls(async action => { actions.push(action); });
    const s = f.service();
    const act = (verb, msg) => s.controlProgram(f.id, f.taskId, verb, msg);
    assert.equal(s.inspectProgram(f.id, f.taskId).controls.interrupt, true);
    await assert.rejects(act("pause"), /CONTROL_UNAVAILABLE/);
    await assert.rejects(act("steer", "Bearer sensitive"), /SECRET_IN_CONFIGURATION/);
    assert.equal((await act("steer", "Include units")).terminal, false);
    assert.equal((await act("interrupt")).terminal, false);
    assert.equal(s.inspectProgram(f.id, f.taskId).stage, "started");
    await assert.rejects(act("interrupt"), /STALE_PROGRAM/);
  } });
  const result = await f.dispatch();
  assert.equal(result.completion, "interrupted");
  assert.deepEqual(actions, ["steer", "interrupt"]);
  assert.equal(f.inspect().failure, "PROGRAM_INTERRUPTED");
  assert.equal(f.inspect().events.filter(e => e.type === "program.control-ack").length, 2);
  assert.equal(f.inspect().tasks[1].dispatch.usage.tokens.totalTokens, 13);
  await assert.rejects(f.service().controlProgram(f.id, f.taskId, "interrupt"), /CONTROL_UNAVAILABLE/);
});

test("MAS cancellation does not assert a provider interruption or apply late messages", async t => {
  const f = await fixture(t, { active() {
    assert.equal(f.service().control(f.id, "cancel").nativeInterrupted, false);
  } });
  await f.dispatch();
  assert.equal(f.inspect().state, "cancelled");
  assert.equal(f.inspect().messages.length, 1);
  assert.equal(f.service().inspectProgram(f.id, f.taskId).providerTerminal, "completed");
});

test("empty quota releases capacity and waits for explicit fresh approval before a first submission", async t => {
  let empty = true;
  const f = await fixture(t, { before() { if (empty) throw Object.assign(Error(), { code: "QUOTA_UNAVAILABLE" }); } });
  const result = await f.dispatch();
  assert.equal(result.reason, "QUOTA_UNAVAILABLE");
  assert.equal(result.stage, "waiting-quota");
  assert.equal(f.inspect().events.some(e => e.type === "program.submitting"), false);
  assert.equal(f.inspect().messages.length, 1);
  assert.equal(f.inspect().usage.nativeDispatches, 0);
  f.restart();
  await f.recover();
  assert.equal(f.calls.length, 1);
  empty = false;
  assert.equal((await f.dispatch()).stage, "completed");
  assert.equal(f.inspect().usage.nativeDispatches, 1);
  assert.equal(f.inspect().events.filter(e => e.type === "program.submitting").length, 1);
});

test("CLI requires its own exact init, result and process exit, with no reasoning in events", () => {
  const { receiver } = require("../src/agent-integration/program-antigravity");
  const sessionId = randomUUID(), requestId = randomUUID();
  const events = [];
  const r = receiver({ cwd: "/fixture", sessionId, requestId, driver: agy, emit: (type, data) => events.push({ type, data }) },
    [], {}, [], () => 123);
  const init = { cwd: "/fixture", model: agy.model, permission_mode: "request-review", conversation_id: sessionId };
  assert.throws(() => r.receive({ event: "init", init: { ...init, cwd: "/other" } }), /EFFECTIVE_CONFIG_MISMATCH/);
  const ok = receiver({ cwd: "/fixture", sessionId, requestId, driver: agy, emit: (type, data) => events.push({ type, data }) },
    [], {}, [], () => 123);
  ok.receive({ event: "init", init });
  assert.throws(() => ok.finish({ code: 0 }), /NO_TERMINAL_RECEIPT/);
  assert.equal(events[1].data.identitySource, "local-invocation");
  assert.equal(events[1].data.turnId, requestId);
  ok.receive({ event: "step_update", step_update: { conversation_id: sessionId, step_type: "reasoning", text_delta: "private" } });
  assert.equal(events.length, 2);
  assert.throws(() => ok.receive({ event: "result", result: { conversation_id: randomUUID() } }), /TURN_MISMATCH/);
  const terminal = { event: "result", result: { conversation_id: sessionId, status: "SUCCESS" } };
  ok.receive(terminal);
  assert.throws(() => ok.receive(terminal), /TURN_MISMATCH/);
  assert.equal(ok.finish({ code: 1 }).stage, "failed");
  assert.equal(ok.finish({ code: 0 }).stage, "completed");
});

test("live delta preview is scoped and redacted, persistent replay contains only size and item", async t => {
  let preview;
  const f = await fixture(t, { active(ctx) {
    ctx.emit("output", { itemId: "response", chars: 20, delta: "Answer Bearer example" });
    assert.equal(f.service().inspectProgram(f.id, f.taskId).output, undefined);
    preview = f.service().inspectProgram(f.id, f.taskId, { content: true }).output;
  } });
  await f.dispatch();
  assert.equal(preview, "Answer [redacted]");
  const row = f.service().replay(f.id).find(e => e.type === "program.output");
  assert.deepEqual(row.detail, { itemId: "response", chars: 20 });
  assert.equal(f.service().inspectProgram(f.id, f.taskId, { content: true }).output, undefined);
  assert.equal(f.service().resources(f.id).providerMeasurements.length, 1);
});

test("resource projection keeps the latest thread total, never adds children or quota", () => {
  const { resources } = require("../src/mas/activity");
  const tasks = [13, 21].map((totalTokens, index) => ({ id: index, native: { client: "codex", bindingId: "s",
    sessionId: "thread", turnId: "turn" + index, children: [{ usage: { totalTokens: 8 } }],
    observed: { endedAt: index, usage: { scope: "thread", tokens: { totalTokens } } } } }));
  const result = resources({ graph: { tasks }, usage: { knownTokens: 7, nativeDispatches: 2 } });
  assert.equal(result.runtime.knownTokens, 7);
  assert.equal(result.providerMeasurements.length, 1);
  assert.equal(result.providerMeasurements[0].tokens.totalTokens, 21);
  assert.equal(result.providerMeasurements[0].billedAmount, null);
});
