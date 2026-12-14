"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { createMasRuntime } = require("../src/mas/runtime");
const { createDeliberation, createOrganization, organizationRecipe, organizationTool } = require("../src/mas/organization");
const { societyTool } = require("../src/mas/society");
const { limits, debate, consensus, fixtures, availability, comparison, comparisons, centralCheck } = require("../src/mas/society-experiments");

const model = { profileId: "fixture", model: "scripted", identity: "fixture" };
const fact = answer => ({ answer, source: "unit test", detail: "deterministic fixture" });
const verdict = answer => ({ facts: [fact(answer)] });
const reply = (answer, fields) => ({ answer, reason: "observed", refs: [], ...fields });
const adapter = { read: () => ({ evidence: [] }), check: () => verdict("A") };

function setup(t, { respond, input = debate, overrides, tool = adapter, filename = ":memory:", now, hybrid = false, mode } = {}) {
  const prompts = [];
  const config = { filename, now, recipes: { organization: organizationRecipe },
    tools: { "organization-check": organizationTool({ "shared-sites": centralCheck }), society: societyTool({ [input.verifier]: tool }) },
    model: async ({ messages }) => {
      const data = JSON.parse(messages[1].content);
      prompts.push(data);
      const content = await respond(data.discussion, data);
      return { content: JSON.stringify(content), usage: { total: 100 } };
    } };
  let runtime = createMasRuntime(config);
  t.after(() => runtime.close());
  const id = (hybrid ? createOrganization : createDeliberation)(runtime, { projectId: "/fixture", model, input,
    limits: { ...limits, ...overrides }, mode });
  return { id, prompts, get runtime() { return runtime; }, restart() { runtime.close(); runtime = createMasRuntime(config); },
    async drive() { await runtime.drive(id); return runtime.exportTrace(id, { evidence: true }); } };
}

test("isolates briefs, releases peer snapshots after the barrier and records genuine updates only", async t => {
  const runner = setup(t, { respond: (d, data) => {
    assert.equal(data.organization, undefined);
    if (d.stage === "independent") {
      assert.deepEqual(d.peers, []);
      assert.equal(data.messages.length, 0);
      assert.equal((data.privateState.match(/instrument/g) || []).length, 1);
      return reply(d.self === "p1" ? "B" : "A", { note: "SECRET:" + d.self });
    }
    assert.doesNotMatch(JSON.stringify(d.peers), /SECRET/);
    if (d.stage === "challenge") return reply("A", { target: d.peers[0].claim,
      action: { type: "challenge", to: d.peers[0].key, text: "Which measurement?" } });
    if (d.stage === "respond") return reply("A", { action: { type: "reply", to: d.peers[0].key, text: "Read log." } });
    return reply("A");
  } });
  const trace = await runner.drive();
  assert.equal(trace.state, "completed");
  assert.doesNotMatch(JSON.stringify(trace), /SECRET/);
  assert.equal(trace.discussions[0].revisions.length, 1);
  assert.ok(trace.messages.some(m => m.replyTo));
  assert.ok(trace.messages.every(m => m.consumed.length <= 1));
  assert.ok(trace.events.some(e => e.type === "topology.unlink"));
  assert.equal(trace.discussions[0].decision.conclusion, "A");
  assert.equal(runner.runtime.exportTrace(runner.id).discussions[0].claims, undefined);
});

test("an objectively false unanimous answer remains rejected even after unanimous refusal to change", async t => {
  const { drive } = setup(t, { input: consensus, tool: fixtures.keys, respond: () => reply("unique") });
  const trace = await drive();
  const s = trace.discussions[0];
  assert.equal(s.decision.consensus, "false-consensus");
  assert.equal(s.decision.conclusion, "duplicate");
  assert.equal(s.decision.dissent.length, 3);
  assert.equal(s.revisions.length, 0);
  assert.ok(s.claims.every(c => c.verification === "rejected"));
});

test("conflicting authoritative checks and agreement without evidence never pass", async t => {
  for (const facts of [[], [fact("A"), fact("B")]]) {
    const trace = await setup(t, { tool: { ...adapter, check: () => ({ facts }) }, respond: () => reply("A") }).drive();
    assert.equal(trace.resultRef, null);
    assert.equal(trace.discussions[0].outcome, facts.length ? "major-disagreement" : "insufficient-evidence");
    assert.equal(trace.discussions[0].decision.conclusion, null);
  }
});

test("panels restrict communication, invitations spawn isolated specialists and retire replaced members", async t => {
  const input = structuredClone(debate);
  Object.assign(input.deliberation, { protocols: ["independent", "debate"], topology: "panels", maxTopics: 1 });
  input.deliberation.participants[0].invite = true;
  input.deliberation.participants[2].group = "separate";
  const { drive, prompts } = setup(t, { input, respond: d => {
    if (d.stage === "independent" && d.self === "p1") return reply("A", { invite: "check a disputed timestamp", leave: true });
    assert.ok(!d.peers.some(p => p.key === "p3"));
    return reply("A");
  } });
  const trace = await drive();
  const s = trace.discussions[0];
  assert.equal(s.topics.length, 2);
  assert.equal(s.participants.length, 4);
  assert.ok(s.participants.every(p => !p.active));
  const expert = prompts.find(p => p.discussion.self === "p4");
  assert.equal(expert.privateState, "");
  assert.deepEqual(expert.discussion.peers, []);
  assert.equal(expert.discussion.mayInvite, false);
  assert.deepEqual(expert.discussion.requests, []);
});

test("scope rejects forged evidence, off-panel recipients and unapproved native paths", async t => {
  for (const respond of [
    () => reply("A", { refs: ["forged"] }),
    d => reply("A", d.stage === "challenge" ? { action: { type: "ask", to: "p99", text: "x" } } : {}),
  ]) {
    const trace = await setup(t, { respond }).drive();
    assert.equal(trace.resultRef, null);
    assert.equal(trace.messages.length, 0);
    assert.ok(trace.tasks.some(task => task.failure === "PERMISSION_SCOPE"));
  }
  const input = structuredClone(availability);
  input.deliberation.catalog = [{ client: "codex", kind: "implement", paths: ["unauthorized.json"], instruction: "write" }];
  assert.throws(() => setup(t, { input }), /PERMISSION_SCOPE/);
});

test("call and deadline bounds stop incomplete discussion, cancellation fences paused work", async t => {
  const small = setup(t, { respond: () => reply("A"), overrides: { calls: 2 } });
  const exhausted = await small.drive();
  assert.equal(exhausted.state, "budget-exhausted");
  assert.equal(exhausted.resultRef, null);
  let now = 12000;
  const expired = setup(t, { now: () => now, respond: () => reply("A") });
  now += limits.durationMs;
  assert.equal((await expired.drive()).state, "timed-out");
  const paused = setup(t, { respond: () => reply("A") });
  paused.runtime.control(paused.id, "pause");
  assert.equal((await paused.drive()).state, "paused");
  paused.runtime.control(paused.id, "cancel");
  assert.equal((await paused.drive()).state, "cancelled");
});

test("external inspection resumes at the correlated receipt across pause and restart", async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "society-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const input = structuredClone(consensus);
  Object.assign(input, { nativeClients: ["codex"], verifyPaths: ["input.json"] });
  Object.assign(input.deliberation, { maxRequests: 1, catalog: [
    { kind: "inspect", client: "codex", paths: ["input.json"], instruction: "Read input.json" },
  ] });
  const runner = setup(t, { input, filename: path.join(dir, "run.sqlite"), respond: d => reply(d.check ? "duplicate" : "unique", { request: "inspect" }),
    tool: { ...fixtures.keys, check({ evidence }) {
      assert.ok(evidence.some(e => e.type === "artifact"));
      return verdict("duplicate");
    } } });
  await runner.drive();
  const [r] = runner.runtime.nativeRequests(runner.id);
  assert.equal(r.purpose, "review");
  runner.runtime.observeNative(runner.id, r.taskId, { stage: "queued", taskId: "receipt" });
  runner.runtime.control(runner.id, "pause");
  runner.restart();
  assert.equal((await runner.drive()).state, "paused");
  runner.runtime.control(runner.id, "resume");
  assert.equal(runner.runtime.nativeRequests(runner.id)[0].taskId, r.taskId);
  const receipt = { stage: "completed", taskId: "receipt", sessionId: "session", turnId: "turn",
    observed: { completion: "completed" }, artifacts: [{ locator: "input.json", digest: "fixture" }] };
  runner.runtime.observeNative(runner.id, r.taskId, receipt);
  runner.runtime.observeNative(runner.id, r.taskId, receipt);
  const trace = await runner.drive();
  assert.equal(trace.state, "completed");
  assert.equal(trace.tasks.filter(x => x.kind === "native").length, 1);
  assert.equal(trace.artifacts.length, 1);
  assert.equal(trace.discussions[0].requests.length, 1);
  assert.equal(trace.discussions[0].revisions.length, 3);
});

const finding = { severity: "blocker", issue: "wrong count", location: "report.json", reproduce: "recount",
  evidence: "raw numbers", impact: "incorrect total", fix: "merge" };
const artifact = { locator: availability.writePaths[0], digest: "initial" };

test("audit creates one repair from an observed defect and rechecks the changed artifact with fresh reviewers", async t => {
  const input = structuredClone(availability);
  input.deliberation.protocols = ["independent", "peer-review"];
  let fixed = false;
  const tool = {
    read: () => ({ evidence: [{ id: "file", source: "file", text: fixed ? "fixed" : "old", kind: "observation",
      artifact: { ...artifact, digest: fixed ? "new" : "old" } }] }),
    check: ({ organization }) => ({ ...verdict(fixed ? "pass" : "fail"), replaceTask: organization.context.work[0],
      artifacts: [{ ...artifact, digest: fixed ? "new" : "old" }] }),
  };
  const runner = setup(t, { hybrid: true, input, tool, respond: (d, data) => {
    if (!d) {
      if (fixed) assert.ok(data.evidence.some(e => e.type === "decision" && e.body.includes("wrong count")));
      return { reason: "work", jobs: [{ key: "x", role: "writer", kind: "native", after: [], client: "codex",
        purpose: "work", paths: input.writePaths, goal: "write" }] };
    }
    assert.equal(d.evidence[0].text, fixed ? "fixed" : "old");
    assert.doesNotMatch(JSON.stringify(data), /private report/);
    return reply(fixed ? "pass" : "fail", { refs: ["file"], findings: fixed ? [] : [finding], request: fixed ? undefined : "repair" });
  } });
  await runner.drive();
  for (const step of [1, 2]) {
    const [r] = runner.runtime.nativeRequests(runner.id);
    assert.equal(r.purpose, step === 1 ? "work" : "revise");
    fixed = step === 2;
    runner.runtime.observeNative(runner.id, r.taskId, { stage: "completed", taskId: "native" + step,
      sessionId: "session", turnId: "t" + step, observed: { completion: "completed" }, body: "private report",
      artifacts: [{ ...artifact, digest: fixed ? "new" : "old" }] });
    await runner.drive();
  }
  const trace = runner.runtime.exportTrace(runner.id, { evidence: true });
  assert.equal(trace.state, "completed");
  const [draft, revision] = trace.discussions;
  assert.equal(draft.outcome, "defect");
  assert.equal(draft.requests[0].state, "planned");
  assert.equal(draft.evidence[0].current, false);
  assert.equal(trace.blackboard.find(e => e.id === draft.decisionRef).current, false);
  assert.equal(trace.artifacts[0].current, false);
  assert.equal(revision.outcome, "completed");
  assert.equal(revision.previous, draft.id);
  assert.equal(new Set(trace.discussions.flatMap(s => s.participants.map(p => p.id))).size, 4);
  assert.ok(trace.events.some(e => e.type === "task.replaced"));
});

test("an incomplete review or a new artifact digest prevents pass", async t => {
  for (const stale of [true, false]) {
    const tool = { read: () => ({ evidence: [{ id: "file", source: "file", kind: "observation", text: "data", artifact }] }),
      check: () => ({ ...verdict("pass"), artifacts: [stale ? { ...artifact, digest: "other" } : artifact] }) };
    const trace = await setup(t, { input: availability, tool, respond: d => !stale && d.self === "p1" ? {}
      : reply("pass", { refs: ["file"], findings: [] }) }).drive();
    assert.equal(trace.resultRef, null);
    assert.equal(trace.discussions[0].outcome, stale ? "external-unavailable" : "execution-failed");
  }
});

test("a rejected audit format allows one new independent audit, preserving the failed record", async t => {
  let repaired = false;
  const input = structuredClone(availability);
  input.deliberation.protocols = ["peer-review"];
  const runner = setup(t, { input, respond: () => repaired ? reply("pass", { refs: ["file"], findings: [] }) : {},
    tool: { read: () => ({ evidence: [{ id: "file", source: "file", text: "data", kind: "observation" }] }),
      check: () => verdict("pass") } });
  assert.equal((await runner.drive()).state, "failed");
  repaired = true;
  assert.ok(runner.runtime.retryOrganizationPlanning(runner.id));
  const trace = await runner.drive();
  assert.equal(trace.state, "completed");
  assert.deepEqual(trace.discussions.map(s => s.outcome), ["execution-failed", "completed"]);
  assert.equal(trace.discussions[1].retryOf, trace.discussions[0].id);
  assert.equal(runner.runtime.retryOrganizationPlanning(runner.id), false);
});

test("concurrent drives share the same escrow and a hard message budget", async t => {
  const runner = setup(t, { overrides: { messages: 1, concurrency: 2 }, respond: d => reply("A",
    d.stage === "challenge" ? { action: { type: "ask", to: d.peers[0].key, text: "check" } } : {}) });
  await Promise.all([runner.drive(), runner.drive()]);
  const trace = runner.runtime.exportTrace(runner.id, { evidence: true });
  assert.equal(trace.state, "budget-exhausted");
  assert.ok(trace.usage.peakConcurrency <= 2);
  assert.equal(trace.messages.length, 1);
  assert.equal(trace.discussions[0].outcome, "budget-exhausted");
  assert.equal(trace.usage.modelCalls, runner.prompts.length);
  assert.equal(trace.resultRef, null);
});

test("repetition stops before the round ceiling, plenary delivery is once per recipient", async t => {
  const input = structuredClone(debate);
  Object.assign(input.deliberation, { maxRounds: 8, topology: "plenary", protocols: ["debate"] });
  const trace = await setup(t, { input, respond: () => reply("A", { action: { type: "ask", to: "all", text: "same question" } }) }).drive();
  assert.equal(trace.state, "completed");
  assert.ok(trace.discussions[0].round < 8);
  assert.equal(trace.messages.length, 3);
  for (const message of trace.messages) {
    assert.equal(message.addressing, "group");
    assert.equal(new Set(message.consumed.map(m => m.agentId)).size, 2);
  }
});

test("subjective dissent stays conditional and cannot masquerade as verified output", async t => {
  const input = structuredClone(debate);
  input.deliberation.values = true;
  const trace = await setup(t, { input, respond: d => reply(d.self === "p1" ? "A" : "B"),
    tool: { ...adapter, check: () => ({ facts: [] }) } }).drive();
  assert.equal(trace.resultRef, null);
  assert.equal(trace.discussions[0].outcome, "conditional");
  assert.equal(trace.discussions[0].decision.consensus, "value-disagreement");
  assert.ok(trace.discussions[0].decision.dissent.length);
});

const plan = { reason: "one task", jobs: [{ key: "a", kind: "worker", role: "analyst", goal: "choose", after: [] }] };
test("five comparable modes run and keep predictions separate from checked results", async t => {
  for (const mode of comparisons) {
    const { input } = comparison(mode);
    const runner = setup(t, { input, mode, hybrid: ["centralized", "hybrid"].includes(mode), tool: fixtures["shared-sites"],
      respond: (d, data) => d ? reply(d.check ? "C" : "B") : data.organization.context.phase === "plan" ? plan : { result: "C" } });
    const trace = await runner.drive();
    assert.equal(trace.state, "completed", mode);
    assert.equal(trace.mode, mode);
    if (trace.discussions) assert.ok(trace.discussions[0].decision.evaluation.beforeCheck.every(c => !c.correct));
    if (mode === "single-agent") assert.equal(trace.usage.modelCalls, 1);
    if (mode === "independent-ensemble") assert.equal(trace.messages.length, 0);
  }
});

test("organization can consult before planning and consumes a decision without receiving the private debate", async t => {
  const { input } = comparison("hybrid");
  input.deliberation.stage = "before-plan";
  const runner = setup(t, { input, hybrid: true, tool: fixtures["shared-sites"], respond: (d, data) => {
    if (d) return reply("C", { note: "private thought" });
    if (data.organization.context.phase === "plan") {
      assert.ok(data.evidence.some(e => e.type === "decision"));
      assert.doesNotMatch(JSON.stringify(data), /private thought/);
      return plan;
    }
    return { result: "C" };
  } });
  assert.equal((await runner.drive()).state, "completed");
});
