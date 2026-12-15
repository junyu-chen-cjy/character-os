"use strict";

const { contextBridge, ipcRenderer } = require("electron");

const stateListeners = new Set();
const visibilityListeners = new Set();
const telemetryListeners = new Set();

ipcRenderer.on("pet-halo:state", (_event, payload) => {
  for (const cb of stateListeners) {
    try { cb(payload); } catch {}
  }
});

ipcRenderer.on("pet-halo:visibility", (_event, payload) => {
  for (const cb of visibilityListeners) {
    try { cb(payload); } catch {}
  }
});

ipcRenderer.on("pet-halo:telemetry-updated", () => {
  for (const cb of telemetryListeners) {
    try { cb(); } catch {}
  }
});

contextBridge.exposeInMainWorld("petHaloAPI", {
  getTelemetry: () => ipcRenderer.invoke("pet-halo:get-telemetry"),
  getState: () => ipcRenderer.invoke("pet-halo:get-state"),
  setHovering: (hovering) => ipcRenderer.send("pet-halo:hover-surface", { surface: "halo", hovered: !!hovering }),
  reportLayout: (metrics) => ipcRenderer.send("pet-halo:layout", metrics),
  openCommand: () => ipcRenderer.invoke("pet-halo:action", { type: "open-command" }),
  openArchitecture: () => ipcRenderer.invoke("pet-halo:action", { type: "open-architecture" }),
  openChatStudio: () => ipcRenderer.invoke("pet-halo:action", { type: "open-chat-studio" }),
  openWorkspace: (view) => ipcRenderer.invoke("pet-halo:action", { type: "open-workspace", view }),
  launchClient: (clientId) => ipcRenderer.invoke("pet-halo:action", { type: "launch-client", clientId }),
  onState: (cb) => {
    if (typeof cb !== "function") return () => {};
    stateListeners.add(cb);
    return () => stateListeners.delete(cb);
  },
  onVisibility: (cb) => {
    if (typeof cb !== "function") return () => {};
    visibilityListeners.add(cb);
    return () => visibilityListeners.delete(cb);
  },
  onTelemetryUpdated: (cb) => {
    if (typeof cb !== "function") return () => {};
    telemetryListeners.add(cb);
    return () => telemetryListeners.delete(cb);
  },
});
