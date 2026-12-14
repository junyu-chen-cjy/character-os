"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { createMasRuntime } = require("../src/mas/runtime");
const { agentSpec, capabilities, driverIssues, resolveTools, toolRegistry } = require("../src/mas/agent-spec");
const workshop = require("../src/mas/architecture-experiment");

const selection = { profileId: "fixture", identity: "fixed", model: "fixture", effort: "low" };
const projectId = "architecture";
const response = value => ({ content: JSON.stringify(value), usage: { total: 20 }, reportedModel: "fixture" });
const edge = (type, from, to) => ({ type, from, to });
const role = (id, grants = [], extra = {}) => ({ id, layer: "L2", identity: id, permissionPolicy: { grants }, ...extra });
const task = (api, agentId, extra = {}) => api.task({ agentId, name: "work", input: "Provide a result", ...extra });
const childPolicy = { allowManagedSubagents: true, roles: ["child"] };

function runtime(t, options = {}) {
  const r = createMasRuntime({ filename: ":memory:", model: async () => response({ spawn: "child" }),
    recipes: {}, ...options });
  t.after(() => r.close());
  return r;
}

function setup(t, roles, edges, recipe, options = {}) {
  const r = runtime(t, { recipes: { test: { version: 1, ...recipe } }, ...options });
  const service = r.architecture(projectId);
  const bindings = roles.map(value => {
    const s = service.save("role", value);
    return { key: s.id, specId: s.id, version: s.version };
  });
  const template = service.save("template", { id: "sample", bindings, edges });
  const plan = { mode: "manual", id: template.id, version: 1 };
  const start = (extra = {}) => r.create({ projectId, recipe: "test", mode: "hybrid", plan,
    permissions: [...new Set(roles.flatMap(s => s.permissionPolicy.grants))], model: selection, limits: workshop.limits, ...extra });
  return { service, r, start, plan };
}

test("immutable revisions and project isolation survive re-open, edits and tombstones", async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "architecture-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const filename = path.join(dir, "runtime.sqlite");
  const recipes = { test: { version: 1, start(api) { task(api, api.spawn({ binding: "one", goal: "original" })); }, complete() {} } };
  const r = createMasRuntime({ filename, recipes });
  const s = r.architecture(projectId);
  const first = s.save("role", role("one"));
  const ref = s.save("template", { id: "sample", bindings: [{ key: "one", specId: "one", version: 1 }], edges: [] });
  const id = r.create({ recipe: "test", projectId, plan: { id: ref.id, version: 1, mode: "manual" },
    mode: "single-agent", permissions: [], limits: workshop.limits, model: selection });
  s.save("role", { ...first, identity: "second" }, 1);
  assert.throws(() => s.save("role", first, 1), /VERSION_CONFLICT/);
  assert.equal(s.copy("role", "one", "cloned").identity, "second");
  assert.equal(s.list("role", "L2").length, 2);
  assert.deepEqual(s.read("role", "one", 1), first);
  const portable = s.exportConfig("role", "one", 1);
  assert.deepEqual(r.architecture("other").importConfig("role", portable), first);
  assert.throws(() => s.importConfig("role", '{"id":"injected","verified":true}'), /INVALID_CONTRACT/);
  s.remove("role", "one", 2);
  assert.equal(s.read("role", "one"), null);
  r.close();
  const reopened = runtime(t, { filename, recipes });
  assert.equal((await reopened.drive(id)).state, "completed");
  const view = reopened.architecture(projectId).inspect(id, { content: true });
  assert.equal(view.tasks[0].dispatch.role.identity, "one");
  assert.equal(view.instances[0].binding.version, 1);
  assert.throws(() => reopened.architecture("other").inspect(id), /PERMISSION_SCOPE/);
  assert.equal(reopened.architecture("other").read("role", "cloned"), null);
});

test("all three drivers are layer independent, hard constraints fail closed, discovery cannot promote declarations", () => {
  for (const layer of ["L1", "L2", "L3"]) {
    for (const kind of ["api", "native", "programmable"]) {
      const spec = agentSpec({ ...role("agent"), layer, driver: { kind, ...(kind === "api" ? {} : { provider: "codex" }) } });
      assert.deepEqual(agentSpec(JSON.parse(JSON.stringify(spec))), spec);
      assert.equal(spec.driver.kind, kind);
    }
  }
  for (const provider of ["codex", "antigravity"]) {
    const driver = { kind: "native", provider, controls: ["disableNativeSubagents"] };
    const native = agentSpec({ ...role("operator"), driver, permissionPolicy: { readOnly: true },
      delegationPolicy: { allowNativeSubagents: false } });
    assert.deepEqual(driverIssues(native, { disableNativeSubagents: true }), ["HARD_REQUIREMENT:disableNativeSubagents", "HARD_REQUIREMENT:readOnly"]);
    assert.equal(capabilities(driver).features.readOnly.control, "advisory");
    assert.equal(capabilities(driver).features.nativeSubagents.status, provider === "codex" ? "verified" : "unknown");
  }
  assert.equal(capabilities({ kind: "native", provider: "antigravity" }).features.artifacts.status, "declared");
  assert.equal(capabilities({ kind: "programmable", provider: "codex" }).adapter, false);
  assert.equal(capabilities({ kind: "api" }, { configureTools: false }).features.configureTools.status, "unsupported");
});

test("manual cannot add actors or edges, template changes can only omit optional roles", t => {
  const { r, service, start, plan } = setup(t, [role("one"), role("two")], [], {
    start(api) { api.spawn({ definition: { role: "unknown" }, goal: "unknown" }); },
  });
  assert.throws(() => start(), /UNPLANNED_BINDING/);
  const config = service.read("template", plan.id);
  config.bindings[1].optional = true;
  service.save("template", config, 1);
  const ref = { ...plan, version: 2, omit: ["two"] };
  assert.throws(() => service.graph(ref, "planned"), /PERMISSION_SCOPE/);
  const adjusted = service.graph({ ...ref, mode: "template" }, "planned");
  assert.equal(adjusted.nodes.filter(n => n.type === "binding").length, 1);
  assert.ok(adjusted.nodes.every(n => n.state === undefined));
  assert.throws(() => service.save("template", { ...config, edges: [edge("owns", "one", "two"), edge("owns", "two", "one")] }, 2), /TOPOLOGY_CYCLE/);
  assert.throws(() => r.architecture(projectId).save("role", { ...role("x"), driver: { apiKey: "forbidden" } }), /INVALID_CONTRACT/);
  assert.throws(() => service.save("role", { ...role("x"), systemInstructions: "password=forbidden" }), /SECRET_IN_CONFIGURATION/);
});

test("a model cannot create a child without the policy even if legacy spawn is granted", async t => {
  const { r, start } = setup(t, [role("blocked", ["spawn"]), role("child")], [], {
    start(api) { task(api, api.spawn({ binding: "blocked", goal: "limited" })); },
    complete(api, { output }) { api.spawn({ binding: JSON.parse(output).spawn, goal: "bypass" }); },
  });
  const trace = await r.drive(start());
  assert.equal(trace.failure, "MANAGED_DENIED");
  assert.equal(trace.agents.length, 1);
});

test("delegating through another actor or a task-request cannot launder a managed spawn", async t => {
  for (const viaMessage of ["task-request", "evidence", null]) {
    const grants = ["spawn", "delegate", "communicate"];
    const roles = [
      role("blocked", grants, { communicationPolicy: { send: ["task-request", "evidence"] } }),
      role("proxy", ["spawn"], { delegationPolicy: childPolicy, communicationPolicy: { receive: ["task-request", "evidence"] } }),
      role("child"),
    ];
    const { r, start } = setup(t, roles, [edge("owns", "proxy", "child"), edge("delegates", "blocked", "proxy"),
      edge("communicates", "blocked", "proxy")], {
      start(api) {
        const sender = api.spawn({ binding: "blocked", goal: "limited" });
        const receiver = api.spawn({ binding: "proxy", goal: "authorized" });
        api.link(sender, receiver);
        task(api, sender, { name: "ask" });
        if (viaMessage) task(api, receiver, { inboxFrom: [sender] });
      },
      complete(api, { name }) {
        if (name === "ask") {
          if (viaMessage) api.send({ type: viaMessage, key: "ask", to: api.instance("proxy"), body: "spawn child" });
          else task(api, api.instance("proxy"));
        } else api.spawn({ binding: "child", goal: "requested" });
      },
    });
    const trace = await r.drive(start());
    assert.equal(trace.failure, "MANAGED_DENIED");
    assert.equal(trace.agents.length, 2);
  }
});

test("recursive ownership, child permissions and global actor limits are enforced independently", async t => {
  const root = role("root", ["spawn"], { delegationPolicy: childPolicy });
  const child = role("child", ["spawn"], { delegationPolicy: { ...childPolicy, roles: ["leaf"] } });
  const { service, plan } = setup(t, [root, child, role("leaf")], [edge("owns", "root", "child"), edge("owns", "child", "leaf")], {});
  assert.deepEqual(service.validate(plan).map(p => p.code).sort(), ["MANAGED_DEPTH", "REDELEGATION_DENIED"]);
  const blocked = setup(t, [root, role("child", ["publish"])], [edge("owns", "root", "child")], {});
  assert.throws(() => blocked.start(), /PERMISSION_SCOPE/);
  const limited = setup(t, [root, role("child")], [edge("owns", "root", "child")], {
    start(api) { task(api, api.spawn({ binding: "root", goal: "root" })); },
    complete(api) { api.spawn({ binding: "child", goal: "child" }); },
  });
  const result = await limited.r.drive(limited.start({ limits: { ...workshop.limits, agents: 1 } }));
  assert.equal(result.state, "budget-exhausted");
  assert.equal(result.agents.length, 1);
});

test("tool declarations do not confer access, even with a matching legacy permission", t => {
  const tools = { read: () => assert.fail(), write: () => assert.fail() };
  const limited = role("one", ["tool:read", "tool:write"], { toolBindings: ["read"] });
  const { start } = setup(t, [limited], [], {
    start(api) { task(api, api.spawn({ binding: "one", goal: "read" }), { kind: "tool", tool: "write" }); },
  }, { tools });
  assert.throws(() => start(), /TOOL_UNAVAILABLE/);
  const registry = toolRegistry(tools, [{ id: "shell", provider: "codex", kind: "native-tool", description: "native shell" }]);
  const spec = agentSpec({ ...limited, driver: { kind: "native", provider: "codex" }, toolBindings: ["shell"] });
  const result = resolveTools(spec, registry, [], []);
  assert.deepEqual(result.uncontrolled, ["shell"]);
  assert.deepEqual(result.effective, []);
});

test("workshop separates owner, manager, task, communication and tool edges with exact attempt references", async t => {
  const answers = { Commission: { request: "reconcile" }, Coordinate: { spawn: "counter", question: "bookings?" },
    Count: { reserved: 19, reply: "19" }, "Select register": { tool: "capacity" }, Reconcile: { free: 11, report: "11" }, Accept: { free: 11 } };
  const r = runtime(t, { recipes: { workshop: workshop.recipe }, tools: workshop.tools, toolDefinitions: workshop.toolDefinitions,
    model: async ({ messages }) => {
      const data = JSON.parse(messages[1].content);
      const { identity } = data.role;
      assert.match(messages[0].content, new RegExp(identity));
      if (identity === "Room register analyst") {
        assert.equal(data.role.managedSubagents, false);
        assert.deepEqual(data.tools.map(t => t.id), ["capacity"]);
      }
      if (identity === "Reservations analyst") assert.deepEqual(data.tools, []);
      else assert.equal(data.privateState, "");
      const name = { "Reservations analyst": "Count", "Room register analyst": "Select register",
        "Capacity planner": data.task.startsWith("Choose") ? "Coordinate" : "Reconcile",
        "Workshop director": data.task.startsWith("Write") ? "Commission" : "Accept" }[identity];
      return response(answers[name]);
    } });
  const { service, id, plan } = workshop.create(r, selection);
  assert.deepEqual(service.graph(id, "planned"), service.graph(plan, "planned"));
  const initial = service.graph(id, "live");
  assert.equal(initial.nodes.filter(n => n.type === "instance").length, 4);
  service.control(id, "pause");
  assert.equal((await r.drive(id)).state, "paused");
  service.control(id, "resume");
  assert.equal((await r.drive(id)).state, "completed");
  const view = service.inspect(id, { content: true, after: initial.version });
  assert.equal(view.graph.nodes.filter(n => n.type === "instance").length, 5);
  assert.ok(view.events.every(e => e.sequence > initial.version));
  assert.ok(view.graph.nodes.every(n => n.type !== "native-run"));
  const key = name => "agent:" + view.instances.find(a => a.binding.key === name).id;
  for (const [type, from, to] of [["owns", "planner", "counter"], ["manages", "director", "planner"],
    ["communicates", "bookings", "planner"], ["delegates", "director", "planner"]]) {
    assert.ok(view.graph.edges.some(e => e.type === type && e.from === key(from) && e.to === key(to)));
  }
  assert.equal(view.graph.edges.filter(e => e.type === "owns").length, 1);
  assert.equal(view.messages.length, 4);
  assert.ok(view.messages.every(m => m.status === "consumed"));
  const question = view.messages.find(m => m.type === "information-request");
  assert.equal(view.messages.find(m => m.type === "task-response").replyTo, question.id);
  const report = view.messages.find(m => m.type === "result");
  assert.deepEqual(report.tasks, [view.tasks.find(t => t.name === "Verify").taskId]);
  assert.equal(report.decisionRefs.length, 1);
  assert.equal(view.tasks.find(t => t.name === "Verify").assignment.dispatcher, key("director").slice(6));
  assert.equal(service.inspect(id).tasks[0].dispatch.instruction, undefined);
  assert.equal(service.graph(plan, "template").nodes.filter(n => n.type === "binding").length, 5);
});

test("old snapshots remain readable without manufacturing a role or provider history", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mas-v1-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const filename = path.join(dir, "old.sqlite");
  const db = new DatabaseSync(filename);
  db.exec("CREATE TABLE mas_runs(id TEXT PRIMARY KEY, snapshot TEXT NOT NULL)");
  db.prepare("INSERT INTO mas_runs VALUES (?,?)").run("old", JSON.stringify({ id: "old", schema: 1, projectId, sequence: 0,
    graph: { tasks: [], id: "graph" }, topology: { management: [], communication: [] }, agents: [], definitions: [],
    messages: [], blackboard: [], artifacts: [], model: {}, state: "completed" }));
  db.close();
  const r = runtime(t, { filename });
  assert.equal(r.exportTrace("old").state, "completed");
  assert.deepEqual(r.architecture(projectId).inspect("old").graph.nodes, []);
});

test("project prohibitions and pinned model selection reject an incompatible plan before recipe startup", t => {
  const never = { start() { assert.fail("recipe was entered"); } };
  const exec = role("operator", ["execution:codex"], { driver: { kind: "native", provider: "codex" } });
  const native = setup(t, [exec], [], never);
  const policy = { allowNativeSubagents: false };
  assert.deepEqual(native.service.validate(native.plan, { policy }), [{ binding: "operator", code: "HARD_REQUIREMENT:disableNativeSubagents" }]);
  assert.throws(() => native.start({ policy }), /HARD_REQUIREMENT:disableNativeSubagents/);
  assert.throws(() => native.start({ policy: { drivers: ["api"] } }), /DRIVER_SCOPE/);
  const root = setup(t, [role("root", ["spawn"], { delegationPolicy: childPolicy })], [], never);
  assert.throws(() => root.start({ policy: { allowManagedSubagents: false } }), /MANAGED_DENIED/);
  assert.throws(() => root.start({ plan: false }), /INVALID_CONTRACT/);
  const pinned = setup(t, [role("one", [], { driver: { model: "another" } })], [], never);
  assert.throws(() => pinned.start(), /PROFILE_CHANGED/);
});

test("sibling tasks share child call escrow and concurrency, and settled leaves are reclaimed", async t => {
  for (const calls of [1, 2]) {
    const children = ["first", "second"];
    const delegationPolicy = { ...childPolicy, roles: children, maxDirect: 2, maxConcurrent: 1, childBudget: { calls }, reclaim: "on-settlement" };
    const { r, start, service } = setup(t, [role("root", ["spawn", "delegate"], { delegationPolicy }), ...children.map(id => role(id))],
      children.flatMap(id => [edge("owns", "root", id), edge("delegates", "root", id)]), {
        start(api) { task(api, api.spawn({ binding: "root", goal: "lead" }), { name: "launch" }); },
        complete(api, { name }) {
          if (name === "launch") for (const binding of children) task(api, api.spawn({ binding, goal: "work" }));
        },
      });
    const id = start();
    await Promise.all([r.drive(id), r.drive(id)]);
    const view = service.inspect(id);
    assert.equal(view.usage.peakConcurrency, 1);
    assert.equal(view.usage.modelCalls, 1 + calls);
    assert.equal(view.state, calls === 1 ? "budget-exhausted" : "completed");
    assert.equal(view.instances.filter(a => a.state === "reclaimed").length, calls);
  }
});

test("communication requires both a permitted route and a matching type, with no implicit task acceptance", async t => {
  const roles = [role("one", ["communicate"], { communicationPolicy: { send: ["result", "task-request"] } }),
    role("two", [], { communicationPolicy: { receive: ["result"] } })];
  const recipe = {
    start(api) {
      const one = api.spawn({ binding: "one", goal: "sender" });
      api.link(one, api.spawn({ binding: "two", goal: "reader" }));
      task(api, one);
    },
    complete(api) { api.send({ key: "req", to: api.instance("two"), type: "task-request", body: "do work" }); },
  };
  assert.throws(() => setup(t, roles, [], recipe).start(), /RELATION_DENIED/);
  const { r, start, service } = setup(t, roles, [edge("communicates", "one", "two")], recipe);
  const id = start();
  assert.equal((await r.drive(id)).failure, "COMMUNICATION_DENIED");
  assert.equal(service.inspect(id).tasks.length, 1);
  assert.equal(service.inspect(id).messages.length, 0);
});

test("a verifier with independent acceptance cannot certify its own work", async t => {
  const spec = role("one", ["publish", "tool:verify"], { toolBindings: ["verify"], verificationPolicy: { independent: true } });
  const { r, start } = setup(t, [spec], [], {
    start(api) {
      const one = api.spawn({ binding: "one", goal: "review" });
      task(api, one, { kind: "tool", tool: "verify", dependsOn: [task(api, one)] });
    },
    complete(api, { kind }) {
      if (kind === "tool") api.result(api.publish({ type: "result", body: "ok", verification: "verified", claim: "fact" }));
    },
  }, { tools: { verify: () => true } });
  const result = await r.drive(start());
  assert.equal(result.failure, "INDEPENDENT_REVIEW_REQUIRED");
  assert.equal(result.resultRef, null);
});

test("a reopened run fails closed if the tool contract or discovered capability changed", async t => {
  for (const changedTool of [true, false]) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mas-resume-"));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const filename = path.join(dir, "mas.sqlite");
    const options = { filename, tools: { read: () => assert.fail("must not run") },
      recipes: { test: { version: 1, start(api) {
        task(api, api.spawn({ binding: "one", goal: "read" }), { kind: "tool", tool: "read" });
      } } } };
    const r = createMasRuntime(options);
    const s = r.architecture(projectId);
    s.save("role", role("one", ["tool:read"], { toolBindings: ["read"] }));
    s.save("template", { id: "t", bindings: [{ key: "one", specId: "one", version: 1 }], edges: [] });
    const plan = { id: "t", version: 1, mode: "template" };
    assert.deepEqual(s.preview(plan).bindings[0].tools.effective, ["read"]);
    const id = r.create({ projectId, mode: "single-agent", recipe: "test", limits: workshop.limits,
      plan, permissions: ["tool:read"], model: selection });
    r.close();
    const next = runtime(t, { ...options, ...(changedTool
      ? { toolDefinitions: [{ id: "read", kind: "local", description: "replacement" }] }
      : { discover: () => ({ configureTools: false }) }) });
    const trace = await next.drive(id);
    assert.equal(trace.failure, changedTool ? "TOOL_UNAVAILABLE" : "HARD_REQUIREMENT:configureTools");
    assert.equal(trace.usage.modelCalls, 0);
  }
});

test("ownership and delegation alone do not permit replanning another role's task", async t => {
  for (const manages of [false, true]) {
    const root = role("root", ["delegate", "spawn", "organize"], { delegationPolicy: childPolicy });
    const edges = ["owns", "delegates", ...(manages ? ["manages"] : [])].map(type => edge(type, "root", "child"));
    const { r, service, start } = setup(t, [root, role("child")], edges, {
      start(api) { task(api, api.spawn({ binding: "root", goal: "coordinate" }), { name: "lead" }); },
      complete(api, { name, taskId }) {
        if (name !== "lead") return;
        const work = task(api, api.spawn({ binding: "child", goal: "summarize" }));
        api.replan(work, [taskId], "Require the accepted brief");
      },
    });
    const id = start();
    const result = await r.drive(id);
    if (manages) {
      assert.equal(result.state, "completed");
      assert.equal(service.inspect(id).tasks[1].assignment.version, 2);
    } else {
      assert.equal(result.failure, "RELATION_DENIED");
      assert.equal(result.agents.length, 1);
    }
  }
});
