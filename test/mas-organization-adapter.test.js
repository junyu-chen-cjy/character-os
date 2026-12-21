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
  assert.notEqual(first.name,second.name);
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
  assert.deepEqual(snapshot.project.roles,second.roles);
  await assert.rejects(patch(saved,"add",null,{name:"Extra"}),/LOCKED_TEMPLATE/);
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
  const redraft=await call("draft",{source:v2.id,revision:v2.version});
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
  const other=await call("draft",{name:"Target",mode:"manual"});
  const spec={source:role.id,revision:role.version};
  await assert.rejects(patch(other,"add",null,spec),/CONFIRM_REQUIRED/);
  await assert.rejects(patch(other,"add",null,{...spec,confirm:true}),/FILE_SCOPE/);
  assert.deepEqual((await call("snapshot",{id:other.id})).project,other);
  const doc=await call("library-export",{kind:"role",item:role.id,revision:role.version});
  assert.equal(doc.value.roleDefaults,undefined);
});
