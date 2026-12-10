"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createTelemetry, fingerprint, tokenCounts } = require("../src/telemetry/core");
const { createTelemetryStore } = require("../src/telemetry/store");
const { createQuotaIntelligence } = require("../src/telemetry/quota-intelligence");
const { buildCycles, estimate, groupedCycles, mannWhitney, tokenMetrics } = require("../src/telemetry/quota-statistics");
const { DAY, MINUTE, codexObservations, groupObservations, normalizeObservation } = require("../src/telemetry/quota-observations");
const { ingestCodex } = require("../src/telemetry/codex");
const { parseCliUsage } = require("../src/antigravity-cli-quota");
const { buildUnifiedQuotaRows } = require("../src/quota-view-model");
const { createTelemetryTools, isQuotaAnalysisRequest } = require("../src/telemetry-tools");
const { runAgentTurn } = require("../src/personal-agent-core");

const time = Date.UTC(2026, 11, 9, 9);
const scope = fingerprint("codex-profile", "default");
const account = fingerprint("test-account");
const session = fingerprint("test-session");
const amount = tokenCounts({ input: 100_000, cached: 90_000, output: 5000, reasoning: 2500, total: 106_000 });

function observation(at, used, options = {}) {
  return normalizeObservation({ pool: "codex", source: "codex-rollout", minutes: 300,
    reset: at + 100 * MINUTE, used, at, scope, account, plan: "plus", quantum: 1, ...options }, time);
}
function usage(at, options = {}) {
  return { at, id: fingerprint("usage", at), sessionId: session, agent: "codex", client: "codex-desktop",
    quotaAccount: account, quotaProfile: scope, quotaTier: "standard", model: "gpt-6.2-sol", effort: "high",
    scope: "request", source: "codex-rollout", tokens: amount, ...options };
}

test("keeps rounded flat debit with usage until the meter catches up, and preserves native subsets and differences", () => {
  const start = time - 20 * MINUTE;
  const reset = time + 20 * MINUTE;
  const points = [0, 0, 3, 5].map((used, i) => observation(start + 2 * i * MINUTE, used, { reset }));
  const rows = [usage(start + MINUTE), usage(start + 3 * MINUTE),
    usage(start + 3 * MINUTE, { quotaAccount: fingerprint("another-account") })];
  const [cycle] = buildCycles(points, rows, new Map(), time);
  const [sample] = cycle.samples;
  assert.equal(sample.from, start);
  assert.equal(sample.points, 5);
  assert.equal(sample.lagMs, 3 * MINUTE);
  assert.equal(sample.usageRecords, 2);
  assert.deepEqual(sample.tokens, { reportedTotal: 212000, gross: 212000, input: 200000, uncached: 20000,
    cached: 180000, output: 10000, reasoning: 5000, newWork: 30000 });
  assert.equal(sample.reportedTotalDifference, 2000);
  assert.equal(tokenMetrics({ agent: "antigravity", tokens: amount }).reportedTotal, null);
  const report = estimate(groupedCycles([cycle])[0], time);
  assert.deepEqual(report.tokensPerPercent.gross, { median: 42400, low: 35300, high: 53000 });
  assert.equal(report.fullCapacity, null);
  assert.equal(report.apiReference.unpricedNativeDifference, 2000);
});

test("extrapolates only settled same-account usage in the actual weekly window and keeps unpriced value separate", async () => {
  const telemetry = createTelemetry({ now: () => time });
  const reset = time + DAY;
  const start = reset - 7 * DAY;
  const base = start + MINUTE;
  const end = time - 5 * MINUTE;
  const points = [observation(base, 0, { reset, minutes: 10080 }), observation(end, 25, { reset, minutes: 10080 }),
    observation(time - MINUTE, 28, { reset, minutes: 10080 }),
    observation(end, 70, { reset, minutes: 10080, source: "codex-app-server", account: null, scope: null, plan: null })];
  for (const [i, row] of [usage(start), usage(base + MINUTE), usage(end, { model: "gpt-unpriced" }),
    usage(end, { quotaAccount: fingerprint("other") }), usage(end, { quotaCounter: "reset" }),
    usage(end, { quotaAccount: undefined }), usage(end + 1), usage(end, { agent: "character", source: "character-api" }),
    usage(end, { agent: "antigravity", source: "antigravity-transcript" }), usage(end, { quotaNonSubscription: true }),
  ].entries()) telemetry.record({ ...row, id: fingerprint("aligned", i) });
  const runtime = createQuotaIntelligence({ telemetry, now: () => time, getQuotas: () => [],
    store: { readQuota: table => table === "quota_observations" ? points : [], saveQuota() {} } });
  const report = runtime.report({ view: "window", window: "weekly", pool: "codex", plan: "plus" });
  assert.equal(report.window.from, new Date(start).toISOString());
  assert.equal(report.window.localFrom, require("../src/chat-clock").timeContext(time).format(start).local);
  assert.equal(report.window.meter.usedPercent, 28);
  assert.equal(report.window.meter.remainingPercent, 72);
  assert.equal(report.observed.debitPoints, 25);
  assert.equal(report.observed.throughInclusive, new Date(end).toISOString());
  assert.equal(report.observed.localThroughInclusive, require("../src/chat-clock").timeContext(time).format(end).local);
  assert.equal(report.usage.tokens.total, 212000);
  assert.equal(report.usage.reportedTotalMinusInputAndOutput, 2000);
  assert.equal(report.usage.apiEquivalent.usd, null);
  assert.equal(report.usage.apiEquivalent.unpricedRecords, 1);
  assert.deepEqual(report.coverage.excluded, { unresolvedCounterBoundary: 1, unverifiedAccount: 1 });
  assert.equal(report.projection.fullWindowTokens.estimate, 848000);
  assert.equal(report.projection.fourWeekTokens.estimate, 3392000);
  assert.equal(report.projection.fourWeekPricedUSD.estimate, Number((report.projection.fullWindowPricedUSD.estimate * 4).toPrecision(4)));
  assert.equal(report.projection.monthlyWindows, 30 / 7);
  assert.ok(report.projection.monthlyPricedUSD.estimate > report.projection.fourWeekPricedUSD.estimate);
  const tools = createTelemetryTools({ telemetry, getQuotaAnalysis: runtime.report, getQuotaWindow: runtime.resolveWindow });
  const result = await tools.query_telemetry_history.prepareConfirmation({ period: "quota_window", pool: "codex", window: "weekly", plan: "plus", view: "summary" });
  assert.equal(result.quotaWindow.from, report.window.from);
  assert.equal(result.tokens.total, 530000); // Generic window usage includes observed counters through now.
  assert.equal(result.filters.account, account);
});

test("keeps resets, simultaneous conflicting observations, unexplained debits and uncertain counter data out of samples", () => {
  const start = time - 4 * 60 * MINUTE;
  const reset = time - 3 * 60 * MINUTE;
  const nextReset = time + 30 * MINUTE;
  const points = [observation(start, 10, { reset }), observation(start + 2 * MINUTE, 16, { reset }),
    observation(start + 2 * MINUTE, 17, { reset }), observation(start + 4 * MINUTE, 0, { reset: nextReset }),
    observation(start + 6 * MINUTE, 10, { reset: nextReset }),
    observation(start + 8 * MINUTE, 16, { reset: nextReset }),
    observation(start + 10 * MINUTE, 22, { reset: nextReset })];
  const rows = [usage(start + MINUTE), usage(start + 7 * MINUTE, { quotaCounter: "reset" }),
    usage(start + 9 * MINUTE, { quotaAccount: undefined })];
  const [first, second] = buildCycles(points, rows, new Map(), time);
  assert.equal(first.samples.length, 0);
  assert.equal(first.issues.conflicting_observation, 1);
  assert.equal(second.samples.length, 0);
  assert.equal(second.issues.debit_without_local_usage, 1);
  assert.equal(second.issues.counter_baseline_or_reset, 1);
  assert.equal(second.issues.usage_account_unverified, 1);
});

test("preserves real shared Antigravity windows and isolates other pools and mixed models", () => {
  const start = time - 20 * MINUTE;
  const reset = time + 20 * MINUTE;
  const payload = { status: "SUCCESS", command: { name: "usage", data: { groups: [
    { display_name: "Claude and GPT models", buckets: [
      { bucket_id: "thirdParty5h", display_name: "Five Hour Limit Remaining",
        remaining: { remaining_fraction: 0.98123 }, reset_time: new Date(reset).toISOString() },
    ] },
    { name: "Unrecognized Labs pool", buckets: [{ id: "5h", remaining_fraction: 0.12 }] },
  ] } } };
  const group = parseCliUsage(payload, start);
  const obs = groupObservations(group, "agy-cli");
  assert.equal(obs.length, 1);
  assert.equal(obs[0].pool, "antigravity-claude-gpt");
  assert.ok(Math.abs(obs[0].used - 1.877) < 1e-9);
  const displayed = buildUnifiedQuotaRows([{ antigravityCliQuota: { group } }], time);
  assert.equal(displayed.find(row => row.id === obs[0].pool).shortWindow.remaining, 98);
  const normalize = row => normalizeObservation(row, time);
  const points = [normalize(obs[0]), normalize({ ...obs[0], at: start + 5 * MINUTE, used: 8 })];
  const row = (at, model, client = "antigravity-cli") => usage(at, { model, agent: "antigravity", client });
  let cycle = buildCycles(points, [row(start + MINUTE, "claude-sonnet"), row(start + 2 * MINUTE, "gpt-6")], new Map(), time)[0];
  assert.equal(cycle.issues.mixed_model_effort_or_tier, 1);
  cycle = buildCycles(points, [row(start + MINUTE, "claude-sonnet", "antigravity-desktop")], new Map(), time)[0];
  assert.equal(cycle.issues.desktop_ide_account_link_unverified, 1);
  cycle = buildCycles(points, [row(start + MINUTE, "claude-sonnet"), row(start + 2 * MINUTE, "gemini-4-neon")], new Map(), time)[0];
  assert.equal(cycle.samples[0].usageRecords, 1);
});

test("uses isolated independent cycles for historical comparison and never signals from thin evidence", () => {
  const byTable = new Map();
  const store = { saveQuota(table, row) { (byTable.get(table) || byTable.set(table, new Map()).get(table)).set(row.id, row); },
    readQuota(table, since) { return [...(byTable.get(table)?.values() || [])].filter(row => row.at >= since); } };
  const telemetry = createTelemetry({ now: () => time });
  const runtime = createQuotaIntelligence({ store, telemetry, getQuotas: () => [], now: () => time });
  const seed = (daysAgo, factor, points = 12) => {
    const at = time - daysAgo * DAY;
    const reset = at + 2 * 60 * MINUTE;
    runtime.observe(observation(at, 3, { reset }));
    runtime.observe(observation(at + 8 * MINUTE, 3 + points, { reset }));
    for (let i = 0; i < factor; i++) telemetry.record(usage(at + (i + 1) * MINUTE));
  };
  for (const day of [13, 12, 11, 10, 9, 8]) seed(day, 2);
  for (const day of [6, 5]) seed(day, 1);
  const report = () => runtime.report({ pool: "codex", window: "short", days: 7, compare_days: 7, view: "history" }).windows[0];
  assert.equal(report().comparisons[0].status, "insufficient");
  for (const day of [4, 3, 2, 1]) seed(day, 1);
  const [change] = report().comparisons;
  assert.equal(change.status, "possible_decrease");
  assert.equal(change.changePercent, -50);
  assert.deepEqual(change.counts, { baseline: 6, recent: 6 });
  assert.ok(change.p < change.adjustedThreshold);
  assert.equal(report().current, null);
  assert.equal(mannWhitney([4, 4, 4], [4, 4, 4]), 1);
  assert.ok(Math.abs(mannWhitney([1, 2, 3, 4, 5], [6, 7, 8, 9, 10]) - 0.0122) < 0.001);
  runtime.maintain();
  assert.ok(store.readQuota("quota_cycles", 0).length >= 9);
});

test("Codex replay emits quota-only records with separate windows and enriches matching historical usage without changing totals", () => {
  const id = "12345678-1234-1234-1234-123456789abc";
  const sid = fingerprint("codex", id);
  const telemetry = createTelemetry({ now: () => time });
  const at = time - 10 * MINUTE;
  const key = fingerprint(sid, "response", "resp");
  telemetry.record(usage(at, { id: key, sessionId: sid, quotaAccount: undefined, quotaProfile: undefined,
    quotaTier: undefined }));
  const output = [];
  let state = {};
  const line = (type, payload) => { state = ingestCodex(telemetry, id, state, { type, timestamp: at, payload },
    { replay: true, quotaOnly: true, quotaProfile: scope, observeQuota: row => output.push(row) }); };
  line("session_meta", { id, creator_account_id: "example", account_scoped: true, model_provider: "openai" });
  line("turn_context", { model: "gpt-6.2-sol", effort: "high", service_tier: "priority", turn_id: "turn" });
  line("token_usage_record", { response_id: "resp", turn_id: "turn" });
  line("event_msg", { type: "token_count", rate_limits: {
    limit_id: "codex", plan_type: "plus", primary: { window_minutes: 300, resets_at: time / 1000, used_percent: 9 },
    secondary: { window_minutes: 10080, resets_at: (time + DAY) / 1000, used_percent: 21 },
  } });
  assert.equal(output.length, 2);
  assert.deepEqual(output.map(row => row.minutes), [300, 10080]);
  assert.notEqual(output[0].account, "example");
  assert.equal([...telemetry.quotaUsage()].length, 1);
  const [row] = telemetry.quotaUsage();
  assert.equal(row.quotaTurn, fingerprint(sid, "turn", "turn"));
  assert.equal(row.quotaTier, "fast");
  assert.deepEqual(row.tokens, amount);
  assert.deepEqual(codexObservations({ limit_id: "premium" }, row), []);
});

test("stores durable quota observations beside existing telemetry across restarts", t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "character-quota-"));
  t.after(() => fs.rmSync(directory, { force: true, recursive: true }));
  const now = () => time;
  let store = createTelemetryStore({ directory, now });
  let telemetry = createTelemetry({ now, onRecord: store.record });
  store.open(telemetry);
  telemetry.record(usage(time - MINUTE));
  const row = observation(time - MINUTE, 4);
  store.saveQuota("quota_observations", row);
  store.close();
  store = createTelemetryStore({ directory, now });
  telemetry = createTelemetry({ now });
  store.open(telemetry);
  assert.deepEqual(store.readQuota("quota_observations", 0), [row]);
  assert.equal([...telemetry.quotaUsage()].length, 1);
  store.close();
});

test("serves quota analysis through the read-only tool loop without streaming an answer before the first real read", async () => {
  const asked = "Codex 每 1% 周额度对应多少 Token，样本量如何？";
  assert.ok(isQuotaAnalysisRequest(asked));
  assert.ok(isQuotaAnalysisRequest("Has my subscription quota shrunk?"));
  assert.equal(isQuotaAnalysisRequest("What is my current Codex quota?"), false);
  const tools = createTelemetryTools({
    telemetry: { query: {} }, getQuotaAnalysis(args) { return { status: "ok", observedSamples: args.window === "weekly" ? 0 : 1 }; },
  });
  const name = "query_quota_intelligence";
  let calls = 0;
  const visible = [];
  const result = await runAgentTurn({ registry: { [name]: tools[name] }, requiredReadTool: name,
    messages: [{ role: "user", content: asked }], onDelta: delta => visible.push(delta),
    streamReplyFn: async options => {
      calls++;
      if (calls === 1) {
        assert.equal(options.toolChoice.function.name, name);
        options.onDelta("fabricated limit");
        return { toolCalls: [{ id: "call1", type: "function", function: { name, arguments: '{"window":"weekly"}' } }] };
      }
      assert.equal(options.toolChoice, undefined);
      assert.equal(JSON.parse(options.messages.at(-1).content).observedSamples, 0);
      options.onDelta("No calibrated weekly samples.");
      return { content: "No calibrated weekly samples." };
    },
  });
  assert.equal(result.steps[0].status, "done");
  assert.deepEqual(visible, ["No calibrated weekly samples."]);
});

test("comparison exposes empty vendors and versioned USD bounds without a subscription or model ranking", () => {
  const tables = new Map();
  const store = { saveQuota(table, row) { (tables.get(table) || tables.set(table, new Map()).get(table)).set(row.id, row); },
    readQuota(table, since) { return [...(tables.get(table)?.values() || [])].filter(row => row.at >= since); } };
  const telemetry = createTelemetry({ now: () => time });
  const reset = time + 10 * MINUTE;
  const intel = createQuotaIntelligence({ store, telemetry, now: () => time, getQuotas: () => [
    { codexQuota: { lastSeenAt: time, group: { codexFiveHour: { usedPercent: 10, resetAt: reset, windowMinutes: 300, lastSeenAt: time } } } },
  ] });
  for (const offset of [3 * DAY, 2 * DAY, DAY, 10 * MINUTE]) {
    const start = time - offset - 5 * MINUTE;
    const scope = { reset: offset < DAY ? reset : start + 10 * MINUTE };
    intel.observe(observation(start, 0, scope));
    intel.observe(observation(start + 5 * MINUTE, 10, scope));
    telemetry.record(usage(start + MINUTE));
  }
  const result = intel.report({ view: "compare", window: "short" });
  assert.equal(result.comparison, "insufficient_comparable_evidence");
  assert.equal(result.subscriptionValue, null);
  assert.deepEqual(result.pairs, []);
  const codex = result.windows.find(window => window.pool === "codex");
  const agy = result.windows.find(window => window.pool === "antigravity-gemini");
  assert.equal(agy.validSamples, 0);
  assert.equal(agy.cohorts, undefined);
  const [observed] = codex.cohorts;
  assert.equal(observed.apiReference.tariff, "standard-text-short-context-2026-12-09");
  assert.ok(Math.abs(observed.apiReference.fullUSD.median - observed.apiReference.perPercentUSD.median * 100) < 0.001);
  assert.ok(observed.apiReference.remainingUSD.median < observed.apiReference.fullUSD.median);
  const history = intel.report({ view: "history", pool: "codex", window: "short", metric: "apiReference" });
  assert.equal(history.metric, "apiReference");
  assert.equal(history.windows[0].comparisons[0].metric, "apiUSD");
});
