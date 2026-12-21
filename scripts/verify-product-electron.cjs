"use strict";

// Run as an Electron entry point. Only a fresh throwaway HOME may host the real main process.
const { app, webContents, dialog } = require("electron");
const { enableTestMockKeychain } = require("../test/helpers/electron-mock-keychain");
enableTestMockKeychain(app);
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const assert = require("node:assert/strict");
const home = os.homedir();
assert.match(home, /^(?:\/private)?\/tmp\/character-product\.[\w-]+\/home$/);
assert.equal(process.env.HOME, home);
const organization = process.env.VERIFY_ORGANIZATION;
const receipt = path.join(home, "organization-check.json");
if (organization === "restore") assert.ok(fs.existsSync(receipt));
else assert.equal(fs.existsSync(path.join(home, ".clawd")), false);
for (const key of Object.keys(process.env)) {
  if (/^(CODEX_|CLAUDE_|COPILOT_|GEMINI_|ANTIGRAVITY_|XDG_|CLAWD_|CHARACTER_OS_)/.test(key)) delete process.env[key];
}
const profile = organization ? path.join(home, "organization-profile") : fs.mkdtempSync(path.join(home, "profile-"));
if (organization === "seed") fs.mkdirSync(profile);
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
// Exercise native NSWindow close and asynchronous macOS Space transitions.
// Keep the real main process, IPC boundaries, settings and state listener in use.
async function checkWindows({ shell, studio, health }) {
  const koffi = require("koffi");
  const objc = koffi.load("/usr/lib/libobjc.A.dylib");
  const selector = objc.func("void *sel_registerName(const char *name)");
  const get = objc.func("objc_msgSend","void *",["void *","void *"]);
  const schedule = objc.func("objc_msgSend","void",["void *","void *","void *","void *","bool"]);
  const main = workbench.getWindow();
  const events = [];
  const query=objc.func("objc_msgSend","bool",["void *","void *"]);
  const nativeState=w=>{
    const n=get(w.getNativeWindowHandle().readBigUInt64LE(),selector("window"));
    return {space:query(n,selector("isOnActiveSpace")),ordered:query(n,selector("isVisible")),key:query(n,selector("isKeyWindow"))};
  };
  function observe(win,label) {
    for (const e of ["focus","show","hide","close","closed","enter-full-screen","leave-full-screen"]) {
      win.on(e,()=>events.push(label+"."+e));
    }
  }
  observe(main,"main");
  app.on("activate",(_,visible)=>events.push("activate:"+visible));
  const cls=objc.func("void *objc_getClass(const char *)");
  const ns=get(cls("NSApplication"),selector("sharedApplication"));
  const number=objc.func("objc_msgSend","long",["void *","void *"]);
  async function fullscreen(win,on) {
    assert.equal(win.isFullScreen(),!on);
    const done = new Promise(resolve=>win.once(on?"enter-full-screen":"leave-full-screen",resolve));
    console.log("Full screen",on,nativeState(win),events.slice(-5));
    win.setFullScreen(on);
    await Promise.race([done,delay(5000).then(()=>{throw Error("No native fullscreen event: "+on);})]);
    await delay(850);
    assert.equal(win.isFullScreen(),on);
    assert.equal(win.isSimpleFullScreen(),false);
    assert.equal(Number(number(ns,selector("activationPolicy"))),0);
    const native=get(win.getNativeWindowHandle().readBigUInt64LE(),selector("window"));
    assert.equal(Boolean(Number(number(native,selector("styleMask"))) & 16384),on);
    if(on)assert.ok(Number(number(ns,selector("currentSystemPresentationOptions"))) & 1024);
    assert.ok(win.isVisible());
  }
  async function close(win) {
    const view=win.getNativeWindowHandle().readBigUInt64LE();
    const native=get(view,selector("window"));
    schedule(native,selector("performSelectorOnMainThread:withObject:waitUntilDone:"),selector("performClose:"),null,false);
    await until(()=>!win.isVisible() && !win.isFullScreen());
    await delay(700);
    assert.ok(!win.isVisible());
    await health();
  }
  try {
    await until(()=>main.isVisible());
    await shell.executeJavaScript('document.querySelector("[data-module=settings]").click()');
    await until(()=>find("settings.html"));
    const settings=find("settings.html");
    await until(()=>settings.executeJavaScript('!!window.settingsAPI'));
    await shell.executeJavaScript('document.querySelector("[data-module=architecture]").click()');
    const pet=async enabled=>{
      assert.equal((await settings.executeJavaScript(`settingsAPI.update("desktopCompanion",${enabled})`)).status,"ok");
      await until(()=>Boolean(find("hit.html"))===enabled);
    };
    await pet(true);
    await fullscreen(main,true);
    await pet(false);
    await delay(600);
    assert.equal(main.isFullScreen(),true);
    await fullscreen(main,false);
    console.log("PASS native style, presentation, Dock activation and companion on/off");
    await fullscreen(main,true);
    await fullscreen(main,false);
    assert.equal(main.contentView.children[1].webContents,studio);
    await fullscreen(main,true);
    // Move between two real full-screen Spaces, without keyboard shortcuts
    // or switching to any other user application.
    const other=new (require("electron").BrowserWindow)({width:560,height:400,show:false});
    await other.loadURL("about:blank");
    other.show();
    await delay(900);
    await fullscreen(other,true);
    await until(()=>!nativeState(main).space&&nativeState(other).space);
    assert.ok(main.isFullScreen());
    main.focus();
    await until(()=>nativeState(main).space&&!nativeState(other).space);
    await delay(850);
    assert.ok(main.isFullScreen());
    assert.equal(Number(number(ns,selector("activationPolicy"))),0);
    console.log("PASS switched native Spaces and returned to full-screen Studio");
    other.destroy();
    await delay(850);
    const pop=workbench.popOutModule("architecture");
    observe(pop,"pop");
    await until(()=>pop.isVisible());
    await delay(850);
    const before=nativeState(main);
    console.log("before",before,nativeState(pop));
    const begin=events.length;
    await close(pop);
    assert.ok(main.isFullScreen());
    assert.equal(main.contentView.children.length,1);
    assert.ok(!events.slice(begin).includes("main.focus"));
    const after=nativeState(main);
    console.log("after",after,nativeState(pop));
    assert.equal(after.key,false);
    assert.equal(after.ordered,before.ordered);
    if(!before.space)assert.ok(!after.space);
    assert.ok(workbench.getState().closedPopouts.includes("architecture"));
    assert.ok(await shell.executeJavaScript('!document.getElementById("popout-card").hidden'));
    workbench.focusPopOut("architecture");
    await until(()=>pop.isVisible());
    assert.equal(pop.contentView.children[0].webContents,studio);
    await delay(800);
    await close(main);
    assert.ok(nativeState(pop).ordered);
    await fullscreen(pop,true);
    await close(pop);
    assert.ok(!main.isVisible());
    workbench.reopenWorkbench();
    await until(()=>main.isVisible());
    assert.ok(!pop.isVisible());
    assert.equal(main.contentView.children.length,1);
    await shell.executeJavaScript('document.querySelector("#btn-dock-popout").click()');
    await until(()=>main.contentView.children.length===2);
    assert.equal(main.contentView.children[1].webContents,studio);
    assert.ok(!workbench.isModulePoppedOut("architecture"));
    await fullscreen(main,true);
    await close(main);
    assert.ok(!studio.isDestroyed());
    app.emit("activate",{},false);
    await until(()=>main.isVisible());
    assert.equal(main.contentView.children[1].webContents,studio);
    assert.equal(main.isFullScreen(),false);
    for(const id of ["workspace","workspace","chat","settings","memory"]) {
      workbench.selectModule(id);
      await delay(350);
      const page=main.contentView.children[1].webContents;
      const other=workbench.popOutModule(id);
      await until(()=>other.isVisible());
      await delay(320);
      await close(other);
      assert.equal(main.contentView.children.length,1);
      assert.ok(workbench.getState().closedPopouts.includes(id));
      workbench.dockModule(id);
      assert.equal(main.contentView.children[1].webContents,page);
    }
    assert.deepEqual(errors,[]);
    console.log("PASS native close, fullscreen exit, explicit reopen and dock, all five surfaces, HTTP listener");
    app.quit();
  } finally { console.log(events.join(" ")); }
}


async function verify() {
  await until(() => find("architecture-studio/index.html") && find("shell/shell.html"));
  const shell = find("shell/shell.html");
  const active = () => shell.executeJavaScript('document.querySelector(".is-active")?.dataset.module');
  await until(async () => await active() === "architecture");
  assert.ok(!find("index.html") && !find("hit.html"));
  const studio = find("architecture-studio/index.html");
  if (organization) {
    await require("./verify-organization.cjs")({studio, shell, active, find, delay, until, receipt, organization, main:workbench.getWindow()});
    assert.deepEqual(errors,[]);
    return app.quit();
  }
  await until(() => studio.executeJavaScript('!!document.querySelector("[data-action=new]")'));
  await studio.executeJavaScript('document.querySelector("[data-action=new][data-arg=manual]").click()');
  await until(() => studio.executeJavaScript('!!document.querySelector("#cv .world")'));
  const project = await studio.executeJavaScript('localStorage.getItem("as-project")');
  assert.ok(project);
  const loaded = new Promise(resolve => studio.once("did-finish-load", resolve));
  studio.reload();
  await loaded;
  await until(() => studio.executeJavaScript('!!document.querySelector("#cv .world")'));
  assert.equal(await studio.executeJavaScript('localStorage.getItem("as-project")'), project);
  const runtime = path.join(home, ".clawd", "runtime.json");
  await until(() => fs.existsSync(runtime));
  const {port} = JSON.parse(fs.readFileSync(runtime));
  const health = async () => assert.equal((await fetch("http://127.0.0.1:" + port + "/state")).status, 200);
  await health();
  console.log("PASS Architecture cold start, no companion, live hook listener");
  if (checkLifecycle) return checkWindows({shell,studio,health});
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
setTimeout(() => fail("Timeout"),90000).unref();
// Capture the real instance to inject a local read-only notification, with no CLI call.
let permission;
const init = require("../src/permission");
require.cache[require.resolve("../src/permission")].exports = Object.assign(ctx => (permission = init(ctx)), init);
const checkLifecycle = process.platform==="darwin" && process.env.VERIFY_WINDOW_LIFECYCLE==="1";
let workbench;
if (checkLifecycle || organization) {
  const api=require("../src/workbench-window");
  const create=api.createWorkbenchWindow;
  api.createWorkbenchWindow=opts=>(workbench=create(opts));
}
require("../src/main");
app.whenReady().then(verify).catch(fail);
