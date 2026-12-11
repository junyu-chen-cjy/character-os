"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { createCodexRolloutReader } = require("../src/agent-integration/codex-rollout-turns");
const { readCodexTurns } = require("../src/agent-integration/codex-adapter");
const { createAgentAwareness } = require("../src/agent-integration/agent-awareness");
const { turnIdentity } = require("../src/agent-integration/agent-identity");
const { createTelemetry, fingerprint } = require("../src/telemetry/core");
const { createTaskUsageQuery } = require("../src/telemetry/task-usage");
const { timeContext, requestedEpoch } = require("../src/chat-clock");

const at = 1796835972000;
const sid = "01982292-19e8-7481-aecc-be8e16424770";
const turnId = "01982292-19e8-7481-aecc-be8e16424771";

test("a Codex rollout limit remains exhausted even when App Server labels its terminal marker completed", async t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "character-native-quota-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const day = path.join(home, "sessions", "2026", "12", "09");
  fs.mkdirSync(day, { recursive: true });
  fs.writeFileSync(path.join(day, `rollout-2026-12-09T17-00-00-${sid}.jsonl`), [
    { type: "session_meta", payload: { id: sid, originator: "Codex Desktop" } },
    { type: "event_msg", payload: { type: "task_complete", turn_id: turnId, last_agent_message: null,
      error: { codex_error_info: "usage_limit_exceeded", message: "Native usage limit" } } },
  ].map(row => JSON.stringify({ timestamp: new Date(at).toISOString(), ...row })).join("\n") + "\n");
  const source = createCodexRolloutReader({ profiles: [{ home }], now: () => at });
  const [turn] = await readCodexTurns(sid, 1, { readLocal: source.read,
    query: async () => ({ status: "ok", result: { data: [{ id: turnId, status: "completed", items: [] }] } }) });
  assert.equal(turn.status, "quota_exhausted");
  assert.match(turn.error, /usage limit/);
  assert.equal(turn.answer, "");
});

test("a failed Codex App Server read uses the verified rollout and returns final text and native counter", async t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "character-native-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const day = path.join(home, "sessions", "2026", "12", "09");
  fs.mkdirSync(day, { recursive: true });
  const event = (type, payload, offset = 0) => JSON.stringify({ timestamp: new Date(at + offset).toISOString(), type, payload });
  fs.writeFileSync(path.join(day, `rollout-2026-12-09T17-00-00-${sid}.jsonl`), [
    event("session_meta", { id: sid, originator: "codex_cli_rs", cwd: "/fixture" }),
    event("event_msg", { type: "task_started", turn_id: turnId, started_at: at / 1000 }),
    event("response_item", { type: "message", role: "user", content: [{ type: "input_text", text: "Original request" }] }, 100),
    event("turn_context", { turn_id: turnId, model: "gpt-6.2-sol", effort: "high" }, 200),
    event("response_item", { type: "message", role: "assistant", phase: "commentary", content: [{ type: "output_text", text: "Private progress" }] }, 300),
    event("token_usage_record", { thread_id: sid, turn_id: turnId,
      turn_token_usage: { input_tokens: 75, cached_input_tokens: 33, output_tokens: 10, reasoning_output_tokens: 4, total_tokens: 85 } }, 900),
    event("event_msg", { type: "task_complete", turn_id: turnId, last_agent_message: "Final native answer", completed_at: at / 1000 + 1 }, 1000),
  ].join("\n") + "\n");
  const source = createCodexRolloutReader({ profiles: [{ home }], now: () => at + 1100 });
  const [turn] = await readCodexTurns(sid, 2, { query: async () => ({ status: "timeout" }), readLocal: source.read });
  assert.equal(turn.status, "completed");
  assert.equal(turn.prompt, "Original request");
  assert.equal(turn.answer, "Final native answer");
  assert.equal(turn.usage.tokens.total, 85);
  assert.equal(turn.usage.tokens.uncached, 42);
  assert.equal(turn.completedAt, at + 1000);
  assert.doesNotMatch(JSON.stringify(turn), /Private progress/);

  const reads = [];
  const awareness = createAgentAwareness({ now: () => at + 1100,
    rollout: { recent: opts => { reads.push(opts.excerptScope); return source.recent(opts); } },
    readCodex: (id, limit, options) => {
      reads.push([options.excerptScope, options.turnId]);
      return readCodexTurns(id, limit, { ...options, readLocal: source.read,
        query: () => assert.fail("An excerpt must not request both sides from App Server") });
    },
  });
  const scoped = await awareness.locate({ client: "codex-cli", scope: "last_finished" }, {}, { excerptScope: "answer" });
  assert.deepEqual(reads, ["metadata", ["answer", turnId]]);
  assert.equal(scoped.answer, "Final native answer");
  assert.equal(Object.hasOwn(scoped, "prompt"), false);
  const [promptOnly] = await source.read(sid, 1, { excerptScope: "prompt", turnId });
  assert.equal(promptOnly.prompt, "Original request");
  assert.equal(promptOnly.answer, "");

  fs.writeFileSync(path.join(day, `rollout-2026-12-09T17-00-00-${turnId}.jsonl`), [
    event("session_meta", { id: turnId, originator: "Codex Desktop", source: { subagent: { other: "guardian" } } }),
    event("event_msg", { type: "task_started", turn_id: turnId }, 1500),
    event("event_msg", { type: "task_complete", turn_id: turnId, last_agent_message: "Internal review" }, 2000),
  ].join("\n") + "\n");
  assert.deepEqual((await source.recent()).map(session => session.rawSessionId), [sid]);
  await assert.rejects(readCodexTurns(turnId, 1, {
    query: async () => ({ status: "ok", result: { data: [{ id: turnId, status: "completed" }] } }), readLocal: source.read,
  }), { code: "CODEX_INTERNAL_TRANSCRIPT" });
});

test("idle lookup keeps the newest finished native turn even before usage arrives", async () => {
  const old = { turnId: "old", startedAt: at - 40_000, completedAt: at - 35_000, status: "completed" };
  const fresh = { turnId, startedAt: at - 2_000, completedAt: at - 50, status: "completed", answer: "Fresh" };
  const awareness = createAgentAwareness({ now: () => at,
    registry: { refresh: async () => ({ sessions: [{ key: `codex:${sid}`, rawSessionId: sid, clientId: "codex", status: "idle" }] }) },
    rollout: { recent: async () => [{ rawSessionId: sid, turns: [fresh, old] }] } });
  const core = createTelemetry({ now: () => at });
  const oldIdentity = turnIdentity("codex", sid, old.turnId);
  core.record({ id: fingerprint("old"), sessionId: oldIdentity.sessionId, quotaTurn: oldIdentity.turnRef,
    agent: "codex", at: at - 36_000, source: "codex-rollout", tokens: { total: 12000 } });
  const query = createTaskUsageQuery({ telemetry: core, now: () => at, locateTurn: awareness.locate });
  const result = await query({ client: "codex", scope: "current" });
  assert.equal(result.scope, "last_finished");
  assert.equal(result.identity.nativeTurnId, turnId);
  assert.equal(result.attribution, "unknown");
  assert.equal(result.tokens, undefined);
  const mapped = await awareness.locate({ session: oldIdentity.sessionId }, {});
  assert.equal(mapped.identity.nativeSessionId, sid);
  assert.equal(mapped.identity.sessionId, oldIdentity.sessionId);
});

test("Codex queue rollout matches exact native user input after harness context", async t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "character-queue-provenance-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const day = path.join(home, "sessions", "2026", "12", "09");
  fs.mkdirSync(day, { recursive: true });
  const log = (type, payload) => JSON.stringify({ type, payload, timestamp: new Date(at).toISOString() });
  function user(text, kind, source, nativeTurn = turnId) {
    return log("response_item", { type: "message", role: "user", content: [{ type: "input_text", text }],
      internal_chat_message_metadata_passthrough: { turn_id: nativeTurn, content_item_kinds: [kind],
        content_item_metadata: [{ provenance: { type: source } }] } });
  }
  fs.writeFileSync(path.join(day, `rollout-2026-12-09T17-00-00-${sid}.jsonl`), [
    log("session_meta", { id: sid, originator: "Codex Desktop" }),
    log("event_msg", { type: "task_started", turn_id: turnId }),
    user("<environment_context>Harness settings</environment_context>", "environments.environment_context", "harness"),
    user("Another turn's input", "user.text", "user", "wrong-turn"),
    user("The exact approved request", "user.text", "user"),
    log("event_msg", { type: "task_complete", turn_id: turnId, last_agent_message: "Verified result" }),
  ].join("\n") + "\n");
  const source = createCodexRolloutReader({ profiles: [{ home }], now: () => at });
  const [turn] = await readCodexTurns(sid, 1, { query: async () => ({ status: "timeout" }), readLocal: source.read, observeExecution: true });
  assert.equal(turn.prompt, "The exact approved request");
  assert.equal(turn.status, "completed");
  assert.equal(turn.answer, "Verified result");
});

test("an explicitly requested Codex surface survives a broader model tool argument", async () => {
  const cli = { rawSessionId: sid, kind: "cli", turns: [{ turnId: "cli", status: "completed", completedAt: at - 1000 }] };
  const desktop = { rawSessionId: turnId, kind: "desktop", turns: [{ turnId: "desktop", status: "completed", completedAt: at - 10 }] };
  const awareness = createAgentAwareness({ now: () => at, rollout: { recent: async () => [desktop, cli] } });
  const turn = await awareness.locate({ client: "codex", scope: "last_finished" }, { originalRequest: "只查看 Codex CLI 的最近回合" });
  assert.equal(turn.identity.nativeTurnId, "cli");
  const { requestedClient } = require("../src/agent-integration/agent-identity");
  assert.equal(requestedClient("codex", "统计全部 Codex 用量。旧报告说 Codex CLI 可能漏报，请说明覆盖。"), "codex");
  assert.equal(requestedClient("codex", "只看 Codex CLI。"), "codex-cli");
  assert.equal(requestedClient("codex", "比较 Codex CLI 与 Codex Desktop 的用量。"), "codex");
});

test("approved native excerpt is reusable only for the same text and chat", async () => {
  const { createOrchestratorTools } = require("../src/orchestrator-tools");
  let answer = "Test answer";
  const identity = turnIdentity("codex", sid, turnId);
  const reads = [];
  const tools = createOrchestratorTools({ registry: {}, adapters: {},
    awareness: { locate: async (args, _ctx, options) => {
      assert.equal(Object.hasOwn(args, "content"), false);
      reads.push(options.excerptScope);
      return { status: "ok", identity, answer, prompt: "Private instruction", source: "codex-rollout" };
    } } });
  const tool = tools.read_session_history;
  const originalChat = { sessionId: "original", originalRequest: "请转述刚才的工作结果。" };
  const preview = await tool.prepareConfirmation({ content: "both" }, originalChat);
  assert.equal(reads.at(-1), "answer");
  assert.equal(preview.confirm.message, answer);
  assert.equal(preview.confirm.excerptScope, "answer");
  const modelResult = tool.execute({ content: "both" }, { ...originalChat, confirmation: preview.confirm });
  assert.equal(modelResult.excerpt, answer);
  assert.equal(modelResult.excerptScope, "answer");
  assert.doesNotMatch(JSON.stringify({ preview, modelResult }), /Private instruction/);
  const reused = await tool.prepareConfirmation({}, originalChat);
  assert.equal(reused.excerpt, answer);
  assert.equal(reused.excerptApproval, "granted");
  assert.ok((await tool.prepareConfirmation({}, { sessionId: "other" })).confirm);
  const fullRequest = { ...originalChat, originalRequest: "请展示完整对话。" };
  const full = await tool.prepareConfirmation({ content: "both" }, fullRequest);
  assert.equal(reads.at(-1), "both");
  assert.equal(full.confirm.message, `Private instruction\n\n${answer}`);
  assert.notEqual(full.confirm.approvalKey, preview.confirm.approvalKey);
  assert.equal(tool.execute({}, { ...originalChat, confirmation: full.confirm }).status, "error");
  const prompt = await tool.prepareConfirmation({ content: "both" }, { ...originalChat, originalRequest: "Show me the original prompt." });
  assert.equal(prompt.confirm.excerptScope, "prompt");
  assert.equal(prompt.confirm.message, "Private instruction");

  const { runAgentTurn } = require("../src/personal-agent-core");
  let confirmations = 0;
  await runAgentTurn({
    messages: [{ role: "user", content: originalChat.originalRequest }],
    registry: { read_session_history: tool }, turnContext: { sessionId: "wire" },
    requestConfirmation: (_id, card) => {
      confirmations++;
      assert.equal(card.message, answer);
      return true;
    },
    streamReplyFn: async ({ messages }) => {
      const last = messages.at(-1);
      if (last.role === "user") return { toolCalls: [{ id: "wide", function: {
        name: "read_session_history", arguments: '{"content":"both"}',
      } }] };
      assert.equal(last.tool_call_id, "wide");
      assert.doesNotMatch(JSON.stringify(messages), /Private instruction/);
      assert.equal(JSON.parse(last.content).excerpt, answer);
      assert.equal(JSON.parse(last.content).excerptScope, "answer");
      return { content: answer };
    },
  });
  assert.equal(confirmations, 1);
  answer = "Changed response";
  assert.ok((await tool.prepareConfirmation({}, originalChat)).confirm);
});

test("only explicit requests for source text widen transcript excerpts", () => {
  const { transcriptExcerptScope } = require("../src/agent-integration/agent-excerpt-scope");
  assert.equal(transcriptExcerptScope("答复是否遵循原始指令？"), "answer");
  assert.equal(transcriptExcerptScope("不要显示原始指令，只说做了什么。"), "answer");
  assert.equal(transcriptExcerptScope("What did the reply say about the original instructions?"), "answer");
  assert.equal(transcriptExcerptScope("把原始指令和最终回答都给我"), "both");
  assert.equal(transcriptExcerptScope("请显示相关历史上下文。"), "both");
  assert.equal(transcriptExcerptScope("What was the original instruction?"), "prompt");
  assert.equal(transcriptExcerptScope("Show me the original prompt behind that answer."), "prompt");
});

test("local time conversion respects Shanghai rollover and daylight saving changes", () => {
  const clock = timeContext(at, "Asia/Shanghai");
  assert.equal(clock.now.utc, "2026-12-09T17:06:12.000Z");
  assert.equal(clock.now.local, "2026-12-10 01:06:12");
  assert.equal(clock.now.offset, "UTC+08:00");
  assert.equal(clock.format(at - 120_000).ageMs, 120_000);
  const us = timeContext(at, "America/New_York");
  assert.equal(us.now.offset, "UTC-05:00");
  assert.equal(us.format(Date.parse("2026-07-01T12:00:00Z")).offset, "UTC-04:00");
  assert.equal(requestedEpoch("1796835972000 这个 Epoch 是几点？"), at);
});

test("both chat views share an unsent draft and only publish it after the first message", t => {
  const { createChatService } = require("../src/chat-service");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "character-draft-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const ledgerDraft = "linked-empty";
  const historyFile = path.join(dir, "chat", "history.json");
  fs.mkdirSync(path.dirname(historyFile));
  const empty = id => ({ id, title: "", messages: [], createdAt: at, updatedAt: at });
  fs.writeFileSync(historyFile, JSON.stringify({ version: 1, selectedId: "legacy-empty",
    sessions: [empty("legacy-empty"), empty(ledgerDraft), { ...empty("other"), attachments: ["retained"] },
      { ...empty("old"), title: "Previous conversation", messages: [{ role: "user", text: "Actual history" }] }] }));
  const srv = createChatService({ app: { getPath: () => dir }, hasChatReferences: id => id === ledgerDraft });
  const view = { markdownRenderer: { render: x => x }, renderedCache: new Map() };
  const draft = srv.create();
  assert.equal(srv.create().id, draft.id);
  assert.equal(srv.getSelectedId(), draft.id);
  assert.equal(srv.buildStudioSnapshot(view).selectedId, draft.id);
  assert.equal(srv.buildCompanionSnapshot(view).selectedId, draft.id);
  assert.deepEqual(srv.buildStudioSnapshot(view).sessions.map(x => x.id), [ledgerDraft, "other", "old"]);
  assert.equal(JSON.parse(fs.readFileSync(historyFile)).sessions.some(x => x.id === draft.id), false);
  srv.send("现在几点？", { sessionId: draft.id });
  assert.equal(srv.buildCompanionSnapshot(view).sessions.filter(x => x.id === draft.id).length, 1);
  assert.match(srv.findSession(draft.id).messages.at(-1).text, /UTC/);
  assert.equal(srv.findSession("old").messages[0].text, "Actual history");
});
