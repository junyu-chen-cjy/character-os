"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { atomicWriteJson } = require("./quota-credential-store");
const { ChatError } = require("./chat-provider");
const { createChatMarkdownRenderer } = require("./chat-markdown");
const { applyOrdinaryMacWindowBehavior, revealOrdinaryMacWindow } = require("./mac-window");

const DEFAULT_WIDTH = 1140;
const DEFAULT_HEIGHT = 760;
const MIN_WIDTH = 740;
const MIN_HEIGHT = 500;
const BOUNDS_SAVE_DEBOUNCE_MS = 350;
const READY_TO_SHOW_FALLBACK_MS = 1800;
const FALLBACK_WORK_AREA = { x: 0, y: 0, width: 1440, height: 900 };

const LIGHT_BG = "#fafaf8";
const DARK_BG = "#16171a";

const STUDIO_STATE_DEFAULT = Object.freeze({
  version: 1,
  bounds: null,
  lastSessionId: null,
  sidebarCollapsed: false,
  themePreference: "system",
});

function readJsonSafe(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

function isUsableBounds(b) {
  return Boolean(
    b
    && Number.isFinite(b.x)
    && Number.isFinite(b.y)
    && Number.isFinite(b.width)
    && Number.isFinite(b.height)
    && b.width >= 300
    && b.height >= 300,
  );
}

function clampBoundsToWorkArea(bounds, workArea) {
  const wa = isUsableBounds(workArea) ? workArea : FALLBACK_WORK_AREA;
  const width = Math.round(Math.min(Math.max(bounds.width, MIN_WIDTH), wa.width));
  const height = Math.round(Math.min(Math.max(bounds.height, MIN_HEIGHT), wa.height));
  const minX = wa.x;
  const minY = wa.y;
  const maxX = Math.max(minX, wa.x + wa.width - width);
  const maxY = Math.max(minY, wa.y + wa.height - height);
  return {
    x: Math.round(Math.min(Math.max(bounds.x, minX), maxX)),
    y: Math.round(Math.min(Math.max(bounds.y, minY), maxY)),
    width,
    height,
  };
}

function createChatStudioWindow({
  app,
  BrowserWindow,
  ipcMain,
  nativeTheme,
  screen,
  chatService,
  memoryCore = null,
  memoryConsolidator = null,
  getLang,
  isAppQuitting,
  onBeforeStandardCreate = null,
  onOrdinaryShow = null,
  getNearestWorkArea = null,
  openArchitecture = null,
  openWorkspace = null,
  openSettings = null,
  onThemePreferenceChange = null,
  iconPath = null,
  pagePath = path.join(__dirname, "studio", "studio.html"),
  preloadPath = path.join(__dirname, "preload-chat-studio.js"),
} = {}) {
  if (!chatService) throw new Error("createChatStudioWindow requires chatService");

  const isMac = process.platform === "darwin";
  const isCaseInsensitiveFs = isMac || process.platform === "win32";
  const PAGE_URL = pathToFileURL(pagePath).href;
  const PAGE_URL_LOWER = PAGE_URL.toLowerCase();
  const isQuitting = typeof isAppQuitting === "function" ? isAppQuitting : () => false;

  const studioMarkdown = createChatMarkdownRenderer({ studioCodeChrome: true });
  const renderedCache = new WeakMap();

  let win = null;
  let embeddedView = null;
  let embeddedMode = false;
  let embeddedFullscreen = false;
  let stateLoaded = false;
  let studioState = { ...STUDIO_STATE_DEFAULT };
  let selectedSessionId = null;
  let searchQuery = "";
  let revision = 0;
  let streamPatchSupported = false;
  let saveBoundsTimer = null;
  let readyFallbackTimer = null;
  let pendingShowTimer = null;
  let companionSelectedSinceBoot = false;

  function dataPath(name) {
    return path.join(app.getPath("userData"), "chat", name);
  }

  function loadStudioState() {
    if (stateLoaded) return studioState;
    stateLoaded = true;
    const raw = readJsonSafe(dataPath("studio-state.json"), STUDIO_STATE_DEFAULT);
    const themePref = ["system", "light", "dark"].includes(raw?.themePreference) ? raw.themePreference : "system";
    studioState = {
      version: 1,
      bounds: isUsableBounds(raw?.bounds) ? {
        x: Math.round(raw.bounds.x),
        y: Math.round(raw.bounds.y),
        width: Math.round(raw.bounds.width),
        height: Math.round(raw.bounds.height),
      } : null,
      lastSessionId: typeof raw?.lastSessionId === "string" && raw.lastSessionId ? raw.lastSessionId : null,
      sidebarCollapsed: raw?.sidebarCollapsed === true,
      themePreference: themePref,
    };
    return studioState;
  }

  function saveStudioState(patch = {}) {
    loadStudioState();
    studioState = { ...studioState, ...patch };
    try {
      atomicWriteJson(dataPath("studio-state.json"), studioState);
    } catch {}
    return studioState;
  }

  function resolveLang() {
    try {
      const value = typeof getLang === "function" ? getLang() : "en";
      return typeof value === "string" && value ? value : "en";
    } catch {
      return "en";
    }
  }

  function resolveTitle() {
    const l = resolveLang();
    if (l.startsWith("zh")) return "Character OS · 聊天工作室";
    return "Character OS · Chat Studio";
  }

  function isEffectiveDark() {
    loadStudioState();
    if (studioState.themePreference === "dark") return true;
    if (studioState.themePreference === "light") return false;
    return Boolean(nativeTheme?.shouldUseDarkColors);
  }

  function resolveBackgroundColor() {
    return isEffectiveDark() ? DARK_BG : LIGHT_BG;
  }

  function resolveWorkArea(cx = 0, cy = 0) {
    if (typeof getNearestWorkArea === "function") {
      try {
        const wa = getNearestWorkArea(cx, cy);
        if (isUsableBounds(wa)) return wa;
      } catch {}
    }
    if (screen && typeof screen.getDisplayNearestPoint === "function") {
      try {
        const pt = cx || cy ? { x: cx, y: cy } : (screen.getCursorScreenPoint?.() || { x: 0, y: 0 });
        const display = screen.getDisplayNearestPoint(pt);
        if (isUsableBounds(display?.workArea)) return display.workArea;
      } catch {}
    }
    return FALLBACK_WORK_AREA;
  }

  function computeInitialBounds() {
    loadStudioState();
    if (studioState.bounds) {
      const cx = studioState.bounds.x + studioState.bounds.width / 2;
      const cy = studioState.bounds.y + studioState.bounds.height / 2;
      return clampBoundsToWorkArea(studioState.bounds, resolveWorkArea(cx, cy));
    }
    const wa = resolveWorkArea(0, 0);
    const width = Math.min(DEFAULT_WIDTH, wa.width);
    const height = Math.min(DEFAULT_HEIGHT, wa.height);
    return clampBoundsToWorkArea({
      x: wa.x + (wa.width - width) / 2,
      y: wa.y + (wa.height - height) / 2,
      width,
      height,
    }, wa);
  }

  function captureNormalBounds(targetWin) {
    if (!targetWin || targetWin.isDestroyed?.()) return null;
    try {
      if (targetWin.isFullScreen?.() || targetWin.isMinimized?.()) return null;
      if (typeof targetWin.getNormalBounds === "function") {
        const nb = targetWin.getNormalBounds();
        if (isUsableBounds(nb)) return nb;
      }
      const b = targetWin.getBounds?.();
      return isUsableBounds(b) ? b : null;
    } catch {
      return null;
    }
  }

  function scheduleSaveBounds(targetWin) {
    if (saveBoundsTimer) clearTimeout(saveBoundsTimer);
    saveBoundsTimer = setTimeout(() => {
      saveBoundsTimer = null;
      const b = captureNormalBounds(targetWin);
      if (b) {
        saveStudioState({
          bounds: {
            x: Math.round(b.x),
            y: Math.round(b.y),
            width: Math.round(b.width),
            height: Math.round(b.height),
          },
        });
      }
    }, BOUNDS_SAVE_DEBOUNCE_MS);
    if (typeof saveBoundsTimer.unref === "function") saveBoundsTimer.unref();
  }

  function resolveTargetSessionId() {
    loadStudioState();
    chatService.ensureLoaded();
    if (selectedSessionId && chatService.findSession(selectedSessionId)) {
      return selectedSessionId;
    }
    const serviceSelected = chatService.getSelectedId();
    if (companionSelectedSinceBoot && serviceSelected && chatService.findSession(serviceSelected)) {
      selectedSessionId = serviceSelected;
      return selectedSessionId;
    }
    if (studioState.lastSessionId && chatService.findSession(studioState.lastSessionId)) {
      selectedSessionId = studioState.lastSessionId;
      return selectedSessionId;
    }
    selectedSessionId = serviceSelected || null;
    return selectedSessionId;
  }

  function getActiveWebContents() {
    if (embeddedView && embeddedView.webContents && !embeddedView.webContents.isDestroyed?.()) {
      return embeddedView.webContents;
    }
    if (win && !win.isDestroyed?.() && win.webContents && !win.webContents.isDestroyed?.()) {
      return win.webContents;
    }
    return null;
  }

  function snapshot() {
    loadStudioState();
    const targetId = resolveTargetSessionId();
    const isFullscreen = embeddedView
      ? Boolean(embeddedFullscreen)
      : Boolean(win && !win.isDestroyed?.() && win.isFullScreen?.());
    const snap = chatService.buildStudioSnapshot({
      markdownRenderer: studioMarkdown,
      renderedCache,
      selectedSessionId: targetId,
      searchQuery,
      revision: ++revision,
      themePreference: studioState.themePreference,
      effectiveDark: isEffectiveDark(),
      sidebarCollapsed: studioState.sidebarCollapsed,
      isFullscreen,
    });
    snap.workbenchEmbedded = embeddedMode;
    if (snap.selectedId && snap.session?.messageCount && !snap.session.temporary && snap.selectedId !== studioState.lastSessionId) {
      saveStudioState({ lastSessionId: snap.selectedId });
    }
    selectedSessionId = snap.selectedId;
    return snap;
  }

  function publish() {
    const wc = getActiveWebContents();
    if (!wc) return;
    try {
      wc.send("studio:changed", snapshot());
    } catch {}
  }

  function publishStreamPatch(patch) {
    const wc = getActiveWebContents();
    if (!wc) return;
    const activeTargetId = selectedSessionId || chatService.getSelectedId();
    if (activeTargetId !== patch.sessionId) return;
    if (!streamPatchSupported) {
      publish();
      return;
    }
    const nextRev = ++revision;
    try {
      wc.send("studio:stream", {
        sessionId: patch.sessionId,
        revision: nextRev,
        html: studioMarkdown.render(patch.text || ""),
        text: patch.text || "",
        phase: patch.phase,
        generating: true,
        sentAt: patch.sentAt || Date.now(),
      });
    } catch {}
  }

  chatService.subscribe((event) => {
    if (!event) return;
    if (event.type === "changed") {
      if (
        (event.reason === "session-selected" || event.reason === "session-created" || event.reason === "session-branched" || event.reason === "stream-started")
        && event.sessionId
      ) {
        if (!event.temporary) {
          companionSelectedSinceBoot = true;
          const currentSession = selectedSessionId ? chatService.findSession(selectedSessionId) : null;
          if (!currentSession?.temporary || event.surface === "studio") {
            selectedSessionId = event.sessionId;
            if (!event.draft) saveStudioState({ lastSessionId: event.sessionId });
          }
        } else {
          selectedSessionId = event.sessionId;
        }
      } else if (event.reason === "session-deleted" && event.sessionId === selectedSessionId) {
        selectedSessionId = chatService.getSelectedId();
      }
      publish();
      return;
    }
    if (event.type === "stream" && event.patch) {
      publishStreamPatch(event.patch);
    }
  });

  function syncThemeBackground() {
    if (win && !win.isDestroyed?.() && typeof win.setBackgroundColor === "function") {
      try { win.setBackgroundColor(resolveBackgroundColor()); } catch {}
    }
    publish();
  }
  if (nativeTheme && typeof nativeTheme.on === "function") {
    nativeTheme.on("updated", syncThemeBackground);
  }

  function isValidSender(event) {
    const wc = getActiveWebContents();
    if (!wc || event?.sender !== wc) return false;
    const frame = event?.senderFrame;
    const frameUrl = frame && typeof frame.url === "string" ? frame.url : "";
    const cleanUrl = frameUrl.split(/[?#]/)[0];
    const urlOk = cleanUrl === PAGE_URL || (isCaseInsensitiveFs && cleanUrl.toLowerCase() === PAGE_URL_LOWER);
    return Boolean(frame && !frame.parent && urlOk);
  }

  function handle(channel, action) {
    ipcMain.handle(`studio:${channel}`, (event, payload) => {
      if (!isValidSender(event)) {
        return { error: "Chat Studio window is unavailable." };
      }
      try {
        chatService.ensureLoaded();
        const maybePromise = action(payload);
        if (maybePromise && typeof maybePromise.then === "function") {
          return maybePromise.then(
            (data) => ({ state: snapshot(), data }),
            (error) => ({ error: error instanceof ChatError ? error.message : (error?.message || "Studio action failed.") }),
          );
        }
        return channel === "preview-model" ? { data: maybePromise } : { state: snapshot(), data: maybePromise };
      } catch (error) {
        return { error: error instanceof ChatError ? error.message : (error?.message || "Studio action failed.") };
      }
    });
  }

  handle("get", () => {});
  handle("select-session", (id) => {
    const session = chatService.select(id);
    selectedSessionId = session.id;
    if (!session.temporary && session.messages.length) saveStudioState({ lastSessionId: session.id });
    return { id: session.id };
  });
  handle("create-session", (opts) => {
    const temporary = opts?.temporary === true;
    const session = chatService.create({
      temporary,
      memoryDisabled: opts?.memoryDisabled === true,
      currentSessionId: selectedSessionId,
    });
    selectedSessionId = session.id;
    if (!session.temporary && session.messages.length) saveStudioState({ lastSessionId: session.id });
    return { id: session.id, temporary: Boolean(session.temporary) };
  });
  handle("rename-session", (payload) => chatService.renameSession(payload));
  handle("pin-session", (payload) => chatService.pinSession(payload));
  handle("archive-session", (payload) => {
    chatService.archiveSession(payload);
    if (payload?.archived && payload?.id === selectedSessionId) {
      selectedSessionId = chatService.getSelectedId();
    }
  });
  handle("delete-session", (payload) => {
    chatService.deleteSession(payload);
    if (payload?.id === selectedSessionId) {
      selectedSessionId = chatService.getSelectedId();
    }
  });
  handle("branch-session", (payload) => {
    const branched = chatService.branchSession({
      sessionId: payload?.sessionId || selectedSessionId,
      upToMessageId: payload?.upToMessageId || null,
    });
    selectedSessionId = branched.id;
    if (!branched.temporary) saveStudioState({ lastSessionId: branched.id });
    return { id: branched.id };
  });
  handle("search", (query) => {
    searchQuery = typeof query === "string" ? query.trim().slice(0, 160) : "";
  });
  handle("send", (payload) => {
    const text = typeof payload === "string" ? payload : payload?.text;
    if (payload?.sessionId && payload.sessionId !== selectedSessionId) {
      throw new ChatError(/^zh/i.test(getLang?.() || "") ? "当前聊天已改变，请回到原对话再发送。" : "The selected chat changed. Return to the original conversation to send.");
    }
    const current = selectedSessionId ? chatService.findSession(selectedSessionId) : null;
    const session = chatService.send(text, {
      sessionId: selectedSessionId || chatService.getSelectedId(),
      temporary: Boolean(current?.temporary || payload?.temporary),
      effort: payload?.effort,
      surface: "studio",
    });
    selectedSessionId = session.id;
    if (!session.temporary) saveStudioState({ lastSessionId: session.id });
    return { sessionId: session.id };
  });
  handle("edit-message", (payload) => {
    const session = chatService.editUserMessage({
      sessionId: payload?.sessionId || selectedSessionId,
      messageId: payload?.messageId,
      text: payload?.text,
      surface: "studio",
    });
    selectedSessionId = session.id;
    return { sessionId: session.id };
  });
  handle("regenerate", (payload) => {
    const session = chatService.regenerate({
      sessionId: payload?.sessionId || selectedSessionId,
      messageId: payload?.messageId || null,
      mode: "regenerate",
      allowReadOnlyTools: false,
      surface: "studio",
    });
    selectedSessionId = session.id;
    return { sessionId: session.id };
  });
  handle("retry", (payload) => {
    const session = chatService.regenerate({
      sessionId: payload?.sessionId || selectedSessionId,
      messageId: payload?.messageId || null,
      mode: "retry",
      allowReadOnlyTools: true,
      surface: "studio",
    });
    selectedSessionId = session.id;
    return { sessionId: session.id };
  });
  handle("stop", (payload) => chatService.stop({ sessionId: payload?.sessionId || undefined }));
  handle("set-session-memory", (payload) => {
    const enabled = typeof payload === "boolean" ? payload : payload?.enabled !== false;
    const targetId = (typeof payload === "object" && payload?.sessionId) || selectedSessionId;
    chatService.setSessionMemory(enabled, { sessionId: targetId });
  });
  handle("select-model", (payload) => chatService.selectModel(payload?.id || payload, payload?.sessionId || selectedSessionId || undefined));
  handle("set-effort", (payload) => chatService.setModelEffort({ ...payload, sessionId: payload?.sessionId || selectedSessionId || undefined }));
  handle("save-model", (model) => chatService.saveModel(model));
  handle("delete-model", (payload) => chatService.deleteModel(payload));
  handle("default-model", (id) => chatService.setDefaultModel(id));
  handle("preview-model", (input) => chatService.previewModel(input));
  handle("list-models", (input) => chatService.listModels(input));
  handle("test-model", (input) => chatService.testModel(input));
  handle("confirm-tool", (payload) => chatService.confirmTool(payload, { surface: "studio", sessionId: selectedSessionId }));
  handle("open-file", (payload) => chatService.openFileFromUi(payload));
  handle("open-task-session", (payload) => chatService.openTaskSessionFromUi(payload, selectedSessionId));
  handle("open-link", (url) => chatService.openLink(url));
  handle("set-ui-prefs", (payload) => {
    const patch = {};
    if (typeof payload?.sidebarCollapsed === "boolean") {
      patch.sidebarCollapsed = payload.sidebarCollapsed;
    }
    if (["system", "light", "dark"].includes(payload?.themePreference)) {
      patch.themePreference = payload.themePreference;
    }
    saveStudioState(patch);
    if (patch.themePreference) {
      syncThemeBackground();
      onThemePreferenceChange?.(patch.themePreference);
    }
  });

  // Memory management endpoints (reusing Memory v1 Core directly, never touching SQLite in UI)
  handle("memory-list", (payload = {}) => {
    if (!memoryCore) return { status: "error", error: "Memory core unavailable." };
    return memoryCore.listMemories({
      layer: typeof payload.layer === "string" ? payload.layer : "all",
      category: typeof payload.category === "string" ? payload.category : "",
      pinned: typeof payload.pinned === "boolean" ? payload.pinned : null,
      status: typeof payload.status === "string" ? payload.status : "active",
      search: typeof payload.search === "string" ? payload.search : "",
      limit: Number(payload.limit) || 60,
      offset: Number(payload.offset) || 0,
      isRemoteEndpoint: false,
    });
  });
  handle("memory-search", async (payload = {}) => {
    if (!memoryCore) return { status: "error", error: "Memory core unavailable." };
    return memoryCore.searchMemories({
      query: typeof payload.query === "string" ? payload.query : "",
      layer: typeof payload.layer === "string" ? payload.layer : "all",
      category: typeof payload.category === "string" ? payload.category : "",
      includeArchived: payload.includeArchived === true,
      limit: Number(payload.limit) || 24,
      touchAccess: false,
      isRemoteEndpoint: false,
    });
  });
  handle("memory-get", (payload = {}) => {
    if (!memoryCore) return { status: "error", error: "Memory core unavailable." };
    return memoryCore.getMemory(String(payload.id || ""), { includeRevisions: true, isRemoteEndpoint: false });
  });
  handle("memory-create", (payload = {}) => {
    if (!memoryCore) return { status: "error", error: "Memory core unavailable." };
    return memoryCore.remember({
      content: typeof payload.content === "string" ? payload.content : "",
      layer: payload.layer === "shallow" ? "shallow" : "deep",
      category: typeof payload.category === "string" ? payload.category : "preference",
      projectName: typeof payload.projectName === "string" ? payload.projectName : "",
      pinned: payload.pinned === true,
      allowRemote: payload.allowRemote !== false,
      userExplicit: true,
      sourceType: "user_explicit",
    });
  });
  handle("memory-update", (payload = {}) => {
    if (!memoryCore) return { status: "error", error: "Memory core unavailable." };
    return memoryCore.updateMemory(
      String(payload.id || ""),
      {
        content: payload.content,
        layer: payload.layer,
        category: payload.category,
        pinned: payload.pinned,
        allowRemote: payload.allowRemote,
        status: payload.status,
      },
      { sourceType: "user_explicit", userExplicit: true, reason: "studio_ui_edit" },
    );
  });
  handle("memory-delete", (payload = {}) => {
    if (!memoryCore) return { status: "error", error: "Memory core unavailable." };
    return memoryCore.forgetMemory({
      id: String(payload.id || ""),
      reason: "studio_ui_delete",
    });
  });
  handle("memory-consolidate", () => {
    if (!memoryConsolidator || typeof memoryConsolidator.runConsolidation !== "function") {
      return { status: "error", error: "Consolidator unavailable." };
    }
    return memoryConsolidator.runConsolidation({ force: true });
  });
  handle("open-architecture", () => {
    openArchitecture?.();
    return { status: "ok" };
  });
  handle("open-workspace", (payload = {}) => {
    openWorkspace?.(payload && typeof payload === "object" ? payload : {});
    return { status: "ok" };
  });
  handle("open-settings", (payload = {}) => {
    openSettings?.(payload && typeof payload === "object" ? payload : {});
    return { status: "ok" };
  });

  if (ipcMain && typeof ipcMain.on === "function") {
    ipcMain.on("studio:stream-ready", (event) => {
      const wc = getActiveWebContents();
      if (wc && event.sender === wc) {
        streamPatchSupported = true;
      }
    });
  }

  function showAndFocusStudioWindow(targetWin) {
    if (!targetWin || targetWin.isDestroyed?.()) return;
    if (!isMac && targetWin.isMinimized?.() && typeof targetWin.restore === "function") {
      targetWin.restore();
    }
    if (isMac) {
      if (pendingShowTimer) { clearTimeout(pendingShowTimer); pendingShowTimer = null; }
      applyOrdinaryMacWindowBehavior(targetWin);
      const promoted = onOrdinaryShow?.(targetWin);
      const settleMs = promoted && typeof promoted === "object" && Number.isFinite(promoted.settleMs) && promoted.settleMs > 0
        ? promoted.settleMs
        : 0;
      const runShow = () => {
        if (targetWin !== win || targetWin.isDestroyed?.()) return;
        applyOrdinaryMacWindowBehavior(targetWin);
        revealOrdinaryMacWindow(targetWin);
        try { targetWin.webContents?.send?.("studio:focus-input"); } catch {}
      };
      if (settleMs > 0) {
        pendingShowTimer = setTimeout(() => {
          pendingShowTimer = null;
          runShow();
        }, settleMs);
        if (typeof pendingShowTimer.unref === "function") pendingShowTimer.unref();
      } else {
        runShow();
      }
      return;
    }
    targetWin.show?.();
    targetWin.moveTop?.();
    targetWin.focus?.();
    try { targetWin.webContents?.send?.("studio:focus-input"); } catch {}
  }

  function applyRequestedSessionOptions(options = {}) {
    loadStudioState();
    chatService.ensureLoaded();
    if (options && typeof options.sessionId === "string" && chatService.findSession(options.sessionId)) {
      selectedSessionId = options.sessionId;
      const sess = chatService.findSession(options.sessionId);
      if (sess && !sess.temporary) {
        chatService.select(sess.id);
        if (sess.messages.length) saveStudioState({ lastSessionId: sess.id });
      }
    } else if (!selectedSessionId) {
      const targetId = resolveTargetSessionId();
      if (targetId) {
        const sess = chatService.findSession(targetId);
        if (sess && !sess.temporary && chatService.getSelectedId() !== sess.id) {
          try { chatService.select(sess.id); } catch {}
        }
      }
    }
  }

  function ensureEmbeddedView({ WebContentsView } = {}) {
    if (embeddedView && embeddedView.webContents && !embeddedView.webContents.isDestroyed?.()) {
      return embeddedView;
    }
    if (!WebContentsView) return null;
    applyRequestedSessionOptions({});
    embeddedMode = true;
    streamPatchSupported = false;
    const view = new WebContentsView({
      webPreferences: {
        preload: preloadPath,
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        spellcheck: false,
        backgroundThrottling: false,
      },
    });
    embeddedView = view;
    view.webContents.setWindowOpenHandler?.(() => ({ action: "deny" }));
    view.webContents.on?.("will-navigate", (event) => event.preventDefault());
    view.webContents.once?.("did-finish-load", () => {
      if (embeddedView !== view || view.webContents.isDestroyed?.()) return;
      try { view.webContents.send("studio:workbench-mode", { embedded: embeddedMode }); } catch {}
      publish();
      try { view.webContents.send("studio:focus-input"); } catch {}
    });
    void view.webContents.loadFile(pagePath, { query: { workbench: "embedded" } });
    return view;
  }

  function activateModule(options = {}) {
    embeddedMode = options.embedded !== false;
    applyRequestedSessionOptions(options);
    const wc = getActiveWebContents();
    if (!wc) return;
    try { wc.send("studio:workbench-mode", { embedded: embeddedMode }); } catch {}
    publish();
    if (options?.openMemory) {
      try { wc.send("studio:open-memory"); } catch {}
    }
    try { wc.send("studio:focus-input"); } catch {}
  }

  function setThemePreference(pref, { silentWorkbenchSync = false } = {}) {
    if (!["system", "light", "dark"].includes(pref)) return;
    loadStudioState();
    if (studioState.themePreference === pref) {
      publish();
      return;
    }
    saveStudioState({ themePreference: pref });
    syncThemeBackground();
    if (!silentWorkbenchSync) {
      onThemePreferenceChange?.(pref);
    }
  }

  function syncEnvironment(env = {}) {
    loadStudioState();
    if (typeof env.embedded === "boolean") embeddedMode = env.embedded;
    if (typeof env.isFullscreen === "boolean") embeddedFullscreen = env.isFullscreen;
    if (["system", "light", "dark"].includes(env.themePreference) && studioState.themePreference !== env.themePreference) {
      saveStudioState({ themePreference: env.themePreference });
    }
    const wc = getActiveWebContents();
    if (wc) {
      try { wc.send("studio:workbench-mode", { embedded: embeddedMode }); } catch {}
    }
    publish();
  }

  function open(options = {}) {
    applyRequestedSessionOptions(options);

    if (win && !win.isDestroyed?.()) {
      publish();
      showAndFocusStudioWindow(win);
      if (options?.openMemory) {
        try { win.webContents.send("studio:open-memory"); } catch {}
      }
      return win;
    }

    const bounds = computeInitialBounds();
    if (isMac && typeof onBeforeStandardCreate === "function") {
      onBeforeStandardCreate();
    }

    const windowOpts = {
      ...bounds,
      minWidth: MIN_WIDTH,
      minHeight: MIN_HEIGHT,
      title: resolveTitle(),
      show: false,
      frame: true,
      transparent: false,
      resizable: true,
      minimizable: true,
      maximizable: true,
      fullscreenable: true,
      skipTaskbar: false,
      alwaysOnTop: false,
      backgroundColor: resolveBackgroundColor(),
      ...(isMac
        ? {
          titleBarStyle: "hiddenInset",
          trafficLightPosition: { x: 16, y: 15 },
        }
        : {}),
      ...(iconPath ? { icon: iconPath } : {}),
      webPreferences: {
        preload: preloadPath,
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        spellcheck: false,
        backgroundThrottling: false,
      },
    };

    const created = new BrowserWindow(windowOpts);
    win = created;
    streamPatchSupported = false;
    if (isMac) applyOrdinaryMacWindowBehavior(created);

    created.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    created.webContents.on("will-navigate", (event) => event.preventDefault());

    let shownOnce = false;
    const revealOnce = () => {
      if (shownOnce || created !== win || created.isDestroyed?.()) return;
      shownOnce = true;
      if (readyFallbackTimer) { clearTimeout(readyFallbackTimer); readyFallbackTimer = null; }
      showAndFocusStudioWindow(created);
    };

    created.once("ready-to-show", revealOnce);
    readyFallbackTimer = setTimeout(revealOnce, READY_TO_SHOW_FALLBACK_MS);
    if (typeof readyFallbackTimer.unref === "function") readyFallbackTimer.unref();

    created.webContents.once("did-finish-load", () => {
      if (created !== win || created.isDestroyed?.()) return;
      publish();
      revealOnce();
      if (options?.openMemory) {
        try { created.webContents.send("studio:open-memory"); } catch {}
      }
      try { created.webContents.send("studio:focus-input"); } catch {}
    });

    created.on("resize", () => {
      if (created === win && !created.isDestroyed?.()) scheduleSaveBounds(created);
    });
    created.on("move", () => {
      if (created === win && !created.isDestroyed?.()) scheduleSaveBounds(created);
    });
    created.on("enter-full-screen", () => {
      if (created === win && !created.isDestroyed?.()) publish();
    });
    created.on("leave-full-screen", () => {
      if (created === win && !created.isDestroyed?.()) publish();
    });
    created.on("close", () => {
      if (created !== win) return;
      const b = captureNormalBounds(created);
      if (b) {
        saveStudioState({
          bounds: {
            x: Math.round(b.x),
            y: Math.round(b.y),
            width: Math.round(b.width),
            height: Math.round(b.height),
          },
        });
      }
    });
    created.on("closed", () => {
      if (saveBoundsTimer) { clearTimeout(saveBoundsTimer); saveBoundsTimer = null; }
      if (readyFallbackTimer) { clearTimeout(readyFallbackTimer); readyFallbackTimer = null; }
      if (pendingShowTimer) { clearTimeout(pendingShowTimer); pendingShowTimer = null; }
      if (win === created) {
        win = null;
        streamPatchSupported = false;
      }
      if (isQuitting()) {
        chatService.stop();
      }
    });

    void created.loadFile(pagePath).catch(() => {
      if (!created.isDestroyed?.()) created.close?.();
    });
    return created;
  }

  function syncLang() {
    if (win && !win.isDestroyed?.() && typeof win.setTitle === "function") {
      try { win.setTitle(resolveTitle()); } catch {}
    }
    publish();
  }

  return {
    open,
    getWindow: () => win || null,
    getWebContents: getActiveWebContents,
    ensureEmbeddedView,
    getEmbeddedView: () => embeddedView || null,
    activateModule,
    setThemePreference,
    syncEnvironment,
    syncLang,
    getSelectedSessionId: () => selectedSessionId,
  };
}

module.exports = { createChatStudioWindow };
