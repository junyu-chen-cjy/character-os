"use strict";
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("architecture", {
  command: (op, args) => ipcRenderer.invoke("architecture:command", op, args),
  onEnv: (cb) => {
    if (typeof cb !== "function") return () => {};
    const handler = (_event, env) => cb(env);
    ipcRenderer.on("architecture:env", handler);
    return () => ipcRenderer.removeListener("architecture:env", handler);
  },
});
