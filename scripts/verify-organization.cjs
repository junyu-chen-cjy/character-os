"use strict";
// Called by verify-product-electron under a throwaway HOME. No model or driver dispatch.
const assert = require("node:assert/strict");
const fs = require("node:fs");
module.exports = async function verifyOrganization({studio, shell, active, find, delay, until, receipt, organization, main}) {
  const js = code=>studio.executeJavaScript(code);
  const wait = async code=>{
    try { await until(()=>js(code)); }
    catch { throw Error(code+" "+await js('document.body.innerText.slice(-400)')); }
  };
  await js(`window.el=s=>document.querySelector(s);
    window.click=s=>{if(!el(s)||el(s).disabled)throw Error(s);el(s).click()};
    window.set=(k,v)=>{el("#sheet form").elements.namedItem(k).value=v};
    window.submit=()=>el("#sheet form").requestSubmit();
    window.snap=()=>architecture.command("snapshot",{id:localStorage.getItem("as-project")}).then(x=>x.value); void 0`);
  const create = async name=>{
    await wait('!!el("[data-action=new][data-arg=manual]")');
    await js(`el("#homeGoal").value="${name}";click("[data-action=new][data-arg=manual]")`);
    await wait(`el("#projectMenu b")?.textContent==="${name}"&&!!el("[data-action=add]")`);
  };
  const structure=()=>js(`snap().then(({project:p,projects})=>({id:p.id,name:p.name,version:p.version,
    roles:p.roles,edges:p.edges,goal:p.goal,projects:projects.map(q=>[q.id,q.name,q.archived]).sort()}))`);
  if(organization==="restore"){
    await wait('document.querySelectorAll(".node").length===2');
    assert.deepEqual(await structure(),JSON.parse(fs.readFileSync(receipt)));
    await js('click("#projectMenu");click("[data-action=versionHistory]")');
    await wait('!!el("dialog[open] [data-action=obsRevision]")');
    await js('click("dialog[open] [data-action=obsRevision]")');
    await wait('!!el("dialog[open] details")');
    // Allow the main process startup probes to finish before tearing down native workers.
    await delay(2200);
    console.log("PASS cold restart, last project, two roles, relationship and architecture history");
    return;
  }
  await create("Alpha");
  const {dialog}=require("electron");
  const selected=receipt+".txt";
  fs.writeFileSync(selected,"Test file");
  const picker=dialog.showOpenDialog;
  dialog.showOpenDialog=async()=>({canceled:false,filePaths:[selected]});
  await js('click("[data-action=add]")');
  await wait('!!el("#insp .perm")');
  fs.writeFileSync(receipt+".member.png",(await studio.capturePage()).toPNG());
  const before=await structure();
  assert.equal(await js('document.querySelectorAll("#insp .perm").length'),5);
  assert.equal(await js('document.querySelectorAll("[data-action=memberAI]").length'),4);
  await js('el(".perm[data-arg=net]").click();el(".perm[data-arg=run]").click()');
  assert.equal(await js('document.querySelectorAll(".toast").length'),0);
  assert.deepEqual(await structure(),before);
  await js('click(".perm[data-arg=read]")');
  await wait('el(".perm[data-arg=read]").dataset.state==="on"');
  dialog.showOpenDialog=picker;
  await js(`window.edit=(key,val)=>{const n=el("[data-bind="+key+"]");n.value=val;n.dispatchEvent(new Event("change",{bubbles:true}))};
    edit("name","Lead");edit("duty","Coordinate delivery")`);
  await wait('el(".node").textContent.includes("Lead")');
  assert.equal((await structure()).roles[0].responsibility,"Coordinate delivery");
  await js('click("[data-action=memberPanel][data-arg=adv]")');
  assert.equal(await js('!!el(".adv")&&!el("dialog").open&&!el("#insp pre")'),true);
  await js('click("[data-action=duplicateMember]")');
  await wait('document.querySelectorAll(".node").length===2');
  await js('click("[data-action=connect]");click(".node")');
  await wait('!!el(".edge")');
  console.log("PASS five permissions, scoped read, disabled network/shell, queued edits, copy and direct link");
  const initial=await structure();
  assert.equal(initial.edges.length,1);
  await js('click("[data-action=newSpace]")');
  await create("Beta");
  await js('click("#projectMenu");click("[data-action=archive]")');
  await wait('el("#projectMenu b")?.textContent==="Alpha"');
  await js('if(el("#side").inert)click("#sideBtn");click("[data-action=archives]");click("[data-action=restore]")');
  await wait('el("#projectMenu b")?.textContent==="Beta"');
  await js(`if(el("#side").inert)click("#sideBtn");el("#projectSearch").value="Alpha";el("#projectSearch").dispatchEvent(new Event("input"));
    click("#projects [data-action=project]")`);
  await wait('document.querySelectorAll(".node").length===2');
  const saved=await structure();
  assert.deepEqual(saved.roles,initial.roles);
  assert.equal(saved.projects.length,2);
  assert.equal(saved.id,initial.id);
  console.log("PASS real projects, search, switch, archive and restore");
  const geometry=()=>js(`[el("#world").style.transform, el(".edge").getAttribute("d"),
    ...Array.from(document.querySelectorAll("#cv,.node,.lane,#goalIn2,#cvTools"),n=>{
      const {x,y,width,height}=n.getBoundingClientRect();return [x,y,width,height]})]`);
  const stable=async()=>{
    await delay(400);
    const baseline=await geometry();
    assert.ok(baseline[0]&&baseline[1]);
    for(const selector of ["#sideBtn","[data-action=toolsDock]","#sideBtn","[data-action=toolsDock]",".node","[data-action=insp]"]){
      await js(`click("${selector}")`);
      if(selector===".node")await wait('!!el("[data-action=insp]")');
      for(const ms of [40,260]){
        await delay(ms);
        assert.deepEqual(await geometry(),baseline,selector);
      }
    }
    console.log("PASS overlays, zero displacement",JSON.stringify([baseline[0],...baseline.slice(2)]));
  };
  await stable();
  await js('click("#cvTools [data-action=zoom]")');
  await delay(350);
  await js('el("#cv").dispatchEvent(new WheelEvent("wheel",{deltaX:45,deltaY:-21}))');
  await stable();
  await js('click("[data-action=layoutMenu]");click("[data-action=layout][data-arg=free]")');
  await wait('!el(".lane")');
  const dragFrom=await js('el(".node").getBoundingClientRect().toJSON()');
  const drag=(type,dx)=>studio.sendInputEvent({type,x:Math.round(dragFrom.x+50+dx),
    y:Math.round(dragFrom.y+35),button:"left",clickCount:1,modifiers:["leftButtonDown"]});
  drag("mouseDown",0);drag("mouseMove",70);drag("mouseUp",70);
  await wait(`el(".node").getBoundingClientRect().x>${dragFrom.x+50}`);
  const freePosition=await js('el(".node").style.transform');
  await stable();
  await js('click("[data-action=layoutMenu]");click("[data-action=layout][data-arg=layers]")');
  await wait('!!el(".lane")');
  await delay(350);
  fs.writeFileSync(receipt+".png",(await studio.capturePage()).resize({width:1024}).toPNG());
  await js('click("[data-action=layoutMenu]");click("[data-action=layout][data-arg=free]")');
  assert.equal(await js('el(".node").style.transform'),freePosition);
  await js('click("[data-action=layoutMenu]");click("[data-action=layout][data-arg=layers]")');
  const oldSize=main.getContentSize();
  main.setContentSize(960,640);
  await wait('innerWidth<=980');
  await js('if(document.documentElement.dataset.theme!=="dark"){click("[data-action=preferences]");click("[data-action=theme]")}');
  await js('if(!el("#modeSeg").innerText.includes("Edit")){click("[data-action=preferences]");click("[data-action=lang]")}');
  await wait('document.documentElement.dataset.theme==="dark" && el("#modeSeg").innerText.includes("Edit")');
  await stable();
  await js('click("[data-action=clear]")');
  await delay(300);
  fs.writeFileSync(receipt+".dark.png",(await studio.capturePage()).resize({width:960}).toPNG());
  main.setContentSize(...oldSize);
  const back=async()=>{
    await shell.executeJavaScript('document.querySelector("[data-module=architecture]").click()');
    await until(async()=>await active()==="architecture");
  };
  await js('click("#connectionBtn")');
  await wait('document.querySelectorAll(".client").length===2');
  await js('click("[data-action=dismiss]");click("[data-action=metrics]")');
  await until(()=>find("dashboard.html"));
  const dashboard=find("dashboard.html");
  for(const view of ["telemetry","quotas","sessions"]){
    if(view!=="telemetry")await dashboard.executeJavaScript(`document.querySelector("[data-ws-view=${view}]").click()`);
    await until(()=>dashboard.executeJavaScript(`document.querySelector("#wsBody")?.dataset.view==="${view}"`));
  }
  await back();
  await js('click("[data-action=preferences]");click("[data-action=openSettings][data-arg=models]")');
  await wait('el("#settingsOverlay")?.classList.contains("open") && !!el("[data-sc=model-new]")');
  await js('click("[data-sc=model-new]")');
  await wait('!!el("[data-sc=model-save]")');
  assert.equal(await js('!!el("[data-sc=tab][data-v=tools]")'),false);
  await js('click("[data-sc=close]")');
  await wait('!el("#settingsOverlay")?.classList.contains("open")');
  await stable();
  await js('if(el("#side").inert)click("#sideBtn");click("[data-action=chat]")');
  await until(()=>find("studio/studio.html"));
  await until(()=>find("studio/studio.html").executeJavaScript('!!document.querySelector("#btn-model-trigger")'));
  await back();
  assert.deepEqual(await structure(),saved);
  for(let i=0;i<2;i++){
    await js(`click('[data-action=page][data-arg="nav.lab"]')`);
    await wait('!!el(".tpl")');
    await js('click(".tpl")');
    await wait('!el(".tpl")&&!el("dialog").open&&document.activeElement===el("#goalIn2")&&!!el(".node")');
    const draft=await structure();
    assert.equal(draft.projects.length,3+i);
    assert.equal(draft.goal||"","");
    assert.notEqual(draft.id,saved.id);
    assert.equal(new Set(draft.projects.map(q=>q[1])).size,3+i);
  }
  await js(`if(el("#side").inert)click("#sideBtn");click('[data-action=project][data-arg="${saved.id}"]')`);
  await wait('el("#projectMenu b")?.textContent==="Alpha"');
  saved.projects=(await structure()).projects;
  assert.deepEqual(await structure(),saved);
  console.log("PASS direct template drafts, unique names, focused goal, no project overwrite");
  fs.writeFileSync(receipt,JSON.stringify(saved));
  console.log("PASS AI connections, telemetry, quotas, sessions, models, personal agent and return");
};
