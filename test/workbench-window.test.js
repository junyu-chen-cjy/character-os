"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { EventEmitter } = require("node:events");
const { pathToFileURL } = require("node:url");
const { createWorkbenchWindow } = require("../src/workbench-window");
const { createMemorySurface } = require("../src/workbench-memory");

test("upgrades studio appearance and persists only workbench state, without opening a window", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "workbench-state-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, "chat"));
  const legacy = path.join(root, "chat", "studio-state.json");
  const original = JSON.stringify({ themePreference: "dark", lastSessionId: "old" });
  fs.writeFileSync(legacy, original);
  let lang = "zh";
  function create() {
    const app = Object.assign(new EventEmitter(), { getPath: () => root });
    const nativeTheme = { themeSource: "system" };
    const host = createWorkbenchWindow({
      app, electron: {}, nativeTheme,
      getLang: () => lang,
      setLang: async value => { await Promise.resolve(); lang = value; },
      getWorkspaceView: () => "projects",
    });
    return { host, nativeTheme };
  }
  const { host, nativeTheme } = create();
  assert.equal(nativeTheme.themeSource, "dark");
  assert.equal(host.getWindow(), null);
  assert.equal((await host.setGlobalLang("en")).lang, "en");
  await assert.rejects(host.setGlobalLang("unknown"));
  host.setThemePreference("light");
  host.noteWorkspaceSubView("memory");
  host.flushState();
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, "workbench-state.json"))).lastWorkspaceSubView, "projects");
  assert.equal(create().nativeTheme.themeSource, "light");
  assert.equal(fs.readFileSync(legacy, "utf8"), original);
});

test("only the exact memory view and frame can dispatch whitelisted memory actions", () => {
  let invoke;
  const ipcMain = { handle(channel, handler) {
    assert.equal(channel, "workbench:memory-action");
    invoke = handler;
  } };
  const frame = { url: pathToFileURL(path.resolve(__dirname, "../src/dashboard.html")).href };
  const sender = Object.assign(new EventEmitter(), {
    mainFrame: frame, isDestroyed: () => false, loadFile() {}, setWindowOpenHandler() {},
  });
  class View {
    constructor({ webPreferences }) {
      assert.ok(webPreferences.sandbox && webPreferences.contextIsolation && !webPreferences.nodeIntegration);
      this.webContents = sender;
    }
  }
  const memory = createMemorySurface({ ipcMain, runAction: payload => payload.type });
  const event = { sender, senderFrame: frame };
  const list = { type: "memory-list" };
  assert.throws(() => invoke(event, list));
  memory.ensureEmbeddedView({ WebContentsView: View });
  assert.equal(invoke(event, list), list.type);
  assert.throws(() => invoke({ ...event, sender: {} }, list));
  assert.throws(() => invoke({ ...event, senderFrame: { ...frame } }, list));
  assert.throws(() => invoke(event, { type: "open-command" }));
  frame.url += "?other";
  assert.throws(() => invoke(event, list));
});
