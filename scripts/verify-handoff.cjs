"use strict";
// Opt in only. Two subscription turns in a new, single-file disposable Git project.
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const {createStudioControl} = require("../src/mas/studio-control");

async function verify(dir,adapters,resume=false) {
  const root = path.join(dir,"project"), filename = path.join(dir,"studio.sqlite");
  const file = "invoices.csv";
  assert.deepEqual(fs.readdirSync(root).sort(),[".git",file]);
  assert.equal(fs.realpathSync(root),root);
  assert.equal(fs.existsSync(filename),resume);
  let runId;
  if (resume) {
    const db = new (require("node:sqlite").DatabaseSync)(filename,{readOnly:true});
    const rows = db.prepare("SELECT snapshot FROM mas_runs").all();
    db.close();
    assert.equal(rows.length,1);
    const r = JSON.parse(rows[0].snapshot);
    assert.equal(r.projectId,root);
    assert.equal(r.failure,"NATIVE_REPLY_INVALID");
    assert.equal(r.graph.tasks.length,1);
    assert.equal(r.usage.nativeDispatches,1);
    assert.equal(r.handoffs,undefined);
    runId = r.id;
  }
  const csv = "invoice,units,cents\nA,2,155\nB,3,241\nA,2,155\nC,4,178\n";
  assert.equal(fs.readFileSync(path.join(root,file),"utf8"),csv);
  const studio = createStudioControl({filename,adapters,catalog(){throw Error("API disabled");},scheduling:{interval:0}});
  try {
    let p = resume ? (await studio.command("snapshot")).projects[0] :
      await studio.command("create",{name:"Invoice cross-check",root});
    const call = (op,args)=>studio.command(op,{id:p.id,version:p.version,...args});
    const edit = async (action,value)=>{
      const change = {action,value};
      p = await call("apply",{change,hash:(await call("preview",{change})).hash});
    };
    if (!resume) {
    for (const [provider,model,name] of [["antigravity","gemini-4-neon-low","Calculate unique invoices"],["codex","gpt-6.3-astra","Independent audit"]]) {
      await edit("role",{provider,model,name,driver:"programmable",effort:"low",files:[file],readOnly:provider==="codex"});
    }
    await edit("resources",{takeover:"quality",successors:[p.roles[1].id],auditAfter:true,apiCalls:0});
    runId = await call("start",{type:"review",file,role:p.roles[0].id,confirm:true,
      goal:"Part A calculate sum of units times cents once per invoice ID using the supplied CSV. Part B (independent auditor only) recompute from CSV and report whether A agrees. Each judgment must include total cents, unique count and duplicated ID. No tools or edits.",
      criteria:["Report integer cents, number of distinct IDs and the repeated ID."]});
    } else studio.scheduler.tick();
    await studio.settled(runId);
    const {run,handoffs,error} = await call("snapshot",{runId});
    const ticket = handoffs.at(-1);
    console.log(JSON.stringify({runId,state:run.state,error,receipt:ticket?.state,issue:ticket?.error,
      history:ticket?.history,sha256:ticket?.packet?.sha256,usage:run.usage,
      tasks:run.tasks.map(t=>[t.taskId,t.state,t.failure,t.nativeReason]),results:run.results.map(e=>e.body)}));
    assert.equal(ticket?.state,"succeeded");
    assert.equal(run.state,"completed");
    assert.equal(ticket.source.provider,"antigravity");
    assert.equal(ticket.result.provider,"codex");
    assert.ok(ticket.source.session && ticket.result.session && ticket.source.session!==ticket.result.session);
    assert.equal(run.usage.nativeDispatches,2);
    assert.equal(run.usage.modelCalls,0);
    assert.equal(fs.readFileSync(path.join(root,file),"utf8"),csv);
    const ids = new Map();
    for (const line of csv.trim().split("\n").slice(1)) {
      const [id,count,cents] = line.split(",");
      ids.set(id,Number(count)*Number(cents));
    }
    const sum = [...ids.values()].reduce((a,b)=>a+b,0);
    const judgments = [...ticket.packet.data.reports.filter(e=>e.claim==="inference"),...run.results.filter(e=>e.type==="result" && e.taskId===ticket.target.task)];
    assert.equal(judgments.length,2);
    for (const {body} of judgments) {
      assert.ok(body.replaceAll(",","").includes(String(sum)));
      assert.match(body,new RegExp("\\b"+ids.size+"\\b"));
      assert.match(body,/\bA\b/);
    }
  } finally { await studio.close(); }
}
module.exports = verify;
if (require.main === module) {
  assert.equal(process.argv[2],"--two-subscription-turns");
  const dir = fs.realpathSync(process.argv[3]);
  assert.match(dir,/^\/private\/tmp\/character-handoff\.[\w-]+$/);
  verify(dir,undefined,process.argv[4]==="--resume-invalid-receipt").catch(e=>{console.error(e);process.exitCode=1;});
}
