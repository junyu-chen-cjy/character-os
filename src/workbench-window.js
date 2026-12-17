"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const {
  applyOrdinaryMacWindowBehavior,
  revealOrdinaryMacWindow,
} = require("./mac-window");

const RAIL_WIDTH = 76;
const DEFAULT_WIDTH = 1360;
const DEFAULT_HEIGHT = 860;
const MIN_WIDTH = 940;
const MIN_HEIGHT = 620;
const POPOUT_DEFAULT_WIDTH = 1160;
const POPOUT_DEFAULT_HEIGHT = 780;
const POPOUT_MIN_WIDTH = 760;
const POPOUT_MIN_HEIGHT = 540;

const VALID_MODULES = ["chat", "workspace", "architecture", "memory", "settings"];
const WORKSPACE_SUBVIEWS = new Set(["overview", "sessions", "projects", "quotas", "telemetry"]);
const SHELL_HTML_PATH = path.join(__dirname, "shell", "shell.html");
const SHELL_PAGE_URL = pathToFileURL(SHELL_HTML_PATH).href;

const MODULE_TITLES = {
  zh: {
    app: "Character OS",
    chat: "聊天 · Character OS",
    workspace: "工作区 · Character OS",
    architecture: "架构 · Character OS",
    memory: "记忆 · Character OS",
    settings: "设置 · Character OS",
  },
  en: {
    app: "Character OS",
    chat: "Chat · Character OS",
    workspace: "Workspace · Character OS",
    architecture: "Architecture · Character OS",
    memory: "Memory · Character OS",
    settings: "Settings · Character OS",
  },
};

function normalizeModule(id, fallback = "workspace") {
  return VALID_MODULES.includes(id) ? id : fallback;
}

function normalizeThemePreference(pref) {
  return pref === "light" || pref === "dark" || pref === "system" ? pref : "system";
}

function normalizeLangCode(raw) {
  const s = String(raw || "en").trim();
  if (s.toLowerCase().startsWith("zh")) return s === "zh-TW" ? "zh-TW" : "zh";
  return s || "en";
}

function isZhLang(raw) {
  return String(raw || "").toLowerCase().startsWith("zh");
}

function isLive(target) {
  if (!target) return false;
  try {
    return typeof target.isDestroyed !== "function" || !target.isDestroyed();
  } catch {
    return false;
  }
}

function clampBounds(bounds, workArea, minW, minH) {
  if (!workArea || !Number.isFinite(workArea.width) || !Number.isFinite(workArea.height)) {
    return bounds;
  }
  const width = Math.min(Math.max(bounds.width || DEFAULT_WIDTH, minW), workArea.width);
  const height = Math.min(Math.max(bounds.height || DEFAULT_HEIGHT, minH), workArea.height);
  const maxX = workArea.x + workArea.width - width;
  const maxY = workArea.y + workArea.height - height;
  const x = Math.max(workArea.x, Math.min(Number.isFinite(bounds.x) ? bounds.x : workArea.x, maxX));
  const y = Math.max(workArea.y, Math.min(Number.isFinite(bounds.y) ? bounds.y : workArea.y, maxY));
  return {
    x: Math.round(x),
    y: Math.round(y),
    width: Math.round(width),
    height: Math.round(height),
  };
}

function createWorkbenchWindow(options = {}) {
  const {
    app,
    electron = require("electron"),
    ipcMain,
    nativeTheme,
    screen,
    platform = process.platform,
    getLang = () => "en",
    setLang = () => {},
    isAppQuitting = () => false,
    onBeforeStandardCreate = null,
    onOrdinaryShow = null,
    getNearestWorkArea = null,
    iconPath = null,
    providers = {},
  } = options;

  const BaseWindow = options.BaseWindow || electron.BaseWindow;
  const WebContentsView = options.WebContentsView || electron.WebContentsView;
  const isMac = platform === "darwin";

  const statePath = path.join(app.getPath("userData"), "workbench-state.json");
  let persisted = loadPersistedState();

  let activeModule = normalizeModule(persisted.activeModule, "architecture");
  let lastWorkspaceSubView = WORKSPACE_SUBVIEWS.has(persisted.lastWorkspaceSubView)
    ? persisted.lastWorkspaceSubView
    : (WORKSPACE_SUBVIEWS.has(options.getWorkspaceView?.()) ? options.getWorkspaceView() : "overview");
  let themePreference = normalizeThemePreference(persisted.themePreference);

  let workbenchWin = null;
  let shellView = null;
  let saveTimer = null;
  const pendingShows = new WeakMap();

  const poppedOutByGroup = new Map();
  let currentAttachedView = null;

  function groupForModule(moduleId) {
    return moduleId === "workspace" ? "dashboard" : moduleId;
  }

  function providerForModule(moduleId) {
    return providers[groupForModule(moduleId)] || null;
  }

  function loadPersistedState() {
    try {
      const raw = JSON.parse(fs.readFileSync(statePath, "utf8"));
      if (raw && typeof raw === "object") return raw;
    } catch {}
    // Seed initial theme preference from existing chat-studio state if present so upgrades preserve choice.
    try {
      const legacyStudio = JSON.parse(fs.readFileSync(path.join(app.getPath("userData"), "chat", "studio-state.json"), "utf8"));
      if (legacyStudio && typeof legacyStudio.themePreference === "string") {
        return { themePreference: normalizeThemePreference(legacyStudio.themePreference) };
      }
    } catch {}
    return {};
  }

  function writePersistedStateNow() {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    try {
      if (isLive(workbenchWin)) {
        const maximized = typeof workbenchWin.isMaximized === "function" && workbenchWin.isMaximized();
        const fullscreen = typeof workbenchWin.isFullScreen === "function" && workbenchWin.isFullScreen();
        if (!maximized && !fullscreen && typeof workbenchWin.getBounds === "function") {
          persisted.bounds = workbenchWin.getBounds();
        }
      }
      persisted.activeModule = activeModule;
      persisted.lastWorkspaceSubView = lastWorkspaceSubView;
      persisted.themePreference = themePreference;
      fs.mkdirSync(path.dirname(statePath), { recursive: true });
      const tmp = `${statePath}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(persisted, null, 2), "utf8");
      fs.renameSync(tmp, statePath);
    } catch {}
  }

  function schedulePersist() {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(writePersistedStateNow, 220);
    if (typeof saveTimer.unref === "function") saveTimer.unref();
  }

  function applyNativeThemeSource(pref) {
    if (!nativeTheme) return;
    try {
      if (nativeTheme.themeSource !== pref) nativeTheme.themeSource = pref;
    } catch {}
  }

  function effectiveTheme() {
    if (themePreference === "light") return "light";
    if (themePreference === "dark") return "dark";
    return nativeTheme?.shouldUseDarkColors ? "dark" : "light";
  }

  function bgColor() {
    return effectiveTheme() === "dark" ? "#0e0f12" : "#f4f4f1";
  }

  function resolveWorkArea(bounds) {
    const cx = Number.isFinite(bounds?.x) ? bounds.x + (bounds.width || DEFAULT_WIDTH) / 2 : 0;
    const cy = Number.isFinite(bounds?.y) ? bounds.y + (bounds.height || DEFAULT_HEIGHT) / 2 : 0;
    let wa = typeof getNearestWorkArea === "function" ? getNearestWorkArea(cx, cy) : null;
    if (!wa && screen?.getPrimaryDisplay) {
      try { wa = screen.getPrimaryDisplay()?.workArea || null; } catch {}
    }
    return wa;
  }

  function computeMainBounds() {
    const saved = persisted.bounds;
    const wa = resolveWorkArea(saved);
    if (saved && Number.isFinite(saved.width) && Number.isFinite(saved.height)) {
      return clampBounds(saved, wa, MIN_WIDTH, MIN_HEIGHT);
    }
    if (wa) {
      const width = Math.min(DEFAULT_WIDTH, wa.width);
      const height = Math.min(DEFAULT_HEIGHT, wa.height);
      return {
        x: Math.round(wa.x + (wa.width - width) / 2),
        y: Math.round(wa.y + (wa.height - height) / 2),
        width,
        height,
      };
    }
    return { x: 100, y: 70, width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT };
  }

  function computePopoutBounds(moduleId) {
    const savedMap = persisted.popoutBounds && typeof persisted.popoutBounds === "object"
      ? persisted.popoutBounds
      : {};
    const saved = savedMap[moduleId];
    const base = isLive(workbenchWin) && typeof workbenchWin.getBounds === "function"
      ? workbenchWin.getBounds()
      : saved;
    const wa = resolveWorkArea(saved || base);
    if (saved && Number.isFinite(saved.width) && Number.isFinite(saved.height)) {
      return clampBounds(saved, wa, POPOUT_MIN_WIDTH, POPOUT_MIN_HEIGHT);
    }
    const offset = 36;
    const seed = base
      ? {
          x: base.x + offset,
          y: base.y + offset,
          width: POPOUT_DEFAULT_WIDTH,
          height: POPOUT_DEFAULT_HEIGHT,
        }
      : { x: 140, y: 100, width: POPOUT_DEFAULT_WIDTH, height: POPOUT_DEFAULT_HEIGHT };
    return clampBounds(seed, wa, POPOUT_MIN_WIDTH, POPOUT_MIN_HEIGHT);
  }

  function listPoppedOutModules() {
    const out = [];
    for (const [groupKey, entry] of poppedOutByGroup.entries()) {
      if (!isLive(entry.window)) {
        poppedOutByGroup.delete(groupKey);
        continue;
      }
      out.push(entry.moduleId);
    }
    return out;
  }

  function isModulePoppedOut(moduleId) {
    const groupKey = groupForModule(moduleId);
    const entry = poppedOutByGroup.get(groupKey);
    if (!entry) return false;
    if (!isLive(entry.window)) {
      poppedOutByGroup.delete(groupKey);
      return false;
    }
    return true;
  }

  function moduleWindowTitle(moduleId) {
    const dict = isZhLang(getLang()) ? MODULE_TITLES.zh : MODULE_TITLES.en;
    return dict[moduleId] || dict.app;
  }

  function buildShellState() {
    return {
      activeModule,
      poppedOutModules: listPoppedOutModules(),
      effectiveTheme: effectiveTheme(),
      themePreference,
      lang: normalizeLangCode(getLang()),
      isFullscreen: Boolean(isLive(workbenchWin) && typeof workbenchWin.isFullScreen === "function" && workbenchWin.isFullScreen()),
      platform,
    };
  }

  function sendShellState() {
    if (!isLive(shellView?.webContents)) return;
    try {
      shellView.webContents.send("workbench:state", buildShellState());
    } catch {}
  }

  function getContentStageBounds() {
    if (!isLive(workbenchWin)) {
      return { x: RAIL_WIDTH, y: 0, width: DEFAULT_WIDTH - RAIL_WIDTH, height: DEFAULT_HEIGHT };
    }
    let w = DEFAULT_WIDTH;
    let h = DEFAULT_HEIGHT;
    try {
      const size = typeof workbenchWin.getContentSize === "function"
        ? workbenchWin.getContentSize()
        : null;
      if (Array.isArray(size) && size.length >= 2) {
        w = size[0];
        h = size[1];
      } else if (typeof workbenchWin.getBounds === "function") {
        const b = workbenchWin.getBounds();
        w = b.width;
        h = b.height;
      }
    } catch {}
    return {
      x: RAIL_WIDTH,
      y: 0,
      width: Math.max(0, w - RAIL_WIDTH),
      height: Math.max(0, h),
    };
  }

  function layoutWorkbenchViews() {
    if (!isLive(workbenchWin)) return;
    let totalW = DEFAULT_WIDTH;
    let totalH = DEFAULT_HEIGHT;
    try {
      const size = typeof workbenchWin.getContentSize === "function"
        ? workbenchWin.getContentSize()
        : null;
      if (Array.isArray(size) && size.length >= 2) {
        totalW = size[0];
        totalH = size[1];
      }
    } catch {}

    if (shellView && typeof shellView.setBounds === "function") {
      try {
        shellView.setBounds({ x: 0, y: 0, width: Math.max(0, totalW), height: Math.max(0, totalH) });
      } catch {}
    }

    const stage = getContentStageBounds();
    const dashProvider = providers.dashboard;
    if (
      activeModule === "workspace"
      && !isModulePoppedOut(activeModule)
      && dashProvider
      && typeof dashProvider.syncExternalBounds === "function"
    ) {
      dashProvider.syncExternalBounds();
      return;
    }

    if (currentAttachedView && typeof currentAttachedView.setBounds === "function") {
      try {
        currentAttachedView.setBounds(stage);
      } catch {}
    }
  }

  function detachCurrentDockedView() {
    if (!isLive(workbenchWin) || !currentAttachedView) {
      currentAttachedView = null;
      return;
    }
    try {
      workbenchWin.contentView.removeChildView(currentAttachedView);
    } catch {}
    currentAttachedView = null;
  }

  function presentMacOrPlatformWindow(targetWin) {
    if (!isLive(targetWin)) return;
    if (isMac) {
      clearTimeout(pendingShows.get(targetWin));
      applyOrdinaryMacWindowBehavior(targetWin);
      const promoted = typeof onOrdinaryShow === "function" ? onOrdinaryShow(targetWin) : null;
      const settleMs = Number.isFinite(promoted?.settleMs) && promoted.settleMs > 0 ? promoted.settleMs : 0;
      const runReveal = () => {
        if (!isLive(targetWin)) return;
        applyOrdinaryMacWindowBehavior(targetWin);
        revealOrdinaryMacWindow(targetWin);
      };
      if (settleMs > 0) {
        pendingShows.set(targetWin, setTimeout(runReveal, settleMs));
      } else {
        runReveal();
      }
      return;
    }
    if (typeof targetWin.isMinimized === "function" && targetWin.isMinimized() && typeof targetWin.restore === "function") {
      targetWin.restore();
    }
    if (typeof targetWin.show === "function") targetWin.show();
    if (typeof targetWin.moveTop === "function") targetWin.moveTop();
    if (typeof targetWin.focus === "function") targetWin.focus();
  }

  function ensureWorkbenchWindow() {
    if (isLive(workbenchWin)) return workbenchWin;

    applyNativeThemeSource(themePreference);
    if (isMac && typeof onBeforeStandardCreate === "function") {
      onBeforeStandardCreate();
    }

    const bounds = computeMainBounds();
    const opts = {
      ...bounds,
      minWidth: Math.min(MIN_WIDTH, bounds.width),
      minHeight: Math.min(MIN_HEIGHT, bounds.height),
      show: false,
      frame: true,
      resizable: true,
      minimizable: true,
      maximizable: true,
      fullscreenable: true,
      title: moduleWindowTitle(activeModule),
      backgroundColor: bgColor(),
      ...(isMac
        ? {
            titleBarStyle: "hiddenInset",
            trafficLightPosition: { x: 14, y: 15 },
          }
        : {}),
    };
    if (iconPath) opts.icon = iconPath;

    workbenchWin = new BaseWindow(opts);
    if (isMac) applyOrdinaryMacWindowBehavior(workbenchWin);
    if (!isMac && typeof workbenchWin.setMenuBarVisibility === "function") {
      workbenchWin.setMenuBarVisibility(false);
    }

    // Expose Settings' live WebContents via workbenchWin.webContents when Settings is hosted
    // here so existing getSettingsWindow() callers (native dialogs + strict IPC sender check)
    // work identically without proxy wrapping.
    try {
      Object.defineProperty(workbenchWin, "webContents", {
        configurable: true,
        enumerable: false,
        get() {
          const settingsProvider = providers.settings;
          return settingsProvider && typeof settingsProvider.getWebContents === "function"
            ? settingsProvider.getWebContents()
            : null;
        },
      });
    } catch {}

    shellView = new WebContentsView({
      webPreferences: {
        preload: path.join(__dirname, "shell", "preload-shell.js"),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    workbenchWin.contentView.addChildView(shellView);
    layoutWorkbenchViews();
    shellView.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    shellView.webContents.on("will-navigate", event => event.preventDefault());
    void shellView.webContents.loadFile(SHELL_HTML_PATH);

    shellView.webContents.on("did-finish-load", () => {
      sendShellState();
    });

    const createdWin = workbenchWin;
    createdWin.on("resize", () => {
      if (workbenchWin !== createdWin) return;
      layoutWorkbenchViews();
      schedulePersist();
    });
    createdWin.on("move", () => {
      if (workbenchWin !== createdWin) return;
      schedulePersist();
      const activeProvider = providerForModule(activeModule);
      if (activeProvider && !isModulePoppedOut(activeModule) && typeof activeProvider.onHostMoved === "function") {
        activeProvider.onHostMoved(createdWin);
      }
    });
    createdWin.on("enter-full-screen", () => {
      sendShellState();
      syncAllProvidersEnv();
    });
    createdWin.on("leave-full-screen", () => {
      sendShellState();
      syncAllProvidersEnv();
    });
    createdWin.on("focus", () => {
      if (workbenchWin !== createdWin) return;
      if (activeModule === "workspace" && !poppedOutByGroup.has("dashboard")) {
        providers.dashboard?.onExternalHostFocus?.();
      }
    });
    createdWin.on("blur", () => {
      if (workbenchWin !== createdWin) return;
      if (activeModule === "workspace" && !poppedOutByGroup.has("dashboard")) {
        providers.dashboard?.onExternalHostBlur?.();
      }
    });
    createdWin.on("close", (event) => {
      writePersistedStateNow();
      if (!isAppQuitting()) {
        if (event && typeof event.preventDefault === "function") event.preventDefault();
        if (activeModule === "settings" && !isModulePoppedOut("settings")) providers.settings?.onHostHidden?.();
        clearTimeout(pendingShows.get(createdWin));
        if (typeof createdWin.hide === "function") createdWin.hide();
      }
    });
    createdWin.on("closed", () => {
      if (workbenchWin !== createdWin) return;
      currentAttachedView = null;
      if (shellView?.webContents && !shellView.webContents.isDestroyed()) {
        try { shellView.webContents.close(); } catch {}
      }
      shellView = null;
      workbenchWin = null;
    });

    // Attach external host descriptor to Dashboard and Settings providers while docked.
    configureDashboardExternalHost();
    if (!isModulePoppedOut("settings")) {
      providers.settings?.setExternalHost?.(workbenchWin);
    }
    if (!isModulePoppedOut("architecture")) {
      providers.architecture?.setHostWindow?.(workbenchWin);
    }

    return workbenchWin;
  }

  function configureDashboardExternalHost() {
    const dash = providers.dashboard;
    if (!dash || typeof dash.setExternalHost !== "function") return;
    if (poppedOutByGroup.has("dashboard") || !isLive(workbenchWin)) {
      dash.setExternalHost(null);
      return;
    }
    dash.setExternalHost({
      window: workbenchWin,
      getBounds: () => getContentStageBounds(),
      isActive: () => (activeModule === "workspace" && !poppedOutByGroup.has("dashboard")),
    });
  }

  function mountDockedModule(moduleId, openOptions = {}) {
    if (!isLive(workbenchWin)) return;
    const normalized = normalizeModule(moduleId, activeModule);
    if (activeModule === "settings" && normalized !== activeModule && !isModulePoppedOut("settings")) {
      providers.settings?.onHostHidden?.();
    }
    activeModule = normalized;
    if (typeof workbenchWin.setTitle === "function") {
      workbenchWin.setTitle(moduleWindowTitle(normalized));
    }

    if (normalized === "workspace" && typeof openOptions.view === "string" && WORKSPACE_SUBVIEWS.has(openOptions.view)) {
      lastWorkspaceSubView = openOptions.view;
    }

    // If the target module is currently popped out to a standalone window, uncover the
    // right-hand stage so shell.html displays the "Open in separate window" control card.
    if (isModulePoppedOut(normalized)) {
      detachCurrentDockedView();
      providers.dashboard?.detachFromExternalHost?.();
      sendShellState();
      schedulePersist();
      return;
    }

    const groupKey = groupForModule(normalized);
    const provider = providers[groupKey];
    if (!provider || typeof provider.ensureEmbeddedView !== "function") {
      detachCurrentDockedView();
      sendShellState();
      return;
    }

    if (groupKey === "dashboard") {
      // Detach any non-dashboard module view first, then let _dashboard attach its owned view.
      detachCurrentDockedView();
      configureDashboardExternalHost();
      const targetView = (WORKSPACE_SUBVIEWS.has(openOptions.view) ? openOptions.view : lastWorkspaceSubView);
      provider.ensureEmbeddedView({ WebContentsView });
      provider.attachToExternalHost?.();
      provider.activateModule?.({
        embedded: true,
        module: normalized,
        view: targetView,
      });
      syncProviderEnv(groupKey, true);
    } else {
      providers.dashboard?.detachFromExternalHost?.();
      const view = provider.ensureEmbeddedView({ WebContentsView });
      if (view && view !== currentAttachedView) {
        detachCurrentDockedView();
        try {
          workbenchWin.contentView.addChildView(view);
          currentAttachedView = view;
        } catch {}
      }
      if (groupKey === "settings") {
        provider.setExternalHost?.(workbenchWin);
      } else if (groupKey === "architecture") {
        provider.setHostWindow?.(workbenchWin);
      }
      layoutWorkbenchViews();
      provider.activateModule?.({
        embedded: true,
        module: normalized,
        ...openOptions,
      });
      syncProviderEnv(groupKey, true);
    }

    layoutWorkbenchViews();
    sendShellState();
    schedulePersist();
  }

  function syncProviderEnv(groupKey, embedded) {
    const provider = providers[groupKey];
    if (!provider || typeof provider.syncEnvironment !== "function") return;
    provider.syncEnvironment({
      effectiveTheme: effectiveTheme(),
      themePreference,
      lang: normalizeLangCode(getLang()),
      embedded,
      isFullscreen: Boolean(
        embedded
          && isLive(workbenchWin)
          && typeof workbenchWin.isFullScreen === "function"
          && workbenchWin.isFullScreen()
      ),
    });
  }

  function syncAllProvidersEnv() {
    const theme = effectiveTheme();
    const bg = bgColor();
    if (isLive(workbenchWin) && typeof workbenchWin.setBackgroundColor === "function") {
      try { workbenchWin.setBackgroundColor(bg); } catch {}
    }
    for (const entry of poppedOutByGroup.values()) {
      if (isLive(entry.window) && typeof entry.window.setBackgroundColor === "function") {
        try { entry.window.setBackgroundColor(bg); } catch {}
      }
      if (isLive(entry.window) && typeof entry.window.setTitle === "function") {
        try { entry.window.setTitle(moduleWindowTitle(entry.moduleId)); } catch {}
      }
    }
    if (isLive(workbenchWin) && typeof workbenchWin.setTitle === "function") {
      try { workbenchWin.setTitle(moduleWindowTitle(activeModule)); } catch {}
    }
    for (const groupKey of ["chat", "dashboard", "architecture", "memory", "settings"]) {
      const popped = poppedOutByGroup.has(groupKey);
      syncProviderEnv(groupKey, !popped);
    }
    sendShellState();
    return theme;
  }

  function popOutModule(moduleId, openOptions = {}) {
    const normalized = normalizeModule(moduleId, activeModule);
    const groupKey = groupForModule(normalized);
    const existing = poppedOutByGroup.get(groupKey);
    if (existing && isLive(existing.window)) {
      presentMacOrPlatformWindow(existing.window);
      sendShellState();
      return existing.window;
    }

    const provider = providers[groupKey];
    if (!provider) return null;

    if (activeModule === normalized) {
      detachCurrentDockedView();
    }

    // Dashboard uses its own BaseWindow host so quick-select 1–9 borrowing & geometry keep working.
    if (groupKey === "dashboard" && typeof provider.popOutStandalone === "function") {
      provider.detachFromExternalHost?.();
      provider.setExternalHost?.(null);
      const targetView = (WORKSPACE_SUBVIEWS.has(openOptions.view) ? openOptions.view : lastWorkspaceSubView);
      const win = provider.popOutStandalone({
        module: normalized,
        view: targetView,
        onDockBack: () => {
          poppedOutByGroup.delete("dashboard");
          configureDashboardExternalHost();
          if (isLive(workbenchWin) && activeModule === "workspace") {
            mountDockedModule(activeModule);
          } else {
            sendShellState();
          }
        },
      });
      if (isLive(win)) {
        poppedOutByGroup.set("dashboard", {
          moduleId: normalized,
          window: win,
          usesProviderWindow: true,
        });
        syncProviderEnv("dashboard", false);
        sendShellState();
      }
      return win;
    }

    const view = provider.ensureEmbeddedView?.({ WebContentsView });
    if (!view) return null;

    if (currentAttachedView === view && isLive(workbenchWin)) {
      try { workbenchWin.contentView.removeChildView(view); } catch {}
      currentAttachedView = null;
    }

    if (isMac && typeof onBeforeStandardCreate === "function") {
      onBeforeStandardCreate();
    }
    const bounds = computePopoutBounds(normalized);
    const standaloneOpts = {
      ...bounds,
      minWidth: Math.min(POPOUT_MIN_WIDTH, bounds.width),
      minHeight: Math.min(POPOUT_MIN_HEIGHT, bounds.height),
      show: false,
      frame: true,
      resizable: true,
      minimizable: true,
      maximizable: true,
      fullscreenable: true,
      title: moduleWindowTitle(normalized),
      backgroundColor: bgColor(),
      ...(isMac && groupKey === "chat"
        ? {
            titleBarStyle: "hiddenInset",
            trafficLightPosition: { x: 16, y: 15 },
          }
        : {}),
    };
    if (iconPath) standaloneOpts.icon = iconPath;

    const standaloneWin = new BaseWindow(standaloneOpts);
    if (isMac) applyOrdinaryMacWindowBehavior(standaloneWin);
    if (!isMac && typeof standaloneWin.setMenuBarVisibility === "function") {
      standaloneWin.setMenuBarVisibility(false);
    }

    if (groupKey === "settings") {
      try {
        Object.defineProperty(standaloneWin, "webContents", {
          configurable: true,
          enumerable: false,
          get: () => view.webContents,
        });
      } catch {}
      provider.setExternalHost?.(standaloneWin);
    } else if (groupKey === "architecture") {
      provider.setHostWindow?.(standaloneWin);
    }

    const layoutStandalone = () => {
      if (!isLive(standaloneWin)) return;
      let w = bounds.width;
      let h = bounds.height;
      try {
        const size = typeof standaloneWin.getContentSize === "function"
          ? standaloneWin.getContentSize()
          : null;
        if (Array.isArray(size) && size.length >= 2) {
          w = size[0];
          h = size[1];
        }
      } catch {}
      try {
        view.setBounds({ x: 0, y: 0, width: Math.max(0, w), height: Math.max(0, h) });
      } catch {}
    };

    standaloneWin.contentView.addChildView(view);
    layoutStandalone();

    poppedOutByGroup.set(groupKey, {
      moduleId: normalized,
      window: standaloneWin,
      usesProviderWindow: false,
    });

    const savePopoutBounds = () => {
      if (!isLive(standaloneWin) || typeof standaloneWin.getBounds !== "function") return;
      const max = typeof standaloneWin.isMaximized === "function" && standaloneWin.isMaximized();
      const full = typeof standaloneWin.isFullScreen === "function" && standaloneWin.isFullScreen();
      if (max || full) return;
      persisted.popoutBounds = {
        ...(persisted.popoutBounds && typeof persisted.popoutBounds === "object" ? persisted.popoutBounds : {}),
        [normalized]: standaloneWin.getBounds(),
      };
      schedulePersist();
    };

    standaloneWin.on("resize", () => {
      layoutStandalone();
      savePopoutBounds();
    });
    standaloneWin.on("move", () => {
      savePopoutBounds();
      provider.onHostMoved?.(standaloneWin);
    });

    let releasedView = false;
    const releaseAndDock = () => {
      if (releasedView) return;
      releasedView = true;
      savePopoutBounds();
      try {
        standaloneWin.contentView.removeChildView(view);
      } catch {}
      poppedOutByGroup.delete(groupKey);
      if (groupKey === "settings" && activeModule !== normalized) provider.onHostHidden?.();
      if (groupKey === "settings" && isLive(workbenchWin)) {
        provider.setExternalHost?.(workbenchWin);
      } else if (groupKey === "architecture" && isLive(workbenchWin)) {
        provider.setHostWindow?.(workbenchWin);
      }
      if (isLive(workbenchWin) && activeModule === normalized) {
        mountDockedModule(normalized);
      } else {
        syncProviderEnv(groupKey, true);
        sendShellState();
      }
    };

    standaloneWin.on("close", () => {
      if (!isAppQuitting()) {
        releaseAndDock();
      }
    });
    standaloneWin.on("closed", () => {
      if (!isAppQuitting()) {
        releaseAndDock();
      } else {
        poppedOutByGroup.delete(groupKey);
      }
    });

    provider.activateModule?.({
      embedded: false,
      module: normalized,
      ...openOptions,
    });
    syncProviderEnv(groupKey, false);
    presentMacOrPlatformWindow(standaloneWin);
    sendShellState();
    return standaloneWin;
  }

  function dockModule(moduleId) {
    const normalized = normalizeModule(moduleId, activeModule);
    const groupKey = groupForModule(normalized);
    const entry = poppedOutByGroup.get(groupKey);
    if (!entry) {
      open({ module: normalized });
      return true;
    }

    if (entry.usesProviderWindow) {
      poppedOutByGroup.delete("dashboard");
      providers.dashboard?.dockBackToExternal?.();
      ensureWorkbenchWindow();
      configureDashboardExternalHost();
      mountDockedModule(normalized);
      presentMacOrPlatformWindow(workbenchWin);
      return true;
    }

    const standaloneWin = entry.window;
    // The close handler releases the exact view before Electron destroys the host.
    if (isLive(standaloneWin)) standaloneWin.close();
    else poppedOutByGroup.delete(groupKey);
    ensureWorkbenchWindow();
    mountDockedModule(normalized);
    presentMacOrPlatformWindow(workbenchWin);
    return true;
  }

  function focusPopOut(moduleId) {
    const normalized = normalizeModule(moduleId, activeModule);
    const entry = poppedOutByGroup.get(groupForModule(normalized));
    if (!entry || !isLive(entry.window)) return false;
    presentMacOrPlatformWindow(entry.window);
    return true;
  }

  function open(openOptions = {}) {
    const opts = openOptions && typeof openOptions === "object" ? openOptions : {};
    let requestedModule = typeof opts.module === "string" ? normalizeModule(opts.module, "") : "";
    if (!requestedModule && typeof opts.view === "string" && opts.view) {
      requestedModule = opts.view === "memory" ? "memory" : "workspace";
    }
    if (!requestedModule && typeof opts.tab === "string" && opts.tab) {
      requestedModule = "settings";
    }
    if (!requestedModule && typeof opts.sessionId === "string" && opts.sessionId) {
      requestedModule = "chat";
    }
    const targetModule = requestedModule || activeModule || "workspace";

    if (opts.standalone === true) {
      return popOutModule(targetModule, opts);
    }

    // If the user explicitly popped this module out into a standalone window and triggers
    // a direct shortcut to that specific module (e.g. "Open Architecture"), focus the
    // existing standalone window instead of opening a duplicate or showing a placeholder.
    if (requestedModule && isModulePoppedOut(requestedModule) && opts.preferWorkbench !== true) {
      const groupKey = groupForModule(requestedModule);
      const entry = poppedOutByGroup.get(groupKey);
      if (entry && isLive(entry.window)) {
        const provider = providers[groupKey];
        provider?.activateModule?.({
          embedded: false,
          module: requestedModule,
          ...opts,
        });
        presentMacOrPlatformWindow(entry.window);
        return entry.window;
      }
    }

    const win = ensureWorkbenchWindow();
    mountDockedModule(targetModule, opts);
    presentMacOrPlatformWindow(win);
    return win;
  }

  function setThemePreference(nextPref) {
    themePreference = normalizeThemePreference(nextPref);
    applyNativeThemeSource(themePreference);
    providers.chat?.setThemePreference?.(themePreference, { silentWorkbenchSync: true });
    syncAllProvidersEnv();
    schedulePersist();
    return { themePreference, effectiveTheme: effectiveTheme() };
  }

  async function setGlobalLang(nextLang) {
    if (!["en", "zh"].includes(nextLang)) throw new Error("Unsupported language");
    await setLang(nextLang);
    syncAllProvidersEnv();
    return { lang: normalizeLangCode(getLang()) };
  }

  function noteWorkspaceSubView(view) {
    if (WORKSPACE_SUBVIEWS.has(view) && lastWorkspaceSubView !== view) {
      lastWorkspaceSubView = view;
      schedulePersist();
    }
  }

  function isTrustedShellEvent(event) {
    if (!shellView || !isLive(shellView.webContents) || !event) return false;
    if (event.sender !== shellView.webContents) return false;
    const frame = event.senderFrame;
    if (!frame || frame.parent || frame !== event.sender.mainFrame) return false;
    return typeof frame.url === "string" && (
      frame.url === SHELL_PAGE_URL
      || frame.url.startsWith(`${SHELL_PAGE_URL}?`)
      || frame.url.startsWith(`${SHELL_PAGE_URL}#`)
    );
  }

  if (ipcMain && typeof ipcMain.handle === "function") {
    ipcMain.handle("workbench:get-state", (event) => {
      if (!isTrustedShellEvent(event)) throw new Error("Untrusted workbench shell caller.");
      return buildShellState();
    });
    ipcMain.handle("workbench:select-module", (event, payload) => {
      if (!isTrustedShellEvent(event)) throw new Error("Untrusted workbench shell caller.");
      const mod = normalizeModule(payload?.module, activeModule);
      mountDockedModule(mod, payload || {});
      return buildShellState();
    });
    ipcMain.handle("workbench:pop-out-module", (event, payload) => {
      if (!isTrustedShellEvent(event)) throw new Error("Untrusted workbench shell caller.");
      const mod = normalizeModule(payload?.module, activeModule);
      popOutModule(mod);
      return buildShellState();
    });
    ipcMain.handle("workbench:dock-module", (event, payload) => {
      if (!isTrustedShellEvent(event)) throw new Error("Untrusted workbench shell caller.");
      const mod = normalizeModule(payload?.module, activeModule);
      dockModule(mod);
      return buildShellState();
    });
    ipcMain.handle("workbench:focus-pop-out", (event, payload) => {
      if (!isTrustedShellEvent(event)) throw new Error("Untrusted workbench shell caller.");
      const mod = normalizeModule(payload?.module, activeModule);
      focusPopOut(mod);
      return buildShellState();
    });
    ipcMain.handle("workbench:set-theme", (event, payload) => {
      if (!isTrustedShellEvent(event)) throw new Error("Untrusted workbench shell caller.");
      setThemePreference(payload?.theme);
      return buildShellState();
    });
    ipcMain.handle("workbench:set-lang", async (event, payload) => {
      if (!isTrustedShellEvent(event)) throw new Error("Untrusted workbench shell caller.");
      await setGlobalLang(payload?.lang);
      return buildShellState();
    });
  }

  if (nativeTheme && typeof nativeTheme.on === "function") {
    nativeTheme.on("updated", () => {
      syncAllProvidersEnv();
    });
  }

  app.on("before-quit", writePersistedStateNow);
  app.on("will-quit", () => {
    clearTimeout(saveTimer);
    // BaseWindow does not own the lifetime of a detached WebContentsView.
    for (const view of [shellView, ...["chat", "architecture", "settings", "memory"].map(key => providers[key]?.getEmbeddedView?.())]) {
      if (isLive(view?.webContents)) view.webContents.close();
    }
  });

  // Apply persisted theme preference immediately on startup so all surfaces agree.
  applyNativeThemeSource(themePreference);

  return {
    RAIL_WIDTH,
    VALID_MODULES,
    open,
    selectModule: (moduleId, opts) => {
      if (isLive(workbenchWin)) {
        mountDockedModule(moduleId, opts);
        return workbenchWin;
      }
      return open({ ...(opts || {}), module: moduleId });
    },
    popOutModule,
    dockModule,
    focusPopOut,
    isModulePoppedOut,
    getActiveModule: () => activeModule,
    getWindow: () => (isLive(workbenchWin) ? workbenchWin : null),
    getShellWebContents: () => (isLive(shellView?.webContents) ? shellView.webContents : null),
    getPopOutWindow: (moduleId) => {
      const entry = poppedOutByGroup.get(groupForModule(normalizeModule(moduleId)));
      return entry && isLive(entry.window) ? entry.window : null;
    },
    getState: buildShellState,
    setThemePreference,
    getThemePreference: () => themePreference,
    getEffectiveTheme: effectiveTheme,
    setGlobalLang,
    syncLang: () => syncAllProvidersEnv(),
    syncTheme: () => syncAllProvidersEnv(),
    noteWorkspaceSubView,
    flushState: writePersistedStateNow,
  };
}

module.exports = {
  RAIL_WIDTH,
  VALID_MODULES,
  createWorkbenchWindow,
};
