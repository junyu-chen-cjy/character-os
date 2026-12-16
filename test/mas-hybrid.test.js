"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const {DatabaseSync}=require("node:sqlite");
const {randomUUID}=require("node:crypto");
const {execFileSync}=require("node:child_process");
const {createStudioControl}=require("../src/mas/studio-control");


async function fixture(t,roles,opts={}) {
  const dir=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),"hybrid-")));
  const root=path.join(dir,"repo"),filename=path.join(dir,"mas.db"),file="evidence.txt";
  fs.mkdirSync(root);
  fs.writeFileSync(path.join(root,file),"17");
  const git=(...args)=>execFileSync("git",["-C",root,...args],{stdio:"ignore"});
  git("init","-q");git("add",file);
  git("-c","user.name=Fixture","-c","user.email=a@example.invalid","-c","commit.gpgsign=false","commit","-qm","fixture");
  const pools=[],calls=[];
  const profiles=["one","two"].map(profileId=>({profileId,identity:profileId,model:"test",provider:profileId,
    endpointOrigin:"https://"+profileId+".invalid",effort:"low",capabilities:{tools:true}}));
  const catalog=()=>({listProfiles:()=>profiles,resolveRoleBinding:d=>profiles.find(p=>p.profileId===d.profileId),
    defaultSelection:profiles[0],capabilitiesFor:()=>profiles[0].capabilities,model:async ctx=>{
      calls.push({driver:"api",id:ctx.agentId,input:JSON.stringify(ctx.messages)});
      return await opts.model?.(ctx,calls) || {content:"17"};
    }});
  async function execute(ctx) {
    const sessionId=randomUUID(),turnId=randomUUID();
    ctx.onEmptyThread?.({model:ctx.driver.model,reasoningEffort:"low",cwd:root,modelProvider:"openai",
      sandbox:{type:"readOnly",networkAccess:false},approvalPolicy:"never",
      thread:{id:sessionId,turns:[],createdAt:Math.floor(Date.now()/1000),cwd:root}});
    ctx.emit("session",{sessionId,effective:{model:ctx.driver.model}});
    const input=await ctx.beforeTurn?.(sessionId) || ctx.instruction;
    ctx.emit("submitting",{requestHash:"test"});ctx.emit("started",{turnId});
    calls.push({driver:ctx.driver.kind,input});
    await opts.external?.(ctx);
    ctx.emit("terminal",{turnId,state:"completed"});
    return {sessionId,turnId,stage:"completed",observed:{completion:"completed"},
      body:JSON.stringify({taskId:ctx.taskId,judgment:"17",messages:[],request:null})};
  }
  const open=(database=filename)=>createStudioControl({filename:database,catalog,registry:opts.registry,adapters:{codex:{execute}},
    scheduling:{interval:0,observations:()=>pools,providerLimits:opts.limits}});
  let studio=open(),runId,p=await studio.command("create",{name:"Test",root});
  t.after(async()=>{await studio.close();fs.rmSync(dir,{recursive:true,force:true});});
  const call=(op,q={})=>studio.command(op,{id:p.id,version:p.version,runId,...q});
  const edit=async change=>{p=await call("apply",{change,hash:(await call("preview",{change})).hash});};
  if (opts.registry) await edit({action:"project",mode:"manual",allowed:["counter"],defaults:[],toolBudget:1,share:false});
  for (const [i,r] of roles.entries()) await edit({action:"role",value:{name:"R"+i,files:[file],model:"test",inherit:false,
    effort:"low",...(r.driver?{provider:"codex"}:{profileId:"one"}),...r}});
  const ids=p.roles.map(r=>r.id);
  const snap=async()=>{await studio.settled(runId);return call("snapshot");};
  return {call,pools,calls,ids,snap,edit,root,report:()=>studio.scheduler.report(),tick:()=>studio.scheduler.tick(),
    start:async (jobs,overrides={})=>{
      runId=await call("start",{type:"hybrid",goal:"Report result",criteria:["Give the value"],confirm:true,
        jobs:jobs.map((j,i)=>({role:ids[i],file,work:"Work "+i,...j})),...overrides});
      return runId;
    },
    capture(){
      const db=new DatabaseSync(filename);
      try { db.prepare("VACUUM INTO ?").run(filename+".cut"); } finally { db.close(); }
    },
    restart:async (cut=false)=>{
      await studio.close();
      studio=open(cut ? filename+".cut" : filename);await Promise.resolve();return snap();
    }};
}

test("planned tree runs API, Native and Programmable through one scheduler",async t=>{
  const f=await fixture(t,[{layer:"L1"},{layer:"L2"},{layer:"L3",driver:"native"},{layer:"L3",driver:"programmable"},{layer:"L2"}]);
  const [a,b,c,d,e]=f.ids;
  await f.edit({action:"link",from:e,to:b});
  await f.start([{after:[b]},{parent:a,after:[c,d,e]},{parent:b},{parent:b},{parent:a}],{panel:true});
  const s=await f.snap();
  assert.equal(s.run.state,"completed",JSON.stringify([s.error,s.hybrid.branches.map(b=>[b.name,b.state,b.reason]),f.calls.map(c=>c.driver)]));
  assert.equal(f.calls.length,5);
  assert.equal(s.hybrid.receipt.tasks.length,5);
  assert.equal(s.hybrid.decision.outcome,"insufficient-evidence");
  assert.equal(s.hybrid.topology.ownership.length,4);
  assert.equal(s.hybrid.topology.communication.length,1);
  assert.ok(s.run.usage.peakConcurrency>=2);
  assert.equal(s.run.messages[0].status,"consumed");
  assert.deepEqual(f.calls.slice(-2).map(c=>c.id),[s.hybrid.branches[1].owner,s.hybrid.branches[0].owner]);
  assert.ok(f.calls.filter(c=>c.driver!=="api").every(c=>c.input.includes('"managedRequests":false')));
  if (process.env.HYBRID_TRACE) {
    const {runId,state,usage,messages,events}=s.run;
    fs.writeFileSync(process.env.HYBRID_TRACE,JSON.stringify({
      verification:"Controlled model and adapter responses. Real Studio scheduler, MAS, SQLite and Git fixture. No vendor calls.",
      runId,state,usage,branches:s.hybrid.branches,topology:s.hybrid.topology,
      messages:messages.map(({body,projectId,...m})=>m),receipt:s.hybrid.receipt,judgment:s.hybrid.decision.outcome,
      events:events.filter(e=>/^(attempt|task|organization|message|branch|native|program|society|run)\./.test(e.type))
        .map(({sequence,type,at,taskId,agentId,reason})=>({sequence,type,at,taskId,agentId,reason}))
    },null,2)+"\\n");
  }
  assert.deepEqual(f.report().jobs[0].hybrid.branches.map(b=>b.owner),s.hybrid.branches.map(b=>b.owner));
});

function emptyPool(f,pool="codex") {
  f.pools.push({pool,remaining:0,minutes:60,at:Date.now()-200});
  return ()=>{f.pools.splice(0,1,{pool,remaining:90,minutes:60,at:Date.now()+3});f.tick();};
}
test("pool exhaustion is local; overlapping user holds survive restart and replenishment",async t=>{
  const f=await fixture(t,[{layer:"L1"},{driver:"native"},{driver:"programmable"},{}]);
  const [a,b,c]=f.ids,replenish=emptyPool(f);
  await f.start([{after:[b,c]},{parent:a},{parent:a},{parent:a}]);
  let s=await f.snap();
  const [lead,x,y,peer]=s.hybrid.branches;
  assert.equal(peer.state,"completed");
  assert.equal(lead.reason,"DEPENDENCY_WAIT");
  assert.equal(x.reason,"POOL_EMPTY");
  assert.equal(y.reason,"POOL_EMPTY");
  await f.call("control",{action:"pause",taskId:x.id});
  await f.call("control",{action:"pause",agentId:x.owner});
  await f.call("control",{action:"pause"});
  await f.snap();
  await f.restart();
  replenish();
  await f.snap();
  assert.equal(f.calls.length,1);
  await f.call("control",{action:"resume"});
  s=await f.snap();
  assert.equal(s.hybrid.branches[2].state,"completed");
  assert.equal(f.calls.length,2);
  await f.call("control",{action:"resume",taskId:x.id});
  await f.snap();
  assert.equal(f.calls.length,2);
  await f.call("control",{action:"resume",agentId:x.owner});
  s=await f.snap();
  assert.equal(s.run.state,"completed");
  assert.equal(f.calls.length,4);
  await f.restart();
  assert.equal(f.calls.length,4);
});
test("local takeover preserves logical identity, directed evidence, parent and downstream graph",async t=>{
  const f=await fixture(t,[{layer:"L1"},{driver:"native"},{},{profileId:"two"}]);
  const [lead,src,peer,dst]=f.ids,replenish=emptyPool(f);
  await f.edit({action:"resources",value:{takeover:"order",successors:[dst],paidFallback:true}});
  for (const role of [src,dst]) {
    await f.edit({action:"link",from:peer,to:role});
    await f.edit({action:"link",from:role,to:lead});
  }
  await f.start([{after:[src]},{parent:lead,after:[peer]},{parent:lead},{parent:lead,standby:true}]);
  const s=await f.snap(),[a,b,c]=s.hybrid.branches;
  assert.equal(s.run.state,"completed",JSON.stringify([s.error,s.hybrid.branches.map(b=>b.reason)]));
  assert.equal(b.executor,dst);
  assert.equal(b.role,src);
  assert.equal(a.id,b.parent);
  assert.deepEqual(a.dependencies,[b.id]);
  assert.deepEqual(b.dependencies,[c.id]);
  assert.equal(s.handoffs[0].packet.data.source.task,b.id);
  assert.equal(s.handoffs[0].state,"succeeded");
  assert.ok(s.run.messages.length>=2);
  assert.ok(f.calls[1].input.includes(s.handoffs[0].packet.sha256));
  assert.equal(s.run.usage.modelCalls,3);
  replenish();await f.restart();
  assert.equal(f.calls.length,3);
});
test("role cancellation never wakes on quota refresh and does not stop a peer",async t=>{
  const f=await fixture(t,[{driver:"native"},{},{}]);
  const replenish=emptyPool(f);
  await f.start([{},{after:[f.ids[0]]},{}]);
  const s=await f.snap();
  await f.call("control",{action:"cancel",agentId:s.hybrid.branches[0].owner});
  await f.snap();
  replenish();
  const out=await f.snap();
  assert.deepEqual(out.hybrid.branches.map(b=>b.state),["blocked","blocked","completed"],JSON.stringify([out.error,out.execution,out.run.state]));
  assert.equal(f.calls.length,1);
});
test("cycle and child tool escalation are rejected before the first reservation",async t=>{
  const f=await fixture(t,[{layer:"L1"},{allow:["text_digest"]}]);
  await assert.rejects(f.start([{after:[f.ids[1]]},{after:[f.ids[0]]}]),{code:"DEPENDENCY_CYCLE"});
  await assert.rejects(f.start([{},{parent:f.ids[0]}]),{code:"PERMISSION_SCOPE"});
  assert.equal(f.calls.length,0);
});
test("unreceipted external action survives restart, retaining workspace fence",async t=>{
  const f=await fixture(t,[{driver:"native"},{},{}],{external:()=>{throw Error("disconnect");}});
  await f.start([{},{exclusive:true},{}]);
  let s=await f.snap();
  assert.equal(s.hybrid.branches[0].reason,"OUTCOME_UNKNOWN");
  assert.equal(s.hybrid.branches[1].reason,"WORKSPACE_BUSY");
  assert.equal(f.calls.length,2);
  s=await f.restart();
  assert.equal(s.hybrid.branches[0].occupied,true);
  assert.equal(f.calls.length,2);
  assert.equal(f.report().occupancy.codex,1);
});

test("live provider and workspace contention drain in order without a parent reservation",async t=>{
  const gate=Promise.withResolvers(),entered=Promise.withResolvers();
  const f=await fixture(t,[{layer:"L1"},{},{},{profileId:"two"}],{limits:{one:1},
    model:async (_,calls)=>{if(calls.length===1){entered.resolve();await gate.promise;}}});
  const [a,b,c,d]=f.ids;
  await f.start([{after:[b,c,d]},{parent:a},{parent:a},{parent:a,exclusive:true}]);
  await entered.promise;
  try {
    const s=await f.call("snapshot");
    assert.equal(s.hybrid.branches[2].reason,"PROVIDER_BUSY");
    assert.equal(s.hybrid.branches[3].reason,"WORKSPACE_BUSY");
    assert.equal(f.report().occupancy.one,1);
  } finally {gate.resolve();}
  const s=await f.snap();
  assert.equal(s.run.state,"completed");
  assert.equal(s.run.usage.peakConcurrency,1);
  assert.equal(f.calls.at(-1).id,s.hybrid.branches[0].owner);
});

test("real simultaneous in-flight calls to two controlled services, no implicit data sharing",async t=>{
  const gate=Promise.withResolvers();
  const f=await fixture(t,[{},{profileId:"two"},{}],{model:async (ctx,calls)=>{
    if (calls.length===1) await gate.promise;
    else gate.resolve();
    return {content:ctx.selection.profileId==="one"?"unrelated-881":"17"};
  }});
  await f.start([{},{},{after:[f.ids[1]]}]);
  const s=await f.snap();
  assert.equal(s.run.state,"completed");
  assert.equal(s.run.usage.peakConcurrency,2);
  assert.ok(!f.calls[2].input.includes("unrelated-881"));
});
test("live SQL checkpoint after tool receipt: uncertain model call is fenced, independent work resumes",async t=>{
  const f=await fixture(t,[{allow:["text_digest"]},{}],{model:async (ctx,calls)=>{
    if (calls.length===1) return {content:"",toolCalls:[{id:"once",name:"text_digest",arguments:'{"text":"abc"}'}]};
    if (calls.length===2) f.capture();
  }});
  await f.start([{exclusive:true},{}]);
  const before=await f.snap();
  assert.equal(before.run.state,"completed");
  const after=await f.restart(true);
  assert.equal(after.hybrid.branches[0].reason,"UNCERTAIN_ATTEMPT");
  assert.equal(after.hybrid.branches[1].state,"completed");
  assert.equal(after.run.tasks[0].harness.toolExecutions.length,1);
  assert.equal(after.run.tasks[0].harness.toolExecutions[0].status,"completed");
  assert.equal(after.run.usage.modelCalls,3);
  assert.equal(f.calls.filter(c=>c.id===before.hybrid.branches[0].owner).length,2);
});
test("resource rejection before streaming transfers a leaf once and charges the original attempt",async t=>{
  const f=await fixture(t,[{},{profileId:"two"},{driver:"native"}],{model:async ctx=>{
    if (ctx.selection.profileId==="one") throw Object.assign(Error(),{code:"QUOTA_EXHAUSTED",rejectedBeforeStream:true});
  }});
  await f.edit({action:"resources",value:{apiCalls:2,totalCalls:2,takeover:"available",successors:[f.ids[2]]}});
  await f.start([{},{after:[f.ids[0]]},{standby:true}]);
  const s=await f.snap();
  assert.equal(s.run.state,"completed",JSON.stringify([s.error,s.hybrid.branches.map(b=>b.reason)]));
  assert.equal(s.run.usage.modelCalls,2);
  assert.equal(s.run.usage.nativeDispatches,1);
  assert.equal(s.hybrid.branches[0].history[0].spent.calls,1);
  assert.equal(s.handoffs.length,1);
  assert.equal(s.handoffs[0].packet.data.spent.modelCalls,1);
});
test("paid standby stays fenced; project cancellation takes priority",async t=>{
  const f=await fixture(t,[{driver:"native"},{},{}]);
  await f.edit({action:"resources",value:{takeover:"order",successors:[f.ids[2]],paidFallback:false}});
  const recover=emptyPool(f);
  await f.start([{},{},{standby:true}]);
  const s=await f.snap();
  await assert.rejects(f.call("branch-handoff",{taskId:s.hybrid.branches[0].id,role:f.ids[2],revision:1,confirm:true}),{code:"STALE_HANDOFF"});
  await f.call("control",{action:"cancel"});recover();
  assert.equal((await f.restart()).run.state,"cancelled");
  assert.equal(f.calls.length,1);
});
test("pinned topology admits unrelated additions but revocation fences pending requests",async t=>{
  const f=await fixture(t,[{driver:"native"},{}]);
  const wake=emptyPool(f);
  await f.start([{},{}]);await f.snap();
  await f.edit({action:"role",value:{name:"new",profileId:"one"}});
  f.tick();
  let s=await f.snap();
  assert.equal(s.hybrid.branches[0].reason,"POOL_EMPTY");
  assert.equal(s.run.instances.length,2);
  await f.edit({action:"remove",id:f.ids[0]});wake();
  s=await f.snap();
  assert.equal(s.hybrid.branches[0].reason,"AUTHORIZATION_CHANGED");
  assert.equal(f.calls.length,1);
});
test("branch holds only affect descendants, not siblings; changed evidence blocks late review",async t=>{
  const f=await fixture(t,[{driver:"native"},{},{}]);
  const wake=emptyPool(f);
  await f.start([{},{after:[f.ids[0]]},{}]);
  const s=await f.snap();
  await f.call("control",{action:"pause",taskId:s.hybrid.branches[0].id});
  await f.snap();
  fs.writeFileSync(path.join(f.root,"evidence.txt"),"18");
  wake();await f.snap();
  await f.call("control",{action:"resume",taskId:s.hybrid.branches[0].id});
  const out=await f.snap();
  assert.equal(out.hybrid.branches[0].reason,"EVIDENCE_CHANGED");
  assert.equal(out.hybrid.branches[1].reason,"DEPENDENCY_FAILED");
  assert.equal(f.calls.length,1);
});

test("partially completed leaf forwards verified read results, not the source's working memory",async t=>{
  const f=await fixture(t,[{allow:["text_digest"]},{driver:"native"},{allow:["text_digest"],profileId:"two"}],{
    model:async (ctx,calls)=>{
      if (ctx.selection.profileId==="two") return {content:"17"};
      if (calls.filter(c=>c.driver==="api").length===1)
        return {content:"private-88",toolCalls:[{id:"once",name:"text_digest",arguments:'{"text":"abc"}'}]};
      throw Object.assign(Error(),{code:"QUOTA_EXHAUSTED",rejectedBeforeStream:true});
    }});
  await f.edit({action:"resources",value:{takeover:"order",paidFallback:true,successors:[f.ids[2]],apiCalls:3,totalCalls:3}});
  await f.start([{},{after:[f.ids[0]]},{standby:true}]);
  const s=await f.snap();
  assert.equal(s.run.state,"completed",JSON.stringify([s.error,s.hybrid.branches.map(b=>b.reason)]));
  assert.equal(s.run.usage.modelCalls,3);
  assert.equal(s.hybrid.branches[0].history[0].receipts.length,1);
  assert.equal(s.handoffs[0].packet.data.facts.tools[0].receipt,true);
  assert.ok(f.calls[2].input.includes("ba7816bf8f01"));
  assert.ok(!f.calls[2].input.includes("private-88"));
});
test("strict vendor subagent policy rejects an unsupported native route",async t=>{
  const f=await fixture(t,[{driver:"native"},{}]);
  await assert.rejects(f.start([{},{}],{requireVendorBlock:true}),/disableNativeSubagents/);
  assert.equal(f.calls.length,0);
});
test("manual transfer is versioned, preserves total call ceiling and cannot race a second takeover",async t=>{
  const f=await fixture(t,[{driver:"native"},{},{profileId:"two"},{}]);
  await f.edit({action:"resources",value:{takeover:"wait",successors:[f.ids[2]],paidFallback:true,totalCalls:2}});
  emptyPool(f);
  await f.start([{},{},{standby:true},{after:[f.ids[0]]}]);
  const s=await f.snap();
  const request={taskId:s.hybrid.branches[0].id,role:f.ids[2],revision:1,confirm:true};
  await f.call("branch-handoff",request);
  await assert.rejects(f.call("branch-handoff",request),{code:"STALE_HANDOFF"});
  const out=await f.snap();
  assert.equal(out.handoffs[0].state,"succeeded");
  assert.equal(out.hybrid.branches.at(-1).reason,"PROJECT_BUDGET");
  assert.equal(out.run.usage.modelCalls,2);
});


test("approved effect interrupted between dispatch and receipt stays quarantined on restart",async t=>{
  const registry=require("../src/mas/capability-registry").builtinRegistry();
  let count=0;
  registry.register({id:"counter",version:1,type:"custom",drivers:["api"],source:"controlled",provider:"fixture",
    description:"Controlled effect",sideEffect:"approval-required",input:{type:"object",properties:{},additionalProperties:false}},
    ()=>{count++;f.capture();return {count};});
  const f=await fixture(t,[{allow:["counter"],readOnly:false},{}],{registry,model:async (ctx,calls)=>
    calls.length===1?{content:"",toolCalls:[{id:"once",name:"counter",arguments:"{}"}]}:{content:"done"}});
  await f.start([{},{}]);
  const before=await f.snap(),task=before.run.tasks[0];
  assert.equal(task.state,"awaiting-approval");
  assert.equal(count,0);
  await f.call("approve",{taskId:task.taskId,executionId:task.harness.toolExecutions[0].executionId,approved:true});
  await f.snap();
  assert.equal(count,1);
  const after=await f.restart(true);
  assert.equal(after.hybrid.branches[0].reason,"TOOL_OUTCOME_UNCERTAIN");
  assert.equal(after.hybrid.branches[0].occupied,true);
  assert.equal(f.report().jobs[0].state,"unknown");
  assert.equal(count,1);
  await assert.rejects(f.start([{},{}]),{code:"RUN_BUSY"});
});
