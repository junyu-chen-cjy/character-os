"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createTelemetry, fingerprint, projectFromPath } = require("../src/telemetry/core");
const { createTelemetryTools } = require("../src/telemetry-tools");
const { runAgentTurn } = require("../src/personal-agent-core");

const at = new Date(2026, 10, 30, 13).getTime();
const codexId = "0190b59f-90d3-7d7b-b186-ea8ee1f39c75";
const codex = { sessionId: fingerprint("codex", codexId), agent: "codex", client: "codex-desktop",
  model: "codex-model", effort: "high", ...projectFromPath("/private/work/private-example") };
const ag = { sessionId: fingerprint("antigravity", "session"), agent: "antigravity", client: "antigravity-desktop",
  model: "ag-model", effort: "medium" };
const character = { sessionId: fingerprint("character", "session"), agent: "character", client: "character-os", model: "chat-model" };
const make = () => createTelemetry({ now: () => at });

function spend(core, meta, name, time, tokens, extra = {}) {
  const sources = { codex: "codex-rollout", antigravity: "antigravity-transcript", character: "character-api" };
  core.record({ ...meta, id: fingerprint(name), source: sources[meta.agent], at: time, tokens, ...extra });
}

function speed(core, meta, name, time, metrics, ttftMs, source = "codex-item-timing") {
  core.record({ ...meta, id: fingerprint(name), kind: "generation", source, at: time, metrics, ttftMs });
}

function tools(core, extra) {
  return createTelemetryTools({ telemetry: core, getLive: () => core.live(),
    getRegistrySnapshot: () => ({ sessions: [], clients: [] }), taskStore: { list: () => [] },
    getQuota: () => ({ timestamp: new Date(at).toISOString(), services: [] }), ...extra });
}

test("usage sums once, exposes sources and scope counts, and groups, ranks and pages bounded data", () => {
  const core = make();
  spend(core, codex, "one", at - 7000, { input: 100, cached: 70, output: 20, reasoning: 10, total: 120 }, { scope: "counter-delta" });
  spend(core, ag, "two", at - 4000, { input: 300, output: 20, total: 320 }, { scope: "step" });
  spend(core, character, "three", at - 3000, { input: 0, cached: 0, output: 0, total: 0 }, { outcome: "completed" });
  const today = core.query.summary();
  assert.deepEqual(today.tokens, { input: 400, cached: 70, uncached: 30, output: 40, reasoning: 10, total: 440 });
  assert.equal(today.cacheHitRate, 0.7);
  assert.deepEqual(today.cacheCoverage, { pairedInputTokens: 100, pairedCachedInputTokens: 70, pairedUsageRecords: 2 });
  assert.deepEqual(today.usageRecordsByScope, { "counter-delta": 1, step: 1, request: 1 });
  assert.equal(today.requestOutcomesWhereInstrumented.completed, 1);
  assert.equal(today.latestUsage.tokens.total, 0);
  assert.equal(today.generation.live.currentActiveSessions, 0);
  const histories = core.query.usage({ period: "7d", view: "groups", group_by: "agent", limit: 1 });
  assert.deepEqual(histories.items, [{ key: "antigravity", totalTokens: 320, usageRecords: 1 }]);
  assert.deepEqual(core.query.usage({ period: "7d", view: "groups", group_by: "agent", offset: histories.nextOffset }).items
    .map(row => row.key), ["codex", "character"]);
  assert.equal(core.query.usage({ client: "codex", project: codex.projectId, session: codex.sessionId, effort: "high" }).tokens.total, 120);
  assert.equal(core.query.usage({ client: "character" }).tokens.total, 0);
  assert.equal(core.query.usage({ client: "character", model: "absent" }).tokens.total, null);
  const request = core.query.usage({ view: "requests", limit: 1, offset: 1 }).items[0];
  assert.equal(request.scope, "step");
  assert.equal(request.accuracy, "official");
  assert.equal(JSON.stringify(today).includes("private-example"), false);
  spend(core, codex, "total only", at - 1000, { total: 12 });
  assert.equal(core.query.summary().reportedTotalMinusInputAndOutput, 12);
});

test("custom and calendar windows are half-open, bounded, and distinguish zeros from empty buckets", () => {
  const core = make();
  const start = at - 60_000;
  const end = at - 10_000;
  for (const [i, time] of [start - 1, start, start + 5200, end - 1, end].entries()) {
    spend(core, codex, String(i), time, { total: i });
  }
  const args = { view: "trend", bucket: "5s", start: new Date(start).toISOString(), end: new Date(end).toISOString() };
  const result = core.query.usage(args);
  assert.equal(result.coverage.toExclusive, args.end);
  assert.equal(result.tokens.total, 6);
  assert.deepEqual(result.points.slice(0, 3).map(bucket => bucket.tokens), [1, 2, null]);
  assert.deepEqual(core.query.usage({ ...args, mode: "cumulative" }).points.slice(0, 3).map(bucket => bucket.tokens), [1, 3, 3]);
  const yesterday = new Date(2026, 10, 29, 19).getTime();
  spend(core, ag, "yesterday", yesterday, { total: 8 });
  assert.equal(core.query.usage({ period: "yesterday" }).tokens.total, 8);
  assert.equal(core.query.usage({ start: "2026-02-30", end: "2026-11-30" }).status, "error");
  assert.equal(core.query.usage({ start: "2020-06-01", end: "2020-07-01" }).status, "error");
  assert.equal(core.query.usage({ period: "30d", view: "trend", bucket: "5s" }).points.length, 30);
  assert.equal(core.query.usage({ period: "1m", view: "trend" }).points.length, 12);
});

test("generation keeps incompatible rates and TTFT scopes separate with weighted and request-level timing", () => {
  const core = make();
  spend(core, codex, "existing project", at - 9000, { total: 1 });
  const olderCodex = { ...codex, project: undefined, projectId: undefined };
  const measured = (tokens, durationMs, accuracy = "native") => ({ tokens, durationMs, accuracy });
  speed(core, olderCodex, "codex first", at - 6000, { model: measured(100, 1000), visible: measured(30, 1000, "tokenizer") }, null);
  speed(core, codex, "codex second", at - 5000, { model: measured(100, 3000), visible: measured(30, 1000, "estimated") }, null);
  speed(core, codex, "codex ttft", at - 2000, {}, 345);
  speed(core, ag, "agy", at - 4900, { model: measured(150, 3000), decode: measured(150, 1500) }, 905, "antigravity-native-timing");
  core.session(character, at - 1500, { active: true, generationPhase: "generating" });
  core.visible(character, at - 1000, 50, "character-visible-stream");
  const result = core.query.generation({ period: "1m", group_by: "model_effort" });
  assert.equal(result.completed.total, 5);
  const model = result.completed.items.find(g => g.agent === "codex" && g.metric === "model");
  assert.equal(model.averageTokPerSecond, 50);
  assert.equal(model.highest.tokPerSecond, 100);
  assert.equal(model.latest.durationMs, 3000);
  assert.deepEqual(result.ttft.items.map(g => [g.scope, g.latestMs]).sort(), [["request", 905], ["turn", 345]]);
  assert.equal(result.live.observedSse[0].accuracy, "estimated_tokens");
  assert.equal(result.live.currentActiveSessions, 1);
  assert.equal(core.query.generation({ project: codex.projectId, metric: "model" }).completed.items[0].count, 2);
  const requests = core.query.generation({ project: codex.projectId, view: "requests", metric: "model", limit: 1 });
  assert.equal(requests.total, 2);
  assert.equal(requests.items[0].durationMs, 3000);
  assert.equal(requests.items[0].ttftMs, null);
  assert.equal(requests.nextOffset, 1);
});

test("work summary uses actual task stages and quota without disclosing paths, prompts or unapproved results", async () => {
  const core = make();
  spend(core, codex, "work tokens", at - 4000, { total: 200 });
  const registry = tools(core, {
    getRegistrySnapshot: () => ({ updatedAt: at, sessions: [{ rawSessionId: codexId, clientId: "codex", kind: "desktop",
      cwd: "/private/work/private-example", title: "private session title", key: "codex:private-key",
      status: "awaiting_approval", updatedAt: at }], clients: [] }),
    taskStore: { list: () => [
      { taskId: "posted", client: "codex", sentAt: at - 1000, stage: "reply_observed", hasResult: true, result: "Private body" },
      { taskId: "running", client: "codex", sentAt: at - 1000, stage: "started" },
    ] },
    getQuota: () => ({ services: [{ id: "codex", status: "stale", shortWindow: { remainingPercent: 10 } }] }),
  });
  const result = await registry.get_work_summary.prepareConfirmation({});
  assert.equal(result.tasks.byStage.completed, 0);
  assert.equal(result.tasks.byStage.reply_observed, 1);
  assert.equal(result.tasks.current[0].taskId, "running");
  assert.equal(result.tasks.recentOutcomes[0].resultAccess, "available_after_user_approval_via_get_task_result");
  assert.equal(result.activity.sessions[0].status, "awaiting_approval");
  assert.equal(result.quota.services[0].status, "stale");
  const wire = JSON.stringify(result);
  assert.doesNotMatch(wire, /private-example|private session title|Private body|codex:private-key|\/private\//);
  const confirm = await registry.query_telemetry_history.prepareConfirmation({ view: "groups", group_by: "project", include_project_names: true });
  assert.equal(confirm.confirm.action, "share_telemetry_project_names");
  assert.match(confirm.confirm.message, /private-example/);
  assert.equal((await registry.query_telemetry_history.execute({}, {})).status, "error");
  assert.equal((await registry.query_telemetry_history.execute({}, { confirmation: confirm.confirm })).projectNames[codex.projectId], "private-example");
});

test("Personal Agent Core tool loop uses telemetry when selected and redacts rejected confirmed names", async () => {
  const core = make();
  spend(core, codex, "agent test", at - 200, { total: 200 });
  const registry = tools(core);
  for (const approved of [false, true]) {
    let received;
    let rounds = 0;
    await runAgentTurn({
      messages: [{ role: "user", content: "Which project used the most tokens? Show its name." }], registry,
      requestConfirmation: (_id, payload) => {
        assert.match(payload.message, /private-example/);
        return approved;
      },
      streamReplyFn: async ({ messages, tools: schemas }) => {
        assert.equal(schemas.length, 4);
        if (rounds++ === 0) {
          assert.equal(messages.some(message => message.role === "tool"), false);
          return { toolCalls: [
            { id: "summary", function: { name: "get_telemetry_summary", arguments: "{}" } },
            { id: "history", function: { name: "query_telemetry_history",
              arguments: '{"view":"groups","group_by":"project","limit":1,"include_project_names":true}' } },
          ] };
        }
        received = Object.fromEntries(messages.filter(message => message.role === "tool")
          .map(message => [message.tool_call_id, JSON.parse(message.content)]));
        return { content: "Checked" };
      },
    });
    assert.equal(received.summary.tokens.total, 200);
    if (approved) assert.equal(received.history.projectNames[codex.projectId], "private-example");
    else assert.deepEqual(received.history, { status: "cancelled", reason: "user-declined" });
  }
});
