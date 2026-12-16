"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const path=require("node:path"),os=require("node:os"),fs=require("node:fs");
const {setup,contents,initial,check}=require("../scripts/verify-source-handoff.cjs");
const {createStudioControl}=require("../src/mas/studio-control");
const group="export function group(pairs){const m=new Map(); for (const [k,q] of pairs)m.set(k,(m.get(k)||0)+q);return [...m].sort(([a],[b])=>a.localeCompare(b));}";
const main="import {group} from './group.mjs'; export const solve=rows=>group(rows.map(([k,,n])=>[k,n]));";
const final="import {group} from './totals.mjs'; import {move} from './movement.mjs'; export const solve=rows=>group(rows.filter(r=>r[1]!=='void').map(move));";
async function trial(t,{inject,checkpoint}={}) {
  const dir=fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),"source-test-"));
  const calls=[];
  const execute=async ctx=>{
    const sessionId=randomUUID(),turnId=randomUUID(),cwd=ctx.cwd;
    assert.notEqual(cwd,state.root);
    assert.deepEqual(fs.readdirSync(cwd),["src"]);
    const src=name=>path.join(cwd,"src",name+".mjs");
    ctx.emit("session",{sessionId,effective:{model:ctx.driver.model}});
    const text=await ctx.beforeTurn?.(sessionId)||ctx.instruction;
    const payload=JSON.parse(text.split("\n").find(l=>l.startsWith('{"protocol"')));
    calls.push({cwd,payload});
    ctx.emit("submitting",{requestHash:"test"});
    ctx.emit("started",{turnId});
    if (payload.stage===1) {
      fs.writeFileSync(src("group"),group);
      fs.writeFileSync(src("main"),main);
    } else {
      assert.equal(fs.readFileSync(src("group"),"utf8"),group);
      assert.equal(JSON.parse(payload.evidence).passed,3);
      fs.renameSync(src("group"),src("totals"));
      fs.unlinkSync(src("legacy"));
      fs.writeFileSync(src("movement"),"export const move=([k,t,n])=>[k,t==='out'?-n:n];");
      fs.writeFileSync(src("main"),final);
    }
    await inject?.({...state,ctx,src,calls,stage:payload.stage});
    ctx.emit("terminal",{turnId,state:ctx.driver.provider==="antigravity"?"SUCCESS":"completed"});
    return {stage:"completed",sessionId,turnId,observed:{completion:"completed",tools:[{type:payload.stage===1?"tool":"fileChange",status:payload.stage===1?"DONE":"completed"}]},body:'{"summary":"written"}'};
  };
  const adapters={codex:{execute},antigravity:{execute}};
  const state=await setup(dir,adapters,{writeCheckpoint:checkpoint});
  let service=state.service;
  t.after(async()=>{
    await service.close();
    for (const name of [dir,...calls.map(c=>c.cwd)]) fs.rmSync(name,{recursive:true,force:true});
  });
  const snapshot=async runId=>{
    await service.settled(runId);
    return service.command("snapshot",{id:state.p.id,runId});
  };
  return {...state,calls,snapshot,start:async q=>snapshot(await state.call("start",{...state.request,...q})),
    reopen:async runId=>{
      await service.close();
      service=createStudioControl({filename:state.filename,adapters,scheduling:{interval:0},catalog(){throw Error("API disabled");}});
      service.scheduler.tick();
      return snapshot(runId);
    }};
}
test("multi-file native receipt chain and stale predecessor cannot reclaim the successor",async t=>{
  const f=await trial(t,{inject({stage,calls}){if(stage===2) fs.writeFileSync(path.join(calls[0].cwd,"src","main.mjs"),"late");}});
  const s=await f.start();
  assert.equal(s.run.state,"completed",JSON.stringify([s.run.failure,s.error,s.handoffs[0]?.error,s.writes.map(t=>t.failure)]));
  assert.equal(check(f.root,s).passed,20);
  assert.equal(f.calls.length,2);
  assert.notEqual(f.calls[0].cwd,f.calls[1].cwd);
});

for (const point of ["prepared","moved","installed"]) test("restart once at "+point,async t=>{
  const f=await trial(t,{checkpoint(p){if(p===point) throw Object.assign(Error(),{code:"CHECKPOINT_INTERRUPTED"});}});
  const s=await f.start();
  assert.equal(s.writes[0].receipt.state,"prepared");
  assert.equal(f.calls.length,1);
  const next=await f.reopen(s.run.runId);
  assert.equal(next.run.state,"completed",JSON.stringify([next.error,next.run.failure]));
  assert.equal(f.calls.length,2);
  assert.equal(next.writes[0].receipt.op,s.writes[0].receipt.op);
  assert.equal(next.writes[0].receipt.recovered,point==="installed");
  assert.equal(contents(f.root)["src/main.mjs"],final);
});
for (const [name,mutate] of [
  ["out of scope file",({src})=>fs.writeFileSync(src("unauthorized"),"x")],
  ["new root file",({ctx})=>fs.writeFileSync(path.join(ctx.cwd,"extra"),"x")],
  ["symlink replacement",({src,root})=>{fs.unlinkSync(src("group"));fs.symlinkSync(path.join(root,"notes.txt"),src("group"));}],
  ["test modification",({root})=>fs.appendFileSync(path.join(root,"acceptance.json")," ")],
  ["unrelated dirty edit",({root})=>fs.appendFileSync(path.join(root,"notes.txt"),"changed")],
  ["build failure",({src})=>fs.writeFileSync(src("main"),"import fs from 'node:fs';")],
  ["bad result",({src})=>fs.writeFileSync(src("main"),"export function solve(){return []}")],
  ["revocation",({change})=>change("resources",{takeover:"off"})]
]) test("publication blocked on "+name,async t=>{
  const f=await trial(t,{inject:mutate});
  const s=await f.start();
  assert.equal(s.run.state,"failed");
  assert.equal(f.calls.length,1);
  assert.deepEqual(contents(f.root),initial);
  assert.equal(s.handoffs.length,0);
});
test("second agent cannot overwrite competing work",async t=>{
  const f=await trial(t,{inject({stage,root}){if(stage===2) fs.writeFileSync(path.join(root,"src/main.mjs"),"external edit");}});
  const s=await f.start();
  assert.equal(s.run.state,"failed");
  assert.equal(s.handoffs[0].state,"failed");
  assert.equal(contents(f.root)["src/main.mjs"],"external edit");
  assert.equal(contents(f.root)["src/group.mjs"],group);
});
test("local changes protected before any dispatch",async t=>{
  const f=await trial(t);
  await assert.rejects(f.start({allowWrite:false}),/WRITE_APPROVAL_REQUIRED/);
  fs.writeFileSync(path.join(f.root,"src/main.mjs"),"keep");
  await assert.rejects(f.start(),/DIRTY_BASELINE/);
  assert.equal(f.calls.length,0);
});
for (const action of ["pause","cancel"]) test("user "+action+" wins before publication",async t=>{
  const f=await trial(t,{inject:async({stage,ctx,call})=>{if(stage===1)await call("control",{runId:ctx.id,action});}});
  const s=await f.start(),runId=s.run.runId;
  assert.deepEqual(contents(f.root),initial);
  assert.equal(f.calls.length,1);
  if (action==="cancel") return assert.equal(s.run.state,"cancelled");
  await f.call("control",{runId,action:"resume"});
  assert.equal((await f.snapshot(runId)).run.state,"completed");
  assert.equal(f.calls.length,2);
});

test("receipt snapshot cannot be edited while on hold",async t=>{
  const f=await trial(t,{inject:async({ctx,call})=>call("control",{runId:ctx.id,action:"pause"})});
  const runId=(await f.start()).run.runId;
  fs.appendFileSync(path.join(f.calls[0].cwd,"src/main.mjs"),"\n// not in receipt");
  await f.call("control",{runId,action:"resume"});
  const s=await f.snapshot(runId);
  assert.equal(s.run.failure,"EVIDENCE_CHANGED");
  assert.deepEqual(contents(f.root),initial);
  assert.equal(f.calls.length,1);
});
test("no dependencies, process access, infinite loops or input mutation",()=>{
  const {verify}=require("../src/mas/source-acceptance");
  for (const expr of ["return process.env","while(true){}","input.pop(); return []","return Function('return 1')()"]) {
    assert.throws(()=>verify({"src/main.mjs":"export function solve(input){"+expr+"}"},[{input:[1],expected:[],stage:1}],1),
      /TEST_EXECUTION_FAILED/);
  }
});

test("revoke after displacement: restore prior tree, no second dispatch",async t=>{
  const f=await trial(t,{checkpoint(p){if(p==="moved") throw Object.assign(Error(),{code:"CHECKPOINT_INTERRUPTED"});}});
  const s=await f.start();
  assert.ok(!fs.existsSync(path.join(f.root,"src")));
  await f.change("resources",{takeover:"off"});
  const next=await f.reopen(s.run.runId);
  assert.notEqual(next.run.state,"completed");
  assert.deepEqual(contents(f.root),initial);
  assert.equal(f.calls.length,1);
});
