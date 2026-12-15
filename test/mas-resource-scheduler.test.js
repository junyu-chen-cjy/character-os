"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const os = require("node:os");
const path = require("node:path");
const fs = require("node:fs");
const { createStudioControl } = require("../src/mas/studio-control");
const { apiPool, inventory } = require("../src/mas/resource-scheduler");
const { resourceFault, retryTime, quotaRejection } = require("../src/resource-fault");
const { createQuotaIntelligence } = require("../src/telemetry/quota-intelligence");

async function fixture(t, { respond, shared = false, limit = 3 } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),"admission-"));
  const calls = [], rows = [];
  let time = Date.now();
  const profiles = ["a","b"].map((id, i) => ({
    profileId: id, model: "model-"+id, identity: "controlled-"+id, name: id, effort:"low",
    credentialRevision: "fixture-"+id, capabilities:{tools:true,levels:["low"]}, supportedEfforts:["low"],
    provider: shared ? "fixture" : "provider-"+id,
    endpointOrigin: "https://" + (shared ? "shared" : id) + ".invalid",
  }));
  const catalog = () => ({
    listProfiles: () => profiles, defaultSelection: profiles[0],
    resolveRoleBinding: driver => profiles.find(p => p.profileId === (driver.profileId || "a")),
    capabilitiesFor: driver => profiles.find(p => p.profileId === driver.profileId)?.capabilities,
    model: async req => {
      calls.push(req.selection.profileId);
      return respond ? respond(req, calls) : { content: "controlled" };
    },
  });
  const open = () => createStudioControl({ filename:path.join(dir,"mas.sqlite"), catalog, scheduling:{
    observations: () => rows, interval: 0, now: () => time, providerLimits: {api:limit},
  } });
  let service = open();
  t.after(async () => { await service.close(); fs.rmSync(dir,{recursive:true,force:true}); });
  async function create(name) {
    let p = await service.command("create",{name});
    const call = (op, args) => service.command(op, {id:p.id,version:p.version,...args});
    async function change(change) {
      const {hash} = await call("preview",{change});
      p = await call("apply",{change,hash});
    }
    for (const r of profiles) await change({action:"role",value:{name:r.name,profileId:r.profileId,model:r.model,effort:"low"}});
    const ticket = () => service.scheduler.current(p.id);
    return { call, ticket, change, id:p.id, get roles(){return p.roles;},
      start: () => call("start",{role:p.roles[0].id,confirm:true,type:"api",goal:"controlled review"}),
      control: action => call("schedule",{ticket:ticket().id,action}),
      policy: opts => change({action:"resources",value:{alternatives:[p.roles[1].id],auto:true,waitFirst:false,paidFallback:true,...opts}}),
      settle: async () => { await service.settled(ticket().runId); return ticket(); },
    };
  }
  return { calls, rows, profiles, create, a:await create("fixture"), tick:()=>service.scheduler.tick(),
    advance(ms){time+=ms;}, restart:async mutate=>{
      await service.close();
      if (mutate) {
        const store = require("../src/mas/store").openMasStore(path.join(dir,"mas.sqlite"));
        try { mutate(store.scheduling); } finally { store.close(); }
      }
      service=open();
    },
    observe(i, remaining, extra = {}) {
      const pool = apiPool(profiles[i]);
      const prev = rows.find(r => r.pool === pool && r.minutes === (extra.minutes || 300));
      const row = {pool,remaining,at:++time,minutes:300,resetAt:time+60000,...extra};
      if (prev) Object.assign(prev,row);
      else rows.push(row);
    } };
}

test("local quota rows separate Spark and Antigravity groups, ignore remote readings and stale windows", () => {
  const now = Date.now();
  const source = usedPercent => ({lastSeenAt:now,group:{codexFiveHour:{usedPercent,windowMinutes:300}}});
  const intel = createQuotaIntelligence({getQuotas:()=>[{codexQuota:source(42),codexSparkQuota:source(100),
    antigravityQuota:{lastSeenAt:now,group:{thirdPartyWeekly:{usedPercent:100},geminiFiveHour:{usedPercent:12}}}},
    {sourceKey:"remote",codexQuota:source(100)}], now:()=>now });
  const pools = Object.fromEntries(intel.currentPools().map(r=>[r.pool,r.remaining]));
  assert.deepEqual(pools,{codex:58,"codex-spark":0,"antigravity-gemini":88,"antigravity-claude-gpt":0});
  const roles = ["Claude 4","GPT-5","Gemini 3"].map(model=>({model,driver:"programmable",provider:"antigravity"}));
  assert.deepEqual(inventory({roles},()=>null,()=>[]).map(r=>r.pool),
    ["antigravity-claude-gpt","antigravity-claude-gpt","antigravity-gemini"]);
});

test("authentication, short throttles, exhaustion, network, service and project limits are different faults",()=>{
  assert.deepEqual([401,429,402,503,400].map(httpStatus=>resourceFault({httpStatus})),
    ["AUTH_FAILED","RATE_LIMITED","QUOTA_EXHAUSTED","MODEL_PROVIDER_FAULT",null]);
  assert.equal(resourceFault({code:"ECONNRESET"}),"NETWORK_ERROR");
  assert.equal(resourceFault({code:"MODEL_BUDGET"}),"PROJECT_BUDGET");
  assert.equal(resourceFault({httpStatus:429,resourceCode:"QUOTA_EXHAUSTED"}),"QUOTA_EXHAUSTED");
  assert.equal(quotaRejection({code:"insufficient_quota"}),true);
  assert.equal(retryTime("120",500),120500);
});

test("authorized independent profile replaces only the model binding, preserving the actor and recording the reason",async t=>{
  const f=await fixture(t);
  await f.a.policy();
  f.observe(0,0); f.observe(1,60);
  await f.a.start();
  const row=await f.a.settle();
  assert.equal(row.reason,"AUTHORIZED_FALLBACK");
  assert.deepEqual(f.calls,["b"]);
  const {run,scheduling}=await f.a.call("snapshot");
  assert.equal(run.instances[0].binding.key,f.a.roles[0].id);
  assert.equal(run.instances[0].pinnedModel.model,"model-b");
  assert.doesNotMatch(JSON.stringify(scheduling.jobs),/fixture-a|controlled review/);
});

test("two models on one endpoint cannot bypass an empty weekly pool or wake on expiry alone",async t=>{
  const f=await fixture(t,{shared:true});
  await f.a.policy();
  f.observe(0,75); f.observe(0,0,{minutes:10080});
  await f.a.start();
  assert.deepEqual(f.a.ticket().decision.candidates.map(c=>c.reason),["POOL_EMPTY","POOL_EMPTY"]);
  f.advance(70000); f.tick(); f.observe(0,90); f.tick();
  assert.equal(f.a.ticket().state,"waiting");
  assert.deepEqual(f.calls,[]);
  f.observe(0,90,{minutes:10080}); f.tick(); f.tick();
  assert.equal((await f.a.settle()).state,"completed");
  assert.deepEqual(f.calls,["a"]);
});

for (const [label,opts] of [["no paid permission",{paidFallback:false}],["wait first",{waitFirst:true}],
  ["no auto",{auto:false}],["not listed",{alternatives:[]}]]) {
  test(label+" blocks automatic fallback",async t=>{
    const f=await fixture(t); await f.a.policy(opts); f.observe(0,0);
    await f.a.start(); f.tick(); assert.equal(f.a.ticket().state,"waiting"); assert.deepEqual(f.calls,[]);
  });
}

test("all pools exhausted persist across restart, exactly one wake on fresh observation", async t=>{
  const f=await fixture(t); await f.a.policy(); f.observe(0,0); f.observe(1,0);
  const ticket=await f.a.start(); f.rows.length=0;
  await f.restart(); f.tick(); assert.equal(f.a.ticket().id,ticket); assert.deepEqual(f.calls,[]);
  f.observe(1,1); f.tick(); f.tick(); await f.a.settle(); f.tick();
  assert.deepEqual(f.calls,["b"]);
});

test("paused and cancelled tickets stay inert through restart and quota recovery",async t=>{
  const f=await fixture(t); const b=await f.create("other"); f.observe(0,0);
  await f.a.start(); await b.start(); await f.a.control("pause"); await b.control("cancel");
  await f.restart(); f.observe(0,90); f.tick(); assert.deepEqual(f.calls,[]);
  assert.equal(f.a.ticket().state,"paused"); assert.equal(b.ticket().state,"cancelled");
  await f.a.control("resume"); await f.a.settle();
  assert.deepEqual(f.calls,["a"]); await assert.rejects(b.control("resume"),/STALE_TICKET/);
});

test("an estimate cannot override confirmed exhaustion and credential drift cannot reauthorize the queue",async t=>{
  const f=await fixture(t); f.observe(0,0); await f.a.start();
  f.observe(0,95,{estimated:true}); f.tick(); assert.deepEqual(f.calls,[]);
  f.profiles[0].credentialRevision="other"; f.observe(0,95); f.tick();
  assert.equal(f.a.ticket().reason,"PROFILE_CHANGED"); assert.deepEqual(f.calls,[]);
});

test("project caps apply across runs and cannot be bypassed by changing providers",async t=>{
  const f=await fixture(t);await f.a.policy({totalCalls:1});
  await f.a.start();await f.a.settle();await f.a.start();
  assert.equal(f.a.ticket().reason,"PROJECT_BUDGET"); assert.deepEqual(f.calls,["a"]);
});

test("provider reservation serializes two projects and release wakes the second",async t=>{
  let release;
  const gate=new Promise(resolve=>{release=resolve;});
  const f=await fixture(t,{limit:1,respond:async()=>{await gate;return {content:"done"};}});
  const b=await f.create("other");
  await f.a.start();await b.start();assert.equal(b.ticket().reason,"PROVIDER_BUSY");
  release();await f.a.settle();await b.settle();assert.deepEqual(f.calls,["a","a"]);
});

test("a definitive pre-stream throttle waits for Retry-After and retries once, never on a timer loop",async t=>{
  const at=Date.now()+120000;
  const f=await fixture(t,{respond:async()=>{throw Object.assign(new Error("rate"),{httpStatus:429,retryAt:at,rejectedBeforeStream:true});}});
  await f.a.start();await f.a.settle();f.tick();
  assert.equal(f.a.ticket().state,"waiting");assert.deepEqual(f.calls,["a"]);
  f.advance(130000);f.tick();await f.a.settle();f.advance(130000);f.tick();
  assert.equal(f.a.ticket().state,"failed");assert.deepEqual(f.calls,["a","a"]);
});

test("uncertain service outcome is never resubmitted or switched by recovery events",async t=>{
  const f=await fixture(t,{respond:async()=>{throw Object.assign(new Error("connection lost"),{code:"ECONNRESET"});}});
  await f.a.policy(); await f.a.start(); await f.a.settle(); await f.restart();
  f.advance(180000);f.observe(0,90);f.tick();f.tick();assert.deepEqual(f.calls,["a"]);
  assert.equal(f.a.ticket().interruption.reason,"NETWORK_ERROR");
  assert.equal(f.a.ticket().decision.recommendation,f.a.roles[1].id);
});

test("Spark preflight never substitutes the primary Codex limit",()=>{
  const {parseCodexAppServerRateLimits:parse}=require("../src/codex-app-server-quota");
  const {CODEX_SPARK_LIMIT_ID:spark}=require("../hooks/codex-rate-limits");
  const now=Date.now();
  const window=usedPercent=>({primary:{usedPercent,windowDurationMins:300,resetsAt:Math.floor(now/1000)+300}});
  const data={rateLimits:window(99)};
  assert.equal(parse(data,now,spark),null);
  data.rateLimitsByLimitId={[spark]:window(12)};
  assert.equal(parse(data,now,spark).codexFiveHour.usedPercent,12);
  assert.equal(parse(data,now).codexFiveHour.usedPercent,99);
});

test("multiple exhausted windows can recover separately, including across restart",async t=>{
  const f=await fixture(t);
  f.observe(0,0);f.observe(0,0,{minutes:10080});
  await f.a.start(); f.observe(0,40); f.tick();
  assert.equal(f.a.ticket().state,"waiting");
  f.rows.length=0; await f.restart(); f.observe(0,21,{minutes:10080}); f.tick();
  await f.a.settle();assert.deepEqual(f.calls,["a"]);
});

test("running work gets a live suggestion without losing its slot or starting a second model",async t=>{
  let release, notify;
  const gate=new Promise(resolve=>{release=resolve;});
  const seen=new Promise(resolve=>{notify=resolve;});
  const f=await fixture(t,{respond:async()=>{notify();await gate;return {content:"done"};}});
  await f.a.policy();await f.a.start();await seen;
  try {
    f.observe(0,0);f.tick();
    const {scheduling}=await f.a.call("snapshot");
    const job=scheduling.jobs[0];
    assert.equal(job.interruption.reason,"POOL_EMPTY");
    assert.equal(job.decision.recommendation,f.a.roles[1].id);
    assert.equal(job.decision.selected[0].id,f.a.roles[0].id);
    assert.equal(scheduling.occupancy["provider-a"],1);
    assert.deepEqual(f.calls,["a"]);
  } finally {release();await f.a.settle();}
});

test("a crash behind the reservation fence with no receipt cannot trigger any dispatch",async t=>{
  const f=await fixture(t);await f.a.policy();await f.a.start();await f.a.settle();
  await f.restart(db=>{
    const [row]=db.all();
    db.update({...row,state:"reserved",runId:null},row);
  });
  f.observe(0,0);f.tick();
  const {scheduling}=await f.a.call("snapshot");
  assert.equal(scheduling.jobs[0].state,"unknown");
  assert.equal(scheduling.jobs[0].decision.recommendation,f.a.roles[1].id);
  f.observe(0,90);f.tick();await assert.rejects(f.a.start(),/RUN_BUSY/);
  assert.deepEqual(f.calls,["a"]);
});

test("a hard rejection with no reset requires a fresh signal or an exact prepaid balance confirmation",async t=>{
  const f=await fixture(t,{respond:async(_,calls)=>{
    if(calls.length===1) throw Object.assign(Error(),{httpStatus:402,rejectedBeforeStream:true});
    return {content:"ok"};
  }});
  await f.a.start();await f.a.settle();f.advance(86400000);await f.restart();f.tick();
  assert.deepEqual(f.calls,["a"]);
  const {scheduling}=await f.a.call("snapshot");
  const [error]=scheduling.unconfirmed;
  await assert.rejects(f.a.call("confirm-recharge",{...error,at:1,confirm:true}),/STALE_TICKET/);
  await f.a.call("confirm-recharge",{...error,confirm:true});
  await f.a.settle();assert.deepEqual(f.calls,["a","a"]);
  await assert.rejects(f.a.call("confirm-recharge",{...error,confirm:true}),/STALE_TICKET/);
});

test("a policy pin never authorizes wider file access",async t=>{
  const f=await fixture(t);
  const [a,b]=f.a.roles;
  await f.a.change({action:"role",value:{...a,files:["input.txt"]}});
  await f.a.policy();f.observe(0,0);await f.a.start();
  const rejected=f.a.ticket().decision.candidates.find(c=>c.id===b.id);
  assert.equal(rejected.reason,"PERMISSION_SCOPE");assert.deepEqual(f.calls,[]);
});

test("API adapter passes structured rejection and Retry-After without retaining the error body",async t=>{
  const {streamReply}=require("../src/chat-provider");
  const request={model:"fixture",endpoint:"https://fixture.invalid/v1/chat/completions",messages:[{role:"user",content:"test"}]};
  const start=Date.now();
  const fetch=t.mock.method(global,"fetch",async()=>new Response(JSON.stringify({
    error:{code:"insufficient_quota",message:"private reply"},
  }),{status:429,headers:{"Retry-After":"30"}}));
  await assert.rejects(streamReply(request),err=>{
    assert.equal(err.resourceCode,"QUOTA_EXHAUSTED");
    assert.equal(err.rejectedBeforeStream,true);
    assert.ok(err.retryAt>=start+30000);
    assert.doesNotMatch(JSON.stringify(err),/private reply/);
    return true;
  });
  assert.equal(fetch.mock.callCount(),1);
});

test("an explicit mid-stream limit is classified but cannot grant a replay",async t=>{
  const {streamReply}=require("../src/chat-provider");
  const stream='data: {"choices":[{"delta":{"content":"partial"}}]}\n\ndata: {"error":{"code":"insufficient_quota"}}\n\n';
  t.mock.method(global,"fetch",async()=>new Response(stream,{headers:{"Content-Type":"text/event-stream"}}));
  const f=await fixture(t,{respond:()=>streamReply({model:"fixture",endpoint:"https://fixture.invalid/v1/chat/completions",
    messages:[{role:"user",content:"test"}]})});
  await f.a.policy();await f.a.start();const row=await f.a.settle();
  assert.equal(row.interruption.reason,"QUOTA_EXHAUSTED");
  assert.equal(row.state,"failed");
  f.observe(0,50);f.tick();assert.deepEqual(f.calls,["a"]);
});
