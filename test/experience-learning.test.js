"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createMemoryCore } = require("../src/memory/core");
const { createExperienceCore } = require("../src/experience-core");
const { createExperienceTools } = require("../src/experience-tools");
const { createDelegatedTasks } = require("../src/agent-integration/delegated-tasks");
const { createDecisionContext } = require("../src/decision-context");
const { createCharacterRuntime } = require("../src/character-runtime");

function harness(t, directory = fs.mkdtempSync(path.join(os.tmpdir(), "character-experience-"))) {
  const now = () => 1796490000000;
  const memory = createMemoryCore({ directory, now });
  const store = createDelegatedTasks({ file: path.join(directory, "tasks.json"), now });
  const experience = createExperienceCore({ memory, store, now });
  t.after(() => { memory.close(); fs.rmSync(directory, { recursive: true, force: true }); });
  function finish(id, options = {}) {
    return store.append({ taskId: id, client: "codex", stage: "completed", sessionId: "native-thread", turnId: id,
      sentAt: now(), chatOrigin: { sessionId: "chat-a", planId: "plan", experienceAllowed: true },
      authorization: { sessionKey: "codex:test" }, result: "Private actual report token.",
      observedExecution: { model: "observed-model", modelSource: "native_turn", effort: "medium", startedAt: now() - 1000, completedAt: now() },
      ...options });
  }
  return { memory, store, experience, finish, directory, now };
}

test("native completions are observed separately from quality and exact turns are deduplicated", t => {
  const h = harness(t);
  const first = h.finish("first");
  h.finish("duplicated", { turnId: first.turnId });
  h.finish("reply-only", { stage: "reply_observed" });
  h.finish("unknown", { stage: "unknown" });
  h.finish("canceled", { stage: "cancelled" });
  h.finish("temporary", { chatOrigin: { experienceAllowed: false } });
  h.finish("no-native-id", { turnId: null });
  h.experience.syncAll();
  h.experience.syncAll();
  const cards = h.experience.list();
  assert.equal(cards.length, 2);
  assert.ok(cards.every(row => row.samples === 1 && row.completed === 1 && row.accepted === 0 && row.confidence === "limited"));
  assert.equal(h.experience.evidence(first).durationMs, 1000);
  assert.equal(h.experience.evidence(first).usage, null);
  assert.equal(h.experience.evidence(first).quality, null);
  assert.doesNotMatch(JSON.stringify(h.memory.listMemories({ category: "experience" })), /Private actual report/);
  assert.equal(h.memory.listMemories({ isRemoteEndpoint: true, category: "experience" }).items.length, 0);
  assert.throws(() => h.experience.feedbackFor("reply-only", { verdict: "accepted" }), /terminal/i);
});

test("bounded corroboration adjusts only applicable eligible routes and disabled/deleted Memory is inert", async t => {
  const h = harness(t);
  const subject = { client: "codex", model: "observed-model", effort: "medium", session: { status: "idle" },
    pools: [], preferences: [], exclusions: [], quotaState: "unknown" };
  const alternate = { ...subject, client: "antigravity", quotaState: "available", model: "other" };
  const context = createDecisionContext({ getExperienceRanker: h.experience.ranker });
  const select = (args = {}, useExperience = true) => context.rank({
    candidates: [subject, alternate], performance: [],
  }, { capability: "frontend", ...args }, { useExperience });
  for (const id of ["one", "two"]) {
    h.finish(id);
    h.experience.feedbackFor(id, { verdict: "accepted", taskType: "frontend" });
  }
  assert.equal(select().selected.client, "antigravity");
  h.finish("three");
  h.experience.feedbackFor("three", { verdict: "accepted", taskType: "frontend" });
  assert.equal(select().selected.client, "codex");
  assert.ok(select().experienceRefs.some(ref => ref.samples === 3 && ref.accepted === 3));
  assert.equal(select({ client: "antigravity" }).selected.client, "antigravity");
  assert.equal(select({}, false).selected.client, "antigravity");
  subject.exclusions = ["quota_exhausted"];
  assert.equal(select().selected.client, "antigravity");
  subject.exclusions = [];
  for (const row of h.experience.list().filter(card => ["agent", "model"].includes(card.category))) {
    h.memory.forgetMemory({ id: row.id });
  }
  h.experience.syncAll();
  assert.equal(select().selected.client, "antigravity");
  assert.equal(h.experience.list().length, 0);
});

test("user strategies and failure corrections persist across reopen without turning infrastructure into model quality", t => {
  const h = harness(t);
  h.finish("network-failure", { stage: "failed" });
  h.experience.feedbackFor("network-failure", { verdict: "rejected", cause: "network", taskType: "coding" });
  assert.equal(h.experience.evidence(h.store.get("network-failure")).quality, null);
  assert.equal(h.experience.evidence(h.store.get("network-failure")).cause, "network");
  assert.ok(h.experience.list().some(row => row.category === "recovery"));
  const strategy = h.experience.saveStrategy({ client: "codex", model: "observed-model", taskType: "coding",
    category: "preference", direction: "prefer", note: "Prefer the observed provider for small coding changes.", pinned: true }).memory;
  h.experience.saveStrategy({ client: "antigravity", taskType: "coding", category: "workflow", direction: "prefer",
    note: "Prefer this client for coding with either pool and any model." });
  h.experience.saveStrategy({ client: "codex", pool: "codex", taskType: "review", category: "workflow", direction: "avoid",
    note: "Avoid a specific quota pool for this class of review." });
  h.memory.close();
  const memory = createMemoryCore({ directory: h.directory, now: h.now });
  t.after(() => memory.close());
  const store = createDelegatedTasks({ file: path.join(h.directory, "tasks.json") });
  const reopened = createExperienceCore({ memory, store, now: h.now });
  const candidate = { client: "codex", model: "observed-model" };
  assert.equal(reopened.related(candidate, { capability: "coding" }).score, 4);
  assert.equal(reopened.related(candidate, { capability: "frontend" }).score, 0);
  assert.equal(reopened.related({ ...candidate, model: "different" }, { capability: "coding" }).score, 0);
  assert.equal(reopened.related({ client: "antigravity" }, { capability: "coding" }).score, 3);
  assert.equal(reopened.related(candidate, { capability: "review", pool: "codex" }).score, -4);
  assert.equal(reopened.related(candidate, { capability: "review" }).score, 0);
  memory.updateMemory(strategy.id, { status: "archived" });
  assert.equal(reopened.related(candidate, { capability: "coding" }).score, 0);
});

test("feedback requires exact provenance and approval; display data stays outside the model result", async t => {
  const h = harness(t);
  const tools = createExperienceTools({ experience: h.experience, memory: h.memory, store: h.store });
  h.finish("sample-a");
  h.finish("sample-b");
  const tool = tools.record_task_feedback;
  const ctx = { sessionId: "chat-a", originalRequest: "This one is good.", isRemoteEndpoint: true };
  assert.equal((await tool.prepareConfirmation({ verdict: "accepted" }, ctx)).status, "error");
  assert.equal((await tool.prepareConfirmation({ task_id: "sample-a", verdict: "accepted" }, { ...ctx, sessionId: "foreign" })).status, "error");
  assert.equal((await tool.execute({}, ctx)).status, "error");
  const prepared = await tool.prepareConfirmation({ task_id: "sample-a", verdict: "accepted" }, ctx);
  assert.equal((await tool.execute({}, { ...ctx, confirmation: prepared.confirm })).status, "ok");
  assert.equal(h.store.get("sample-a").experienceFeedback.verdict, "accepted");
  assert.equal(h.store.get("sample-b").experienceFeedback, undefined);
  assert.equal(tools.list_experiences.localResult, true);
  assert.doesNotMatch(tools.list_experiences.execute({}, ctx).localText, /Private actual report/);
});

test("metadata updates on a completed task do not replay its native completion notice", () => {
  const notices = [];
  const store = createDelegatedTasks();
  const runtime = createCharacterRuntime({ store, notify: item => notices.push(item), observe: async () => {},
    setTimer: () => ({}), clearTimer: () => {} });
  runtime.start();
  const task = { taskId: "old", client: "codex", stage: "completed" };
  runtime.taskChanged({ ...task, handoffStatus: "delivered" }, task);
  assert.equal(notices.length, 0);
  runtime.taskChanged(task, { ...task, stage: "started" });
  assert.equal(notices.length, 1);
  runtime.taskChanged({ ...task, title: "new title" }, task);
  assert.equal(notices.length, 1);
  runtime.stop();
});

test("a verified available model and effort can be recommended from corroborated evidence, never replacing an explicit model", t => {
  const h = harness(t);
  for (const id of ["model-one", "model-two", "model-three"]) {
    h.finish(id);
    h.experience.feedbackFor(id, { verdict: "accepted", taskType: "coding" });
  }
  const candidate = { client: "codex", model: "default-model", effort: "low", session: { status: "idle" },
    quotaState: "available", models: [{ id: "observed-model", efforts: ["medium", "low"] }],
    catalogCanSelect: true, exclusions: [], pools: [], preferences: [] };
  const { rank } = createDecisionContext({ getExperienceRanker: h.experience.ranker });
  const context = { candidates: [candidate], performance: [] };
  const result = rank(context, { capability: "coding" });
  assert.equal(result.selected.model, "observed-model");
  assert.equal(result.selected.effort, "medium");
  assert.equal(result.selected.applyModel, true);
  assert.equal(rank(context, { capability: "coding", client: "codex", model: "default-model" }).selected.model, "default-model");
  candidate.catalogCanSelect = false;
  assert.equal(rank(context, { capability: "coding" }).selected.model, "default-model");
});
