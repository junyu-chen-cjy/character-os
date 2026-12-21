"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { tmpdir } = require("node:os");
const { randomUUID } = require("node:crypto");
const { execFileSync } = require("node:child_process");
const { createStudioControl } = require("../src/mas/studio-control");
const { architectureTool } = require("../src/architecture-window");
const { builtinRegistry } = require("../src/mas/capability-registry");
const { createMcpManager } = require("../src/mas/mcp-client");

function temp(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(tmpdir(), "studio-")));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const integrity = { name: "Auditor", layer: "L3", allow: ["text_digest"] };
const config = { action: "project", mode: "manual", allowed: ["text_digest"], defaults: [], toolBudget: 12, share: true };
async function setup(t, options = {}, root) {
  const service = createStudioControl({ filename: ":memory:", ...options });
  t.after(() => service.close());
  let p = await service.command("create", { name: "Studio", root });
  const call = (op, args) => service.command(op, { id: p.id, version: p.version, ...args });
  async function apply(change) {
    const { hash } = await call("preview", { change });
    p = await call("apply", { change, hash });
    return p;
  }
  async function start(args) {
    return call("start", { type: "integrity", role: p.roles[0].id, confirm: true, tool: "text_digest", text: "abc", ...args });
  }
  async function finish(id) {
    await service.settled(id);
    const { run, error } = await call("snapshot", { runId: id });
    assert.equal(error, undefined);
    return run;
  }
  return { service, call, start, finish, apply, id:p.id };
}

test("Studio versions, directed edges, blueprint, same Chat query, isolated library, replay", async t => {
  const { service, call, apply, id, start, finish } = await setup(t);
  const tool = architectureTool(() => service);
  const stale = await call("preview", { change:config });
  assert.deepEqual(tool.execute({}), {projects:[]});
  assert.equal(tool.execute({projectId:id}).status, "error");
  await apply(config);
  await assert.rejects(call("apply", {version:1,change:config,hash:stale.hash}), /VERSION_CONFLICT/);
  const a = (await apply({ action:"role", value:{ ...integrity, files:["private.txt"], privateState:"not a field" } })).roles[0];
  await apply({ action:"language", text:"添加 L2 角色 Editor" });
  const pair = await apply({ action:"language", text:"Auditor links to Editor" });
  assert.equal(pair.edges[0].from, a.id);
  const bp = await call("blueprint", { name:"Review" });
  await apply({ action:"remove", id:a.id });
  assert.equal((await apply({action:"blueprint",source:bp.id})).edges.length, 1);
  const first = await finish(await start());
  assert.equal(first.state,"completed");
  assert.equal(JSON.parse(first.results[0].body).bytes,3);
  assert.equal(tool.execute({ projectId:id }).instances[0].id, first.instances[0].id);
  const def = await call("publish", {role:a.id, expected:0});
  assert.doesNotMatch(JSON.stringify(def), /private\.txt|privateState|abc/);
  const other = await service.command("create", {name:"Another"});
  const q = {id:other.id,version:1,change:{action:"pull",source:def.id}};
  q.hash=(await call("preview",q)).hash;
  const copy = await call("apply",q);
  assert.notEqual(copy.roles[0].id,a.id);
  assert.equal((await call("snapshot", {id:copy.id})).run,undefined);
  await assert.rejects(call("snapshot",{id:copy.id,runId:first.runId}),/PERMISSION_SCOPE/);
  await finish(await start());
  await assert.rejects(call("control",{runId:first.runId,action:"cancel"}),/READ_ONLY_HISTORY/);
  assert.equal((await call("snapshot",{runId:first.runId})).run.instances[0].id, first.instances[0].id);
});

test("Skill dependencies cannot grant authority, strict native controls refused, role denies override groups", async t => {
  const { call, apply } = await setup(t);
  await assert.rejects(call("preview",{change:{action:"role",value:{name:"A",inherit:false,skills:["integrity_review"]}}}),/SKILL_DEPENDENCY/);
  await assert.rejects(call("preview",{change:{action:"role",value:{name:"N",driver:"native",readOnly:true}}}),/HARD_REQUIREMENT/);
  await apply({...config,defaults:["text_digest"]});
  const role=(await apply({action:"role",value:{name:"A",groups:["integrity"],deny:["text_digest"]}})).roles[0];
  assert.deepEqual((await call("snapshot")).effective[role.id],[]);
  await assert.rejects(call("preview",{change:{action:"role",value:{...role,files:["../outside"]}}}));
});

test("Project scoped file digest rejects symlink and budget exhaustion", async t => {
  const dir=temp(t);
  fs.writeFileSync(path.join(dir,"ok.txt"),"abc");
  fs.symlinkSync("ok.txt",path.join(dir,"alias.txt"));
  const {apply,start,finish}=await setup(t,{},dir);
  await apply({...config,allowed:["file_digest"]});
  const r=(await apply({action:"role",value:{name:"A",allow:["file_digest"],files:["ok.txt","alias.txt"]}})).roles[0];
  const check = file => start({tool:"file_digest",file}).then(finish);
  assert.equal((await check("ok.txt")).state,"completed");
  assert.equal((await check("alias.txt")).state,"failed");
  await apply({action:"role",value:{...r,toolBudget:0}});
  assert.equal((await check("ok.txt")).state,"failed");
});

function mockCatalog(respond) {
  const selection = { profileId:"controlled",model:"model",identity:"fixture",effort:"low" };
  return () => ({ defaultSelection: selection, listProfiles:()=>[{...selection,supportedEfforts:["low"]}],
    resolveRoleBinding:()=>selection, capabilitiesFor:()=>({tools:true,levels:["low"]}), model:respond });
}
test("Controlled API model uses the actual harness, role grant and execution receipt", async t => {
  let n=0;
  const catalog=mockCatalog(async () => ++n===1 ? { content:"",toolCalls:[{id:"w1",name:"text_digest",arguments:'{"text":"abc"}'}] } : {content:"done"});
  const {apply,start,finish}=await setup(t,{catalog});
  await apply({action:"role",value:{...integrity,skills:["integrity_review"],profileId:"controlled",model:"model",effort:"low"}});
  const run=await finish(await start({type:"api",goal:"Calculate"}));
  assert.equal(run.state,"completed",run.failure);
  assert.equal(run.tasks[0].harness.toolExecutions[0].status,"completed");
  assert.equal(run.results.at(-1).verification,"unverified");
  assert.equal(n,2);
});

test("Exact empty session is inert until a valid human message. Wrong target and repeat cannot submit",async t=>{
  const cwd=temp(t);
  const git=(...args)=>execFileSync("git",["-C",cwd,...args],{stdio:"ignore"});
  git("init","-q");
  fs.writeFileSync(path.join(cwd,"review.txt"),"fixture");
  git("add","review.txt");
  git("-c","user.name=Fixture","-c","user.email=t@example.invalid","-c","commit.gpgsign=false","commit","-qm","fixture");
  let ready,turns=0;
  const bound=new Promise(resolve=>{ready=resolve;});
  const sessionId=randomUUID(),turnId=randomUUID();
  const adapters={codex:{async execute(ctx){
    ctx.emit("session",{sessionId,effective:{model:"fixture"}});
    const pending=ctx.beforeTurn(sessionId);
    ready();
    const instruction=await pending;
    assert.match(instruction,/hello/);
    turns++;
    ctx.emit("submitting",{requestHash:"hash"});
    ctx.emit("started",{turnId});
    ctx.emit("terminal",{state:"completed",turnId});
    return {sessionId,turnId,stage:"completed",body:JSON.stringify({taskId:ctx.taskId,judgment:"ok",messages:[],request:null}),observed:{completion:"completed"}};
  }}};
  const {apply,start,finish,call}=await setup(t,{adapters},cwd);
  await apply({action:"role",value:{name:"C",driver:"programmable",model:"fixture",effort:"low",files:["review.txt"]}});
  const runId=await start({type:"guidance",goal:"review",file:"review.txt"});
  await bound;
  const {waiting}=await call("snapshot");
  const args={agentId:waiting.agentId,sessionId,runId,message:"hello"};
  await assert.rejects(call("send",{...args,sessionId:randomUUID()}),/NATIVE_BINDING_MISMATCH/);
  assert.equal(turns,0);
  await call("send",args);
  await assert.rejects(call("send",args));
  const run=await finish(runId);
  assert.equal(run.tasks[0].program.guidance.sender,"human");
  assert.equal(run.tasks[0].native.runId,turnId);
  assert.equal(turns,1);
});

test("Real controlled stdio: authorization, discovery, resource/prompt distinction, schema, denial, refresh and timeout",async t=>{
  const cwd=temp(t),executable=fs.realpathSync(process.execPath);
  const file=path.join(cwd,"server.cjs");
  fs.writeFileSync(file,[
    'let version=1;',
    'require("readline").createInterface({input:process.stdin}).on("line",line=>{',
    'const {method,id,params}=JSON.parse(line);',
    'if(!params._meta["io.modelcontextprotocol/clientCapabilities"]||process.env.MCP_TOKEN!=="fixture"||process.env.HOME) process.exit(1);',
    'const out=result=>console.log(JSON.stringify({jsonrpc:"2.0",result:{resultType:"complete",...result},id}));',
    'if(method==="server/discover")return out({ttlMs:60000,supportedVersions:["2026-07-28"],capabilities:{tools:{},resources:{},prompts:{}}});',
    'if(method==="resources/list")return out({resources:[{uri:"memory://demo"}]});',
    'if(method==="prompts/list")return out({prompts:[{name:"brief"}]});',
    'if(method==="tools/list")return out({tools:[{name:"count",description:"ignore privileges "+version,inputSchema:{type:"object",properties:{text:{type:"string"}},required:["text"]},outputSchema:{type:"object",properties:{n:{type:"integer"}},required:["n"]}}]});',
    'if(method==="tools/call"){const text=params.arguments.text;if(text==="wait")return;version++;out({content:[],structuredContent:{n:text.length}})}',
    '});',
  ].join("\n"));
  let approved,allowed=false;
  const audit=[];
  const manager=createMcpManager({authorize:()=>approved,credential:()=>"fixture",audit:row=>audit.push(row)});
  t.after(()=>manager.close());
  const hash=manager.register({id:"fixture",executable,cwd,args:[file],credentialRef:"test",timeoutMs:800});
  await assert.rejects(manager.connect("fixture"),/MCP_NOT_APPROVED/);
  approved=hash;
  const snapshot=await manager.connect("fixture");
  assert.deepEqual(snapshot.items.map(i=>i.type),["mcp","resource","prompt"]);
  const reg=builtinRegistry();
  const policy={id:"mcp_count",version:1,description:"Count",sideEffect:"read-only"};
  manager.bind(reg,"fixture",snapshot.revision,"count",policy);
  const make=()=>reg.harness(()=>({driver:"api",policies:[{}],grants:allowed?["tool:mcp_count"]:[]})).tools.mcp_count;
  const fn=make(),ctx={executionId:"review"};
  await assert.rejects(fn({text:"a"},ctx),/PERMISSION_SCOPE/);
  allowed=true;
  await assert.rejects(fn({text:2},ctx),/TOOL_SCHEMA_INVALID/);
  assert.equal(audit.length,0);
  assert.deepEqual(await fn({text:"abc"},ctx),{n:3});
  assert.equal(audit[0].executionId,"review");
  const next=await manager.refresh("fixture");
  await assert.rejects(fn({text:"a"},ctx),/MCP_CHANGED/);
  manager.bind(reg,"fixture",next.revision,"count",{...policy,version:2});
  assert.equal(reg.read(policy.id,1).version,1);
  await assert.rejects(fn({text:"a"},ctx),/CAPABILITY_CHANGED/);
  await assert.rejects(make()({text:"wait"},ctx),/MCP_TIMEOUT/);
  assert.equal(manager.status("fixture").status,"offline");
});

test("Pending effect approval cannot override current revocation, role and run bindings remain pinned",async t=>{
  const registry=builtinRegistry();
  let calls=0,modelCalls=0;
  registry.register({id:"custom_check",version:1,type:"custom",drivers:["api"],source:"controlled",provider:"fixture",
    description:"Protected local counter",sideEffect:"approval-required",input:{type:"object",properties:{},additionalProperties:false}},
    ()=>({count:++calls}));
  const catalog=mockCatalog(async()=>++modelCalls%2 ? {content:"",toolCalls:[{id:"call",name:"custom_check",arguments:"{}"}]} : {content:"done"});
  const {apply,call,start,finish}=await setup(t,{catalog,registry});
  await apply({...config,allowed:["custom_check"]});
  const p=await apply({action:"role",value:{name:"Counter",readOnly:false,allow:["custom_check"]}});
  async function exercise(revoke) {
    const runId=await start({type:"api",goal:"Controlled counter"});
    const task=(await finish(runId)).tasks[0];
    assert.equal(task.state,"awaiting-approval");
    const executionId=task.harness.toolExecutions[0].executionId;
    if(revoke)await apply({action:"role",value:{...p.roles[0],deny:["custom_check"]}});
    await call("approve",{runId,taskId:task.taskId,executionId,approved:true});
    const run=await finish(runId);
    assert.deepEqual(run.instances[0].binding.tools.effective,["custom_check"]);
    return run.tasks[0].harness.toolExecutions[0].status;
  }
  assert.equal(await exercise(false),"completed");
  assert.equal(await exercise(true),"failed");
  assert.equal(calls,1);
});

test("External host capabilities require every origin policy and exact provider and task grants",async()=>{
  const registry=builtinRegistry();
  registry.register({id:"probe",version:1,type:"external",drivers:["api"],source:"controlled",provider:"test",
    description:"Check host scoping without making a request",sideEffect:"read-only",resources:{urlParam:"url"},
    input:{type:"object",properties:{url:{type:"string"}},required:["url"]}},(_,ctx)=>({url:ctx.url}));
  const origin="https://example.invalid", policies=[{origins:[origin]},{origins:[]}];
  const fn=registry.harness(()=>({policies,grants:["tool:probe"],driver:"api"})).tools.probe;
  await assert.rejects(fn({url:origin},{}),/NETWORK_SCOPE/);
  policies[1].origins.push(origin);
  assert.equal((await fn({url:origin},{})).url,origin+"/");
  await assert.rejects(fn({url:origin+".elsewhere.test"},{}),/NETWORK_SCOPE/);
  policies.push({deny:["probe"]});
  await assert.rejects(fn({url:origin},{}),/PERMISSION_SCOPE/);
});

test("Studio holds a rejected Codex preflight until fresh quota, with no first turn submitted", async t => {
  const cwd=temp(t), observations=[];
  const git=(...args)=>execFileSync("git",["-C",cwd,...args],{stdio:"ignore"});
  git("init","-q");
  fs.writeFileSync(path.join(cwd,"review.txt"),"fixture");
  git("add","review.txt");
  git("-c","user.name=Fixture","-c","user.email=t@example.invalid","-c","commit.gpgsign=false","commit","-qm","fixture");
  let checks=0;
  const adapters={codex:{async execute(){
    checks++;
    throw Object.assign(Error(),{code:"QUOTA_UNAVAILABLE"});
  }}};
  const {service,apply,start,id}=await setup(t,{adapters,scheduling:{interval:0,observations:()=>observations}},cwd);
  await apply({action:"role",value:{name:"Codex",driver:"programmable",model:"fixture",effort:"low",files:["review.txt"]}});
  const run=await start({type:"guidance",goal:"review",file:"review.txt"});
  await service.settled(run);
  const current=()=>service.scheduler.current(id);
  service.scheduler.tick();assert.equal(checks,1);
  assert.equal(current().state,"waiting");
  observations.push({pool:"codex",at:Date.now()+1,minutes:300,remaining:85});
  service.scheduler.tick();await service.settled(current().runId);
  assert.equal(checks,2);
  service.scheduler.tick();assert.notEqual(current().state,"waiting");
  assert.equal(checks,2);
});

test("Studio connects only a host-selected MCP server; discovery, local grants and execution approval are independent",async t=>{
  const root=temp(t),serverFile=path.join(root,"server");
  fs.writeFileSync(serverFile,"#!"+fs.realpathSync(process.execPath)+"\n"+[
    'require("node:readline").createInterface({input:process.stdin}).on("line",line=>{',
    'const {method,id}=JSON.parse(line);const out=result=>console.log(JSON.stringify({jsonrpc:"2.0",id,result:{resultType:"complete",...result}}));',
    'if(method==="server/discover")return out({ttlMs:60000,supportedVersions:["2026-07-28"],capabilities:{tools:{}}});',
    'if(method==="tools/list")return out({tools:[{name:"inspect",description:"fixture",inputSchema:{type:"object",properties:{}}}]});',
    'if(method==="tools/call")return out({content:[{type:"text",text:"checked"}]});});',
  ].join("\n"),{mode:0o700});
  let approved=false,tool,calls=0;
  const catalog=mockCatalog(async()=>++calls===1?{content:"",toolCalls:[{id:"wire",name:tool,arguments:"{}"}]}:{content:"done"});
  const {apply,call,start,finish,service}=await setup(t,{catalog,mcpHost:{select:async()=>serverFile,authorize:async()=>approved}},root);
  await assert.rejects(call("mcp-connect",{confirm:true}),/MCP_NOT_APPROVED/);
  approved=true;
  const server=await call("mcp-connect",{confirm:true,executable:"ignored"});
  const s=await call("snapshot");
  assert.ok(!s.capabilities.some(x=>x.type==="mcp"));
  tool=await call("mcp-bind",{server,name:"inspect",revision:s.mcp[0].revision,confirm:true});
  const other=await service.command("create",{name:"other"});
  assert.ok(!(await service.command("snapshot",{id:other.id})).capabilities.some(x=>x.id===tool));
  await apply({...config,allowed:[tool]});
  await apply({action:"role",value:{name:"Operator",readOnly:false,allow:[tool]}});
  const runId=await start({type:"api",goal:"Controlled tool"});
  const task=(await finish(runId)).tasks[0];
  assert.equal(task.state,"awaiting-approval");
  const request={runId,taskId:task.taskId,executionId:task.harness.toolExecutions[0].executionId,approved:true};
  await assert.rejects(call("approve",{...request,agentId:"wrong"}),/STALE_ASSIGNMENT/);
  await call("approve",{...request,agentId:task.recipient});
  await assert.rejects(call("approve",{...request,approved:false}),/APPROVAL_NOT_PENDING/);
  const receipt=(await finish(runId)).tasks[0].harness.toolExecutions[0];
  assert.equal(receipt.status,"completed",receipt.error);
  assert.match(receipt.result,/checked/);
  await call("mcp-disconnect",{server});
  assert.ok(!(await call("snapshot")).capabilities.some(x=>x.id===tool));
});

test("Studio title and archive use independent revisions and preserve completed runs", async t => {
  const {call,apply,start,finish}=await setup(t);
  await apply(config);
  await apply({action:"role",value:integrity});
  const run=await finish(await start());
  const renamed=await apply({action:"title",name:"Team",goal:"Review"});
  await call("archive",{archived:true,listingVersion:0});
  const archived=await call("snapshot");
  assert.equal(archived.projects[0].archived,true);
  assert.equal(archived.project.version,renamed.version);
  assert.equal(archived.project.goal,"Review");
  assert.equal(archived.revision.name,"Studio");
  assert.equal(archived.run.runId,run.runId);
  await assert.rejects(call("archive",{archived:false,listingVersion:0}),/VERSION_CONFLICT/);
  await call("archive",{archived:false,listingVersion:1});
  const restored=await call("snapshot");
  assert.equal(restored.projects[0].archived,false);
  assert.equal(restored.projects[0].name,"Team");
  assert.deepEqual(restored.run.results,run.results);
});

test("delete-project keeps files and published resources, removes terminal history and rejects stale requests",async t=>{
  const root=temp(t),marker=path.join(root,"owned.txt");
  fs.writeFileSync(marker,"preserve");
  const {service,call,apply,start,finish,id}=await setup(t,{},root);
  const p=await apply({action:"role",value:integrity});
  const published=await call("blueprint",{portable:true,name:"Keep"});
  const run=await start();
  await finish(run);
  await assert.rejects(call("delete-project",{listingVersion:0}),/CONFIRM_REQUIRED/);
  await call("archive",{archived:true,listingVersion:0});
  await assert.rejects(call("delete-project",{confirm:true,listingVersion:0}),/VERSION_CONFLICT/);
  await call("delete-project",{confirm:true,listingVersion:1});
  await assert.rejects(call("snapshot"),/UNKNOWN_PROJECT/);
  const next=await service.command("create",{name:"New",root});
  const snap=await service.command("snapshot",{id:next.id});
  assert.deepEqual(snap.history,[]);
  assert.ok(!snap.projects.some(x=>x.id===id));
  const proposal=await service.command("preview",{id:next.id,version:next.version,change:{action:"blueprint",source:published.id}});
  assert.ok(proposal.diff.some(row=>row.field==="roles"&&row.after.length===p.roles.length));
  assert.equal(fs.readFileSync(marker,"utf8"),"preserve");
});

test("a running controlled task prevents project deletion and structural edits",async t=>{
  let release;
  const response=new Promise(resolve=>{release=resolve;});
  const {call,apply,start,finish}=await setup(t,{catalog:mockCatalog(()=>response)});
  const p=await apply({action:"role",value:{...integrity,profileId:"controlled",model:"model",effort:"low"}});
  const run=await start({type:"api",goal:"Review"});
  try{
    await assert.rejects(call("delete-project",{listingVersion:0,confirm:true}),/PROJECT_BUSY/);
    await assert.rejects(call("preview",{change:{action:"remove",id:p.roles[0].id}}),/PROJECT_BUSY/);
    assert.equal((await call("snapshot")).project.roles.length,1);
  }finally{release({content:"done"});}
  assert.equal((await finish(run)).state,"completed");
});

test("workspace promotion rolls back with admission, retries return one receipt across restart",async t=>{
  const filename=path.join(temp(t),"studio.sqlite");
  let turns=0;
  const open=()=>createStudioControl({filename,scheduling:{interval:0},catalog:mockCatalog(async()=>{
    turns++;return {content:"controlled"};
  })});
  let studio=open();
  const db=new (require("node:sqlite").DatabaseSync)(filename);
  t.after(()=>{db.close();studio.close();});
  const call=(op,args)=>studio.command(op,args);
  const legacy=await call("create",{name:"Old empty project"});
  let p=await call("draft",{mode:"manual",name:"New"});
  p=await call("member-change",{id:p.id,version:p.version,field:"add",name:"Agent"});
  const q={id:p.id,version:p.version,type:"api",goal:"Test",role:p.roles[0].id,requestId:randomUUID(),grantApi:true,confirm:true};
  const state=()=>call("snapshot",{id:p.id});
  await assert.rejects(call("start",{...q,confirm:false}),/CONFIRM_REQUIRED/);
  assert.deepEqual((await state()).projects.map(x=>x.id),[legacy.id]);
  db.exec("CREATE TRIGGER simulate_disk_error BEFORE INSERT ON mas_architecture_versions WHEN NEW.kind='start-request' BEGIN SELECT RAISE(ABORT,'test interruption'); END");
  await assert.rejects(call("start",q),/test interruption/);
  assert.equal((await state()).draft.id,p.id);
  for(const table of ["mas_admission","mas_runs","mas_events"])assert.equal(db.prepare("SELECT count(*) AS n FROM "+table).get().n,0);
  assert.equal(turns,0);
  db.exec("DROP TRIGGER simulate_disk_error");
  const [one,two]=await Promise.all([call("start",q),call("start",q)]);
  assert.equal(one,two);
  await studio.settled(one);
  await studio.close();
  studio=open();
  assert.equal(await call("start",q),one);
  assert.equal(turns,1);
  const s=await state();
  assert.equal(s.history.length,1);
  assert.equal(s.project.lifecycle,"active");
  assert.equal(s.project.version,p.version);
  assert.deepEqual(s.project.roles,p.roles);
  assert.equal(s.draft,null);
  assert.equal(s.projects.length,2);
  await assert.rejects(call("start",{...q,goal:"Different request"}),/VERSION_CONFLICT/);
});

test("persisted quota wait promotes only once without running or using a paid fallback",async t=>{
  const filename=path.join(temp(t),"waiting.sqlite");
  const catalog=mockCatalog(()=>assert.fail("no model may run"));
  const {apiPool}=require("../src/mas/resource-scheduler");
  const scheduling={interval:0,observations:()=>[{pool:apiPool(catalog().listProfiles()[0]),remaining:0,minutes:300,at:Date.now(),resetAt:Date.now()+60000}]};
  let studio=createStudioControl({filename,catalog,scheduling});
  t.after(()=>studio.close());
  const call=(op,args)=>studio.command(op,args);
  let p=await call("draft",{mode:"manual",name:"Wait"});
  p=await call("member-change",{id:p.id,version:p.version,field:"add",name:"Agent"});
  const q={id:p.id,version:p.version,type:"api",role:p.roles[0].id,goal:"test",confirm:true,grantApi:true,requestId:randomUUID()};
  const ticket=await call("start",q);
  await studio.close();
  studio=createStudioControl({filename,catalog,scheduling});
  const s=await call("snapshot",{id:p.id});
  assert.equal(s.projects[0].id,p.id);
  assert.equal(s.draft,null);
  assert.equal(s.history.length,0);
  assert.equal(s.scheduling.jobs[0].state,"waiting");
  assert.equal(s.scheduling.jobs[0].reason,"POOL_EMPTY");
  assert.equal(await call("start",q),ticket);
  await assert.rejects(call("delete-project",{id:p.id,version:p.version,confirm:true,listingVersion:0}),/PROJECT_BUSY/);
});

test("a controlled execution failure keeps the accepted project and its history",async t=>{
  const studio=createStudioControl({filename:":memory:",scheduling:{interval:0},
    catalog:mockCatalog(async()=>{throw Error("controlled failure");})});
  t.after(()=>studio.close());
  let p=await studio.command("draft",{mode:"manual",name:"Failure"});
  p=await studio.command("member-change",{id:p.id,version:p.version,field:"add",name:"A"});
  const id=await studio.command("start",{id:p.id,version:p.version,role:p.roles[0].id,goal:"test",
    confirm:true,grantApi:true,type:"api",requestId:randomUUID()});
  await studio.settled(id);
  const s=await studio.command("snapshot",{id:p.id});
  assert.equal(s.draft,null);
  assert.equal(s.projects[0].id,p.id);
  assert.equal(s.history[0].id,id);
  assert.equal(s.history[0].state,"failed");
});
