"use strict";

const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { pathToFileURL } = require("node:url");
const { parseEndpoint, streamReply } = require("../src/chat-provider");
const { createChatWindow } = require("../src/chat-window");
const { createChatService } = require("../src/chat-service");
const { digest } = require("../src/agent-integration/dispatch-authorization");
const { projectFromPath } = require("../src/telemetry/core");

function event(delta) {
  return `data: ${JSON.stringify({ choices: [{ delta: { content: delta } }] })}\r\n\r\n`;
}

function streamOf(text) {
  return new ReadableStream({
    start(controller) {
      for (const byte of Buffer.from(text)) controller.enqueue(Uint8Array.of(byte));
      controller.close();
    },
  });
}

test("streams split UTF-8 deltas, normalizes the endpoint and refuses redirects", async t => {
  const endpoint = parseEndpoint("https://example.test/gateway/v1/");
  assert.equal(endpoint, "https://example.test/gateway/v1/chat/completions");
  assert.equal(parseEndpoint("http://127.0.0.1:8000/v1"), "http://127.0.0.1:8000/v1/chat/completions");
  assert.throws(() => parseEndpoint("http://example.test/v1"));
  assert.throws(() => parseEndpoint("https://user:secret@example.test/v1"));
  assert.throws(() => parseEndpoint("https://example.test/v1?key=secret"));

  t.mock.method(globalThis, "fetch", async (url, request) => {
    assert.equal(url, endpoint);
    assert.equal(request.redirect, "error");
    assert.equal(request.headers.Authorization, "Bearer fixture-key");
    assert.deepEqual(JSON.parse(request.body), {
      model: "fixture", stream: true, messages: [{ role: "user", content: "hello" }],
    });
    return new Response(streamOf(event("你好") + event(" **世界**") + "data: [DONE]\n\n"));
  });
  const deltas = [];
  await streamReply({
    endpoint, model: "fixture", apiKey: "fixture-key",
    messages: [{ role: "user", content: "hello" }], onDelta: value => deltas.push(value),
  });
  assert.deepEqual(deltas, ["你好", " **世界**"]);
});

test("reports an interrupted stream and keeps the received text", async t => {
  t.mock.method(globalThis, "fetch", async () => new Response(streamOf(event("partial"))));
  const deltas = [];
  await assert.rejects(streamReply({ onDelta: value => deltas.push(value) }), /before the model finished/);
  assert.deepEqual(deltas, ["partial"]);
});

function openFixture(directory, { onDecrypt = () => {} } = {}) {
  const handlers = new Map();
  const frame = { parent: null, url: pathToFileURL(path.resolve(__dirname, "../src/chat.html")).href };
  const updates = new EventEmitter();
  let window;

  class BrowserWindow extends EventEmitter {
    constructor() {
      super();
      window = this;
      this.webContents = new EventEmitter();
      this.webContents.setWindowOpenHandler = () => {};
      this.webContents.send = (_channel, next) => updates.emit("state", next);
    }
    loadFile() { return Promise.resolve(); }
    isDestroyed() { return false; }
  }

  const chat = createChatWindow({
    app: { getPath: () => directory },
    BrowserWindow,
    ipcMain: { handle: (channel, fn) => handlers.set(channel, fn) },
    nativeTheme: {},
    safeStorage: {
      isEncryptionAvailable: () => true,
      encryptString: value => Buffer.from(value.split("").reverse().join("")),
      decryptString: value => {
        onDecrypt();
        return value.toString().split("").reverse().join("");
      },
    },
  });
  chat.open();

  return {
    invoke(name, value) {
      return handlers.get(`chat:${name}`)({ sender: window.webContents, senderFrame: frame }, value);
    },
    foreignSnapshot() {
      return handlers.get("chat:get")({ sender: {}, senderFrame: frame });
    },
    waitForState(predicate) {
      return new Promise(resolve => {
        function listener(snapshot) {
          if (!predicate(snapshot)) return;
          updates.off("state", listener);
          resolve(snapshot);
        }
        updates.on("state", listener);
      });
    },
  };
}

test("stops generation, restores chat history, and never returns the saved key", { timeout: 2000 }, async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "character-chat-test-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  let keyReads = 0;
  const chat = openFixture(directory, { onDecrypt: () => { keyReads++; } });
  const preferences = { baseUrl: "https://example.test/v1", model: "fixture", systemPrompt: "Be brief." };
  const saved = chat.invoke("save-model", { ...preferences, apiKey: "fixture-key", clearKey: false });
  assert.equal(saved.state.model.hasKey, true);
  assert.equal(JSON.stringify(saved).includes("fixture-key"), false);
  assert.equal(fs.readFileSync(path.join(directory, "chat/model.json"), "utf8").includes("fixture-key"), false);
  assert.ok(chat.foreignSnapshot().error);
  chat.invoke("get");
  assert.equal(keyReads, 0, "view snapshots must not touch Keychain");

  let signal;
  t.mock.method(globalThis, "fetch", async (_url, request) => {
    signal = request.signal;
    assert.equal(request.headers.Authorization, "Bearer fixture-key");
    const messages = JSON.parse(request.body).messages;
    assert.equal(messages[0].role, "system");
    assert.match(messages[0].content, /System time:[\s\S]*Be brief\./);
    assert.deepEqual(messages.slice(1), [{ role: "user", content: "hello" }]);
    return new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(Buffer.from(event('**partial** <script>alert(1)</script> ![image](https://example.test/pixel)')));
        signal.addEventListener("abort", () => controller.error(signal.reason), { once: true });
      },
    }));
  });
  const streaming = chat.waitForState(state => state.messages.at(-1)?.html?.includes("partial"));
  assert.equal(chat.invoke("send", "hello").state.generating, true);
  assert.equal(chat.invoke("send", "second").error, "Stop the current reply before sending another message.");
  const { messages } = await streaming;
  assert.match(messages[1].html, /<strong>partial<\/strong>/);
  assert.doesNotMatch(messages[1].html, /<script|<img/);
  assert.equal(keyReads, 1, "progress IPC must not decrypt the key again");

  assert.equal(chat.invoke("stop").state.generating, false);
  assert.equal(signal.aborted, true);
  const restored = openFixture(directory);
  const state = restored.invoke("get").state;
  assert.equal(state.messages[0].text, "hello");
  assert.equal(state.messages[1].status, "stopped");
  assert.match(state.messages[1].html, /partial/);
  assert.equal(restored.invoke("create").state.sessions.length, 1);
  assert.equal(restored.invoke("select", state.selectedId).state.messages.length, 2);

  const newEndpoint = restored.invoke("save-model", {
    ...preferences, id: state.model.id, baseUrl: "https://other.example/v1", apiKey: "", clearKey: false,
  });
  assert.equal(newEndpoint.state.model.hasKey, false);
});

const sseFrame = data => `data: ${JSON.stringify(data)}\n\n`;

test("chat choices persist independently and background projects keep their approved provider and effort", async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "character-chat-models-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const requests = [];
  const records = [];
  t.mock.method(globalThis, "fetch", async (url, req) => {
    requests.push({ url: String(url), ...JSON.parse(req.body) });
    return new Response(streamOf(event("fixture reply") + "data: [DONE]\n\n"));
  });
  const open = () => createChatService({
    app: { getPath: () => directory },
    telemetry: { session() {}, visible() {}, record: row => records.push(row) },
  });
  const service = open();
  const defaults = { systemPrompt: "", apiKey: "", clearKey: false,
    capabilityOverride: { mapping: "reasoning_effort", levels: ["low", "high"] } };
  const alpha = service.saveModel({ ...defaults, baseUrl: "https://alpha.example/v1", model: "gpt-6-fixture-a" });
  const beta = service.saveModel({ ...defaults, baseUrl: "https://beta.example/v1", model: "gpt-6-fixture-b" });
  const snap = (s, id) => s.buildStudioSnapshot({ selectedSessionId: id, renderedCache: new Map(),
    markdownRenderer: { render: text => text } });
  async function send(s, id, msg) {
    s.send(msg, { sessionId: id });
    for (let i = 0; s.isGenerating() && i < 100; i++) await new Promise(resolve => setImmediate(resolve));
    assert.equal(s.isGenerating(), false);
  }

  const first = service.create();
  service.setModelEffort({ id: alpha.id, effort: "high", sessionId: first.id });
  await send(service, first.id, "first chat context");
  const second = service.create();
  service.selectModel(beta.id, second.id);
  service.setModelEffort({ id: beta.id, effort: "low", sessionId: second.id });
  await send(service, second.id, "second chat context");
  assert.equal(snap(service, first.id).model.effort, "high");
  assert.equal(snap(service, second.id).model.effort, "low");

  service.selectModel(beta.id, first.id);
  await send(service, first.id, "continue first chat");
  assert.equal(requests.at(-1).model, beta.model);
  assert.ok(requests.at(-1).messages.some(m => m.content === "first chat context"));
  assert.ok(!requests.at(-1).messages.some(m => m.content === "second chat context"));
  service.setDefaultModel(beta.id);
  const restarted = open();
  assert.equal(snap(restarted, second.id).model.effort, "low");
  assert.equal(snap(restarted, restarted.create().id).model.id, beta.id);
  const binding = (profile, effort) => ({ profileId: profile.id, effort,
    identity: digest([profile.id, profile.baseUrl, profile.model, effort, profile.capabilityOverride]) });
  const one = binding(alpha, "high");
  const two = binding(beta, "low");
  const plan = (profile, sessionId, project, marker) => restarted.planBackgroundGoal({ profile, sessionId, project,
    messages: [{ role: "user", content: marker }], maxOutputTokens: 200 });
  await Promise.all([plan(one, first.id, "/fixture/alpha", "plan one"), plan(two, second.id, "/fixture/beta", "plan two")]);
  for (const [expected, label, effort] of [[alpha, "one", "high"], [beta, "two", "low"]]) {
    const call = requests.find(r => r.messages.some(m => m.content === `plan ${label}`));
    assert.equal(call.url, `${expected.baseUrl}/chat/completions`);
    assert.equal(call.model, expected.model);
    assert.equal(call.reasoning_effort, effort);
  }
  assert.ok(records.some(row => row.projectId === projectFromPath("/fixture/alpha").projectId && row.model === alpha.model));
  assert.ok(records.some(row => row.projectId === projectFromPath("/fixture/beta").projectId && row.model === beta.model));
  restarted.saveModel({ ...defaults, id: alpha.id, baseUrl: "https://changed.example/v1", model: alpha.model });
  await assert.rejects(plan(one, first.id, "/fixture/alpha", "wrong destination"), /endpoint changed/);
  assert.ok(!requests.some(r => r.url.includes("changed.example")));
});

test("chat continues to receive separated stream phases while hidden or switched away", { timeout: 3000 }, async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "character-chat-progress-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const chat = openFixture(directory);
  chat.invoke("save-model", { baseUrl: "https://api.deepseek.com", model: "fixture", systemPrompt: "", apiKey: "", clearKey: false });
  let upstream;
  t.mock.method(globalThis, "fetch", async () => new Response(new ReadableStream({
    start(controller) { upstream = controller; },
  }), { headers: { "content-type": "text/event-stream" } }));
  const push = event => upstream.enqueue(Buffer.from(sseFrame(event)));

  const start = chat.invoke("send", "Stream progress").state;
  assert.equal(start.messages.at(-1).phase, "waiting");
  const firstPhase = chat.waitForState(state => state.messages.at(-1)?.phase === "reasoning");
  push({ choices: [{ delta: { reasoning_content: "provider only" } }] });
  const reasoning = await firstPhase;
  assert.doesNotMatch(JSON.stringify(reasoning), /provider only/);

  const firstText = chat.waitForState(state => state.messages.at(-1)?.html.includes("first"));
  push({ choices: [], usage: null });
  push({ choices: [{ delta: { content: [{ type: "text", text: "first" }] } }] });
  assert.equal((await firstText).generating, true);

  chat.invoke("set-panel-mode", "collapsed");
  assert.notEqual(chat.invoke("create").state.selectedId, start.selectedId);
  push({ choices: [{ delta: { content: " and second" } }] });
  const end = chat.waitForState(state => !state.generating);
  push({ choices: [{ delta: {}, finish_reason: "stop" }] });
  push({ choices: [], usage: { total_tokens: 17 } });
  upstream.enqueue(Buffer.from("data: [DONE]\n\n"));
  upstream.close();
  assert.equal((await end).panelMode, "collapsed");
  const restored = chat.invoke("select", start.selectedId).state;
  assert.equal(restored.messages.at(-1).text, "first and second");
  assert.equal(restored.messages.at(-1).status, "done");
  assert.doesNotMatch(fs.readFileSync(path.join(directory, "chat/history.json"), "utf8"), /provider only/);
});

test("explicit pre-stream usage-option rejection retries without it and leaves normal SSE delivery intact", async t => {
  const bodies = [];
  const statuses = [];
  const telemetry = { start(options) { return { finish(status) { statuses.push([options.retry === true, status]); } }; } };
  t.mock.method(globalThis, "fetch", async (_url, { body }) => {
    bodies.push(JSON.parse(body));
    if (bodies.length === 1) return Response.json({ error: { param: "stream_options.include_usage" } }, { status: 400 });
    return new Response(streamOf(event("visible") + "data: [DONE]\n\n"));
  });
  const deltas = [];
  await streamReply({ endpoint: "https://api.openai.com/v1/chat/completions", telemetry,
    onDelta: value => deltas.push(value) });
  assert.deepEqual(bodies.map(body => body.stream_options), [{ include_usage: true }, undefined]);
  assert.deepEqual(statuses, [[false, "failed"], [true, "completed"]]);
  assert.deepEqual(deltas, ["visible"]);
});

test("DeepSeek reasoning stays outside visible deltas and is replayed only to the next tool request", async t => {
  const { runAgentTurn } = require("../src/personal-agent-core");
  const bodies = [];
  const phases = [];
  t.mock.method(globalThis, "fetch", async (_url, { body }) => {
    bodies.push(JSON.parse(body));
    const input = bodies.length === 1 ? [
      { choices: [{ delta: { reasoning_content: "opaque provider field" } }] },
      { choices: [{ delta: { content: "Before" } }] },
      { choices: [{ delta: { tool_calls: [{ index: 0, id: "call", function: { name: "read_fixture", arguments: "{}" } }] },
        finish_reason: "tool_calls" }] },
    ] : [
      { choices: [{ delta: { content: "After" }, finish_reason: "stop" }] },
    ];
    return new Response(streamOf(input.map(sseFrame).join("") + "data: [DONE]\n\n"));
  });
  const result = await runAgentTurn({
    endpoint: "https://api.deepseek.com/chat/completions", model: "fixture",
    messages: [{ role: "user", content: "Run the tool" }],
    registry: { read_fixture: { description: "Return fixture data", parameters: { type: "object" },
      execute: async () => ({ status: "ok" }) } },
    onReasoning: () => phases.push("reasoning"),
    onDelta: text => phases.push(text),
  });
  assert.deepEqual(phases, ["reasoning", "Before", "\n", "After"]);
  assert.equal(result.text, "Before\nAfter");
  assert.equal(bodies[1].messages.find(message => message.role === "assistant").reasoning_content, "opaque provider field");
  assert.doesNotMatch(JSON.stringify(result), /opaque provider field/);
  assert.ok(bodies.every(body => body.stream_options === undefined));
});

test("provider control trailers never reach the streamed or final answer", async t => {
  const endings = [["Recorded tool results from this ", "turn (historical):\ninternal payload"],
    ["</｜", "｜DSML｜｜ invoke>", "hidden tail"], ["<", "ordinary comparison"]];
  let request = 0;
  t.mock.method(globalThis, "fetch", async () => new Response(streamOf(
    ["Visible.", ...endings[request++]].map(event).join("") + "data: [DONE]\n\n")));
  for (const expected of ["Visible.", "Visible.", "Visible.<ordinary comparison"]) {
    const deltas = [];
    const reply = await streamReply({ endpoint: "https://api.deepseek.com/chat/completions", model: "fixture",
      messages: [{ role: "user", content: "Test" }], onDelta: value => deltas.push(value) });
    assert.equal(deltas.join(""), expected);
    assert.equal(reply.content, expected);
  }
});

test("multi-tool agent turn streams incremental patches and distinct phases via chat:stream", { timeout: 3000 }, async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "character-chat-multitool-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const handlers = new Map();
  const listeners = new Map();
  const frame = { parent: null, url: pathToFileURL(path.resolve(__dirname, "../src/chat.html")).href };
  const changed = [];
  const patches = [];
  let win;

  class BrowserWindow extends EventEmitter {
    constructor() {
      super();
      win = this;
      this.webContents = new EventEmitter();
      this.webContents.setWindowOpenHandler = () => {};
      this.webContents.send = (channel, payload) => {
        if (channel === "chat:changed") changed.push(payload);
        else if (channel === "chat:stream") patches.push(payload);
      };
    }
    loadFile() { return Promise.resolve(); }
    isDestroyed() { return false; }
  }

  let round = 0;
  let ctrl1;
  let ctrl2;
  t.mock.method(globalThis, "fetch", async () => {
    round += 1;
    return new Response(new ReadableStream({
      start(controller) {
        if (round === 1) ctrl1 = controller;
        else ctrl2 = controller;
      },
    }), { headers: { "content-type": "text/event-stream" } });
  });

  const chat = createChatWindow({
    app: { getPath: () => directory },
    BrowserWindow,
    ipcMain: {
      handle: (channel, fn) => handlers.set(channel, fn),
      on: (channel, fn) => listeners.set(channel, fn),
    },
    nativeTheme: {},
    safeStorage: { isEncryptionAvailable: () => false },
    toolsRegistry: {
      get_quota: { name: "get_quota", description: "Read quota", parameters: { type: "object" }, execute: async () => ({ services: [] }) },
      list_agent_sessions: { name: "list_agent_sessions", description: "List sessions", parameters: { type: "object" }, execute: async () => ({ liveCount: 1, recentCount: 1, clients: [] }) },
    },
  });
  chat.open();
  listeners.get("chat:stream-ready")({ sender: win.webContents });
  const invoke = (name, value) => handlers.get(`chat:${name}`)({ sender: win.webContents, senderFrame: frame }, value);
  invoke("save-model", { baseUrl: "https://api.deepseek.com/v1", model: "deepseek-chat", systemPrompt: "", apiKey: "", clearKey: false });
  invoke("send", "Check quota and sessions");

  await new Promise(r => setTimeout(r, 20));
  ctrl1.enqueue(Buffer.from(sseFrame({ choices: [{ delta: { content: "Checking now." } }] })));
  await new Promise(r => setTimeout(r, 20));
  assert.ok(changed.some(s => s.messages.at(-1)?.html?.includes("Checking now.")), "first visible delta must flush immediately");

  ctrl1.enqueue(Buffer.from(sseFrame({
    choices: [{ delta: { tool_calls: [
      { index: 0, id: "c1", function: { name: "get_quota", arguments: "{}" } },
      { index: 1, id: "c2", function: { name: "list_agent_sessions", arguments: "{}" } },
    ] }, finish_reason: "tool_calls" }],
  })));
  ctrl1.enqueue(Buffer.from("data: [DONE]\n\n"));
  ctrl1.close();

  await new Promise(r => setTimeout(r, 80));
  assert.ok(patches.some(p => p.phase === "tool-calling"), "tool call streaming must emit tool-calling phase");
  assert.ok(patches.some(p => p.phase === "waiting"), "post-tool round start must emit waiting phase");

  ctrl2.enqueue(Buffer.from(sseFrame({ choices: [{ delta: { content: "Part A " } }] })));
  await new Promise(r => setTimeout(r, 50));
  ctrl2.enqueue(Buffer.from(sseFrame({ choices: [{ delta: { content: "Part B" } }] })));
  await new Promise(r => setTimeout(r, 50));
  ctrl2.enqueue(Buffer.from(sseFrame({ choices: [{ delta: {}, finish_reason: "stop" }] })));
  ctrl2.enqueue(Buffer.from("data: [DONE]\n\n"));
  ctrl2.close();

  await new Promise(r => setTimeout(r, 60));
  assert.ok(patches.some(p => p.html.includes("Part A") && !p.html.includes("Part B")), "must stream incremental visible deltas before completion");
  const finalState = invoke("get").state;
  assert.equal(finalState.generating, false);
  assert.equal(finalState.messages.at(-1).text, "Checking now.\nPart A Part B");
  assert.equal(finalState.messages.at(-1).steps.length, 2);
});

test("a task-usage follow-up carries the clarification and pairs fresh read-only tool output", async t => {
  const { createChatService } = require("../src/chat-service");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "character-run-context-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const requestBodies = [];
  let queries = 0;
  const turn = { client: "codex", nativeSessionId: "fixture-session", nativeTurnId: "fixture-turn" };
  t.mock.method(globalThis, "fetch", async (_url, request) => {
    const body = JSON.parse(request.body);
    requestBodies.push(body);
    const tcp = requestBodies.length === 2 ? { tool_calls: [{ index: 0, id: "fresh-usage",
      function: { name: "get_task_usage", arguments: '{"scope":"current","client":"codex"}' } }] }
      : requestBodies.length === 4 ? { tool_calls: [{ index: 0, id: "cache-breakdown",
        function: { name: "get_task_usage", arguments: '{"scope":"turn"}' } }] }
      : { content: requestBodies.length === 1 ? "按单轮计算。" : "已记录 420 Token。" };
    return new Response(streamOf("data: " + JSON.stringify({ choices: [{ delta: tcp, finish_reason: "stop" }] })
      + "\n\ndata: [DONE]\n\n"), { headers: { "content-type": "text/event-stream" } });
  });
  const tool = (name, execute) => ({ name, execute, description: name, parameters: { type: "object" } });
  const chat = createChatService({ app: { getPath: () => dir }, toolsRegistry: {
    get_task_usage: tool("get_task_usage", (args, context) => {
      queries++;
      if (queries === 1) assert.deepEqual(args, { scope: "current", client: "codex" });
      else {
        assert.deepEqual(args, { scope: "turn" });
        assert.deepEqual(context.agentReference, turn);
      }
      return { status: "ok", identity: turn, tokens: { total: 420 } };
    }),
    send_agent_message: tool("send_agent_message", () => assert.fail("read-only follow-up must not dispatch")),
  } });
  chat.saveModel({ baseUrl: "http://127.0.0.1:11434/v1", model: "fixture", apiKey: "", systemPrompt: "", clearKey: false });
  const idle = async () => {
    for (let i = 0; chat.isGenerating() && i < 80; i++) await new Promise(resolve => setTimeout(resolve, 5));
    assert.equal(chat.isGenerating(), false);
  };
  const prior = "我只关心刚才的 Codex 会话，上一轮结束后空了 35 分钟。";
  const session = chat.send(prior);
  await idle();
  const followup = "它这轮目前用掉多少 Token？";
  chat.send(followup, { sessionId: session.id });
  await idle();
  assert.equal(queries, 1);
  assert.deepEqual(requestBodies[1].messages.slice(-3).map(m => m.content), [prior, "按单轮计算。", followup]);
  assert.equal(requestBodies[1].tool_choice.function.name, "get_task_usage");
  assert.deepEqual(requestBodies[1].tools.map(item => item.function.name), ["get_task_usage"]);
  assert.equal(requestBodies[2].messages.at(-2).tool_calls[0].id, "fresh-usage");
  assert.equal(requestBodies[2].messages.at(-1).tool_call_id, "fresh-usage");
  assert.equal(chat.findSession(session.id).messages.at(-1).text, "已记录 420 Token。");
  const breakdown = "剔除缓存输入后剩多少？";
  chat.send(breakdown, { sessionId: session.id });
  await idle();
  assert.equal(queries, 2);
  assert.equal(requestBodies[3].tool_choice.function.name, "get_task_usage");
  assert.equal(requestBodies[3].messages[0].role, "system");
  assert.match(requestBodies[3].messages[0].content, /Prior local tool evidence/);
  assert.deepEqual(requestBodies[3].messages.slice(-3).map(m => m.content), [followup, "已记录 420 Token。", breakdown]);
});

test("ChatService caches decrypted API keys in memory per ciphertext and clears on update, delete or exit", { timeout: 2000 }, async t => {
  const { createChatService } = require("../src/chat-service");
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "character-chat-keycache-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  let decryptCalls = 0;
  const seenAuth = [];
  t.mock.method(globalThis, "fetch", async (_url, request) => {
    seenAuth.push(request.headers.Authorization);
    return new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(Buffer.from(event("ok")));
        controller.enqueue(Buffer.from("data: [DONE]\n\n"));
        controller.close();
      },
    }));
  });
  const chat = createChatService({
    app: { getPath: () => directory },
    getLang: () => "zh",
    safeStorage: {
      isEncryptionAvailable: () => true,
      encryptString: value => Buffer.from(`enc:${value}`, "utf8"),
      decryptString: buf => {
        decryptCalls++;
        return buf.toString("utf8").replace(/^enc:/, "");
      },
    },
  });
  const saved = chat.saveModel({ baseUrl: "https://api.deepseek.com/v1", model: "deepseek-chat", systemPrompt: "", apiKey: "sk-key-one", clearKey: false });
  assert.equal(decryptCalls, 0);
  const idle = async () => {
    for (let i = 0; chat.isGenerating() && i < 80; i++) await new Promise(resolve => setTimeout(resolve, 5));
    assert.equal(chat.isGenerating(), false);
  };
  const s1 = chat.send("turn 1");
  await idle();
  chat.send("turn 2", { sessionId: s1.id });
  await idle();
  chat.regenerate({ sessionId: s1.id });
  await idle();
  assert.equal(decryptCalls, 1, "consecutive chat turns must reuse main-process decrypted key cache");
  assert.deepEqual(seenAuth, ["Bearer sk-key-one", "Bearer sk-key-one", "Bearer sk-key-one"]);

  // Updating non-key fields keeps the cache valid
  chat.saveModel({ id: saved.id, baseUrl: "https://api.deepseek.com/v1", model: "deepseek-chat", systemPrompt: "brief", apiKey: "", clearKey: false });
  chat.send("turn 3", { sessionId: s1.id });
  await idle();
  assert.equal(decryptCalls, 1);

  // Rotating the API key invalidates the cache and decrypts the new ciphertext once
  chat.saveModel({ id: saved.id, baseUrl: "https://api.deepseek.com/v1", model: "deepseek-chat", systemPrompt: "", apiKey: "sk-key-two", clearKey: false });
  chat.send("turn 4", { sessionId: s1.id });
  await idle();
  chat.send("turn 5", { sessionId: s1.id });
  await idle();
  assert.equal(decryptCalls, 2);
  assert.equal(seenAuth.at(-1), "Bearer sk-key-two");

  // Explicit cache wipe (used on app before-quit) forces next read to decrypt again
  chat.clearCredentialCache();
  chat.send("turn 6", { sessionId: s1.id });
  await idle();
  assert.equal(decryptCalls, 3);
  assert.equal(fs.readFileSync(path.join(directory, "chat/model.json"), "utf8").includes("sk-key"), false);
});
