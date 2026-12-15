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

function createArchitectureWindow({ app, BrowserWindow, ipcMain, dialog, catalog, openChat, beforeCreate, onShow }) {
  let win, tutorial, control;
  const index = path.join(__dirname, "architecture-studio", "index.html");
  const get = () => control ??= createStudioControl({ filename: path.join(app.getPath("userData"), "mas", "studio.sqlite"), catalog });
  const tool = architectureTool(get);
  function launch(demo, lang) {
    const existing = demo ? tutorial : win;
    if (existing && !existing.isDestroyed()) {
      if (existing.isMinimized()) existing.restore();
      existing.show();
      existing.focus();
      return existing;
    }
    beforeCreate?.();
    const w = new BrowserWindow({ title: "Architecture Studio", width: 1440, height: 930, minWidth: 1024, minHeight: 680,
      show: false, autoHideMenuBar: true, backgroundColor: "#fafaf8",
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
    if (!win || event.sender !== win.webContents || !event.senderFrame || event.senderFrame !== win.webContents.mainFrame
      || event.senderFrame.url !== pathToFileURL(index).href) return { error: "ACCESS_DENIED" };
    try {
      if (op === "tutorial") { launch(true, args.lang); return {}; }
      if (op === "chat") { openChat(); return {}; }
      if (op === "create") {
        let root = null;
        if (args.choose) {
          const selection = await dialog.showOpenDialog(win, { properties: ["openDirectory"] });
          if (selection.canceled) return { value: null };
          root = selection.filePaths[0];
        }
        args = { name: args.name, root };
      }
      return { value: await get().command(op, args) };
    } catch (e) { return { error: /^[A-Z][A-Z0-9_]{1,64}$/.test(e.code) ? e.code : "INVALID_REQUEST" }; }
  });
  app.once("will-quit", () => { void control?.close(); });
  return { open: () => launch(false), tool };
}

module.exports = { createArchitectureWindow, architectureTool };
