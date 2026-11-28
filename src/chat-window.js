"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { randomUUID } = require("node:crypto");
const MarkdownIt = require("markdown-it");
const { atomicWriteJson } = require("./quota-credential-store");
const { ChatError, parseEndpoint, streamReply } = require("./chat-provider");
const { DEFAULT_PROFILE, loadProfiles, publicProfile, validateModelProfile, discoverCompatibleModels, testCompatibleConnection } = require("./chat-model-profiles");
const { runAgentTurn } = require("./personal-agent-core");
const {
  applyActiveSpaceWindowBehavior,
  getFrontmostMacApp,
  isMacAppActive,
  isNativeKeyWindow,
  forceActivateMacKeyWindow,
  getMacWindowInteractionState,
} = require("./mac-window");

const PAGE = path.join(__dirname, "chat.html");
const PAGE_URL = pathToFileURL(PAGE).href;
const SETTINGS_DEFAULT = { version: 2, selectedId: null, profiles: [] };
const markdown = new MarkdownIt({ html: false, linkify: true }).disable("image");

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return fallback;
    throw new ChatError("Chat data could not be read from disk.");
  }
}

const CMD_WIDTH = 520;
const CMD_MIN_HEIGHT = 60;
const CMD_MAX_HEIGHT = 640;

function summarizeStepForUi(step) {
  if (!step || typeof step !== "object") return null;
  const out = {
    id: String(step.id || ""),
    tool: String(step.tool || ""),
    status: String(step.status || "running"),
  };
  if (step.code) out.code = String(step.code);
  if (step.error) out.error = String(step.error).slice(0, 300);
  if (step.status === "confirming" && step.confirmation) out.confirmation = step.confirmation;
  const r = step.result;
  if (r && typeof r === "object") {
    if (step.tool === "search_files" && Array.isArray(r.results)) {
      out.totalFound = Number(r.totalFound) || r.results.length;
      out.files = r.results.slice(0, 8).map((f) => ({
        path: f.path,
        name: f.name,
        type: f.type,
        extension: f.extension || null,
        modifiedAt: f.modifiedAt || null,
      }));
    } else if (step.tool === "open_file") {
      out.file = { action: r.action, path: r.path, name: r.name };
    } else if (step.tool === "list_agent_sessions") {
      out.liveCount = Number(r.liveCount) || 0;
      out.recentCount = Number(r.recentCount) || 0;
      out.onlineClientCount = Array.isArray(r.clients) ? r.clients.filter((c) => c && c.running).length : 0;
    } else if (step.tool === "get_agent_status") {
      out.sessionCount = Array.isArray(r.sessions) ? r.sessions.length : 0;
    } else if (step.tool === "get_quota") {
      out.serviceCount = Array.isArray(r.services) ? r.services.length : 0;
    } else if (step.tool === "send_agent_message") {
      out.taskId = r.taskId || "";
      out.transport = r.transport || "";
      out.deliveryMode = r.deliveryMode || "";
      out.focusRestored = Boolean(r.focusRestored);
      out.stage = r.stage || "";
      out.deliveryStatus = r.deliveryStatus || r.status || "";
      out.executionStatus = r.executionStatus || "";
      out.verifiedInConversation = Boolean(r.verifiedInConversation);
      out.clientLabel = r.clientLabel || r.client || "";
      out.project = r.project || "";
      out.sessionTitle = r.sessionTitle || "";
      out.isBlankDraft = Boolean(r.isBlankDraft);
      if (r.status === "ambiguous" && Array.isArray(r.candidates)) {
        out.ambiguousCount = r.candidates.length;
      }
    }
  }
  return out;
}

function createChatWindow({
  app,
  BrowserWindow,
  ipcMain,
  nativeTheme,
  safeStorage,
  shell,
  getLang,
  screen,
  isAppQuitting,
  toolsRegistry,
  onBeforeOpen,
  isMacAppActiveFn = isMacAppActive,
  isNativeKeyWindowFn = isNativeKeyWindow,
  forceActivateMacKeyWindowFn = forceActivateMacKeyWindow,
  debugEnabled = process.env.CLAWD_CHAT_DEBUG === "1",
}) {
  const isQuitting = typeof isAppQuitting === "function" ? isAppQuitting : () => false;
  const hasToolsRegistry = Boolean(toolsRegistry && typeof toolsRegistry === "object" && Object.keys(toolsRegistry).length > 0);
  let win;
  let history;
  let historyQuery = "";
  let settings;
  let active;
  const pendingConfirmations = new Map();
  let notice = "";
  let revision = 0;
  let modelSettingsRequested = false;
  const rendered = new WeakMap();
  const isCaseInsensitiveFs = process.platform === "darwin" || process.platform === "win32";
  const PAGE_URL_LOWER = PAGE_URL.toLowerCase();

  function resolveLang() {
    try {
      const value = typeof getLang === "function" ? getLang() : "en";
      return typeof value === "string" && value ? value : "en";
    } catch {
      return "en";
    }
  }

  function resolveWindowTitle() {
    const l = resolveLang();
    if (l === "zh") return "Character OS · 指令";
    if (l === "zh-TW") return "Character OS · 指令";
    if (l === "ja") return "Character OS · コマンド";
    if (l === "ko") return "Character OS · 명령";
    return "Character OS · Command";
  }

  function dataPath(name) {
    return path.join(app.getPath("userData"), "chat", name);
  }

  function loadData() {
    const nextHistory = readJson(dataPath("history.json"), { version: 1, selectedId: null, sessions: [] });
    if (nextHistory?.version !== 1 || !Array.isArray(nextHistory.sessions)
        || nextHistory.sessions.some(session => typeof session?.id !== "string"
          || typeof session.title !== "string" || !Array.isArray(session.messages)
          || session.messages.some(message => !["user", "assistant"].includes(message?.role)
            || typeof message.text !== "string"))) {
      throw new ChatError("The chat history format is unsupported.");
    }
    settings = loadProfiles(readJson(dataPath("model.json"), SETTINGS_DEFAULT));
    history = nextHistory;
    if (!history.sessions.some(session => session.id === history.selectedId)) {
      history.selectedId = history.sessions[0]?.id ?? null;
    }
  }

  function saveHistory(next) {
    try { atomicWriteJson(dataPath("history.json"), next); } catch {
      throw new ChatError("Chat history could not be saved.");
    }
    history = next;
  }

  function snapshot() {
    const session = history.sessions.find(item => item.id === history.selectedId);
    const messages = (session?.messages || []).map(message => {
      if (message.role !== "assistant") return message;
      if (!rendered.has(message)) rendered.set(message, markdown.render(message.text));
      return {
        role: "assistant",
        html: rendered.get(message),
        text: message.text,
        status: message.status,
        detail: message.detail,
        ...(Array.isArray(message.steps) && message.steps.length ? { steps: message.steps } : {}),
      };
    });
    if (session && active?.sessionId === session.id) {
      messages.push({
        role: "assistant",
        html: markdown.render(active.text),
        status: "streaming",
        ...(Array.isArray(active.steps) && active.steps.length ? { steps: active.steps } : {}),
      });
    }
    return {
      revision: ++revision,
      lang: resolveLang(),
      sessions: history.sessions.filter(item => !historyQuery || item.title.toLowerCase().includes(historyQuery)
        || item.messages.some(message => message.text.toLowerCase().includes(historyQuery)))
        .map(({ id, title, updatedAt }) => ({ id, title, updatedAt })),
      selectedId: history.selectedId,
      messages,
      generating: Boolean(active),
      notice,
      model: publicProfile(activeProfile()),
      models: settings.profiles.map(publicProfile),
      defaultModelId: settings.defaultId,
    };
  }

  function publish() {
    if (win && !win.isDestroyed() && history && settings) win.webContents.send("chat:changed", snapshot());
  }

  function newSession() {
    return { id: randomUUID(), title: "", messages: [] };
  }

  function select(id) {
    if (!history.sessions.some(session => session.id === id)) throw new ChatError("Chat not found.");
    saveHistory({ ...history, selectedId: id });
    notice = "";
  }

  function create() {
    const existing = history.sessions.find(session => session.id === history.selectedId);
    if (existing && !existing.messages.length) return;
    const session = newSession();
    saveHistory({ ...history, sessions: [session, ...history.sessions], selectedId: session.id });
    notice = "";
  }

  function renameSession({ id, title } = {}) {
    const label = typeof title === "string" ? title.replace(/\s+/g, " ").trim() : "";
    if (!label || label.length > 100) throw new ChatError("Enter a title of up to 100 characters.");
    if (!history.sessions.some(item => item.id === id)) throw new ChatError("Chat not found.");
    saveHistory({ ...history, sessions: history.sessions.map(item => item.id === id ? { ...item, title: label } : item) });
  }

  function deleteSession({ id, confirmed } = {}) {
    if (confirmed !== true) throw new ChatError("Confirm deletion of the selected local chat.");
    if (active?.sessionId === id) throw new ChatError("Stop this chat's current reply before deleting it.");
    const sessions = history.sessions.filter(item => item.id !== id);
    if (sessions.length === history.sessions.length) throw new ChatError("Chat not found.");
    saveHistory({ ...history, sessions, selectedId: history.selectedId === id ? sessions[0]?.id || null : history.selectedId });
  }

  function requireSecureStorage() {
    if (!safeStorage.isEncryptionAvailable()
        || ["basic_text", "plaintext"].includes(safeStorage.getSelectedStorageBackend?.())) {
      throw new ChatError("System credential storage is unavailable. The API key was not saved or read.");
    }
  }

  function activeProfile() {
    return settings.profiles.find(p => p.id === settings.selectedId) || DEFAULT_PROFILE;
  }

  function persistProfiles(next) {
    try { atomicWriteJson(dataPath("model.json"), next); } catch {
      throw new ChatError("Model settings could not be saved.");
    }
    settings = next;
    notice = "";
  }

  function savedProfile(id) {
    const profile = settings.profiles.find(p => p.id === id);
    if (!profile) throw new ChatError("The model profile is no longer available.");
    return profile;
  }

  function saveModel(input) {
    const existing = input?.id ? savedProfile(input.id) : null;
    if (!existing && settings.profiles.length >= 30) throw new ChatError("At most 30 model profiles can be saved.");
    const profile = validateModelProfile(input || {}, existing, apiKey => {
      requireSecureStorage();
      try { return safeStorage.encryptString(apiKey).toString("base64"); } catch {
        throw new ChatError("The system could not encrypt the API key.");
      }
    });
    const profiles = existing ? settings.profiles.map(p => p === existing ? profile : p) : [...settings.profiles, profile];
    persistProfiles({ ...settings, selectedId: settings.selectedId || profile.id,
      defaultId: settings.defaultId || profile.id, profiles });
  }

  function selectModel(id) {
    persistProfiles({ ...settings, selectedId: savedProfile(id).id });
  }

  function setDefaultModel(id) {
    const profile = savedProfile(id);
    persistProfiles({ ...settings, selectedId: profile.id, defaultId: profile.id });
  }

  function deleteModel({ id, confirmed } = {}) {
    if (confirmed !== true) throw new ChatError("Confirm deletion of the model profile.");
    const profile = savedProfile(id);
    const profiles = settings.profiles.filter(p => p !== profile);
    const selectedId = settings.selectedId === id ? profiles[0]?.id || null : settings.selectedId;
    const defaultId = settings.defaultId === id ? profiles[0]?.id || null : settings.defaultId;
    persistProfiles({ ...settings, selectedId, defaultId, profiles });
  }

  function decryptKey(profile) {
    if (!profile.encryptedKey) return "";
    requireSecureStorage();
    try { return safeStorage.decryptString(Buffer.from(profile.encryptedKey, "base64")); } catch {
      throw new ChatError("The API key could not be read. Enter it again in model settings.");
    }
  }

  function modelRequest(input) {
    const baseUrl = typeof input?.baseUrl === "string" ? input.baseUrl.trim() : "";
    if (baseUrl.length > 2048) throw new ChatError("Invalid Base URL.");
    const endpoint = parseEndpoint(baseUrl);
    const profile = input?.id ? savedProfile(input.id) : null;
    let apiKey = typeof input?.apiKey === "string" ? input.apiKey : "";
    if (apiKey.length > 4096 || /[^\x21-\x7e]/.test(apiKey)) throw new ChatError("Invalid API key.");
    if (!apiKey && input?.clearKey !== true && profile?.baseUrl && parseEndpoint(profile.baseUrl) === endpoint) {
      apiKey = decryptKey(profile);
    }
    return { baseUrl, apiKey };
  }

  async function listModels(input) {
    const request = modelRequest(input);
    try { return await discoverCompatibleModels(request); } catch (err) {
      if (err instanceof ChatError) throw err;
      throw new ChatError("Could not load models. Enter a Model ID manually.");
    }
  }

  async function testModel(input) {
    const request = modelRequest(input);
    try {
      return await testCompatibleConnection({ ...request, model: input?.model, effort: input?.effort });
    } catch (err) {
      if (err instanceof ChatError) throw err;
      throw new ChatError("The connection test could not verify a model response.");
    }
  }

  function finish(request, status, detail = "") {
    if (active !== request) return;
    clearTimeout(request.timer);
    active = null;
    for (const [, resolver] of pendingConfirmations) {
      try { resolver(false); } catch {}
    }
    pendingConfirmations.clear();
    const session = history.sessions.find(item => item.id === request.sessionId);
    if (!session) return;
    const savedSteps = Array.isArray(request.steps) && request.steps.length
      ? request.steps.map((s) => (s.status === "confirming" ? { ...s, status: "cancelled" } : s))
      : undefined;
    const assistant = {
      role: "assistant",
      text: request.text,
      status,
      detail,
      ...(savedSteps ? { steps: savedSteps } : {}),
    };
    try {
      saveHistory({
        ...history,
        sessions: [{ ...session, updatedAt: Date.now(), messages: [...session.messages, assistant] },
          ...history.sessions.filter(item => item !== session)],
      });
    } catch (error) {
      // Keep the reply visible and allow a subsequent save to retry persistence.
      session.messages.push(assistant);
      notice = error.message;
    }
    publish();
  }

  function stop() {
    if (!active) return;
    const request = active;
    for (const [, resolver] of pendingConfirmations) {
      try { resolver(false); } catch {}
    }
    pendingConfirmations.clear();
    request.controller.abort();
    finish(request, "stopped", "Generation stopped.");
  }

  function confirmTool(payload) {
    const stepId = typeof payload?.stepId === "string" ? payload.stepId : "";
    const approved = payload?.approved === true;
    const resolver = pendingConfirmations.get(stepId);
    if (!resolver) return;
    pendingConfirmations.delete(stepId);
    resolver(approved ? { message: typeof payload.message === "string" ? payload.message : undefined,
      model: typeof payload.model === "string" ? payload.model : undefined,
      effort: typeof payload.effort === "string" ? payload.effort : undefined,
      sessionKey: typeof payload.sessionKey === "string" ? payload.sessionKey : undefined } : false);
  }

  async function openFileFromUi(payload) {
    if (!hasToolsRegistry || !toolsRegistry.open_file) {
      throw new ChatError("File opener is unavailable.");
    }
    const res = await toolsRegistry.open_file.execute({
      path: typeof payload?.path === "string" ? payload.path : "",
      reveal: payload?.reveal === true,
    });
    if (res?.status === "error") {
      throw new ChatError(res.error || "Could not open file.");
    }
  }

  function send(text, regenerate = false) {
    if (active) throw new ChatError("Stop the current reply before sending another message.");
    if (!regenerate && (typeof text !== "string" || !text.trim() || text.length > 32000)) {
      throw new ChatError("Enter a message of up to 32,000 characters.");
    }
    const profile = activeProfile();
    if (!profile.baseUrl || !profile.model) throw new ChatError("Configure your model before sending.");
    const endpoint = parseEndpoint(profile.baseUrl);
    const apiKey = decryptKey(profile);

    const previous = history.sessions.find(item => item.id === history.selectedId) || newSession();
    let session = previous;
    let context = previous.messages;
    if (regenerate) {
      const index = context.findLastIndex(message => message.role === "user");
      if (index < 0) throw new ChatError("There is no earlier message to retry.");
      context = context.slice(0, index + 1);
    } else {
      const message = { role: "user", text: text.trim() };
      context = [...context, message];
      session = { ...previous, updatedAt: Date.now(), messages: context,
        title: previous.title || Array.from(message.text.split(/\r?\n/, 1)[0].trim()).slice(0, 64).join("") };
      saveHistory({ ...history, selectedId: session.id,
        sessions: [session, ...history.sessions.filter(item => item.id !== session.id)] });
    }
    notice = "";

    const messages = context.filter(item => item.text).map(item => ({ role: item.role, content: item.text }));
    const request = { sessionId: session.id, controller: new AbortController(), text: "", steps: [], timer: null };
    active = request;
    const timeout = AbortSignal.timeout(5 * 60 * 1000);
    const combinedSignal = AbortSignal.any([request.controller.signal, timeout]);
    const schedulePublish = () => {
      request.timer ??= setTimeout(() => {
        request.timer = null;
        if (active === request) publish();
      }, 80);
    };
    const onDelta = (delta) => {
      if (active !== request) return;
      request.text += delta;
      schedulePublish();
    };

    const runPromise = hasToolsRegistry && !regenerate
      ? runAgentTurn({
        endpoint,
        model: profile.model,
        reasoningEffort: profile.effort,
        apiKey,
        messages,
        userSystemPrompt: profile.systemPrompt,
        registry: toolsRegistry,
        signal: combinedSignal,
        onDelta,
        onStep(nextSteps) {
          if (active !== request) return;
          request.steps = nextSteps.map(summarizeStepForUi).filter(Boolean);
          publish();
        },
        requestConfirmation(stepId, _confirm, sig) {
          return new Promise((resolve) => {
            if (sig?.aborted) { resolve(false); return; }
            const done = (val) => {
              pendingConfirmations.delete(stepId);
              resolve(val);
            };
            pendingConfirmations.set(stepId, done);
            if (sig) sig.addEventListener("abort", () => done(false), { once: true });
          });
        },
      })
      : (() => {
        const system = [profile.systemPrompt, regenerate
          ? "Only regenerate the text reply. You have no tools in this retry. Do not claim that a task was sent, repeated, or completed." : ""].filter(Boolean).join("\n");
        const plainMessages = system ? [{ role: "system", content: system }, ...messages] : messages;
        return streamReply({
          endpoint,
          model: profile.model,
          reasoningEffort: profile.effort,
          apiKey,
          messages: plainMessages,
          signal: combinedSignal,
          onDelta,
        });
      })();

    void runPromise.then(
      () => finish(request, "done"),
      error => finish(request, "error", error instanceof ChatError ? error.message
        : timeout.aborted ? "The model request timed out." : "Could not reach the model endpoint."),
    );
  }

  function openLink(link) {
    let url;
    try { url = new URL(link); } catch {}
    if (url && ["https:", "http:"].includes(url.protocol) && !url.username && !url.password) {
      void shell.openExternal(url.href).catch(() => {});
    }
  }

  function handle(channel, action) {
    ipcMain.handle(`chat:${channel}`, (event, value) => {
      const frame = event.senderFrame;
      const frameUrl = frame && typeof frame.url === "string" ? frame.url : "";
      const urlOk = frameUrl === PAGE_URL || (isCaseInsensitiveFs && frameUrl.toLowerCase() === PAGE_URL_LOWER);
      if (!win || event.sender !== win.webContents || !frame || frame.parent || !urlOk) {
        return { error: "Chat window is unavailable." };
      }
      try {
        if (!history || !settings) loadData();
        const maybePromise = action(value);
        if (maybePromise && typeof maybePromise.then === "function") {
          return maybePromise.then(
            (data) => ({ state: snapshot(), data }),
            (error) => ({ error: error instanceof ChatError ? error.message : "The chat action failed." }),
          );
        }
        return { state: snapshot() };
      } catch (error) {
        return { error: error instanceof ChatError ? error.message : "The chat action failed." };
      }
    });
  }
  handle("get", () => {});
  handle("select", select);
  handle("create", create);
  handle("send", text => send(text));
  handle("regenerate", id => {
    if (id !== history.selectedId) throw new ChatError("The active chat changed.");
    send(null, true);
  });
  handle("rename", renameSession);
  handle("delete", deleteSession);
  handle("search", query => { historyQuery = typeof query === "string" ? query.trim().slice(0, 120).toLowerCase() : ""; });
  handle("stop", stop);
  handle("save-model", saveModel);
  handle("select-model", selectModel);
  handle("default-model", setDefaultModel);
  handle("test-model", testModel);
  handle("delete-model", deleteModel);
  handle("list-models", listModels);
  handle("open-link", openLink);
  handle("confirm-tool", confirmTool);
  handle("open-file", openFileFromUi);

  function fromWindow(event) {
    return Boolean(win && !win.isDestroyed() && event.sender === win.webContents);
  }

  // Place the box like a launcher: horizontally centred, in the upper third of
  // the display the pointer is on.
  function placeNearTop() {
    if (!win || win.isDestroyed() || !screen || typeof screen.getCursorScreenPoint !== "function") return;
    try {
      const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
      const area = display.workArea;
      const [, height] = win.getSize();
      win.setPosition(
        Math.round(area.x + (area.width - CMD_WIDTH) / 2),
        Math.round(area.y + Math.min(area.height * 0.2, Math.max(40, area.height - height - 40))),
      );
    } catch {}
  }

  let pendingContentHeight = 0;
  let dragAnchor = null;

  function chatDebug(eventName, detail = {}) {
    if (!debugEnabled) return;
    try {
      const native = process.platform === "darwin" && win && !win.isDestroyed()
        ? getMacWindowInteractionState(win)
        : null;
      console.info(`[chat-debug] ${eventName}`, JSON.stringify({ ...detail, native }));
    } catch {}
  }

  function applyContentHeight(targetWin, height) {
    if (!targetWin || targetWin.isDestroyed() || !Number.isFinite(height)) return;
    const next = Math.round(Math.min(CMD_MAX_HEIGHT, Math.max(CMD_MIN_HEIGHT, height)));
    pendingContentHeight = next;
    if (typeof targetWin.isVisible === "function" && !targetWin.isVisible()) return;
    const [width, current] = targetWin.getContentSize();
    if (width === CMD_WIDTH && current === next) return;
    // Pin top-left origin atomically via setBounds on macOS so frameless vibrancy
    // windows never shift vertically or leave NSVisualEffectView / Chromium hit-test
    // tracking bounds desynced after height changes.
    if (process.platform === "darwin" && typeof targetWin.getBounds === "function" && typeof targetWin.setBounds === "function") {
      try {
        const bounds = targetWin.getBounds();
        targetWin.setBounds({ x: bounds.x, y: bounds.y, width: CMD_WIDTH, height: next }, false);
      } catch {
        targetWin.setContentSize(CMD_WIDTH, next);
      }
    } else {
      targetWin.setContentSize(CMD_WIDTH, next);
    }
    if (typeof targetWin.setIgnoreMouseEvents === "function") targetWin.setIgnoreMouseEvents(false);
    chatDebug("resize", { height: next });
  }

  function resizeTo(height) {
    applyContentHeight(win, height);
  }

  function beginDrag() {
    if (!win || win.isDestroyed() || !screen || typeof screen.getCursorScreenPoint !== "function") return;
    try {
      const cursor = screen.getCursorScreenPoint();
      const [wx, wy] = win.getPosition();
      dragAnchor = { dx: cursor.x - wx, dy: cursor.y - wy };
      chatDebug("drag-start", dragAnchor);
    } catch {
      dragAnchor = null;
    }
  }

  function stepDrag() {
    if (!dragAnchor || !win || win.isDestroyed() || !screen || typeof screen.getCursorScreenPoint !== "function") return;
    try {
      const cursor = screen.getCursorScreenPoint();
      win.setPosition(Math.round(cursor.x - dragAnchor.dx), Math.round(cursor.y - dragAnchor.dy), false);
    } catch {}
  }

  function endDrag() {
    if (!dragAnchor) return;
    dragAnchor = null;
    chatDebug("drag-end");
  }

  let blurHideTimer = null;
  let isOpening = false;
  let openedAt = 0;
  let lastExternalFrontApp = null;

  function captureExternalFrontApp() {
    if (process.platform !== "darwin") return;
    try {
      const front = getFrontmostMacApp();
      if (front && front.pid && front.pid !== process.pid) {
        lastExternalFrontApp = { pid: front.pid, bundleId: front.bundleId || "", capturedAt: Date.now() };
      }
    } catch {}
  }

  function getLastExternalFrontApp() {
    if (!lastExternalFrontApp || !lastExternalFrontApp.pid) return null;
    return { pid: lastExternalFrontApp.pid, bundleId: lastExternalFrontApp.bundleId };
  }

  function clearBlurHideTimer() {
    if (!blurHideTimer) return;
    clearTimeout(blurHideTimer);
    blurHideTimer = null;
  }

  function focusChatInput(targetWin, reason = "open") {
    if (!targetWin || targetWin.isDestroyed()) return;
    if (typeof targetWin.isVisible === "function" && !targetWin.isVisible()) return;
    try {
      if (typeof targetWin.setIgnoreMouseEvents === "function") targetWin.setIgnoreMouseEvents(false);
      if (typeof targetWin.setFocusable === "function") targetWin.setFocusable(true);
      if (process.platform === "darwin" && app && typeof app.focus === "function") {
        app.focus({ steal: true });
      }
      if (typeof targetWin.focus === "function") targetWin.focus();
      if (process.platform === "darwin" && typeof forceActivateMacKeyWindowFn === "function") {
        forceActivateMacKeyWindowFn(targetWin);
      }
      if (targetWin.webContents && !targetWin.webContents.isDestroyed()) {
        if (typeof targetWin.webContents.focus === "function") targetWin.webContents.focus();
        if (typeof targetWin.webContents.send === "function") {
          targetWin.webContents.send("chat:focus-input");
        }
      }
      chatDebug("focus-input", { reason });
    } catch {}
  }

  function scheduleBlurHide(targetWin, source = "window-blur") {
    if (!targetWin || targetWin.isDestroyed() || win !== targetWin) return;
    if (isOpening || Date.now() - openedAt <= 340) return;
    clearBlurHideTimer();
    // Wait briefly so macOS Space transitions, IME candidate windows, or native
    // <select> NSMenu popups inside Command never spuriously dismiss the launcher.
    blurHideTimer = setTimeout(() => {
      blurHideTimer = null;
      if (!targetWin || targetWin.isDestroyed() || win !== targetWin) return;
      if (isOpening || Date.now() - openedAt <= 340) return;
      if (typeof targetWin.isFocused === "function" && targetWin.isFocused()) return;
      if (process.platform === "darwin") {
        const focusedOtherWin = typeof BrowserWindow?.getFocusedWindow === "function"
          ? BrowserWindow.getFocusedWindow()
          : null;
        // Native <select> popups and IME windows keep Character OS as the active
        // macOS app without focusing a different BrowserWindow. Keep Command open!
        const appStillActive = typeof isMacAppActiveFn === "function" ? Boolean(isMacAppActiveFn()) : false;
        if (appStillActive && (!focusedOtherWin || focusedOtherWin === targetWin)) {
          chatDebug("blur-kept-open", { source, reason: "same-app-popup-or-ime" });
          return;
        }
      }
      chatDebug("blur-hide", { source });
      hide();
    }, 90);
    if (typeof blurHideTimer.unref === "function") blurHideTimer.unref();
  }

  function hide() {
    clearBlurHideTimer();
    endDrag();
    if (!win || win.isDestroyed()) return;
    if (typeof win.isVisible === "function" && !win.isVisible()) return;
    try {
      if (process.platform === "darwin" && typeof win.setAlwaysOnTop === "function") {
        win.setAlwaysOnTop(false);
      }
      win.hide();
      chatDebug("hide");
    } catch {}
  }

  if (ipcMain && typeof ipcMain.on === "function") {
    ipcMain.on("chat:resize", (event, height) => { if (fromWindow(event)) resizeTo(Number(height)); });
    ipcMain.on("chat:drag-start", (event) => { if (fromWindow(event)) beginDrag(); });
    ipcMain.on("chat:drag-move", (event) => { if (fromWindow(event)) stepDrag(); });
    ipcMain.on("chat:drag-end", (event) => { if (fromWindow(event)) endDrag(); });
    ipcMain.on("chat:dismiss", (event) => { if (fromWindow(event)) hide(); });
    ipcMain.on("chat:blurred", (event) => {
      // Rely on native window blur with focus/app-active verification instead of
      // hiding immediately on renderer blur (which races with IME / <select>).
      if (fromWindow(event) && win) scheduleBlurHide(win, "renderer-blur");
    });
    ipcMain.on("chat:debug-log", (event, payload) => {
      if (fromWindow(event)) chatDebug("renderer", payload && typeof payload === "object" ? payload : { payload });
    });
  }

  function open() {
    captureExternalFrontApp();
    if (typeof onBeforeOpen === "function") {
      try { onBeforeOpen(); } catch {}
    }
    openedAt = Date.now();
    clearBlurHideTimer();
    endDrag();
    if (win && !win.isDestroyed()) {
      isOpening = true;
      try {
        // Detach from any previous Space before showing so macOS opens the
        // launcher cleanly in the active Space (ordinary or fullscreen) without
        // using CanJoinAllSpaces (which causes flashing during 4-finger Space swipes).
        if (process.platform === "darwin") {
          if (typeof win.isVisible === "function" && win.isVisible() && typeof win.hide === "function") {
            win.hide();
          }
          applyActiveSpaceWindowBehavior(win);
        }
        if (pendingContentHeight >= CMD_MIN_HEIGHT) {
          const [width, current] = win.getContentSize();
          if (width !== CMD_WIDTH || current !== pendingContentHeight) {
            win.setContentSize(CMD_WIDTH, pendingContentHeight);
          }
        }
        placeNearTop();
        if (typeof win.setTitle === "function") win.setTitle(resolveWindowTitle());
        if (typeof win.setIgnoreMouseEvents === "function") win.setIgnoreMouseEvents(false);
        if (typeof win.setFocusable === "function") win.setFocusable(true);
        if (typeof win.setAlwaysOnTop === "function") win.setAlwaysOnTop(true, "floating");
        if (typeof win.isMinimized === "function" && win.isMinimized()) win.restore();
        if (process.platform === "darwin" && app && typeof app.focus === "function") {
          try { app.focus({ steal: true }); } catch {}
        }
        if (typeof win.show === "function") win.show();
        focusChatInput(win, "reopen");
      } finally {
        isOpening = false;
      }
      // Post-order verification: confirm native macOS Key Window + webContents focus
      // after WindowServer settles the window in the active Space.
      const targetWin = win;
      const refocusTimer = setTimeout(() => {
        if (win === targetWin && !targetWin.isDestroyed() && (typeof targetWin.isVisible !== "function" || targetWin.isVisible())) {
          const needsNativeKey = process.platform === "darwin" && typeof isNativeKeyWindowFn === "function" && !isNativeKeyWindowFn(targetWin);
          if (needsNativeKey || (typeof targetWin.isFocused === "function" && !targetWin.isFocused())) {
            focusChatInput(targetWin, "reopen-settle-recover");
          } else {
            focusChatInput(targetWin, "reopen-settle");
          }
        }
      }, 55);
      if (typeof refocusTimer.unref === "function") refocusTimer.unref();
      return;
    }
    const window = new BrowserWindow({
      title: resolveWindowTitle(),
      width: CMD_WIDTH, height: CMD_MIN_HEIGHT, useContentSize: true,
      show: false,
      frame: false,
      focusable: true,
      resizable: false,
      maximizable: false,
      minimizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      ...(process.platform === "darwin"
        ? { acceptFirstMouse: true, hiddenInMissionControl: true, vibrancy: "popover", visualEffectState: "active", backgroundColor: "#00000000", hasShadow: true }
        : { backgroundColor: nativeTheme.shouldUseDarkColors ? "#1d1e22" : "#fcfcfa" }),
      webPreferences: {
        preload: path.join(__dirname, "preload-chat.js"),
        contextIsolation: true, sandbox: true, nodeIntegration: false,
        spellcheck: false,
      },
    });
    win = window;
    // Use MoveToActiveSpace | FullScreenAuxiliary (identical to Workspace) instead
    // of CanJoinAllSpaces so 4-finger trackpad Space swipes never flash the launcher.
    if (process.platform === "darwin") {
      applyActiveSpaceWindowBehavior(window);
    }
    if (typeof window.setAlwaysOnTop === "function") window.setAlwaysOnTop(true, "floating");
    placeNearTop();
    window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    window.webContents.on("will-navigate", event => event.preventDefault());
    window.once("ready-to-show", () => {
      if (win !== window || window.isDestroyed()) return;
      isOpening = true;
      openedAt = Date.now();
      try {
        if (process.platform === "darwin" && app && typeof app.focus === "function") {
          try { app.focus({ steal: true }); } catch {}
        }
        window.show();
        focusChatInput(window);
      } finally {
        isOpening = false;
      }
      const refocusTimer = setTimeout(() => {
        if (win === window && !window.isDestroyed() && (typeof window.isVisible !== "function" || window.isVisible())) {
          focusChatInput(window);
        }
      }, 45);
      if (typeof refocusTimer.unref === "function") refocusTimer.unref();
    });
    window.webContents.once("did-finish-load", () => {
      showRequestedModelSettings();
      if (win === window && !window.isDestroyed() && (typeof window.isVisible !== "function" || window.isVisible())) {
        focusChatInput(window);
      }
    });
    window.on("focus", () => {
      if (win !== window || window.isDestroyed()) return;
      clearBlurHideTimer();
      try {
        if (window.webContents && !window.webContents.isDestroyed()) {
          if (typeof window.webContents.focus === "function") window.webContents.focus();
        }
      } catch {}
    });
    window.on("blur", () => {
      scheduleBlurHide(window);
    });
    window.on("close", (event) => {
      if (win === window && !isQuitting()) {
        if (event && typeof event.preventDefault === "function") event.preventDefault();
        hide();
      }
    });
    window.on("closed", () => {
      clearBlurHideTimer();
      win = null;
      stop();
    });
    void window.loadFile(PAGE).catch(() => { if (!window.isDestroyed()) window.close(); });
  }

  function syncLang() {
    if (win && !win.isDestroyed() && typeof win.setTitle === "function") {
      win.setTitle(resolveWindowTitle());
    }
    publish();
  }

  function showRequestedModelSettings() {
    if (!modelSettingsRequested || !win) return;
    modelSettingsRequested = false;
    win.webContents.send("chat:open-model-settings");
  }

  function openModelSettings() {
    modelSettingsRequested = true;
    open();
    if (!win?.webContents.isLoading()) showRequestedModelSettings();
  }

  return { open, hide, openModelSettings, stop, syncLang, getLastExternalFrontApp };
}

module.exports = { createChatWindow };
