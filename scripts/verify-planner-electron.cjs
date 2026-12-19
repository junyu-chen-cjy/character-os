"use strict";
// Isolated Studio with the production IPC boundary. Only --subscription permits one Codex turn.
const {app,BrowserWindow,ipcMain,dialog}=require("electron");
const assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path");
const {createArchitectureWindow}=require("../src/architecture-window");
const dir=fs.mkdtempSync(path.join(app.getPath("temp"),"character-planner-"));
app.setPath("userData",dir);
app.setPath("sessionData",dir);
const subscription=process.argv.includes("--subscription");
let calls=0;
const profile={profileId:"isolated",provider:"fixture",name:"Fixture",model:"controlled",hasKey:true,
  identity:"controlled",effort:"low",supportedEfforts:["low"],capabilities:{tools:true}};
const catalog=()=>({listProfiles:()=>[profile],defaultSelection:profile,resolveRoleBinding:()=>profile,
  capabilitiesFor:()=>profile.capabilities,model:async()=>{
    assert.ok(!subscription && ++calls===1);
    return {content:JSON.stringify({roles:[{id:"fix",name:"Reviewer",layer:"L2",responsibility:"Explain arithmetic defect",
      owner:"",after:[],binding:"primary",tools:[]}],links:[],criteria:["twice(3) should return 6"],concurrency:1,
      supervision:"Human checks example",rationale:"A single calculation",risks:[],
      analysis:{complexity:"small",scale:"one expression",skills:["arithmetic"],deliverables:["recommendation"],
        resources:[],independentAudit:false,discussionRounds:0,protocol:"Return a note",reworkLimit:0,
        onFailure:"Explain missing input",conflicts:[],alternatives:[]},
      tasks:[{role:"fix",work:"Explain the minimal fix",inputs:["expression"],outputs:["recommendation"],
        acceptance:"Include a failing example",reviewOf:[],calls:1,libraryId:"",reason:"No files needed"}]})};
  }});
async function main() {
  const host=createArchitectureWindow({app,ipcMain,dialog,BrowserWindow,catalog,scheduling:{interval:0}});
  const win=host.open(),wc=win.webContents;
  const js=code=>wc.executeJavaScript(code);
  const until=async (code,ms=5000)=>{
    const end=Date.now()+ms;
    while (Date.now()<end) {
      if (await js(code)) return;
      await new Promise(r=>setTimeout(r,100));
    }
    throw Error(code+" "+await js('document.querySelector("dialog")?.innerText?.slice(0,450)'));
  };
  await new Promise(resolve=>wc.once("did-finish-load",resolve));
  await js(`window.el=s=>document.querySelector(s);window.click=s=>el(s).click();
    window.submit=()=>el("dialog form").requestSubmit();window.setField=(k,v)=>{
      const e=el("dialog form").elements[k];e.value=v;e.dispatchEvent(new Event("change"));};void 0;`);
  await until('el("[data-action=new]")!==null');
  await js('click("[data-action=new]");setField("name","Isolated");setField("mode","manual");submit()');
  await until('!!el("#toolbar [data-action=planner]")');
  await js('click("[data-action=add]");setField("name","Reviewer");submit()');
  await until('!!el("dialog pre")');
  await js('submit()');
  await until('!!el(".node") && !el("dialog").open');
  await js('click("[data-action=tab][data-arg=template]")');
  await until('!!el("[data-action=blueprint]")');
  await js('click("[data-action=blueprint]");submit()');
  await until('!el("dialog").open');
  await js('click("#toolbar [data-action=planner]")');
  await until('!!el("[data-action=planTemplates]")');
  await js('click("[data-action=planTemplates]");click("dialog [data-action=load]");submit()');
  await until('!!el("dialog pre")');
  await js("submit()");
  await until('!el("dialog").open && el("#toolbar [data-action=planner]").textContent.match(/Template|模板/)');
  assert.equal(calls,0);
  await js('click("[data-action=new]");setField("name","Design");setField("goal","Identify a minimal fix and regression check for this bug: twice(x) returns x + 1 instead of x * 2. Deliver a short written recommendation only. No file changes.");setField("mode","automatic");submit()');
  await until('!!el("dialog [name=primary]")');
  if (subscription) {
    await until('!!el("[name=primaryModel]")',35000);
    await js(`setField("primaryModel",${JSON.stringify(process.env.DESIGN_CODEX_MODEL)});setField("primaryEffort","low")`);
    assert.equal(await js('el("[name=primaryEffort]").value'),"low");
  } else {
    await js('setField("primary","api");click("[name=allowApi]")');
  }
  await js("submit()");
  await until('!!el("[data-action=planEdit]") || (!!el("dialog [data-action=planConfig]") || !!el("#error")?.textContent)',115000);
  assert.ok(await js('!!el("[data-action=planEdit]")'),await js('el("dialog").innerText.slice(0,400)'));
  await js('click("[data-action=planEdit]");setField("name0","Reviewer A");submit()');
  await until('!!el("[data-action=planEdit]")');
  await js('submit()');
  await until('!el("dialog").open && document.querySelectorAll(".node").length>0');
  const summary=await js(`architecture.command("snapshot",{id:localStorage.getItem("as-project")}).then(({value:v})=>({
    mode:v.project.mode,state:v.planner.state,roles:v.project.roles.map(r=>r.layer),calls:v.planner.calls,
    complexity:v.project.design.analysis.complexity,tasks:v.project.design.jobs.length,warnings:v.planner.warnings,
    name:v.project.roles[0].name,model:v.project.roles[0].model,tokens:v.planner.receipts[0].tokens,history:v.history.length}))`);
  assert.equal(summary.state,"accepted");
  assert.equal(summary.tasks,summary.roles.length);
  assert.ok(summary.tasks<=2);
  assert.equal(summary.name,"Reviewer A");
  assert.equal(summary.calls,1);
  assert.equal(summary.history,0);
  console.log({subscription,summary});
}
app.whenReady().then(main).then(()=>app.quit(),err=>{console.error(err);app.exit(1);});
app.on("quit",()=>fs.rmSync(dir,{recursive:true,force:true}));
