"use strict";

const path = require("node:path");
const { pathToFileURL } = require("node:url");

const page = path.join(__dirname, "dashboard.html");
const url = pathToFileURL(page).href;
const actions = new Set(["memory-list", "memory-create", "memory-update", "memory-delete", "memory-export", "memory-consolidate"]);

// Reuse Dashboard's memory editor without granting this view session or quota IPC.
function createMemorySurface({ ipcMain, runAction }) {
  let view;
  let environment;
  ipcMain.handle("workbench:memory-action", (event, payload) => {
    const wc = view?.webContents;
    if (!wc || wc.isDestroyed() || event.sender !== wc || !event.senderFrame
        || event.senderFrame !== wc.mainFrame || event.senderFrame.url !== url || !actions.has(payload?.type)) {
      throw new Error("Invalid memory action or caller");
    }
    return runAction(payload);
  });

  function send(channel, value) {
    const wc = view?.webContents;
    if (wc && !wc.isDestroyed() && wc.getURL() === url) wc.send(channel, value);
  }
  function publish() {
    if (environment) send("workbench:memory-env", environment);
  }
  function ensureEmbeddedView({ WebContentsView }) {
    if (view && !view.webContents.isDestroyed()) return view;
    view = new WebContentsView({ webPreferences: {
      sandbox: true, contextIsolation: true, nodeIntegration: false,
      preload: path.join(__dirname, "shell", "preload-memory.js"),
    } });
    const wc = view.webContents;
    wc.setWindowOpenHandler(() => ({ action: "deny" }));
    wc.on("will-navigate", event => event.preventDefault());
    wc.on("did-finish-load", publish);
    void wc.loadFile(page);
    return view;
  }

  return {
    ensureEmbeddedView,
    getEmbeddedView: () => view,
    getWebContents: () => view?.webContents,
    syncEnvironment(env) { environment = env; publish(); },
    notifyMemoryUpdated: () => send("workbench:memory-updated", null),
  };
}

module.exports = { createMemorySurface };
