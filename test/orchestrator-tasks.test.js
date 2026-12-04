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
  assert.equal(reloaded.get(task.taskId).stage, "completed");
  assert.equal(reloaded.get(task.taskId).result, "actual reply");
  assert.equal(reloaded.list()[0].prompt, undefined);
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
