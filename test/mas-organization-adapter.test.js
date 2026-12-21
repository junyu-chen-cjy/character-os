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
  await assert.rejects(patch(saved,"prepare",null),/API_AUTH_REQUIRED/);
  saved=await patch(saved,"prepare",null,{grantApi:true});
  assert.equal(saved.roles[0].card.method,"Follow the assignment.");
  assert.equal(saved.roles[0].responsibility,"Deliver");
  assert.deepEqual(saved.design.jobs,first.design.jobs);
  assert.deepEqual(saved.edges,first.edges);
  const snapshot=await call("snapshot",{id:second.id});
  assert.deepEqual(snapshot.project.roles,saved.roles);
  assert.equal(snapshot.projects.length,0);
  const changed=await patch(saved,"add",null,{name:"Extra"});
  assert.equal(changed.roles.length,7);
  assert.ok(changed.production.needsRebuild);
  await assert.rejects(patch(changed,"prepare",null,{grantApi:true}),/REBUILD_REQUIRED/);
  await assert.rejects(call("start",{id:changed.id,version:changed.version,confirm:true,type:"hybrid"}),/REBUILD_REQUIRED/);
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
      if (forceExhaust && n<=4) {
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
