"use strict";
// Isolated Studio with the production IPC boundary. Only --subscription permits one Codex turn.
const {app,BrowserWindow,ipcMain,dialog}=require("electron");
const { enableTestMockKeychain } = require("../test/helpers/electron-mock-keychain");
enableTestMockKeychain(app);
const assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path");
const {createArchitectureWindow}=require("../src/architecture-window");
const dir=fs.mkdtempSync(path.join(app.getPath("temp"),"character-planner-"));
app.setPath("userData",dir);
app.setPath("sessionData",dir);
const subscription=process.argv.includes("--subscription");
const observer=process.argv.includes("--observer"),gate=Promise.withResolvers(),instructions=[];
const library=process.argv.includes("--library");
const evolution=process.argv.includes("--evolution");
let calls=0,reviewTarget;
const profile={profileId:"isolated",provider:"fixture",name:"Fixture",model:"controlled",hasKey:true,
  identity:"controlled",effort:"low",supportedEfforts:["low"],capabilities:{tools:true}};
const catalog=()=>({listProfiles:()=>[profile],defaultSelection:profile,resolveRoleBinding:()=>profile,
  capabilitiesFor:()=>profile.capabilities,model:async ctx=>{
    if (observer) {
      instructions.push(JSON.stringify(ctx.messages));
      if (++calls===1) await gate.promise;
      return {content:"4",usage:{total:25}};
    }
    if (library) return {content:"checked "+(++calls),usage:{total:50}};
    if (evolution) {
      calls++;
      return {content:calls===1?JSON.stringify({evolution:{reason:"Missing review",benefit:"Verify correctness",
        evidence:"One calculation",affected:[reviewTarget],change:{kind:"add",name:"Audit",layer:"L2",target:reviewTarget,
          source:reviewTarget,work:"Check sums"}}}):"checked",usage:{total:100}};
    }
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
  wc.on("console-message",e=>{if(e.level==="error") console.error("renderer",e.message,e.lineNumber);});
  const js=code=>wc.executeJavaScript(code);
  const until=async (code,ms=5000)=>{
    const end=Date.now()+ms;
    while (Date.now()<end) {
      if (await js(code)) return;
      await new Promise(r=>setTimeout(r,100));
    }
    if(evolution) console.log(calls,await js('cmd("snapshot").then(s=>JSON.stringify([s.error,s.run?.state,s.evolution?.requests,s.hybrid?.branches.map(b=>[b.name,b.reason]),el("[data-action=evShow]")?.textContent]))'));
    if (observer) console.log(await js('document.querySelector("#toasts").textContent+" "+document.querySelector("#ibody")?.innerText?.slice(0,200)'));
    throw Error(code+" "+await js('document.querySelector("dialog")?.innerText?.slice(0,450)'));
  };
  await new Promise(resolve=>wc.once("did-finish-load",resolve));
  await js(`window.el=s=>document.querySelector(s);window.click=s=>el(s).click();
    window.submit=()=>el("dialog form").requestSubmit();window.setField=(k,v)=>{
      const e=el("dialog form").elements[k];e.value=v;e.dispatchEvent(new Event("change"));};void 0;`);
  await until('el("[data-action=new]")!==null');
  await js('el("#homeGoal").value="Check 2 + 2";click("[data-action=new][data-arg=manual]")');
  await until('!!el("#cv .world")');
  if (observer) {
    const selectNode=async i=>{
      const rect=await js(`(()=>{const n=document.querySelectorAll(".node")[${i}].getBoundingClientRect();return {x:Math.round(n.x+n.width/2),y:Math.round(n.y+n.height/2)}})()`);
      for(const type of ["mouseDown","mouseUp"]) wc.sendInputEvent({type,button:"left",clickCount:1,...rect});
    };
    await js(`window.snap=()=>architecture.command("snapshot",{id:localStorage.getItem("as-project")}).then(x=>x.value);
      (async()=>{
        let p=(await snap()).project;
        const apply=async change=>{
          const call=async(op,args)=>{const res=await architecture.command(op,{id:p.id,version:p.version,change,...args});
            if(res.error)throw Error(res.error);return res.value;};
          p=await call("apply",{hash:(await call("preview")).hash});
        };
        for(const name of ["Source","Reader"])await apply({action:"role",value:{name,layer:name==="Source"?"L1":"L2",responsibility:"Provide values",profileId:"isolated",model:"controlled",effort:"low",inherit:false}});
        await apply({action:"workflow",role:p.roles[1].id,work:"Read the value",criteria:"Give a result",after:[p.roles[0].id],communicates:[p.roles[0].id],delegates:[]});
        click("[data-action=tab][data-arg=planned]");
      })()`);
    await until('document.querySelectorAll(".node").length===2');
    await js('click("#projectMenu");click("[data-action=versionHistory]")');
    await until('!!el("dialog[open] [data-action=obsRevision]")');
    await js('click("dialog[open] [data-action=obsRevision]")');
    await until('!!el("dialog[open] details")');
    await js('click("dialog [data-action=close]");click("[data-action=launch]");submit()');
    await until('!el("dialog").open && !!el("[data-query=actor]")');
    await new Promise(r=>setTimeout(r,420));
    await selectNode(1);
    await until('!!el("[data-action=obsAdvise]")');
    await js('document.querySelectorAll(".node-chat")[0].click()');
    assert.equal(await js('el(".insp-title h3").textContent'),"Source");
    await js('document.querySelectorAll(".node-chat")[1].click()');
    assert.equal(await js('el(".insp-title h3").textContent'),"Reader");
    await until('!!el("[data-action=obsAdvise]")');
    await js('click("[data-action=obsAdvise]");setField("message","Observe marker X42");submit()');
    await until('!el("dialog").open && snap().then(s=>s.run.events.some(e=>e.source==="human"))');
    gate.resolve();
    await until('snap().then(s=>s.run.state==="completed")');
    await js('click("[data-action=tab][data-arg=live]")');
    await until('!!el("[data-action=messages]")');
    await js('click("[data-action=messages]")');
    await until('!!el("[data-query=type] option[value=human\\\\.guidance]")');
    await js(`const filter=el("[data-query=type]");filter.value="human.guidance";filter.dispatchEvent(new Event("change"))`);
    await until('!!el("[data-event=human\\\\.guidance]")');
    assert.equal(await js('!!el("[data-event=attempt\\\\.started]")'),false);
    await js(`click('[data-action=dock][data-arg="dock.replay"]')`);
    await until('!!el("#seek") && !el("[data-action=control]")');
    assert.equal(calls,2);
    assert.equal(instructions[0].includes("Observe marker X42"),false);
    assert.ok(instructions[1].includes("Observe marker X42"));
    console.log("Studio: scoped workflow, revision, live pointer, advice, filtered read-only replay; controlled turns",calls);
    return;
  }
  if(library){
    await js(`window.snap=()=>architecture.command("snapshot",{id:localStorage.getItem("as-project")}).then(x=>x.value);
      click("[data-action=pull]")`);
    await until('!!el("[data-action=saveMember]")');
    await js('click("[data-action=memberAI][data-arg=api]")');
    await until('!!el("[data-action=memberAI][data-arg=api].on")');
    await js('click("[data-action=memberPanel][data-arg=adv]")');
    assert.equal(await js('el("[data-member=model]").value'),"isolated");
    await js('const effort=el("[data-member=effort]");effort.value="low";effort.dispatchEvent(new Event("change",{bubbles:true}))');
    await until('snap().then(s=>s.project.roles[0].effort==="low")');
    await js('click("[data-action=saveMember]")');
    await until('snap().then(s=>s.library.length===1)');
    await js(`click('[data-action=page][data-arg="nav.lab"]')`);
    await until('document.querySelectorAll(".tpl").length===6');
    await js(`click('[data-action=libTemplate][data-arg*="preset-factory"]')`);
    await until('!!el("dialog[open] [type=submit]")');
    await js("submit()");
    await until('document.querySelectorAll(".node").length===6 && !el("dialog").open');
    assert.equal(calls,0);
    await js('click("#projectMenu");click("[data-action=blueprint]")');
    await until('!!el("dialog[open] [name=name]")');
    await js('setField("name","Personal team");submit()');
    await until('!el("dialog").open');
    await js(`click('[data-action=page][data-arg="nav.lab"]')`);
    await until('document.querySelectorAll(".tpl").length===7');
    await js('click(".tpl")');
    await until('!!el("dialog[open] [type=submit]")');
    await js("submit()");
    await until('!el(".tpl")&&document.activeElement===el("#goalIn2")');
    assert.equal(calls,0);
    await js('el("#goalIn2").value="Test delivery";el("#goalIn2").dispatchEvent(new Event("input",{bubbles:true}));el("#goalIn2").dispatchEvent(new Event("change",{bubbles:true}));click("[data-action=launch]")');
    await until('!!el("dialog[open] [type=submit]")');
    await js("submit()");
    await until('snap().then(s=>s.run?.state==="completed")');
    assert.equal(calls,6);
    console.log("Studio library: manual pull, capture, direct draft, controlled Hybrid receipt",
      await js("snap().then(s=>s.hybrid.receipt.tasks.length)"));
    return;
  }
  if (evolution) {
    reviewTarget=await js(`(async()=>{
      const id=localStorage.getItem("as-project");
      window.cmd=async(op,args={})=>{const result=await architecture.command(op,{id,...args});if(result.error)throw Error(result.error);return result.value};
      let p=(await cmd("snapshot")).project;
      for(const name of ["Lead","Reader"]) {
        const change={action:"role",value:{name,layer:"L1",profileId:"isolated",model:"controlled",effort:"low",inherit:false}};
        const version=p.version;
        p=await cmd("apply",{change,version,hash:(await cmd("preview",{change,version})).hash});
      }
      return p.roles[0].id;
    })()`);
    await js('click("[data-action=tab][data-arg=planned]")');
    await until('document.querySelectorAll(".node").length===2');
    await js('click("#projectMenu");click("[data-action=moreProjectActions]")');
    await until('!!el("dialog[open] [data-action=evPolicy]")');
    await js('click("dialog[open] [data-action=evPolicy]");setField("mode","review");["proposers","targets","sources"].forEach(k=>click("dialog [name="+k+"]"));click("dialog [name=layers][value=L2]");submit()');
    await until('!!el("dialog[open] [type=submit]")&&!el("[name=proposers]")');
    await js("submit()");
    await until('!el("dialog").open');
    await js(`cmd("snapshot").then(({project:p})=>cmd("start",{version:p.version,type:"hybrid",goal:"Evaluate 2 + 2",criteria:["Answer 4"],
      jobs:p.roles.map(r=>({role:r.id,work:"Calculate 2 + 2"})),confirm:true}))`);
    await js('click("[data-action=tab][data-arg=live]")');
    await until('cmd("snapshot").then(s=>s.evolution?.requests.some(x=>x.state==="pending"))');
    await js('click("[data-action=tab][data-arg=live]")');
    await new Promise(r=>setTimeout(r,300));
    await js('click("#projectMenu");click("[data-action=moreProjectActions]")');
    await until('el("dialog[open] [data-action=evShow]")?.textContent.includes("•")');
    await js('click("dialog[open] [data-action=evShow]")');
    await until('!!el("dialog [data-action=evEdit]")');
    await js('click("dialog [data-action=evEdit]");setField("work","Verify calculation");submit()');
    await until('!!el("dialog [data-action=evAccept]")');
    await js('click("dialog [data-action=evAccept]")');
    await until('document.querySelectorAll("dialog [data-action=evReplay]").length===2');
    await js('click("dialog [data-action=evReplay]")');
    await until('document.querySelectorAll(".node").length===2 && !!el("#seek")');
    await js('click("[data-action=tab][data-arg=live]")');
    await until('document.querySelectorAll(".node").length===3');
    const result=await js('cmd("snapshot").then(s=>[s.evolution.version,s.run.state,s.evolution.requests.map(x=>x.state)])');
    assert.deepEqual(result,[2,"completed",["superseded","applied"]]);
    assert.equal(calls,3);
    calls=0;
    await js(`cmd("snapshot").then(({project:p})=>cmd("start",{version:p.version,type:"hybrid",goal:"Evaluate again",criteria:["Answer 4"],
      jobs:p.roles.map(r=>({role:r.id,work:"Calculate 2 + 2"})),confirm:true}))`);
    await js('click("[data-action=tab][data-arg=live]")');
    await until('cmd("snapshot").then(s=>s.evolution?.requests.some(x=>x.state==="pending"))');
    await js('click("[data-action=tab][data-arg=live]")');
    await new Promise(r=>setTimeout(r,300));
    await js('click("#projectMenu");click("[data-action=moreProjectActions]")');
    await until('el("dialog[open] [data-action=evShow]")?.textContent.includes("•")');
    await js('click("dialog[open] [data-action=evShow]")');
    await until('!!el("dialog [data-action=evReject]")');
    await js('click("dialog [data-action=evReject]")');
    await until('cmd("snapshot").then(s=>s.run.state==="completed" && s.evolution.requests[0]?.state==="rejected")');
    assert.equal(calls,2);
    console.log({result,rejected:true});return;
  }
  await js('el("dialog").close();click("#projectMenu");click("[data-action=discardDraft]");submit()');
  await until('!!el("[data-action=new]")');
  await js('el("#homeGoal").value="Identify a minimal fix and regression check for this bug: twice(x) returns x + 1 instead of x * 2. Deliver a short written recommendation only. No file changes.";click("[data-action=new][data-arg=automatic]")');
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
  assert.ok(await js('architecture.command("snapshot",{}).then(s=>s.value.projects.length===0&&s.value.draft?.id===localStorage.getItem("as-project"))'));
  assert.equal(summary.tasks,summary.roles.length);
  assert.ok(summary.tasks<=2);
  assert.equal(summary.name,"Reviewer A");
  assert.equal(summary.calls,1);
  assert.equal(summary.history,0);
  if(!subscription){
    await js('click("#projectMenu");click("[data-action=discardDraft]");submit()');
    await until('!!el("#homeGoal")');
    assert.ok(await js('architecture.command("snapshot",{}).then(s=>s.value.projects.length===0&&!s.value.draft)'));
  }
  console.log({subscription,summary});
}
app.whenReady().then(main).then(()=>app.quit(),err=>{console.error(err);app.exit(1);});
app.on("quit",()=>fs.rmSync(dir,{recursive:true,force:true}));
