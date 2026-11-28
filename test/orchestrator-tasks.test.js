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
