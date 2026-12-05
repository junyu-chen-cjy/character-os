"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createCharacterRuntime, nextDaily } = require("../src/character-runtime");
const { createDelegatedTasks } = require("../src/agent-integration/delegated-tasks");
const { createRuntimeTools } = require("../src/character-runtime-tools");

const untilIdle = () => new Promise(resolve => setImmediate(resolve));

function setup(t) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "character-runtime-"));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  let time = Date.parse("2026-12-05T12:00:00Z");
  const now = () => time;
  let currentQuota;
  let observeCalls = 0;
  const notices = [];
  const file = path.join(folder, "delegations.json");
  function open() {
    const store = createDelegatedTasks({ file, now, onChange: task => runtime.taskChanged(task) });
    const runtime = createCharacterRuntime({
      store, now, observe: async () => { observeCalls++; }, report: () => "Local report",
      getQuota: () => currentQuota,
      notify: event => notices.push(event),
      setTimer: () => ({}), clearTimer: () => {},
    });
    return { store, runtime };
  }
  return { open, notices, now, advance: ms => { time += ms; },
    setQuota: data => { currentQuota = data; }, observations: () => observeCalls };
}

test("delay and interval share the ledger, coalesce missed runs, and do not replay after restart", async t => {
  const f = setup(t);
  let { store, runtime } = f.open();
  const once = runtime.saveTask(runtime.prepare({ action: "notification", message: "One", trigger: "delay", delay_seconds: 5 }));
  const every = runtime.saveTask(runtime.prepare({ action: "report", trigger: "interval", interval_minutes: 15 }));
  runtime.start();
  f.advance(1000);
  await runtime.tick();
  assert.equal(f.notices.length, 0);
  runtime.stop();
  f.advance(46 * 60000);
  ({ store, runtime } = f.open());
  runtime.start();
  await runtime.tick();
  assert.equal(store.get(once.taskId).stage, "completed");
  assert.equal(store.get(every.taskId).runCount, 1);
  assert.ok(store.get(every.taskId).nextAt > f.now());
  assert.equal(f.notices.length, 2);
  runtime.stop();
  ({ store, runtime } = f.open());
  runtime.start();
  await runtime.tick();
  assert.equal(f.notices.length, 2);
  assert.equal(store.get(every.taskId).budget.modelRequests, 0);
});

test("quota reminders only use fresh windows, deduplicate reset identities, and honor quiet hours", async t => {
  const f = setup(t);
  const { store, runtime } = f.open();
  const task = runtime.saveTask(runtime.prepare({
    action: "notification", message: "Codex reset", trigger: "quota_reset", pool: "codex", window: "short", lead_minutes: 15,
  }));
  const resetAt = new Date(f.now() + 10 * 60000).toISOString();
  const quota = status => ({ services: [{ id: "codex", shortWindow: { status, resetAt } }] });
  f.setQuota(quota("stale"));
  runtime.start();
  await runtime.tick();
  await untilIdle();
  await runtime.tick();
  assert.equal(f.notices.length, 0);
  f.advance(60_000);
  f.setQuota(quota("ok"));
  const hour = new Date(f.now()).getHours();
  store.runtimeSettings({ quiet: { start: hour * 60, end: (hour + 1) * 60 } });
  await runtime.tick();
  await untilIdle();
  await runtime.tick();
  assert.equal(store.get(task.taskId).runCount, 1);
  assert.equal(f.notices.length, 0);
  store.runtimeSettings({ quiet: null });
  f.advance(60_000);
  await runtime.tick();
  await untilIdle();
  await runtime.tick();
  assert.equal(store.get(task.taskId).runCount, 1);
  assert.equal(f.notices.length, 0);
});

test("global pause, cancellation, prerequisites, and interrupted claims fail closed", async t => {
  const f = setup(t);
  const { store, runtime } = f.open();
  const source = store.append({ taskId: "source", client: "codex", stage: "unknown", sentAt: f.now() });
  const dependency = runtime.saveTask(runtime.prepare({ action: "report", trigger: "after_task", dependency: source.taskId }));
  const cancelled = runtime.saveTask(runtime.prepare({ action: "notification", trigger: "delay", delay_seconds: 5, message: "cancel me" }));
  const unknown = runtime.saveTask(runtime.prepare({ action: "notification", trigger: "delay", delay_seconds: 5, message: "uncertain" }));
  store.update(unknown.taskId, { stage: "running" });
  runtime.start();
  const noticesAtPause = f.notices.length;
  runtime.setPaused(true);
  runtime.control(cancelled.taskId, "cancel");
  f.advance(100_000);
  await runtime.tick();
  assert.equal(f.notices.length, noticesAtPause);
  assert.equal(store.runtimeSettings().globalPaused, true);
  assert.equal(store.get(unknown.taskId).stage, "unknown");
  runtime.setPaused(false);
  await runtime.tick();
  assert.equal(store.get(dependency.taskId).stage, "waiting");
  store.update(source.taskId, { stage: "completed" });
  await runtime.tick();
  assert.equal(store.get(dependency.taskId).stage, "completed");
  assert.equal(store.get(cancelled.taskId).stage, "cancelled");
});

test("daily scheduling handles explicit time zones and DST without firing a repeated hour twice", () => {
  const spring = { zone: "America/New_York", time: "02:30" };
  assert.equal(new Date(nextDaily(spring, Date.parse("2026-03-08T00:00:00-05:00"))).toISOString(), "2026-03-09T06:30:00.000Z");
  const fall = { zone: "America/New_York", time: "01:30" };
  const first = nextDaily(fall, Date.parse("2026-11-01T00:00:00-04:00"));
  assert.equal(new Date(first).toISOString(), "2026-11-01T05:30:00.000Z");
  assert.equal(new Date(nextDaily(fall, first, "2026-11-01")).toISOString(), "2026-11-02T06:30:00.000Z");
});

test("natural-language schedule tools require an approved plan and reject a stale modification", async t => {
  const f = setup(t);
  const { store, runtime } = f.open();
  const tools = createRuntimeTools({ runtime, store, now: f.now });
  const args = { action: "report", trigger: "delay", delay_seconds: 8 };
  const tool = tools.create_runtime_task;
  assert.equal((await tool.execute(args, {})).status, "error");
  assert.equal(store.list().length, 0);
  const { confirm } = await tool.prepareConfirmation(args, { originalRequest: "Report in eight seconds." });
  const chatOrigin = { sessionId: "chat_1", branchId: "chat_1", userMessageId: "message_1", planId: "plan_1" };
  const { taskId } = await tool.execute({}, { confirmation: confirm, chatOrigin });
  assert.deepEqual(store.get(taskId).chatOrigin, chatOrigin);
  const edit = tools.modify_runtime_task;
  const changed = await edit.prepareConfirmation({ ...args, task_id: taskId }, { originalRequest: "Change" });
  runtime.control(taskId, "pause");
  await assert.rejects(() => edit.execute({}, { confirmation: changed.confirm }), /changed/);
});

test("a slow Agent reader cannot block another session or cause a paused watch to publish", async () => {
  const { promise, resolve } = Promise.withResolvers();
  const at = Date.now();
  const slow = "360b9d68-f03c-4e82-af19-7539a0cc66bb";
  const fast = "83d37561-ad88-4371-b021-0f3257df29cd";
  const reply = [{ turnId: "reply", startedAt: at, prompt: "probe", status: "completed", answer: "Observed reply" }];
  const store = createDelegatedTasks({ now: () => at, readTurns: { codex: id => id === slow ? promise : reply } });
  const create = id => store.append({ taskId: id, client: "codex", sessionId: id, sessionKey: "codex:" + id, stage: "waiting",
    watchOnly: true, sentAt: at, priorTurnIds: [], result: "", authorization: { expiresAt: at + 60_000 } });
  create(slow);
  create(fast);
  const refreshing = store.refresh([]);
  await untilIdle();
  assert.equal(store.get(fast).stage, "completed");
  assert.equal(store.get(slow).stage, "waiting");
  store.update(slow, { watchPaused: true });
  resolve(reply);
  await refreshing;
  assert.equal(store.get(slow).result, "");
});
