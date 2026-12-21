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
    await js(`click("[data-action=new][data-arg=manual]");set("name","${name}");set("goal","Check output");submit()`);
    await wait(`el("#projectMenu b")?.textContent==="${name}"`);
  };
  const edit=async code=>{
    await js(code+";submit()");
    await wait('!!el("dialog[open] pre")');
    await js('submit()');
    await wait('!el("dialog").open');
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
    console.log("PASS cold restart, last project, two roles, relationship and architecture history");
    return;
  }
  await create("Alpha");
  await edit('click("[data-action=add]");set("name","Lead");set("layer","L1");set("responsibility","Coordinate delivery")');
  await edit('click("[data-action=obsCopy]");set("name","Engineer")');
  await js('click("[data-action=layer][data-arg=L2]")');
  await wait('!!el("dialog[open] pre")');
  await js('submit()');
  await wait('!el("dialog").open');
  await edit('click("[data-action=obsWorkflow]");set("work","Review");set("criteria","Reviewed");click("dialog [name=after]");click("dialog [name=communicates]")');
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
  await js('click("[data-sc=tab][data-v=tools]")');
  await wait('document.querySelectorAll(".tool-card").length>=3');
  await js('click("[data-sc=close]")');
  await wait('!el("#settingsOverlay")?.classList.contains("open")');
  await stable();
  await js('if(el("#side").inert)click("#sideBtn");click("[data-action=chat]")');
  await until(()=>find("studio/studio.html"));
  await until(()=>find("studio/studio.html").executeJavaScript('!!document.querySelector("#btn-model-trigger")'));
  await back();
  assert.deepEqual(await structure(),saved);
  fs.writeFileSync(receipt,JSON.stringify(saved));
  console.log("PASS AI connections, telemetry, quotas, sessions, models, personal agent and return");
};
