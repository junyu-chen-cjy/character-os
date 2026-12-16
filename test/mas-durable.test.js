"use strict";
const {test} = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const {randomUUID} = require("node:crypto");
const {execFileSync} = require("node:child_process");
const {createStudioControl} = require("../src/mas/studio-control");
const {openMasStore} = require("../src/mas/store");

async function fixture(t,{model,execute,recover,count=1}={}) {
  const dir=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),"durable-")));
  const filename=path.join(dir,"studio.sqlite");
  const root=execute ? path.join(dir,"review") : null;
  if (root) {
    fs.mkdirSync(root);
    const git=(...args)=>execFileSync("git",["-C",root,...args],{stdio:"ignore"});
    git("init","-q");
    fs.writeFileSync(path.join(root,"input.txt"),"input");
    git("add","input.txt");
    git("-c","user.name=Fixture","-c","user.email=test@example.invalid","-c","commit.gpgsign=false","commit","-qm","fixture");
  }
  const selection={profileId:"fixture",model:"test",identity:"fixture",effort:"low"};
  const catalog=()=>({defaultSelection:selection,listProfiles:()=>[selection],resolveRoleBinding:()=>selection,
    capabilitiesFor:()=>({tools:true,levels:["low"]}),model});
  const rows=[];
  const open=()=>createStudioControl({filename,catalog,adapters:{codex:{execute,recover}},
    scheduling:{observations:()=>rows,interval:0}});
  let service=open();
  t.after(async()=>{await service.close();fs.rmSync(dir,{recursive:true,force:true});});
  let p=await service.command("create",{name:"Durable",root});
  let runId;
  const call=(op,args={})=>service.command(op,{id:p.id,version:p.version,runId,...args});
  for (let i=0;i<count;i++) {
    const value={name:"Review"+i,model:"test",effort:"low",...(root?
      {driver:"programmable",files:["input.txt"]}:{profileId:"fixture"})};
    const change={action:"role",value};
    p=await call("apply",{change,hash:(await call("preview",{change})).hash});
  }
  const snapshot=()=>call("snapshot");
  const start=async({draft=false}={})=>{
    runId=await call("start",{type:root?"guidance":"api",confirm:true,file:"input.txt",ensemble:count>1,
      role:p.roles[0].id,goal:"private initial instructions"});
    if(root){
      for(let i=0;i<100;i++){
        const {waiting,error}=await snapshot();
        if(error)throw Error(error);
        if(waiting && draft)return waiting;
        if(waiting){await call("send",{agentId:waiting.agentId,sessionId:waiting.sessionId,message:"original guidance"});return;}
        await new Promise(resolve=>setTimeout(resolve,10));
      }
      throw Error("No session");
    }
  };
  return {start,call,snapshot,root,rows,get runId(){return runId;},
    control:(action,scope)=>call("control",{action,...scope}),
    tick:()=>service.scheduler.tick(),finish:async()=>{await service.settled(runId);return snapshot();},
    restart:async mutate=>{
      await service.close();
      if(mutate){
        const store=openMasStore(filename);
        try {mutate(store,runId);} finally {store.close();}
      }
      service=open();
    }};
}

function nativeTrial(t, first, recover, delay) {
  const sessionId=randomUUID(), turns=[], started=Promise.withResolvers(), stopped=Promise.withResolvers();
  let interrupted=false, preflight=true;
  const execute=async ctx=>{
    if(first==="preflight" && turns.length===1 && preflight){
      preflight=false;throw Object.assign(Error(),{code:"RPC_ACCOUNT_READ_-32603"});
    }
    const turnId=randomUUID();
    ctx.emit("session",{sessionId,effective:{model:"test"}});
    const text=await ctx.beforeTurn(sessionId);
    turns.push({turnId,text,prior:ctx.priorTurn,session:ctx.sessionId,taskId:ctx.taskId});
    ctx.controls(async action=>{if(action==="interrupt"){interrupted=true;stopped.resolve();}});
    ctx.emit("submitting",{requestHash:"fixture"});ctx.emit("started",{turnId});
    started.resolve();
    if(turns.length===1){
      if(["pause","preflight"].includes(first)){await stopped.promise;await delay;}
      if(first==="unknown")throw Error("disconnected");
    }
    const empty=first==="quota" && turns.length===1;
    const stage=empty?"failed":turns.length===1 && interrupted?"interrupted":"completed";
    ctx.emit("terminal",{turnId,state:stage});
    return {sessionId,turnId,stage,observed:{completion:stage},...(empty?{resourceCode:"QUOTA_EXHAUSTED"}:{}),
      body:JSON.stringify({taskId:ctx.taskId,judgment:"done",messages:[],request:null})};
  };
  return fixture(t,{execute,recover}).then(f=>({...f,turns,sessionId,ready:started.promise}));
}

test("interrupt waits for terminal receipt, then resumes the same thread with only a delta after restart",async t=>{
  const f=await nativeTrial(t,"pause");
  await f.start();await f.ready;await f.control("pause");
  const before=await f.finish();
  assert.equal(before.execution.external,"external-stopped");
  assert.equal(before.execution.state,"user-paused");
  await f.restart();f.tick();assert.equal(f.turns.length,1);
  await f.control("resume");
  const after=await f.finish();
  assert.equal(after.run.state,"completed",after.error);
  assert.equal(after.run.runId,before.run.runId);
  assert.equal(f.turns[1].taskId,f.turns[0].taskId);
  assert.equal(f.turns[1].prior,f.turns[0].turnId);
  assert.equal(f.turns[1].session,f.sessionId);
  assert.doesNotMatch(f.turns[1].text,/private initial instructions|original guidance/);
});

test("verified native quota rejection wakes the original thread exactly once",async t=>{
  const f=await nativeTrial(t,"quota");
  await f.start();const first=await f.finish();
  assert.equal(first.scheduling.jobs[0].state,"waiting");
  await f.restart();f.tick();assert.equal(f.turns.length,1);
  f.rows.push({pool:"codex",remaining:75,minutes:300,at:Date.now()+10});
  f.tick();f.tick();const after=await f.finish();
  assert.equal(after.run.state,"completed",after.error);
  assert.equal(f.turns[1].prior,f.turns[0].turnId);
  assert.equal(f.turns.length,2);
});

test("unknown external work is fenced, observed running, then settled without a new send",async t=>{
  let stage;
  const f=await nativeTrial(t,"unknown",async({sessionId,turnId})=>stage && ({sessionId,turnId,stage,
    observed:{completion:stage},body:JSON.stringify({taskId:f.turns[0].taskId,judgment:"verified",messages:[],request:null})}));
  await f.start();await f.finish();await f.restart();
  f.tick();assert.equal((await f.finish()).execution.external,"external-unknown");
  await assert.rejects(f.control("resume"),/NO_TERMINAL_RECEIPT/);
  await assert.rejects(f.start(),/RUN_BUSY/);
  stage="running";await f.call("recover");assert.equal((await f.finish()).execution.external,"external-running");
  stage="completed";await f.call("recover");
  assert.equal((await f.finish()).run.state,"completed");
  assert.equal(f.turns.length,1);
});

const digestCall={content:"",toolCalls:[{id:"first",name:"text_digest",arguments:'{"text":"abc"}'}]};
test("API quota after a completed tool resumes the exact pending round and charges no duplicate tool",async t=>{
  let n=0;
  const f=await fixture(t,{model:async()=>{
    if(++n===1)return digestCall;
    if(n===2)throw Object.assign(Error(),{httpStatus:402,rejectedBeforeStream:true});
    return {content:"done"};
  }});
  await f.start();const first=await f.finish();
  assert.equal(first.scheduling.jobs[0].state,"waiting");
  const id=first.run.tasks[0].harness.toolExecutions[0].executionId;
  await f.restart();f.tick();assert.equal(n,2);
  f.rows.push({pool:first.scheduling.jobs[0].decision.pool,remaining:50,minutes:300,at:Date.now()+100});
  f.tick();const end=await f.finish();
  assert.equal(end.run.runId,first.run.runId);
  assert.equal(end.run.state,"completed",end.error);
  assert.deepEqual(end.run.tasks[0].harness.toolExecutions.map(e=>e.executionId),[id]);
  assert.equal(n,3);
});

for (const scope of ["agentId","taskId"]) test("isolated "+scope+" holds preserve siblings and resume only uncompleted work",async t=>{
  const started=Promise.withResolvers(), release=Promise.withResolvers();
  let held,rounds=0;
  const f=await fixture(t,{count:2,model:async({agentId})=>{
    if(!held){held=agentId;started.resolve();await release.promise;rounds++;return digestCall;}
    if(held===agentId)rounds++;
    return {content:"done"};
  }});
  await f.start();await started.promise;
  const snap=await f.snapshot();
  const target={[scope]:scope==="agentId"?held:snap.run.tasks.find(t=>t.recipient===held).taskId};
  try {await f.control("pause",target);} finally {release.resolve();}
  const before=await f.finish();
  assert.equal(before.execution.state,"partial-pause");
  assert.equal(before.execution.completed,1);
  assert.equal(rounds,1);
  await f.restart();f.tick();await f.control("resume",target);
  const end=await f.finish();
  assert.equal(end.run.state,"completed",end.error);
  assert.equal(rounds,2);
});

for (const action of ["pause","cancel"]) test("native quota recovery cannot override "+action,async t=>{
  const f=await nativeTrial(t,"quota");
  await f.start();await f.finish();await f.control(action);
  await f.restart();
  f.rows.push({pool:"codex",remaining:80,minutes:300,at:Date.now()+1});
  f.tick();await f.finish();assert.equal(f.turns.length,1);
  if(action==="pause"){
    await f.control("resume");assert.equal((await f.finish()).run.state,"completed");
  }else{
    assert.equal((await f.snapshot()).run.state,"cancelled");
    await assert.rejects(f.control("resume"),/RUN_INACTIVE/);
  }
});

test("a manual resume while quota is still empty only re-arms the original wait",async t=>{
  const f=await nativeTrial(t,"quota");
  await f.start();await f.finish();await f.control("pause");await f.control("resume");f.tick();
  const v=await f.finish();
  assert.equal(v.scheduling.jobs[0].execution.auto,true);
  assert.equal(f.turns.length,1);
  f.rows.push({pool:"codex",remaining:40,minutes:300,at:Date.now()+10});
  f.tick();assert.equal((await f.finish()).run.state,"completed");
});

test("a transport failure after a tool requires a user decision and reuses the receipt",async t=>{
  let calls=0;
  const f=await fixture(t,{model:async()=>{
    calls++;
    if(calls===1)return digestCall;
    if(calls===2)throw Object.assign(Error(),{code:"ECONNRESET"});
    return {content:"success"};
  }});
  await f.start();const first=await f.finish();
  assert.equal(first.execution.state,"network-interrupted");
  await f.restart(store=>store.scheduling.clear(first.scheduling.jobs[0].decision.pool));
  f.tick();assert.equal(calls,2);
  await f.control("resume");const end=await f.finish();
  assert.equal(end.run.state,"completed");
  assert.equal(end.run.tasks[0].harness.toolExecutions.length,1);
  assert.equal(calls,3);
});

test("a changed input file blocks continuation even for the exact same native session",async t=>{
  const f=await nativeTrial(t,"pause");
  await f.start();await f.ready;await f.control("pause");await f.finish();
  fs.writeFileSync(path.join(f.root,"input.txt"),"different");
  await f.control("resume");assert.equal((await f.finish()).error,"STALE_PROGRAM");
  assert.equal(f.turns.length,1);
});

// Exit a real child at the second model boundary. Only SQLite crosses the process boundary.
for (const graceful of [false,true]) test("recover "+(graceful?"marked exit":"process crash")+" after committed tool receipt",async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"checkpoint-process-"));
  const filename=path.join(dir,"test.sqlite");
  const selection={profileId:"controlled",model:"model",identity:"fixture",effort:"low"};
  const script=`
    const {createStudioControl}=require("./src/mas/studio-control");
    const selection=${JSON.stringify(selection)};
    let calls=0;
    const svc=createStudioControl({filename:${JSON.stringify(filename)},catalog:()=>({
      defaultSelection:selection,listProfiles:()=>[selection],resolveRoleBinding:()=>selection,
      capabilitiesFor:()=>({tools:true,levels:["low"]}),model:async()=>{
        if (++calls===1)return ${JSON.stringify(digestCall)};
        if (${graceful})void svc.close();
        process.exit(0);
      }})});
    (async()=>{
      let p=await svc.command("create",{name:"Resume"});
      const call=(op,args)=>svc.command(op,{id:p.id,version:p.version,...args});
      const change={action:"role",value:{name:"Agent",profileId:"controlled",model:"model",effort:"low"}};
      p=await call("apply",{change,hash:(await call("preview",{change})).hash});
      const id=await call("start",{role:p.roles[0].id,type:"api",goal:"original",confirm:true});
      await svc.settled(id);
      process.exit(2);
    })();`;
  execFileSync(process.execPath,["-e",script],{timeout:5000});
  let calls=0;
  const svc=createStudioControl({filename,scheduling:{interval:0},catalog:()=>({
    defaultSelection:selection,listProfiles:()=>[selection],resolveRoleBinding:()=>selection,
    capabilitiesFor:()=>({tools:true,levels:["low"]}),model:async()=>{calls++;return {content:"done"};}})});
  t.after(async()=>{await svc.close();fs.rmSync(dir,{recursive:true,force:true});});
  const [p]=(await svc.command("snapshot")).projects;
  const before=await svc.command("snapshot",{id:p.id});
  assert.equal(before.execution.exit,graceful?"app-exit":"process-crash");
  svc.scheduler.tick();assert.equal(calls,0);
  const runId=before.run.runId;
  await svc.command("control",{id:p.id,version:p.version,runId,action:"resume"});
  await svc.settled(runId);
  const after=await svc.command("snapshot",{id:p.id});
  assert.equal(after.run.state,"completed",after.error);
  assert.equal(after.run.runId,runId);
  assert.equal(after.run.tasks[0].harness.toolExecutions.length,1);
  assert.equal(calls,1);
});

test("stop acknowledgement does not release occupancy before the verified receipt",async t=>{
  const complete=Promise.withResolvers();
  const f=await nativeTrial(t,"pause",null,complete.promise);
  await f.start();await f.ready;
  try {
    await f.control("cancel");
    const during=await f.snapshot();
    assert.equal(during.execution.state,"stop-requested");
    assert.equal(during.execution.external,"external-running");
    assert.equal(during.scheduling.occupancy.codex,1);
    await assert.rejects(f.start(),/RUN_BUSY/);
  } finally {complete.resolve();}
  assert.equal((await f.finish()).run.state,"cancelled");
  f.tick();assert.equal(f.turns.length,1);
});

test("a transient account preflight failure preserves the prior turn and requires explicit resume",async t=>{
  const f=await nativeTrial(t,"preflight");
  await f.start();await f.ready;await f.control("pause");await f.finish();
  await f.control("resume");const blocked=await f.finish();
  assert.equal(blocked.execution.retryable,true);
  await f.restart();f.tick();assert.equal(f.turns.length,1);
  await f.control("resume");const after=await f.finish();
  assert.equal(after.run.state,"completed",after.error);
  assert.equal(f.turns[1].prior,f.turns[0].turnId);
  assert.equal(after.run.usage.nativeDispatches,2);
});

test("cancel during an unconfirmed turn retains the project fence across a restart",async t=>{
  const f=await nativeTrial(t,"unknown",async()=>null);
  await f.start();await f.finish();await f.control("cancel");await f.finish();
  await f.restart();f.tick();const v=await f.finish();
  assert.equal(v.execution.state,"stop-requested");
  assert.equal(v.execution.external,"external-unknown");
  assert.equal(v.scheduling.occupancy.codex,1);
  await assert.rejects(f.start(),/RUN_BUSY/);
  assert.equal(f.turns.length,1);
});

test("normal exit with an empty thread restores the same human guidance gate without submitting",async t=>{
  const sessionId=randomUUID(),reopened=Promise.withResolvers();
  let sessions=0;
  const f=await fixture(t,{execute:async ctx=>{
    if(++sessions===2)assert.equal(ctx.sessionId,sessionId);
    ctx.emit("session",{sessionId,effective:{model:"test"}});
    const promise=ctx.beforeTurn(sessionId);
    if(sessions===2)reopened.resolve();
    await promise;
    assert.fail("draft unexpectedly submitted");
  }});
  await f.start({draft:true});
  await f.restart();f.tick();assert.equal(sessions,1);
  await f.control("resume");await reopened.promise;
  const v=await f.snapshot();
  assert.equal(v.waiting.sessionId,sessionId);
  await f.control("cancel");await f.finish();assert.equal(sessions,2);
});
