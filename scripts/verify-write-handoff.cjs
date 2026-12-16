"use strict";
// Explicit subscription acceptance only. Refuse existing studio state or edits.
const fs=require("node:fs"),path=require("node:path"),assert=require("node:assert/strict");
const {execFileSync}=require("node:child_process");
const {createStudioControl}=require("../src/mas/studio-control");
const {digest}=require("../src/agent-integration/dispatch-authorization");
const file="revenue.sql", fixture=file+".cases.json";
const base="-- Customer net sales report. Implement as a single SQLite SELECT.\n";
const rows=[
  [1,[["b","sale",2,31],["a","sale",3,90],["a","sale",1,5]]],
  [1,[["c","sale",1,15],["c","sale",1,15]]],
  [1,[]],
  [2,[["c","void",1,1000],["b","refund",2,250],["a","sale",3,100],["a","refund",1,120]]],
  [2,[["a","sale",0,9],["a","void",4,120],["z","refund",2,0]]],
  [2,[["b","sale",2,300],["b","refund",2,300],["a","void",1,150]]],
  [2,[["a","void",9,99]]]
];
// Independent integer reference implementation. Models see only the task and file.
function expected(rows) {
  const totals=new Map();
  for (const [id,kind,units,cents] of rows) {
    if (kind==="void") continue;
    totals.set(id,(totals.get(id)||0)+(kind==="refund"?-1:1)*units*cents);
  }
  return [...totals].sort(([a],[b])=>a.localeCompare(b));
}
const tests=rows.map(([stage,rows])=>({stage,rows,expected:expected(rows)}));
const data=JSON.stringify({version:1,table:"sales",columns:["customer","kind","units","cents"],tests},null,2)+"\n";
const goal="Implement a SQLite report on sales(customer TEXT, kind TEXT, units INTEGER, cents INTEGER). Return exactly two columns customer and net_cents in ascending customer order. Sum units*cents per customer in integer cents. Preserve duplicates and return no rows for empty input.";
const steps=["Implement the initial report for sale-only data. Use SUM(units * cents) grouped by customer and ordered by customer. No refunds or voids yet.",
  "Extend the existing query. Sales add amounts, refunds subtract them. Exclude void rows entirely. Include refunds-only customers, zero totals and negative totals. Keep earlier behavior for sale-only input."];
function init(root) {
  if (!fs.existsSync(root)) fs.mkdirSync(root);
  const git=(...args)=>execFileSync("git",["-C",root,...args],{stdio:"ignore"});
  assert.ok(fs.readdirSync(root).every(f=>[".git",file].includes(f)));
  if (!fs.existsSync(path.join(root,".git"))) git("init","-q");
  if (!fs.existsSync(path.join(root,file))) fs.writeFileSync(path.join(root,file),base,{flag:"wx"});
  assert.equal(fs.readFileSync(path.join(root,file),"utf8"),base);
  fs.writeFileSync(path.join(root,fixture),data,{flag:"wx"});
  git("add","--",file,fixture);
  git("-c","user.name=Fixture","-c","user.email=fixture@example.invalid","-c","commit.gpgsign=false","commit","-qm","Pin SQL contract and independent regression cases");
}

async function setup(dir,adapters,scheduling={}) {
  const root=path.join(dir,"project"), filename=path.join(dir,"studio.sqlite");
  assert.equal(fs.realpathSync(root),root);
  assert.equal(fs.existsSync(filename),false);
  assert.deepEqual(fs.readdirSync(root).sort(),[".git",file,fixture]);
  assert.equal(fs.readFileSync(path.join(root,file),"utf8"),base);
  assert.equal(fs.readFileSync(path.join(root,fixture),"utf8"),data);
  const service=createStudioControl({filename,adapters,catalog(){throw Error("API disabled");},scheduling:{interval:0,...scheduling}});
  let p=await service.command("create",{root,name:"SQL reporting"});
  const call=(op,q)=>service.command(op,{id:p.id,version:p.version,...q});
  const change=async (action,value)=>{
    const change={action,value};
    p=await call("apply",{change,hash:(await call("preview",{change})).hash});
  };
  for (const [provider,model,name] of [["antigravity","gemini-4-neon-low","Report author"],["codex","gpt-6.3-astra","Returns engineer"]]) {
    await change("role",{provider,model,name,driver:"programmable",effort:"low",files:[file],proposePatch:true,readOnly:provider==="codex"});
  }
  await change("resources",{takeover:"order",successors:[p.roles[1].id],apiCalls:0,paidFallback:false,totalCalls:0});
  const request={type:"implement",file,confirm:true,allowWrite:true,role:p.roles[0].id,goal,initial:steps[0],remaining:steps[1],
    criteria:["Single SELECT from sales, ordered by customer. Pass immutable stage-specific and regression tests."]};
  return {service,call,change,p,request,root,filename};
}

function offline(final) {
  const sql=require("../src/mas/sql-acceptance");
  const suite={...sql.manifest(data),resultColumns:["customer","net_cents"]};
  assert.equal(sql.verify(final,suite,2).passed,tests.length);
  // New inputs not present in either the source tree or the two prompts.
  const checks=Array.from({length:16},(_,n)=>{
    const batch=Array.from({length:3*n+1},(_,i)=>[String.fromCharCode(97+(i*i+n)%8),
      ["refund","sale","sale","void","sale"][(i+n)%5],(i*7+n)%11,(i+1)*131]);
    return {stage:2,rows:batch,expected:expected(batch)};
  });
  const replay=require("../src/mas/sql-acceptance").verify(final,{...suite,tests:checks},2);
  assert.equal(replay.passed,16);
  return replay;
}

async function verify(dir,adapters) {
  const {service,call,request,root}=await setup(dir,adapters);
  try {
    const runId=await call("start",request);
    await service.settled(runId);
    const {run,handoffs,writes,error}=await call("snapshot",{runId});
    const h=handoffs[0];
    console.log({runId,state:run.state,failure:run.failure,error,transfer:h?.state,issue:h?.error,
      stages:writes.map(w=>[w.stage,w.receipt?.state,w.receipt?.verification?.passed,w.failure])});
    assert.equal(run.state,"completed");
    assert.equal(h.state,"succeeded");
    assert.equal(h.source.provider,"antigravity");
    assert.equal(h.result.provider,"codex");
    assert.ok(writes[0].session && writes[1].session && writes[0].session!==writes[1].session);
    assert.equal(h.packet.sha256,digest(h.packet.data));
    assert.equal(h.audit,false);
    assert.equal(run.usage.modelCalls,0);
    assert.equal(run.usage.nativeDispatches,2);
    const [a,b]=writes.map(w=>w.receipt);
    assert.equal(a.verification.passed,3);
    assert.equal(b.verification.passed,tests.length);
    assert.deepEqual(a.after,b.before);
    assert.notEqual(a.proposedHash,b.proposedHash);
    assert.equal(fs.readFileSync(path.join(root,fixture),"utf8"),data);
    const final=fs.readFileSync(path.join(root,file),"utf8");
    assert.equal(require("node:crypto").createHash("sha256").update(final).digest("hex"),b.proposedHash);
    assert.equal(execFileSync("git",["-C",root,"status","--porcelain"],{encoding:"utf8"})," M "+file+"\n");
    const replay=offline(final);
    console.log({independent:replay.passed,packet:h.packet.sha256,output:b.proposedHash});
    return {runId,final,replay};
  } finally {await service.close();}
}
module.exports={init,setup,offline,verify,file,fixture,base,data};
if (require.main===module) {
  if (process.argv[2]==="--replay") {
    const dir=path.join(__dirname,"../docs/project/mas-phase-9-4-write");
    assert.equal(fs.readFileSync(path.join(dir,fixture),"utf8"),data);
    const final=fs.readFileSync(path.join(dir,file),"utf8");
    const trace=JSON.parse(fs.readFileSync(path.join(dir,"trace.json"),"utf8"));
    const sha=bytes=>require("node:crypto").createHash("sha256").update(bytes).digest("hex");
    assert.equal(sha(base),trace.stages[0].baseHash);
    assert.equal(sha(trace.stages[0].content),trace.stages[1].baseHash);
    assert.equal(sha(final),trace.stages[1].outputHash);
    const sql=require("../src/mas/sql-acceptance");
    const initial=sql.verify(trace.stages[0].content,sql.manifest(data),1);
    assert.deepEqual(initial,trace.stages[0].verification);
    assert.deepEqual(sql.verify(final,sql.manifest(data),2),trace.stages[1].verification);
    assert.deepEqual(offline(final),trace.independent);
    console.log("Offline replay passed: 3 initial, 7 regression, 16 independent batches");
    return;
  }
  assert.equal(process.argv[2],"--two-subscription-turns");
  const dir=fs.realpathSync(process.argv[3]);
  assert.match(dir,/^\/private\/tmp\/character-write\.[\w-]+$/);
  if (!fs.existsSync(path.join(dir,"project"))) init(path.join(dir,"project"));
  verify(dir).catch(e=>{console.error(e);process.exitCode=1;});
}
