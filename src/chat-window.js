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
const { createCharacterObserver } = require("./telemetry/character-api");
const { isLocalEndpointUrl } = require("./memory/schema");
const {
  applyCompanionPanelBehavior,
  getFrontmostMacApp,
  getMacWindowInteractionState,
  ensureMacCompanionCandidateSpace,
} = require("./mac-window");
const {
  COMPACT_WIDTH,
  COMPACT_MIN_HEIGHT,
  COMPACT_MAX_HEIGHT,
  EXPANDED_DEFAULT_WIDTH,
  EXPANDED_DEFAULT_HEIGHT,
  EXPANDED_MIN_WIDTH,
  EXPANDED_MIN_HEIGHT,
  EXPANDED_MAX_WIDTH,
  EXPANDED_MAX_HEIGHT,
  toRect,
  computeCompanionBounds,
} = require("./chat-anchor");

const PAGE = path.join(__dirname, "chat.html");
const PAGE_URL = pathToFileURL(PAGE).href;
const SETTINGS_DEFAULT = { version: 2, selectedId: null, profiles: [] };
const PANEL_STATE_DEFAULT = {
  lastOpenMode: "compact",
  autoExpandOnReply: true,
  expandedWidth: EXPANDED_DEFAULT_WIDTH,
  expandedHeight: EXPANDED_DEFAULT_HEIGHT,
};
const LIGHT_BG = "#fafaf8";
const DARK_BG = "#1b1c20";
const markdown = new MarkdownIt({ html: false, linkify: true }).disable("image");

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return fallback;
    throw new ChatError("Chat data could not be read from disk.");
  }
}

function readJsonSafe(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

function summarizeStepForUi(step) {
  if (!step || typeof step !== "object") return null;
  const out = {
    id: String(step.id || ""),
    tool: String(step.tool || ""),
    status: String(step.status || "running"),
  };
  if (step.stage) out.stage = String(step.stage);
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
      if (Number.isFinite(r.foregroundSwitchCount)) out.foregroundSwitchCount = r.foregroundSwitchCount;
      if (r.selectedModel) out.selectedModel = r.selectedModel;
      out.stage = r.stage || out.stage || "";
      out.deliveryStatus = r.deliveryStatus || r.status || "";
      out.executionStatus = r.executionStatus || "";
      out.verifiedInConversation = Boolean(r.verifiedInConversation);
      out.clientLabel = r.clientLabel || r.client || "";
      out.project = r.project || "";
      out.sessionTitle = r.sessionTitle || "";
      out.isBlankDraft = Boolean(r.isBlankDraft);
      out.isNewSession = Boolean(r.isNewSession);
      if (r.status === "ambiguous" && Array.isArray(r.candidates)) {
        out.ambiguousCount = r.candidates.length;
      }
    } else if (step.tool === "remember") {
      out.memoryAction = r.action || r.status || "";
    } else if (step.tool === "update_memory") {
      out.memoryAction = r.action || r.status || "";
    } else if (step.tool === "forget_memory") {
      out.deletedCount = Number(r.deletedCount) || 0;
    } else if (step.tool === "search_memory" || step.tool === "list_memory") {
      out.memoryCount = Array.isArray(r.items) ? r.items.length : 0;
    } else if (step.tool === "get_memory_summary") {
      out.memoryCount = Number(r.counts?.totalActive) || 0;
    } else if (step.tool === "get_character_identity" || step.tool === "update_character_identity") {
      out.characterName = r.identity?.name || "";
    }
  }
  return out;
}

function summarizeMemoryFeedback(request) {
  if (!request) return undefined;
  const usedCount = Number(request.memoryUsedCount) || 0;
  let remembered = 0;
  let updated = 0;
  let forgotten = 0;
  for (const step of request.steps || []) {
    if (!step || step.status !== "done") continue;
    if (step.tool === "remember") {
      if (step.memoryAction === "created") remembered += 1;
      else if (step.memoryAction === "superseded" || step.memoryAction === "merged") updated += 1;
      else if (step.memoryAction === "deduplicated") remembered += 1;
    } else if (step.tool === "update_memory" && step.memoryAction === "updated") {
      updated += 1;
    } else if (step.tool === "forget_memory" && step.deletedCount > 0) {
      forgotten += step.deletedCount;
    }
  }
  if (!usedCount && !remembered && !updated && !forgotten) return undefined;
  return { usedCount, remembered, updated, forgotten };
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
  telemetry,
  memoryCore = null,
  memoryExtractor = null,
  getWorkingContext = null,
  onBeforeOpen,
  getAnchorContext,
  onLayoutChanged,
  getAutoExpandOnSend,
  setAutoExpandOnSend,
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
  let streamPatchSupported = false;
  let lastStreamMetrics = null;
  let modelSettingsRequested = false;
  let panelMode = "collapsed"; // "collapsed" | "compact" | "expanded"
  let hasUnreadReply = false;
  let panelStateLoaded = false;
  let panelState = { ...PANEL_STATE_DEFAULT };
  let compactHeight = COMPACT_MIN_HEIGHT;
  let customOffset = null;
  let programmaticResizeDepth = 0;
  let saveSizeTimer = null;
  const rendered = new WeakMap();
  const unreadableKeys = new WeakSet();
  const isCaseInsensitiveFs = process.platform === "darwin" || process.platform === "win32";
  const PAGE_URL_LOWER = PAGE_URL.toLowerCase();

  function getChatBackgroundColor() {
    return nativeTheme?.shouldUseDarkColors ? DARK_BG : LIGHT_BG;
  }

  function loadPanelState() {
    if (panelStateLoaded) return panelState;
    panelStateLoaded = true;
    const raw = readJsonSafe(dataPath("panel-state.json"), PANEL_STATE_DEFAULT);
    panelState = {
      lastOpenMode: raw?.lastOpenMode === "expanded" ? "expanded" : "compact",
      autoExpandOnReply: raw?.autoExpandOnReply !== false,
      expandedWidth: Number.isFinite(raw?.expandedWidth)
        ? Math.round(Math.min(EXPANDED_MAX_WIDTH, Math.max(EXPANDED_MIN_WIDTH, raw.expandedWidth)))
        : EXPANDED_DEFAULT_WIDTH,
      expandedHeight: Number.isFinite(raw?.expandedHeight)
        ? Math.round(Math.min(EXPANDED_MAX_HEIGHT, Math.max(EXPANDED_MIN_HEIGHT, raw.expandedHeight)))
        : EXPANDED_DEFAULT_HEIGHT,
    };
    return panelState;
  }

  function isAutoExpandEnabled() {
    if (typeof getAutoExpandOnSend === "function") {
      try { return getAutoExpandOnSend() !== false; } catch {}
    }
    loadPanelState();
    return panelState.autoExpandOnReply !== false;
  }

  function savePanelState(patch = {}) {
    loadPanelState();
    panelState = { ...panelState, ...patch };
    try { atomicWriteJson(dataPath("panel-state.json"), panelState); } catch {}
    return panelState;
  }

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

  function publicProfileWithKeyStatus(profile) {
    const pub = publicProfile(profile);
    return unreadableKeys.has(profile) ? { ...pub, keyNeedsReentry: true } : pub;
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
        ...(message.memoryFeedback ? { memoryFeedback: message.memoryFeedback } : {}),
      };
    });
    if (session && active?.sessionId === session.id) {
      const liveMemFeedback = summarizeMemoryFeedback(active);
      messages.push({
        role: "assistant",
        html: markdown.render(active.text),
        status: "streaming",
        phase: active.phase,
        ...(Array.isArray(active.steps) && active.steps.length ? { steps: active.steps } : {}),
        ...(liveMemFeedback ? { memoryFeedback: liveMemFeedback } : {}),
      });
    }
    loadPanelState();
    const activePub = publicProfileWithKeyStatus(activeProfile());
    return {
      revision: ++revision,
      lang: resolveLang(),
      panelMode,
      autoExpandOnReply: isAutoExpandEnabled(),
      hasUnreadReply,
      memoryAvailable: Boolean(memoryCore),
      memoryDisabled: Boolean(session?.memoryDisabled),
      characterName: memoryCore ? (memoryCore.getIdentity()?.name || "") : "",
      sessions: history.sessions.filter(item => !historyQuery || item.title.toLowerCase().includes(historyQuery)
        || item.messages.some(message => message.text.toLowerCase().includes(historyQuery)))
        .map(({ id, title, updatedAt, memoryDisabled }) => ({ id, title, updatedAt, memoryDisabled: Boolean(memoryDisabled) })),
      selectedId: history.selectedId,
      messages,
      generating: Boolean(active),
      notice,
      model: activePub,
      models: settings.profiles.map(publicProfileWithKeyStatus),
      defaultModelId: settings.defaultId,
    };
  }

  memoryCore?.subscribe?.(event => {
    if (event.type === "identity-updated" && win && !win.isDestroyed()) publish();
  });

  function publish() {
    if (active?.timer) {
      clearTimeout(active.timer);
      active.timer = null;
    }
    if (win && !win.isDestroyed() && history && settings) {
      win.webContents.send("chat:changed", snapshot());
    }
  }

  function publishStreamPatch(request) {
    if (!request || active !== request) return;
    if (!win || win.isDestroyed() || !history || !settings) return;
    if (history.selectedId !== request.sessionId) return;
    if (!streamPatchSupported) {
      publish();
      return;
    }
    const now = Date.now();
    const nextRev = ++revision;
    request.metrics.ipcPushCount += 1;
    if (request.metrics.firstIpcAt == null) request.metrics.firstIpcAt = now;
    if (request.metrics.ipcSamples.length < 40) {
      request.metrics.ipcSamples.push({ at: now, chars: request.text.length, phase: request.phase });
    }
    win.webContents.send("chat:stream", {
      sessionId: request.sessionId,
      revision: nextRev,
      html: markdown.render(request.text),
      phase: request.phase,
      generating: true,
      sentAt: now,
    });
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

  function setSessionMemory(enabled) {
    const nextDisabled = enabled === false;
    let target = history.sessions.find(item => item.id === history.selectedId);
    if (!target) {
      target = { ...newSession(), memoryDisabled: nextDisabled };
      saveHistory({ ...history, selectedId: target.id, sessions: [target, ...history.sessions] });
      return;
    }
    saveHistory({
      ...history,
      sessions: history.sessions.map(item => item.id === target.id ? { ...item, memoryDisabled: nextDisabled } : item),
    });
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
    try {
      const key = safeStorage.decryptString(Buffer.from(profile.encryptedKey, "base64"));
      unreadableKeys.delete(profile);
      return key;
    } catch {
      unreadableKeys.add(profile);
      publish();
      throw new ChatError(
        resolveLang().startsWith("zh")
          ? "暂时无法读取已保存的 API Key。请处理 macOS 钥匙串提示后重试。如果密钥由另一版应用保存，可在模型配置中重新输入。"
          : "Could not read the saved API key. Respond to any macOS Keychain prompt and retry. If the key was saved by another app, re-enter it in Model Settings."
      );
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
    const memoryFeedback = summarizeMemoryFeedback(request);
    const assistant = {
      role: "assistant",
      text: request.text,
      ...(request.isRemoteEndpoint === false ? { localOnly: true } : {}),
      status,
      detail,
      ...(savedSteps ? { steps: savedSteps } : {}),
      ...(memoryFeedback ? { memoryFeedback } : {}),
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

    if (status === "done" && !request.regenerate && !request.chatMemoryDisabled && !session.memoryDisabled
        && memoryExtractor && typeof memoryExtractor.onTurnCompleted === "function") {
      const payload = {
        sessionId: request.sessionId,
        userText: request.userText || "",
        steps: savedSteps || [],
        workingContext: request.workingContext || null,
        isRemoteEndpoint: Boolean(request.isRemoteEndpoint),
        modelConfig: request.modelConfig || null,
      };
      setImmediate(() => {
        void Promise.resolve(memoryExtractor.onTurnCompleted(payload)).catch(() => {});
      });
    }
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
    const isRemoteEndpoint = !isLocalEndpointUrl(endpoint);

    const previous = history.sessions.find(item => item.id === history.selectedId) || newSession();
    let session = previous;
    let context = previous.messages;
    if (regenerate) {
      const index = context.findLastIndex(message => message.role === "user");
      if (index < 0) throw new ChatError("There is no earlier message to retry.");
      if (isRemoteEndpoint && context[index].localOnly) throw new ChatError("Retry this local message with a local model.");
      context = context.slice(0, index + 1);
    } else {
      const message = { role: "user", text: text.trim(), ...(!isRemoteEndpoint ? { localOnly: true } : {}) };
      context = [...context, message];
      session = { ...previous, updatedAt: Date.now(), messages: context,
        title: previous.title || Array.from(message.text.split(/\r?\n/, 1)[0].trim()).slice(0, 64).join("") };
      saveHistory({ ...history, selectedId: session.id,
        sessions: [session, ...history.sessions.filter(item => item.id !== session.id)] });
    }
    notice = "";

    const messages = context.filter(item => item.text && !(isRemoteEndpoint && item.localOnly)).map(item => ({ role: item.role, content: item.text }));
    const latestUserText = messages.findLast(m => m.role === "user")?.content || "";
    const chatMemoryDisabled = session.memoryDisabled === true;
    let workingContext = null;
    if (typeof getWorkingContext === "function") {
      try { workingContext = getWorkingContext(); } catch { workingContext = null; }
    }
    let characterIdentityPrompt = "";
    let memoryContextPrompt = "";
    let memoryUsedCount = 0;
    if (memoryCore) {
      try {
        characterIdentityPrompt = memoryCore.buildIdentityPrompt();
        if (!chatMemoryDisabled && !regenerate && latestUserText) {
          const recalled = memoryCore.retrieveForContext({
            query: latestUserText,
            recentMessages: messages,
            workingContext,
            sessionId: session.id,
            isRemoteEndpoint,
          });
          memoryContextPrompt = recalled.promptBlock || "";
          memoryUsedCount = Array.isArray(recalled.items) ? recalled.items.length : 0;
        }
      } catch {}
    }

    const startedAt = Date.now();
    const request = {
      sessionId: session.id,
      userText: latestUserText,
      regenerate,
      chatMemoryDisabled,
      isRemoteEndpoint,
      workingContext,
      modelConfig: {
        endpoint,
        model: profile.model,
        reasoningEffort: profile.effort,
        apiKey,
      },
      memoryUsedCount,
      controller: new AbortController(),
      text: "",
      phase: "waiting",
      steps: [],
      timer: null,
      sentInitialVisible: false,
      metrics: {
        startedAt,
        firstDeltaAt: null,
        firstIpcAt: null,
        deltaCount: 0,
        ipcPushCount: 0,
        deltaSamples: [],
        ipcSamples: [],
        rounds: 0,
      },
    };
    active = request;
    lastStreamMetrics = request.metrics;
    if (!regenerate && panelMode === "compact" && isAutoExpandEnabled()) {
      setPanelMode("expanded", { focus: true });
    }
    const timeout = AbortSignal.timeout(5 * 60 * 1000);
    const combinedSignal = AbortSignal.any([request.controller.signal, timeout]);
    const STREAM_FLUSH_MS = 32;
    const scheduleStreamPatch = () => {
      request.timer ??= setTimeout(() => {
        request.timer = null;
        if (active === request) publishStreamPatch(request);
      }, STREAM_FLUSH_MS);
    };
    const setPhase = (nextPhase, { immediate = true } = {}) => {
      if (active !== request || request.phase === nextPhase) return;
      request.phase = nextPhase;
      if (immediate) {
        if (streamPatchSupported && request.sentInitialVisible) publishStreamPatch(request);
        else publish();
      } else {
        scheduleStreamPatch();
      }
    };
    const onReasoning = () => setPhase("reasoning", { immediate: true });
    const onToolCallDelta = () => setPhase("tool-calling", { immediate: true });
    const onRoundStart = ({ loop }) => {
      if (active !== request) return;
      request.metrics.rounds = loop + 1;
      if (loop > 0) setPhase("waiting", { immediate: true });
    };
    const onDelta = (delta) => {
      if (active !== request) return;
      const now = Date.now();
      const isFirstDelta = !request.text;
      const prevPhase = request.phase;
      request.metrics.deltaCount += 1;
      if (request.metrics.firstDeltaAt == null) request.metrics.firstDeltaAt = now;
      if (request.metrics.deltaSamples.length < 40) {
        request.metrics.deltaSamples.push({ at: now, len: delta.length, total: request.text.length + delta.length });
      }
      request.phase = "answering";
      request.text += delta;
      if (isFirstDelta && panelMode === "compact") {
        if (isAutoExpandEnabled()) {
          setPanelMode("expanded", { focus: false });
        } else {
          hasUnreadReply = true;
        }
      }
      if (!request.sentInitialVisible) {
        request.sentInitialVisible = true;
        request.metrics.ipcPushCount += 1;
        if (request.metrics.firstIpcAt == null) request.metrics.firstIpcAt = now;
        if (request.metrics.ipcSamples.length < 40) {
          request.metrics.ipcSamples.push({ at: now, chars: request.text.length, phase: request.phase });
        }
        publish();
        return;
      }
      if (prevPhase !== "answering") {
        if (request.timer) { clearTimeout(request.timer); request.timer = null; }
        publishStreamPatch(request);
        return;
      }
      scheduleStreamPatch();
    };

    const requestObserver = telemetry && createCharacterObserver(telemetry, {
      sessionId: session.id, model: profile.model, effort: profile.effort, retry: regenerate,
    });
    const runPromise = hasToolsRegistry && !regenerate
      ? runAgentTurn({
        endpoint,
        model: profile.model,
        reasoningEffort: profile.effort,
        apiKey,
        messages,
        userSystemPrompt: profile.systemPrompt,
        characterIdentityPrompt,
        memoryContextPrompt,
        turnContext: {
          sessionId: session.id,
          isRemoteEndpoint,
          chatMemoryDisabled,
          workingContext,
        },
        registry: toolsRegistry,
        signal: combinedSignal,
        onDelta,
        onReasoning,
        onToolCallDelta,
        onRoundStart,
        telemetry: requestObserver,
        onStep(nextSteps) {
          if (active !== request) return;
          request.steps = nextSteps.map(summarizeStepForUi).filter(Boolean);
          const needsConfirm = request.steps.some(s => s && s.status === "confirming");
          const hasRunning = request.steps.some(s => s && s.status === "running");
          if (needsConfirm) request.phase = "confirming";
          else if (hasRunning) request.phase = "tool-running";
          if (needsConfirm && panelMode !== "expanded") {
            setPanelMode("expanded", { focus: false });
          } else if (panelMode === "compact" && request.steps.length) {
            if (isAutoExpandEnabled()) setPanelMode("expanded", { focus: false });
            else hasUnreadReply = true;
          }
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
        const system = [
          characterIdentityPrompt,
          profile.systemPrompt,
          !regenerate ? memoryContextPrompt : "",
          regenerate
            ? "Only regenerate the text reply. You have no tools in this retry. Do not claim that a task was sent, repeated, or completed."
            : "",
        ].filter(Boolean).join("\n\n");
        const plainMessages = system ? [{ role: "system", content: system }, ...messages] : messages;
        return streamReply({
          endpoint,
          model: profile.model,
          reasoningEffort: profile.effort,
          apiKey,
          messages: plainMessages,
          signal: combinedSignal,
          onDelta,
          onReasoning,
          onToolCallDelta,
          telemetry: requestObserver,
        });
      })();

    void runPromise.then(
      () => {
        request.metrics.completedAt = Date.now();
        chatDebug("stream-finished", request.metrics);
        finish(request, "done");
      },
      error => {
        request.metrics.completedAt = Date.now();
        chatDebug("stream-error", { ...request.metrics, error: error?.message || "" });
        finish(request, "error", error instanceof ChatError ? error.message
          : timeout.aborted ? "The model request timed out." : "Could not reach the model endpoint.");
      },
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
  handle("set-panel-mode", (mode) => {
    const next = ["collapsed", "compact", "expanded"].includes(mode) ? mode : "compact";
    setPanelMode(next, { focus: next !== "collapsed" });
  });
  handle("set-auto-expand", (enabled) => {
    const next = Boolean(enabled);
    savePanelState({ autoExpandOnReply: next });
    if (typeof setAutoExpandOnSend === "function") {
      try { setAutoExpandOnSend(next); } catch {}
    }
  });
  handle("set-session-memory", (enabled) => {
    setSessionMemory(Boolean(enabled));
  });

  function fromWindow(event) {
    return Boolean(win && !win.isDestroyed() && event.sender === win.webContents);
  }

  let dragAnchor = null;
  let lastExternalFrontApp = null;
  let composerFocusRequested = false;
  let imeCandidateTimer = null;

  function chatDebug(eventName, detail = {}) {
    if (!debugEnabled) return;
    try {
      const native = process.platform === "darwin" && win && !win.isDestroyed()
        ? getMacWindowInteractionState(win)
        : null;
      console.info(`[chat-debug] ${eventName}`, JSON.stringify({ panelMode, ...detail, native }));
    } catch {}
  }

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

  function resolveAnchorInputs() {
    let petHitRect = null;
    let workArea = null;
    let haloBounds = null;
    if (typeof getAnchorContext === "function") {
      try {
        const ctx = getAnchorContext();
        if (ctx) {
          petHitRect = ctx.petHitRect || null;
          workArea = ctx.workArea || null;
          haloBounds = ctx.haloBounds || null;
        }
      } catch {}
    }
    if (!workArea && screen && typeof screen.getCursorScreenPoint === "function") {
      try {
        const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
        workArea = display?.workArea || null;
      } catch {}
    }
    return { petHitRect, workArea, haloBounds };
  }

  function targetSizeForMode(mode) {
    loadPanelState();
    if (mode === "expanded") {
      return {
        width: panelState.expandedWidth,
        height: panelState.expandedHeight,
      };
    }
    return {
      width: COMPACT_WIDTH,
      height: Math.round(Math.min(COMPACT_MAX_HEIGHT, Math.max(COMPACT_MIN_HEIGHT, compactHeight))),
    };
  }

  function runProgrammaticResize(fn) {
    programmaticResizeDepth += 1;
    try { fn(); } finally { programmaticResizeDepth -= 1; }
  }

  function applyAnchorBounds(targetWin, mode = panelMode) {
    if (!targetWin || targetWin.isDestroyed()) return null;
    const { width, height } = targetSizeForMode(mode);
    const { petHitRect, workArea, haloBounds } = resolveAnchorInputs();
    const bounds = computeCompanionBounds({
      petHitRect,
      workArea,
      haloBounds,
      panelWidth: width,
      panelHeight: height,
      customOffset,
    });
    runProgrammaticResize(() => {
      const wantResizable = mode === "expanded";
      if (typeof targetWin.setResizable === "function" && (typeof targetWin.isResizable !== "function" || targetWin.isResizable() !== wantResizable)) {
        targetWin.setResizable(wantResizable);
      }
      if (wantResizable) {
        if (typeof targetWin.setMinimumSize === "function") targetWin.setMinimumSize(EXPANDED_MIN_WIDTH, EXPANDED_MIN_HEIGHT);
        if (typeof targetWin.setMaximumSize === "function") targetWin.setMaximumSize(EXPANDED_MAX_WIDTH, EXPANDED_MAX_HEIGHT);
      } else {
        if (typeof targetWin.setMinimumSize === "function") targetWin.setMinimumSize(COMPACT_WIDTH, COMPACT_MIN_HEIGHT);
        if (typeof targetWin.setMaximumSize === "function") targetWin.setMaximumSize(COMPACT_WIDTH, COMPACT_MAX_HEIGHT);
      }
      if (typeof targetWin.setBounds === "function") {
        targetWin.setBounds({ x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height }, false);
      } else if (typeof targetWin.setPosition === "function" && typeof targetWin.setSize === "function") {
        targetWin.setSize(bounds.width, bounds.height);
        targetWin.setPosition(bounds.x, bounds.y);
      }
      if (typeof targetWin.setIgnoreMouseEvents === "function") targetWin.setIgnoreMouseEvents(false);
    });
    chatDebug("anchor-bounds", bounds);
    if (typeof onLayoutChanged === "function") {
      try { onLayoutChanged(); } catch {}
    }
    return bounds;
  }

  function resizeCompactTo(height) {
    if (!Number.isFinite(height)) return;
    const next = Math.round(Math.min(COMPACT_MAX_HEIGHT, Math.max(COMPACT_MIN_HEIGHT, height)));
    if (next === compactHeight) return;
    compactHeight = next;
    if (panelMode === "compact" && win && !win.isDestroyed() && (typeof win.isVisible !== "function" || win.isVisible())) {
      applyAnchorBounds(win, "compact");
    }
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
      const nextX = Math.round(cursor.x - dragAnchor.dx);
      const nextY = Math.round(cursor.y - dragAnchor.dy);
      win.setPosition(nextX, nextY, false);
      const { petHitRect } = resolveAnchorInputs();
      const pet = toRect(petHitRect);
      if (pet) {
        customOffset = { dx: nextX - pet.x, dy: nextY - pet.y };
      }
    } catch {}
  }

  function endDrag() {
    if (!dragAnchor) return;
    dragAnchor = null;
    chatDebug("drag-end", { customOffset });
    if (typeof onLayoutChanged === "function") {
      try { onLayoutChanged(); } catch {}
    }
  }

  function snapToPet() {
    customOffset = null;
    if (win && !win.isDestroyed() && panelMode !== "collapsed") {
      applyAnchorBounds(win, panelMode);
    }
  }

  function syncAnchorPosition() {
    if (!win || win.isDestroyed() || panelMode === "collapsed") return;
    if (dragAnchor) return;
    if (typeof win.isVisible === "function" && !win.isVisible()) return;
    const currentBounds = win.getBounds?.();
    const { width, height } = currentBounds || targetSizeForMode(panelMode);
    const { petHitRect, workArea, haloBounds } = resolveAnchorInputs();
    const bounds = computeCompanionBounds({
      petHitRect,
      workArea,
      haloBounds,
      panelWidth: width,
      panelHeight: height,
      customOffset,
    });
    if (typeof win.setPosition === "function" && (bounds.x !== currentBounds?.x || bounds.y !== currentBounds?.y)) {
      win.setPosition(bounds.x, bounds.y, false);
    }
  }

  function applyCrossSpaceBehavior(targetWin) {
    if (!targetWin || targetWin.isDestroyed() || process.platform !== "darwin") return;
    if (typeof targetWin.setAlwaysOnTop === "function") {
      try { targetWin.setAlwaysOnTop(true, "floating"); } catch {}
    }
    const applied = applyCompanionPanelBehavior(targetWin);
    if (!applied && typeof targetWin.setVisibleOnAllWorkspaces === "function") {
      try {
        targetWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
      } catch {}
    }
  }

  function focusPanelInput(targetWin, { acquireKey = false } = {}) {
    if (!targetWin || targetWin.isDestroyed()) return;
    if (typeof targetWin.isVisible === "function" && !targetWin.isVisible()) return;
    try {
      if (process.platform === "darwin") composerFocusRequested = true;
      // The native panel can take key focus without activating the application.
      if (acquireKey && !targetWin.isFocused?.()) targetWin.focus?.();
      syncPanelInput(targetWin, { focusComposer: true });
    } catch {}
  }

  function syncPanelInput(targetWin, { focusComposer = false } = {}) {
    if (targetWin !== win || targetWin.isDestroyed() || panelMode === "collapsed") return;
    try {
      if (process.platform === "darwin" && !targetWin.isFocused()) return;
      const contents = targetWin.webContents;
      if (!contents || contents.isDestroyed()) return;
      if (process.platform === "darwin" && contents.isFocused?.() === false) contents.focus();
      if (focusComposer || composerFocusRequested) {
        composerFocusRequested = false;
        contents.send("chat:focus-input");
      }
    } catch {}
  }

  function hide() {
    setPanelMode("collapsed", { focus: false });
  }

  function cancelImeCandidatePlacement() {
    if (imeCandidateTimer) clearTimeout(imeCandidateTimer);
    imeCandidateTimer = null;
  }

  function placeImeCandidate() {
    if (imeCandidateTimer || !win || panelMode === "collapsed") return;
    const target = win;
    // ViewBridge creates the candidate asynchronously over XPC. Look for it
    // only during composition and stop after the first completed placement.
    let attemptsRemaining = 10;
    const attempt = () => {
      imeCandidateTimer = null;
      if (target !== win || ensureMacCompanionCandidateSpace(target) || --attemptsRemaining === 0) return;
      imeCandidateTimer = setTimeout(attempt, 50);
    };
    attempt();
  }

  if (ipcMain && typeof ipcMain.on === "function") {
    ipcMain.on("chat:resize", (event, height) => { if (fromWindow(event)) resizeCompactTo(Number(height)); });
    ipcMain.on("chat:drag-start", (event) => { if (fromWindow(event)) beginDrag(); });
    ipcMain.on("chat:drag-move", (event) => { if (fromWindow(event)) stepDrag(); });
    ipcMain.on("chat:drag-end", (event) => { if (fromWindow(event)) endDrag(); });
    ipcMain.on("chat:snap-to-pet", (event) => { if (fromWindow(event)) snapToPet(); });
    ipcMain.on("chat:dismiss", (event) => { if (fromWindow(event)) hide(); });
    ipcMain.on("chat:stream-ready", (event) => { if (fromWindow(event)) streamPatchSupported = true; });
    if (process.platform === "darwin") ipcMain.on("chat:ime-candidates", (event, composing) => {
      if (!fromWindow(event)) return;
      if (composing === true) placeImeCandidate();
      if (composing === false) cancelImeCandidatePlacement();
    });
    ipcMain.on("chat:debug-log", (event, payload) => {
      if (fromWindow(event)) chatDebug("renderer", payload && typeof payload === "object" ? payload : { payload });
    });
  }

  function syncThemeBackground() {
    if (win && !win.isDestroyed() && typeof win.setBackgroundColor === "function") {
      try { win.setBackgroundColor(getChatBackgroundColor()); } catch {}
    }
  }
  if (nativeTheme && typeof nativeTheme.on === "function") {
    nativeTheme.on("updated", syncThemeBackground);
  }

  function ensureWindow(initialMode, { focus = true } = {}) {
    if (win && !win.isDestroyed()) return win;
    const { width, height } = targetSizeForMode(initialMode);
    const { petHitRect, workArea, haloBounds } = resolveAnchorInputs();
    const initialBounds = computeCompanionBounds({
      petHitRect,
      workArea,
      haloBounds,
      panelWidth: width,
      panelHeight: height,
      customOffset,
    });
    const window = new BrowserWindow({
      title: resolveWindowTitle(),
      x: initialBounds.x,
      y: initialBounds.y,
      width: initialBounds.width,
      height: initialBounds.height,
      minWidth: initialMode === "expanded" ? EXPANDED_MIN_WIDTH : COMPACT_WIDTH,
      minHeight: initialMode === "expanded" ? EXPANDED_MIN_HEIGHT : COMPACT_MIN_HEIGHT,
      maxWidth: initialMode === "expanded" ? EXPANDED_MAX_WIDTH : COMPACT_WIDTH,
      maxHeight: initialMode === "expanded" ? EXPANDED_MAX_HEIGHT : COMPACT_MAX_HEIGHT,
      show: false,
      frame: false,
      transparent: false,
      roundedCorners: true,
      hasShadow: true,
      focusable: true,
      resizable: initialMode === "expanded",
      maximizable: false,
      minimizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      backgroundColor: getChatBackgroundColor(),
      ...(process.platform === "darwin" ? { type: "panel", acceptFirstMouse: true } : {}),
      webPreferences: {
        preload: path.join(__dirname, "preload-chat.js"),
        contextIsolation: true, sandbox: true, nodeIntegration: false,
        spellcheck: false,
        backgroundThrottling: false,
      },
    });
    win = window;
    applyCrossSpaceBehavior(window);
    window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    window.webContents.on("will-navigate", event => event.preventDefault());
    window.once("ready-to-show", () => {
      if (win !== window || window.isDestroyed() || panelMode === "collapsed") return;
      applyCrossSpaceBehavior(window);
      applyAnchorBounds(window, panelMode);
      if (focus) {
        if (typeof window.show === "function") window.show();
        focusPanelInput(window);
      } else if (typeof window.showInactive === "function") {
        window.showInactive();
      } else if (typeof window.show === "function") {
        window.show();
      }
      chatDebug("ready-to-show", { focus });
    });
    window.webContents.once("did-finish-load", () => {
      publish();
      showRequestedModelSettings();
      if (focus && win === window && !window.isDestroyed() && panelMode !== "collapsed" && (typeof window.isVisible !== "function" || window.isVisible())) {
        focusPanelInput(window);
      }
    });
    window.on("resize", () => {
      if (win !== window || window.isDestroyed()) return;
      if (programmaticResizeDepth > 0 || panelMode !== "expanded") return;
      if (typeof window.getBounds !== "function") return;
      const b = window.getBounds();
      if (!b || b.width < EXPANDED_MIN_WIDTH || b.height < EXPANDED_MIN_HEIGHT) return;
      if (saveSizeTimer) clearTimeout(saveSizeTimer);
      saveSizeTimer = setTimeout(() => {
        saveSizeTimer = null;
        savePanelState({ expandedWidth: Math.round(b.width), expandedHeight: Math.round(b.height) });
      }, 300);
      if (typeof saveSizeTimer.unref === "function") saveSizeTimer.unref();
    });
    window.on("focus", () => {
      if (win !== window || window.isDestroyed()) return;
      chatDebug("window-focus");
      if (process.platform === "darwin") {
        // AppKit may still be changing first responder within the key event.
        // A stale notification after a click on Workspace must do nothing.
        setImmediate(() => syncPanelInput(window));
        return;
      }
      try {
        if (window.webContents && !window.webContents.isDestroyed() && typeof window.webContents.focus === "function") {
          window.webContents.focus();
        }
      } catch {}
    });
    // Companion panel deliberately stays visible when focus moves to another app.
    window.on("blur", () => {
      if (win !== window || window.isDestroyed()) return;
      cancelImeCandidatePlacement();
      chatDebug("window-blur-kept-visible");
    });
    window.on("close", (event) => {
      if (win === window && !isQuitting()) {
        if (event && typeof event.preventDefault === "function") event.preventDefault();
        hide();
      }
    });
    window.on("closed", () => {
      if (saveSizeTimer) { clearTimeout(saveSizeTimer); saveSizeTimer = null; }
      cancelImeCandidatePlacement();
      endDrag();
      win = null;
      composerFocusRequested = false;
      streamPatchSupported = false;
      panelMode = "collapsed";
      stop();
    });
    void window.loadFile(PAGE).catch(() => { if (!window.isDestroyed()) window.close(); });
    return window;
  }

  function setPanelMode(nextMode, { focus = true } = {}) {
    const mode = ["collapsed", "compact", "expanded"].includes(nextMode) ? nextMode : "compact";
    if (mode === "collapsed") {
      endDrag();
      cancelImeCandidatePlacement();
      panelMode = "collapsed";
      composerFocusRequested = false;
      if (win && !win.isDestroyed() && (typeof win.isVisible !== "function" || win.isVisible())) {
        try { win.hide(); } catch {}
      }
      chatDebug("collapsed");
      if (typeof onLayoutChanged === "function") {
        try { onLayoutChanged(); } catch {}
      }
      publish();
      return;
    }

    const wasCollapsed = panelMode === "collapsed";
    loadPanelState();
    panelMode = mode;
    if (mode === "expanded") hasUnreadReply = false;
    savePanelState({ lastOpenMode: mode });

    if (typeof onBeforeOpen === "function") {
      try { onBeforeOpen(); } catch {}
    }
    const hadWindow = Boolean(win && !win.isDestroyed());
    const targetWin = ensureWindow(mode, { focus });
    if (hadWindow && targetWin && !targetWin.isDestroyed()) {
      if (targetWin.isMinimized?.()) targetWin.restore?.();
      const needsShow = wasCollapsed || !targetWin.isVisible?.();
      if (needsShow) applyCrossSpaceBehavior(targetWin);
      applyAnchorBounds(targetWin, mode);
      if (typeof targetWin.setTitle === "function") targetWin.setTitle(resolveWindowTitle());
      if (needsShow) {
        if (!focus && typeof targetWin.showInactive === "function") targetWin.showInactive();
        else targetWin.show?.();
      }
      if (focus) focusPanelInput(targetWin, { acquireKey: !needsShow });
    }
    publish();
  }

  function open(options = {}) {
    captureExternalFrontApp();
    loadPanelState();
    const requested = options && typeof options === "object" ? options.mode : null;
    const nextMode = ["compact", "expanded"].includes(requested)
      ? requested
      : (panelMode === "collapsed" ? "compact" : panelMode);
    setPanelMode(nextMode, { focus: options?.focus !== false });
  }

  // Left-clicking the pet cleanly toggles between collapsed <-> compact:
  // - When completely collapsed, opens compact mode beside the pet.
  // - When already visible (compact or expanded), collapses back to the pet
  //   without discarding chat history, input draft, or in-flight tasks.
  function toggleFromPet() {
    const isVisible = panelMode !== "collapsed" && (!win || win.isDestroyed() || typeof win.isVisible !== "function" || win.isVisible());
    if (isVisible) {
      setPanelMode("collapsed", { focus: false });
      return "collapsed";
    }
    open({ mode: "compact", focus: true });
    return "compact";
  }

  function syncAutoExpand(enabled) {
    savePanelState({ autoExpandOnReply: Boolean(enabled) });
    publish();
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
    open({ mode: "expanded", focus: true });
    if (!win?.webContents.isLoading()) showRequestedModelSettings();
  }

  return {
    open,
    toggleFromPet,
    hide,
    setPanelMode,
    getPanelMode: () => panelMode,
    getWindow: () => win || null,
    reapplyCrossSpaceBehavior: () => { if (win && !win.isDestroyed()) applyCrossSpaceBehavior(win); },
    syncAnchorPosition,
    syncAutoExpand,
    openModelSettings,
    stop,
    syncLang,
    getLastExternalFrontApp,
    getLastStreamMetrics: () => lastStreamMetrics,
  };
}

module.exports = { createChatWindow };
