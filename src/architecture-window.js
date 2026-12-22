"use strict";
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { createStudioControl } = require("./mas/studio-control");

function architectureTool(getService) {
  return { name: "query_architecture", description: "Read only user-shared Architecture Studio project status, role, instance and exact native session identifiers. Omit projectId to list. Never starts work.",
    parameters: { type: "object", properties: { projectId: { type: "string" } }, required: [], additionalProperties: false },
    execute({ projectId }) {
      try { return projectId ? getService().query(projectId) : { projects: getService().shared() }; }
      catch { return { status: "error", error: "Project unavailable or not shared" }; }
    } };
}

function createArchitectureWindow({
  app,
  BrowserWindow,
  ipcMain,
  dialog,
  catalog,
  scheduling,
  openChat,
  openSurface,
  localConnections,
  settingsHost = null,
  telemetryHost = null,
  beforeCreate,
  onShow,
  getEnv = null,
  onThemeChange = null,
  onLangChange = null,
  onDockBack = null,
}) {
  let win, tutorial, control;
  let embeddedView = null;
  let hostWin = null;
  let currentEnv = {
    embedded: false,
    managedByWorkbench: false,
    effectiveTheme: "light",
    themePreference: "system",
    lang: "en",
  };

  const index = path.join(__dirname, "architecture-studio", "index.html");
  const indexUrl = pathToFileURL(index).href;
  const get = () => control ??= createStudioControl({ filename: path.join(app.getPath("userData"), "mas", "studio.sqlite"), catalog, scheduling,
    mcpHost:{
      async select() {
        const choice=await dialog.showOpenDialog({title:"MCP · stdio",properties:["openFile"]});
        if (choice.canceled || !choice.filePaths.length) return null;
        return require("node:fs").realpathSync(choice.filePaths[0]);
      },
      async authorize({executable,cwd}) {
        const zh=resolvedEnv().lang?.toLowerCase().startsWith("zh");
        const answer=await dialog.showMessageBox({type:"warning",defaultId:0,cancelId:0,
          buttons:zh?["取消","启动一次"]:["Cancel","Launch once"],
          message:zh?"启动此受信任的 MCP 程序？":"Launch this trusted MCP executable?",
          detail:[executable,cwd,zh?"程序将以你的系统权限在此目录运行，无沙箱。启动本身可能更改文件或访问网络。工具另行授权。":
            "Runs unsandboxed with your OS permissions in this folder. Launch alone can change files or access the network. Tools require separate approval."].join("\n")});
        return answer.response===1;
      }
    },
    openLocation: ({root,thread}) => thread ? require("electron").shell.openExternal("codex://threads/"+thread)
      : require("electron").shell.openPath(root) });
  const tool = architectureTool(get);

  function activeWebContents() {
    if (embeddedView && embeddedView.webContents && !embeddedView.webContents.isDestroyed?.()) {
      return embeddedView.webContents;
    }
    if (win && !win.isDestroyed?.() && win.webContents && !win.webContents.isDestroyed?.()) {
      return win.webContents;
    }
    return null;
  }

  function resolvedEnv() {
    const extra = typeof getEnv === "function" ? getEnv() : null;
    return extra && typeof extra === "object" ? { ...currentEnv, ...extra } : { ...currentEnv };
  }

  function sendEnv() {
    const wc = activeWebContents();
    if (!wc) return;
    try {
      wc.send("architecture:env", resolvedEnv());
    } catch {}
  }

  function ensureEmbeddedView({ WebContentsView } = {}) {
    if (embeddedView && embeddedView.webContents && !embeddedView.webContents.isDestroyed?.()) {
      return embeddedView;
    }
    if (!WebContentsView) return null;
    currentEnv.embedded = true;
    currentEnv.managedByWorkbench = true;
    const v = new WebContentsView({
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
        preload: path.join(__dirname, "architecture-studio", "preload.js"),
      },
    });
    embeddedView = v;
    v.webContents.setWindowOpenHandler?.(() => ({ action: "deny" }));
    v.webContents.on?.("will-navigate", (e) => e.preventDefault());
    v.webContents.once?.("did-finish-load", () => {
      if (embeddedView === v) sendEnv();
    });
    void v.webContents.loadFile(index, { query: { workbench: "embedded" } });
    return v;
  }

  function launch(demo, lang) {
    const existing = demo ? tutorial : win;
    if (existing && !existing.isDestroyed()) {
      if (existing.isMinimized()) existing.restore();
      existing.show();
      existing.focus();
      return existing;
    }
    beforeCreate?.();
    const dark = resolvedEnv().effectiveTheme === "dark";
    const w = new BrowserWindow({ title: "Organization Studio", width: 1440, height: 930, minWidth: 1024, minHeight: 680,
      show: false, autoHideMenuBar: true, backgroundColor: dark ? "#0e0f12" : "#fafaf8",
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true,
        ...(demo ? { partition: "architecture-tutorial" } : { preload: path.join(__dirname, "architecture-studio", "preload.js") }) } });
    if (demo) tutorial = w;
    else win = w;
    w.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    w.webContents.on("will-navigate", e => e.preventDefault());
    w.once("ready-to-show", () => { onShow?.(w); w.show(); });
    w.on("closed", () => { if (demo) tutorial = null; else win = null; });
    if (demo) w.loadFile(path.join(__dirname, "../design/architecture-studio/index.html"),
      { query: { tutorial: "1", lang: lang === "zh" ? "zh" : "en" }, hash: "/canvas/atlas" });
    else w.loadFile(index);
    return w;
  }

  ipcMain.handle("architecture:command", async (event, op, args = {}) => {
    const wc = activeWebContents();
    const frameUrl = typeof event?.senderFrame?.url === "string" ? event.senderFrame.url.split(/[?#]/)[0] : "";
    if (!wc || event.sender !== wc || !event.senderFrame || event.senderFrame !== wc.mainFrame
      || frameUrl !== indexUrl) return { error: "ACCESS_DENIED" };
    try {
      if (op === "env") return { value: resolvedEnv() };
      if (op === "set-theme") {
        onThemeChange?.(args?.theme);
        return { value: resolvedEnv() };
      }
      if (op === "set-lang") {
        await onLangChange?.(args?.lang);
        return { value: resolvedEnv() };
      }
      if (op === "dock-back") {
        onDockBack?.();
        return { value: true };
      }
      if (op === "tutorial") { launch(true, args.lang); return {}; }
      if (op === "connections") return {value:await localConnections?.({ force: args?.force === true }) || []};
      if (op === "telemetry-snapshot") return { value: await telemetryHost?.snapshot?.(args || {}) ?? null };
      if (op === "telemetry-refresh") return { value: await telemetryHost?.refreshQuotas?.() ?? null };
      if (op === "settings-bundle") return { value: await settingsHost?.bundle?.() ?? null };
      if (op === "settings-update") return { value: await settingsHost?.update?.(args?.key, args?.value) };
      if (op === "settings-command") {
        const parent = (hostWin && !hostWin.isDestroyed?.()) ? hostWin : win;
        return { value: await settingsHost?.command?.(args?.action, args?.payload, { parent }) };
      }
      if (op === "settings-models") return { value: await settingsHost?.models?.(args?.op, args?.payload) };
      if (op === "settings-memory") {
        const parent = (hostWin && !hostWin.isDestroyed?.()) ? hostWin : win;
        return { value: await settingsHost?.memory?.(args?.op, args?.payload, { parent }) };
      }
      if (op === "settings-network") {
        const parent = (hostWin && !hostWin.isDestroyed?.()) ? hostWin : win;
        return { value: await settingsHost?.network?.(args?.action, args?.payload, { parent }) };
      }
      if (op === "surface") {
        if (!openSurface || !["models","agents","general","character","sessions","quotas","telemetry","memory"].includes(args?.target))
          return {error:"SURFACE_UNAVAILABLE"};
        openSurface(args.target);
        return {value:true};
      }
      if (op === "chat") { openChat(); return {}; }
      if (op === "library-file-save") {
        const doc=await get().command("library-export",args);
        const dest=await dialog.showSaveDialog({defaultPath:"character-"+doc.kind+".json",filters:[{name:"JSON",extensions:["json"]}]});
        if (!dest.canceled) await require("node:fs").promises.writeFile(dest.filePath,JSON.stringify(doc,null,2),{flag:"wx",mode:0o600});
        return {value:!dest.canceled};
      }
      if (op==="member-change") {
        // Role-level read/write permissions express capability within project scope;
        // never force an immediate OS file picker when toggling permissions.
        args={...args,selectedFile:null};
      }
      if (op === "pick-workspace-dir") {
        const dialogParent = (hostWin && !hostWin.isDestroyed?.()) ? hostWin : win;
        const selection = dialogParent
          ? await dialog.showOpenDialog(dialogParent, { properties: ["openDirectory"] })
          : await dialog.showOpenDialog({ properties: ["openDirectory"] });
        if (selection.canceled || !selection.filePaths?.length) return { value: null };
        return { value: { root: require("node:fs").realpathSync(selection.filePaths[0]), device: require("node:os").hostname() } };
      }
      if (op === "create") {
        let root = null;
        if (args.choose) {
          const dialogParent = (hostWin && !hostWin.isDestroyed?.()) ? hostWin : win;
          const selection = dialogParent
            ? await dialog.showOpenDialog(dialogParent, { properties: ["openDirectory"] })
            : await dialog.showOpenDialog({ properties: ["openDirectory"] });
          if (selection.canceled) return { value: null };
          root = selection.filePaths[0];
        }
        args = { name: args.name, root, mode:args.mode, goal:args.goal };
      }
      return { value: await get().command(op, args) };
    } catch (e) {
      if (typeof op === "string" && op.startsWith("settings-")) {
        return { error: String(e?.message || e?.code || "SETTINGS_FAILED").slice(0, 220) };
      }
      return { error: /^[A-Z][A-Z0-9_:-]{1,80}$/.test(e.code) ? e.code : "INVALID_REQUEST" };
    }
  });

  let wakeTimer;
  function notifyResources() {
    if (!control || wakeTimer) return;
    wakeTimer = setTimeout(() => {
      wakeTimer = null;
      control.scheduler.tick();
    }, 750);
    wakeTimer.unref?.();
  }
  app.once("will-quit", () => { clearTimeout(wakeTimer); void control?.close(); });

  return {
    // Restore admission even if the user never opens the Architecture window.
    restoreSchedule: () => get().scheduler.tick(),
    notifyResources,
    resourceReport: () => get().scheduler.report(),
    open: () => launch(false),
    tool,
    ensureEmbeddedView,
    getEmbeddedView: () => embeddedView || null,
    getWebContents: activeWebContents,
    setHostWindow: (w) => { hostWin = w; },
    activateModule: (opts = {}) => {
      currentEnv.embedded = opts.embedded !== false;
      currentEnv.managedByWorkbench = true;
      sendEnv();
    },
    openTelemetry: () => {
      const wc = activeWebContents();
      if (!wc) return;
      try { wc.send("architecture:env", { ...resolvedEnv(), openTelemetryAt: Date.now() }); } catch {}
    },
    syncEnvironment: (env = {}) => {
      currentEnv = { ...currentEnv, ...env, managedByWorkbench: Boolean(embeddedView || currentEnv.managedByWorkbench) };
      sendEnv();
    },
  };
}

module.exports = { createArchitectureWindow, architectureTool };
