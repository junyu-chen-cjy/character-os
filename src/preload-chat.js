"use strict";

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("chat", {
  get: () => ipcRenderer.invoke("chat:get"),
  select: id => ipcRenderer.invoke("chat:select", id),
  rename: value => ipcRenderer.invoke("chat:rename", value),
  remove: value => ipcRenderer.invoke("chat:delete", value),
  search: query => ipcRenderer.invoke("chat:search", query),
  regenerate: id => ipcRenderer.invoke("chat:regenerate", id),
  create: () => ipcRenderer.invoke("chat:create"),
  send: text => ipcRenderer.invoke("chat:send", text),
  stop: () => ipcRenderer.invoke("chat:stop"),
  setDefaultModel: id => ipcRenderer.invoke("chat:default-model", id),
  testModel: value => ipcRenderer.invoke("chat:test-model", value),
  selectModel: id => ipcRenderer.invoke("chat:select-model", id),
  deleteModel: value => ipcRenderer.invoke("chat:delete-model", value),
  listModels: value => ipcRenderer.invoke("chat:list-models", value),
  saveModel: model => ipcRenderer.invoke("chat:save-model", model),
  openLink: url => ipcRenderer.invoke("chat:open-link", url),
  confirmTool: payload => ipcRenderer.invoke("chat:confirm-tool", payload),
  openFile: payload => ipcRenderer.invoke("chat:open-file", payload),
  resize: height => ipcRenderer.send("chat:resize", height),
  dragStart: () => ipcRenderer.send("chat:drag-start"),
  dragMove: () => ipcRenderer.send("chat:drag-move"),
  dragEnd: () => ipcRenderer.send("chat:drag-end"),
  dismiss: () => ipcRenderer.send("chat:dismiss"),
  blurred: () => ipcRenderer.send("chat:blurred"),
  debugLog: payload => ipcRenderer.send("chat:debug-log", payload),
  onChanged: listener => ipcRenderer.on("chat:changed", (_event, state) => listener(state)),
  onOpenModelSettings: listener => ipcRenderer.on("chat:open-model-settings", () => listener()),
  onFocusInput: listener => ipcRenderer.on("chat:focus-input", () => listener()),
});
