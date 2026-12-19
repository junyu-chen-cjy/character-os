"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const {createStudioControl}=require("../src/mas/studio-control");
const scopes=["roles","duties","layers","models","tools","links","ownership","dependencies","strategy"];
const primary={driver:"programmable",provider:"codex",model:"demo",effort:"low"};
const api={driver:"api",profileId:"review",model:"review-v2",effort:"high"};
function contract(roles) {
  return {
    analysis:{complexity:"moderate",scale:"single report",skills:["inspection"],resources:[],
      deliverables:["report"],independentAudit:false,discussionRounds:0,protocol:"Share evidence",
      reworkLimit:0,onFailure:"Stop for review",conflicts:[],alternatives:[]},
    tasks:roles.map((r,i)=>({role:r.id,inputs:["document"],outputs:[i?"notes":"report"],work:"Inspect "+r.name,
      acceptance:"Check every page",reviewOf:[],calls:1,libraryId:"",reason:"Needed for "+r.name}))
  };
}
function output() {
  const roles=["lead","check","review"].map((id,i)=>({id,name:id,layer:"L"+(i+1),binding:"primary",tools:[],
    owner:"",after:i===2?["check"]:[],responsibility:"Verify "+id}));
  return {roles,...contract(roles),links:[{from:"check",to:"review",type:"communicates"}],criteria:["Pass the checker"],
    concurrency:2,supervision:"Human review",rationale:"Independent review",risks:[]};
}
function request(extra={}) {
  return {mode:"automatic",requestId:randomUUID(),goal:"Review a document",revision:0,confirm:true,
    config:{primary,calls:1,tokens:32000,cost:32000,timeout:30,failure:"stop",scope:scopes,locked:[],tools:[]},...extra};
}
async function fixture(t) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"planner-")),calls=[],pools=[];
  const profile={...api,provider:"controlled",identity:"fixture",capabilities:{tools:true},hasKey:true};
  const options={filename:path.join(dir,"studio.db"),scheduling:{interval:0,observations:()=>pools},
    catalog:()=>({listProfiles:()=>[profile],defaultSelection:profile,resolveRoleBinding:()=>profile,
      capabilitiesFor:()=>profile.capabilities,model:async c=>{
        calls.push(c);
        if (f.tool && calls.length===1) return {content:"",toolCalls:[{id:"digest",name:"text_digest",arguments:'{"text":"review"}'}],usage:{total:50}};
        return {content:c.projectId.startsWith("design:")?JSON.stringify(f.result):"ok",usage:{total:100}};
      }}),
    adapters:{codex:{discover:async()=>({models:[{model:"demo",efforts:["low"]}]}),execute:async c=>{
      c.signal.throwIfAborted();c.emit("submitting");calls.push(c);
      await f.wait;
      return {stage:"completed",body:JSON.stringify(f.responses?.shift() || f.result),observed:{usage:{tokens:{totalTokens:123}}}};
    }}}};
  let studio=createStudioControl(options);
  const p=await studio.command("create",{name:"Planner"});
  t.after(async()=>{await studio.close();fs.rmSync(dir,{recursive:true,force:true});});
  const call=(op,args)=>studio.command(op,{id:p.id,version:p.version,...args});
  const f={calls,call,pools,p,tick:()=>studio.scheduler.tick(),result:output(),restart:async()=>{await studio.close();studio=createStudioControl(options);},
    async edit(change) {Object.assign(p,await call("apply",{change,hash:(await call("preview",{change})).hash}));},
    async run(input) {const id=await call("start",{...input,confirm:true});await studio.settled(id);return (await call("snapshot",{runId:id})).run;},
    async accept(d) {
      assert.equal(d.state,"proposed",d.error);
      await call("planner-accept",{requestId:d.id,revision:d.revision,confirm:true});
      Object.assign(p,(await call("snapshot")).project);
    }};
  return f;
}
test("Programmable proposal survives restart, edits, duplicate and stale acceptance",async t=>{
  const f=await fixture(t),q=request();
  const d=await f.call("planner-request",q);
  assert.equal(d.state,"proposed",d.error);
  assert.equal(f.calls[0].driver.model,"demo");
  assert.equal(f.calls[0].enabled,false);
  assert.equal((await f.call("snapshot")).project.roles.length,0);
  await f.restart();
  assert.equal((await f.call("planner-request",q)).state,"proposed");
  assert.equal(f.calls.length,1);
  const proposal=structuredClone(d.proposal);
  proposal.roles[0].name="Updated";
  const edited=await f.call("planner-revise",{proposal,requestId:d.id,revision:d.revision});
  await assert.rejects(f.accept(d),/STALE_PROPOSAL/);
  await f.accept(edited);
  assert.equal(f.p.roles[0].name,"Updated");
  assert.equal(f.p.mode,"automatic");
  assert.equal((await f.call("snapshot")).scheduling.spent,1);
});
test("API Planner uses isolated harness and accepted automatic graph runs as pinned Hybrid",async t=>{
  const f=await fixture(t),q=request();
  q.config.primary=api;
  f.result.analysis.independentAudit=true;
  f.result.tasks[2].reviewOf=["check"];
  f.result.roles[1].owner="lead";
  f.result.links.push({from:"check",to:"review",type:"delegates"});
  await assert.rejects(f.call("planner-request",q),/PAID_NOT_AUTHORIZED/);
  await f.accept(await f.call("planner-request",{...q,allowApi:true}));
  assert.equal(f.calls[0].selection.effort,"high");
  assert.ok(JSON.stringify(f.calls[0].messages).includes("Review a document"));
  const run=await f.run({type:"hybrid"});
  assert.equal(run.state,"completed",run.failure);
  assert.equal(run.instances.length,3);
  assert.equal(f.calls.length,4);
  assert.ok(f.calls.slice(1).every(c=>JSON.stringify(c.messages).includes("Task contract")));
  assert.ok(f.calls.slice(1).some(c=>JSON.stringify(c.messages).includes("Check every page")));
});
test("Manual and fixed template execute locally. Limited adaptation preserves locked roles",async t=>{
  const f=await fixture(t);
  await f.edit({action:"role",value:{name:"A",layer:"L1",responsibility:"Review",...api}});
  const input={type:"integrity",role:f.p.roles[0].id,tool:"text_digest",text:"17"};
  assert.equal((await f.run(input)).state,"completed");
  const bp=await f.call("blueprint",{name:"fixed"});
  await f.edit({action:"blueprint",source:bp.id,goal:"New goal"});
  assert.equal((await f.run(input)).state,"completed");
  assert.equal(f.calls.length,0);
  const q=request({mode:"template"});
  q.config.templates=true;
  q.config.scope=["duties"];q.config.locked=[input.role];
  f.result.roles=[{...f.result.roles[0],id:input.role,binding:input.role,tools:["text_digest"]}];
  f.result.links=[];f.result.concurrency=3;Object.assign(f.result,contract(f.result.roles));
  const d=await f.call("planner-request",q);
  assert.equal(d.request.templates[0].id,bp.id);
  assert.equal(d.error,"LOCKED_DUTIES");
  assert.equal(d.state,"conflict");
  assert.deepEqual(d.conflict.alternatives,["KEEP_TEMPLATE","REVIEW_SCOPE"]);
  q.config.locked=[];
  const good=await f.call("planner-request",{...q,revision:d.revision,requestId:randomUUID()});
  await f.accept(good);
  assert.equal(f.p.roles[0].name,"lead");
});
test("Proposals cannot add grants, references, cycles or exceed budgets",async t=>{
  const f=await fixture(t);
  let revision=0;
  for (const [mutate,error] of [
    [r=>r.roles[0].files=["secret"],"INVALID_CONTRACT"],
    [r=>r.roles[0].tools=["file_digest"],"PERMISSION_SCOPE"],
    [r=>r.links[0].to="missing","UNKNOWN_REFERENCE"],
    [r=>r.roles[1].after=["review"],"DEPENDENCY_CYCLE"],
    [r=>r.concurrency=8,"INVALID_LIMIT"],
    [r=>r.roles[0].binding="unknown","MODEL_UNAVAILABLE"]
  ]) {
    f.result=output();mutate(f.result);
    const d=await f.call("planner-request",request({revision}));
    assert.equal(d.error,error);revision=d.revision;
    assert.equal((await f.call("snapshot")).project.roles.length,0);
  }
  const q=request({revision});q.config.tokens=512;
  assert.equal((await f.call("planner-request",q)).error,"PROJECT_BUDGET");
  assert.equal(f.calls.length,6);
});
test("Authorized API planning tool uses the existing harness and the same project call ceiling",async t=>{
  const f=await fixture(t),q=request({allowApi:true});
  f.tool=true;
  Object.assign(q.config,{primary:api,calls:2,digestTool:true});
  const d=await f.call("planner-request",q);
  assert.equal(d.state,"proposed",d.error);
  assert.equal(d.calls,2);
  assert.equal(d.receipts[0].toolCalls,1);
  assert.equal(d.receipts[0].tokens,150);
  assert.match(JSON.stringify(f.calls[1].messages),/sha256/i);
  assert.equal((await f.call("snapshot")).scheduling.spent,2);
});
test("Depleted subscription only switches to an explicitly allowed resource; rejected plans never run",async t=>{
  const f=await fixture(t),q=request();
  f.pools.push({pool:"codex",at:Date.now(),remaining:0,minutes:300});
  q.config.alternate=api;
  await assert.rejects(f.call("planner-request",q),/PAID_NOT_AUTHORIZED/);
  q.allowApi=true;
  f.result.roles.forEach(r=>r.binding="alternate");
  const d=await f.call("planner-request",q);
  assert.equal(d.selected,"alternate");
  assert.equal(d.reason,"POOL_EMPTY");
  assert.equal(f.calls[0].selection.model,api.model);
  await f.call("planner-reject",{requestId:d.id,revision:d.revision});
  await assert.rejects(f.accept(d),/STALE_PROPOSAL/);
  assert.equal((await f.call("snapshot")).project.roles.length,0);
});
test("Duplicate submission is fenced during execution and stale graph changes invalidate the proposal",async t=>{
  const f=await fixture(t),q=request(),pause=Promise.withResolvers();
  f.wait=pause.promise;
  const first=f.call("planner-request",q);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal((await f.call("planner-request",q)).state,"planning");
  assert.equal(f.calls.length,1);
  await f.edit({action:"role",value:{name:"Human"}});
  pause.resolve();
  assert.equal((await first).error,"VERSION_CONFLICT");
  assert.equal(f.calls.length,1);
});
test("Only explicitly portable fixed templates can populate a fresh project",async t=>{
  const f=await fixture(t);
  await f.edit({action:"role",value:{name:"Reviewer",...api}});
  await f.call("blueprint",{name:"Private"});
  const shared=await f.call("blueprint",{name:"Shared",portable:true});
  Object.assign(f.p,await f.call("create",{name:"Another",mode:"template"}));
  const view=await f.call("snapshot");
  assert.deepEqual(view.blueprints.map(x=>x.id),[shared.id]);
  await f.edit({action:"blueprint",source:shared.id,goal:"Fresh objective"});
  assert.equal(f.p.roles[0].name,"Reviewer");
  assert.equal(f.p.goal,"Fresh objective");
  assert.equal(f.calls.length,0);
});

test("One small bug task is valid, overstaffing is advisory, coverage and independent review are mandatory",async t=>{
  const f=await fixture(t);
  const q=request({goal:"Identify a fix for twice(x) returning x+1"});
  f.result.analysis.complexity="small";
  f.result.roles[1].responsibility=f.result.roles[0].responsibility;
  const d=await f.call("planner-request",q);
  assert.ok(d.warnings.some(w=>w.code==="OVERSIZED"));
  assert.ok(d.warnings.some(w=>w.code==="SIMILAR_DUTIES"));
  const proposal=structuredClone(d.proposal);
  proposal.roles.length=proposal.tasks.length=1;
  proposal.links=[];proposal.concurrency=1;
  const revise=()=>f.call("planner-revise",{requestId:d.id,revision:d.revision,proposal});
  proposal.analysis.independentAudit=true;
  await assert.rejects(revise(),/MISSING_AUDIT/);
  proposal.analysis.independentAudit=false;
  proposal.tasks[0].outputs=["unrelated"];
  await assert.rejects(revise(),/UNCOVERED_DELIVERABLE/);
  proposal.tasks[0].outputs=["report"];
  await f.accept(await revise());
  assert.equal(f.p.roles.length,1);
  assert.equal(f.calls.length,1);
});

test("Software delivery splits mixed work, audit follows both branches and retains bounded rework policy",async t=>{
  const f=await fixture(t),q=request({goal:"Build client and server with independent verification"});
  q.config.profiles=["review"];
  const r=f.result;
  Object.assign(r.analysis,{complexity:"complex",independentAudit:true,discussionRounds:1,reworkLimit:1,deliverables:["client","server","report"]});
  r.roles[2].binding="api0";
  r.roles[2].after=["lead","check"];
  r.tasks[2].reviewOf=["lead","check"];
  r.tasks[2].inputs=["client","server"];
  r.tasks.forEach((v,i)=>v.outputs=[r.analysis.deliverables[i]]);
  const d=await f.call("planner-request",q);
  assert.equal(d.state,"proposed",d.error);
  assert.deepEqual(d.waves,[["lead","check"],["review"]]);
  assert.deepEqual(d.allocations.map(v=>v.driver),["programmable","programmable","api"]);
  assert.ok(d.warnings.some(w=>w.code==="NEEDS_FILE_SCOPE"));
  assert.equal(d.allocations[2].cost,null);
  assert.equal(d.allocations[2].availability.source,"unknown");
  await f.accept(d);
  const design=f.p.design;
  assert.deepEqual(design.jobs[2].task.reviewOf,design.jobs[2].after);
  assert.equal(design.analysis.reworkLimit,1);
  assert.equal((await f.call("snapshot")).history.length,0);
});

test("Non-software plan reuses only authorized library provenance without publishing project roles",async t=>{
  const f=await fixture(t);
  await f.edit({action:"role",value:{name:"Editor",layer:"L1",responsibility:"Review language",...api}});
  const ref=await f.call("publish",{role:f.p.roles[0].id,expected:0});
  Object.assign(f.p,await f.call("create",{name:"Essay"}));
  const q=request({goal:"Edit an essay and write a reader report"});
  q.config.library=true;
  f.result.tasks[0].libraryId=ref.id;
  f.result.roles[0].name="Essay editor";
  f.result.tasks[0].work="Edit prose";
  const d=await f.call("planner-request",q);
  await f.accept(d);
  assert.deepEqual(f.p.sources[f.p.roles[0].id],{id:ref.id,version:1});
  assert.equal((await f.call("snapshot")).library.length,1);
  assert.equal(f.p.design.jobs[0].work,"Edit prose");
});

test("Repair uses remaining budget, retains diagnostics and never retries permission violations",async t=>{
  const f=await fixture(t),bad=output(),q=request();
  bad.tasks.pop();
  f.responses=[bad,output()];
  Object.assign(q.config,{failure:"repair",calls:2});
  let d=await f.call("planner-request",q);
  assert.equal(d.state,"proposed",d.error);
  assert.equal(d.calls,2);
  assert.equal(d.diagnostics[0].error,"TASK_COVERAGE");
  f.responses=[bad,bad];
  d=await f.call("planner-request",{...q,requestId:randomUUID(),revision:d.revision});
  assert.equal(d.error,"TASK_COVERAGE");
  assert.equal(d.diagnostics.length,2);
  f.result.roles[0].tools=["file_digest"];
  d=await f.call("planner-request",{...q,requestId:randomUUID(),revision:d.revision});
  assert.equal(d.error,"PERMISSION_SCOPE");
  assert.equal(d.calls,1);
});

test("Only unsent opt-in planning wakes once after restart and quota recovery",async t=>{
  const f=await fixture(t),q=request();
  q.config.wait=true;
  const pool={pool:"codex",at:Date.now(),remaining:0,minutes:300};
  f.pools.push(pool);
  const d=await f.call("planner-request",q);
  assert.equal(d.state,"waiting",d.error);
  await f.call("planner-cancel-wait",{requestId:d.id,revision:d.revision});
  pool.remaining=20;f.tick();
  assert.equal(f.calls.length,0);
  pool.remaining=0;
  const retry=await f.call("planner-request",{...q,revision:(await f.call("snapshot")).planner.revision,requestId:randomUUID()});
  assert.equal(retry.state,"waiting");
  await f.restart();
  f.tick();
  assert.equal(f.calls.length,0);
  pool.remaining=40;f.tick();
  assert.equal(f.calls.length,0); // the same observation timestamp cannot prove recovery
  pool.at=Date.now()+100;
  f.tick();f.tick();
  await new Promise(resolve=>setImmediate(resolve));
  const {planner}=await f.call("snapshot");
  assert.equal(planner.state,"proposed",planner.error);
  assert.equal(f.calls.length,1);
});
