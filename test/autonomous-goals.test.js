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

function fixture({ write = true, oneSession = false, simulate, observe, dispatches = 4, grounded = true, shareReport = false, cliReview = false,
  project, collect, planRound, beforePlan, now = Date.now, waitHours, file, preferences, inspectDeliveryMode } = {}) {
  const store = createDelegatedTasks({ requireAuthorization: true, now, file });
  const chosen = (oneSession ? sessions.slice(0, 1) : sessions).map(target =>
    ({ ...target, ...(project ? { pool: target.client } : {}),
      ...(cliReview && target.client === "antigravity" ? { projectReviewOnly: true } : {}) }));
  const scope = { cwd, goal: "Improve the documented usage", success: "Accurate usage example",
    writePaths: write ? ["README.md"] : [], verifyPaths: ["README.md"], openablePaths: [],
    targets: chosen, policy: "balanced", shareReport, wakeCodex: true,
    ...(project ? { planner: { identity: "approved" }, localChecks: true } : {}),
    ...(waitHours ? { waitHours } : {}),
    budget: { dispatches, reworks: dispatches >= 4 && write ? 1 : 0, reroutes: 1, minutes: 10, ...project } };
  const confirmation = { action: "autonomous_goal", goalScope: scope };
  const origin = { planId: "approval", sessionId: "chat", branchId: "chat", userMessageId: "message", approvedVersion: digest(confirmation) };
  const requests = [];
  function approve() {
    const at = now();
    store.recordPlanDecision({ ...origin, at, expiresAt: at + 600_000 + (waitHours || 0) * 3600_000, source: "confirmation_card",
      decision: "approved", operations: planOperations(confirmation) });
  }
  const options = { store, now, nudge() {}, observe: observe || (async () => snapshot), checkFindings: async () => grounded,
    planRound: planRound && (async request => {
      await beforePlan?.();
      request.beforeRequest();
      return planRound(request);
    }),
    context: {
      collect: async () => ({ candidates: chosen.map(target => ({ client: target.client,
        session: { key: target.sessionKey, cwd }, exclusions: [], ...collect?.(target) })), preferences }),
      rank: facts => ({ selected: facts.candidates[0] }),
    },
    registry: {
      inspectDeliveryMode,
      delegateMessage: async args => {
        const goal = store.get(id);
        requests.push({ ...args, purpose: goal.action.purpose });
        const outcome = simulate?.(args, goal);
        if (outcome?.unclaimed) return { deliveryStatus: outcome.unclaimed, error: outcome.error };
        const { client, sessionKey, message, taskDetails } = args;
        const row = { clientId: client, key: sessionKey, cwd };
        assert.throws(() => store.begin(row, "Different message", "", [], taskDetails, args), /outside/);
        const task = store.begin(row, message, "", [], taskDetails, args);
        const queued = outcome?.stage === "queued";
        store.update(task.taskId, { stage: outcome?.stage || (client === "codex" ? "completed" : "reply_observed"),
          ...(queued ? { wake: "manual_wake_required" } : { turnId: `native-${requests.length}` }),
          result: goal.action.purpose === "review" ? JSON.stringify({ check: outcome?.wrongCheck ? "old-turn" : goal.action.challenge,
            verdict: outcome?.blocked ? "blocked" : outcome?.issues ? "issues" : "pass", checked: ["README.md"],
            reason: outcome?.blocked ? "The reviewer cannot launch a browser in its sandbox." : undefined,
            checks: outcome?.blocked ? [] : outcome?.checks ?? ["Checked the actual deliverable"],
            findings: outcome?.issues ? [{ path: "README.md", excerpt: "Run example", issue: "The example omits a required argument." }] : [] }) : (outcome?.report ?? "Work result") });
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

test("foreground-only candidates are excluded before planning, and a cold queue stays claimed across restart", async () => {
  const blocked = fixture({ inspectDeliveryMode: async () => ({ allowed: false }), planRound: () => assert.fail("no executable target") });
  blocked.approve();
  await blocked.start();
  assert.match((await blocked.runUntil(goal => goal.stage === "blocked")).error, /foreground interaction/);
  assert.equal(blocked.requests.length, 0);

  const cold = fixture({ simulate: () => ({ stage: "queued" }), inspectDeliveryMode: async target => ({ allowed: target.client === "codex" }) });
  cold.approve();
  await cold.start();
  const waiting = await cold.runUntil(goal => goal.waitingReason);
  assert.match(waiting.waitingReason, /acknowledged the queue/);
  assert.equal(cold.store.get(waiting.action.taskId).turnId, null);
  const restarted = createAutonomousGoals(cold.options);
  restarted.drive();
  await setImmediate();
  assert.equal(cold.requests.length, 1);
  assert.equal(cold.store.get(id).action.taskId, waiting.action.taskId);
});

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
  const uncertain = fixture({ simulate: (_args, goal) => goal.action.purpose === "work" ? { stage: "unconfirmed" } : undefined });
  uncertain.approve();
  await uncertain.start();
  await uncertain.runUntil(g => g.action?.taskId);
  const restarted = createAutonomousGoals(uncertain.options);
  await uncertain.runUntil(g => g.observedUnsettledDelivery, restarted);
  assert.equal(uncertain.requests.length, 1);
  uncertain.store.update(uncertain.store.get(id).action.taskId, { stage: "completed" });
  await uncertain.runUntil(g => g.stage === "completed", restarted);
  assert.deepEqual(uncertain.requests.map(r => r.purpose), ["work", "review"]);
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

test("project coordination plans a new working turn for missing evidence and hands off real artifacts", async () => {
  const requests = [];
  let exists = false;
  let work = 0;
  const f = fixture({ project: { modelRequests: 4, modelTokens: 36_000 },
    observe: async () => exists ? snapshot : { ...snapshot, files: { "README.md": { state: "absent" } } },
    simulate: (_args, goal) => { if (goal.action.purpose === "work" && ++work === 2) exists = true; },
    planRound: async ({ messages, profile }) => {
      assert.equal(profile.identity, "approved");
      requests.push(JSON.parse(messages[1].content));
      return { content: JSON.stringify({ instruction: "Specific instruction " + requests.length }), usage: { total: 200 } };
    },
  });
  f.approve();
  await f.start();
  const finished = await f.runUntil(g => g.stage === "completed");
  assert.deepEqual(f.requests.map(item => [item.client, item.purpose]),
    [["codex", "work"], ["codex", "work"], ["antigravity", "review"]]);
  assert.match(requests[1].issue, /missing or empty/);
  assert.equal(requests[1].priorTurn.report, null);
  assert.equal(requests[2].files[0].bytes, 5);
  assert.match(f.requests[2].message, /Specific instruction 3/);
  assert.equal(finished.planning.reportedTokens, 600);
  assert.equal(finished.projectEvidence.checkpoint, "commit");
});

test("an exhausted native turn can pass changed files to review without replaying the write", async () => {
  let exists = false;
  const planning = [];
  const f = fixture({ project: { modelRequests: 2, modelTokens: 36_000 }, shareReport: true,
    observe: async () => exists ? snapshot : { ...snapshot, files: { "README.md": { state: "absent" } } },
    simulate: (_args, goal) => {
      if (goal.action.purpose !== "work") return;
      exists = true;
      return { stage: "quota_exhausted", report: "" };
    },
    planRound: async ({ messages }) => {
      planning.push(JSON.parse(messages[1].content));
      return { content: '{"instruction":"Inspect the verified project files"}' };
    },
  });
  f.approve();
  await f.start();
  const done = await f.runUntil(goal => goal.stage === "completed");
  assert.equal(done.steps[0].evidence, "quota_exhausted_with_local_files");
  assert.deepEqual(f.requests.map(i => [i.purpose, i.taskDetails.access]), [["work", "write"], ["review", "read_only"]]);
  assert.equal(planning[1].priorTurn.report, null);
  assert.match(planning[1].issue, /quota_exhausted/);
  assert.match(f.requests[1].message, /priorOutcome":"quota_exhausted"/);
});

test("a verified unsubmitted CLI review resumes the same approved slot after target discovery is repaired", async () => {
  let available = false;
  const f = fixture({ cliReview: true, simulate: args => args.client === "antigravity" && !available
    ? { unclaimed: "failed", error: `Target session "${args.sessionKey}" was not found. Call list_agent_sessions first.` } : undefined });
  f.approve();
  await f.start();
  await f.runUntil(goal => goal.stage === "blocked");
  assert.equal(Object.keys(f.store.getApproval("approval").consumed).length, 1);
  available = true;
  const restarted = createAutonomousGoals(f.options);
  const final = await f.runUntil(goal => goal.stage === "completed", restarted);
  assert.equal(final.dispatchCount, 2);
  assert.deepEqual(f.requests.map(r => r.purpose), ["work", "review", "review"]);
  assert.equal(f.requests[1].message, f.requests[2].message);
  assert.equal(final.preflightRecovery.outcome, "resumed_unsubmitted_review");
});

test("project quota waits for all exhausted windows and refreshes before spending on a planning call", async () => {
  const startAt = Date.now();
  let at = startAt;
  let plans = 0;
  const f = fixture({ project: { modelRequests: 2, modelTokens: 36000 }, now: () => at,
    collect: target => ({ pools: [{ id: target.pool, state: target.client === "codex" && at < startAt + 60_000 ? "exhausted" : "available",
      windows: [30_000, 60_000].map(delay => ({ remaining: at < startAt + delay ? 0 : 80,
        resetAt: new Date(startAt + delay).toISOString() })) }] }),
    planRound: async () => ({ content: JSON.stringify({ instruction: "Approved check " + ++plans }) }),
  });
  f.approve();
  await f.start();
  await f.runUntil(g => g.retryAt);
  assert.equal(f.manager.drive(), startAt + 60_000);
  assert.equal(plans, 0);
  at += 60_000;
  assert.equal((await f.runUntil(g => g.stage === "completed")).planning.requests, 2);
  assert.equal(f.requests[0].pool, "codex");
});

test("an uncertain persisted planning request stops without automatic replay", async () => {
  const f = fixture({ project: { modelRequests: 2, modelTokens: 36000 },
    planRound: async () => assert.fail("Replayed an uncertain request") });
  f.approve();
  await f.start();
  f.store.update(id, { planning: { requests: 1, inFlight: true } });
  assert.match((await f.runUntil(g => g.stage === "blocked")).error, /No automatic replay/);
  assert.equal(f.requests.length, 0);
});

test("a credential failure before transmission consumes no planning or delivery and can resume", async () => {
  let unlocked = false;
  const f = fixture({ project: { modelRequests: 2, modelTokens: 10000 },
    beforePlan() {
      if (!unlocked) throw Object.assign(new Error("Keychain unavailable"), { code: "PLANNING_CREDENTIAL_UNAVAILABLE" });
    },
    planRound: async () => ({ content: '{"instruction":"Check the approved artifact."}' }),
  });
  f.approve();
  await f.start();
  const paused = await f.runUntil(goal => goal.stage === "paused");
  assert.match(paused.error, /credential is unavailable/);
  assert.equal(paused.planning, undefined);
  assert.equal(f.requests.length, 0);
  unlocked = true;
  const restarted = createAutonomousGoals(f.options);
  assert.equal(restarted.control(id, "resume"), true);
  const completed = await f.runUntil(goal => goal.stage === "completed", restarted);
  assert.equal(completed.planning.requests, 2);
  assert.equal(f.requests.length, 2);
});

test("structured check evidence completes the existing approved review without replaying a dispatch", async () => {
  const f = fixture({ project: { modelRequests: 2, modelTokens: 12000 }, oneSession: true,
    simulate: (_args, goal) => goal.action.purpose === "review" ? { checks: [] } : {},
    planRound: async () => ({ content: '{"instruction":"Check the approved artifact."}' }),
  });
  f.approve();
  await f.start();
  const blocked = await f.runUntil(goal => goal.stage === "blocked");
  const task = f.store.get(blocked.action.taskId);
  const raw = JSON.parse(task.result);
  raw.checks = [{ name: "Functional test", verdict: "pass", evidence: "Reload preserved both records." }];
  f.store.update(task.taskId, { result: JSON.stringify(raw) });
  const restarted = createAutonomousGoals(f.options);
  const completed = await f.runUntil(goal => goal.stage === "completed", restarted);
  assert.deepEqual(completed.projectEvidence.checks, ["Functional test · Reload preserved both records."]);
  assert.equal(completed.reviewRecovery.previousEndedAt, blocked.endedAt);
  assert.equal(completed.reviewTaskId, task.taskId);
  assert.equal(completed.steps.length, 2);
  assert.equal(completed.planning.requests, 2);
  assert.equal(f.requests.length, 2);
});

test("structured checks do not let a failed test count toward a successful review", () => {
  const { parseReview } = require("../src/agent-integration/goal-evidence");
  const receipt = { check: "challenge", verdict: "pass", checked: ["README.md"], findings: [],
    checks: ["Syntax passed", { name: "Reload", verdict: "blocked", evidence: "No browser available." }] };
  assert.equal(parseReview(JSON.stringify(receipt), { challenge: receipt.check }, receipt.checked), null);
});

test("a planned goal rechecks background availability before spending or delivering", async () => {
  let clock = Date.now();
  let allowed = false;
  const f = fixture({ project: { modelRequests: 2, modelTokens: 10000 }, now: () => clock,
    inspectDeliveryMode: async () => ({ allowed }),
    planRound: async () => ({ content: '{"instruction":"Check the approved artifact."}' }),
  });
  f.approve();
  await f.start();
  const waiting = await f.runUntil(goal => goal.retryAt);
  assert.equal(waiting.planning, undefined);
  assert.equal(f.requests.length, 0);
  allowed = true;
  clock = waiting.retryAt;
  const completed = await f.runUntil(goal => goal.stage === "completed");
  assert.equal(completed.planning.requests, 2);
  assert.equal(f.requests.length, 2);
});

test("an explicitly planned phase can approve two hours without relaxing the one-shot limit", async () => {
  const project = require("node:fs").realpathSync(require("node:os").tmpdir());
  const candidate = { client: "codex", model: "approved-codex", effort: "high", exclusions: [],
    session: { key: "codex:one", cwd: project } };
  const goal = createAutonomousGoals({
    store: createDelegatedTasks(), observe: async () => snapshot, planRound: async () => assert.fail("preview only"),
    context: { collect: async () => ({ candidates: [candidate] }) },
    registry: { prepareDelegation: async () => ({ confirm: { client: "codex", sessionKey: candidate.session.key,
      cwd: project, selection: { model: candidate.model, effort: candidate.effort } } }) },
  });
  const context = { autonomousRequested: true, originalRequest: "Work on this project",
    goalPlanner: { identity: "fixture", model: "approved-model" } };
  const args = { project, success: "Evidence is checked", verify_paths: ["README.md"] };
  assert.equal((await goal.prepare({ ...args, project_mode: true, max_minutes: 120 }, context)).confirm.goalScope.budget.minutes, 120);
  assert.match((await goal.prepare({ ...args, project_mode: true, max_minutes: 121 }, context)).error, /1–120/);
  assert.match((await goal.prepare({ ...args, max_minutes: 31 }, context)).error, /1–30/);
});

test("a native clipped review requires the exact remaining prompt, byte count and current challenge", async () => {
  const sessionId = "b6aa38ef-3ba2-46a7-94fe-2052161f944d";
  const challenge = "46fde0a3-ce26-4909-a806-6469d31459b8";
  const sessionKey = "antigravity:" + sessionId;
  const before = "Read only the authorized files. ".repeat(6);
  const hidden = "真实文件证据";
  const after = "Return evidence for the current review only. ".repeat(4) + challenge;
  const expected = before + hidden + after;
  const clipped = before + `\n<truncated ${Buffer.byteLength(hidden)} bytes>\n` + after;
  const now = Date.now();
  const turn = { turnId: "new", prompt: clipped.replace("bytes", "characters"), startedAt: now,
    answer: "Actual review reply", status: "reply_observed" };
  const store = createDelegatedTasks({ readTurns: { antigravity: async () => [turn] } });
  store.append({ kind: "goal", taskId: id, action: { taskId: "review", purpose: "review", access: "read_only",
    target: { sessionKey }, challenge } });
  store.append({ taskId: "review", client: "antigravity", goalId: id, stage: "delivered", sessionId, sessionKey,
    priorIds: [], priorTurnIds: ["old"], prompt: expected, sentAt: now });
  for (const invalid of [turn.prompt, clipped.replace(challenge, "wrong challenge"), clipped.replace("18 bytes", "17 bytes")]) {
    turn.prompt = invalid;
    await store.refresh([]);
    assert.equal(store.get("review").stage, "delivered");
  }
  turn.prompt = clipped;
  await store.refresh([]);
  assert.equal(store.get("review").stage, "reply_observed");
  assert.equal(store.get("review").turnId, "new");
  assert.equal(store.get("review").nativeEvidence.completion, "unverified");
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

test("an approved project waits past the active budget, reopens the same ledger, and claims no work twice", async t => {
  const fs = require("node:fs");
  const os = require("node:os");
  const path = require("node:path");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "character-goal-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "delegations.json");
  let clock = Date.now();
  const reset = clock + 60 * 60_000;
  const f = fixture({ file, waitHours: 2, now: () => clock,
    project: { modelRequests: 4, modelTokens: 10000 }, oneSession: true,
    collect: () => ({ pools: [{ id: "codex", state: clock < reset ? "exhausted" : "available",
      windows: [{ remaining: clock < reset ? 0 : 50, resetAt: new Date(reset).toISOString() }] }] }),
    planRound: async () => ({ content: '{"instruction":"Check the exact README."}' }),
  });
  f.approve();
  await f.start();
  const waiting = await f.runUntil(goal => goal.quotaWait);
  assert.equal(waiting.retryAt, reset);
  assert.equal(waiting.quotaWait.activeMs, 600_000);
  assert.equal(f.requests.length, 0);
  const restored = createDelegatedTasks({ file, now: () => clock, requireAuthorization: true });
  const restarted = createAutonomousGoals({ ...f.options, store: restored, registry: {
    delegateMessage: async args => {
      f.requests.push(args);
      const goal = restored.get(id);
      const task = restored.begin({ clientId: args.client, key: args.sessionKey, cwd }, args.message, "", [], args.taskDetails, args);
      restored.update(task.taskId, { stage: "completed", turnId: "real:" + goal.action.number, result: goal.action.purpose === "review"
        ? JSON.stringify({ check: goal.action.challenge, verdict: "pass", checked: ["README.md"], findings: [], checks: ["Ran the approved fixture."] })
        : "Actual report" });
      return { status: "ok" };
    },
  } });
  restarted.drive();
  await setImmediate();
  assert.equal(f.requests.length, 0);
  clock = reset + 60_000;
  for (let i = 0; i < 12 && restored.get(id).stage !== "completed"; i++) {
    restarted.drive();
    await setImmediate();
  }
  assert.equal(restored.get(id).stage, "completed");
  assert.equal(f.requests.length, 2);
  assert.equal(Object.keys(restored.getApproval("approval").consumed).length, 2);
  restarted.drive();
  assert.equal(f.requests.length, 2);
});

test("a tool-blocked review can route to an approved capable reviewer while preserving work", async () => {
  const f = fixture({
    project: { modelRequests: 4, modelTokens: 10000 },
    preferences: [{ client: "codex", capability: "computer_use" }],
    simulate: (args, goal) => ({ blocked: goal.action.purpose === "review" && args.client === "antigravity" }),
    planRound: async () => ({ content: '{"instruction":"Inspect the existing artifact in the approved scope."}' }),
  });
  f.approve();
  await f.start();
  const goal = await f.runUntil(goal => goal.stage === "completed");
  assert.deepEqual(goal.steps.map(step => [step.client, step.evidence]), [
    ["codex", "native_report_and_local_files"], ["antigravity", "verification_tool_blocked"], ["codex", "review_pass"],
  ]);
  assert.equal(goal.reworks, 0);
});
