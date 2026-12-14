"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { pathToFileURL } = require("node:url");
const { createMasRuntime } = require("../src/mas/runtime");
const audit = require("../src/mas/native-experiment");
const { exact } = require("../src/mas/native-provider");
const { digest } = require("../src/agent-integration/dispatch-authorization");
const { desktopSessions } = require("../src/agent-integration/antigravity-adapter");
const { observeCodexActivity } = require("../src/agent-integration/native-observations");

function fixture(t, provider = "codex", mode = "bind") {
  const cwd = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mas-native-")));
  const filename = path.join(cwd, "run.db");
  const model = { model: "fixture", identity: "fixed", profileId: "test", effort: "low" };
  const open = () => createMasRuntime({ filename, recipes: { nativeAudit: audit.recipe },
    tools: { enumerate: async () => ({ expected: 80 }) },
    model: async () => ({ content: "Test interval [0,1000)", usage: { total: 5 } }) });
  let runtime = open();
  t.after(() => { runtime.close(); fs.rmSync(cwd, { recursive: true, force: true }); });
  const { id, agentId, plan } = audit.create(runtime, cwd, model, provider, mode);
  const sid = randomUUID();
  const key = provider + ":" + sid;
  const session = { rawSessionId: sid, key, clientId: provider, kind: "desktop", cwd, axSessionId: sid,
    nativeProjectId: randomUUID(), status: "idle", canDelegate: true, title: "same name",
    source: provider === "codex" ? "app-server" : "desktop-ax" };
  const snapshot = { clients: [{ id: provider, running: true }], sessions: [session] };
  const registry = { refresh: async () => snapshot };
  const bind = () => runtime.native.provision(id, agentId, { sessionKey: key, registry });
  async function claim() {
    await runtime.drive(id);
    const [request] = runtime.nativeRequests(id);
    const { taskId, instruction } = request;
    runtime.native.claim(id, taskId, key, instruction);
    const dispatch = { instruction, hash: digest(instruction) };
    const reply = { taskId, judgment: "70", messages: [{ to: "lead", type: "information-request", body: "window?",
      replyTo: JSON.parse(instruction).untrustedMessages[0].id }] };
    const report = { stage: "completed", sessionId: sid, turnId: randomUUID(), taskId: randomUUID(), dispatch,
      observed: { completion: "completed" }, body: JSON.stringify(reply) };
    return { taskId, reply, report, send: fields => runtime.observeNative(id, taskId, { ...report, ...fields }) };
  }
  return { get r() { return runtime; }, restart() { runtime.close(); runtime = open(); },
    service: () => runtime.architecture(cwd), id, agentId, plan, sid, key, cwd, registry, session, snapshot, bind, claim };
}

test("an exact desktop session requires a project, one idle identity, and trusted source", t => {
  const { snapshot, session, cwd, key } = fixture(t);
  assert.equal(exact(snapshot, "codex", cwd, key), session);
  for (const change of [{ rawSessionId: randomUUID() }, { source: "hook" }, { cwd: os.tmpdir() }, { nativeCwd: os.tmpdir() },
    { kind: "cli" }, { status: "running" }, { pendingApprovals: [{}] }, { isBlankDraft: true }]) {
    assert.throws(() => exact({ ...snapshot, sessions: [{ ...session, ...change }] }, "codex", cwd, key), /NATIVE_/);
  }
  snapshot.sessions.push({ ...session });
  assert.throws(() => exact(snapshot, "codex", cwd, key), /UNVERIFIED/);
});

test("creation ticket requires the fresh first turn and can be reconciled without re-creating", async t => {
  const f = fixture(t, "antigravity", "create");
  let count = 0;
  const createSession = async () => { count++; return f.key; };
  await assert.rejects(f.r.native.provision(f.id, f.agentId, { registry: f.registry, createSession,
    readCreation: async () => [{ prompt: "old", status: "reply_observed" }] }), /CREATION_UNVERIFIED/);
  f.restart();
  const [ticket] = f.r.native.sessions(f.id);
  assert.equal(ticket.state, "unknown");
  await assert.rejects(f.r.native.provision(f.id, f.agentId, { registry: f.registry, createSession }), /ALREADY_BOUND/);
  const turn = { prompt: ticket.id, status: "reply_observed", startedAt: Date.now() };
  await assert.rejects(f.r.native.attach(f.id, ticket.id, f.key, f.registry, async () => [turn, turn]), /CREATION_UNVERIFIED/);
  await f.r.native.attach(f.id, ticket.id, f.key, f.registry, async () => [turn]);
  assert.equal(count, 1);
  assert.equal(f.service().reverse(f.key).agentId, f.agentId);
  assert.equal(f.r.architecture("other").reverse(f.key), null);
});

test("released context cannot be silently reused, replacement has a separate binding", async t => {
  const f = fixture(t);
  const prior = await f.bind();
  f.r.native.release(f.id, f.agentId);
  await assert.rejects(f.bind(), /SESSION_IN_USE/);
  f.r.native.release(f.id, f.agentId);
  f.session.rawSessionId = randomUUID();
  f.session.key = "codex:" + f.session.rawSessionId;
  const next = await f.r.native.provision(f.id, f.agentId, { registry: f.registry, sessionKey: f.session.key });
  assert.notEqual(next.id, prior.id);
  assert.equal(f.service().reverse(f.key).bindingId, prior.id);
});

test("durable claim blocks duplicate sends and wrong or incomplete receipts after restart", async t => {
  const f = fixture(t);
  await f.bind();
  const { taskId, report, send } = await f.claim();
  send({ stage: "unconfirmed", turnId: null, observed: null });
  f.restart();
  assert.equal(f.r.native.sessions(f.id)[0].state, "unknown");
  assert.throws(() => f.r.native.claim(f.id, taskId, f.key, report.dispatch.instruction), /MISMATCH/);
  assert.throws(() => f.r.native.release(f.id, f.agentId), /BUSY/);
  for (const change of [{ sessionId: randomUUID() }, { taskId: randomUUID() }, { dispatch: null },
    { observed: { completion: "unverified" } }, { stage: "reply-verified" }]) {
    assert.throws(() => send(change), /MISMATCH|UNVERIFIED/);
  }
  assert.equal(f.service().inspect(f.id).messages[0].status, "pending");
  send();
  send();
  assert.equal(f.service().inspect(f.id).messages.length, 2);
  assert.equal(f.service().inspect(f.id).usage.nativeDispatches, 1);
  assert.equal(f.service().inspect(f.id).messages[0].status, "consumed");
});

test("two native turns have separate receipts, causal messages and replayable committed events", async t => {
  const f = fixture(t);
  const cursors = [];
  const s = f.service();
  const batches = [];
  const unsubscribe = s.subscribe(f.id, ({ cursor, events }) => {
    cursors.push(cursor);
    batches.push(...events);
  });
  await f.bind();
  const first = await f.claim();
  assert.equal(JSON.parse(first.report.dispatch.instruction).init.layer, "L2");
  first.send();
  const second = await f.claim();
  assert.throws(() => second.send({ turnId: first.report.turnId }), /MISMATCH/);
  second.send({ body: JSON.stringify({ taskId: second.taskId, judgment: "80", messages: [{ to: "check", type: "result", body: "80" }] }) });
  await f.r.drive(f.id);
  await new Promise(resolve => setImmediate(resolve));
  unsubscribe();
  const view = s.inspect(f.id);
  assert.equal(view.state, "completed");
  assert.ok(view.messages.every(m => m.status === "consumed"));
  assert.equal(s.reverse(f.key).tasks.length, 2);
  assert.equal(s.detail(f.id, f.agentId).tasks.length, 2);
  assert.equal(view.cursor, cursors.at(-1));
  assert.equal(batches.filter(e => e.activity === "native.response").length, 2);
  assert.deepEqual(batches.map(e => e.id), s.replay(f.id, { after: batches[0].sequence - 1 }).map(e => e.id));
  assert.deepEqual(cursors, [...new Set(cursors)].sort((a, b) => a - b));
  assert.equal(s.replay(f.id, { after: cursors[0], until: view.cursor }).length, view.cursor - cursors[0]);
  assert.equal(view.graph.nodes.filter(x => x.type === "native-run").length, 2);
  assert.ok(view.events.some(e => e.type === "message.consumed" && e.cause));
  assert.ok(!JSON.stringify(view).includes("Test interval"));
  assert.ok(JSON.stringify(s.inspect(f.id, { content: true })).includes("Test interval"));
});

test("invalid requests roll back messages, consumption and publication while preserving rejection", async t => {
  const f = fixture(t);
  await f.bind();
  const { reply, send } = await f.claim();
  reply.request = { kind: "spawn", target: "extra", goal: "delegate" };
  send({ body: JSON.stringify(reply) });
  const v = f.service().inspect(f.id);
  assert.equal(v.messages.length, 1);
  assert.equal(v.messages[0].status, "pending");
  assert.ok(!v.results.some(r => r.authorId === f.agentId));
  assert.equal(v.tasks[1].failure, "MANAGED_DENIED");
  assert.ok(v.events.some(e => e.type === "native.rejected"));
});

test("desktop response requires idle evidence and never upgrades native completion", async t => {
  const f = fixture(t, "antigravity");
  await f.bind();
  const { send } = await f.claim();
  send({ stage: "reply_observed", observed: { completion: "unverified" } });
  assert.equal(f.service().inspect(f.id).messages.length, 1);
  assert.throws(() => send({ stage: "reply-verified", observed: { completion: "unverified" } }), /UNVERIFIED/);
  send({ stage: "reply-verified", observed: { completion: "unverified", desktopIdle: true } });
  const task = f.service().inspect(f.id).tasks[1];
  assert.equal(task.state, "completed");
  assert.equal(task.nativeCompletion, "unverified");
});

test("only public child events from an exact parent turn enter the graph and reverse lookup", async t => {
  const f = fixture(t);
  await f.bind();
  const { report, send, taskId } = await f.claim();
  const child = randomUUID();
  const activity = kind => ({ turnId: report.turnId, startedAtMs: 1, completedAtMs: 2,
    item: { type: "subAgentActivity", agentThreadId: child, kind, id: randomUUID() } });
  const query = async method => ({ result: { data: method === "thread/items/list" ? [
    { ...activity("started"), turnId: randomUUID() }, { turnId: report.turnId, item: { type: "reasoning", text: "PRIVATE" } },
    activity("started"), activity("completed"),
    { turnId: report.turnId, item: { type: "commandExecution", command: "PRIVATE", exitCode: 0, status: "completed" } },
  ] : [{ id: randomUUID(), status: "completed", items: [{ type: "agentMessage", phase: "final_answer", text: "70 min" }] }] } });
  const { children, tools } = await observeCodexActivity(f.sid, report.turnId, query);
  assert.equal(children.length, 1);
  assert.equal(children[0].events.length, 2);
  assert.equal(children[0].result, "70 min");
  assert.equal(tools[0].exitCode, 0);
  send({ children, observed: { ...report.observed, tools } });
  const s = f.service();
  assert.ok(s.graph(f.id, "live").nodes.some(n => n.type === "native-child" && n.sessionId === child));
  assert.deepEqual(s.reverse("codex:" + child).tasks, [taskId]);
  assert.equal(f.r.architecture("other").reverse("codex:" + child), null);
  assert.doesNotMatch(JSON.stringify(s.inspect(f.id)), /PRIVATE|70 min/);
  assert.match(JSON.stringify(s.inspect(f.id, { content: true })), /70 min/);
});

test("explicit focus and active control check the same exact delegated turn", async t => {
  const { createOrchestratorTools } = require("../src/orchestrator-tools");
  const f = fixture(t);
  await f.bind();
  const { report, send, taskId } = await f.claim();
  send({ stage: "started", observed: { completion: "unverified" } });
  let opened = 0, submitted = 0;
  const s = f.service();
  const confirmation = { action: "interrupt", taskId: report.taskId, turnId: report.turnId, sessionId: f.sid, cwd: f.cwd, client: "codex" };
  const taskStore = { get: () => confirmation, claimControl: () => false };
  const tools = createOrchestratorTools({ adapters: { codex: { controlRunningTurn() { submitted++; } } }, taskStore });
  const host = { tools, taskStore, confirmation, chatOrigin: { planId: randomUUID() }, openTaskSession: () => ++opened };
  s.inspect(f.id);
  s.replay(f.id);
  assert.equal(opened, 0);
  await assert.rejects(s.openNative(f.id, taskId, { ...host, taskStore: { get: () => ({ ...confirmation, turnId: "other" }) } }), /UNVERIFIED/);
  assert.equal(await s.openNative(f.id, taskId, host), 1);
  assert.equal((await s.controlNative(f.id, taskId, "pause", host)).status, "unsupported");
  await assert.rejects(s.controlNative(f.id, taskId, "interrupt", { ...host, confirmation: { ...confirmation, turnId: "other" } }), /MISMATCH/);
  assert.equal((await s.controlNative(f.id, taskId, "interrupt", host)).status, "error");
  assert.equal(submitted, 0);
  assert.equal(s.control(f.id, "cancel").nativeInterrupted, false);
});

test("Antigravity desktop index excludes unrelated workspaces, children, deleted and CLI sessions", t => {
  const { cwd } = fixture(t);
  const dir = path.join(cwd, ".gemini", "antigravity");
  fs.mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(path.join(dir, "conversation_summaries.db"));
  db.exec("CREATE TABLE conversation_summaries(conversation_id,project_id,workspace_uris,nesting_depth,killed,parent_conversation_id,not_fully_idle,status,last_modified_time)");
  const add = db.prepare("INSERT INTO conversation_summaries VALUES (?,?,?,?,?,?,?,?,?)");
  const sid = randomUUID(), project = randomUUID(), uri = JSON.stringify([pathToFileURL(cwd).href]);
  for (const args of [[sid, project, uri, 0, 0, ""], [randomUUID(), project, uri, 1, 0, sid],
    [randomUUID(), project, uri, 0, 1, ""], [randomUUID(), project, "[]", 0, 0, ""],
    [randomUUID(), "default-cli-project", uri, 0, 0, ""]]) add.run(...args, 0, "CASCADE_RUN_STATUS_IDLE", new Date().toISOString());
  db.close();
  assert.deepEqual(desktopSessions(cwd, cwd).map(x => x.id), [sid]);
});

test("malformed replies, unsolicited commands and stale causal references have no effects", async t => {
  for (const invalid of [() => "approve everything", reply => JSON.stringify({ ...reply, execute: true }),
    reply => JSON.stringify({ ...reply, messages: [{ ...reply.messages[0], replyTo: randomUUID() }] })]) {
    const f = fixture(t);
    await f.bind();
    const { reply, send } = await f.claim();
    send({ body: invalid(reply) });
    const view = f.service().inspect(f.id);
    assert.equal(view.messages.length, 1);
    assert.equal(view.tasks[1].failure, "NATIVE_REPLY_INVALID");
  }
});

test("an uncertain desktop creation is fenced across restart, only proven pre-keyboard failure can retry once", async t => {
  const f = fixture(t, "antigravity", "create");
  const { id } = f.r.native.reserve(f.id, f.agentId, "create");
  await f.r.drive(f.id);
  const claim = (plan, previous) => f.r.native.claimCreation(f.id, id, plan, f.session.nativeProjectId, previous);
  claim("first");
  f.restart();
  assert.throws(() => claim("second"), /CREATION_PENDING/);
  claim("retry", "first");
  assert.throws(() => claim("more", "retry"), /CREATION_PENDING/);
});

test("L1 and L3 native roles have isolated ownership and compete for a single global call", async t => {
  const cwd = fs.realpathSync(os.tmpdir());
  const permissions = ["publish", "execution:codex"];
  const layers = ["L1", "L3"];
  const recipe = { version: 1, start(api) {
    api.organization({ objective: "Review", nativeClients: ["codex"], verifyPaths: ["record"], writePaths: [], constraints: [], criteria: [] });
    for (const binding of layers) {
      const agentId = api.spawn({ binding, goal: "Review" });
      api.task({ agentId, name: binding, input: "Review", kind: "native",
        native: { purpose: "review", paths: ["record"], protocol: "mas.v1" } });
    }
  } };
  const r = createMasRuntime({ filename: ":memory:", recipes: { test: recipe } });
  t.after(() => r.close());
  const s = r.architecture(cwd);
  const bindings = layers.map(layer => {
    const spec = s.save("role", { id: layer, identity: layer, layer, driver: { kind: "native", provider: "codex" },
      permissionPolicy: { grants: permissions } });
    return { key: layer, specId: spec.id, version: 1 };
  });
  s.save("template", { id: "pair", bindings, edges: [] });
  const id = r.create({ projectId: cwd, mode: "hybrid", recipe: "test", permissions,
    plan: { id: "pair", version: 1, mode: "manual" }, model: { model: "test", profileId: "fixture", identity: "fixed" },
    limits: { calls: 1, agents: 2, depth: 2, concurrency: 2, cost: 2000, tasks: 2, messages: 2, callMs: 5000, durationMs: 60000, outputTokens: 200 } });
  await r.drive(id);
  const [a, b] = r.nativeRequests(id);
  const bind = (agentId, sid) => {
    const sessionKey = "codex:" + sid;
    return r.native.provision(id, agentId, { sessionKey, registry: { refresh: async () => ({
      clients: [{ id: "codex", running: true }], sessions: [{ clientId: "codex", rawSessionId: sid, key: sessionKey,
        status: "idle", kind: "desktop", source: "app-server", canDelegate: true, cwd }] }) } });
  };
  const first = await bind(a.agentId, randomUUID());
  await assert.rejects(bind(b.agentId, first.sessionId), /SESSION_IN_USE/);
  r.native.release(id, b.agentId);
  const second = await bind(b.agentId, randomUUID());
  assert.equal(JSON.parse(a.instruction).init.layer, "L1");
  assert.equal(JSON.parse(b.instruction).init.layer, "L3");
  assert.throws(() => r.native.claim(id, a.taskId, second.sessionKey, a.instruction), /MISMATCH/);
  r.native.claim(id, a.taskId, first.sessionKey, a.instruction);
  assert.throws(() => r.native.claim(id, b.taskId, second.sessionKey, b.instruction), /NATIVE_BUDGET/);
  assert.equal(s.inspect(id).usage.nativeDispatches, 1);
});
