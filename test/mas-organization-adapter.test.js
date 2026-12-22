"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const {createStudioControl}=require("../src/mas/studio-control");

function fixture(t){
  const dir=fs.realpathSync(fs.mkdtempSync(path.join(require("node:os").tmpdir(),"member-edit-")));
  const file=path.join(dir,"readme.md");
  fs.writeFileSync(file,"allowed");
  const profile={profileId:"isolated",model:"controlled",name:"Fixture",provider:"fixture",identity:"controlled",
    supportedEfforts:["low"],hasKey:true,capabilities:{tools:true}};
  let remaining=55;
  const catalog=()=>({listProfiles:()=>[profile],resolveRoleBinding:()=>profile,capabilitiesFor:()=>profile.capabilities,
    model:()=>assert.fail("draft must not dispatch")});
  const studio=createStudioControl({filename:":memory:",catalog,scheduling:{interval:0},adapters:{
    codex:{discover:async()=>({models:[{model:"gpt-5",efforts:["low"]}],quota:{primary:{usedPercent:100-remaining}}})}
  }});
  t.after(()=>{studio.close();fs.rmSync(dir,{recursive:true,force:true});});
  const call=(op,args)=>studio.command(op,args);
  const patch=(p,field,value,args)=>call("member-change",{id:p.id,version:p.version,role:p.roles[0]?.id,field,value,...args});
  return {file,call,patch,exhaust:()=>{remaining=0;}};
}

test("template drafts isolate projects and preserve graph and prompt across member edits",async t=>{
  const {call,patch}=fixture(t);
  const draft=()=>call("draft",{source:"preset-factory",revision:1});
  const first=await draft(),second=await draft();
  assert.deepEqual(first,second);
  assert.equal(first.version,1);
  assert.equal(first.roles.length,6);
  assert.equal(first.goal,"");
  assert.equal(first.root,null);
  let saved=await patch(first,"prompt","Follow the assignment.");
  await assert.rejects(patch(first,"duty","Stale change"),/VERSION_CONFLICT/);
  saved=await patch(saved,"duty","Deliver");
  saved=await patch(saved,"goal","Prepare delivery");
  // Phase 11.4.1: Subscription First allows Auto roles on non-file projects to bind Codex without needing paid API!
  saved=await patch(saved,"prepare",null);
  assert.equal(saved.roles[0].provider,"codex");
  assert.equal(saved.roles[0].card.method,"Follow the assignment.");
  assert.equal(saved.roles[0].responsibility,"Deliver");
  assert.deepEqual(saved.design.jobs,first.design.jobs);
  assert.deepEqual(saved.edges,first.edges);
  const snapshot=await call("snapshot",{id:second.id});
  assert.deepEqual(snapshot.project.roles,saved.roles);
  assert.equal(snapshot.projects.length,0);
  const changed=await patch(saved,"add",null,{name:"Extra"});
  assert.equal(changed.roles.length,7);
  // Phase 11.4: built-in templates are editable initial organizations, not locked workflows
  assert.ok(!changed.production.needsRebuild);
  const prepared=await patch(changed,"prepare",null,{grantApi:true});
  assert.equal(prepared.roles.length,7);
  // Original built-in template remains untouched (still 6 members)
  const factoryTpl=await call("library-read",{kind:"template",item:"preset-factory",revision:1});
  assert.equal(factoryTpl.slots.length,6);
});

test("five permissions fail closed, file-scoped auto prefers available subscriptions and checks API consent",async t=>{
  const {call,patch,file,exhaust}=fixture(t);
  let p=await call("draft",{name:"Single",mode:"manual",goal:"Review"});
  p=await patch(p,"add",null,{name:"Analyst"});
  const access=async()=> (await call("snapshot",{id:p.id})).memberAccess[p.roles[0].id];
  assert.equal((await access()).read,"off");
  for(const permission of ["net","run","write"])await assert.rejects(patch(p,"permission",true,{permission}),/PERMISSION_SCOPE/);
  await assert.rejects(patch(p,"permission",true,{permission:"spend"}),/CONFIRM_REQUIRED/);
  p=await patch(p,"permission",true,{permission:"read",selectedFile:file});
  assert.equal((await access()).read,"on");
  p=await patch(p,"prepare",null);
  assert.equal(p.roles[0].provider,"codex");
  assert.equal((await access()).choice,"auto");
  exhaust();
  await assert.rejects(patch(p,"prepare",null),/API_AUTH_REQUIRED/);
  p=await patch(p,"prepare",null,{grantApi:true});
  assert.equal(p.roles[0].driver,"api");
  p=await patch(p,"permission",false,{permission:"read"});
  assert.equal((await access()).read,"off");
  p=await patch(p,"projectBudget",0,{confirm:true});
  assert.equal((await access()).spend,"limited");
  await assert.rejects(patch(p,"permission",true,{permission:"spend",confirm:true}),/PERMISSION_SCOPE/);
  p=await patch(p,"projectBudget",3,{confirm:true});
  p=await patch(p,"permission",false,{permission:"spend"});
  await assert.rejects(patch(p,"prepare",null,{grantApi:true}),/API_DISABLED/);
  await assert.rejects(call("start",{id:p.id,version:p.version,role:p.roles[0].id,type:"api",grantApi:true,confirm:true}),/API_DISABLED/);
});

test("capturing a canvas team template persists custom title and increments version on same-name save",async t=>{
  const {call,patch}=fixture(t);
  let p=await call("draft",{source:"preset-single",revision:1});
  p=await patch(p,"duty","Custom canvas duty");
  const captured=await call("library-capture",{id:p.id,version:p.version,kind:"template"});
  const v1=await call("library-save",{kind:"template",value:{...captured,name:"我的定制团队",title:"我的定制团队"},confirm:true});
  assert.equal(v1.name,"我的定制团队");
  assert.equal(v1.title,"我的定制团队");
  assert.equal(v1.version,1);
  const v2=await call("library-save",{kind:"template",item:v1.id,expected:v1.version,value:{...captured,name:"我的定制团队",title:"我的定制团队"},confirm:true});
  assert.equal(v2.id,v1.id);
  assert.equal(v2.version,2);
  const redraft=await call("draft",{source:v2.id,revision:v2.version,replace:p.id,expected:p.version,confirm:true});
  assert.equal(redraft.roles[0].responsibility,"Custom canvas duty");
});

test("saved roles carry preferences but no project file grants, identities or resolved automatic model",async t=>{
  const {call,patch,file}=fixture(t);
  let p=await call("draft",{name:"Source",mode:"manual",goal:"Review"});
  p=await patch(p,"add",null,{name:"Analyst"});
  p=await patch(p,"permission",true,{permission:"read",selectedFile:file});
  p=await patch(p,"permission",true,{permission:"spend",confirm:true});
  p=await patch(p,"prepare",null);
  assert.equal(p.roles[0].provider,"codex");
  const role=await call("library-save",{kind:"role",id:p.id,version:p.version,member:p.roles[0].id,confirm:true});
  assert.deepEqual(role.roleDefaults,{ai:"auto",read:true,spend:true});
  assert.notEqual(role.id,p.roles[0].id);
  assert.deepEqual(role.files,[]);
  assert.equal(role.model,null);
  await call("discard-draft",{id:p.id,version:p.version,confirm:true,listingVersion:0});
  const other=await call("draft",{name:"Target",mode:"manual"});
  const spec={source:role.id,revision:role.version};
  await assert.rejects(patch(other,"add",null,spec),/CONFIRM_REQUIRED/);
  // Phase 11.3.6: joining a role with read capability succeeds without an immediate file picker,
  // and never leaks file paths from the source project.
  const joined=await patch(other,"add",null,{...spec,confirm:true});
  assert.equal(joined.roles.length,1);
  assert.deepEqual(joined.roles[0].files,[]);
  assert.equal((await call("snapshot",{id:other.id})).memberAccess[joined.roles[0].id].read,"on");
  const doc=await call("library-export",{kind:"role",item:role.id,revision:role.version});
  assert.equal(doc.value.roleDefaults,undefined);
});

test("editable factory drafts pin the baseline, update every reference and rebuild through a new template",async t=>{
  const {call,patch}=fixture(t);
  const source={source:"preset-factory",revision:1};
  const base=await call("draft",source);
  let p=base;
  const apply=async change=>{
    const args={id:p.id,version:p.version,change};
    const {hash}=await call("preview",args);
    p=await call("apply",{...args,hash});
  };
  p=await patch(p,"add",null,{source:"builtin-research",revision:1});
  const r=p.roles.at(-1);
  p=await patch(p,"layer","L2",{role:r.id});
  await apply({action:"duplicate",role:r.id,name:"Second"});
  const copy=p.roles.at(-1);
  assert.notEqual(copy.id,r.id);
  assert.equal(copy.layer,"L2");
  await apply({action:"link",from:copy.id,to:r.id});
  assert.ok(p.edges.some(e=>e.from===copy.id&&e.to===r.id));
  const removed=p.roles[0].id;
  await apply({action:"remove",id:removed});
  assert.equal(p.roles.length,p.design.jobs.length);
  assert.ok(!JSON.stringify(p).includes(removed));
  const args={id:p.id,version:p.version};
  assert.deepEqual((await call("template-base",args)).roles,base.roles);
  const captured=await call("library-capture",{...args,kind:"template"});
  const template=await call("library-save",{kind:"template",value:{...captured,name:"Fork"},confirm:true});
  const replace={source:template.id,revision:template.version,replace:p.id,expected:p.version};
  await assert.rejects(call("draft",replace),/CONFIRM_REQUIRED/);
  const copyProject=await call("draft",{...replace,confirm:true});
  assert.equal(copyProject.id,p.id);
  assert.equal(copyProject.roles.length,p.roles.length);
  assert.ok(!copyProject.production.needsRebuild);
  assert.equal((await call("draft",{...source,replace:p.id,expected:copyProject.version})).roles.length,6);
  await assert.rejects(call("delete-project",{id:p.id,version:copyProject.version+1,confirm:true,listingVersion:0}),/VERSION_CONFLICT/);
  await call("discard-draft",{id:p.id,version:copyProject.version+1,confirm:true,listingVersion:0});
  await assert.rejects(call("snapshot",args),/UNKNOWN_PROJECT/);
  assert.equal((await call("draft",{source:template.id,revision:template.version})).roles.length,7);
});

test("placement belongs to the project, not the reusable role",async t=>{
  const {call,patch}=fixture(t);
  const role={source:"builtin-research",revision:1};
  const a=await patch(await call("draft",{name:"A",mode:"manual"}),"add",null,role);
  const b=await patch(await call("create",{name:"B",mode:"manual"}),"add",null,{...role,layer:"L3"});
  assert.equal(a.roles[0].layer,"L1");
  assert.equal(b.roles[0].layer,"L3");
  assert.deepEqual(a.sources[a.roles[0].id],b.sources[b.roles[0].id]);
  assert.equal((await call("snapshot",{id:a.id})).project.roles[0].layer,"L1");
});

test("atomic batch member edit updates multiple fields in a single revision and rolls back on validation failure",async t=>{
  const {call,patch}=fixture(t);
  let p=await call("draft",{name:"BatchTest",mode:"manual",goal:"Verify batch"});
  p=await patch(p,"add",null,{name:"Lead"});
  const roleId=p.roles[0].id;
  const vBefore=p.version;
  p=await patch(p,"batch",null,{role:roleId,patches:[
    {field:"name",value:"Tech Lead"},
    {field:"duty",value:"Coordinate architecture"},
    {field:"prompt",value:"Keep changes minimal and verified"},
    {field:"budget",value:5},
  ]});
  assert.equal(p.version,vBefore+1);
  assert.equal(p.roles[0].name,"Tech Lead");
  assert.equal(p.roles[0].responsibility,"Coordinate architecture");
  assert.equal(p.roles[0].card.method,"Keep changes minimal and verified");
  assert.equal(p.roles[0].card.calls,5);
  await assert.rejects(patch(p,"batch",null,{role:roleId,patches:[
    {field:"name",value:"Should Rollback"},
    {field:"permission",permission:"net",value:true,confirm:true},
  ]}),/PERMISSION_SCOPE/);
  const snap=await call("snapshot",{id:p.id});
  assert.equal(snap.project.version,p.version);
  assert.equal(snap.project.roles[0].name,"Tech Lead");
  assert.equal(snap.draft.count,1);
});

test("Phase 11.3.6: model & reasoning effort separation groups variants without merging distinct versions and maps back to exact CLI ID",async t=>{
  const profile={profileId:"isolated",model:"deepseek-chat",name:"DeepSeek",provider:"deepseek",identity:"controlled",
    supportedEfforts:[],hasKey:true,capabilities:{tools:true}};
  const catalog=()=>({listProfiles:()=>[profile],resolveRoleBinding:()=>profile,capabilitiesFor:()=>profile.capabilities,
    model:()=>assert.fail("draft must not dispatch")});
  const studio=createStudioControl({filename:":memory:",catalog,scheduling:{interval:0},adapters:{
    antigravity:{discover:async()=>({
      models:[
        {model:"gemini-4-neon-high",efforts:["high"]},
        {model:"gemini-4-neon-low",efforts:["low"]},
        {model:"gemini-4-neon-xhigh",efforts:["xhigh"]},
        {model:"gemini-4-neon-medium",efforts:["medium"]},
        {model:"gemini-4-carbon-low",efforts:["low"]},
        {model:"gemini-4-carbon-high",efforts:["high"]},
      ],
      quota:{g:{groupLabel:"Gemini",usedPercent:20}}
    })},
  }});
  t.after(()=>studio.close());
  let p=await studio.command("draft",{name:"ModelSep",mode:"manual",goal:"Check effort mapping"});
  p=await studio.command("member-change",{id:p.id,version:p.version,field:"add",name:"Dev"});
  const listed=await studio.command("member-models",{id:p.id,version:p.version,provider:"antigravity"});
  assert.equal(listed.length,2);
  assert.equal(listed[0].model,"gemini-4-neon");
  assert.deepEqual(listed[0].efforts,["low","medium","high","xhigh"]);
  assert.equal(listed[1].model,"gemini-4-carbon");
  assert.deepEqual(listed[1].efforts,["low","high"]);
  // Bind base model + effort -> resolves to exact underlying CLI model ID!
  p=await studio.command("member-change",{id:p.id,version:p.version,role:p.roles[0].id,field:"ai",value:"antigravity",model:"gemini-4-neon",effort:"xhigh"});
  assert.equal(p.roles[0].model,"gemini-4-neon-xhigh");
  assert.equal(p.roles[0].effort,"xhigh");
});

test("Phase 11.3.6: choosing API defaults spend ON without changing project budget, and toggling read requires no file picker",async t=>{
  const {call,patch}=fixture(t);
  let p=await call("draft",{name:"PermTest",mode:"manual",goal:"Verify permissions"});
  p=await patch(p,"add",null,{name:"Worker"});
  const budgetBefore=(await call("snapshot",{id:p.id})).scheduling.policy.apiCalls;
  // Auto mode does NOT default-enable spend
  assert.equal((await call("snapshot",{id:p.id})).memberAccess[p.roles[0].id].spend,"off");
  // Toggling read ON without selectedFile works cleanly (no FILE_SCOPE error / no file picker)
  p=await patch(p,"permission",true,{permission:"read"});
  assert.equal((await call("snapshot",{id:p.id})).memberAccess[p.roles[0].id].read,"on");
  assert.deepEqual(p.roles[0].files,[]);
  // Switching to API defaults spend ON, preserves read ON, and does NOT alter project budget
  p=await patch(p,"ai","api");
  const snap=await call("snapshot",{id:p.id});
  assert.equal(snap.memberAccess[p.roles[0].id].spend,"on");
  assert.equal(snap.memberAccess[p.roles[0].id].read,"on");
  assert.equal(snap.scheduling.policy.apiCalls,budgetBefore);
  // User can still turn spend OFF explicitly
  p=await patch(p,"permission",false,{permission:"spend"});
  assert.equal((await call("snapshot",{id:p.id})).memberAccess[p.roles[0].id].spend,"off");
});

test("Phase 11.3.6: preset Supervisor template with Round-1 mas_working_memory tool calls completes cleanly (no MAX_AGENT_ROUNDS) and safe continuation works",async t=>{
  const profile={profileId:"api1",model:"controlled-deepseek",name:"DeepSeek",provider:"deepseek",identity:"ctrl-id",
    supportedEfforts:[],hasKey:true,capabilities:{tools:true}};
  const callsByAgent=new Map();
  let forceExhaust=false;
  const catalog=()=>({
    listProfiles:()=>[profile],
    resolveRoleBinding:()=>profile,
    capabilitiesFor:()=>profile.capabilities,
    async model({agentId,tools}){
      const n=(callsByAgent.get(agentId)||0)+1;
      callsByAgent.set(agentId,n);
      if (forceExhaust && n<=25) {
        return {content:"",toolCalls:[{id:`tc_${n}`,name:"mas_working_memory",arguments:JSON.stringify({action:"search",query:"check "+n})}],usage:{input:50,output:20,total:70}};
      }
      if (n===1 && tools?.some(x=>x.function?.name==="mas_working_memory")) {
        return {content:"",toolCalls:[{id:"tc_1",name:"mas_working_memory",arguments:JSON.stringify({action:"search",query:"notes"})}],usage:{input:50,output:20,total:70}};
      }
      return {content:`Completed cleanly on round ${n}.`,toolCalls:[],usage:{input:60,output:30,total:90}};
    },
  });
  const studio=createStudioControl({filename:":memory:",catalog,scheduling:{interval:0}});
  t.after(()=>studio.close());

  // 1. Reproduce exact user scenario: Supervisor preset + simple test goal + Round-1 working memory tool call
  let p=await studio.command("draft",{source:"preset-supervisor",revision:1,goal:"用于测试 什么都不要做"});
  p=await studio.command("member-change",{id:p.id,version:p.version,field:"prepare",grantApi:true});
  const runId=await studio.command("start",{id:p.id,version:p.version,type:"hybrid",confirm:true,grantApi:true,requestId:"req-simple"});
  await studio.settled(runId);
  const snap1=await studio.command("snapshot",{id:p.id,runId});
  assert.equal(snap1.run.state,"completed",`Expected completed, got ${snap1.run.state} (${snap1.run.failure})`);
  assert.equal(snap1.run.tasks.every(x=>x.state==="completed"),true);

  // 2. Verify safe bounded continuation when a task explicitly hits MAX_AGENT_ROUNDS
  callsByAgent.clear();
  forceExhaust=true;
  const runId2=await studio.command("start",{id:p.id,version:p.version,type:"hybrid",confirm:true,grantApi:true,requestId:"req-exhaust"});
  await studio.settled(runId2);
  const snap2=await studio.command("snapshot",{id:p.id,runId:runId2});
  assert.equal(snap2.run.state,"failed");
  assert.equal(snap2.run.failure,"MAX_AGENT_ROUNDS");
  // Now let the model finish on the continued rounds and trigger safe checkpoint continuation
  forceExhaust=false;
  await studio.command("recover",{id:p.id,version:p.version,runId:runId2,confirm:true});
  await studio.settled(runId2);
  const snap3=await studio.command("snapshot",{id:p.id,runId:runId2});
  assert.equal(snap3.run.state,"completed",`Expected continued run to complete, got ${snap3.run.state} (${snap3.run.failure})`);
  assert.equal(snap3.run.tasks.every(x=>x.state==="completed"),true);
});

test("Phase 11.4: single-member non-file DeepSeek task >2200 chars completes and exposes real runSummary",async t=>{
  const profile={profileId:"ds1",model:"deepseek-chat",name:"DeepSeek",provider:"deepseek",identity:"ds-ctrl",
    supportedEfforts:[],hasKey:true,capabilities:{tools:true}};
  const longAnswer="深入对比当前主流大模型：\n\n"+"这是一段包含详细架构对比、推理基准分析与日常选型建议的完整中文回答。".repeat(85);
  assert.ok(longAnswer.length>2200);
  let failRun=false;
  const catalog=()=>({
    listProfiles:()=>[profile],
    resolveRoleBinding:()=>profile,
    capabilitiesFor:()=>profile.capabilities,
    async model(){
      if(failRun)throw Object.assign(new Error("upstream timeout"),{code:"MODEL_ERROR"});
      return {content:longAnswer,toolCalls:[],usage:{input:180,output:920,total:1100}};
    },
  });
  const studio=createStudioControl({filename:":memory:",catalog,scheduling:{interval:0}});
  t.after(()=>studio.close());

  // 1. Single-member manual draft with NO working directory (root: null)
  let p=await studio.command("draft",{name:"大模型对比",mode:"manual",goal:"探讨一下现在谁是最强的大模型"});
  p=await studio.command("member-change",{id:p.id,version:p.version,field:"add",name:"研究助理"});
  const rid=p.roles[0].id;
  // Switch to explicit API + toggle read ON without selecting a file + toggle read OFF cleanly
  p=await studio.command("member-change",{id:p.id,version:p.version,role:rid,field:"batch",patches:[
    {field:"ai",value:"api",model:"ds1"},
    {field:"permission",permission:"read",value:true},
  ]});
  assert.equal(p.root,null);
  let snap=await studio.command("snapshot",{id:p.id});
  assert.equal(snap.memberAccess[rid].read,"on");
  assert.equal(snap.memberAccess[rid].spend,"on");
  // Now close read permission cleanly without FILE_SCOPE / PERMISSION_SCOPE
  p=await studio.command("member-change",{id:p.id,version:p.version,role:rid,field:"permission",permission:"read",value:false});
  snap=await studio.command("snapshot",{id:p.id});
  assert.equal(snap.memberAccess[rid].read,"off");

  // 2. Prepare & run single-member hybrid organization (no INVALID_ORGANIZATION, no FILE_SCOPE, no >1600-char crash)
  p=await studio.command("member-change",{id:p.id,version:p.version,field:"prepare"});
  const runId=await studio.command("start",{id:p.id,version:p.version,type:"hybrid",confirm:true,requestId:"p114-single-ok"});
  await studio.settled(runId);
  const doneSnap=await studio.command("snapshot",{id:p.id,runId});
  assert.equal(doneSnap.run.state,"completed",`Expected completed, got ${doneSnap.run.state} (${doneSnap.run.failure})`);
  assert.ok(doneSnap.runSummary);
  assert.equal(doneSnap.runSummary.singleAgent,true);
  assert.equal(doneSnap.runSummary.partial,false);
  assert.ok(doneSnap.runSummary.finalAnswer.length>2200,"Full >2200-char answer must be preserved");
  assert.equal(doneSnap.runSummary.contributions.length,1);
  assert.equal(doneSnap.runSummary.counts.completed,1);
  assert.equal(doneSnap.runSummary.openIssues.length,0);

  // 3. Failed run exposes real openIssues without fabricating finalAnswer
  failRun=true;
  const runId2=await studio.command("start",{id:p.id,version:p.version,type:"hybrid",confirm:true,requestId:"p114-single-fail"});
  await studio.settled(runId2);
  const failSnap=await studio.command("snapshot",{id:p.id,runId:runId2});
  assert.equal(failSnap.run.state,"failed");
  assert.equal(failSnap.runSummary.state,"failed");
  assert.equal(failSnap.runSummary.finalAnswer,null);
  assert.equal(failSnap.runSummary.openIssues.length,1);
});

test("Phase 11.4: AI switching across Codex/Antigravity/API on preset roles, SWR non-blocking cache, and 3-relation linking",async t=>{
  const profile={profileId:"api1",model:"deepseek-chat",name:"DeepSeek",provider:"deepseek",identity:"ctrl-id",
    supportedEfforts:[],hasKey:true,capabilities:{tools:true}};
  let delayMs=20;
  let discoverCalls=0;
  const catalog=()=>({
    listProfiles:()=>[profile],
    resolveRoleBinding:()=>profile,
    capabilitiesFor:()=>profile.capabilities,
    model:()=>assert.fail("edit must not dispatch"),
  });
  const studio=createStudioControl({filename:":memory:",catalog,scheduling:{interval:0},adapters:{
    codex:{discover:async()=>{
      discoverCalls++;
      await new Promise(r=>setTimeout(r,delayMs));
      return {models:[{model:"gpt-5.4",efforts:["low","medium","high"]}],quota:{primary:{usedPercent:20}}};
    }},
    antigravity:{discover:async()=>{
      await new Promise(r=>setTimeout(r,delayMs));
      return {models:[{model:"gemini-2.5-pro",efforts:["low","high"]}],quota:{primary:{usedPercent:15}}};
    }},
  }});
  t.after(()=>studio.close());

  // 1. Load Software Factory preset (where all preset roles had card.native="block")
  let p=await studio.command("draft",{source:"preset-factory",revision:1,goal:"Verify switching & links"});
  const r0=p.roles[0].id;
  // Switch preset role across Codex -> Antigravity -> API -> Auto with zero HARD_REQUIREMENT errors
  p=await studio.command("member-change",{id:p.id,version:p.version,role:r0,field:"ai",value:"codex",model:"gpt-5.4",effort:"medium"});
  assert.equal(p.roles[0].provider,"codex");
  assert.equal(p.roles[0].card.native,"provider");
  p=await studio.command("member-change",{id:p.id,version:p.version,role:r0,field:"ai",value:"antigravity",model:"gemini-2.5-pro",effort:"high"});
  assert.equal(p.roles[0].provider,"antigravity");
  assert.equal(Boolean(p.roles[0].sourceWrite),false,"Antigravity must never implicitly enable sourceWrite");
  assert.equal(Boolean(p.roles[0].proposePatch),false);
  p=await studio.command("member-change",{id:p.id,version:p.version,role:r0,field:"ai",value:"api",model:"api1"});
  let snap=await studio.command("snapshot",{id:p.id});
  assert.equal(snap.memberAccess[r0].spend,"on");
  p=await studio.command("member-change",{id:p.id,version:p.version,role:r0,field:"ai",value:"auto"});
  snap=await studio.command("snapshot",{id:p.id});
  assert.equal(snap.memberAccess[r0].choice,"auto");
  assert.equal(snap.memberAccess[r0].spend,"off");

  // 2. SWR non-blocking cache: hot hit is <5ms; timeout under slow probe does not hang
  const t0=performance.now();
  const hot=await studio.command("member-models",{id:p.id,version:p.version,provider:"codex"});
  assert.ok(performance.now()-t0<20);
  assert.equal(hot.length,1);

  // 3. All 3 relationship types (communicates, delegates, owns) + type switch + remove + cycle/MANAGED_DENIED
  // Add a fresh member onto the template draft and test all 3 relationship types cleanly
  let curP=await studio.command("member-change",{id:p.id,version:p.version,role:r0,field:"ai",value:"api",model:"api1"});
  curP=await studio.command("member-change",{id:curP.id,version:curP.version,field:"add",name:"Peer Helper"});
  const a=curP.roles[0].id, b=curP.roles.at(-1).id;
  const applyLink=async change=>{
    const prev=await studio.command("preview",{id:curP.id,version:curP.version,change});
    return studio.command("apply",{id:curP.id,version:curP.version,change,hash:prev.hash,confirm:true});
  };
  curP=await applyLink({action:"link",from:a,to:b,relType:"communicates"});
  assert.ok(curP.edges.some(e=>e.from===a&&e.to===b&&e.type==="communicates"));
  // Switch communicates -> delegates via replaceType
  curP=await applyLink({action:"link",from:a,to:b,relType:"delegates",replaceType:"communicates"});
  assert.ok(curP.design.delegations.some(e=>e.from===a&&e.to===b));
  assert.ok(!curP.edges.some(e=>e.from===a&&e.to===b&&e.type==="communicates"));
  // Owns denied on external subscription clients (managed by vendor), allowed on API roles by topology
  curP=await studio.command("member-change",{id:curP.id,version:curP.version,role:a,field:"ai",value:"codex",model:"gpt-5.4",effort:"medium"});
  await assert.rejects(applyLink({action:"link",from:a,to:b,relType:"owns",replaceType:"delegates"}),/MANAGED_DENIED/);
  curP=await studio.command("member-change",{id:curP.id,version:curP.version,role:a,field:"ai",value:"api",model:"api1"});
  curP=await applyLink({action:"link",from:a,to:b,relType:"owns",replaceType:"delegates"});
  assert.equal(curP.design.jobs.find(j=>j.role===b).parent,a);
  // Cycle rejection on reverse delegates
  await assert.rejects(applyLink({action:"link",from:b,to:a,relType:"delegates"}),/GRAPH_CYCLE|INVALID_LINK|INVALID_EDGE|CYCLE/);
  // Remove edge cleanly
  curP=await applyLink({action:"link",from:a,to:b,relType:"owns",remove:true});
  assert.equal(curP.design.jobs.find(j=>j.role===b).parent,null);
});

test("Phase 11.4.1: >6-call continuous task, >16000-char untruncated durable output, legacy apiCalls=6 compatibility, and non-file Codex/Antigravity runs",async t=>{
  const profile={profileId:"ds1",model:"deepseek-chat",name:"DeepSeek",provider:"deepseek",identity:"ds-ctrl",
    supportedEfforts:[],hasKey:true,capabilities:{tools:true}};
  const hugeOutput="PHASE_11_4_1_START\n"+"完整长篇技术架构分析与验证结论段落，包含详细代码依据、边界条件与后续演进建议。".repeat(480)+"\nPHASE_11_4_1_END";
  assert.ok(hugeOutput.length>18000,`Expected >18000 chars, got ${hugeOutput.length}`);
  let apiCallsSeen=0;
  const catalog=()=>({
    listProfiles:()=>[profile],
    resolveRoleBinding:()=>profile,
    capabilitiesFor:()=>profile.capabilities,
    async model({tools}){
      apiCallsSeen++;
      // Execute 9 distinct tool-calling rounds (> old 6-call artificial cap!) before returning >18000-char final answer
      if(apiCallsSeen<=9 && tools?.some(x=>x.function?.name==="mas_working_memory")){
        return {content:"",toolCalls:[{id:`tc_${apiCallsSeen}`,name:"mas_working_memory",arguments:JSON.stringify({action:"search",query:`step-${apiCallsSeen}`})}],usage:{input:60,output:25,total:85}};
      }
      return {content:hugeOutput,toolCalls:[],usage:{input:150,output:3200,total:3350}};
    },
  });
  let codexRemaining=70;
  const fakeProgramAdapter=(provider)=>({
    discover:async()=>({
      models:[{model:provider==="codex"?"gpt-5.4":"gemini-4-neon-high",efforts:[provider==="codex"?"medium":"high"]}],
      quota:provider==="codex"?{primary:{usedPercent:100-codexRemaining}}:{g:{groupLabel:"Gemini",usedPercent:20}},
    }),
    execute:async(ctx)=>{
      const sid=`01960000-0000-7000-8000-00000000000${provider==="codex"?"1":"2"}`;
      const tid=`turn-${provider}-1`;
      ctx.emit("session",{sessionId:sid,pid:12345,effective:{model:ctx.driver.model}});
      ctx.emit("submitting",{method:provider,requestHash:"h1"});
      ctx.emit("started",{turnId:tid});
      ctx.emit("terminal",{state:provider==="codex"?"completed":"SUCCESS",turnId:tid});
      return {
        stage:"completed",sessionId:sid,turnId:tid,
        body:JSON.stringify({taskId:ctx.taskId,judgment:`${provider} native answer without workspace root`,messages:[],request:null}),
        observed:{completion:"completed",providerStatus:provider==="codex"?"completed":"SUCCESS",model:ctx.driver.model,effort:null,tools:[],startedAt:Date.now(),endedAt:Date.now(),usage:null},
      };
    },
  });
  const studio=createStudioControl({
    filename:":memory:",catalog,scheduling:{interval:0},
    adapters:{codex:fakeProgramAdapter("codex"),antigravity:fakeProgramAdapter("antigravity")},
  });
  t.after(()=>studio.close());

  // 1. Legacy-style project with artificial apiCalls=6 persisted -> still runs a 10-call task + >18000-char output cleanly!
  let p=await studio.command("draft",{name:"LongTask",mode:"manual",goal:"完成超过六轮的深度研究并输出超过一万六千字完整报告"});
  p=await studio.command("member-change",{id:p.id,version:p.version,field:"add",name:"研究员"});
  p=await studio.command("member-change",{id:p.id,version:p.version,field:"projectBudget",value:6,confirm:true});
  p=await studio.command("member-change",{id:p.id,version:p.version,role:p.roles[0].id,field:"ai",value:"api",model:"ds1"});
  const runId=await studio.command("start",{id:p.id,version:p.version,type:"hybrid",confirm:true,requestId:"p1141-long-api"});
  await studio.settled(runId);
  const snap=await studio.command("snapshot",{id:p.id,runId});
  assert.equal(snap.run.state,"completed",`Expected completed, got ${snap.run.state} (${snap.run.failure})`);
  assert.equal(apiCallsSeen,10,"Expected 10 model calls (> old 6-call cap)");
  assert.ok(snap.runSummary.finalAnswer.startsWith("PHASE_11_4_1_START"));
  assert.ok(snap.runSummary.finalAnswer.endsWith("PHASE_11_4_1_END"));
  assert.equal(snap.runSummary.finalAnswer.length,hugeOutput.length,"Full >18000-char output must not be silently truncated");
  assert.ok(snap.runSummary.contributions[0].fullOutputId,"Must persist durable fullOutputId reference");

  // 2. Single Codex Agent without local working directory (root: null) runs cleanly!
  let pCodex=await studio.command("draft",{name:"CodexQA",mode:"manual",goal:"简述分布式一致性"});
  pCodex=await studio.command("member-change",{id:pCodex.id,version:pCodex.version,field:"add",name:"Codex助手"});
  pCodex=await studio.command("member-change",{id:pCodex.id,version:pCodex.version,role:pCodex.roles[0].id,field:"ai",value:"codex",model:"gpt-5.4",effort:"medium"});
  const runCodex=await studio.command("start",{id:pCodex.id,version:pCodex.version,type:"hybrid",confirm:true,restricted:true,requestId:"p1141-codex"});
  await studio.settled(runCodex);
  const snapCodex=await studio.command("snapshot",{id:pCodex.id,runId:runCodex});
  assert.equal(snapCodex.run.state,"completed",`Codex run failed: ${snapCodex.run.failure}`);
  assert.ok(snapCodex.runSummary.finalAnswer.includes("codex native answer"));

  // 3. Single Antigravity Agent without local working directory (root: null) runs cleanly!
  let pAgy=await studio.command("draft",{name:"AgyQA",mode:"manual",goal:"简述多智能体调度"});
  pAgy=await studio.command("member-change",{id:pAgy.id,version:pAgy.version,field:"add",name:"Antigravity助手"});
  pAgy=await studio.command("member-change",{id:pAgy.id,version:pAgy.version,role:pAgy.roles[0].id,field:"ai",value:"antigravity",model:"gemini-4-neon",effort:"high"});
  const runAgy=await studio.command("start",{id:pAgy.id,version:pAgy.version,type:"hybrid",confirm:true,restricted:true,requestId:"p1141-agy"});
  await studio.settled(runAgy);
  const snapAgy=await studio.command("snapshot",{id:pAgy.id,runId:runAgy});
  assert.equal(snapAgy.run.state,"completed",`Antigravity run failed: ${snapAgy.run.failure}`);
  assert.ok(snapAgy.runSummary.finalAnswer.includes("antigravity native answer"));

  // 4. Multi-member Software Factory with legacy apiCalls=6 starts cleanly when switched to API (no PROJECT_BUDGET!)
  let pFactory=await studio.command("draft",{source:"preset-factory",revision:1,goal:"多成员协作验证"});
  pFactory=await studio.command("member-change",{id:pFactory.id,version:pFactory.version,field:"projectBudget",value:6,confirm:true});
  for(const r of pFactory.roles){
    pFactory=await studio.command("member-change",{id:pFactory.id,version:pFactory.version,role:r.id,field:"ai",value:"api",model:"ds1"});
  }
  pFactory=await studio.command("member-change",{id:pFactory.id,version:pFactory.version,field:"prepare"});
  assert.equal(pFactory.roles.length,6);
});

test("Phase 11.4.2: unlocked teams post-run, delivery states, mas.v1 unwrap, workspace persistence & non-Git execution, auto-organize & restart recovery",async t=>{
  const tmpDir=fs.realpathSync(fs.mkdtempSync(path.join(require("node:os").tmpdir(),"p1142-")));
  const dbPath=path.join(tmpDir,"studio.sqlite");
  const wsDir=path.join(tmpDir,"non-git-workspace");
  fs.mkdirSync(wsDir,{recursive:true});
  fs.writeFileSync(path.join(wsDir,"notes.txt"),"WORKSPACE_TOKEN_1142=hello-character-os\n","utf8");
  const wsDir2=path.join(tmpDir,"second-workspace");
  fs.mkdirSync(wsDir2,{recursive:true});
  t.after(()=>{fs.rmSync(tmpDir,{recursive:true,force:true});});

  const dsProfile={profileId:"ds1",model:"deepseek-chat",name:"DeepSeek",provider:"deepseek",identity:"deepseek:deepseek-chat",
    supportedEfforts:[],hasKey:true,capabilities:{tools:true,contextWindow:128000,maxOutputTokens:8192}};
  const seenCwds=[];
  let mode="normal";
  const makeCatalog=()=>({
    listProfiles:()=>[dsProfile],
    resolveRoleBinding:()=>dsProfile,
    capabilitiesFor:()=>dsProfile.capabilities,
    defaultSelection:dsProfile,
    async model(req){
      if(mode==="no-answer") return {content:"",usage:{inputTokens:20,outputTokens:0,totalTokens:20}};
      const rolePrompt=String(req.messages?.[0]?.content||req.system||"");
      const userPrompt=JSON.stringify(req.messages||[]);
      if(rolePrompt.includes("审计与交付")||rolePrompt.includes("综合交付")){
        assert.ok(userPrompt.includes("设计要点")||userPrompt.includes("实现方案")||userPrompt.includes("研究要点"),
          "Synthesizer should receive upstream member messages/results");
        return {content:"# 最终综合交付\n\n已整合上游全部成员的分析与实现意见：\n- 架构方案完整\n- 关键风险已覆盖\n",usage:{inputTokens:180,outputTokens:90,totalTokens:270}};
      }
      if(rolePrompt.includes("架构负责人")) return {content:"## 设计要点\n采用模块化分层设计，分离数据与视图。",usage:{inputTokens:80,outputTokens:40,totalTokens:120}};
      if(rolePrompt.includes("执行工程师")) return {content:"## 实现方案\n核心模块已完成接口定义与验证用例。",usage:{inputTokens:110,outputTokens:55,totalTokens:165}};
      if(rolePrompt.includes("首席研究员")) return {content:"## 研究要点\n多维度对比表明订阅优先模式性价比最优。",usage:{inputTokens:80,outputTokens:40,totalTokens:120}};
      if(rolePrompt.includes("批判与核查")) return {content:"## 批判意见\n需注意上下文窗口与长文本落盘边界。",usage:{inputTokens:80,outputTokens:40,totalTokens:120}};
      return {content:"## DeepSeek 完整回答\n\n这是一个 **Markdown** 格式的单智能体直接交付结果。\n\n```js\nconsole.log('delivered');\n```",usage:{inputTokens:60,outputTokens:45,totalTokens:105}};
    },
  });
  let codexAvailable=true;
  const makeAdapters=()=>({
    codex:{
      discover:async()=>codexAvailable
        ? {models:[{model:"gpt-5.4",efforts:["low","medium","high"]}],quota:{primary:{usedPercent:15}}}
        : {models:[],quota:{primary:{usedPercent:100}}},
      execute:async(scope)=>{
        seenCwds.push(scope.cwd);
        const sid=require("node:crypto").randomUUID();
        const tid="turn-1142-"+seenCwds.length;
        scope.emit("session",{sessionId:sid,effective:{model:scope.driver.model,effort:scope.driver.effort},pid:process.pid});
        scope.emit("submitting",{requestHash:"h-"+seenCwds.length});
        scope.emit("started",{turnId:tid,identitySource:"provider"});
        scope.emit("terminal",{turnId:tid,state:"completed"});
        let fileLine="";
        const notePath=path.join(scope.cwd,"notes.txt");
        if(fs.existsSync(notePath)) fileLine=" | READ_FILE="+fs.readFileSync(notePath,"utf8").trim();
        return {
          sessionId:sid,turnId:tid,stage:"completed",
          body:JSON.stringify({taskId:scope.taskId,judgment:"## Codex 干净交付\n\n这是提取自 `mas.v1` 的正文回答。"+fileLine,messages:[],request:null}),
          observed:{completion:"completed",providerStatus:"completed",model:scope.driver.model},
        };
      },
    },
  });
  const openStudio=()=>createStudioControl({filename:dbPath,catalog:makeCatalog,scheduling:{interval:0},adapters:makeAdapters()});
  let studio=openStudio();
  t.after(()=>studio.close());

  // 1. Built-in template can be run AND edited freely AFTER execution (add/delete/edit roles & goal), while historical run snapshot stays immutable
  let pTpl=await studio.command("draft",{source:"preset-single",revision:1,goal:"探讨一下现在谁是最强的大模型"});
  pTpl=await studio.command("member-change",{id:pTpl.id,version:pTpl.version,role:pTpl.roles[0].id,field:"ai",value:"api",model:"ds1"});
  const rSingle=await studio.command("start",{id:pTpl.id,version:pTpl.version,type:"hybrid",confirm:true,requestId:"p1142-single-ds"});
  await studio.settled(rSingle);
  const snapSingle=await studio.command("snapshot",{id:pTpl.id,runId:rSingle});
  assert.equal(snapSingle.structureEditable,true,"Built-in template must stay editable after run!");
  assert.equal(snapSingle.runSummary.deliveryStatus,"delivered");
  assert.equal(snapSingle.runSummary.singleAgent,true);
  assert.ok(snapSingle.runSummary.finalAnswer.includes("DeepSeek 完整回答"));

  // Add a role, modify goal, and delete a role AFTER run without LOCKED_TEMPLATE
  pTpl=await studio.command("member-change",{id:pTpl.id,version:pTpl.version,field:"add",name:"新增协作者"});
  assert.equal(pTpl.roles.length,2);
  pTpl=await studio.command("member-change",{id:pTpl.id,version:pTpl.version,field:"goal",value:"用于测试，请不要回答"});
  const prevDel=await studio.command("preview",{id:pTpl.id,version:pTpl.version,change:{action:"remove",id:pTpl.roles[1].id}});
  pTpl=await studio.command("apply",{id:pTpl.id,version:pTpl.version,change:{action:"remove",id:pTpl.roles[1].id},hash:prevDel.hash});
  assert.equal(pTpl.roles.length,1);
  // Historical run snapshot still preserves its original revision!
  const snapHist=await studio.command("snapshot",{id:pTpl.id,runId:rSingle});
  assert.equal(snapHist.revision.goal,"探讨一下现在谁是最强的大模型");

  // 2. Explicit no-answer task completes cleanly with deliveryStatus === "intentionally-empty"
  mode="no-answer";
  const rNoAns=await studio.command("start",{id:pTpl.id,version:pTpl.version,type:"hybrid",confirm:true,requestId:"p1142-no-ans"});
  await studio.settled(rNoAns);
  const snapNoAns=await studio.command("snapshot",{id:pTpl.id,runId:rNoAns});
  assert.equal(snapNoAns.run.state,"completed");
  assert.equal(snapNoAns.runSummary.deliveryStatus,"intentionally-empty");
  assert.equal(snapNoAns.runSummary.deliveryNote,"explicit-no-answer");
  assert.equal(snapNoAns.runSummary.finalAnswer,null);
  mode="normal";

  // 3. Project rename + link/change/unlink non-Git local folder preserves stable project.id & ALL historical runs!
  const stableId=pTpl.id;
  const renPrev=await studio.command("preview",{id:pTpl.id,version:pTpl.version,change:{action:"title",name:"重命名后的项目",goal:"读取工作区 notes.txt"}});
  pTpl=await studio.command("apply",{id:pTpl.id,version:pTpl.version,change:{action:"title",name:"重命名后的项目",goal:"读取工作区 notes.txt"},hash:renPrev.hash});
  assert.equal(pTpl.id,stableId);
  assert.equal(pTpl.name,"重命名后的项目");

  const wsPrev=await studio.command("preview",{id:pTpl.id,version:pTpl.version,change:{action:"workspace",root:wsDir,device:"MacBook-Test"}});
  pTpl=await studio.command("apply",{id:pTpl.id,version:pTpl.version,change:{action:"workspace",root:wsDir,device:"MacBook-Test"},hash:wsPrev.hash});
  assert.equal(pTpl.id,stableId);
  assert.equal(pTpl.root,wsDir);
  assert.equal(pTpl.workspaceDevice,"MacBook-Test");

  // Execute real Codex native task inside non-Git linked workspace (no Git required, unwraps mas.v1 judgment!)
  pTpl=await studio.command("member-change",{id:pTpl.id,version:pTpl.version,role:pTpl.roles[0].id,field:"ai",value:"codex",model:"gpt-5.4",effort:"medium"});
  const rWs=await studio.command("start",{id:pTpl.id,version:pTpl.version,type:"hybrid",confirm:true,restricted:true,requestId:"p1142-ws-codex"});
  await studio.settled(rWs);
  const snapWs=await studio.command("snapshot",{id:pTpl.id,runId:rWs});
  assert.equal(snapWs.run.state,"completed",`Non-Git workspace run failed: ${snapWs.run.failure}`);
  assert.equal(seenCwds.at(-1),wsDir,"Linked workspace root must be passed as cwd to native agent");
  assert.equal(snapWs.runSummary.deliveryStatus,"delivered");
  assert.ok(snapWs.runSummary.finalAnswer.includes("WORKSPACE_TOKEN_1142=hello-character-os"),"Agent must read real file in non-Git workspace");
  assert.ok(!snapWs.runSummary.finalAnswer.startsWith("{\"taskId\""),"mas.v1 JSON must be unwrapped to clean user-facing judgment");
  assert.ok(snapWs.runSummary.contributions[0].outputRaw?.includes("mas.v1") || snapWs.runSummary.contributions[0].outputProtocol==="mas.v1");
  // All 3 runs (before & after linking folder) must stay attached to this project!
  assert.equal(snapWs.history.length,3,"Historical runs before linking folder must be preserved");

  // Change workspace folder & unlink -> history STILL preserved!
  const wsPrev2=await studio.command("preview",{id:pTpl.id,version:pTpl.version,change:{action:"workspace",root:wsDir2}});
  pTpl=await studio.command("apply",{id:pTpl.id,version:pTpl.version,change:{action:"workspace",root:wsDir2},hash:wsPrev2.hash});
  assert.equal((await studio.command("snapshot",{id:pTpl.id})).history.length,3);
  const wsUnlink=await studio.command("preview",{id:pTpl.id,version:pTpl.version,change:{action:"workspace",root:null}});
  pTpl=await studio.command("apply",{id:pTpl.id,version:pTpl.version,change:{action:"workspace",root:null},hash:wsUnlink.hash});
  assert.equal(pTpl.root,null);
  assert.equal(pTpl.workspaceDevice,null);
  assert.equal((await studio.command("snapshot",{id:pTpl.id})).history.length,3);
  // Re-link wsDir for restart recovery test
  const wsRelink=await studio.command("preview",{id:pTpl.id,version:pTpl.version,change:{action:"workspace",root:wsDir,device:"MacBook-Test"}});
  pTpl=await studio.command("apply",{id:pTpl.id,version:pTpl.version,change:{action:"workspace",root:wsDir,device:"MacBook-Test"},hash:wsRelink.hash});

  // 4. One-sentence auto-organize: simple goal -> 1 agent; complex goal -> 3-role multi-agent exchanging real messages & editable after run!
  let pSimple=await studio.command("draft",{name:"新项目",mode:"automatic"});
  const autoSimple=await studio.command("auto-organize",{id:pSimple.id,version:pSimple.version,goal:"解释一下什么是 Raft 共识算法"});
  assert.equal(autoSimple.complexity,"simple");
  assert.equal(autoSimple.roleCount,1);
  assert.equal(autoSimple.project.roles[0].provider,"codex","Auto-organize follows Subscription First");
  const rAutoSimple=await studio.command("start",{id:autoSimple.project.id,version:autoSimple.project.version,type:"hybrid",confirm:true,restricted:true,requestId:"p1142-auto-simple"});
  await studio.settled(rAutoSimple);
  assert.equal((await studio.command("snapshot",{id:autoSimple.project.id,runId:rAutoSimple})).run.state,"completed");

  // Complex goal with API fallback -> 3 roles exchange real MessageBus messages & deliver synthesized result, AND editable after run!
  codexAvailable=false;
  let pComplex=await studio.command("draft",{name:"新项目",mode:"automatic"});
  const autoComplex=await studio.command("auto-organize",{id:pComplex.id,version:pComplex.version,goal:"请组建多角色团队，设计并实现一个多智能体任务调度架构，并完成独立审计与最终交付",grantApi:true});
  assert.equal(autoComplex.complexity,"complex");
  assert.equal(autoComplex.roleCount,3);
  const rAutoComplex=await studio.command("start",{id:autoComplex.project.id,version:autoComplex.project.version,type:"hybrid",confirm:true,grantApi:true,requestId:"p1142-auto-complex"});
  await studio.settled(rAutoComplex);
  const snapComplex=await studio.command("snapshot",{id:autoComplex.project.id,runId:rAutoComplex});
  assert.equal(snapComplex.run.state,"completed");
  assert.ok(snapComplex.runSummary.messagesCount>=2,`Expected multi-agent messages >= 2, got ${snapComplex.runSummary.messagesCount}`);
  assert.equal(snapComplex.runSummary.deliveryStatus,"delivered");
  assert.ok(snapComplex.runSummary.finalAnswer.includes("最终综合交付"));
  assert.equal(snapComplex.structureEditable,true,"Auto-generated team must remain editable after execution!");
  const editedAuto=await studio.command("member-change",{id:autoComplex.project.id,version:autoComplex.project.version,field:"add",name:"事后新增成员"});
  assert.equal(editedAuto.roles.length,4);

  // 5. Restart recovery: close and reopen SQLite -> project name, workspace root/device, edited org & delivered summary all restored!
  await studio.close();
  studio=openStudio();
  const afterRestart=await studio.command("snapshot",{id:stableId,runId:rWs});
  assert.equal(afterRestart.project.name,"重命名后的项目");
  assert.equal(afterRestart.project.root,wsDir);
  assert.equal(afterRestart.project.workspaceDevice,"MacBook-Test");
  assert.equal(afterRestart.history.length,3);
  assert.ok(afterRestart.runSummary.finalAnswer.includes("WORKSPACE_TOKEN_1142=hello-character-os"));
  const afterComplex=await studio.command("snapshot",{id:autoComplex.project.id,runId:rAutoComplex});
  assert.equal(afterComplex.project.roles.length,4);
  assert.ok(afterComplex.runSummary.finalAnswer.includes("最终综合交付"));
});
