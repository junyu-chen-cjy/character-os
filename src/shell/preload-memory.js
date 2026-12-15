"use strict";

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("dashboardAPI", {
  memoryOnly: true,
  workspaceAction: payload => ipcRenderer.invoke("workbench:memory-action", payload),
  onMemoryUpdated: callback => ipcRenderer.on("workbench:memory-updated", () => callback()),
  onEnvironment: callback => ipcRenderer.on("workbench:memory-env", (_event, env) => callback(env)),
});
