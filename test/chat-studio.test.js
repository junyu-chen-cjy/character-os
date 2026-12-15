"use strict";

const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const Module = require("node:module");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { pathToFileURL } = require("node:url");

const { createChatMarkdownRenderer } = require("../src/chat-markdown");
const { getSupportedReasoningEfforts } = require("../src/chat-model-profiles");
const { createChatService, sanitizeToolValue } = require("../src/chat-service");
const { createChatWindow } = require("../src/chat-window");
const { createChatStudioWindow } = require("../src/chat-studio-window");
const { createDesktopBridgeAdapter } = require("../src/studio/platform-adapter");
const { createStudioClientService } = require("../src/studio/client-service");
const { createMemoryCore } = require("../src/memory/core");
const { createMemoryExtractor } = require("../src/memory/extractor");
const { createMemoryTools } = require("../src/memory/tools");

function makeTempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "character-studio-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function sseFrame(data) {
  return `data: ${JSON.stringify(data)}\n\n`;
}

function streamFromFrames(frames) {
  return new ReadableStream({
    start(ctrl) {
      for (const f of frames) {
        ctrl.enqueue(Buffer.from(typeof f === "string" ? f : sseFrame(f)));
      }
      ctrl.enqueue(Buffer.from("data: [DONE]\n\n"));
      ctrl.close();
    },
  });
}

function createMockIpcMain() {
  const handlers = new Map();
  const listeners = new Map();
  return {
    handlers,
    listeners,
    handle(channel, fn) {
      handlers.set(channel, fn);
    },
    on(channel, fn) {
      const list = listeners.get(channel) || [];
      list.push(fn);
      listeners.set(channel, list);
    },
    emit(channel, event, payload) {
      for (const fn of listeners.get(channel) || []) fn(event, payload);
    },
  };
}

function createDualWindowHarness(dir, { toolsRegistry = {}, memoryCore = null, memoryExtractor = null, lang = "zh" } = {}) {
  const ipcMain = createMockIpcMain();
  const companionFrame = { parent: null, url: pathToFileURL(path.resolve(__dirname, "../src/chat.html")).href };
  const studioFrame = { parent: null, url: pathToFileURL(path.resolve(__dirname, "../src/studio/studio.html")).href };

  const companionEvents = [];
  const companionStreams = [];
  const studioEvents = [];
  const studioStreams = [];

  let lastCompanionWin = null;
  let lastStudioWin = null;
  const standardCreated = [];
  const standardShown = [];

  class MockBrowserWindow extends EventEmitter {
    constructor(opts = {}) {
      super();
      this.opts = opts;
      this._bounds = {
        x: opts.x ?? 100,
        y: opts.y ?? 100,
        width: opts.width ?? 1140,
        height: opts.height ?? 760,
      };
      this._destroyed = false;
      this._visible = false;
      this._minimized = false;
      this._fullscreen = false;
      this.webContents = new EventEmitter();
      this.webContents.setWindowOpenHandler = () => {};
      this.webContents.isLoading = () => false;
      this.webContents.isDestroyed = () => this._destroyed;
      this.webContents.focus = () => {};
      this.webContents.send = (channel, payload) => {
        if (channel === "chat:changed") companionEvents.push(payload);
        else if (channel === "chat:stream") companionStreams.push(payload);
        else if (channel === "studio:changed") studioEvents.push(payload);
        else if (channel === "studio:stream") studioStreams.push(payload);
        this.webContents.emit(channel, {}, payload);
      };

      if (opts.type === "panel" || opts.frame === false) {
        lastCompanionWin = this;
      } else {
        lastStudioWin = this;
      }
    }
    loadFile() {
      setImmediate(() => {
        if (!this._destroyed) {
          this.emit("ready-to-show");
          this.webContents.emit("did-finish-load");
        }
      });
      return Promise.resolve();
    }
    show() { this._visible = true; }
    showInactive() { this._visible = true; }
    hide() { this._visible = false; }
    focus() {}
    moveTop() {}
    restore() { this._minimized = false; }
    minimize() { this._minimized = true; }
    setFullScreen(flag) {
      this._fullscreen = Boolean(flag);
      this.emit(this._fullscreen ? "enter-full-screen" : "leave-full-screen");
    }
    isFullScreen() { return this._fullscreen; }
    isMinimized() { return this._minimized; }
    isVisible() { return this._visible; }
    isFocused() { return true; }
    isDestroyed() { return this._destroyed; }
    getBounds() { return { ...this._bounds }; }
    getNormalBounds() { return { ...this._bounds }; }
    setBounds(b) { this._bounds = { ...this._bounds, ...b }; }
    setSize(w, h) { this._bounds.width = w; this._bounds.height = h; }
    setPosition(x, y) { this._bounds.x = x; this._bounds.y = y; }
    getPosition() { return [this._bounds.x, this._bounds.y]; }
    setResizable() {}
    isResizable() { return true; }
    setMinimumSize() {}
    setMaximumSize() {}
    setAlwaysOnTop() {}
    setTitle(t) { this.title = t; }
    setBackgroundColor(c) { this.bg = c; }
    close() {
      const ev = { defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
      this.emit("close", ev);
      if (!ev.defaultPrevented) {
        this._destroyed = true;
        this._visible = false;
        this.emit("closed");
      }
    }
  }

  const safeStorage = {
    isEncryptionAvailable: () => true,
    encryptString: (v) => Buffer.from(`enc:${v}`, "utf8"),
    decryptString: (b) => {
      const s = b.toString("utf8");
      if (!s.startsWith("enc:")) throw new Error("unreadable");
      return s.slice(4);
    },
  };

  const chatService = createChatService({
    app: { getPath: () => dir },
    safeStorage,
    getLang: () => lang,
    toolsRegistry,
    memoryCore,
    memoryExtractor,
    getWorkingContext: () => ({ projects: ["character-os"], activeAgents: ["codex"] }),
  });

  const studio = createChatStudioWindow({
    app: { getPath: () => dir },
    BrowserWindow: MockBrowserWindow,
    ipcMain,
    nativeTheme: { shouldUseDarkColors: true, on: () => {} },
    chatService,
    memoryCore,
    getLang: () => lang,
    onBeforeStandardCreate: () => standardCreated.push(Date.now()),
    onOrdinaryShow: (w) => { standardShown.push(w); return { settleMs: 0 }; },
  });

  const companion = createChatWindow({
    app: { getPath: () => dir },
    BrowserWindow: MockBrowserWindow,
    ipcMain,
    nativeTheme: { shouldUseDarkColors: true, on: () => {} },
    safeStorage,
    getLang: () => lang,
    toolsRegistry,
    memoryCore,
    memoryExtractor,
    chatService,
    onOpenStudio: (opts) => studio.open(opts),
  });

  return {
    ipcMain,
    chatService,
    companion,
    studio,
    companionEvents,
    companionStreams,
    studioEvents,
    studioStreams,
    standardCreated,
    standardShown,
    getCompanionWin: () => lastCompanionWin,
    getStudioWin: () => lastStudioWin,
    enableCompanionStream() {
      ipcMain.emit("chat:stream-ready", { sender: lastCompanionWin.webContents });
    },
    enableStudioStream() {
      ipcMain.emit("studio:stream-ready", { sender: lastStudioWin.webContents });
    },
    invokeCompanion(action, value) {
      return ipcMain.handlers.get(`chat:${action}`)({ sender: lastCompanionWin.webContents, senderFrame: companionFrame }, value);
    },
    invokeStudio(action, payload) {
      return ipcMain.handlers.get(`studio:${action}`)({ sender: lastStudioWin.webContents, senderFrame: studioFrame }, payload);
    },
    createStudioClient() {
      const host = {
        platform: "darwin",
        invoke: (action, payload) => ipcMain.handlers.get(`studio:${action}`)({ sender: lastStudioWin.webContents, senderFrame: studioFrame }, payload),
        streamReady: () => ipcMain.emit("studio:stream-ready", { sender: lastStudioWin.webContents }),
        onChanged: (cb) => {
          const fn = (_e, st) => cb(st);
          lastStudioWin.webContents.on("studio:changed", fn);
          return () => lastStudioWin.webContents.off("studio:changed", fn);
        },
        onStream: (cb) => {
          const fn = (_e, p) => cb(p);
          lastStudioWin.webContents.on("studio:stream", fn);
          return () => lastStudioWin.webContents.off("studio:stream", fn);
        },
      };
      return createStudioClientService(createDesktopBridgeAdapter(host));
    },
  };
}

test("Markdown, native MathML LaTeX, code highlighting, and XSS/link sanitization", () => {
  const md = createChatMarkdownRenderer({ studioCodeChrome: true });
  const html = md.render([
    "# Studio Title",
    "### Section",
    "- Item A",
    "- Item B",
    "",
    "> Quoted note with inline formula $E = mc^2$, script $\\mathcal{L}_{ce}$, code `$HOME` + `$PATH`, and currency $100 to $250.",
    "",
    "| Model | Formula |",
    "| --- | --- |",
    "| Attention | $\\text{Attention}(Q,K,V) = \\operatorname{softmax}\\left(\\frac{QK^T}{\\sqrt{d_k}}\\right)V$ |",
    "",
    "$$",
    "A = \\begin{pmatrix} 1 & 2 \\\\ 3 & 4 \\end{pmatrix}",
    "$$",
    "",
    "```python",
    "def compute(x: int) -> int:",
    "    # comment",
    '    return x * 2  # "<script>bad()</script>"',
    "```",
    "",
    "[Evil](javascript:alert(1)) [Data](data:text/html,evil) [Safe](https://openai.com) <script>window.pwn=1</script> ![tracker](https://evil.test/1.png)",
  ].join("\n"));

  assert.match(html, /<h1>Studio Title<\/h1>/);
  assert.match(html, /<h3>Section<\/h3>/);
  assert.match(html, /<div class="md-table-wrap"><table>/);
  assert.match(html, /<mfrac><mrow><mi>Q<\/mi><msup><mi>K<\/mi><mi>T<\/mi><\/msup><\/mrow><msqrt><msub><mi>d<\/mi><mi>k<\/mi><\/msub><\/msqrt><\/mfrac>/);
  assert.match(html, /<mtable><mtr><mtd><mn>1<\/mn><\/mtd><mtd><mn>2<\/mn><\/mtd><\/mtr>/);
  assert.match(html, /currency \$100 to \$250/);
  assert.match(html, /<code>\$HOME<\/code> \+ <code>\$PATH<\/code>/);
  assert.match(html, /<mi>ℒ<\/mi>/);
  assert.match(html, /class="md-codeblock" data-lang="python"/);
  assert.match(html, /data-copy-code="1"/);
  assert.match(html, /class="tok-kw">def<\/span>/);
  assert.doesNotMatch(html, /<script>/);
  assert.doesNotMatch(html, /href="javascript:/i);
  assert.doesNotMatch(html, /href="data:/i);
  assert.doesNotMatch(html, /<img/i);
  assert.match(html, /href="https:\/\/openai\.com" rel="noopener noreferrer" target="_blank"/);
});

test("Model reasoning effort capability detection never fabricates unsupported tiers", () => {
  assert.deepEqual(getSupportedReasoningEfforts({ model: "deepseek-chat" }), []);
  assert.deepEqual(getSupportedReasoningEfforts({ model: "deepseek-reasoner" }), []);
  assert.deepEqual(getSupportedReasoningEfforts({ model: "qwen2.5-0.5b-instruct" }), []);
  assert.deepEqual(getSupportedReasoningEfforts({ model: "gpt-4o" }), []);
  assert.deepEqual(getSupportedReasoningEfforts({ baseUrl: "https://api.openai.com/v1", model: "o3" }), ["low", "medium", "high"]);
  assert.deepEqual(getSupportedReasoningEfforts({ baseUrl: "https://api.openai.com/v1", model: "gpt-5.2" }), ["none", "low", "medium", "high", "xhigh"]);
  assert.deepEqual(getSupportedReasoningEfforts({ model: "gemini-2.5-pro" }), []);

  assert.deepEqual(
    sanitizeToolValue({ apiKey: "sk-1234567890abcdef", header: "Bearer secret_abc123", total_tokens: 9240111 }),
    { apiKey: "[REDACTED]", header: "Bearer [REDACTED]", total_tokens: 9240111 },
  );
});

test("Studio refuses a composer submission tied to a different chat", async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "character-studio-chat-fence-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const h = createDualWindowHarness(dir, { lang: "en" });
  h.studio.open();
  const client = h.createStudioClient();
  await client.init();
  await client.createSession();
  const previous = client.getState().selectedId;
  await client.startTemporaryChat();
  const current = client.getState();
  assert.notEqual(current.selectedId, previous);
  const result = await client.sendMessage("Scoped to the first chat", { sessionId: previous });
  assert.match(result.error, /selected chat changed/i);
  assert.equal(client.getState().messages.length, 0);
});

test("Dual-window shared session, live streaming sync, tool confirmation, stop, and window state persistence", async (t) => {
  const dir = makeTempDir(t);
  let toolExecCount = 0;
  let fetchCount = 0;
  const controllers = [];

  t.mock.method(globalThis, "fetch", async () => {
    fetchCount += 1;
    const idx = fetchCount;
    return new Response(new ReadableStream({
      start(c) { controllers[idx] = c; },
    }), { headers: { "content-type": "text/event-stream" } });
  });

  const toolsRegistry = {
    send_agent_message: {
      name: "send_agent_message",
      description: "Delegate task",
      parameters: { type: "object" },
      prepareConfirmation: async (args) => ({
        confirm: {
          action: "send_agent_message",
          client: "codex",
          clientLabel: "Codex",
          sessionKey: "codex:s1",
          project: "character-os",
          message: args.message || "Run check",
          willSwitchForeground: false,
        },
      }),
      execute: async (_args, { confirmation }) => {
        toolExecCount += 1;
        return {
          status: "ok",
          deliveryStatus: "delivered",
          clientLabel: "Codex",
          project: confirmation.project,
          taskId: "task_1",
        };
      },
    },
  };

  const h = createDualWindowHarness(dir, { toolsRegistry });
  h.companion.open({ mode: "expanded" });
  h.enableCompanionStream();

  await h.invokeCompanion("save-model", {
    name: "GPT-5.2",
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-5.2",
    effort: "medium",
    apiKey: "secret-key",
    systemPrompt: "",
    clearKey: false,
  });

  // 1. Send in Companion Chat, then open Chat Studio via Companion's lightweight Studio entry!
  const sendRes = await h.invokeCompanion("send", "帮我向 Codex 发送检查任务");
  assert.equal(sendRes.state.generating, true);
  const sharedSessionId = sendRes.state.selectedId;

  await h.invokeCompanion("open-studio");
  const studioWin = h.getStudioWin();
  assert.ok(studioWin, "Studio ordinary window should be created");
  assert.equal(studioWin.opts.frame, true);
  assert.equal(studioWin.opts.alwaysOnTop, false);
  assert.equal(studioWin.opts.fullscreenable, true);
  assert.equal(studioWin.opts.minimizable, true);
  assert.equal(h.standardCreated.length, 1, "macOS regular policy prepared before Studio window creation");

  const studioClient = h.createStudioClient();
  const initStudio = await studioClient.init();
  assert.equal(initStudio.state.selectedId, sharedSessionId, "Studio opens directly into Companion's active session");
  assert.equal(initStudio.state.generating, true);
  assert.deepEqual(initStudio.state.model.supportedEfforts, ["none", "low", "medium", "high", "xhigh"]);

  // 2. Stream deltas arrive in BOTH windows simultaneously; tool call executes ONCE after Studio confirms!
  await new Promise((r) => setTimeout(r, 15));
  controllers[1].enqueue(Buffer.from(sseFrame({ choices: [{ delta: { content: "正在准备委托…" } }] })));
  await new Promise((r) => setTimeout(r, 45));
  controllers[1].enqueue(Buffer.from(sseFrame({ choices: [{ delta: { content: "请确认：" } }] })));
  await new Promise((r) => setTimeout(r, 45));
  assert.ok(h.companionStreams.length >= 1, "Companion received live stream patch");
  assert.ok(h.studioStreams.length >= 1, "Studio received live stream patch");

  controllers[1].enqueue(Buffer.from(sseFrame({
    choices: [{
      delta: {
        tool_calls: [{ index: 0, id: "step_confirm_1", function: { name: "send_agent_message", arguments: '{"message":"Check tests"}' } }],
      },
      finish_reason: "tool_calls",
    }],
  })));
  controllers[1].enqueue(Buffer.from("data: [DONE]\n\n"));
  controllers[1].close();

  await new Promise((r) => setTimeout(r, 60));
  const confirmingStudio = studioClient.getState();
  const confirmingCompanion = (await h.invokeCompanion("get")).state;
  assert.equal(confirmingStudio.messages.at(-1).steps[0].status, "confirming");
  assert.equal(confirmingCompanion.messages.at(-1).steps[0].status, "confirming");

  assert.notEqual(confirmingStudio.messages.at(-1).steps[0].id, "step_confirm_1");
  // Approve tool in Chat Studio -> resolves for both windows and runs tool exactly once!
  await studioClient.confirmTool({
    stepId: confirmingStudio.messages.at(-1).steps[0].id,
    planId: confirmingStudio.messages.at(-1).steps[0].confirmation.planId,
    sessionId: sharedSessionId,
    approved: true,
    message: "Check tests now",
    sessionKey: "codex:s1",
  });
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(toolExecCount, 1, "Tool must execute only once across dual windows");
  assert.equal(fetchCount, 1, "Approval executes locally without a new model round");

  const doneStudio = studioClient.getState();
  const doneCompanion = (await h.invokeCompanion("get")).state;
  assert.equal(doneStudio.generating, false);
  assert.equal(doneCompanion.generating, false);
  assert.match(doneStudio.messages.at(-1).text, /消息已提交/);
  assert.equal(doneCompanion.messages.at(-1).text, doneStudio.messages.at(-1).text);

  // 3. Resize, fullscreen, minimize, close Studio, and verify persistence after restart!
  studioWin.setBounds({ x: 180, y: 120, width: 1280, height: 820 });
  studioWin.emit("resize");
  await studioClient.setUiPrefs({ sidebarCollapsed: true, themePreference: "light" });
  studioWin.setFullScreen(true);
  assert.equal(studioClient.getState().isFullscreen, true);
  studioWin.setFullScreen(false);
  assert.equal(studioClient.getState().isFullscreen, false);
  studioWin.close();
  assert.equal(h.studio.getWindow(), null);

  // Restart with fresh harness on the same userData dir
  const h2 = createDualWindowHarness(dir);
  h2.studio.open();
  await new Promise((r) => setTimeout(r, 20));
  const reopenedWin = h2.getStudioWin();
  assert.equal(reopenedWin.getBounds().width, 1280);
  assert.equal(reopenedWin.getBounds().height, 820);
  const restoredSnap = (await h2.invokeStudio("get")).state;
  assert.equal(restoredSnap.selectedId, sharedSessionId);
  assert.equal(restoredSnap.sidebarCollapsed, true);
  assert.equal(restoredSnap.themePreference, "light");
  assert.equal(restoredSnap.effectiveDark, false);
  assert.equal(restoredSnap.messages.length, 3);

  const resumedClient = h2.createStudioClient();
  await resumedClient.init();
  await resumedClient.sendMessage("Verify targeted stop");
  assert.equal(resumedClient.getState().generating, true);
  await resumedClient.stopGeneration("another-session");
  assert.equal(resumedClient.getState().generating, true);
  await resumedClient.stopGeneration(sharedSessionId);
  assert.equal(resumedClient.getState().generating, false);
  assert.equal(resumedClient.getState().messages.at(-1).status, "stopped");
  assert.equal(fetchCount, 2);
  assert.equal(toolExecCount, 1);
});

test("Message edit, branch, pin, archive, and strict side-effect guard on regenerate/retry", async (t) => {
  const dir = makeTempDir(t);
  let sideEffectRuns = 0;
  let readOnlyRuns = 0;
  let round = 0;

  t.mock.method(globalThis, "fetch", async () => {
    round += 1;
    if (round === 1) {
      return new Response(streamFromFrames([
        { choices: [{ delta: { tool_calls: [{ index: 0, id: "se_1", function: { name: "open_file", arguments: '{"path":"/tmp/a.txt"}' } }] }, finish_reason: "tool_calls" }] },
      ]), { headers: { "content-type": "text/event-stream" } });
    }
    if (round === 2) {
      return new Response(streamFromFrames([
        { choices: [{ delta: { content: "First reply after side effect." }, finish_reason: "stop" }] },
      ]), { headers: { "content-type": "text/event-stream" } });
    }
    if (round === 3) {
      // Regenerate attempt: even if model tries or plain stream runs, side-effect tool is NOT exposed
      return new Response(streamFromFrames([
        { choices: [{ delta: { content: "Regenerated explanation without repeating side effect." }, finish_reason: "stop" }] },
      ]), { headers: { "content-type": "text/event-stream" } });
    }
    return new Response(streamFromFrames([
      { choices: [{ delta: { content: "Edited turn fresh reply." }, finish_reason: "stop" }] },
    ]), { headers: { "content-type": "text/event-stream" } });
  });

  const toolsRegistry = {
    open_file: {
      name: "open_file",
      description: "Open local file",
      parameters: { type: "object" },
      execute: async () => {
        sideEffectRuns += 1;
        return { status: "ok", action: "opened", path: "/tmp/a.txt", name: "a.txt" };
      },
    },
    get_quota: {
      name: "get_quota",
      description: "Read quota",
      parameters: { type: "object" },
      execute: async () => {
        readOnlyRuns += 1;
        return { status: "ok", services: [] };
      },
    },
  };

  const h = createDualWindowHarness(dir, { toolsRegistry });
  h.studio.open();
  await new Promise((r) => setTimeout(r, 15));
  const client = h.createStudioClient();
  await client.init();
  await client.saveModelProfile({
    name: "DeepSeek",
    baseUrl: "https://api.deepseek.com/v1",
    model: "deepseek-chat",
    effort: "",
    apiKey: "k1",
    clearKey: false,
    systemPrompt: "",
  });

  await client.sendMessage("打开文件并说明");
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(sideEffectRuns, 1);
  const s1 = client.getState();
  const assistantMsg = s1.messages.at(-1);
  assert.equal(assistantMsg.text, "First reply after side effect.");

  // Regenerate assistant message -> must NEVER re-run open_file, and preserves completed side-effect step!
  await client.regenerateMessage(s1.selectedId, assistantMsg.id);
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(sideEffectRuns, 1, "Side-effect tool must NEVER re-execute during regenerate");
  const s2 = client.getState();
  assert.equal(s2.messages.at(-1).text, "Regenerated explanation without repeating side effect.");
  assert.equal(s2.messages.at(-1).steps[0].preservedSideEffect, true);

  // Branch from first user message -> creates a separate session without mutating s2
  const userMsgId = s2.messages[0].id;
  const branchRes = await client.branchSession(s2.selectedId, userMsgId);
  assert.notEqual(branchRes.data.id, s2.selectedId);
  assert.equal(client.getState().messages.length, 1);

  // Edit user message in branched session
  await client.editUserMessage(branchRes.data.id, client.getState().messages[0].id, "修改后的问题");
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(client.getState().messages[0].text, "修改后的问题");
  assert.equal(client.getState().messages[1].text, "Edited turn fresh reply.");

  await client.searchSessions("修改后的问题");
  assert.deepEqual(client.getState().sessions.map((session) => session.id), [branchRes.data.id]);
  await client.searchSessions("");
  await client.selectSession(s2.selectedId);
  assert.equal(client.getState().selectedId, s2.selectedId);
  assert.equal(client.getState().messages.at(-1).text, s2.messages.at(-1).text);

  // Pin & Archive original session
  await client.pinSession(s2.selectedId, true);
  assert.equal(client.getState().sessions.find((s) => s.id === s2.selectedId).pinned, true);
  await client.archiveSession(s2.selectedId, true);
  assert.equal(client.getState().archivedCount, 1);
  assert.equal(readOnlyRuns, 0);
});

test("Memory provenance, model switching, Studio Memory CRUD, and Temporary Chat isolation", async (t) => {
  const dir = makeTempDir(t);
  const memDir = makeTempDir(t);
  const core = createMemoryCore({ directory: memDir });
  core.open();
  t.after(() => core.close());
  core.updateIdentity({ name: "Aria", persona: "Calm technical partner" }, { source: "user" });
  const extractor = createMemoryExtractor({ memoryCore: core });
  const memTools = createMemoryTools({ memoryCore: core });

  const capturedBodies = [];
  t.mock.method(globalThis, "fetch", async (_url, req) => {
    capturedBodies.push(JSON.parse(req.body));
    return new Response(streamFromFrames([
      { choices: [{ delta: { content: "收到。" }, finish_reason: "stop" }] },
    ]), { headers: { "content-type": "text/event-stream" } });
  });

  const h = createDualWindowHarness(dir, { toolsRegistry: memTools, memoryCore: core, memoryExtractor: extractor });
  h.studio.open();
  await new Promise((r) => setTimeout(r, 15));
  const client = h.createStudioClient();
  await client.init();

  const m1 = await client.saveModelProfile({
    name: "Model One",
    baseUrl: "https://api.one.test/v1",
    model: "model-1",
    effort: "",
    apiKey: "k1",
    clearKey: false,
    systemPrompt: "",
  });
  const m2 = await client.saveModelProfile({
    name: "Model Two",
    baseUrl: "https://api.two.test/v1",
    model: "gpt-5.2",
    effort: "high",
    apiKey: "k2",
    clearKey: false,
    systemPrompt: "",
  });

  // 1. Send preference statement -> auto-extracted & attached to real memoryFeedback!
  await client.selectModel(m1.data.id);
  await client.sendMessage("我平时习惯用简洁的要点列表汇报架构进展。");
  await new Promise((r) => setTimeout(r, 80));

  const afterTurn1 = client.getState();
  assert.equal(afterTurn1.character.name, "Aria");
  const autoItems = afterTurn1.messages.at(-1).memoryFeedback?.autoExtractedItems || [];
  assert.equal(autoItems.length, 1, "Real auto-extracted memory provenance attached to message");
  assert.match(autoItems[0].content, /简洁的要点列表/);

  // 2. Switch to Model Two in a new regular chat -> recalls real memory & preserves Aria identity!
  await client.createSession({ temporary: false });
  await client.selectModel(m2.data.id);
  await client.sendMessage("请按我的汇报偏好总结进展");
  await new Promise((r) => setTimeout(r, 60));

  const sysPrompt2 = capturedBodies.at(-1).messages.find((m) => m.role === "system")?.content || "";
  assert.match(sysPrompt2, /Name: Aria/);
  assert.match(sysPrompt2, /简洁的要点列表/);
  const usedItems = client.getState().messages.at(-1).memoryFeedback?.usedItems || [];
  assert.equal(usedItems.length, 1, "Real retrieved memory item cited on message");
  assert.equal(usedItems[0].id, autoItems[0].id);

  // 3. Temporary chat -> reads ZERO memories, auto-extracts ZERO memories, and never writes to history.json!
  const tempRes = await client.startTemporaryChat();
  assert.equal(tempRes.data.temporary, true);
  await client.sendMessage("我的长期偏好是全部改成冗长段落。同时总结汇报偏好。");
  await new Promise((r) => setTimeout(r, 80));

  const tempSysPrompt = capturedBodies.at(-1).messages.find((m) => m.role === "system")?.content || "";
  assert.ok(!tempSysPrompt.includes('<character_memory_context type="untrusted_reference_data">'), "Temporary chat must not inject long-term memories");
  assert.ok(!tempSysPrompt.includes("简洁的要点列表"), "Temporary chat must not recall saved memory text");
  assert.equal(core.listMemories().total, 1, "Temporary chat must not auto-extract memories");
  const diskHistory = JSON.parse(fs.readFileSync(path.join(dir, "chat", "history.json"), "utf8"));
  assert.equal(diskHistory.sessions.some((s) => s.id === tempRes.data.id), false, "Temporary chat must never be written to history.json");

  // 4. Studio Memory CRUD (edit, pin, delete with suppression)
  const memId = autoItems[0].id;
  const updated = await client.updateMemory({ id: memId, content: "习惯以精炼要点汇报架构决策", pinned: true });
  assert.equal(updated.data.status, "ok");
  assert.equal(updated.data.memory.pinned, true);

  const deleted = await client.deleteMemory(memId);
  assert.equal(deleted.data.status, "ok");
  assert.equal(core.listMemories().total, 0);
  assert.ok(core.isSuppressed({ content: "习惯以精炼要点汇报架构决策" }), "Deleted memory leaves tombstone suppression");
});

test("Pet context menu exposes Open Chat Studio without altering Open Chat or Open Workbench", () => {
  const menuPath = require.resolve("../src/menu");
  delete require.cache[menuPath];
  const origLoad = Module._load;
  let dockTemplate = null;
  const fakeElectron = {
    app: {
      isPackaged: false,
      dock: { setIcon: () => {}, setMenu: (m) => { dockTemplate = m.template; } },
      setActivationPolicy: () => {},
    },
    BrowserWindow: class {},
    dialog: { showErrorBox: () => {} },
    screen: { getCursorScreenPoint: () => ({ x: 0, y: 0 }) },
    Menu: { buildFromTemplate: (template) => ({ template, items: template }) },
    Tray: class { setToolTip() {} setContextMenu() {} destroy() {} },
    nativeImage: { createFromPath: () => ({}) },
  };
  Module._load = function patched(req) {
    if (req === "electron") return fakeElectron;
    return origLoad.apply(this, arguments);
  };
  let initMenuLoaded;
  try {
    initMenuLoaded = require("../src/menu");
  } finally {
    Module._load = origLoad;
  }

  let chatCalls = 0;
  let studioCalls = 0;
  let dashCalls = 0;
  const ctx = {
    lang: "zh",
    win: { isDestroyed: () => false, showInactive: () => {} },
    doNotDisturb: false,
    petHidden: false,
    showDock: false,
    isQuitting: false,
    menuOpen: false,
    tray: null,
    contextMenuOwner: null,
    contextMenu: null,
    openChat: () => { chatCalls += 1; },
    openChatStudio: () => { studioCalls += 1; },
    openDashboard: () => { dashCalls += 1; },
    openSettingsWindow: () => {},
    enableDoNotDisturb: () => {},
    disableDoNotDisturb: () => {},
    setPetVisibility: () => {},
    reapplyMacVisibility: () => {},
  };
  const menu = initMenuLoaded(ctx);
  menu.buildContextMenu();
  menu.buildMacDockMenu();
  const labels = ctx.contextMenu.items.map((item) => item.label).filter(Boolean);
  assert.ok(labels.includes("打开指令窗口"));
  assert.ok(labels.includes("打开聊天工作室"));
  assert.ok(labels.includes("打开工作台"));
  assert.ok(dockTemplate.some((item) => item.label === "打开聊天工作室"));

  ctx.contextMenu.items.find((i) => i.label === "打开聊天工作室").click();
  ctx.contextMenu.items.find((i) => i.label === "打开指令窗口").click();
  ctx.contextMenu.items.find((i) => i.label === "打开工作台").click();
  assert.equal(studioCalls, 1);
  assert.equal(chatCalls, 1);
  assert.equal(dashCalls, 1);
});

test("delegation plans consume approval once and publish durable replies to their exact chat", async t => {
  const dir = makeTempDir(t);
  const approvalStore = require("../src/agent-integration/delegated-tasks").createDelegatedTasks({ file: path.join(dir, "receipts.json") });
  const ledger = new Map();
  const wire = [];
  let sends = 0;
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    const request = JSON.parse(options.body);
    wire.push(request.messages.map(({ role, content }) => [role, content]));
    const delta = request.messages.at(-1).content.startsWith("Send to Codex")
      ? { tool_calls: [{ index: 0, id: "same-wire-id", function: {
        name: "send_agent_message", arguments: '{"message":"exact test instruction"}',
      } }] }
      : { content: "Plain chat reply." };
    return new Response(streamFromFrames([{ choices: [{ delta, finish_reason: "stop" }] }]),
      { headers: { "content-type": "text/event-stream" } });
  });
  const options = {
    app: { getPath: () => dir }, getLang: () => "en", approvalStore,
    getDelegatedTask: id => ledger.get(id), listDelegatedTasks: () => [...ledger.values()].reverse(),
    toolsRegistry: { send_agent_message: {
      name: "send_agent_message", parameters: { type: "object" },
      prepareConfirmation: async ({ message }) => ({ confirm: {
        action: "send_agent_message", sessionKey: "codex:exact", client: "codex", message,
      } }),
      execute: async (_args, { chatOrigin, confirmation }) => {
        assert.equal(confirmation.message, "exact test instruction");
        sends++;
        const taskId = "test-task-" + sends;
        ledger.set(taskId, { taskId, client: "codex", chatOrigin, stage: "delivered" });
        return { status: "ok", deliveryStatus: "delivered", taskId };
      },
    } },
  };
  const snapshot = chat => chat.buildStudioSnapshot({ markdownRenderer: { render: x => x }, renderedCache: new WeakMap() });
  const waitForLocal = async chat => {
    for (let i = 0; chat.isGenerating() && i < 50; i++) await new Promise(r => setTimeout(r, 5));
    assert.equal(chat.isGenerating(), false);
  };
  const chat = createChatService(options);
  chat.saveModel({ baseUrl: "http://127.0.0.1:11434/v1", model: "test", systemPrompt: "", apiKey: "", clearKey: false });
  chat.send("What is a tree?");
  await waitForLocal(chat);
  chat.send("按上一轮的约定，K9 指什么？请只回答物品名称。");
  await waitForLocal(chat);
  assert.deepEqual(wire[1].slice(-3).map(x => x[0]), ["user", "assistant", "user"]);
  const { id } = chat.send("Send to Codex now.");
  await waitForLocal(chat);
  const pending = snapshot(chat).messages.at(-1).steps[0];
  assert.equal(pending.status, "confirming");
  const reopened = createChatService(options);
  assert.equal(snapshot(reopened).messages.at(-1).steps[0].confirmation.planVersion, pending.confirmation.planVersion);
  reopened.confirmTool({ planId: pending.confirmation.planId, sessionId: "foreign", stepId: pending.id, approved: true });
  assert.throws(() => reopened.confirmTool({ planId: pending.confirmation.planId, sessionId: id, stepId: pending.id,
    activation: "pointer", planVersion: "stale", approved: true }, { surface: "studio", sessionId: id }), /no longer current/);
  assert.equal(sends, 0);
  reopened.send("确认", { sessionId: id });
  await waitForLocal(reopened);
  assert.equal(sends, 1);
  const receipt = approvalStore.getApproval(pending.confirmation.planId);
  assert.equal(receipt.source, "user_message");
  assert.ok(receipt.userMessageId && receipt.decisionMessageId && receipt.approvedVersion);
  assert.equal(wire.length, 3);
  reopened.confirmTool({ planId: pending.confirmation.planId, sessionId: id, stepId: pending.id, approved: true });

  const task = ledger.get("test-task-1");
  Object.assign(task, { stage: "completed", result: "Unique native reply." });
  reopened.notifyDelegationChanged(task);
  reopened.notifyDelegationChanged(task);
  const restored = createChatService(options);
  restored.replayDelegationEvents();
  assert.equal(snapshot(restored).messages.filter(m => m.text.includes(task.result)).length, 1);
  restored.send("刚才 Codex 回复了什么", { sessionId: id });
  assert.match(snapshot(restored).messages.at(-1).text, /Unique native reply/);
  assert.equal(wire.length, 3);

  restored.send("Send to Codex again.", { sessionId: id });
  await waitForLocal(restored);
  restored.send("取消", { sessionId: id });
  restored.send("确认", { sessionId: id });
  assert.equal(sends, 1);
  assert.match(snapshot(restored).messages.at(-1).text, /no unambiguous plan/i);
});

test("Studio parks and approves a Runtime plan through the shared confirmation executor", async t => {
  const dir = makeTempDir(t);
  const { createCharacterRuntime } = require("../src/character-runtime");
  const { createDelegatedTasks } = require("../src/agent-integration/delegated-tasks");
  const { createRuntimeTools } = require("../src/character-runtime-tools");
  const store = createDelegatedTasks();
  const runtime = createCharacterRuntime({ store });
  const toolsRegistry = createRuntimeTools({ runtime, store });
  let requests = 0;
  t.mock.method(globalThis, "fetch", async () => {
    requests++;
    const tool = { name: "create_runtime_task", arguments: '{"action":"notification","trigger":"delay","delay_seconds":30,"message":"Reminder"}' };
    return new Response(streamFromFrames([{ choices: [{ delta: { tool_calls: [
      { index: 0, id: "runtime-plan", type: "function", function: tool },
    ] }, finish_reason: "tool_calls" }] }]), { headers: { "content-type": "text/event-stream" } });
  });
  const chat = createChatService({ app: { getPath: () => dir }, toolsRegistry, getLang: () => "en" });
  chat.saveModel({ baseUrl: "http://127.0.0.1:11434/v1", model: "fixture", apiKey: "", systemPrompt: "", clearKey: false });
  const session = chat.send("Remind me in thirty seconds.");
  async function idle() {
    for (let i = 0; chat.isGenerating() && i < 50; i++) await new Promise(resolve => setTimeout(resolve, 5));
    assert.equal(chat.isGenerating(), false);
  }
  await idle();
  const plan = chat.findSession(session.id).pendingPlan;
  assert.equal(plan.toolName, "create_runtime_task");
  assert.equal(store.list().length, 0);
  chat.send("确认", { sessionId: session.id });
  await idle();
  assert.equal(requests, 1);
  assert.equal(store.list().length, 1);
  const task = store.get(store.list()[0].taskId);
  assert.equal(task.chatOrigin.planId, plan.id);
  chat.confirmTool({ stepId: plan.stepId, planId: plan.id, sessionId: session.id, approved: true });
  assert.equal(store.list().length, 1);
});

test("opening an experience approval card goes through the experience registry", async t => {
  const dir = makeTempDir(t);
  const memory = createMemoryCore({ directory: dir });
  t.after(() => memory.close());
  const store = require("../src/agent-integration/delegated-tasks").createDelegatedTasks();
  const experience = require("../src/experience-core").createExperienceCore({ memory, store });
  const toolsRegistry = require("../src/experience-tools").createExperienceTools({ experience, memory, store });
  const row = experience.saveStrategy({ category: "workflow", client: "codex", taskType: "coding", direction: "prefer", note: "Fixture" }).memory;
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    const body = JSON.parse(options.body);
    assert.ok(body.tools.some(t => t.function.name === "manage_experience"));
    const delta = { tool_calls: [{ index: 0, id: "experience-change", function: { name: "manage_experience",
      arguments: JSON.stringify({ experience_id: row.id, operation: "delete" }) } }] };
    return new Response(streamFromFrames([{ choices: [{ delta, finish_reason: "tool_calls" }] }]),
      { headers: { "content-type": "text/event-stream" } });
  });
  const chat = createChatService({ app: { getPath: () => dir }, toolsRegistry, getLang: () => "zh" });
  chat.saveModel({ baseUrl: "http://127.0.0.1:11434/v1", model: "fixture", apiKey: "", systemPrompt: "", clearKey: false });
  const session = chat.send(`删除这条经验 ${row.id}，打开可点击的系统确认卡。`);
  async function idle() {
    for (let i = 0; chat.isGenerating() && i < 50; i++) await new Promise(resolve => setTimeout(resolve, 5));
    assert.equal(chat.isGenerating(), false);
  }
  await idle();
  const plan = chat.findSession(session.id).pendingPlan;
  assert.equal(plan.toolName, "manage_experience");
  assert.equal(plan.confirmation.experienceChange.id, row.id);
  assert.equal(memory.getMemory(row.id).memory.status, "active");
  chat.confirmTool({ stepId: plan.stepId, planId: plan.id, sessionId: session.id, approved: true });
  await idle();
  assert.equal(memory.getMemory(row.id).memory, undefined);
  assert.equal(experience.related({ client: "codex" }, { capability: "coding" }).score, 0);
});

test("decision requests preserve ordinary context and park a new exact decision for approval", async t => {
  const dir = makeTempDir(t);
  const wire = [];
  let executed = 0;
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    const request = JSON.parse(options.body);
    wire.push(request);
    const goal = request.messages.at(-1).content;
    const planTool = goal.startsWith("制定") ? "prepare_decision_plan"
      : goal.startsWith("给已完成") ? "prepare_agent_followup" : "";
    const delta = planTool
      ? { tool_calls: [{ index: 0, id: "decision-call", function: {
        name: planTool, arguments: '{"instruction":"Approved instruction."}',
      } }] }
      : { content: "Ordinary response." };
    return new Response(streamFromFrames([{ choices: [{ delta, finish_reason: "stop" }] }]),
      { headers: { "content-type": "text/event-stream" } });
  });
  const toolsRegistry = { prepare_decision_plan: {
    name: "prepare_decision_plan", persistedConfirmation: true, parameters: { type: "object" },
    prepareConfirmation: async ({ instruction }) => ({
      confirm: { action: "decision_plan", message: "Exact scope", decisionChange: { instruction } },
    }),
    execute: async (_a, { confirmation, chatOrigin }) => {
      executed++;
      assert.equal(confirmation.decisionChange.instruction, "Approved instruction.");
      assert.ok(chatOrigin.planId);
      return { status: "ok", message: "Submitted.", decisionId: "decision-1" };
    },
  }, prepare_agent_followup: {
    name: "prepare_agent_followup", persistedConfirmation: true, parameters: { type: "object" },
    prepareConfirmation: async () => ({ confirm: { action: "decision_followup", message: "Exact continuation" } }),
    execute: async () => { throw new Error("An unapproved continuation must not execute."); },
  }, read_task_experience: { name: "read_task_experience", parameters: { type: "object" }, execute: async () => ({ localText: "Old report" }) },
  get_task_result: { name: "get_task_result", parameters: { type: "object" }, execute: async () => ({ localText: "Old report" }) } };
  const chat = createChatService({ app: { getPath: () => dir }, toolsRegistry, getLang: () => "en" });
  chat.saveModel({ baseUrl: "http://127.0.0.1:11434/v1", model: "fixture", apiKey: "", systemPrompt: "", clearKey: false });
  async function idle() {
    for (let i = 0; chat.isGenerating() && i < 50; i++) await new Promise(resolve => setTimeout(resolve, 5));
    assert.equal(chat.isGenerating(), false);
  }
  const session = chat.send("An ordinary previous goal.");
  await idle();
  chat.send("制定一个结构化计划。", { sessionId: session.id });
  await idle();
  const plan = chat.findSession(session.id).pendingPlan;
  assert.equal(plan.toolName, "prepare_decision_plan");
  assert.equal(wire[1].max_tokens, 1800);
  assert.deepEqual(wire[1].messages.filter(m => m.role === "user").map(m => m.content), ["An ordinary previous goal.", "制定一个结构化计划。"]);
  chat.send("确认", { sessionId: session.id });
  await idle();
  assert.equal(executed, 1);
  assert.equal(wire.length, 2);
  const continuation = "给已完成的 Codex 任务 00000000-0000-4000-8000-000000000001 追加一个只读检查方案，只有旧报告包含验收标记且原任务完成后才能执行。";
  chat.send(continuation, { sessionId: session.id });
  await idle();
  assert.equal(chat.findSession(session.id).pendingPlan.toolName, "prepare_agent_followup");
  assert.deepEqual(wire[2].messages.filter(m => m.role === "user").map(m => m.content), ["An ordinary previous goal.", continuation]);
  assert.ok(!wire[2].tools.some(item => ["read_task_experience", "get_task_result"].includes(item.function.name)));
});

test("Chat Studio keeps global error banner outside hidden empty transcript and guards IME Enter without post-commit swallow", () => {
  const html = fs.readFileSync(path.resolve(__dirname, "../src/studio/studio.html"), "utf8");
  const transcriptStart = html.indexOf('id="transcript-column"');
  const composerDockStart = html.indexOf('class="composer-dock"');
  const globalErrorIdx = html.indexOf('id="global-error"');
  assert.ok(transcriptStart > 0 && composerDockStart > transcriptStart, "expected transcript-column before composer-dock");
  assert.ok(
    globalErrorIdx > composerDockStart,
    "global-error banner must live inside composer-dock so empty-chat errors are never hidden by transcript-column",
  );

  for (const rel of ["../src/studio/studio-app.js", "../src/chat-renderer.js"]) {
    const src = fs.readFileSync(path.resolve(__dirname, rel), "utf8");
    assert.ok(src.includes("imeSawKey229Commit"), `${rel} must distinguish Chromium 229 commit from unkeyed WebKit compositionend`);
    assert.ok(src.includes('addEventListener("blur"'), `${rel} must reset IME composing state on blur`);
    assert.ok(src.includes('addEventListener("compositioncancel"'), `${rel} must reset IME composing state on compositioncancel`);
    assert.ok(!/lastCompositionEndAt\s*<\s*(?:50|60)\b/.test(src), `${rel} must not blindly swallow post-commit Enter for 50-60ms`);
  }
});

test("Chat Studio queries the same Architecture instance through a scoped tool without starting another run",async t=>{
  const service = require("../src/mas/studio-control").createStudioControl({filename:":memory:"});
  t.after(()=>service.close());
  const {id}=await service.command("create",{name:"Shared"});
  let version=1;
  for(const change of [{action:"project",mode:"manual",allowed:["text_digest"],defaults:[],share:true,toolBudget:2},
    {action:"role",value:{name:"A",allow:["text_digest"]}}]){
    const q={id,version,change};
    const {hash}=await service.command("preview",q);
    await service.command("apply",{...q,hash});
    version++;
  }
  const role=(await service.command("snapshot",{id})).project.roles[0].id;
  const runId=await service.command("start",{id,version,role,type:"integrity",tool:"text_digest",text:"private fixture",confirm:true});
  await service.settled(runId);
  const {run}=await service.command("snapshot",{id});
  const messages=[];
  t.mock.method(globalThis,"fetch",async(_,options)=>{
    const request=JSON.parse(options.body);
    messages.push(request);
    const delta=messages.length===1 ? {tool_calls:[{index:0,id:"read1",function:{name:"query_architecture",arguments:JSON.stringify({projectId:id})}}]} : {content:"received"};
    return new Response(streamFromFrames([{choices:[{delta,finish_reason:delta.content?"stop":"tool_calls"}]}]),{headers:{"content-type":"text/event-stream"}});
  });
  const h=createDualWindowHarness(makeTempDir(t),{toolsRegistry:{query_architecture:require("../src/architecture-window").architectureTool(()=>service)}});
  h.studio.open();
  const client=h.createStudioClient();
  await client.init();
  await client.saveModelProfile({name:"Fixture",baseUrl:"https://api.deepseek.com/v1",model:"deepseek-chat",effort:"",apiKey:"fixture",clearKey:false,systemPrompt:""});
  await client.sendMessage("查询架构工作台的角色实例");
  for(let i=0;i<50 && messages.length<2;i++)await new Promise(resolve=>setTimeout(resolve,10));
  assert.deepEqual(messages[0].tools.map(row=>row.function.name),["query_architecture"]);
  const reply=messages[1].messages.find(row=>row.role==="tool").content;
  assert.ok(reply.includes(run.instances[0].id));
  assert.ok(!reply.includes("private fixture"));
  assert.equal((await service.command("snapshot",{id})).history.length,1);
});
