"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const {randomUUID}=require("node:crypto");
const {init,setup,verify,file,fixture,base,data}=require("../scripts/verify-write-handoff.cjs");

const first="SELECT customer, SUM(units*cents) AS net_cents FROM sales GROUP BY customer ORDER BY customer;";
const second="SELECT customer, SUM(CASE WHEN kind='refund' THEN -units*cents ELSE units*cents END) AS net_cents FROM sales WHERE kind <> 'void' GROUP BY customer ORDER BY customer;";
function mock(change=()=>{}) {
  const calls=[];
  const execute=async ctx=>{
    const sessionId=randomUUID(),turnId=randomUUID();
    ctx.emit("session",{sessionId,effective:{model:ctx.driver.model}});
    const text=await ctx.beforeTurn?.(sessionId) || ctx.instruction;
    const payload=JSON.parse(text.split("\n").find(line=>line.startsWith('{"protocol"')));
    calls.push(payload);
    ctx.emit("submitting",{requestHash:"test"});ctx.emit("started",{turnId});
    const response={taskId:ctx.taskId,baseHash:payload.baseHash,content:payload.stage===1?first:second,summary:"SQL ready"};
    await change(response,payload,ctx);
    ctx.emit("terminal",{turnId,state:ctx.driver.provider==="antigravity"?"SUCCESS":"completed"});
    return {stage:"completed",sessionId,turnId,observed:{completion:"completed",tools:[]},body:JSON.stringify(response)};
  };
  return {calls,adapters:{antigravity:{execute},codex:{execute}}};
}
function project(t) {
  const dir=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),"write-test-")));
  init(path.join(dir,"project"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  return dir;
}
test("two scoped writes, actual receiver input, immutable regression suite and independent cases",async t=>{
  const m=mock();
  await verify(project(t),m.adapters);
  assert.equal(m.calls.length,2);
  assert.equal(JSON.parse(m.calls[1].evidence).files[0].text,first+"\n");
  assert.doesNotMatch(m.calls[1].evidence,/expected|cases.json/);
});

async function trial(t,change,scheduling={}) {
  const dir=project(t), m=mock(change), state=await setup(dir,m.adapters,scheduling);
  const {service,call,request,root,filename,p}=state;
  const source=path.join(root,file);
  const start=async(q={})=>{
    const runId=await call("start",{...request,...q});
    await service.settled(runId);
    return call("snapshot",{runId});
  };
  let next;
  const reopen=async runId=>{
    await service.close();
    next=require("../src/mas/studio-control").createStudioControl({filename,adapters:m.adapters,scheduling:{interval:0},
      catalog(){throw Error("No API");}});
    next.scheduler.tick();
    await next.settled(runId);
    return next.command("snapshot",{id:p.id,runId});
  };
  t.after(()=> (next || service).close());
  return {...state,...m,source,read:()=>fs.readFileSync(source,"utf8"),start,reopen};
}
test("no implicit file grant, API fallback or dirty baseline",async t=>{
  const f=await trial(t);
  await assert.rejects(f.start({allowWrite:false}),/WRITE_APPROVAL_REQUIRED/);
  await assert.rejects(f.start({file:"other.sql"}),/WRITE_SCOPE/);
  fs.writeFileSync(f.source,"-- local change");
  await assert.rejects(f.start(),/DIRTY_BASELINE/);
  assert.equal(f.calls.length,0);
});
for (const [label,bad,reason] of [
  ["reply is for a stale file",{baseHash:"wrong"},"PATCH_MISMATCH"],
  ["forged filename",{file:"outside.sql"},"INVALID_PATCH"],
  ["wrong task",{taskId:"foreign"},"PATCH_MISMATCH"],
  ["modification outside the query",{content:"SELECT customer FROM sales; DROP TABLE sales"},"QUERY_SCOPE"],
  ["wrong implementation",{content:"SELECT customer,units FROM sales"},"CASE_1_FAILED"]
]) test(label,async t=>{
  const f=await trial(t,response=>Object.assign(response,bad));
  const s=await f.start();
  assert.equal(s.run.failure,reason);
  assert.equal(f.read(),base);assert.equal(f.calls.length,1);
  assert.equal(s.handoffs.length,0);
});
test("bad second patch fails regression and preserves the verified first artifact",async t=>{
  const f=await trial(t,(x,p)=>{if(p.stage===2)x.content="SELECT customer,SUM(units*cents) FROM sales GROUP BY customer ORDER BY customer";});
  const s=await f.start();
  assert.equal(s.run.failure,"CASE_4_FAILED");
  assert.equal(s.handoffs[0].state,"failed");
  assert.equal(f.read(),first+"\n");
});
for (const [what,where] of [["target",file],["test manifest",fixture],["unrelated file","notes.md"]]) {
  test("external change before second commit blocks write: "+what,async t=>{
    const f=await trial(t,(x,p,c)=>{if (p.stage===2)fs.writeFileSync(path.join(c.cwd,where),"external edit");});
    const s=await f.start();
    assert.equal(s.run.state,"failed");
    assert.equal(fs.readFileSync(path.join(f.root,where),"utf8"),"external edit");
    assert.equal(f.read(),where===file?"external edit":first+"\n");
  });
}
test("a real symlink substitution cannot redirect the writer",async t=>{
  const f=await trial(t,(_,p,c)=>{
    const name=path.join(c.cwd,file);
    fs.unlinkSync(name);
    fs.symlinkSync(fixture,name);
  });
  const s=await f.start();
  assert.equal(s.run.state,"failed");
  assert.equal(fs.readFileSync(path.join(f.root,fixture),"utf8"),data);
});
for (const stage of ["prepared","moved","linked","installed"]) test("recover without duplicate provider turn or replacement after "+stage,async t=>{
  const f=await trial(t,undefined,{writeCheckpoint:phase=>{
    if(phase===(stage==='installed' ? 'installed' : 'prepared')) throw Object.assign(Error(),{code:"CHECKPOINT_INTERRUPTED"});
  }});
  const s=await f.start();
  assert.equal(s.writes[0].receipt.state,"prepared");
  assert.equal(f.calls.length,1);
  if (["moved","linked"].includes(stage)) {
    const dir=path.join(f.root,".character-edit-"+s.writes[0].taskId);
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir,"after"),first+"\n");
    fs.renameSync(f.source,path.join(dir,"before"));
    if (stage==="linked") fs.linkSync(path.join(dir,"after"),f.source);
  }
  const recovered=await f.reopen(s.run.runId);
  assert.equal(recovered.run.state,"completed",JSON.stringify([recovered.error,recovered.run.failure,recovered.handoffs[0]?.error]));
  assert.equal(recovered.writes[0].receipt.recovered,["installed","linked"].includes(stage));
  assert.equal(f.calls.length,2);
  assert.equal(f.read(),second+"\n");
});
for (const action of ["pause","cancel"]) test("terminal proposal respects user "+action,async t=>{
  const f=await trial(t,async (_,payload,ctx)=>{
    if (payload.stage===1) await f.call("control",{runId:ctx.id,action});
  });
  const s=await f.start();
  assert.equal(f.read(),base);
  assert.equal(f.calls.length,1);
  if (action==="cancel") return assert.equal(s.run.state,"cancelled");
  const runId=s.run.runId;
  await f.call("control",{runId,action:"resume"});
  await f.service.settled(runId);
  assert.equal((await f.call("snapshot",{runId})).run.state,"completed");
  assert.equal(f.calls.length,2);
  assert.equal(f.read(),second+"\n");
});
test("revocation at the dispatch boundary cannot authorize the subsequent disk action",async t=>{
  const f=await trial(t,async()=>{
    await f.change("resources",{takeover:"off"});
  });
  const s=await f.start();
  assert.equal(s.run.failure,"AUTHORIZATION_CHANGED");
  assert.equal(f.read(),base);
});
test("revoked policy between checkpoint and takeover leaves original intact",async t=>{
  const f=await trial(t,undefined,{handoffCheckpoint:async phase=>{
    if (phase==="packaged") await f.change("resources",{takeover:"off"});
  }});
  const s=await f.start();
  assert.equal(s.handoffs[0].error,"AUTHORIZATION_CHANGED");
  assert.equal(f.calls.length,1);
  assert.equal(f.read(),first+"\n");
});
test("the checker does not accept dynamic queries, other tables or arbitrary functions",()=>{
  const {manifest,verify}=require("../src/mas/sql-acceptance");
  for(const query of [
    "SELECT customer, SUM(units*cents) FROM sales JOIN sales b ON 1",
    "SELECT customer,randomblob(100) FROM sales",
    "SELECT customer, units FROM sqlite_master",
    "SELECT customer, (SELECT 0) FROM sales",
    "SELECT customer, units FROM sales; SELECT 2"
  ]) assert.throws(()=>verify(query,manifest(data),1));
  assert.throws(()=>verify(first,manifest(JSON.stringify({...JSON.parse(data),resultColumns:["customer","wrong"]})),1),/RESULT_COLUMNS/);
  assert.throws(()=>manifest('{"version":1,"table":"a()","columns":[],"tests":[]}'),/INVALID_CASES/);
});
