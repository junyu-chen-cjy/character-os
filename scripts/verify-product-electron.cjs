"use strict";

// Run as an Electron entry point. Only a fresh throwaway HOME may host the real main process.
const { app, webContents, dialog } = require("electron");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const assert = require("node:assert/strict");
const home = os.homedir();
assert.match(home, /^(?:\/private)?\/tmp\/character-product\.[\w-]+\/home$/);
assert.equal(process.env.HOME, home);
assert.equal(fs.existsSync(path.join(home, ".clawd")), false);
for (const key of Object.keys(process.env)) {
  if (/^(CODEX_|CLAUDE_|COPILOT_|GEMINI_|ANTIGRAVITY_|XDG_|CLAWD_|CHARACTER_OS_)/.test(key)) delete process.env[key];
}
const profile = fs.mkdtempSync(path.join(home, "profile-"));
app.setPath("home", home);
for (const key of ["appData","userData","sessionData"]) app.setPath(key, profile);
process.argv.push("--user-data-dir=" + profile);
app.setLoginItemSettings = () => {};
app.setAsDefaultProtocolClient = () => false;
const errors = [];
app.on("web-contents-created", (_, wc) => {
  wc.on("preload-error", (_e, _f, err) => errors.push(err.message));
  wc.on("console-message", event => {
    if (event.level === "error") errors.push(event.message);
  });
});
function fail(error) {
  console.error(error, errors, webContents.getAllWebContents().map(w=>w.getURL()));
  app.exit(1);
}
process.on("uncaughtException", fail);
process.on("unhandledRejection", fail);
dialog.showErrorBox = (title, error) => fail(new Error(title + error));
const find = file => webContents.getAllWebContents().find(w => w.getURL().split("?")[0].endsWith("/src/" + file));
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check) {
  for (let i=0; i<100; i++) {
    if (await check()) return;
    await delay(100);
  }
  throw new Error("Timed out: " + check);
}
async function verify() {
  await until(() => find("architecture-studio/index.html") && find("shell/shell.html"));
  const shell = find("shell/shell.html");
  const active = () => shell.executeJavaScript('document.querySelector(".is-active")?.dataset.module');
  await until(async () => await active() === "architecture");
  assert.ok(!find("index.html") && !find("hit.html"));
  const studio = find("architecture-studio/index.html");
  await until(() => studio.executeJavaScript('!!document.querySelector("[data-action=new]")'));
  await studio.executeJavaScript('document.querySelector("[data-action=new]").click()');
  await studio.executeJavaScript('document.querySelector("#sheet input[name=name]").value="Isolated product check"; document.querySelector("#sheet form").requestSubmit()');
  await until(() => studio.executeJavaScript('!!document.querySelector(".studio-wrap")'));
  const project = await studio.executeJavaScript('localStorage.getItem("as-project")');
  assert.ok(project);
  const loaded = new Promise(resolve => studio.once("did-finish-load", resolve));
  studio.reload();
  await loaded;
  await until(() => studio.executeJavaScript('!!document.querySelector(".studio-wrap")'));
  assert.equal(await studio.executeJavaScript('localStorage.getItem("as-project")'), project);
  const runtime = path.join(home, ".clawd", "runtime.json");
  await until(() => fs.existsSync(runtime));
  const {port} = JSON.parse(fs.readFileSync(runtime));
  const health = async () => assert.equal((await fetch("http://127.0.0.1:" + port + "/state")).status, 200);
  await health();
  console.log("PASS Architecture cold start, no companion, live hook listener");
  await shell.executeJavaScript('document.querySelector("[data-module=settings]").click()');
  await until(() => find("settings.html"));
  const settings = find("settings.html");
  await until(() => settings.executeJavaScript('document.body.innerText.includes("AGPL-3.0-only")'));
  assert.ok(await settings.executeJavaScript('document.body.innerText.includes("Orbit")'));
  const update = (key,value) => settings.executeJavaScript(`settingsAPI.update(${JSON.stringify(key)}, ${JSON.stringify(value)})`);
  assert.equal((await update("startupModule","invalid")).status,"error");
  assert.equal((await update("startupModule","memory")).status,"ok");
  assert.equal(await settings.executeJavaScript('settingsAPI.getSnapshot().then(s=>s.startupModule)'),"memory");
  for (let i=0;i<2;i++) {
    assert.equal((await update("desktopCompanion",true)).status,"ok");
    await until(() => find("index.html") && find("hit.html"));
    await delay(700);
    const objects = await find("index.html").executeJavaScript('[...document.querySelectorAll("object,img")].map(o=>[o.data||o.src,o.naturalWidth||o.contentDocument?.documentElement?.tagName])');
    assert.ok(objects.some(([url,tag])=>url.includes("themes/orbit/") && (tag==="svg" || tag>0)),JSON.stringify(objects));
    assert.equal((await update("desktopCompanion",false)).status,"ok");
    await until(() => !find("index.html") && !find("hit.html"));
    assert.equal(await active(),"settings");
    await health();
  }
  permission.showCodexNotifyBubble({sessionId:"local-notice",command:"fixture"});
  await until(() => find("bubble.html"));
  permission.clearCodexNotifyBubbles("local-notice");
  app.emit("second-instance", {}, [process.execPath]);
  await until(async () => await active() === "memory");
  await delay(600);
  assert.deepEqual(errors,[]);
  console.log("PASS Settings, two mount/unmount cycles, listener, standalone notification and chosen startup module");
  app.quit();
}
setTimeout(() => fail("Timeout"),35000).unref();
// Capture the real instance to inject a local read-only notification, with no CLI call.
let permission;
const init = require("../src/permission");
require.cache[require.resolve("../src/permission")].exports = Object.assign(ctx => (permission = init(ctx)), init);
require("../src/main");
app.whenReady().then(verify).catch(fail);
