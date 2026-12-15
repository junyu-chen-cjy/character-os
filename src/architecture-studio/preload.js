"use strict";
const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("architecture", { command: (op, args) => ipcRenderer.invoke("architecture:command", op, args) });
