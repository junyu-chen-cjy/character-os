"use strict";

// Run with Electron, not Node. No desktop integration, model calls or user profile.
const { app, ipcMain, BrowserWindow, BaseWindow, nativeTheme, screen, dialog } = require("electron");
const { enableTestMockKeychain } = require("../test/helpers/electron-mock-keychain");
enableTestMockKeychain(app);
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const profile = fs.mkdtempSync(path.join(app.getPath("temp"), "character-workbench-"));
app.setPath("userData", profile);
app.setPath("sessionData", profile);
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const { i18n } = require("../src/i18n");
const { getDefaults } = require("../src/prefs");
const errors = [];
app.on("web-contents-created", (_event, wc) => {
  wc.on("preload-error", (_e, _file, err) => errors.push(err.message));
  wc.on("console-message", (details) => {
    if (details.level === "error") errors.push(details.message);
  });
});
async function check() {
  const proof=process.env.CHARACTER_SOURCE_PROOF;
  const hybridProof=process.env.CHARACTER_HYBRID_PROOF;
  if (proof) {
    assert.match(proof,/^\/private\/tmp\/character-source\.[a-zA-Z0-9_-]+$/);
    const {DatabaseSync,backup}=require("node:sqlite");
    const db=new DatabaseSync(path.join(proof,"studio.sqlite"),{readOnly:true});
    try {
      const rows=db.prepare("select snapshot from mas_runs").all();
      assert.equal(rows.length,1);
      const r=JSON.parse(rows[0].snapshot);
      assert.equal(r.state,"completed");
      assert.equal(r.durable.delivery.kind,"source");
      assert.equal(r.projectId,path.join(proof,"project"));
      const root=path.join(profile,"mas");
      fs.mkdirSync(root,{recursive:true});
      await backup(db,path.join(root,"studio.sqlite"));
    } finally { db.close(); }
    const {contents,tests}=require("./verify-source-handoff.cjs");
    assert.equal(require("../src/mas/source-acceptance").verify(contents(path.join(proof,"project")),tests,2).passed,7);
  }
  if (hybridProof) {
    assert.match(hybridProof,/^\/private\/tmp\/character-hybrid-prod\.[a-zA-Z0-9._-]+$/);
    const {DatabaseSync,backup}=require("node:sqlite");
    const db=new DatabaseSync(path.join(hybridProof,"studio.sqlite"),{readOnly:true});
    try {
      const rows=db.prepare("select snapshot from mas_runs").all();
      assert.equal(rows.length,1);
      const r=JSON.parse(rows[0].snapshot);
      assert.equal(r.state,"completed");
      assert.equal(r.durable.delivery.kind,"source");
      assert.equal(r.hybrid.reworks.length,1);
      assert.equal(r.hybrid.transfers.length,1);
      const root=path.join(profile,"mas");
      fs.mkdirSync(root,{recursive:true});
      await backup(db,path.join(root,"studio.sqlite"));
    } finally { db.close(); }
  }
  let lang = "zh";
  const getLang = () => lang;
  const getI18n = () => ({ lang, translations: i18n[lang] });
  const getSessionSnapshot = () => ({ sessions: [] });
  const deps = { app, BrowserWindow, nativeTheme, screen, ipcMain, getLang, isAppQuitting: () => false };
  const chatService = require("../src/chat-service").createChatService({ app, getLang });
  const chat = require("../src/chat-studio-window").createChatStudioWindow({ ...deps, chatService });
  let available=false, fixtureCalls=0;
  const hold=Promise.withResolvers();
  const profileFixture = { profileId: "local", name: "Fixture", model: "controlled", identity:"controlled",
    provider:"fixture", endpointOrigin:"https://fixture.invalid", supportedEfforts:[], capabilities:{tools:true} };
  const architecture = require("../src/architecture-window").createArchitectureWindow({
    ...deps, dialog, catalog: () => ({
      listProfiles: () => [profileFixture], resolveRoleBinding: () => profileFixture,
      defaultSelection:profileFixture, capabilitiesFor:()=>profileFixture.capabilities,
      model: async () => {
        if(!available) errors.push("Unexpected model call");
        if (++fixtureCalls===1) {
          await hold.promise;
          return {content:"",toolCalls:[{id:"once",name:"text_digest",arguments:'{"text":"checkpoint"}'}]};
        }
        return {content:"Durable UI result"};
      },
    }),
    scheduling: { interval: 0, observations: () => [
      { pool: require("../src/mas/resource-scheduler").apiPool(profileFixture), minutes: 300, at: Date.now(), remaining: available?90:0 },
      { pool: "antigravity-gemini", minutes: 300, at: Date.now(), remaining: 0, resetAt: Date.now() + 60000 },
    ] },
  });
  const dashboard = require("../src/dashboard")({ app, getI18n, getSessionSnapshot });
  const settings = require("../src/settings-window")(deps);
  let reads = 0;
  const memory = require("../src/workbench-memory").createMemorySurface({
    ipcMain, runAction: ({ type }) => {
      assert.equal(type, "memory-list");
      reads++;
      return { status: "ok", items: [] };
    },
  });
  // Supply empty read-only fixtures for services owned by the pet process.
  const snapshot = () => ({ ...getDefaults(), lang });
  let state = {};
  const fixtures = {
    "dashboard:get-i18n": getI18n, "dashboard:get-snapshot": getSessionSnapshot,
    "dashboard:get-workspace-context": () => ({}), "dashboard:quick-pending": () => null,
    "dashboard:get-session-history": () => [], "dashboard:workspace-action": (_, action) => {
      if (action.type === "resource-schedule") return architecture.resourceReport();
      if (action.type === "save-ui-state") {
        state = { ...state, ...action.state };
        host.noteWorkspaceSubView(state.view);
      }
      return { status: "ok", state };
    },
    "settings:get-snapshot": event => {
      assert.equal(event.sender, settings.getWindow().webContents);
      assert.equal(event.senderFrame, event.sender.mainFrame);
      return snapshot();
    },
    "settings:get-about-info": () => ({ version: app.getVersion() }),
    "settings:character-network": () => null,
    "settings:memory-get": () => null, "settings:list-themes": () => [], "settings:list-agents": () => [],
    "settings:get-text-scale-context": () => null, "settings:get-size-context": () => null,
  };
  for (const [key, handler] of Object.entries(fixtures)) ipcMain.handle(key, handler);
  const providers = { chat, dashboard, architecture, memory, settings };
  const host = require("../src/workbench-window").createWorkbenchWindow({
    ...deps, providers, setLang: next => {
      lang = next;
      dashboard.sendI18n();
      settings.getWebContents()?.send("settings-changed", { changes: { lang }, snapshot: snapshot() });
    },
  });
  // Drive the compact pet surface through its real sandboxed preload.
  const halo = new BrowserWindow({
    show: false, frame: false, width: 304, height: 340,
    webPreferences: { sandbox: true, preload: path.resolve(__dirname, "../src/preload-pet-halo.js") },
  });
  ipcMain.handle("pet-halo:get-state", () => ({ lang: "en" }));
  const requests = [];
  ipcMain.handle("pet-halo:action", (event, { type }) => {
    assert.equal(event.sender, halo.webContents);
    requests.push(type);
  });
  await halo.loadFile(path.resolve(__dirname, "../src/pet-halo.html"));
  await delay(120);
  const clipped = await halo.webContents.executeJavaScript(`Array.from(document.querySelectorAll(".dock-btn span"))
    .filter(el => el.scrollWidth > el.clientWidth).map(el => el.textContent)`);
  assert.deepEqual(clipped, []);
  await halo.webContents.executeJavaScript('["btnArchitecture","btnWorkspace","btnChatStudio"].forEach(id => document.getElementById(id).click())');
  await delay(60);
  assert.deepEqual(requests, ["open-architecture", "open-workspace", "open-chat-studio"]);
  const win = host.open({ module: "chat" });
  halo.destroy();
  const shell = host.getShellWebContents();
  const js = async (wc, expr) => {
    try { return await wc.executeJavaScript(expr); }
    catch (err) {
      console.error("Failed step",expr.trim().slice(0,180),await wc.executeJavaScript("document.body.innerText.slice(-200)"));
      throw err;
    }
  };
  const click = selector => js(shell, `document.querySelector('${selector}').click()`);
  const modules = ["chat", "architecture", "workspace", "memory", "settings"];
  const pages = {};
  await delay(700);
  if(process.env.STUDIO_MAC_INPUT) {
    await require('./verify-studio-input.cjs').verify({win,shell,host,providers,profile});
    assert.deepEqual(errors,[]);return;
  }
  for (const id of modules) {
    await click(`[data-module="${id}"]`);
    await delay(480);
    const wc = pages[id] = providers[id === "workspace" ? "dashboard" : id].getWebContents();
    const text = await js(wc, "document.body.innerText.trim().slice(0,90)");
    console.log(id, wc.id, text.replaceAll("\n", " "));
    assert.ok(text.length > 4);
    assert.equal(host.getActiveModule(), id);
    assert.equal(win.contentView.children.length, 2);
    assert.equal(win.contentView.children[1].webContents, wc);
    assert.equal(win.contentView.children[1].getBounds().x, id==="architecture"?0:host.RAIL_WIDTH);
    assert.equal(BaseWindow.getAllWindows().filter(w => w.isVisible()).length, 1);
    const image = await wc.capturePage().catch(async err=>{
      if (!err.message.includes("display surface")) throw err;
      win.show();win.focus();wc.invalidate();
      await delay(600);
      return wc.capturePage();
    });
    assert.ok(image.getSize().width > 0);
    if (process.env.WORKBENCH_SHOTS) {
      fs.writeFileSync(path.join(process.env.WORKBENCH_SHOTS, id + ".png"), image.resize({width:640}).toPNG());
      if (id === "chat") {
        const rail = await shell.capturePage({ x: 0, y: 0, width: host.RAIL_WIDTH, height: win.getContentSize()[1] });
        fs.writeFileSync(path.join(process.env.WORKBENCH_SHOTS, "rail.png"), rail.resize({width:host.RAIL_WIDTH}).toPNG());
      }
    }
    if (id === "settings") {
      host.open({ module: "settings", tab: "models" });
      await delay(180);
      assert.ok(await js(wc, 'document.getElementById("content").innerText.includes("模型")'));
    }
    if (id === "architecture") {
      await js(wc, `{
        if(document.querySelector("#projectMenu"))document.querySelector("[data-action=newSpace]").click();
      }`);
      await delay(240);
      await js(wc, `{
        document.querySelector('[data-action="new"][data-arg="manual"]').click();
        const input = document.querySelector('dialog input[name="name"]');
        input.value = "Workbench-91";
        input.form.requestSubmit();
      }`);
      await delay(280);
      assert.equal(await js(wc, 'document.querySelector("#toolbar").innerText.includes("Workbench-91")'), true);
      const resources = async (tab = "sched") => {
        await js(wc, `document.querySelector("#projectMenu").click();document.querySelector("[data-action=settings]").click()`);
        await delay(180);
        if (tab !== "basic") {
          await js(wc, `document.querySelector("dialog[open] [data-action=psTab][data-arg=${tab}]").click()`);
          await delay(140);
        }
        if (tab === "sched") assert.ok(await js(wc, 'document.querySelector("dialog[open]").innerText.includes("共享额度池耗尽")'));
      };
      await resources("sched");
      assert.equal(await js(wc,'document.querySelector("select[name=takeover]").selectedOptions[0].text'),"禁止自动交接");
      await js(wc, 'document.querySelector("dialog[open] [data-action=psTab][data-arg=basic]").click()');
      await delay(140);
      await js(wc, '{const form=document.querySelector("dialog form");form.elements.calls.value="3";form.requestSubmit();}');
      await delay(180);
      await js(wc, 'document.querySelector("dialog form").requestSubmit()');
      await delay(240);
      await resources("basic");
      assert.equal(await js(wc, 'document.querySelector("dialog form").elements.calls.value'), "3");
      await js(wc, 'document.querySelector("dialog [data-action=close]").click()');
      await js(wc, `{
        if (!document.querySelector("[data-action=add]")) document.querySelector("[data-action=fly]").click();
        document.querySelector("[data-action=add]").click();
        const form = document.querySelector("dialog form");
        form.elements.namedItem("name").value="Review";
        form.elements.profile.value="local";
        form.requestSubmit();
      }`);
      await delay(180);
      await js(wc, 'document.querySelector("dialog form").requestSubmit()');
      await delay(240);
      await js(wc, `{
        if (!document.querySelector("[data-action=start][data-arg=api]")) document.querySelector("#ibody [data-action=inspAdv]").click();
        document.querySelector("[data-action=start][data-arg=api]").click();
        const form = document.querySelector("dialog form");
        form.elements.goal.value="Controlled wait";
        form.requestSubmit();
      }`);
      await delay(250);
      for (const action of ["pause","resume","cancel"]) {
        if (action !== "pause") await resources();
        assert.ok(await js(wc, 'document.querySelector("dialog[open]").innerText.includes("Review")'));
        await js(wc, `document.querySelector("dialog [data-action=schedule][data-arg=${action}]").click()`);
        await delay(160);
      }
      assert.equal(architecture.resourceReport().jobs.find(job=>job.name==="Workbench-91").state,"cancelled");
      await js(wc, `{
        if (!document.querySelector("[data-action=add]")) document.querySelector("[data-action=fly]").click();
        document.querySelector("[data-action=add]").click();
        const form = document.querySelector("dialog form");
        form.elements.namedItem("name").value="Receiver";
        form.elements.profile.value="local";
        form.requestSubmit();
      }`);
      await delay(180);
      await js(wc, 'document.querySelector("dialog form").requestSubmit()');
      await delay(240);
      await js(wc,'document.querySelector("[data-action=node]").click()');
      available=true;
      await js(wc, `{
        if (!document.querySelector("[data-action=start][data-arg=api]")) document.querySelector("#ibody [data-action=inspAdv]").click();
        document.querySelector("[data-action=start][data-arg=api]").click();
        const form = document.querySelector("dialog form");
        form.elements.goal.value="Controlled checkpoint";
        form.requestSubmit();
      }`);
      await delay(340);
      assert.equal(fixtureCalls,1);
      await js(wc,'document.querySelector("[data-action=control][data-arg=pause]").click()');
      await delay(180);
      hold.resolve();
      await delay(1300);
      assert.equal(architecture.resourceReport().jobs.find(job=>job.name==="Workbench-91").execution.state,"user-paused");
      assert.ok(await js(wc,'document.body.innerText.includes("最近保存")'));
      await js(wc,'document.querySelector("[data-action=control][data-arg=resume]").click();document.querySelector("dialog form").requestSubmit()');
      await delay(1300);
      assert.equal(architecture.resourceReport().jobs.find(job=>job.name==="Workbench-91").execution.state,"completed");
      assert.equal(fixtureCalls,2);
      assert.ok(await js(wc,'document.body.innerText.includes("Durable UI result")'));
      await js(wc,`{
        document.querySelector("[data-action=handoff]").click();
        const form=document.querySelector("dialog form");
        form.elements.reason.value="Review request"; form.requestSubmit();
      }`);
      await delay(1400);
      assert.match(await js(wc,'document.body.innerText'),/等待合适资源[\s\S]*交接包与证据/);
      await js(wc,'document.querySelector("[data-action=cancelH]").click()');
      await delay(250);
      assert.ok(await js(wc,'document.body.innerText.includes("已取消")'));
      assert.equal(fixtureCalls,2);
      await js(wc,'document.querySelector("[data-action=tab][data-arg=planned]").click()');
      await delay(180);
      assert.ok(await js(wc,`(()=>{
        if (!document.querySelector("[data-action=add]")) document.querySelector("[data-action=fly]").click();
        document.querySelector("[data-action=add]").click();
        const form=document.querySelector("dialog form");
        form.querySelector("details").open=true;
        form.elements.driver.value="programmable";
        form.elements.driver.dispatchEvent(new Event("change"));
        return !form.elements.sourceWrite.checked && form.innerText.includes("隔离的模块副本") && form.elements.proposePatch.checked===false && form.innerText.includes("允许宿主核验后写入 SQL 提案");
      })()`),"programmable source and SQL grants require explicit opt-in");
      await js(wc,'document.querySelector("dialog[open]").close()');
      await js(wc,'document.querySelector(".node").click();document.querySelector("[data-action=connect]").click();document.querySelectorAll(".node")[1].click()');
      await delay(200);
      await js(wc,'document.querySelector("dialog[open] form").requestSubmit()');
      await delay(260);
      assert.equal(await js(wc,'document.querySelectorAll(".edge.comm").length'),1);
      await js(wc,`{
        document.querySelector("[data-action=node]").click();
        if (!document.querySelector("[data-action=start][data-arg=hybrid]")) document.querySelector("#ibody [data-action=inspAdv]").click();
        document.querySelector("[data-action=start][data-arg=hybrid]").click();
        const form=document.querySelector("dialog form");
        form.elements.goal.value="Controlled hybrid";
        form.elements.criterion.value="Return one result each";
        form.elements.after1.checked=true;
        form.requestSubmit();
      }`);
      await delay(1200);
      const organization=architecture.resourceReport().jobs.find(job=>job.name==="Workbench-91");
      assert.equal(organization.hybrid?.branches.length,2,await js(wc,"document.body.innerText.slice(-400)"));
      assert.equal(organization.state,"completed");
      assert.equal(fixtureCalls,4);
      assert.match(await js(wc,"document.body.innerText"),/组织与任务分支[\s\S]*依赖 Review/);
      console.log("PASS: hybrid organization, dependent execution and live projection");
      assert.ok(await js(wc,'!!document.querySelector("#stream .msg")'));
      if (process.env.WORKBENCH_SHOTS) await require("./verify-studio-input.cjs").capture(shell,wc,"studio-live");
      await js(wc,'document.querySelector("[data-action=dock][data-arg=\\"dock.replay\\"]").click()');
      assert.ok(await js(wc,'document.querySelector("#seek")?.max > 0 && !document.querySelector("[data-action=control]")'));
      await js(wc,'document.querySelector("[data-action=tab][data-arg=live]").click()');
      await delay(240);
      if (proof) {
        await js(wc,'[...document.querySelectorAll("[data-action=project]")].find(n=>n.innerText.includes("Inventory reconciliation")).click()');
        await delay(240);
        await js(wc,'document.querySelector("[data-action=node]").click();document.querySelector("[data-action=start][data-arg=source]").click()');
        assert.ok(await js(wc,'!document.querySelector("dialog form").elements.allowWrite.checked && document.querySelector("dialog").innerText.includes("src/main.mjs")'));
        await js(wc,'document.querySelector("dialog[open]").close();document.querySelector("[data-action=tab][data-arg=live]").click()');
        await delay(260);
        await js(wc,'document.querySelector("[data-action=messages]").click()');
        const view=await js(wc,'document.body.innerText');
        for (const part of ["重命名","src/totals.mjs","模块构建通过","本地测试通过 7"]) assert.ok(view.includes(part),part);
        console.log("PASS: source scopes, verified changes and receipt history");
      }
      if (hybridProof) {
        await js(wc,'[...document.querySelectorAll("[data-action=project]")].find(n=>n.innerText.includes("TaskDesk")).click()');
        await delay(260);
        await js(wc,'document.querySelector("[data-action=tab][data-arg=live]").click()');
        await delay(260);
        await js(wc,'document.querySelector("[data-action=messages]").click()');
        await delay(180);
        const view=await js(wc,'document.body.innerText');
        for (const part of ["Overall Coordinator","Engineering Planner","Independent Quality Auditor","Successor Developer (Codex)","Rework #1","Re-Verify #1","模块构建通过","本地测试通过 9","src/query.mjs","src/ui.mjs"]) {
          assert.ok(view.includes(part), "Architecture Live missing: " + part);
        }
        console.log("PASS: Architecture Live matches real Phase 9.5.2 hybrid production record");
      }
    }
    if (id === "chat") assert.equal(await js(wc, 'getComputedStyle(document.querySelector(".sidebar-footer")).display'), "none");
    if (id === "chat") await js(wc, `{
      const input = document.querySelector(".composer-textarea");
      input.value = "draft-91"; input.dispatchEvent(new Event("input", {bubbles:true}));
    }`);
    if (id === "workspace") {
      await js(wc, 'document.querySelector("[data-ws-view=quotas]").click();document.querySelector("#wsResources summary").click()');
      await delay(250);
      assert.match(await js(wc, 'document.querySelector("#wsResourceRows").innerText'), /Antigravity · Gemini.*共享额度池耗尽/);
      assert.match(await js(wc, 'document.querySelector("#wsResourceRows").innerText'), /Receiver.*依赖 Review/);
      if (proof) {
        const report=await js(wc,'document.querySelector("#wsResourceRows").innerText');
        for (const part of ["src/totals.mjs","交接包 SHA-256","构建通过 · 测试通过 7"]) assert.ok(report.includes(part),part);
        console.log("PASS: Workspace relay and verification evidence");
      }
      if (hybridProof) {
        const report=await js(wc,'document.querySelector("#wsResourceRows").innerText');
        for (const part of ["TaskDesk","Overall Coordinator","Successor Developer (Codex)","Rework #1","Re-Verify #1","交接包 SHA-256","构建通过 · 测试通过 9","src/query.mjs"]) {
          assert.ok(report.includes(part), "Workspace resource panel missing: " + part);
        }
        console.log("PASS: Workspace resource panel matches real Phase 9.5.2 hybrid production record");
      }
      await js(wc, 'document.querySelector("[data-ws-view=sessions]").click()');
    }
    if (id === "memory") await js(wc, 'document.querySelector("#wsMemoryPanel input").value="filter-91"');
  }
  assert.ok(reads > 0);
  const initial = host.getEffectiveTheme();
  await click("#btn-theme");
  await click("#btn-lang");
  await delay(300);
  assert.equal(lang, "en");
  assert.notEqual(host.getEffectiveTheme(), initial);
  for (const id of modules) {
    await click(`[data-module="${id}"]`);
    await delay(160);
    const [text, theme] = await js(pages[id], `[document.body.innerText,
      document.documentElement.dataset.theme || (matchMedia("(prefers-color-scheme:dark)").matches ? "dark" : "light")]`);
    assert.ok(text.includes({chat:"Character OS",workspace:"Sessions",architecture:"AI connections",memory:"Memory",settings:"General"}[id]), id);
    assert.equal(theme, host.getEffectiveTheme(), id);
    if (id === "workspace") {
      assert.equal(await js(shell, 'document.querySelectorAll(".rail .rb[data-module]:not([hidden])").length === 1 && document.querySelector(".rail").offsetWidth === innerWidth'), true);
    }
    await click("#btn-popout");
    await delay(190);
    const other = host.getPopOutWindow(id);
    assert.ok(other?.isVisible(), id);
    assert.equal(other.contentView.children[0].webContents, pages[id]);
    assert.equal(win.contentView.children.length, 1);
    if (id === "memory") {
      await click('[data-module="workspace"]');
      await delay(130);
      assert.equal(win.contentView.children[1].webContents, pages.workspace);
      assert.ok(other.isVisible());
      await click('[data-module="memory"]');
    }
    if (id === "chat" || id === "workspace") {
      other.close();
      await delay(140);
      assert.ok(!other.isVisible());
      assert.ok(host.getState().closedPopouts.includes(id));
      assert.equal(win.contentView.children.length, 1);
      await click("#btn-focus-popout");
      await delay(180);
      assert.ok(other.isVisible());
      assert.equal(other.contentView.children[0].webContents, pages[id]);
    }
    await click("#btn-popout");
    await delay(180);
    assert.equal(host.getPopOutWindow(id), null);
    assert.equal(win.contentView.children[1].webContents, pages[id]);
  }
  assert.ok(await js(pages.settings, 'document.getElementById("content").innerText.includes("Models")'));
  assert.ok((await js(pages.architecture, 'document.querySelector("#toolbar").innerText')).includes(hybridProof ? "TaskDesk" : proof ? "Inventory reconciliation" : "Workbench-91"));
  assert.equal(await js(pages.chat, 'document.querySelector(".composer-textarea").value'), "draft-91");
  assert.equal(await js(pages.workspace, 'document.getElementById("wsBody").dataset.view'), "sessions");
  assert.equal(await js(pages.memory, 'document.querySelector("#wsMemoryPanel input").value'), "filter-91");
  win.close();
  await delay(80);
  assert.equal(win.isVisible(), false);
  assert.equal(host.open(), win);
  host.flushState();
  assert.equal(JSON.parse(fs.readFileSync(path.join(profile, "workbench-state.json"))).activeModule, "settings");
  assert.deepEqual(errors, []);
  console.log("PASS: five views, pop-out, dock, appearance, language, state and reopen");
}
const timeout = setTimeout(() => app.exit(2), process.env.STUDIO_MAC_INPUT?60000:30000);
app.whenReady().then(check).then(() => {
  clearTimeout(timeout);
  app.exit(0);
}).catch(err => {
  console.error(err, errors);
  app.exit(1);
});
