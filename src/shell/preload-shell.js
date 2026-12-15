"use strict";

const { contextBridge, ipcRenderer } = require("electron");

const stateListeners = new Set();

ipcRenderer.on("workbench:state", (_event, payload) => {
  for (const cb of stateListeners) {
    try {
      cb(payload);
    } catch (err) {
      console.warn("characterShell state listener failed:", err);
    }
  }
});

contextBridge.exposeInMainWorld("characterShell", {
  platform: process.platform,
  getState: () => ipcRenderer.invoke("workbench:get-state"),
  selectModule: (moduleId, options = {}) => ipcRenderer.invoke("workbench:select-module", { module: moduleId, ...options }),
  popOutModule: (moduleId) => ipcRenderer.invoke("workbench:pop-out-module", { module: moduleId }),
  dockModule: (moduleId) => ipcRenderer.invoke("workbench:dock-module", { module: moduleId }),
  focusPopOut: (moduleId) => ipcRenderer.invoke("workbench:focus-pop-out", { module: moduleId }),
  setTheme: (theme) => ipcRenderer.invoke("workbench:set-theme", { theme }),
  setLang: (lang) => ipcRenderer.invoke("workbench:set-lang", { lang }),
  onState: (cb) => {
    if (typeof cb !== "function") return () => {};
    stateListeners.add(cb);
    return () => stateListeners.delete(cb);
  },
});
