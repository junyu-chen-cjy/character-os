"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const MarkdownIt = require("markdown-it");
const { atomicWriteJson } = require("./quota-credential-store");
const { ChatError } = require("./chat-provider");
const { createChatService } = require("./chat-service");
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
const PANEL_STATE_DEFAULT = {
  lastOpenMode: "compact",
  autoExpandOnReply: true,
  expandedWidth: EXPANDED_DEFAULT_WIDTH,
  expandedHeight: EXPANDED_DEFAULT_HEIGHT,
};
const LIGHT_BG = "#fafaf8";
const DARK_BG = "#1b1c20";
const markdown = new MarkdownIt({ html: false, linkify: true }).disable("image");

function readJsonSafe(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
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
  chatService: externalChatService = null,
  onOpenStudio = null,
  onBeforeOpen,
  getAnchorContext,
  onLayoutChanged,
  getAutoExpandOnSend,
  setAutoExpandOnSend,
  debugEnabled = process.env.CLAWD_CHAT_DEBUG === "1",
}) {
  const isQuitting = typeof isAppQuitting === "function" ? isAppQuitting : () => false;
  let win;
  let historyQuery = "";
  let revision = 0;
  let streamPatchSupported = false;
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
  const isCaseInsensitiveFs = process.platform === "darwin" || process.platform === "win32";
  const PAGE_URL_LOWER = PAGE_URL.toLowerCase();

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

  const chatService = externalChatService || createChatService({
    app,
    safeStorage,
    shell,
    getLang,
    toolsRegistry,
    telemetry,
    memoryCore,
    memoryExtractor,
    getWorkingContext,
    debugLog: chatDebug,
  });

  function getChatBackgroundColor() {
    return nativeTheme?.shouldUseDarkColors ? DARK_BG : LIGHT_BG;
  }

  function dataPath(name) {
    return path.join(app.getPath("userData"), "chat", name);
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
    if (l === "zh" || l === "zh-TW") return "Character OS · 指令";
    if (l === "ja") return "Character OS · コマンド";
    if (l === "ko") return "Character OS · 명령";
    return "Character OS · Command";
  }

  function snapshot() {
    loadPanelState();
    return {
      ...chatService.buildCompanionSnapshot({
        markdownRenderer: markdown,
        renderedCache: rendered,
        historyQuery,
        panelMode,
        autoExpandOnReply: isAutoExpandEnabled(),
        hasUnreadReply,
        revision: ++revision,
      }),
      studioAvailable: typeof onOpenStudio === "function",
    };
  }

  function publish() {
    if (win && !win.isDestroyed()) {
      try {
        win.webContents.send("chat:changed", snapshot());
      } catch {}
    }
  }

  function publishStreamPatch(patch) {
    if (!win || win.isDestroyed()) return;
    let selectedId = null;
    try { selectedId = chatService.getSelectedId(); } catch { return; }
    if (selectedId !== patch.sessionId) return;
    if (!streamPatchSupported) {
      publish();
      return;
    }
    const nextRev = ++revision;
    try {
      win.webContents.send("chat:stream", {
        sessionId: patch.sessionId,
        revision: nextRev,
        html: markdown.render(patch.text || ""),
        phase: patch.phase,
        generating: true,
        sentAt: patch.sentAt || Date.now(),
      });
    } catch {}
  }

  chatService.subscribe((event) => {
    if (!event) return;
    if (event.type === "send-started" && event.surface === "companion") {
      if (panelMode === "compact" && isAutoExpandEnabled()) {
        setPanelMode("expanded", { focus: true });
      }
      return;
    }
    if (event.type === "first-delta-meta") {
      if (panelMode === "compact") {
        if (event.surface === "companion" && isAutoExpandEnabled()) {
          setPanelMode("expanded", { focus: false });
        } else {
          hasUnreadReply = true;
        }
      }
      return;
    }
    if (event.type === "changed") {
      if (event.reason === "step-updated") {
        // Only auto-open/expand the floating companion panel for tool activity
        // initiated from the companion panel itself (or when already visible),
        // never intruding on top of desktop when the user is working in Studio.
        if (event.needsConfirm && panelMode !== "expanded" && (event.surface === "companion" || panelMode !== "collapsed")) {
          setPanelMode("expanded", { focus: false });
          return;
        }
        if (panelMode === "compact" && event.stepsCount > 0) {
          if (event.surface === "companion" && isAutoExpandEnabled()) {
            setPanelMode("expanded", { focus: false });
            return;
          }
          hasUnreadReply = true;
        }
      }
      publish();
      return;
    }
    if (event.type === "stream" && event.patch) {
      publishStreamPatch(event.patch);
    }
  });

  function stop() {
    chatService.stop();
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
        chatService.ensureLoaded();
        const maybePromise = action(value);
        if (maybePromise && typeof maybePromise.then === "function") {
          return maybePromise.then(
            (data) => ({ state: snapshot(), data }),
            (error) => ({ error: error instanceof ChatError ? error.message : "The chat action failed." }),
          );
        }
        return channel === "preview-model" ? { data: maybePromise } : { state: snapshot() };
      } catch (error) {
        return { error: error instanceof ChatError ? error.message : "The chat action failed." };
      }
    });
  }

  handle("get", () => {});
  handle("select", (id) => chatService.select(id));
  handle("create", () => chatService.create({ temporary: false }));
  handle("send", (text) => chatService.send(text, { surface: "companion" }));
  handle("regenerate", (id) => {
    if (id !== chatService.getSelectedId()) throw new ChatError("The active chat changed.");
    chatService.regenerate({ sessionId: id, allowReadOnlyTools: false, surface: "companion" });
  });
  handle("rename", (payload) => chatService.renameSession(payload));
  handle("delete", (payload) => chatService.deleteSession(payload));
  handle("search", (query) => {
    historyQuery = typeof query === "string" ? query.trim().slice(0, 120).toLowerCase() : "";
  });
  handle("stop", () => chatService.stop());
  handle("save-model", (model) => chatService.saveModel(model));
  handle("select-model", (payload) => chatService.selectModel(payload?.id || payload, payload?.sessionId));
  handle("set-effort", (payload) => chatService.setModelEffort(payload));
  handle("default-model", (id) => chatService.setDefaultModel(id));
  handle("test-model", (input) => chatService.testModel(input));
  handle("delete-model", (payload) => chatService.deleteModel(payload));
  handle("preview-model", input => chatService.previewModel(input));
  handle("list-models", (input) => chatService.listModels(input));
  handle("open-link", (url) => chatService.openLink(url));
  handle("confirm-tool", (payload) => chatService.confirmTool(payload, { surface: "companion", sessionId: chatService.getSelectedId() }));
  handle("open-file", (payload) => chatService.openFileFromUi(payload));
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
    chatService.setSessionMemory(Boolean(enabled));
  });
  handle("open-studio", () => {
    if (typeof onOpenStudio === "function") {
      const selectedId = chatService.getSelectedId();
      onOpenStudio({ sessionId: selectedId || null });
    }
  });

  function fromWindow(event) {
    return Boolean(win && !win.isDestroyed() && event.sender === win.webContents);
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
    window.webContents.on("will-navigate", (event) => event.preventDefault());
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
        setImmediate(() => syncPanelInput(window));
        return;
      }
      try {
        if (window.webContents && !window.webContents.isDestroyed() && typeof window.webContents.focus === "function") {
          window.webContents.focus();
        }
      } catch {}
    });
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
      if (!externalChatService) stop();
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
    getService: () => chatService,
    reapplyCrossSpaceBehavior: () => { if (win && !win.isDestroyed()) applyCrossSpaceBehavior(win); },
    syncAnchorPosition,
    syncAutoExpand,
    openModelSettings,
    stop,
    syncLang,
    getLastExternalFrontApp,
    getLastStreamMetrics: () => chatService.getLastStreamMetrics(),
  };
}

module.exports = { createChatWindow };
