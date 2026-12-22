"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {createStudioControl}=require("../src/mas/studio-control");
const {randomUUID}=require("node:crypto");
const profile={profileId:"test",name:"Fixture",model:"example",provider:"controlled",identity:"local",hasKey:true,
  capabilities:{tools:true},supportedEfforts:["low"],effort:"low"};
async function fixture(t) {
  const f={calls:[],profiles:[profile],pools:[]};
  const catalog=()=>({listProfiles:()=>f.profiles,defaultSelection:profile,resolveRoleBinding:d=>f.profiles.find(m=>m.profileId===d.profileId) || profile,
    capabilitiesFor:()=>profile.capabilities,model:async c=>{
      f.calls.push(JSON.stringify(c.messages));
      await f.hold;
      return {content:f.reply || "evidence-"+f.calls.length,usage:{total:100}};
    }});
  const studio=createStudioControl({filename:":memory:",catalog,scheduling:{interval:0,observations:()=>f.pools}});
  t.after(()=>studio.close());
  let p;
  f.create=async name=>p=await studio.command("create",{name});
  await f.create("First");
  f.call=(op,args)=>studio.command(op,{id:p.id,version:p.version,...args});
  f.snap=()=>f.call("snapshot");
  f.wake=async runId=>{await studio.scheduler.tick();await studio.settled(runId);return f.snap();};
  f.edit=async change=>p=await f.call("apply",{change,hash:(await f.call("preview",{change})).hash});
  f.use=(source,extra={})=>f.edit({action:"instantiate",source,goal:"Evaluate a sample; project private text",...extra});
  f.run=async()=>{
    const runId=await f.call("start",{type:"hybrid",confirm:true});
    await studio.settled(runId);
    return f.snap();
  };
  f.save=(kind,value,item,expected=0)=>f.call("library-save",{kind,value,item,expected,confirm:true});
  return f;
}
test("18 built-in roles compile in Studio and six real Hybrid graphs consume pinned contracts",async t=>{
  const f=await fixture(t),s=await f.snap();
  assert.equal(s.presets.length,18);assert.equal(s.templates.length,6);
  for (const r of s.presets) {
    await f.call("preview",{change:{action:"pull",source:r.id}});
    assert.ok(r.card.method.length>20 && !r.allow.length && !r.card.managed);
  }
  for (const v of s.templates) {
    const before=f.calls.length;
    const p=await f.use(v.id,{profile:"match"});
    assert.equal(p.design.jobs.length,v.slots.length);
    assert.equal(f.calls.length,before);
    const result=await f.run();
    assert.equal(result.run.state,"completed",JSON.stringify([v.id,result.error,result.hybrid.branches.map(x=>[x.name,x.state,x.reason])]));
    assert.equal(result.hybrid.receipt.tasks.length,v.slots.length);
    assert.equal(f.calls.length-before,v.slots.length);
    assert.ok(f.calls.slice(before).every(c=>c.includes("Task contract")));
    if(v.slots.length>1) assert.ok(result.run.messages.length>0);
    if (v.id==="preset-factory" || v.id==="preset-lab") {
      assert.ok(f.calls.at(-1).includes("evidence-"));
      assert.ok(result.run.usage.peakConcurrency>=2);
    }
  }
});
test("Library snapshots survive edit, removal and reuse, with distinct agents and no imported grants",async t=>{
  const f=await fixture(t);
  const seed=(await f.snap()).presets[0];
  const r=await f.save("role",{...seed,name:"Custom"});
  const v=await f.save("template",{...(await f.snap()).templates[0],slots:[{key:"lead",name:"Test",ref:r.id,version:1,work:"Inspect",layer:"L1",calls:1,after:[],reviewOf:[]}]});
  const first=await f.use(v.id);
  const hold=Promise.withResolvers();f.hold=hold.promise;
  const run=f.run();await new Promise(resolve=>setImmediate(resolve));
  const rev=await f.save("role",{...r,card:{...r.card,method:"New instructions"}},r.id,1);
  assert.equal(rev.version,2);
  await assert.rejects(f.save("role",r,r.id,1),/VERSION_CONFLICT/);
  hold.resolve();
  const a=await run;
  assert.equal(a.run.state,"completed");
  assert.equal(a.project.roles[0].card.method,r.card.method);
  const doc=await f.call("library-export",{kind:"template",item:v.id});
  assert.doesNotMatch(JSON.stringify(doc),/private text|profileId|sessionId|files|apiKey|credentials/i);
  await f.call("library-delete",{item:r.id,kind:"role",expected:2,confirm:true});
  const imported=await f.call("library-import",{kind:"template",document:doc});
  await f.create("Second");
  const next=await f.use(v.id);
  assert.notEqual(next.roles[0].id,first.roles[0].id);
  const b=await f.run();
  assert.notEqual(a.run.instances[0].id,b.run.instances[0].id);
  assert.equal(imported.slots[0].definition.card.method,r.card.method);
  assert.equal(b.history.length,1);
});
test("Editable template copy, budgets and absent capabilities fail closed. Shared pool recovers without paid calls",async t=>{
  const f=await fixture(t);
  const p=await f.use("preset-supervisor");
  // Phase 11.4.2: built-in templates initialize freely editable organizations (no LOCKED_TEMPLATE).
  assert.equal((await f.snap()).structureEditable,true);
  f.profiles=[];
  assert.ok((await f.snap()).readiness.every(x=>x.issue));
  await assert.rejects(f.run(),/PROFILE/);
  f.profiles=[profile];
  const pool=(await f.snap()).readiness[0].pool;
  f.pools.push({pool,at:Date.now(),remaining:0,minutes:60});
  assert.ok((await f.snap()).readiness.every(x=>x.wait==="POOL_EMPTY"));
  const s=await f.run();
  assert.equal(s.hybrid.branches[0].reason,"POOL_EMPTY");
  assert.equal(f.calls.length,0);
  f.pools.splice(0,1,{pool,remaining:80,at:Date.now()+10,minutes:60});
  assert.equal((await f.wake(s.run.runId)).run.state,"completed");
  assert.equal(f.calls.length,3);
});
test("Planner sees authorized templates and materializes actual versioned library instructions",async t=>{
  const f=await fixture(t);
  const req={mode:"automatic",requestId:randomUUID(),goal:"Review one question",revision:0,confirm:true,allowApi:true,
    config:{primary:{driver:"api",profileId:"test",model:"example",effort:"low"},calls:1,tokens:64000,cost:64000,timeout:30,
      failure:"stop",scope:require("../src/mas/design-contract").scopes,locked:[],tools:[],library:true,templates:true}};
  const seed=(await f.snap()).presets.find(r=>r.id==="builtin-executor");
  f.reply=JSON.stringify({roles:[{id:"fix",name:"Reviewer",layer:"L3",responsibility:"Check arithmetic",owner:"",after:[],
    binding:"primary",tools:[]}],links:[],criteria:["Show an example"],concurrency:1,supervision:"Check answer",
    rationale:"Single Agent",risks:[],analysis:{complexity:"small",scale:"one expression",skills:["arithmetic"],
      deliverables:["report"],resources:[],independentAudit:false,discussionRounds:0,protocol:"Deliver report",reworkLimit:0,
      onFailure:"Explain missing inputs",conflicts:[],alternatives:[]},tasks:[{role:"fix",work:"Check the answer",inputs:["expression"],
      outputs:["report"],acceptance:"Show the calculation",reviewOf:[],calls:1,libraryId:seed.id,reason:"Direct review"}]});
  const d=await f.call("planner-request",req);
  assert.equal(d.state,"proposed",d.error);
  assert.equal(d.request.templates.length,6);
  assert.ok(f.calls[0].includes("preset-lab"));
  await f.call("planner-accept",{requestId:d.id,revision:d.revision,confirm:true});
  const {project,library}=await f.snap();
  assert.deepEqual(project.roles[0].card,seed.card);
  assert.deepEqual(project.sources[project.roles[0].id],{id:seed.id,version:1});
  assert.equal(library.length,0);
});
test("Portable templates require new grants; locked adaptation and unauthorized ownership fail before dispatch",async t=>{
  const f=await fixture(t);
  const {templates,presets}=await f.snap();
  await f.use("preset-supervisor",{adapt:true});
  const draft=await f.call("library-capture",{kind:"template"});
  assert.doesNotMatch(JSON.stringify(draft),/project private text|profileId|sessionId/);
  await assert.rejects(f.call("planner-request",{mode:"template",requestId:randomUUID(),revision:0,confirm:true,config:{calls:1,tokens:1000,cost:1000,timeout:30,
    failure:"stop",scope:["ownership"],locked:[],tools:[]}}),/LOCKED_TEMPLATE/);
  const v=structuredClone(templates[1]);
  v.slots[0].owner="summary";
  // Phase 11.4.1+: artificial role subagent cap removed; template save succeeds cleanly without leaking grants.
  assert.ok(await f.save("template",v));
  const role=presets[0];
  const doc=await f.call("library-export",{kind:"role",item:role.id});
  Object.assign(doc.value,{allow:["network"],files:["private.txt"],driver:"native",sourceWrite:true});
  const imported=await f.call("library-import",{kind:"role",document:doc});
  assert.deepEqual(imported.allow,[]);
  assert.equal(imported.files,undefined);
  assert.equal(imported.driver,"api");
  doc.value.card.method="Authorization: private";
  await assert.rejects(f.call("library-import",{kind:"role",document:doc}),/SECRET/);
  const required=await f.save("role",{...role,card:{...role.card,required:["file_digest"]}});
  await f.create("Missing grant");
  await f.edit({action:"pull",source:required.id});
  assert.equal((await f.snap()).readiness[0].issue,"TOOL_REQUIRED");
  assert.equal(f.calls.length,0);
});
test("A project-local alternate needs separate approval and takes over only its pinned task",async t=>{
  const f=await fixture(t);
  f.profiles.push({...profile,profileId:"alternate",provider:"another",identity:"second"});
  const p=await f.use("preset-single");
  const src=p.roles[0].id;
  const next=await f.edit({action:"reserves",bindings:{[src]:"alternate"}});
  const dst=next.roles[1].id;
  assert.equal(next.resources.paidFallback,false);
  assert.equal((await f.call("library-capture",{kind:"template"})).slots.length,1);
  await f.edit({action:"resources",value:{takeover:"order",successors:[dst],paidFallback:true}});
  f.pools.push({pool:(await f.snap()).readiness[0].pool,remaining:0,minutes:60,at:Date.now()});
  const s=await f.run();
  assert.equal(s.run.state,"completed",JSON.stringify([s.error,s.hybrid.branches.map(b=>b.reason)]));
  assert.equal(s.handoffs[0].target.role,dst);
  assert.equal(f.calls.length,1);
});
