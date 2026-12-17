"use strict";
// Optional macOS input pass for the isolated workbench. No model dispatch or clicks outside the foreground test window.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {execFileSync} = require("node:child_process");
const {app,nativeImage} = require("electron");
const delay = ms => new Promise(resolve=>setTimeout(resolve,ms));
const js = (wc,code) => wc.executeJavaScript(code);

async function capture(shell,wc,name) {
  if (!process.env.WORKBENCH_SHOTS) return;
  await delay(430);
  // Two adjacent WebContentsViews, copied without overlays or mock pixels.
  const views = await Promise.all([shell.capturePage(),wc.capturePage()]);
  const [a,b] = views.map(v=>v.getSize());
  assert.equal(a.height,b.height);
  const width=a.width+b.width,height=a.height;
  const bitmap=Buffer.alloc(width*height*4);
  let offset=0;
  for (const view of views) {
    const buf=view.toBitmap({scaleFactor:1}),stride=view.getSize().width*4;
    assert.equal(buf.length,stride*height);
    for(let y=0;y<height;y++)buf.copy(bitmap,4*y*width+offset,y*stride,(y+1)*stride);
    offset+=stride;
  }
  fs.writeFileSync(path.join(process.env.WORKBENCH_SHOTS,name+".png"),nativeImage.createFromBitmap(bitmap,{width,height}).toPNG());
}

async function configure(wc) {
  // Use the real versioned preview/commit path. Only the isolated SQLite profile is writable.
  await js(wc,`(async()=>{
    async function call(k,v) {
      const res=await architecture.command(k,v);
      if(res.error)throw Error(k+" "+res.error+" "+JSON.stringify(v.change));
      return res.value;
    }
    let p=await call("create",{name:"TaskDesk · 集成验收"});
    async function apply(change) {
      const payload={change,id:p.id,version:p.version};
      const {hash}=await call("preview",payload);
      p=await call("apply",{...payload,hash});
    }
    for(const [layer,name,responsibility,driver,provider] of [
      ["L1","项目负责人","确认目标、交付范围及验收条件","api"],
      ["L2","工程规划","拆分实现任务与构建步骤","native","codex"],
      ["L2","独立审计","核对需求与回归证据","api"],
      ["L3","检索模块","实现查询和筛选","programmable","codex"],
      ["L3","界面实现","实现任务视图","native","antigravity"],
      ["L3","回归验证","检查数据完整性","api"]
    ]) await apply({action:"role",value:{layer,name,responsibility,driver,provider,readOnly:driver!=="native",
        ...(driver==="programmable"?{model:"gpt-5.4",effort:"low"}:{})}});
    for (const [a,b] of [[0,1],[0,2],[1,3],[1,4],[2,5],[3,4]])
      await apply({action:"link",from:p.roles[a].id,to:p.roles[b].id});
    localStorage.setItem("as-project",p.id);
  })()`);
  const loaded=new Promise(resolve=>wc.once("did-finish-load",resolve));
  wc.reload();
  await loaded;
  await delay(500);
  assert.equal(await js(wc,'document.querySelectorAll(".node").length'),6);
}

async function verify({win,shell,host,providers,profile}) {
  const helper=path.join(profile,"click.dylib");
  execFileSync("/usr/bin/clang",["-dynamiclib",path.join(__dirname,"studio-click-mac.m"),"-framework","Cocoa","-o",helper]);
  const mouse = require("koffi").load(helper).func("int clickStudio(double, double, int, int)");
  app.focus({steal:true});win.show();win.focus();await delay(600);
  let count=0;
  async function hit(wc,selector,check,retry=true) {
    if (!win.isFocused()) {app.focus({steal:true});win.focus();await delay(450);}
    assert.ok(win.isFocused());
    const v=win.contentView.children.find(x=>x.webContents===wc).getBounds();
    const c=win.getContentBounds();
    const p=await js(wc,`(()=>{
      const el=document.querySelector(${JSON.stringify(selector)});
      if (!el) return null;
      const r=el.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;
      const target=document.elementFromPoint(x,y);
      if (!r.width || !el.contains(target)) return {blocker:target?.outerHTML.slice(0,96)};
      window.lastPress=null;
      document.addEventListener("pointerdown",e=>window.lastPress=[e.isTrusted,el.contains(e.target),e.clientX,e.clientY],{once:true,capture:true});
      return {x,y};
    })()`);
    assert.ok(p?.x,selector+" "+JSON.stringify(p));
    const coords=[v.x+p.x,v.y+p.y];
    assert.equal(mouse(...coords,c.width,c.height),1);
    await delay(220);
    let press=await js(wc,"window.lastPress");
    for(let i=0;!press && i<10;i++){await delay(80);press=await js(wc,"window.lastPress");}
    // A window deactivation can consume the first mouseDown. Retry only an undelivered
    // event, and only if the original target is still present in this isolated test.
    if (!press && retry && await js(wc,"!!document.querySelector("+JSON.stringify(selector)+")")) {
      app.focus({steal:true});win.focus();await delay(500);
      return hit(wc,selector,check,false);
    }
    assert.ok(press?.[0] && press[1],JSON.stringify({selector,p,coords,press,c,v}));
    if(check)assert.ok(await js(wc,check),selector);
    console.log("Hit",selector);count++;
  }
  async function open(id) {
    await hit(shell,"[data-module="+id+"]");
    assert.equal(host.getActiveModule(),id);
    await delay(260);
    return providers[id==="workspace"?"dashboard":id].getWebContents();
  }
  const studio=await open("architecture");
  await hit(studio,"#toolbar [data-action=new]",'document.querySelector("dialog").open');
  await hit(studio,"dialog header [data-action=close]",'!document.querySelector("dialog").open');
  await configure(studio);
  await hit(studio,".node",'!!document.querySelector(".node.selected")');
  await capture(shell,studio,"studio-zh");
  await hit(studio,"[data-action=layer][data-arg=L2]",'document.querySelector("dialog").open');
  await hit(studio,"dialog header [data-action=close]");
  await hit(studio,"[data-action=pane][data-arg=bindings]");
  await hit(studio,"#side [data-action=side]");
  await hit(studio,"#sideBtn");
  await hit(studio,"#toolbar [data-action=insp]");
  await hit(studio,"#toolbar [data-action=insp]");
  await hit(studio,"[data-action=layout][data-arg=free]",'document.getElementById("cv").dataset.layout==="free"');
  await hit(studio,"[data-action=fit]");
  await hit(studio,"[data-action=toggle]");
  await hit(studio,"[data-action=tab][data-arg=live]");
  await hit(studio,"[data-action=tab][data-arg=planned]");
  await hit(studio,"#toolbar [data-action=settings]",'document.querySelector("dialog").open');
  await hit(studio,"dialog header [data-action=close]");
  await hit(studio,"#toolbar [data-action=add]",'document.querySelector("dialog").open');
  await hit(studio,"dialog header [data-action=close]");
  await hit(studio,"[data-action=page][data-arg='nav.library']");
  await hit(studio,"[data-action=page][data-arg='nav.lab']");
  await hit(studio,"[data-action=page][data-arg='nav.overview']");
  await hit(studio,"#projects .proj");
  const chat=await open("chat");
  await hit(chat,"#btn-collapse-sidebar");
  await hit(chat,"#btn-expand-sidebar");
  const ws=await open("workspace");
  await hit(ws,"[data-ws-view=projects]");
  await hit(ws,"[data-ws-view=overview]",'document.querySelector("#wsBody").dataset.view==="overview"');
  await open("memory");await open("settings");await open("architecture");
  await hit(shell,"#btn-lang");await hit(shell,"#btn-theme");
  await hit(studio,".node");
  await capture(shell,studio,"studio-en");
  win.setSize(960,675);
  await delay(400);
  await capture(shell,studio,"studio-small");
  await hit(studio,"#cvZoom [data-action=fit]");
  await hit(studio,"#cvTools [data-action=connect]");
  await hit(studio,"#cvTools [data-action=connect]");
  await hit(studio,"#toolbar [data-action=projects]");
  await hit(studio,"dialog header [data-action=close]");
  await hit(studio,"#toolbar [data-action=insp]");
  console.log("PASS",count,"native AppKit mouse clicks including Architecture, Chat and Workspace");
}
module.exports={verify,capture};
