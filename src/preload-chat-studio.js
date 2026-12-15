"use strict";

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("characterStudioHost", {
  platform: process.platform,
  invoke: (action, payload) => ipcRenderer.invoke(`studio:${action}`, payload),
  streamReady: () => ipcRenderer.send("studio:stream-ready"),
  onChanged: (listener) => {
    const wrapped = (_event, state) => listener(state);
    ipcRenderer.on("studio:changed", wrapped);
    return () => ipcRenderer.removeListener("studio:changed", wrapped);
  },
  onStream: (listener) => {
    const wrapped = (_event, patch) => listener(patch);
    ipcRenderer.on("studio:stream", wrapped);
    return () => ipcRenderer.removeListener("studio:stream", wrapped);
  },
  onFocusInput: (listener) => {
    const wrapped = () => listener();
    ipcRenderer.on("studio:focus-input", wrapped);
    return () => ipcRenderer.removeListener("studio:focus-input", wrapped);
  },
  onOpenMemory: (listener) => {
    const wrapped = () => listener();
    ipcRenderer.on("studio:open-memory", wrapped);
    return () => ipcRenderer.removeListener("studio:open-memory", wrapped);
  },
  onWorkbenchMode: (listener) => {
    const wrapped = (_event, payload) => listener(payload);
    ipcRenderer.on("studio:workbench-mode", wrapped);
    return () => ipcRenderer.removeListener("studio:workbench-mode", wrapped);
  },
});
