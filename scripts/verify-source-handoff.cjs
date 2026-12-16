"use strict";
const fs=require("node:fs"),path=require("node:path"),assert=require("node:assert/strict");
const {execFileSync}=require("node:child_process");
const {createStudioControl}=require("../src/mas/studio-control");
const {digest}=require("../src/agent-integration/dispatch-authorization");
const {verify}=require("../src/mas/source-acceptance");
const files=["src/main.mjs","src/legacy.mjs","src/group.mjs","src/totals.mjs","src/movement.mjs"];
const initial={"src/main.mjs":"export function solve(rows) { throw Error('not implemented'); }\n",
  "src/legacy.mjs":"// Retired report placeholder. Remove during migration only.\n"};
const goal="Build an inventory ledger using JS ES modules (no dependencies). Named export solve(rows) in src/main.mjs. Input is an array of [sku,kind,qty]. sku is lowercase ASCII. Return [sku,total] pairs in ascending sku order. Sum signed quantities by sku, including duplicates, zero and negative totals. Empty input yields [].";
const steps=[
  "Stage 1 only. Implement incoming stock only (kind 'in', positive integer qty). Create src/group.mjs exporting group(pairs) to sum [sku,signedQty] pairs and sort. Replace src/main.mjs to map each row to [sku,qty] and call group. Leave src/legacy.mjs untouched for stage 2. Use file tools, no terminal.",
  "Read the actual initial files. Rename src/group.mjs to src/totals.mjs unchanged. Delete src/legacy.mjs. Create src/movement.mjs for signs: 'out' subtracts qty, 'in' adds, 'void' is ignored entirely. Update src/main.mjs to use both modules. Keep stage 1 behavior. Use apply_patch for edits."
];
function reference(input) {
  const totals=new Map();
  for (const [key,type,n] of input) if (type!=="void") totals.set(key,(totals.get(key)||0)+(type==="out"?-n:n));
  return [...totals].sort(([a],[b])=>a.localeCompare(b));
}
const cases=(stage,inputs)=>inputs.map(input=>({stage,input,expected:reference(input)}));
const tests=[...cases(1,[[],[["z","in",2],["a","in",3],["z","in",2]],[["ax","in",3],["a","in",1]]]),
  ...cases(2,[[["a","out",5],["b","in",3],["b","out",3]],[["b","void",5]],
    [["c","out",1],["b","void",7],["a","in",9],["c","in",2]],[["a","out",7],["a","out",7]]])];
const held=cases(2,Array.from({length:20},(_,i)=>Array.from({length:1+3*i},(_,j)=>
  [String.fromCharCode(97+(j*j+i)%7),["in","out","out","void","in"][(i+j)%5],j*17+1])));
const data=JSON.stringify({version:1,tests},null,2)+"\n";
const git=(root,...args)=>execFileSync("git",["-C",root,...args],{encoding:"utf8"});
function init(root) {
  fs.mkdirSync(root,{mode:0o700});
  fs.mkdirSync(path.join(root,"src"));
  for (const [k,v] of Object.entries({...initial,"acceptance.json":data})) fs.writeFileSync(path.join(root,k),v,{flag:"wx"});
  git(root,"init","-q");
  git(root,"add","--","src","acceptance.json");
  git(root,"-c","user.name=Test","-c","user.email=test@example.invalid","-c","commit.gpgsign=false","commit","-qm","Ledger contract");
  fs.writeFileSync(path.join(root,"notes.txt"),"Uncommitted note. Preserve.\n",{flag:"wx"});
}
async function setup(dir,adapters,scheduling={}) {
  const root=path.join(dir,"project"),filename=path.join(dir,"studio.sqlite");
  init(root);
  const service=createStudioControl({filename,adapters,catalog(){throw Error("API disabled");},scheduling:{interval:0,...scheduling}});
  let p=await service.command("create",{root,name:"Inventory reconciliation"});
  const call=(op,q)=>service.command(op,{id:p.id,version:p.version,...q});
  const change=async(action,value)=>{
    const change={action,value};
    p=await call("apply",{change,hash:(await call("preview",{change})).hash});
  };
  for (const [provider,model,name] of [["antigravity","gemini-4-neon-low","Inventory author"],["codex","gpt-6.3-astra","Migration engineer"]])
    await change("role",{provider,model,name,driver:"programmable",effort:"low",files,sourceWrite:true,readOnly:provider==="codex"});
  await change("resources",{takeover:"order",successors:[p.roles[1].id],apiCalls:0,paidFallback:false,totalCalls:0});
  const request={type:"source",confirm:true,allowWrite:true,role:p.roles[0].id,goal,initial:steps[0],remaining:steps[1],
    criteria:["Preserve inputs, pass staged inventory cases. The complete report must ignore voids and subtract outgoing stock."]};
  return {root,filename,call,change,request,service,p};
}
const contents=root=>Object.fromEntries(fs.readdirSync(path.join(root,"src")).map(n=>["src/"+n,fs.readFileSync(path.join(root,"src",n),"utf8")]));
function check(root,s) {
  const {run,writes,handoffs}=s;
  assert.equal(run.state,"completed");
  const [a,b]=writes;
  assert.equal(handoffs.length,1);
  const [h]=handoffs;
  assert.equal(h.state,"succeeded");
  assert.equal(h.auto,true);
  assert.equal(digest(h.packet.data),h.packet.sha256);
  assert.notEqual(a.session,b.session);
  assert.equal(run.usage.modelCalls,0);
  assert.equal(run.usage.nativeDispatches,2);
  assert.deepEqual(a.receipt.after,b.receipt.before);
  assert.equal(a.receipt.verification.passed,3);
  assert.equal(b.receipt.verification.passed,7);
  assert.ok(b.receipt.changes.some(c=>c.kind==="rename"));
  assert.ok(b.receipt.changes.some(c=>c.kind==="delete"));
  assert.equal(fs.readFileSync(path.join(root,"acceptance.json"),"utf8"),data);
  assert.equal(fs.readFileSync(path.join(root,"notes.txt"),"utf8"),"Uncommitted note. Preserve.\n");
  const final=contents(root);
  assert.equal(digest(final),b.receipt.verification.sourceHash);
  const independent=verify(final,held,2);
  console.log({independent:independent.passed,diff:git(root,"status","--porcelain","-uall")});
  return independent;
}
async function live(dir) {
  assert.match(dir,/^\/private\/tmp\/character-source\.[\w-]+$/);
  assert.equal(fs.readdirSync(dir).length,0);
  const {root,service,call,request}=await setup(dir);
  try {
    const runId=await call("start",request);
    await service.settled(runId);
    const s=await call("snapshot",{runId});
    console.log({state:s.run.state,error:s.error,failure:s.run.failure,handoff:s.handoffs[0]?.state,
      issue:s.handoffs[0]?.error,stages:s.writes.map(t=>[t.provider,t.failure,t.receipt?.state])});
    check(root,s);
  } finally {await service.close();}
}
module.exports={files,initial,data,tests,held,setup,check,contents};
if (require.main===module) {
  if (process.argv[2]==="--replay") {
    const dir=path.join(__dirname,"../docs/project/mas-phase-9-4-source");
    const trace=JSON.parse(fs.readFileSync(path.join(dir,"trace.json"),"utf8"));
    assert.equal(fs.readFileSync(path.join(dir,"final/acceptance.json"),"utf8"),data);
    const first=contents(path.join(dir,"initial")),last=contents(path.join(dir,"final"));
    assert.deepEqual(verify(first,tests,1),trace.stages[0].verification);
    assert.deepEqual(verify(last,tests,2),trace.stages[1].verification);
    assert.deepEqual(verify(last,held,2),trace.independent);
    assert.equal(first["src/group.mjs"],last["src/totals.mjs"]);
    assert.ok(!Object.hasOwn(last,"src/legacy.mjs"));
    console.log("Offline module build and replay passed: 3 initial, 7 regression, 20 independent");
    return;
  }
  assert.equal(process.argv[2],"--two-subscription-turns");
  live(fs.realpathSync(process.argv[3])).catch(e=>{console.error(e);process.exitCode=1;});
}
