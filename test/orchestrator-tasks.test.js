"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createDelegatedTasks } = require("../src/agent-integration/delegated-tasks");

test("persists dispatches, ignores other turns, and only rebinds a draft on unique matching evidence", async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "character-delegations-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "tasks.json");
  const now = 1795820000000;
  const id = "83d37561-ad88-4371-b021-0f3257df29cd";
  const oldId = "360b9d68-f03c-4e82-af19-7539a0cc66bb";
  const draft = { key: "antigravity:active-draft", clientId: "antigravity", kind: "desktop",
    cwd: "/projects/smoke", projectName: "smoke" };
  let answer = "";
  const storeOptions = { file, now: () => now, readTurns: { antigravity: async thread => [
    { turnId: "first", startedAt: now, prompt: thread === oldId ? "unrelated" : "approved edit",
      answer, status: answer ? "reply_observed" : "inProgress" },
  ] } };
  const store = createDelegatedTasks(storeOptions);
  const task = store.begin(draft, "approved edit", "initial request", [oldId]);
  assert.throws(() => store.begin(draft, "second send", "second request", []), /unresolved/);
  store.update(task.taskId, { stage: "delivered" });

  const reloaded = createDelegatedTasks(storeOptions);
  await reloaded.refresh([], [{ id: oldId, updatedAt: now }]);
  assert.equal(reloaded.get(task.taskId).stage, "delivered");
  await reloaded.refresh([], [{ id, updatedAt: now }]);
  assert.equal(reloaded.get(task.taskId).sessionId, id);
  assert.equal(reloaded.get(task.taskId).stage, "started");
  assert.equal(reloaded.get(task.taskId).request, "initial request");

  answer = "actual reply";
  await reloaded.refresh([{ ...draft, key: `antigravity:${id}`, rawSessionId: id,
    lastEvent: "Stop", updatedAt: now }]);
  assert.equal(reloaded.get(task.taskId).stage, "reply_observed");
  assert.equal(reloaded.get(task.taskId).result, "actual reply");
  assert.equal(reloaded.list()[0].prompt, undefined);
});

test("dispatch consumes one exact persisted approval and fences altered or interrupted attempts", async t => {
  const { digest, exactTarget, planOperations, buildHandoffMessage } = require("../src/agent-integration/dispatch-authorization");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "character-approval-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const options = { requireAuthorization: true, file: path.join(dir, "tasks.json") };
  const store = createDelegatedTasks(options);
  const target = { client: "antigravity", sessionKey: "antigravity:two", cwd: "/fixture" };
  const handoff = { target, instruction: "Polish {{第一步回复原文}}", shareReply: true };
  const confirmation = { action: "send_agent_message", client: "codex", sessionKey: "codex:one", cwd: "/fixture", message: "Read README", handoff };
  const session = { key: "codex:one", clientId: "codex", cwd: "/fixture" };
  const chatOrigin = { planId: "plan-1", sessionId: "chat-1", branchId: "chat-1", userMessageId: "user-1", approvedVersion: digest(confirmation) };
  const send = (ledger, message = confirmation.message, origin = chatOrigin) => ledger.begin(session, message, "request", [], { chatOrigin: origin, handoff }, exactTarget(confirmation));
  assert.throws(() => send(store), /unused approval/);
  const event = { ...chatOrigin, source: "confirmation_card", decision: "approved", at: Date.now(), expiresAt: Date.now() + 60_000,
    operations: planOperations(confirmation) };
  store.recordPlanDecision(event);
  assert.equal(store.recordPlanDecision(event), null);
  assert.throws(() => send(store, "Edited after approval"), /unused approval/);
  assert.throws(() => send(store, undefined, { ...chatOrigin, branchId: "other" }), /unused approval/);
  const parent = send(store);
  store.update(parent.taskId, { stage: "completed", turnId: "actual-native-turn", result: "The real report." });
  const restored = createDelegatedTasks(options);
  assert.throws(() => send(restored), /unused approval/);
  restored.claimHandoff(parent.taskId);
  const prompt = buildHandoffMessage(restored.get(parent.taskId));
  assert.doesNotMatch(prompt, /\{\{/);
  const childSession = { key: target.sessionKey, clientId: target.client, cwd: target.cwd };
  const sendChild = message => restored.begin(childSession, message, "continued request", [], { chatOrigin, parentTaskId: parent.taskId }, target);
  assert.throws(() => sendChild("Wrong source"), /unused approval/);
  const child = sendChild(prompt);
  assert.equal(child.dispatchReceipt.source, "approved_continuation");
  assert.equal(restored.getApproval(chatOrigin.planId).consumed.continuation.taskId, child.taskId);
  restored.recoverInterruptedDispatches();
  assert.equal(restored.get(child.taskId).stage, "unconfirmed");
  assert.equal(restored.get(parent.taskId).handoffStatus, "unconfirmed");
});

test("ignores pre-dispatch turns and fences a stop during asynchronous observation", async () => {
  const id = "83d37561-ad88-4371-b021-0f3257df29cd";
  const now = 1795820000990;
  const session = { key: "codex:" + id, rawSessionId: id, clientId: "codex", kind: "desktop" };
  let release;
  let turns = Promise.resolve([{ turnId: "preexisting", prompt: "same prompt", startedAt: now - 990,
    answer: "old answer", status: "completed" }]);
  const store = createDelegatedTasks({ now: () => now, readTurns: { codex: () => turns } });
  const priorTurnIds = await store.captureBaseline(session);
  const task = store.begin(session, "same prompt", "test request", [], { priorTurnIds });
  store.update(task.taskId, { stage: "delivered" });
  await store.refresh([]);
  assert.equal(store.get(task.taskId).stage, "delivered");

  turns = new Promise(resolve => { release = resolve; });
  const ongoing = store.refresh([]);
  assert.equal(store.stop(task.taskId), true);
  release([{ turnId: "new", prompt: "same prompt", startedAt: now, answer: "new answer", status: "completed" }]);
  await ongoing;
  assert.equal(store.get(task.taskId).result, "");
  assert.equal(store.pending().length, 0);
});

test("an authorized handoff claims completion once and shares only its approved fields", async () => {
  const { advanceHandoffs } = require("../src/agent-integration/delegation-handoff");
  const cwd = "/projects/smoke";
  const store = createDelegatedTasks();
  const task = store.begin({ key: "codex:one", clientId: "codex", cwd }, "first task", "both stages", [], {
    handoff: { target: { client: "antigravity", sessionKey: "antigravity:exact", cwd }, instruction: "Check the frontend." },
  });
  const calls = [];
  const options = { taskStore: store, getCheckpoint: async () => ({ branch: "feature", commit: "abc123" }),
    registry: { delegateMessage: async args => { calls.push(args); return { stage: "delivered", taskId: "next" }; } } };
  store.update(task.taskId, { stage: "reply_observed", result: "private report text" });
  await advanceHandoffs(options);
  assert.equal(calls.length, 0);
  store.update(task.taskId, { stage: "completed" });
  await Promise.all([advanceHandoffs(options), advanceHandoffs(options)]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].sessionKey, "antigravity:exact");
  assert.equal(calls[0].taskDetails.parentTaskId, task.taskId);
  assert.match(calls[0].message, /Check the frontend[\s\S]*Git checkpoint: abc123/);
  assert.doesNotMatch(calls[0].message, /private report text|both stages/);
  assert.equal(store.get(task.taskId).nextTaskId, "next");
});

test("Codex persisted interrupted status needs exact terminal evidence", async () => {
  const { readCodexTurns } = require("../src/agent-integration/codex-adapter");
  const id = "83d37561-ad88-4371-b021-0f3257df29cd";
  const events = new Map();
  const options = {
    query: async () => ({ status: "ok", result: { data: [
      { id: "test-turn", status: "interrupted", startedAt: 1795820000, items: [] },
    ] } }),
    readEnd: async (_threadId, wanted) => {
      assert.deepEqual([...wanted], ["test-turn"]);
      return events;
    },
  };
  assert.equal((await readCodexTurns(id, 1, options))[0].status, "unknown");
  events.set("test-turn", { type: "turn_aborted" });
  assert.equal((await readCodexTurns(id, 1, options))[0].status, "interrupted");
  events.set("test-turn", { type: "task_complete", last_agent_message: "Exact reply." });
  const [completed] = await readCodexTurns(id, 1, options);
  assert.equal(completed.status, "completed");
  assert.equal(completed.answer, "Exact reply.");
});

test("text handoff sends the exact current reply within the approved scope and preserves chat provenance", async () => {
  const { advanceHandoffs } = require("../src/agent-integration/delegation-handoff");
  const store = createDelegatedTasks();
  const chatOrigin = { sessionId: "chat-a", branchId: "chat-a", userMessageId: "user-1", planId: "plan-a" };
  const task = store.begin({ key: "codex:one", clientId: "codex", cwd: "/first" }, "primary", "two steps", [], {
    chatOrigin,
    handoff: { target: { client: "antigravity", sessionKey: "antigravity:two" }, instruction: "Polish this.", shareReply: true },
  });
  const observed = [];
  const options = { taskStore: store, getCheckpoint: () => assert.fail("No Git data authorized"),
    registry: { delegateMessage: async payload => { observed.push(payload); return { stage: "delivered", taskId: "child" }; } } };
  store.update(task.taskId, { stage: "unknown", result: "Interim content" });
  await advanceHandoffs(options);
  assert.equal(observed.length, 0);
  store.update(task.taskId, { stage: "completed", result: "The actual final text." });
  await advanceHandoffs(options);
  assert.equal(observed.length, 1);
  assert.equal(observed[0].sessionKey, "antigravity:two");
  assert.equal(JSON.parse(observed[0].message.split("\n\n").at(-1)), "The actual final text.");
  assert.doesNotMatch(observed[0].message, /Interim content|\/first|Git checkpoint/);
  assert.deepEqual(observed[0].taskDetails, { parentTaskId: task.taskId, chatOrigin });
});

test("historical tool turns and local reports stay paired outside the provider dialogue", () => {
  const { buildChatMessages } = require("../src/chat-context");
  const current = { role: "user", text: "What did it reply?" };
  const messages = [
    { id: "a", role: "user", text: "Normal previous question" },
    { role: "assistant", text: "Out-of-band status", agentEvent: { taskId: "native" } },
    { role: "assistant", text: "Normal previous reply", replyTo: "a" },
    { id: "b", role: "user", text: "Inspect the window of an application." },
    { role: "assistant", text: "Desktop result", steps: [{ computerUse: true }], replyTo: "b" },
    { id: "c", role: "user", text: "Old delegate intent" },
    { role: "assistant", text: "A tool-confirmation plan", steps: [{}], replyTo: "c" },
    current,
  ];
  assert.deepEqual(buildChatMessages(messages, current, { remote: true }), [
    { role: "user", content: "Normal previous question" },
    { role: "assistant", content: "Normal previous reply" },
    { role: "user", content: current.text },
  ]);
  assert.deepEqual(buildChatMessages(messages, current, { remote: true, isolated: true }),
    [{ role: "user", content: current.text }]);
});

test("old unresolved tasks remain queryable without blocking fresh background observation", async () => {
  const oldId = "360b9d68-f03c-4e82-af19-7539a0cc66bb";
  const newId = "83d37561-ad88-4371-b021-0f3257df29cd";
  let now = 1795820000000;
  const read = [];
  const store = createDelegatedTasks({ now: () => now, readTurns: { codex: async id => {
    read.push(id);
    return [{ startedAt: now, turnId: "fresh", prompt: "Fresh", status: "completed", answer: "Done." }];
  } } });
  const begin = id => store.begin({ key: `codex:${id}`, rawSessionId: id, clientId: "codex" }, "Fresh", "", []);
  const old = begin(oldId);
  store.update(old.taskId, { stage: "unconfirmed" });
  now += 100_000_000;
  const fresh = begin(newId);
  store.update(fresh.taskId, { stage: "delivered" });
  const since = now - 86_400_000;
  assert.equal(store.pending()[0].taskId, fresh.taskId);
  assert.deepEqual(store.pending({ since }).map(x => x.taskId), [fresh.taskId]);
  await store.refresh([], [], { since });
  assert.deepEqual(read, [newId]);
  assert.equal(store.get(fresh.taskId).stage, "completed");
  assert.equal(store.get(old.taskId).stage, "unconfirmed");
});
