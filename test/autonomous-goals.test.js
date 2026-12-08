"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { setImmediate } = require("node:timers/promises");
const { createAutonomousGoals } = require("../src/agent-integration/autonomous-goals");
const { createDelegatedTasks } = require("../src/agent-integration/delegated-tasks");
const { digest, planOperations } = require("../src/agent-integration/dispatch-authorization");

const cwd = "/fixture";
const id = "goal:approval";
const snapshot = { head: "commit", branch: "test", identity: "project", changed: {},
  files: { "README.md": { state: "file", size: 5, hash: "fixture", mode: 0o644 } } };
const sessions = [
  { client: "codex", sessionKey: "codex:one", cwd, selection: { model: "approved-codex" } },
  { client: "antigravity", sessionKey: "antigravity:two", cwd, selection: { model: "approved-antigravity" } },
];

function fixture({ write = true, oneSession = false, simulate, observe, dispatches = 4, grounded = true } = {}) {
  const store = createDelegatedTasks({ requireAuthorization: true });
  const chosen = oneSession ? sessions.slice(0, 1) : sessions;
  const scope = { cwd, goal: "Improve the documented usage", success: "Accurate usage example",
    writePaths: write ? ["README.md"] : [], verifyPaths: ["README.md"], openablePaths: [],
    targets: chosen, policy: "balanced", shareReport: false, wakeCodex: true,
    budget: { dispatches, reworks: dispatches >= 4 && write ? 1 : 0, reroutes: 1, minutes: 10 } };
  const confirmation = { action: "autonomous_goal", goalScope: scope };
  const origin = { planId: "approval", sessionId: "chat", branchId: "chat", userMessageId: "message", approvedVersion: digest(confirmation) };
  const requests = [];
  function approve() {
    const at = Date.now();
    store.recordPlanDecision({ ...origin, at, expiresAt: at + 600_000, source: "confirmation_card",
      decision: "approved", operations: planOperations(confirmation) });
  }
  const options = { store, nudge() {}, observe: observe || (async () => snapshot), checkFindings: async () => grounded,
    context: {
      collect: async () => ({ candidates: chosen.map(target => ({ client: target.client,
        session: { key: target.sessionKey, cwd }, exclusions: [] })) }),
      rank: facts => ({ selected: facts.candidates[0] }),
    },
    registry: {
      delegateMessage: async args => {
        const goal = store.get(id);
        requests.push({ ...args, purpose: goal.action.purpose });
        const outcome = simulate?.(args, goal);
        if (outcome?.unclaimed) return { deliveryStatus: outcome.unclaimed };
        const { client, sessionKey, message, taskDetails } = args;
        const row = { clientId: client, key: sessionKey, cwd };
        assert.throws(() => store.begin(row, "Different message", "", [], taskDetails, args), /outside/);
        const task = store.begin(row, message, "", [], taskDetails, args);
        store.update(task.taskId, { stage: outcome?.stage || (client === "codex" ? "completed" : "reply_observed"), turnId: `native-${requests.length}`,
          result: goal.action.purpose === "review" ? JSON.stringify({ check: outcome?.wrongCheck ? "old-turn" : goal.action.challenge,
            verdict: outcome?.issues ? "issues" : "pass", checked: ["README.md"],
            findings: outcome?.issues ? [{ path: "README.md", excerpt: "Run example", issue: "The example omits a required argument." }] : [] }) : "Work result" });
        return { status: "ok", taskId: task.taskId };
      },
    },
  };
  const manager = createAutonomousGoals(options);
  const start = () => manager.start({}, { confirmation, chatOrigin: origin });
  async function runUntil(predicate, driver = manager) {
    for (let i = 0; i < 24; i++) {
      driver.drive();
      await setImmediate();
      if (predicate(store.get(id))) return store.get(id);
    }
    assert.fail("Goal did not reach the expected state.");
  }
  return { manager, store, approve, start, requests, runUntil, options };
}

test("one exact approval covers work and verified review; Antigravity's native state stays unknown", async () => {
  const f = fixture();
  assert.equal((await f.start()).status, "error");
  assert.equal(f.requests.length, 0);
  f.approve();
  assert.equal((await f.start()).status, "ok");
  assert.equal((await f.start()).status, "error");
  const finished = await f.runUntil(g => g.stage === "completed");
  assert.equal(f.requests.length, 2);
  assert.deepEqual(finished.steps.map(step => [step.client, step.stage]), [["codex", "completed"], ["antigravity", "reply_observed"]]);
  assert.equal(Object.keys(f.store.getApproval("approval").consumed).length, 2);
  assert.match(finished.result, /completion remains unknown/);
  f.manager.drive();
  assert.equal(f.requests.length, 2);
});

test("real findings can drive a bounded rework, but a reply-only reviewer cannot trigger writes", async () => {
  const f = fixture({ oneSession: true, simulate: (_args, goal) => ({ issues: goal.action.purpose === "review" && !goal.reworks }) });
  f.approve();
  await f.start();
  const finished = await f.runUntil(g => g.stage === "completed");
  assert.equal(finished.reworks, 1);
  assert.deepEqual(f.requests.map(request => request.purpose), ["work", "review", "revise", "review"]);
  assert.match(f.requests[2].message, /example omits a required argument/);
  const uncertain = fixture({ simulate: (_args, goal) => ({ issues: goal.action.purpose === "review" }) });
  uncertain.approve();
  await uncertain.start();
  const blocked = await uncertain.runUntil(g => g.stage === "blocked");
  assert.match(blocked.error, /may still be running/);
  assert.equal(uncertain.requests.length, 2);
  const ungrounded = fixture({ oneSession: true, grounded: false, simulate: (_args, goal) => ({ issues: goal.action.purpose === "review" }) });
  ungrounded.approve();
  await ungrounded.start();
  assert.match((await ungrounded.runUntil(g => g.stage === "blocked")).error, /verifiable evidence/);
  assert.equal(ungrounded.requests.length, 2);
});

test("a rejected quota preflight can reroute, while interrupted acknowledgement and revocation fence dispatch", async () => {
  const f = fixture({ write: false, simulate: args => args.client === "codex"
    ? { unclaimed: "quota_exhausted" } : { stage: "completed" } });
  f.approve();
  await f.start();
  await f.runUntil(g => g.stage === "completed");
  assert.deepEqual(f.requests.map(request => request.client), ["codex", "antigravity", "antigravity"]);
  const uncertain = fixture({ simulate: () => ({ stage: "unconfirmed" }) });
  uncertain.approve();
  await uncertain.start();
  await uncertain.runUntil(g => g.action?.taskId);
  const restarted = createAutonomousGoals(uncertain.options);
  await uncertain.runUntil(g => g.stage === "blocked", restarted);
  assert.equal(uncertain.requests.length, 1);
  const stopped = fixture();
  stopped.approve();
  await stopped.start();
  assert.equal(stopped.manager.control(id, "revoke"), true);
  stopped.manager.drive();
  assert.equal(stopped.requests.length, 0);
});

test("unknown or stale evidence and unrelated working-tree changes cannot complete a goal", async () => {
  const stale = fixture({ simulate: () => ({ wrongCheck: true }) });
  stale.approve();
  await stale.start();
  assert.match((await stale.runUntil(g => g.stage === "blocked")).error, /could not be correlated/);
  let count = 0;
  const outside = fixture({ observe: async () => ++count < 3 ? snapshot : { ...snapshot, changed: { "other.md": " M" },
    files: { ...snapshot.files, "other.md": { state: "file", hash: "other", size: 10 } } } });
  outside.approve();
  await outside.start();
  assert.match((await outside.runUntil(g => g.stage === "blocked")).error, /exceed the approved scope/);
  assert.equal(outside.requests.length, 1);
});

test("missing files, offline targets and expired time stop or reroute without exceeding the approved slots", async () => {
  const missing = fixture({ observe: async () => ({ ...snapshot, files: { "README.md": { state: "absent" } } }) });
  missing.approve();
  await missing.start();
  const noFile = await missing.runUntil(g => g.stage === "blocked");
  assert.equal(noFile.reroutes, 1);
  assert.equal(missing.requests.length, 1);
  const offline = fixture({ write: false, dispatches: 2, simulate: () => ({ unclaimed: "session_unavailable" }) });
  offline.approve();
  await offline.start();
  await offline.runUntil(g => g.stage === "blocked");
  assert.equal(offline.requests.length, 2);
  assert.equal(Object.keys(offline.store.getApproval("approval").consumed).length, 0);
  const unknown = fixture({ simulate: () => ({ stage: "unknown" }) });
  unknown.approve();
  await unknown.start();
  await unknown.runUntil(g => g.action?.taskId);
  unknown.store.update(id, { deadline: Date.now() - 1 });
  assert.match((await unknown.runUntil(g => g.stage === "blocked")).error, /expired/);
  assert.equal(unknown.requests.length, 1);
});

test("a rework excerpt must be present in the unchanged approved file", async t => {
  const fs = require("node:fs/promises");
  const os = require("node:os");
  const path = require("node:path");
  const { createHash } = require("node:crypto");
  const { verifyFindings } = require("../src/agent-integration/goal-evidence");
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "character-goal-evidence-")));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const text = "# Use the correct flag\n";
  const file = path.join(root, "README.md");
  await fs.writeFile(file, text);
  const snapshot = { "README.md": { hash: createHash("sha256").update(text).digest("hex") } };
  assert.equal(await verifyFindings(root, [{ path: "README.md", excerpt: "Use the correct flag" }], snapshot), true);
  assert.equal(await verifyFindings(root, [{ path: "README.md", excerpt: "Old unrelated report" }], snapshot), false);
  await fs.writeFile(file, text + "Changed after the review.\n");
  assert.equal(await verifyFindings(root, [{ path: "README.md", excerpt: "Use the correct flag" }], snapshot), false);
});
