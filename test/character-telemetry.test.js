"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { test } = require("node:test");
const { createTelemetry, fingerprint } = require("../src/telemetry/core");
const { hoverSnapshot, liveSnapshot } = require("../src/telemetry/surfaces");
const { ingestCodex } = require("../src/telemetry/codex");
const { ingestAntigravity } = require("../src/telemetry/antigravity");
const { antigravityGenerationSources } = require("../src/telemetry/antigravity-generation");
const { createTelemetryStore } = require("../src/telemetry/store");
const { createJsonlReader } = require("../src/telemetry/jsonl-reader");
const { createCharacterObserver } = require("../src/telemetry/character-api");
const { streamReply } = require("../src/chat-provider");

const RAW = "aabbccdd-aabb-ccdd-aabb-aabbccddaabb";
const row = { id: fingerprint("record"), sessionId: fingerprint("session"), client: "codex-desktop",
  agent: "codex", source: "codex-rollout", scope: "request" };

test("native and cumulative Codex mirrors do not double-count and resets admit the current request", () => {
  const now = Date.now();
  const telemetry = createTelemetry({ now: () => now });
  const counts = (input, cached, output, reasoning) => ({ input_tokens: input, cached_input_tokens: cached,
    output_tokens: output, reasoning_output_tokens: reasoning, total_tokens: input + output });
  let state = {};
  function event(type, payload, at = now - 1000) {
    state = ingestCodex(telemetry, RAW, state, { type, payload, timestamp: new Date(at).toISOString() });
  }
  const first = counts(50, 20, 10, 4);
  const second = counts(60, 30, 5, 2);
  const total = counts(110, 50, 15, 6);
  const countEvent = (cumulative, last, at) => event("event_msg", { type: "token_count", info: {
    total_token_usage: cumulative, last_token_usage: last, last_usage_includes_reasoning: true, model_context_window: 200,
  } }, at);

  event("session_meta", { id: RAW, cwd: "/private/projects/Example", originator: "Codex Desktop" });
  event("event_msg", { type: "task_started", turn_id: RAW });
  event("token_usage_record", { thread_id: RAW, response_id: "a", usage: first, thread_token_usage: first });
  countEvent(first, first, now - 900);
  countEvent(first, first, now - 800);
  event("token_usage_record", { thread_id: RAW, response_id: "b", usage: second, thread_token_usage: total });
  countEvent(total, second, now - 700);
  countEvent(first, first, now - 500);
  assert.deepEqual(telemetry.history().tokens, { input: 160, cached: 70, uncached: 90,
    output: 25, reasoning: 10, total: 185 });
  assert.equal(telemetry.history().cacheRate, 70 / 160);
  assert.equal(telemetry.live().items[0].context.value.fraction, 0.3);
  assert.equal(telemetry.live().rate, null);
  assert.equal(telemetry.history(7, { client: "codex-cli" }).tokens.total, null);
});

test("Antigravity mirrors preserve native uncached counts and leave unknown reasoning empty", () => {
  const now = Date.now();
  const telemetry = createTelemetry({ now: () => now });
  const step = { type: "PLANNER_RESPONSE", source: "MODEL", status: "DONE", step_index: 1, created_at: now,
    input_tokens: 17, cache_read_tokens: 52, output_tokens: 9 };
  ingestAntigravity(telemetry, RAW, "antigravity-desktop", { ...step, model: "gemini-4-hydrogen-low" });
  ingestAntigravity(telemetry, RAW, "antigravity-ide", step);
  assert.deepEqual(telemetry.history().tokens, { input: 69, cached: 52, uncached: 17, output: 9, reasoning: null, total: 78 });
  assert.deepEqual(telemetry.history().options.client, [["antigravity-desktop", "antigravity-desktop"]]);
  ingestAntigravity(telemetry, RAW, "antigravity-desktop", { ...step, step_index: 2, cache_read_tokens: undefined });
  assert.equal(telemetry.history().tokens.uncached, 34);
  assert.equal(telemetry.history().tokens.total, 78);
});

test("Codex generation uses disjoint model windows, keeps visible tokens separate, and excludes tool payloads", () => {
  const now = Date.now();
  const telemetry = createTelemetry({ now: () => now });
  const base = now - 30_000;
  let state = {};
  function event(type, payload, ms) {
    state = ingestCodex(telemetry, RAW, state, { type, payload: { turn_id: "turn", ...payload }, timestamp: base + ms });
  }
  function item(type, start, end, tokens) {
    event("event_msg", { type: "item_completed", item: { type }, started_at_ms: base + start,
      completed_at_ms: base + end, content_token_count: tokens }, end);
  }
  const usage = { input_tokens: 10, output_tokens: 70, reasoning_output_tokens: 40, total_tokens: 80 };
  event("event_msg", { type: "task_started" }, 0);
  item("Reasoning", 500, 1500);
  item("AgentMessage", 1250, 2500, 24);
  item("Reasoning", 2700, 2900);
  event("token_usage_record", { response_id: "a", usage }, 3000);
  event("response_item", { type: "function_call" }, 3200);
  item("Reasoning", 3800, 4800);
  event("token_usage_record", { response_id: "b", usage }, 5000);
  event("response_item", { type: "function_call_output" }, 21000);
  item("AgentMessage", 22000, 23000, 30);
  event("token_usage_record", { response_id: "c", usage: { ...usage, reasoning_output_tokens: 0 } }, 23100);
  event("event_msg", { type: "task_complete", time_to_first_token_ms: 500 }, 23200);
  const snapshot = telemetry.live();
  const { generation, generationPhase, rate, ttft } = snapshot.items[0];
  assert.equal(generationPhase, "idle");
  assert.equal(rate, null);
  assert.equal(ttft.value, 500);
  assert.equal(generation.model.latest.value, 70);
  assert.equal(generation.model.average.value, 140 / 3.2);
  assert.equal(generation.visible.average.value, 54 / 2.25);
  assert.equal(generation.visible.latest.accuracy, "tokenizer");
  assert.equal(generation.reasoning.peak.value, 40);
  const points = snapshot.generationPoints.codex;
  assert.equal(points.filter(point => point.type === "model").length, 2);
  assert.equal(points.filter(point => point.type === "visible").length, 2);
  assert.deepEqual(points.find(point => point.type === "model").windows,
    [[base + 500, base + 2500], [base + 2700, base + 2900]]);
  assert.equal(telemetry.history().tokens.total, 240);
});

test("in-flight throughput needs an observed item start and a recent exact model and effort match", () => {
  let now = Date.now();
  const telemetry = createTelemetry({ now: () => now });
  const turnStarted = now - 1000;
  const sessionId = fingerprint("codex", RAW);
  let state = { model: "gpt", effort: "high" };
  function event(type, payload, timestamp = now) {
    state = ingestCodex(telemetry, RAW, state, { type, payload: { turn_id: "test-turn", ...payload }, timestamp });
  }
  function sample(id, { model = "gpt", effort = "high", age = 20_000, accuracy = "native", withWindow = true } = {}) {
    const at = now - age;
    telemetry.record({ kind: "generation", id: fingerprint(id), at, model, effort,
      agent: "codex", sessionId, source: "codex-item-timing",
      metrics: { model: { tokens: 30, durationMs: 1000, accuracy,
        windows: withWindow ? [[at - 1000, at]] : undefined } } });
  }
  event("event_msg", { type: "task_started" }, turnStarted);
  const estimates = () => telemetry.live().generationPoints.codex.filter(point => point.inFlight);
  sample("old-missing-window", { withWindow: false });
  sample("old-same-mode", { age: 20 * 60_000 });
  sample("other-effort", { effort: "medium" });
  sample("other-model", { model: "gpt-mini" });
  sample("len-estimate", { accuracy: "estimated" });
  sample("reliable-one");
  const started = now;
  event("event_msg", { type: "item_started", item: { id: "answer", type: "AgentMessage" } });
  now += 500;
  assert.deepEqual(estimates(), []);
  sample("reliable-two");
  assert.deepEqual(estimates().map(point => [point.value, point.windows, point.referenceCount]),
    [[30, [[started, now]], 2]]);
  event("response_item", { type: "function_call" });
  assert.deepEqual(estimates(), []);

  const next = now;
  event("event_msg", { type: "item_started", item: { id: "next", type: "AgentMessage" } });
  now += 1500;
  assert.equal(estimates().length, 1);
  now += 12_000;
  assert.deepEqual(estimates(), []);
  event("event_msg", { type: "item_completed", item: { id: "next", type: "AgentMessage" }, content_token_count: 75,
    started_at_ms: next, completed_at_ms: now });
  assert.deepEqual(estimates(), []);
  event("token_usage_record", { response_id: "completed", usage: {
    input_tokens: 10, output_tokens: 75, reasoning_output_tokens: 0, total_tokens: 85,
  } });
  assert.deepEqual(telemetry.live().generationPoints.codex.filter(point => point.type === "visible").at(-1).windows,
    [[next, now]]);
});

test("historical throughput uses the same filtered requests for averages, highest rate, and chart buckets", () => {
  const now = Date.UTC(2026, 10, 30, 0);
  const telemetry = createTelemetry({ now: () => now });
  const a = fingerprint("session-a");
  const b = fingerprint("session-b");
  function put(id, model, sessionId, age, tokens, durationMs, ttftMs) {
    const at = now - age;
    telemetry.record({ id: fingerprint(id), kind: "generation", at, model, sessionId, ttftMs,
      agent: "codex", client: "codex-desktop", source: "codex-item-timing",
      metrics: { model: { tokens, durationMs, accuracy: "native", windows: [[at - durationMs, at]] },
        reasoning: { tokens: tokens / 2, durationMs, accuracy: "native" } } });
  }
  put("old", "gpt", a, 360_000, 45, 1000, 400);
  // These requests overlap in wall time. Weight by each request's own generation time.
  put("a", "gpt", a, 50_000, 90, 1500, 500);
  put("b", "gpt", b, 49_000, 120, 4000, 600);
  put("different-model", "other", b, 40_000, 300, 1500, 900);
  put("older-than-hour", "gpt", a, 3_700_000, 80, 1000, 400);

  const query = { agent: "codex", model: "gpt" };
  const hourly = telemetry.throughput({ ...query, range: "1h" }).cards.codex;
  assert.equal(hourly.count, 3);
  assert.equal(hourly.highest.value, 60);
  assert.equal(hourly.latest.value, 30);
  assert.equal(hourly.average.value, 1000 * 255 / 6500);
  assert.equal(hourly.ttft.value, 600);
  assert.equal(hourly.points.length, 12);
  assert.equal(hourly.points.filter(point => point.value == null).length, 10);
  assert.deepEqual(hourly.points.at(-1).samples.map(sample => sample.value), [30, 60]);
  assert.equal(hourly.points.at(-1).value, 1000 * 210 / 5500);
  assert.ok(hourly.points.every(point => point.value == null || point.value <= hourly.highest.value));
  assert.equal(telemetry.throughput({ ...query, range: "6h" }).cards.codex.count, 4);

  const session = telemetry.throughput({ ...query, sessionId: a, range: "1h", codexType: "reasoning" }).cards.codex;
  assert.equal(session.count, 2);
  assert.equal(session.highest.value, 30);
  assert.equal(session.ttft.value, 500);
  assert.equal(session.points.at(-1).samples[0].type, "reasoning");
  assert.equal(telemetry.history().tokens.total, null);
});

test("the 5- and 15-minute rolling views leave gaps without new completions", () => {
  const now = Date.UTC(2026, 10, 30, 0);
  const telemetry = createTelemetry({ now: () => now });
  const sessionId = fingerprint("rolling-session");
  for (const [age, output] of [[70_000, 160], [59_000, 90], [31_000, 30]]) {
    const at = now - age;
    telemetry.record({ id: fingerprint(age), kind: "generation", at, sessionId, model: "gpt",
      agent: "codex", client: "codex-desktop", source: "codex-item-timing",
      metrics: { model: { tokens: output, durationMs: 1000, accuracy: "native" } } });
  }
  const five = telemetry.throughput({ range: "5m" });
  assert.equal(five.averageMs, 60_000);
  assert.equal(five.cards.codex.points.at(-4).value, 280 / 3);
  assert.equal(five.cards.codex.points.at(-5).value, null);
  assert.equal(five.cards.codex.points.at(-1).value, null);
  assert.deepEqual(five.cards.codex.points.at(-4).samples.map(sample => sample.at), [now - 31_000, now - 59_000, now - 70_000]);
  const fifteen = telemetry.throughput({ range: "15m" });
  assert.equal(fifteen.averageMs, 120_000);
  assert.equal(fifteen.cards.codex.points.at(-2).value, 280 / 3);
  assert.equal(fifteen.cards.codex.points.at(-1).value, null);
  assert.deepEqual(telemetry.throughput().cards.codex.points, []);
});

test("live request intervals stay clipped to 60 seconds and SSE observations follow the same session filter", () => {
  const now = Date.UTC(2026, 10, 30, 0, 0, 0, 500);
  const telemetry = createTelemetry({ now: () => now });
  const sessionId = fingerprint("interval");
  telemetry.record({ id: fingerprint("clipped"), kind: "generation", at: now - 20_000, sessionId,
    agent: "codex", client: "codex-desktop", source: "codex-item-timing",
    metrics: { model: { tokens: 300, durationMs: 20_000, accuracy: "native",
      windows: [[now - 65_000, now - 55_000], [now - 40_000, now - 30_000]] } } });
  assert.deepEqual(telemetry.throughput().cards.codex.points.map(p => [p.start, p.end, p.value]),
    [[now - 60_000, now - 55_000, 15], [now - 40_000, now - 30_000, 15]]);

  const first = { sessionId: fingerprint("first"), agent: "character", client: "character-os", model: "one" };
  const other = { sessionId: fingerprint("other"), agent: "character", client: "character-os", model: "two" };
  telemetry.session(first, now - 200, { active: true });
  telemetry.session(other, now - 200, { active: true });
  telemetry.visible(first, now - 50, 8, "character-visible-stream");
  telemetry.visible(other, now - 50, 12, "character-visible-stream");
  assert.equal(telemetry.throughput().cards.character.stream.series.at(-1).value, 20);
  assert.equal(telemetry.throughput({ sessionId: first.sessionId }).cards.character.stream.series.at(-1).value, 8);
  assert.equal(telemetry.throughput({ model: "two" }).cards.character.stream.series.at(-1).value, 12);
});

test("Antigravity reads incremental SQLite WAL timing without changing usage or duplicating mirrors", async t => {
  const { DatabaseSync } = require("node:sqlite");
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "character-agy-timing-"));
  const now = Date.now();
  const telemetry = createTelemetry({ now: () => now });
  const [desktop, ide] = antigravityGenerationSources(telemetry, home, () => now);
  const varint = integer => {
    const bytes = [];
    while (integer > 127) {
      bytes.push((integer % 128) + 128);
      integer = Math.floor(integer / 128);
    }
    return Buffer.from([...bytes, integer]);
  };
  const protobuf = (...pairs) => Buffer.concat(pairs.flatMap(([field, value]) => Buffer.isBuffer(value)
    ? [varint(field * 8 + 2), varint(value.length), value] : [varint(field * 8), varint(value)]));
  const ts = ms => protobuf([1, Math.floor(ms / 1000)], [2, (ms % 1000) * 1_000_000]);
  function makeDb(source) {
    fs.mkdirSync(source.root, { recursive: true });
    const file = path.join(source.root, `${RAW}.db`);
    const db = new DatabaseSync(file);
    db.exec(`PRAGMA journal_mode=WAL;
      CREATE TABLE steps (idx INTEGER PRIMARY KEY, step_type INTEGER, status INTEGER, metadata BLOB);
      CREATE TABLE gen_metadata (idx INTEGER PRIMARY KEY, data BLOB)`);
    return { file, db };
  }
  const live = makeDb(desktop);
  const mirror = makeDb(ide);
  t.after(() => {
    live.db.close();
    mirror.db.close();
    fs.rmSync(home, { recursive: true, force: true });
  });
  function write(db, index, created, decodeMs) {
    const usage = protobuf([3, 120], [9, 20], [10, 100], [11, Buffer.from(`usage-${index}`)]);
    const step = protobuf([1, ts(created)], [6, ts(created + 500)], [7, ts(created + 500 + decodeMs)], [9, usage]);
    db.prepare("INSERT INTO steps VALUES (?, 15, 3, ?)").run(index, step);
    const chat = protobuf([4, usage], [11, ts(500)], [12, ts(decodeMs)], [19, Buffer.from("gemini")]);
    db.prepare("INSERT INTO gen_metadata VALUES (?, ?)").run(index, protobuf([1, chat], [2, varint(index)]));
  }
  write(live.db, 1, now - 4000, 500);
  const read = (source, file, cursor) => source.scan(file, fs.lstatSync(file), cursor);
  const first = await read(desktop, live.file);
  assert.equal(first.cursor.idx, 1);
  assert.equal(await read(desktop, live.file, first.cursor), null);
  write(live.db, 2, now - 1000, 10);
  const second = await read(desktop, live.file, first.cursor);
  assert.equal(second.cursor.idx, 2);
  write(mirror.db, 1, now - 4000, 500);
  await read(ide, mirror.file);
  const snapshot = telemetry.live();
  assert.equal(snapshot.generationPoints.antigravity.filter(point => point.type === "model").length, 2);
  assert.equal(snapshot.generationPoints.antigravity.filter(point => point.type === "decode").length, 1);
  const decode = snapshot.generationPoints.antigravity.find(point => point.type === "decode");
  assert.deepEqual(decode.windows, [[now - 3500, now - 3000]]);
  assert.ok(snapshot.generationPoints.antigravity.filter(point => point.type === "model").every(point => !point.windows));
  assert.equal(snapshot.items[0].generation.decode.latest.value, 240);
  assert.equal(snapshot.items[0].generation.ttft.value, 500);
  assert.deepEqual(snapshot.items[0].generation.breakdown.value, { output: 120, response: 100, reasoning: 20 });
  assert.equal(snapshot.rate, null);
  assert.equal(telemetry.history().tokens.total, null);
});

test("SSE usage, retries, timing, and visible rate are independently measured", async t => {
  const telemetry = createTelemetry();
  const observer = createCharacterObserver(telemetry, { sessionId: RAW, model: "requested" });
  const requestBodies = [];
  let caseIndex = 0;
  t.mock.method(globalThis, "fetch", async (_endpoint, { body }) => {
    requestBodies.push(JSON.parse(body));
    const index = caseIndex++;
    if (index === 0) return new Response(null, { status: 502 });
    if (index === 2) throw new Error("closed");
    const encode = new TextEncoder();
    return new Response(new ReadableStream({
      async start(controller) {
        for (const frame of [
          { choices: [{ delta: { role: "assistant" } }] },
          { choices: [{ delta: { content: "Hello to " } }] },
          { choices: [{ delta: { content: "you today." }, finish_reason: "stop" }] },
          { model: "actual", choices: [], usage: { prompt_tokens: 30, completion_tokens: 10, total_tokens: 40,
            prompt_tokens_details: { cached_tokens: 10 }, completion_tokens_details: { reasoning_tokens: 4 } } },
        ]) {
          await delay(10);
          controller.enqueue(encode.encode(`data: ${JSON.stringify(frame)}\n\n`));
        }
        controller.close();
      },
    }), { headers: { "content-type": "text/event-stream" } });
  });

  const options = { endpoint: "https://api.openai.com/v1/chat/completions", model: "requested", telemetry: observer };
  await assert.rejects(streamReply(options), /502/);
  const result = await streamReply({ ...options, telemetryRetry: true });
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(streamReply({ ...options, endpoint: "http://localhost:1234", signal: controller.signal }));
  assert.deepEqual(requestBodies[0].stream_options, { include_usage: true });
  assert.equal(Object.hasOwn(requestBodies[2], "stream_options"), false);
  assert.equal(result.content, "Hello to you today.");
  const stats = telemetry.history(1, { model: "actual" });
  assert.deepEqual(stats.requests, { completed: 1, failed: 0, cancelled: 0, retries: 1 });
  assert.deepEqual(telemetry.history().requests, { completed: 1, failed: 1, cancelled: 1, retries: 1 });
  assert.equal(stats.tokens.total, 40);
  assert.equal(stats.tokens.reasoning, 4);
  assert.equal(telemetry.live().rate, null);
  const points = telemetry.live().series.map(x => x.value).filter(x => x != null);
  if (points.length) assert.equal(points.reduce((a, b) => a + b, 0), result.content.length / 4);
});

test("SQLite restores only normalized records and cursors, with local-day expiry", t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "character-telemetry-store-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  let now = new Date(2026, 10, 29, 20).getTime();
  const store = createTelemetryStore({ directory, now: () => now });
  const telemetry = createTelemetry({ now: () => now, onRecord: store.record });
  const cursorId = fingerprint("cursor");
  store.open(telemetry);
  telemetry.record({ ...row, at: now, tokens: { input: 90, output: 10, total: 100 }, prompt: "never serialize" });
  telemetry.record({ ...row, kind: "generation", source: "codex-item-timing", at: now,
    metrics: { model: { tokens: 10, durationMs: 500, accuracy: "native" } }, prompt: "never serialize" });
  store.saveCursor(cursorId, { identity: "device:inode:birth", offset: 20, at: now, state: { model: "model" } });
  store.close();
  const reopened = createTelemetryStore({ directory, now: () => now });
  const restored = createTelemetry({ now: () => now, onRecord: reopened.record });
  reopened.open(restored);
  assert.equal(restored.history().tokens.total, 100);
  assert.equal(restored.live().items[0].generation.model.latest.value, 20);
  assert.equal(reopened.loadCursor(cursorId).offset, 20);
  assert.equal(restored.record({ ...row, at: now, tokens: { input: 90, output: 10, total: 100 } }), false);
  assert.equal(fs.readFileSync(path.join(directory, "history.sqlite")).includes("never serialize"), false);
  reopened.close();
  now += 33 * 86_400_000;
  const expired = createTelemetryStore({ directory, now: () => now });
  const empty = createTelemetry({ now: () => now });
  expired.open(empty);
  assert.equal(empty.history(30).tokens.total, null);
  assert.equal(expired.loadCursor(cursorId), null);
  expired.close();
});

test("reader checkpoints only complete lines and recognizes same-size rewrites", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "character-telemetry-reader-"));
  const file = path.join(root, "events.jsonl");
  const loaded = [];
  let cursor;
  const reader = createJsonlReader({ rescanMs: 200, sources: [{
    root, matches: name => name === "events.jsonl", discover: async () => [file],
    key: () => "cursor", onLine: (_file, state, line) => { loaded.push(JSON.parse(line).n); return state; },
  }], saveCursor: (_id, value) => { cursor = structuredClone(value); }, loadCursor: () => cursor });
  t.after(() => { reader.stop(); fs.rmSync(root, { recursive: true, force: true }); });

  async function until(predicate) {
    for (let attempt = 0; attempt < 80 && !predicate(); attempt++) await delay(40);
    assert.ok(predicate());
  }

  fs.writeFileSync(file, '{"n":1}\n{"n":');
  reader.start();
  await until(() => cursor?.offset === 8);
  assert.deepEqual(loaded, [1]);
  assert.equal(cursor.offset, 8);
  fs.appendFileSync(file, '2}\n');
  await until(() => cursor?.offset === 16);
  assert.deepEqual(loaded, [1, 2]);
  fs.writeFileSync(file, '{"n":3}\n{"n":4}\n');
  await until(() => loaded.length > 3);
  assert.deepEqual(loaded, [1, 2, 3, 4]);
});

test("generation replay merges timing state at the old checkpoint without replaying usage", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "character-generation-replay-"));
  const file = path.join(root, "events.jsonl");
  fs.writeFileSync(file, "first\nsecond\nthird\n");
  const stat = fs.statSync(file);
  let cursor = { identity: [stat.dev, stat.ino, stat.birthtimeMs].join(":"), offset: 13,
    generationReplayed: true, state: { counted: 2 } };
  const seen = [];
  const reader = createJsonlReader({ sources: [{
    root, matches: () => true, discover: async () => [file], key: () => "file", replayTail: 64,
    replayVersion: 2,
    finishReplay: (state, replay) => ({ ...state, generation: replay.generation }),
    onLine(_file, state, line, options) {
      const replay = options?.replay === true;
      seen.push({ line, replay });
      return { ...state, generation: (state.generation ?? 0) + 1,
        ...(!replay && { counted: state.counted + 1 }) };
    },
  }], loadCursor: () => cursor, saveCursor: (_id, value) => { cursor = structuredClone(value); } });
  t.after(() => { reader.stop(); fs.rmSync(root, { recursive: true, force: true }); });
  reader.start();
  for (let attempt = 0; attempt < 50 && cursor.offset !== stat.size; attempt++) await delay(20);
  assert.deepEqual(seen, [{ line: "first", replay: true }, { line: "second", replay: true }, { line: "third", replay: false }]);
  assert.deepEqual(cursor.state, { counted: 3, generation: 3 });
});

test("consumption trend keeps exact per-client totals and missing-vs-zero semantics across all ranges", () => {
  let now = new Date(2026, 10, 29, 16, 10, 30).getTime();
  const events = [];
  const telemetry = createTelemetry({ now: () => now });
  const unsub = telemetry.subscribe(ev => events.push(ev.kind));

  // No data in 1h range yet
  const empty = telemetry.consumption("1h");
  assert.equal(empty.hasData, false);
  assert.equal(empty.tokens.total, null);
  assert.equal(empty.perMinuteRate, null);
  assert.equal(empty.latestRequest, null);
  assert.equal(empty.points.length, 60);
  assert.ok(empty.points.every(p => p.value === null && p.cumulative === null));

  // Ingest recent Antigravity step -> marks active while fresh, fires change notification
  const agStep = {
    type: "PLANNER_RESPONSE", source: "MODEL", status: "DONE", step_index: 1,
    created_at: now - 10_000, model: "gemini-4-neon-xhigh",
    input_tokens: 1000, cache_read_tokens: 2000, output_tokens: 300,
  };
  ingestAntigravity(telemetry, RAW, "antigravity-desktop", agStep);
  assert.ok(events.includes("record"));
  assert.equal(telemetry.live().active, 1);

  // Add a second session with explicit 0-token record to confirm 0 vs no-data distinction
  const zeroSession = fingerprint("codex", "11111111-1111-1111-1111-111111111111");
  telemetry.record({
    id: fingerprint("zero-rec"), sessionId: zeroSession, agent: "codex", client: "codex-desktop",
    model: "gpt-5", source: "codex-rollout", scope: "request", at: now - 5_000,
    tokens: { input: 0, cached: 0, output: 0, reasoning: 0, total: 0 },
  });

  const hour = telemetry.consumption("1h");
  assert.equal(hour.hasData, true);
  assert.equal(hour.tokens.total, 3300);
  assert.equal(hour.latestRequest.client, "codex-desktop");
  assert.equal(hour.options.sessionId.length, 2);
  const lastPoint = hour.points.at(-1);
  assert.equal(lastPoint.value, 3300);
  assert.equal(lastPoint.cumulative, 3300);
  const expectedClients = { "antigravity-desktop": 3300, "codex-desktop": 0 };
  assert.deepEqual(Object.fromEntries(lastPoint.clients), expectedClients);
  assert.deepEqual(Object.fromEntries(lastPoint.cumulativeClients), expectedClients);

  const ranges = { "1m": 12, "5m": 20, "1h": 60, "6h": 36, "1d": 24, "7d": 7, "30d": 30 };
  for (const [range, count] of Object.entries(ranges)) {
    const data = telemetry.consumption(range);
    assert.equal(data.range, range);
    assert.equal(data.points.length, count);
    assert.equal(data.points.at(-1).cumulative, 3300);
    assert.deepEqual(Object.fromEntries(data.points.at(-1).cumulativeClients), expectedClients);
    assert.deepEqual(data.points[0].clients, []);
    assert.equal(data.points[0].value, null);
  }
  const onlyAntigravity = telemetry.consumption("5m", { client: "antigravity-desktop" });
  assert.deepEqual(Object.fromEntries(onlyAntigravity.points.at(-1).cumulativeClients), { "antigravity-desktop": 3300 });

  // Filter strictly to zero-token session -> hasData=true, total=0 (NOT null!)
  const zeroFiltered = telemetry.consumption("1m", { sessionId: zeroSession });
  assert.equal(zeroFiltered.hasData, true);
  assert.equal(zeroFiltered.tokens.total, 0);
  assert.equal(zeroFiltered.points.length, 12);
  assert.ok(zeroFiltered.points.some(p => p.hasData && p.value === 0));

  // Advance 3 minutes -> Antigravity recent activity automatically expires
  now += 3 * 60_000;
  assert.equal(telemetry.live().active, 0);
  unsub();
});

test("hoverSnapshot preserves completed request speed separately from live rate and usage", () => {
  let now = new Date(2026, 10, 29, 16, 15, 0).getTime();
  const telemetry = createTelemetry({ now: () => now });
  assert.equal(hoverSnapshot(liveSnapshot(telemetry, []), telemetry.history(1)), null);

  ingestAntigravity(telemetry, RAW, "antigravity-desktop", {
    type: "PLANNER_RESPONSE", source: "MODEL", status: "DONE", step_index: 5,
    created_at: now - 5_000, model: "gemini-4-neon-xhigh",
    input_tokens: 10000, cache_read_tokens: 40000, output_tokens: 500,
  });
  telemetry.record({ kind: "generation", id: fingerprint("antigravity-hover-request"),
    sessionId: fingerprint("antigravity", RAW), agent: "antigravity", client: "antigravity-desktop",
    source: "antigravity-native-timing", at: now - 1000,
    metrics: { model: { tokens: 500, durationMs: 5000, accuracy: "native" } } });

  const activeHover = hoverSnapshot(liveSnapshot(telemetry, []), telemetry.history(1));
  assert.ok(activeHover);
  assert.equal(activeHover.primary.agent, "antigravity");
  assert.equal(activeHover.primary.model, "gemini-4-neon-xhigh");
  assert.equal(activeHover.primary.active, true);
  assert.equal(activeHover.primary.rate, null);
  assert.equal(activeHover.primary.lastTotal, 50500);
  assert.equal(activeHover.todayTotal, 50500);

  // Even after becoming idle, hover summary still shows separate client rows + own vs all-platform totals
  now += 5 * 60_000;
  // Also add an older idle Codex record and an active Character OS stream
  ingestCodex(telemetry, RAW, { client: "codex-desktop", model: "gpt-6.2-sol", active: false }, {
    type: "token_usage_record",
    timestamp: new Date(now - 60 * 60_000).toISOString(),
    payload: { response_id: "resp-hover-codex", usage: { input_tokens: 1000, cached_input_tokens: 400, output_tokens: 200, total_tokens: 1200 } },
  });
  const charMeta = { sessionId: "char-live-hover", agent: "character", client: "character-os", model: "deepseek-chat" };
  telemetry.session(charMeta, now - 1_000, { active: true, resetStream: true });
  telemetry.visible(charMeta, now - 500, 60, "character-visible-stream");

  const splitHover = hoverSnapshot(liveSnapshot(telemetry, []), telemetry.history(1));
  assert.ok(splitHover);
  assert.equal(splitHover.clients.length, 2);
  const codexRow = splitHover.clients.find(c => c.agent === "codex");
  const agRow = splitHover.clients.find(c => c.agent === "antigravity");
  assert.equal(codexRow.model, "gpt-6.2-sol");
  assert.equal(codexRow.active, false);
  assert.equal(codexRow.lastTotal, 1200);
  assert.equal(codexRow.todayTotal, 1200);
  assert.ok(codexRow.updatedAt);
  assert.equal(agRow.model, "gemini-4-neon-xhigh");
  assert.equal(agRow.active, false);
  assert.equal(agRow.lastTotal, 50500);
  assert.equal(agRow.todayTotal, 50500);
  assert.equal(agRow.completedRate.value, 100);
  assert.equal(agRow.completedRate.accuracy, "native");
  assert.equal(splitHover.todayTotal, 51700);
  assert.ok(splitHover.characterLive);
  assert.equal(splitHover.characterLive.model, "deepseek-chat");
  assert.ok(splitHover.characterLive.rate > 0);
});

test("post-compaction Codex rollouts and persisted duplicate counter-deltas do not double-count", () => {
  const now = Date.now();
  const telemetry = createTelemetry({ now: () => now });
  const counts = (input, cached, output, reasoning) => ({ input_tokens: input, cached_input_tokens: cached,
    output_tokens: output, reasoning_output_tokens: reasoning, total_tokens: input + output });
  let state = {};
  function event(type, payload, at) {
    state = ingestCodex(telemetry, RAW, state, { type, payload, timestamp: new Date(at).toISOString() });
  }
  const req1 = counts(1000, 800, 50, 10);
  const comp = counts(4000, 3000, 100, 20);
  const threadAfterComp = counts(5000, 3800, 150, 30);
  const req2 = counts(600, 500, 40, 5);
  const threadAfterReq2 = counts(5600, 4300, 190, 35);
  const tcAfterReq2 = counts(1600, 1300, 90, 15);

  event("session_meta", { id: RAW, cwd: "/private/projects/Example", originator: "Codex Desktop" }, now - 5000);
  event("token_usage_record", { thread_id: RAW, response_id: "r1", usage: req1, thread_token_usage: req1 }, now - 4000);
  event("event_msg", { type: "token_count", info: { total_token_usage: req1, last_token_usage: req1, last_usage_includes_reasoning: true } }, now - 3995);
  event("compacted", { window_number: 2 }, now - 3000);
  event("token_usage_record", { thread_id: RAW, response_id: "r-comp", usage: comp, thread_token_usage: threadAfterComp }, now - 2998);
  event("event_msg", { type: "token_count", info: {
    total_token_usage: req1,
    last_token_usage: { input_tokens: 0, cached_input_tokens: 0, output_tokens: 0, reasoning_output_tokens: 0, total_tokens: 53321 },
    last_usage_includes_reasoning: true,
  } }, now - 2990);
  event("token_usage_record", { thread_id: RAW, response_id: "r2", usage: req2, thread_token_usage: threadAfterReq2 }, now - 2000);
  event("event_msg", { type: "token_count", info: { total_token_usage: tcAfterReq2, last_token_usage: req2, last_usage_includes_reasoning: true } }, now - 1995);

  assert.equal(telemetry.history().tokens.total, 1050 + 4100 + 640);
  assert.equal(telemetry.query.usage({ period: "today", view: "summary" }).usageRecordsByScope.request, 3);
  assert.equal(telemetry.query.usage({ period: "today", view: "summary" }).usageRecordsByScope["counter-delta"], undefined);

  // Already-persisted duplicates and phantom compaction rows from older DBs are deduplicated on read
  // while non-duplicate legacy counter-deltas remain intact.
  const restored = createTelemetry({ now: () => now });
  const sid = fingerprint("codex", RAW);
  restored.record({ id: fingerprint("req-1"), sessionId: sid, agent: "codex", client: "codex-desktop",
    source: "codex-rollout", scope: "request", at: now - 2000, tokens: { input: 600, cached: 500, output: 40, total: 640 } }, { restore: true });
  restored.record({ id: fingerprint("dup-1"), sessionId: sid, agent: "codex", client: "codex-desktop",
    source: "codex-rollout", scope: "counter-delta", quotaCounter: "delta", at: now - 1995,
    tokens: { input: 600, cached: 500, output: 40, total: 640 } }, { restore: true });
  restored.record({ id: fingerprint("phantom-1"), sessionId: sid, agent: "codex", client: "codex-desktop",
    source: "codex-rollout", scope: "counter-delta", quotaCounter: "delta", at: now - 1500,
    tokens: { input: 0, cached: 0, output: 0, total: 53321 } }, { restore: true });
  restored.record({ id: fingerprint("legacy-1"), sessionId: fingerprint("codex", "legacy-only"), agent: "codex", client: "codex-cli",
    source: "codex-rollout", scope: "counter-delta", quotaCounter: "delta", at: now - 1000,
    tokens: { input: 100, cached: 0, output: 20, total: 120 } }, { restore: true });
  assert.equal(restored.query.usage({ period: "today", view: "summary" }).tokens.total, 760);
  assert.deepEqual(restored.query.usage({ period: "today", view: "summary" }).usageRecordsByScope, { request: 1, "counter-delta": 1 });
});
