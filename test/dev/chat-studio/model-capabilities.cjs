"use strict";

// Run with Electron. No desktop client, credential store or real model requests.
const { app, BrowserWindow, ipcMain, nativeTheme, screen } = require("electron");
const { enableTestMockKeychain } = require("../../helpers/electron-mock-keychain");
enableTestMockKeychain(app);
const assert = require("node:assert/strict");
const { once } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createChatService } = require("../../../src/chat-service");
const { createChatStudioWindow } = require("../../../src/chat-studio-window");

const root = fs.mkdtempSync(path.join(os.tmpdir(), "studio-effort-"));
app.setPath("userData", root);
app.dock?.hide();
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const sent = [];
global.fetch = async (url, options) => {
  assert.equal(url, "https://api.deepseek.com/chat/completions");
  sent.push(JSON.parse(options.body));
  return Response.json({ model: "deepseek-flash", choices: [{ message: { content: "OK" } }] });
};

async function run() {
  await app.whenReady();
  const chatService = createChatService({ app, getLang: () => "zh" });
  const profile = { baseUrl: "https://api.deepseek.com", apiKey: "", clearKey: false, systemPrompt: "" };
  chatService.saveModel({ ...profile, model: "deepseek-flash", effort: "low" });
  chatService.saveModel({ ...profile, model: "deepseek-v4-pro", effort: "max" });
  chatService.saveModel({ ...profile, model: "unknown" });
  const studio = createChatStudioWindow({ app, ipcMain, nativeTheme, screen, chatService, getLang: () => "zh",
    BrowserWindow: class {
      constructor(options) {
        const win = new BrowserWindow({ ...options, show: false, width: 740, height: 540 });
        for (const action of ["show", "showInactive", "focus", "moveTop"]) win[action] = () => {};
        return win;
      }
    },
  });
  studio.open();
  const win = studio.getWindow();
  const wc = win.webContents;
  await once(wc, "did-finish-load");
  const js = code => wc.executeJavaScript(code);
  const until = async code => {
    for (let i = 0; i < 80; i++) { if (await js(code)) return; await wait(30); }
    throw Error("UI timeout " + code);
  };
  await js('window.q = id => document.getElementById(id); window.menu = q("composer-effort");void 0;');
  await until('menu.options.length === 5');
  assert.deepEqual(await js("Array.from(menu.options, v=>v.value)"), ["", "none", "low", "high", "max"]);
  assert.equal(await js('menu.closest(".composer-toolbar").contains(q("btn-model-trigger")) && menu.offsetWidth > 0 && document.body.scrollWidth <= innerWidth'), true);
  await js('menu.value="none";menu.dispatchEvent(new Event("change"));');
  await until('!menu.disabled && menu.value==="none"');
  assert.equal(chatService.coreModels().profiles[0].effort, "low");
  await js('q("composer-input").value="1 + 1";q("composer-input").dispatchEvent(new Event("input"));q("composer-form").requestSubmit()');
  await until('document.querySelector(".msg-model-stamp") !== null && !menu.disabled');
  assert.deepEqual(sent[0].thinking, { type: "disabled" });
  assert.equal(sent[0].reasoning_effort, undefined);
  for (const [index, name] of [[1,"deepseek-v4-pro"], [2,"unknown"]]) {
    await js('q("btn-model-trigger").click()');
    await until('q("model-popover").getBoundingClientRect().top >= 0 && q("model-popover").offsetHeight > 0');
    await js('q("model-popover").querySelectorAll(".pop-item")[' + index + '].click()');
    await until('q("topbar-model-name").textContent === "' + name + '"');
    if (index === 1) {
      assert.equal(await js("menu.value"), "");
      assert.match(await js("menu.options[0].textContent"), /max/);
    } else assert.equal(await js("menu.offsetWidth"), 0);
  }
  await js('q("btn-model-trigger").click();q("model-popover").querySelectorAll(".pop-item")[4].click()');
  await until('!q("model-modal-backdrop").hidden && q("modal-effort").disabled');
  await js('q("modal-profile-select").selectedIndex=0;q("modal-profile-select").dispatchEvent(new Event("change"))');
  await until('!q("modal-effort").disabled && q("modal-effort").value==="low"');
  await js('q("modal-base-url").value="https://gateway.example/v1";q("modal-base-url").dispatchEvent(new Event("input"))');
  await until('!q("custom-capabilities").hidden && q("modal-effort").options.length === 1');
  await js('q("custom-mapping").value="deepseek";q("custom-mapping").dispatchEvent(new Event("change",{bubbles:true}));q("custom-levels").querySelector("[value=max]").click()');
  await until('q("modal-effort").options.length===2 && q("modal-effort").options[1].value==="max"');
  assert.equal(sent.length, 1);
  win.destroy();
  console.log("PASS Studio composer, session override, tool-free mock request, model switch, unknown capability");
}

run().then(() => app.exit(0), error => { console.error(error.message, error.stack); app.exit(1); });
