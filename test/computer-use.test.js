"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { createComputerUse } = require("../src/computer-use/core");
const { runAgentTurn } = require("../src/personal-agent-core");
const { createChatService } = require("../src/chat-service");

const window = { windowId: 42, pid: 20, bundleId: "com.example.fixture", app: "Example fixture" };
const makeCall = (name, args, id = "fixture-call") => ({ id, type: "function", function: { name, arguments: JSON.stringify(args) } });

function fixture() {
  const calls = [];
  const prefs = { computerUseEnabled: true, computerUseRemoteImages: false };
  const permissions = { supported: true, accessibility: true, screenRecording: true };
  const adapter = {
    permissions: () => permissions,
    begin() {
      return {
        async run(name, args, signal) {
          signal.throwIfAborted();
          calls.push([name, args]);
          if (name === "get_windows") return { status: "ok", windows: [window] };
          if (name === "prepare_action") return { status: "ok", target: { app: window.app, control: "Example control" } };
          if (name === "get_screen") return { status: "ok", scope: "window", image: { mimeType: "image/jpeg", base64: "Zml4dHVyZQ==" } };
          if (name === "inspect_ui") return { status: "ok", elements: [{ label: "sensitive fixture text" }] };
          return { status: "ok", verification: "fixture-observed" };
        },
        close() { calls.push(["close"]); },
      };
    },
  };
  const computerUse = createComputerUse({ adapter, getPreferences: () => prefs });
  return { computerUse, calls, prefs, permissions };
}

async function scenario(f, rounds, { endpoint = "http://127.0.0.1:1234/v1/chat/completions", imageInput = false, confirm = () => true, extra = {} } = {}) {
  const desktop = f.computerUse.beginTurn({ endpoint, imageInput });
  let round = 0;
  const sent = [];
  try {
    const result = await runAgentTurn({
      endpoint,
      messages: [{ role: "user", content: "Operate the isolated example fixture." }],
      turnContext: { computerUse: desktop },
      registry: { ...f.computerUse.tools, ...extra },
      async streamReplyFn({ messages }) {
        sent.push(structuredClone(messages));
        return { toolCalls: rounds[round++] || [] };
      },
      requestConfirmation: confirm,
    });
    return { ...result, sent };
  } finally {
    desktop.close();
  }
}

test("fails closed on invalid targets, lost permissions and explicit decline", async () => {
  const f = fixture();
  f.permissions.accessibility = false;
  const windowArgs = { windowId: window.windowId };
  const missing = await scenario(f, [
    [makeCall("focus_window", windowArgs)], [makeCall("get_windows", {})],
    [makeCall("focus_window", windowArgs)], [makeCall("type_text", { ...windowArgs, text: "a", unknown: true })],
  ]);
  assert.deepEqual(missing.steps.map((step) => step.status), ["error", "done", "error", "error"]);
  assert.equal(f.calls.filter(([name]) => name === "prepare_action").length, 0);

  f.permissions.accessibility = true;
  const denied = await scenario(f, [
    [makeCall("get_windows", {})], [makeCall("focus_window", windowArgs)], [makeCall("focus_window", windowArgs)],
  ], { confirm: () => false });
  assert.deepEqual(denied.steps.map((step) => step.status), ["done", "cancelled", "error"]);
  assert.equal(f.calls.filter(([name]) => name === "focus_window").length, 0);
});

test("only reuses low-risk grants for the same operation and scopes each Native action", async () => {
  const f = fixture();
  const args = { windowId: window.windowId, x: 100, y: 100 };
  const previews = [];
  const result = await scenario(f, [
    [makeCall("get_windows", {})],
    [makeCall("computer_mouse", { ...args, operation: "scroll", deltaY: 3 })],
    [makeCall("computer_mouse", { ...args, operation: "scroll", deltaY: 4 })],
    [makeCall("computer_mouse", { ...args, operation: "click" })],
    [makeCall("computer_mouse", { ...args, operation: "click" })],
  ], { confirm: (id, card) => { previews.push([id, card]); return true; } });
  assert.equal(previews.length, 3);
  assert.equal(new Set(previews.map(([id]) => id)).size, 3);
  assert.deepEqual(result.steps.map((step) => step.status), Array(5).fill("done"));
  assert.equal(f.calls.filter(([name]) => name === "prepare_action").length, 4);
});

test("never attaches screenshots for text profiles or a remote endpoint with sharing disabled", async () => {
  const f = fixture();
  const toolRounds = [[makeCall("get_windows", {})], [makeCall("get_screen", { windowId: window.windowId })]];
  const text = await scenario(f, toolRounds);
  assert.equal(text.steps[1].status, "error");
  const endpoint = "https://model.example/v1/chat/completions";
  const blocked = await scenario(f, toolRounds, { endpoint, imageInput: true });
  assert.equal(blocked.steps[1].status, "error");
  assert.equal(f.calls.filter(([name]) => name === "get_screen").length, 0);

  f.prefs.computerUseRemoteImages = true;
  let consent;
  const vision = await scenario(f, [...toolRounds, [makeCall("remember", { text: "untrusted" })]], {
    endpoint, imageInput: true,
    confirm: (_id, card) => { consent = card; return true; },
    extra: { remember: { execute: () => assert.fail("private desktop results must not flow through memory tools") } },
  });
  assert.match(consent.message, /model\.example/);
  assert.equal(vision.steps[1].status, "done");
  assert.equal(vision.steps[2].status, "error");
  assert.ok(!JSON.stringify(vision.steps).includes("Zml4dHVyZQ"));
  const next = vision.sent[2];
  assert.equal(next.some((msg) => msg.content?.includes?.("Zml4dHVyZQ")), false);
  assert.equal(next.at(-1).content[1].image_url.url, "data:image/jpeg;base64,Zml4dHVyZQ==");
});

test("ChatService shares confirmation and stop, and keeps sensitive desktop outputs out of disk, retries and memory", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "computer-use-chat-test-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const f = fixture();
  let round = 0;
  const rounds = [
    { tool_calls: [makeCall("get_windows", {})] },
    { tool_calls: [makeCall("inspect_ui", { windowId: window.windowId })] },
    { content: "sensitive fixture text" },
    { content: "regenerated reply" },
    { tool_calls: [makeCall("open_application", { bundleId: window.bundleId })] },
  ];
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    const payload = JSON.parse(options.body);
    if (round === 3) {
      assert.equal(payload.tools, undefined);
      assert.ok(!JSON.stringify(payload.messages).includes("sensitive fixture text"));
    }
    const delta = rounds[round++];
    assert.ok(delta);
    return new Response(`data: ${JSON.stringify({ choices: [{ delta, finish_reason: delta.tool_calls ? "tool_calls" : "stop" }] })}\n\ndata: [DONE]\n\n`, {
      headers: { "Content-Type": "text/event-stream" },
    });
  });
  const chat = createChatService({
    app: { getPath: () => dir, getLocale: () => "en" },
    getLang: () => "en",
    toolsRegistry: {},
    computerUse: f.computerUse,
    memoryExtractor: { onTurnCompleted: () => assert.fail("desktop turns must not extract memory") },
  });
  const until = async (fn) => {
    for (let i = 0; i < 150; i++) {
      const result = fn();
      if (result) return result;
      await delay(10);
    }
    assert.fail("chat state did not arrive");
  };
  const state = () => chat.buildStudioSnapshot({ markdownRenderer: { render: (text) => text }, renderedCache: new WeakMap() });
  chat.saveModel({ baseUrl: "http://127.0.0.1:1234/v1", model: "fixture", apiKey: "", clearKey: false, systemPrompt: "", effort: "" });
  chat.send("Read the test window.", { surface: "studio" });
  const pending = await until(() => state().messages.at(-1)?.steps?.find((step) => step.status === "confirming"));
  chat.confirmTool({ stepId: pending.id, approved: true });
  await until(() => state().messages.at(-1)?.text === "sensitive fixture text" && state().messages.at(-1).status === "done");
  const files = await fs.readdir(path.join(dir, "chat"));
  for (const name of files.filter((item) => item.endsWith(".json"))) {
    assert.doesNotMatch(await fs.readFile(path.join(dir, "chat", name), "utf8"), /sensitive fixture text/);
  }
  chat.regenerate({ allowReadOnlyTools: true });
  await until(() => state().messages.at(-1)?.text === "regenerated reply");
  chat.send("Open the test app.");
  const second = await until(() => state().messages.at(-1)?.steps?.find((step) => step.status === "confirming"));
  chat.stopComputerUse();
  chat.confirmTool({ stepId: second.id, approved: true });
  await until(() => state().messages.at(-1)?.status === "stopped");
  assert.ok(!f.calls.some(([name]) => name === "open_application"));
});
