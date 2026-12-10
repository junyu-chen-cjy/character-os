"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { createComputerUse } = require("../src/computer-use/core");
const { createChatService } = require("../src/chat-service");

const fixtureApp = { name: "Example", bundleId: "com.example.fixture" };
const secondApp = { name: "Other", bundleId: "com.example.other" };
const win = { windowId: 42, pid: 20, bundleId: fixtureApp.bundleId, app: fixtureApp.name };
const editor = "12345678-0000-0000-0000-000000000000";
const endpoint = "https://model.example/v1/chat/completions";
const signal = new AbortController().signal;
const call = (id, name, args) => ({ index: 0, id, type: "function", function: { name, arguments: JSON.stringify(args) } });

function fixture() {
  const calls = [];
  const prefs = { computerUseEnabled: true, computerUseRemoteImages: true };
  const computerUse = createComputerUse({
    adapter: {
      permissions: () => ({ accessibility: true, screenRecording: true }),
      begin: () => ({
        async run(name, args, runSignal) {
          runSignal.throwIfAborted();
          calls.push([name, args]);
          if (name === "get_application_catalog") return { status: "ok", apps: [fixtureApp, secondApp, { name: "QQ", bundleId: "com.tencent.qq" }] };
          if (name === "new_document") return { status: "ok", pid: win.pid, windowId: 43, window: { ...win, windowId: 43 }, verification: "new-window" };
          if (name === "get_windows") return { status: "ok", windows: [win] };
          if (name === "inspect_ui") return { status: "ok", elements: [{ id: editor, role: "AXTextArea", editable: true }] };
          if (name === "prepare_action") return { status: "ok", target: { role: "AXTextArea", control: "editor" } };
          return { status: "ok", pid: win.pid, verification: "fixture-verified" };
        },
        close() { calls.push(["close"]); },
      }),
    },
    getPreferences: () => prefs,
  });
  return { computerUse, calls };
}

async function use(task, name, args = {}) {
  const prepared = await task.prepare(name, args, { signal });
  if (!prepared.proceed && !prepared.confirm) return prepared;
  return task.execute(name, args, { signal, confirmation: prepared.confirm, onStage() {} });
}

test("text entry requires a directive rather than an input metric", () => {
  const { desktopIntent } = require("../src/computer-use/request-scope");
  assert.equal(desktopIntent("其中普通输入占多少？"), null);
  assert.equal(desktopIntent("How much of the input was cached?"), null);
  assert.equal(desktopIntent("在 TextEdit 中输入 alpha").literal, "alpha");
  assert.equal(desktopIntent("打开 TextEdit 并输入「乙」").literal, "乙");
});

test("one grant allows the current application's observation and verified input only", async () => {
  const f = fixture();
  const turn = f.computerUse.beginTurn({ endpoint, language: "en", goal: "Open Example and type “alpha” in its editor." });
  const args = { application: "Example" };
  const initial = await turn.prepare("open_application", args, { signal });
  assert.match(initial.confirm.message, /model\.example/);
  assert.equal((await turn.execute("open_application", args, { signal, confirmation: initial.confirm, onStage() {} })).status, "ok");
  await use(turn, "get_windows", args);
  const observation = { windowId: win.windowId };
  assert.deepEqual(await turn.prepare("inspect_ui", observation, { signal }), { proceed: true });
  assert.equal((await turn.execute("inspect_ui", observation, { signal, onStage() {} })).status, "ok");
  const text = { ...observation, elementId: editor, operation: "set_text", text: "alpha" };
  assert.equal((await use(turn, "ui_element", { ...text, text: "other text" })).code, "outside_request");
  assert.equal((await use(turn, "ui_element", text)).verification, "fixture-verified");
  assert.equal((await use(turn, "ui_element", text)).code, "already_attempted");
  turn.close();
  assert.equal((await use(turn, "get_windows", args)).status, "cancelled");

  const next = f.computerUse.beginTurn({ endpoint, goal: "Open Other." });
  assert.equal((await use(next, "open_application", args)).code, "unknown_target");
  assert.ok((await next.prepare("open_application", { application: "Other" }, { signal })).confirm);
  next.close();
});

test("a verified new window is immediately available for observation in the same grant", async () => {
  const f = fixture();
  const turn = f.computerUse.beginTurn({ endpoint, goal: "In Example, create a new document and type “alpha”." });
  assert.equal(turn.offers("open_application"), false);
  assert.equal(turn.offers("get_running_apps"), false);
  assert.equal(turn.offers("press_keys"), true);
  const created = await use(turn, "press_keys", { application: "Example", modifiers: ["command"], key: "n" });
  assert.equal(created.windowId, 43);
  assert.equal((await use(turn, "inspect_ui", { windowId: 43 })).status, "ok");
  assert.equal((await use(turn, "ui_element", { windowId: 43, elementId: editor, operation: "set_text", text: "alpha" })).status, "ok");
  assert.equal((await use(turn, "inspect_ui", { windowId: 42 })).code, "stale_window");
  assert.equal(f.calls.filter(([name]) => name === "get_windows").length, 0);
  turn.close();
});

test("private application contents and unavailable image modalities stay outside the grant", async () => {
  const f = fixture();
  const privateTurn = f.computerUse.beginTurn({ endpoint, imageInput: true, goal: "Inspect the QQ window and take a screenshot." });
  assert.equal((await use(privateTurn, "inspect_ui", { windowId: 7 })).code, "stale_window");
  assert.match((await privateTurn.prepare("open_application", { application: "QQ" }, { signal })).code, /outside/);
  privateTurn.close();
  const textModel = f.computerUse.beginTurn({ endpoint, imageInput: false, goal: "Take a screenshot of the Example window." });
  assert.equal(textModel.offers("get_screen"), false);
  assert.equal((await use(textModel, "get_screen", { windowId: 42 })).code, "outside_request");
  textModel.close();
  assert.ok(!f.calls.some(([name]) => name === "get_screen"));
});

test("ChatService cuts legacy desktop goals from SSE payloads and accepts only the current confirmation", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "computer-use-chat-test-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  await fs.mkdir(path.join(dir, "chat"));
  await fs.writeFile(path.join(dir, "chat", "history.json"), JSON.stringify({
    version: 1, selectedId: "test", sessions: [{
      id: "test", title: "Regression", messages: [
        { id: "legacy-user", role: "user", text: "Open Calculator and press 128." },
        { id: "legacy-reply", role: "assistant", text: "Previous desktop operation.", computerUse: true, status: "stopped" },
      ],
    }],
  }));
  const f = fixture();
  const payloads = [];
  const responses = [
    { tool_calls: [call("reused-provider-id", "open_application", { application: "Other" })] },
    { tool_calls: [call("reused-provider-id", "open_application", { application: "Example" })] },
    { content: "No open action requested." },
  ];
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    payloads.push(JSON.parse(options.body));
    const delta = responses.shift();
    assert.ok(delta);
    const finish_reason = delta.tool_calls ? "tool_calls" : "stop";
    return new Response("data: " + JSON.stringify({ choices: [{ delta, finish_reason }] }) + "\n\ndata: [DONE]\n\n", {
      headers: { "Content-Type": "text/event-stream" },
    });
  });

  const chat = createChatService({
    app: { getPath: () => dir, getLocale: () => "en" },
    getLang: () => "en",
    toolsRegistry: { search_memory: { name: "search_memory", description: "Read Memory" } },
    computerUse: f.computerUse,
  });
  const state = () => chat.buildStudioSnapshot({ markdownRenderer: { render: (text) => text }, renderedCache: new WeakMap() });
  async function until(check) {
    for (let i = 0; i < 100; i++) {
      const value = check();
      if (value) return value;
      await delay(10);
    }
    assert.fail("Expected chat state was not reached");
  }
  const confirmation = () => state().messages.at(-1)?.steps?.find((step) => step.status === "confirming");
  chat.saveModel({ baseUrl: "http://127.0.0.1:1234/v1", model: "fixture", apiKey: "", clearKey: false, systemPrompt: "", effort: "" });
  chat.send("Open Other.", { surface: "studio" });
  const first = await until(confirmation);
  chat.confirmTool({ stepId: first.id, approved: false });
  await until(() => state().messages.at(-1)?.status === "stopped");

  chat.send("Open Example.", { surface: "studio" });
  const second = await until(confirmation);
  assert.notEqual(first.id, second.id);
  chat.confirmTool({ stepId: first.id, approved: true });
  assert.equal(confirmation().id, second.id);
  chat.stopComputerUse();
  chat.confirmTool({ stepId: second.id, approved: true });
  await until(() => state().messages.at(-1)?.status === "stopped");

  chat.send("What should we discuss today?", { surface: "studio" });
  await until(() => state().messages.at(-1)?.status === "done");
  assert.deepEqual(payloads.map((p) => p.messages.filter((m) => m.role === "user").map((m) => m.content)), [
    ["Open Other."], ["Open Example."], ["What should we discuss today?"],
  ]);
  assert.ok(payloads[0].tools.every((tool) => tool.function.name !== "search_memory" && tool.function.name !== "get_screen"));
  assert.deepEqual(payloads[2].tools.map((tool) => tool.function.name), ["search_memory"]);
  assert.ok(!f.calls.some(([name]) => name === "open_application"));
});
