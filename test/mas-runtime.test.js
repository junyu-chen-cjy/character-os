"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createMasRuntime } = require("../src/mas/runtime");
const { bindConfiguredModel } = require("../src/mas/configured-model");
const { experiment, recipes, tools, limits } = require("../src/mas/experiments");

const selection = { profileId: "profile", model: "test-model", effort: "low", identity: "bound" };
const reply = content => ({ content: typeof content === "string" ? content : JSON.stringify(content), usage: { total: 50 } });
const actor = (api, role, options = {}) => api.spawn({ definition: { role }, goal: role, ...options });
const task = (api, agentId, name, options) => api.task({ agentId, name, input: name, ...options });

function fixture(t, recipe, model, options = {}) {
  const runtime = createMasRuntime({ filename: ":memory:", recipes: { test: recipe }, model, ...options });
  t.after(() => runtime.close());
  return runtime;
}

function start(runtime, overrides = {}) {
  return runtime.create({ mode: "centralized", recipe: "test", projectId: os.tmpdir(), limits,
    model: selection, permissions: [], ...overrides });
}

const lastResult = trace => JSON.parse(trace.blackboard.find(entry => entry.id === trace.resultRef).body);

test("coordinator creates independent workers that overlap, then merges only published evidence", async t => {
  let inflight = 0;
  let peak = 0;
  const runtime = fixture(t, null, async ({ messages, selection: bound }) => {
    assert.deepEqual(bound, selection);
    const input = JSON.parse(messages[1].content);
    assert.deepEqual(input.messages, []);
    if (input.task.startsWith("Assign")) {
      return reply({ assignments: [{ shard: "cedar", role: "Cedar analyst" }, { shard: "willow", role: "Willow analyst" }] });
    }
    if (input.task.startsWith("Merge")) {
      assert.equal(input.privateState, "");
      assert.equal(input.evidence.length, 2);
      return reply({ total: 55 });
    }
    assert.equal(input.privateState.includes("cedar"), !input.privateState.includes("willow"));
    assert.equal(input.evidence.length, 0);
    peak = Math.max(peak, ++inflight);
    await new Promise(resolve => setImmediate(resolve));
    inflight--;
    return reply({ subtotal: input.privateState.includes("cedar") ? 35 : 20 });
  }, { recipes, tools });
  const id = start(runtime, experiment.centralized);
  await runtime.drive(id);
  const trace = runtime.exportTrace(id, { evidence: true });
  assert.equal(trace.state, "completed");
  assert.equal(trace.caseId, "ledger-v1");
  assert.equal(peak, 2);
  assert.equal(trace.usage.modelCalls, 4);
  assert.equal(trace.usage.knownTokens, 200);
  assert.equal(trace.topology.management.length, 2);
  assert.equal(lastResult(trace).total, 55);
  assert.equal(trace.blackboard.find(entry => entry.id === trace.resultRef).refs.length, 3);
  assert.ok(trace.agents.every(agent => !Object.hasOwn(agent, "privateState")));
  assert.ok(trace.events.every((event, index) => event.sequence === index + 1));
});

test("single-agent baseline uses the same ledger case and verifier", async t => {
  const runtime = fixture(t, null, async () => reply({ cedar: 35, willow: 20, total: 55 }), { recipes, tools });
  const id = start(runtime, experiment.single);
  await runtime.drive(id);
  const trace = runtime.exportTrace(id, { evidence: true });
  assert.equal(trace.caseId, "ledger-v1");
  assert.equal(trace.agents.length, 1);
  assert.equal(trace.usage.modelCalls, 1);
  assert.equal(lastResult(trace).total, 55);
});

test("one durable project role can create independent instances across runs", async t => {
  const recipe = {
    version: 1,
    start(api, definition) {
      const agentId = api.spawn({ definition, goal: "Experiment" });
      task(api, agentId, "work");
    },
    complete() {},
  };
  const runtime = fixture(t, recipe, async () => reply("ok"));
  const role = { role: "Reviewer", instructions: "Inspect the assigned evidence." };
  const definition = runtime.registerDefinition(os.tmpdir(), role);
  assert.equal(runtime.registerDefinition(os.tmpdir(), role), definition);
  const first = await runtime.drive(start(runtime, { input: definition }));
  const second = await runtime.drive(start(runtime, { input: definition }));
  assert.equal(first.agents[0].definitionId, second.agents[0].definitionId);
  assert.notEqual(first.agents[0].id, second.agents[0].id);
  assert.throws(() => start(runtime, { projectId: "another project", input: definition }), { code: "UNKNOWN_DEFINITION" });
});

test("society turns independently answer peer critiques with causal evidence", async t => {
  const runtime = fixture(t, null, async ({ messages }) => {
    const input = JSON.parse(messages[1].content);
    const facility = input.privateState.includes("room");
    if (input.task.startsWith("Report ONLY")) {
      assert.deepEqual(input.messages, []);
      return reply({ vote: facility ? "A" : "B", observation: {
        constraint: facility ? "accessible" : "speakerAvailable", A: facility, B: !facility,
      }, challenge: "Does your observation rule out the other slot?" });
    }
    assert.deepEqual(input.messages.map(message => message.type), ["evidence", "critique"]);
    assert.equal(input.evidence.length, 2);
    return reply({ vote: facility ? "neither" : "B", reason: "Considered the two observations." });
  }, { recipes, tools });
  const id = start(runtime, experiment.society);
  await runtime.drive(id);
  const trace = runtime.exportTrace(id, { evidence: true });
  assert.equal(trace.state, "completed");
  assert.deepEqual(lastResult(trace).positions.map(row => [row.initial, row.updated]), [["A", "neither"], ["B", "B"]]);
  assert.equal(lastResult(trace).consensus, null);
  assert.equal(lastResult(trace).positionsMatchingEvidence, 1);
  for (const message of trace.messages.filter(item => item.type === "task-response")) {
    assert.equal(trace.messages.find(item => item.id === message.replyTo).type, "critique");
    assert.equal(message.addressing, "direct");
  }
});

test("two inboxes preserve addressed delivery, causal links, idempotency and private context", async t => {
  let recipient;
  let sender;
  let observer;
  let messageId;
  const seen = [];
  const recipe = {
    version: 1,
    start(api) {
      sender = actor(api, "sender", { privateState: "SENDER_SECRET" });
      recipient = actor(api, "recipient", { privateState: "RECIPIENT_SECRET" });
      observer = actor(api, "observer");
      api.link(sender, recipient);
      api.link(recipient, sender);
      const node = task(api, sender, "send");
      task(api, observer, "observe", { dependsOn: [node] });
      task(api, recipient, "receive", { inboxFrom: [sender] });
      task(api, recipient, "after", { dependsOn: [] });
    },
    complete(api, result) {
      if (result.name === "send") {
        const spec = { to: "group", type: "information-request", key: "same", body: "Share public outcome" };
        messageId = api.send(spec);
        assert.equal(api.send(spec), messageId);
      } else if (result.name === "receive") {
        assert.equal(result.input.messages[0].id, messageId);
        api.send({ to: sender, type: "task-response", body: "Public reply", key: "reply", replyTo: messageId });
      }
    },
  };
  const runtime = fixture(t, recipe, async ({ messages }) => {
    seen.push(JSON.parse(messages[1].content));
    return reply("ok");
  });
  const id = start(runtime, { permissions: ["communicate"] });
  await runtime.drive(id);
  const trace = runtime.exportTrace(id, { evidence: true });
  assert.equal(trace.state, "completed");
  assert.equal(trace.messages.length, 2);
  assert.deepEqual(trace.messages[0].recipients, [recipient]);
  assert.equal(trace.messages[1].replyTo, messageId);
  assert.equal(trace.messages[0].consumed.length, 1);
  assert.equal(seen.find(row => row.task === "receive").privateState, "RECIPIENT_SECRET");
  assert.equal(seen.find(row => row.task === "observe").messages.length, 0);
  assert.equal(seen.find(row => row.task === "after").messages.length, 0);
  assert.doesNotMatch(JSON.stringify(trace), /SENDER_SECRET|RECIPIENT_SECRET/);
  assert.equal(runtime.exportTrace(id).messages, undefined);
  await runtime.drive(id);
  assert.equal(seen.length, 4);
});

test("rejected effect batch rolls back evidence, acknowledgement and permission escalation", async t => {
  const recipe = {
    version: 1,
    start(api) {
      task(api, actor(api, "limited", { permissions: ["publish", "spawn", "delegate"] }), "limited");
    },
    complete(api) {
      api.publish({ type: "observation", claim: "inference", body: "should roll back" });
      api.spawn({ definition: { role: "escalation" }, goal: "escalation", permissions: ["tool:write"] });
    },
  };
  const runtime = fixture(t, recipe, async () => reply("ok"));
  const id = start(runtime, { permissions: ["publish", "spawn", "delegate", "tool:write"] });
  await runtime.drive(id);
  const result = runtime.exportTrace(id, { evidence: true });
  assert.equal(result.failure, "PERMISSION_SCOPE");
  assert.equal(result.agents.length, 1);
  assert.equal(result.blackboard.length, 0);
  assert.equal(result.usage.knownTokens, 50);
});

test("blackboard versions and artifact references retain author and causal provenance", async t => {
  const recipe = {
    version: 1,
    start(api) {
      const author = actor(api, "author");
      const first = task(api, author, "draft");
      task(api, author, "revise", { dependsOn: [first] });
    },
    complete(api, { name, input }) {
      if (name === "draft") api.publish({ type: "hypothesis", claim: "hypothesis", body: "v1" });
      else api.publish({ type: "artifact", claim: "inference", body: "v2", supersedes: input.evidence[0].id,
        refs: [input.evidence[0].id], artifact: { locator: "notes/report.json", digest: "fixture-digest" } });
    },
  };
  const runtime = fixture(t, recipe, async () => reply("ok"));
  const id = start(runtime, { permissions: ["publish"] });
  await runtime.drive(id);
  const trace = runtime.exportTrace(id, { evidence: true });
  const [first, revised] = trace.blackboard;
  assert.equal(revised.supersedes, first.id);
  assert.deepEqual(revised.refs, [first.id]);
  assert.equal(revised.version, 2);
  assert.equal(revised.authorId, first.authorId);
  assert.ok(trace.events.some(event => event.attemptId === revised.source));
  assert.equal(trace.artifacts[0].id, revised.artifactId);
});

test("dependency edits reject cycles and persist neither half of an invalid plan", t => {
  const recipe = {
    version: 1,
    start(api) {
      const agent = actor(api, "worker");
      const first = task(api, agent, "first");
      const second = task(api, agent, "second", { dependsOn: [first] });
      api.replan(first, [second]);
    },
  };
  const runtime = fixture(t, recipe);
  assert.throws(() => start(runtime), { code: "DEPENDENCY_CYCLE" });
});

test("parallel workers share model-call and token admission limits", async t => {
  const recipe = {
    version: 1,
    start(api) {
      task(api, actor(api, "one"), "one");
      task(api, actor(api, "two"), "two");
    },
    complete() {},
  };
  let count = 0;
  const runtime = fixture(t, recipe, async () => {
    count++;
    return reply("ok");
  });
  const id = start(runtime, { limits: { ...limits, calls: 1 } });
  const trace = await runtime.drive(id);
  assert.equal(count, 1);
  assert.equal(trace.state, "budget-exhausted");
  assert.equal(trace.tasks.filter(item => item.state === "blocked").length, 1);
  const low = start(runtime, { limits: { ...limits, cost: 20 } });
  assert.equal((await runtime.drive(low)).state, "budget-exhausted");
  assert.equal(count, 1);
  const overrun = fixture(t, recipe, async () => ({ content: "ok", usage: { total: 100_000 } }));
  const result = await overrun.drive(start(overrun, { limits: { ...limits, concurrency: 1 } }));
  assert.equal(result.failure, "PROVIDER_BUDGET_OVERRUN");
  assert.equal(result.usage.modelCalls, 1);
});

test("limits stop recursive spawning and messages before committing results", async t => {
  const recipe = {
    version: 1,
    start(api) {
      const source = actor(api, "source");
      const target = actor(api, "target");
      api.link(source, target);
      task(api, source, "start");
    },
    complete(api) {
      api.spawn({ definition: { role: "child" }, goal: "child" });
      api.send({ to: "group", key: "one", type: "state", body: "one" });
      api.send({ to: "group", key: "two", type: "state", body: "two" });
    },
  };
  const runtime = fixture(t, recipe, async () => reply("ok"));
  const permissions = ["communicate", "spawn"];
  for (const [bound, reason] of [["depth", "DEPTH_BUDGET"], ["agents", "AGENT_BUDGET"], ["messages", "MESSAGE_BUDGET"]]) {
    const id = start(runtime, { permissions, limits: { ...limits, [bound]: bound === "agents" ? 2 : 1 } });
    await runtime.drive(id);
    const trace = runtime.exportTrace(id, { evidence: true });
    assert.equal(trace.failure, reason);
    assert.equal(trace.state, "budget-exhausted");
    assert.equal(trace.agents.length, 2);
    assert.equal(trace.messages.length, 0);
  }
});

test("restart fences a dispatched call and resumes only unfinished independent work", async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mas-crash-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  const filename = path.join(dir, "runtime.sqlite");
  const recipe = {
    version: 1,
    start(api) {
      const agentId = api.spawn({ definition: { role: "worker" }, goal: "worker" });
      api.task({ agentId, name: "prior", input: "prior" });
      api.task({ agentId, name: "uncertain", input: "uncertain" });
      api.task({ agentId, name: "pending", input: "pending" });
    },
    complete() {},
  };
  const childCode = `
    const { createMasRuntime } = require(${JSON.stringify(require.resolve("../src/mas/runtime"))});
    const recipe = { version: 1, ${recipe.start.toString()}, ${recipe.complete.toString()} };
    const runtime = createMasRuntime({ filename: process.argv[1], now: () => 1000, recipes: { test: recipe }, model: async ({ messages }) => {
      if (JSON.parse(messages[1].content).task === "uncertain") process.exit(0);
      return { content: "ok", usage: { total: 50 } };
    } });
    const id = runtime.create(${JSON.stringify({ recipe: "test", projectId: "fixture", mode: "centralized", permissions: [],
      limits: { ...limits, callMs: 200 }, model: selection })});
    console.log(id);
    runtime.drive(id);
  `;
  const child = spawnSync(process.execPath, ["-e", childCode, filename], { encoding: "utf8", timeout: 5000 });
  assert.equal(child.status, 0, child.stderr);
  const id = child.stdout.trim();
  const started = [];
  const runtime = fixture(t, recipe, async ({ messages }) => {
    started.push(JSON.parse(messages[1].content).task);
    return reply("ok");
  }, { filename, now: () => 1201 });
  const trace = await runtime.drive(id);
  assert.deepEqual(started, ["pending"]);
  assert.deepEqual(trace.tasks.map(item => item.state), ["completed", "failed", "completed"]);
  assert.equal(trace.failure, "UNCERTAIN_ATTEMPT");
  assert.equal(trace.usage.modelCalls, 3);
  assert.equal(trace.usage.unknownCalls, 1);
});

test("pause resumes pending work and timeout rejects late completion", async t => {
  const recipe = {
    version: 1,
    start(api) {
      task(api, actor(api, "worker"), "work");
    },
    complete() {},
  };
  let calls = 0;
  let release;
  const runtime = fixture(t, recipe, () => {
    calls++;
    return new Promise(resolve => { release = resolve; });
  });
  const id = start(runtime, { limits: { ...limits, callMs: 20 } });
  runtime.control(id, "pause");
  assert.equal((await runtime.drive(id)).state, "paused");
  assert.equal(calls, 0);
  runtime.control(id, "resume");
  const trace = await runtime.drive(id);
  assert.equal(trace.failure, "CALL_TIMEOUT");
  assert.equal(calls, 1);
  release(reply("too late"));
  assert.deepEqual(await runtime.drive(id), trace);
  runtime.reclaim(id, trace.agents[0].id);
  assert.equal(runtime.exportTrace(id).agents[0].state, "reclaimed");
});

test("concurrent drivers cannot claim the same task and cancellation fences a live result", async t => {
  const recipe = {
    version: 1,
    start(api) {
      task(api, actor(api, "worker"), "work");
    },
    complete() { assert.fail("A cancelled result must not commit."); },
  };
  let calls = 0;
  const runtime = fixture(t, recipe, () => {
    calls++;
    return new Promise(() => {});
  });
  const id = start(runtime);
  const running = runtime.drive(id);
  const observing = await runtime.drive(id);
  assert.equal(observing.state, "running");
  runtime.control(id, "cancel");
  const trace = await running;
  assert.equal(trace.state, "cancelled");
  assert.equal(calls, 1);
});

test("execution proposals use the established exact-target approval flow and do not invoke a model or dispatch", async t => {
  const recipe = {
    version: 1,
    start(api) {
      const agentId = api.spawn({ definition: { role: "native coder", kind: "execution", client: "codex" }, goal: "Read" });
      task(api, agentId, "read docs", { kind: "execution-request" });
    },
  };
  const runtime = fixture(t, recipe, () => assert.fail("Unexpected model call"));
  const id = start(runtime, { permissions: ["execution:codex"] });
  const trace = await runtime.drive(id);
  assert.equal(trace.usage.modelCalls, 0);
  const chat = { prepareCorePlan: async input => {
    assert.equal(input.toolName, "send_agent_message");
    assert.equal(input.args.access, "read_only");
    assert.deepEqual(input.requiredTarget, { client: "codex", cwd: os.tmpdir(), sessionKey: "codex:thread" });
    input.beforePersist();
    return { id: "plan" };
  } };
  const route = { chat, sessionId: "chat", sessionKey: "codex:thread" };
  assert.equal((await runtime.prepareExecutionApproval(id, trace.tasks[0].taskId, route)).id, "plan");
  await assert.rejects(runtime.prepareExecutionApproval(id, trace.tasks[0].taskId, route), { code: "EXECUTION_REQUEST_UNAVAILABLE" });
  assert.ok(runtime.exportTrace(id).events.some(event => event.planId === "plan"));
});

test("profile edit and forged model selections are rejected before resolving credentials", async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mas-model-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  const settingsFile = path.join(dir, "model.json");
  const config = { version: 2, defaultId: "main", profiles: [{ id: "main", name: "model", model: "test",
    baseUrl: "http://localhost:4321", encryptedKey: "", systemPrompt: "", effort: "" }] };
  fs.writeFileSync(settingsFile, JSON.stringify(config));
  const { selection: selected, model } = bindConfiguredModel({ settingsFile, credentials: () => assert.fail("Credentials requested") });
  await assert.rejects(model({ selection: { ...selected, model: "different" } }), { code: "PROFILE_CHANGED" });
  config.profiles[0].baseUrl = "http://localhost:4322";
  fs.writeFileSync(settingsFile, JSON.stringify(config));
  await assert.rejects(model({ selection: selected }), { code: "PROFILE_CHANGED" });
});
