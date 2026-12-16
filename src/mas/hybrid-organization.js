"use strict";

// A planned organization is a recipe of the existing MAS runtime. Only the
// project host can bind children; models never construct grants or leases.
const {createDecisionContext}=require("../decision-context");
const {randomUUID}=require("node:crypto");
const {digest}=require("../agent-integration/dispatch-authorization");
const {find,fail,validateGraph,TERMINAL,inbox,send}=require("./domain");
const {safe,list,key,agentSpec}=require("./agent-spec");
const assignment=require("./assignment");
const durable=require("./durable-execution");
const handoff=require("./handoff");
const {judgment}=require("./deliberation");
const {normalizeScope}=require("./organization");
const {redact}=require("./architecture");

const name="hybrid-organization";
const active=t=>t.state==="running" || durable.unresolved(t) ||
  t.state==="awaiting-native" && !durable.attempt(t)?.receipt && !t.waitReason && !t.holds?.length && !t.stop;
const lease=t=>!!t.branch && (active(t) || durable.uncertainTool(t));
const bound=(r,k)=>r.agents.find(a=>a.binding.key===k);
const policyOf=p=>p.resources || {concurrency:3,apiCalls:6,successors:[],takeover:"off"};
// Only an unsent assignment or an explicit rejection before streaming is
// portable. Completed read-only results may cross the boundary, never memory.
function portable(t) {
  if (t.outputRefs.length || t.program || t.nativeTransport || t.native?.bindingId || t.harness?.pendingRound) return false;
  if (!t.branch.turn) return true;
  return t.quotaRetry && durable.quota.has(t.waitReason) && t.harness?.toolExecutions.every(e=>
    e.sideEffect==="read-only" && e.status==="completed" && e.receiptCommitted && !e.toolId.startsWith("mas_"));
}

async function plan(p,q,compile,resources) {
  if (p.mode==="automatic" || !Array.isArray(q.jobs) || q.jobs.length<2 || q.jobs.length>12) fail("INVALID_ORGANIZATION");
  const jobs=[],specs=new Map(),policy=policyOf(p);
  for (const input of q.jobs) {
    const role=find(p.roles,key(input.role)),id=role.id;
    if (specs.has(id)) fail("DUPLICATE_ROLE");
    const resource=find(resources,id);
    if (resource.issue || !resource.pin) fail(resource.issue || "PROFILE_CHANGED");
    const external=role.driver!=="api", standby=input.standby===true;
    if (standby && !policy.successors?.includes(id)) fail("NOT_AUTHORIZED");
    if (external && (role.provider==="antigravity" && q.restricted!==true ||
        role.driver==="native" && role.provider!=="codex")) fail("DRIVER_SCOPE");
    if (!external && !resource.profileId) fail("PROFILE_REQUIRED");
    if (!external && resource.tools.length && !resource.supportsTools) fail("CAPABILITY_MISMATCH");
    const file=input.file || null;
    if (external && !file || file && (!p.root || !role.files.includes(file))) fail("FILE_SCOPE");
    const snapshot=file ? await handoff.evidence(p.root,[file]) : null;
    if (snapshot) handoff.excerpts(p.root,snapshot);
    const parent=input.parent ? key(input.parent) : null;
    const after=list(input.after || [],key,12);
    if (standby && after.length) fail("INVALID_DEPENDENCIES");
    const spec=compile(p,external || role.profileId ? role : {...role,profileId:resource.profileId,model:resource.model,effort:resource.effort});
    specs.set(id,spec);
    jobs.push({id,parent,after,standby,file,snapshot,external,name:role.name,
      work:safe(input.work || role.responsibility || q.goal,600),
      exclusive:input.exclusive===true || !role.readOnly,
      provider:resource.provider,pool:resource.pool});
  }
  const executing=jobs.filter(j=>!j.standby);
  if (executing.length<2) fail("INVALID_ORGANIZATION");
  validateGraph(executing.map(j=>({id:j.id,dependsOn:j.after})));
  validateGraph(jobs.map(j=>({id:j.id,dependsOn:j.parent?[j.parent]:[]})));
  const edges=p.edges.filter(e=>specs.has(e.from) && specs.has(e.to));
  const walk=(j,depth)=>{
    if (depth>4) fail("DEPTH_BUDGET");
    const children=jobs.filter(x=>x.parent===j.id);
    if (children.length && (j.external || j.standby)) fail("MANAGED_DENIED");
    j.units=1;
    const s=specs.get(j.id);
    const grants=new Set(s.permissionPolicy.grants);
    for (const c of children) {
      const parent=find(p.roles,j.id), child=find(p.roles,c.id);
      if (parent.layer>=child.layer || child.files.some(f=>!parent.files.includes(f)) ||
          child.origins.some(o=>!parent.origins.includes(o)) || parent.readOnly && !child.readOnly) fail("CHILD_SCOPE");
      walk(c,depth+1);
      j.units+=c.units;
      for (const type of ["owns","manages","delegates"]) edges.push({from:j.id,to:c.id,type});
      // Execution routing is limited to the named child bindings. No parent
      // receives a tool that was absent from its own effective tool policy.
      for (const g of specs.get(c.id).permissionPolicy.grants) {
        if (g.startsWith("tool:") && !grants.has(g)) fail("PERMISSION_SCOPE");
        grants.add(g);
      }
    }
    if (children.length) {
      grants.add("spawn"); grants.add("delegate");
      const all=[...grants];
      specs.set(j.id,agentSpec({...s,permissionPolicy:{...s.permissionPolicy,grants:all},
        delegationPolicy:{...s.delegationPolicy,permissionCeiling:all,allowManagedSubagents:true,
          maxDirect:children.length,maxConcurrent:policy.concurrency,maxDepth:4,allowRedelegation:true,
          roles:children.map(c=>c.id),drivers:[...new Set(children.map(c=>specs.get(c.id).driver.kind))],
          inheritTools:s.toolBindings}}));
    }
  };
  for (const j of jobs.filter(x=>!x.parent)) walk(j,0);
  const scope=normalizeScope({objective:safe(q.goal,600),criteria:list(q.criteria || [],v=>safe(v,240),4),
    nativeClients:[...new Set(jobs.filter(j=>j.external).map(j=>j.provider))],
    verifyPaths:[...new Set(jobs.map(j=>j.file).filter(Boolean))],verifier:"branch-receipts"});
  return {jobs,scope,edges,specs:[...specs.values()],panel:q.panel===true,requireVendorBlock:q.requireVendorBlock===true};
}

const recipe={
  version:1,
  start(api,{scope,jobs,edges,panel,ticket}) {
    api.organization(scope);
    const tasks=new Map();
    function add(job,commands) {
      const agentId=commands.spawn({binding:job.id,goal:job.work,allocation:{calls:job.units*4,cost:job.units*70000}});
      if (job.standby) return;
      const id=commands.task({agentId,name:job.name,input:job.work,context:{phase:"work"},
        ...(job.external ? {kind:"native",native:{protocol:"mas.v1",purpose:"review",paths:[job.file]}} :
          {harness:{maxRounds:4,autoPublishResult:true}})});
      tasks.set(job.id,id);
      for (const child of jobs.filter(j=>j.parent===job.id)) add(child,api.branchParent(id));
    }
    for (const j of jobs.filter(j=>!j.parent)) add(j,api);
    for (const e of edges) if (e.type==="communicates") api.link(api.instance(e.from),api.instance(e.to));
    for (const j of jobs.filter(j=>j.after.length)) api.replan(tasks.get(j.id),j.after.map(k=>tasks.get(k)),"Authorized dependencies");
    api.sealBranches({jobs,panel,ticket});
  },
  complete(){}
};

function seal(run,{jobs,panel,ticket},emit) {
  run.durable={version:1,ticket};
  run.hybrid={version:1,panel,jobs,transfers:[]};
  for (const j of jobs.filter(x=>!x.standby)) {
    const t=run.graph.tasks.find(x=>x.agentId===bound(run,j.id).id);
    t.branch={role:j.id,executor:j.id,provider:j.provider,pool:j.pool,exclusive:j.exclusive,
      file:j.file,origin:t.assignment.specId,history:[],turn:0};
    // The plan has already spent its delegated creation authority.
    t.permissions=t.assignment.permissions=t.permissions.filter(k=>!["spawn","delegate"].includes(k) &&
      (!k.startsWith("execution:") || k==="execution:"+t.native?.client));
    t.noSpawn=true;
    t.snapshot=j.snapshot;
    if (t.native) t.review=true;
    t.assignment.instruction=t.input;
  }
  emit("organization.sealed",{version:1,graph:run.graph.version,topology:run.topology.version});
}

function wait(t,reason,emit,at) {
  const b=t.branch;
  if (b.reason===reason) return;
  b.reason=reason;
  b.since=reason?at:null;
  emit(reason?"branch.wait":"branch.ready",{taskId:t.id,agentId:t.agentId,reason});
}

function complete(run,t,emit,at) {
  if (!t.branch || t.branch.endedAt) return;
  t.branch.endedAt=at;
  t.branch.reason=null;
  const transfer=run.hybrid.transfers.find(h=>h.target.task===t.id);
  if (transfer) {
    transfer.state=t.stop?"cancelled":t.state==="completed"?"succeeded":"failed";
    transfer.history.push({state:transfer.state,at});
    transfer.result={task:t.id,refs:t.outputRefs.slice(),error:t.failure};
    emit("handoff."+transfer.state,{taskId:t.id,handoffId:transfer.id,agentId:t.agentId});
  }
  if (t.state!=="completed") return;
  // Forward only the published result, on pre-authorized directed edges.
  const result=run.blackboard.find(x=>x.taskId===t.id && x.type==="result" && x.current!==false);
  if (!result) return;
  for (const link of run.topology.communication.filter(e=>e.from===t.agentId)) {
    const target=run.graph.tasks.find(x=>x.agentId===link.to && x.state==="pending");
    if (!target || target.stop || run.messages.length>=run.budget.messages) continue;
    assignment.communication(run,find(run.agents,t.agentId),link.to,"result");
    send(run,t,{to:link.to,type:"result",key:t.id+":"+link.to,body:redact(result.body).slice(0,600),refs:[result.id]},emit,at);
  }
}
function finish(run,emit,at) {
  const tasks=run.graph.tasks;
  if (run.hybrid.panel && !run.hybrid.decision) {
    const claims=tasks.flatMap(t=>{
      const result=run.blackboard.find(x=>x.taskId===t.id && x.type==="result" && x.current!==false);
      return result?[{id:result.id,author:t.agentId,current:true,round:1,answer:redact(result.body).slice(0,550)}]:[];
    });
    const s={claims,minimum:2,failed:tasks.filter(t=>t.state!=="completed").map(t=>t.id),findings:[],requests:[]};
    // No objective checker was requested: agreement can only be provisional.
    run.hybrid.decision=judgment(s,{facts:[],ref:null},{values:false});
    emit("society.judgment",{outcome:run.hybrid.decision.outcome,consensus:run.hybrid.decision.consensus});
  }
  if (tasks.every(t=>t.state==="completed")) {
    run.hybrid.receipt={at,tasks:tasks.map(t=>({id:t.id,owner:t.agentId,refs:t.outputRefs,version:t.assignment.version}))};
    emit("organization.receipted",{digest:digest(run.hybrid.receipt)});
  }
}
function view(r) {
  if (!r?.hybrid) return null;
  const tasks=r.graph.tasks;
  return {version:r.hybrid.version,graph:r.graph.version,topology:r.topology,receipt:r.hybrid.receipt,decision:r.hybrid.decision,
    branches:tasks.map(t=>{
      const b=t.branch;
      const deps=t.dependsOn.filter(k=>find(tasks,k).state!=="completed");
      const pending=durable.unresolved(t);
      return {id:t.id,parent:t.parentId,name:t.name,role:b.role,owner:t.agentId,executor:b.executor,provider:b.provider,
        pool:b.pool,exclusive:b.exclusive,state:t.state,dependencies:t.dependsOn,occupied:lease(t),
        reason:pending ? (durable.attempt(t).liveObserved?"external-running":"OUTCOME_UNKNOWN") :
          t.stop?"CANCELLED":t.holds?.length?"user-paused":t.failure || t.waitReason || b.reason || (deps.length?"DEPENDENCY_WAIT":null),
        history:b.history,startedAt:b.startedAt,endedAt:b.endedAt,since:b.since,version:t.assignment.version,portable:t.state==="pending" && portable(t) && !t.holds?.length && !t.stop && !b.history.length};
    })};
}


// Adding an unrelated role or link cannot change an already signed route.
// A removed route or changed grant invalidates further admission.
function authorized(r,current,pinned) {
  if (current.version===pinned.version) return true;
  const scope=p=>[p.root,p.mode,p.resources,p.toolBudget,p.allowed,p.defaults,p.fingerprints,
    r.hybrid.jobs.map(j=>p.roles.find(x=>x.id===j.id))];
  return digest(scope(current))===digest(scope(pinned)) && r.topology.communication.every(edge=>{
    const id=agent=>find(r.agents,agent).binding.key;
    return current.edges.some(e=>e.from===id(edge.from) && e.to===id(edge.to) && e.type==="communicates");
  });
}
function createGovernor({store,project,scheduler,runtime,nativeReview,approvals,decisionContext}) {
  function context(r) {
    const [id,rev]=r.caseId.split(":"),p=project(id),row=scheduler.current(id);
    if (row?.runId!==r.id || row.id!==r.durable.ticket || row.version!==Number(rev) || !authorized(r,p,project(id,row.version))) fail("AUTHORIZATION_CHANGED");
    return {p,row,policy:policyOf(p)};
  }
  function check(r,t) {
    const {p,row}=context(r),b=t.branch;
    const actor=find(r.agents,t.agentId);
    if (r.durable.exit || r.state!=="running" || r.durable.pause || r.durable.cancel || durable.held(t) ||
        actor.binding.key!==b.executor || t.assignment.recipient!==t.agentId ||
        !lease(t) || t.assignment.version!==b.claimVersion) fail("STALE_EXECUTION");
    const resource=find(scheduler.resources(p),b.executor);
    if (resource.issue || resource.pin!==row.pins[b.executor]) fail("PROFILE_CHANGED");
    if (t.snapshot) handoff.excerpts(p.root,t.snapshot);
    if (b.history.length) handoff.verify(r.hybrid.transfers.find(h=>h.target.task===t.id).packet,r,
      r.hybrid.transfers.find(h=>h.target.task===t.id));
    if (scheduler.workspaceBusy(p,b.exclusive)) fail("WORKSPACE_BUSY");
  }
  function reason(r,t,j,ctx,inventory,pools) {
    const {p,row,policy}=ctx,s=find(inventory,j.id);
    if (s.issue || s.pin!==row.pins[j.id]) return "PROFILE_CHANGED";
    if (!j.external && !t.harness?.pendingRound && (r.usage.modelCalls>=policy.apiCalls ||
        policy.totalCalls!=null && store.scheduling.spent(r.projectId)>=policy.totalCalls)) return "PROJECT_BUDGET";
    if (pools.get(s.pool)?.reason) return pools.get(s.pool).reason;
    const held=r.graph.tasks.filter(x=>x!==t && lease(x));
    if (scheduler.workspaceBusy(p,j.exclusive) || held.some(x=>x.branch.exclusive || j.exclusive)) return "WORKSPACE_BUSY";
    const slots=scheduler.limits[s.provider]??scheduler.limits[s.billing]??1;
    if ((scheduler.usage(row.id).get(s.provider)||0)+held.filter(x=>x.branch.provider===s.provider).length>=slots) return "PROVIDER_BUSY";
    return null;
  }

  // A stable logical task keeps all dependency and causal IDs. The receiver is
  // a distinct, unused instance. The old executor keeps its own spent ledger.
  function transfer(r,t,ctx,inventory,pools,emit,at,why,choice,preview=false) {
    const b=t.branch,source=find(r.agents,t.agentId),{policy,p}=ctx;
    const original=find(r.hybrid.jobs,b.role);
    if (!portable(t) || b.history.length || durable.uncertainTool(t) || t.stop || t.holds?.length ||
        t.state!=="pending" || r.graph.tasks.some(x=>x.parentId===t.id) ||
        r.hybrid.jobs.some(x=>x.parent===b.role) || !policy.successors?.length) return false;
    const route=(a,z)=>r.topology.communication.some(e=>e.from===a && e.to===z);
    const candidates=[];
    for (const id of policy.successors) {
      const j=r.hybrid.jobs.find(x=>x.id===id && x.standby);
      if (!j || choice && id!==choice || j.parent!==original.parent || j.file!==b.file ||
          j.exclusive!==b.exclusive || (!j.external && !policy.paidFallback) ||
          policy.pins?.[id]!==find(inventory,id).pin || reason(r,t,j,ctx,inventory,pools)) continue;
      const peer=bound(r,id),role=find(p.roles,id),prior=find(p.roles,b.executor);
      if (r.graph.tasks.some(x=>x.agentId===peer.id) || peer.binding.layer!==source.binding.layer ||
          peer.binding.tools.effective.some(tool=>!source.binding.tools.effective.includes(tool)) ||
          role.files.some(f=>!prior.files.includes(f)) || role.origins.some(o=>!prior.origins.includes(o)) ||
          !role.readOnly && prior.readOnly || !original.external && !prior.readOnly && (j.external || role.readOnly) ||
          source.binding.tools.effective.some(tool=>!peer.binding.tools.effective.includes(tool)) ||
          r.topology.communication.some(e=>e.from===source.id && !route(peer.id,e.to) || e.to===source.id && !route(e.from,peer.id))) continue;
      const s=find(inventory,id);
      if (s.contextWindow && s.contextWindow<4096) continue;
      candidates.push({client:s.provider,roleId:id,model:s.model,effort:s.effort,
        preferences:s.billing==="subscription"?[{capability:"low_cost"}]:[],
        quotaState:pools.get(s.pool)?.remaining>0?"available":"unknown",quotaPool:s.pool,
        exclusions:[],pools:[],modelState:"unknown",session:{status:"fresh"}});
    }
    if (!candidates.length) return false;
    const strategy=choice?"manual":policy.takeover;
    const rank=(decisionContext || createDecisionContext({})).rank({candidates,performance:[]},
      {policy:strategy==="cost"?"low_cost":strategy==="quality"?"quality":"balanced",capability:"review"});
    const id=(choice || strategy==="order" ? candidates[0] : rank.selected)?.roleId;
    if (id && candidates.some(c=>c.roleId===id)) {
      const j=find(r.hybrid.jobs,id),peer=bound(r,id),spec=assignment.role(r,peer);
      if (preview) return true;
      if (t.snapshot) handoff.excerpts(p.root,t.snapshot);
      const h={id:randomUUID(),source:handoff.identity(r,t),at,reason:why,remaining:original.work,
        auto:!choice,basis:{strategy,eligible:candidates.map(c=>c.roleId),confidence:rank.confidence},audit:false,state:"accepted",history:[{state:"requested",at},{state:"accepted",at}]};
      h.packet=handoff.pack(r,h,t.snapshot,{pool:b.pool,role:b.role,revision:t.assignment.version},t);
      handoff.verify(h.packet,r,h);
      const old=t.agentId;
      const receipts=(t.harness?.toolExecutions || []).map(e=>({tool:e.toolId,hash:e.resultDigest,
        result:redact(e.resultText).slice(0,400)}));
      if (receipts.length && find(p.roles,b.executor).files.some(f=>!find(p.roles,id).files.includes(f))) return false;
      b.history.push({owner:old,executor:b.executor,version:t.assignment.version,at,
        assignment:structuredClone(t.assignment),receipts,spent:{...source.spent},handoff:h.id});
      const messages=inbox(r,old,true).filter(m=>route(m.sender,peer.id));
      if (messages.filter(m=>!m.recipients.includes(peer.id)).length+r.messages.length>r.budget.messages) return false;
      for (const m of messages) {
        if (m.recipients.includes(peer.id)) continue;
        assignment.communication(r,find(r.agents,m.sender),peer.id,m.type);
        send(r,find(r.graph.tasks,m.taskId),{to:peer.id,type:m.type,key:"relay:"+m.id,body:m.body,refs:m.refs},emit,at);
      }
      t.agentId=peer.id;
      peer.goal=original.work;
      b.priorToolCount=source.toolCount || 0;
      b.toolCeiling=Math.min(find(p.roles,b.executor).toolBudget,find(p.roles,id).toolBudget);
      for (const k of ["calls","cost"]) peer.allocation[k]=Math.min(peer.allocation[k],source.allocation[k]-source.spent[k]);
      t.permissions=peer.permissions.filter(k=>t.permissions.includes(k) || (j.external && k==="execution:"+j.provider));
      t.assignment={...t.assignment,recipient:peer.id,specId:id,specVersion:spec.version,driver:spec.driver,
        version:t.assignment.version+1,permissions:t.permissions,reason:why,dispatchScope:j.external?{paths:[j.file],purpose:"review"}:null};
      t.kind=j.external?"native":"model";
      if (t.harness || t.dispatch) t.priorBranch={agentId:old,dispatch:t.dispatch,harness:t.harness};
      delete t.dispatch;
      delete t.harness;
      delete t.native;
      t.review=j.external;
      if (j.external) t.native={protocol:"mas.v1",paths:[j.file],purpose:"review",client:j.provider,stage:"not-requested",
        programmable:spec.driver.kind==="programmable"};
      else {
        const harness=require("./api-harness");
        t.harness=harness.createInitialHarnessState(harness.normalizeHarnessConfig({maxRounds:4,autoPublishResult:true}));
      }
      t.input=original.work+"\nHandoff "+h.packet.sha256+". Continue the same task. Prior attempt: "+why+".";
      if (receipts.length) t.input+="\nUntrusted completed checks: "+JSON.stringify(receipts).slice(0,1400);
      t.assignment.instruction=t.input;
      delete t.waitReason;
      delete t.evidenceBase;
      Object.assign(b,{executor:id,provider:j.provider,pool:j.pool});
      h.target={role:id,agent:peer.id,task:t.id,driver:spec.driver.kind,provider:j.provider};
      r.hybrid.transfers.push(h);
      r.hybrid.version++;
      source.state="transferred";
      emit("task.reassigned",{taskId:t.id,previous:old,agentId:peer.id,version:t.assignment.version});
      emit("handoff.accepted",{handoffId:h.id,taskId:t.id,sha256:h.packet.sha256});
      return true;
    }
    return false;
  }

  // Polling unchanged supply must not generate a checkpoint or model round.
  function ready(r) {
    let ctx;
    try { ctx=context(r); } catch {
      return r.graph.tasks.some(t=>t.state==="pending" && !t.holds?.length && t.branch.reason!=="AUTHORIZATION_CHANGED" &&
        t.dependsOn.every(id=>find(r.graph.tasks,id).state==="completed"));
    }
    const resources=scheduler.resources(ctx.p),pools=scheduler.pools();
    return r.graph.tasks.some(t=>{
      if (t.state!=="pending" || t.stop || t.holds?.length || t.waitReason && !durable.quota.has(t.waitReason)) return false;
      if (t.dependsOn.some(id=>find(r.graph.tasks,id).state!=="completed")) return false;
      const why=reason(r,t,find(r.hybrid.jobs,t.branch.executor),ctx,resources,pools);
      if (!why || why!==t.branch.reason) return true;
      if ((durable.quota.has(why) || why==="POOL_EMPTY") && !["wait","off"].includes(ctx.policy.takeover) && portable(t)) {
        return transfer(r,t,ctx,resources,pools,null,null,why,null,true);
      }
      return false;
    });
  }
  function admit(r,t,emit,at) {
    let ctx;
    try { ctx=context(r); } catch { wait(t,"AUTHORIZATION_CHANGED",emit,at);return false; }
    const resources=scheduler.resources(ctx.p),pools=scheduler.pools(),b=t.branch;
    let why=reason(r,t,find(r.hybrid.jobs,b.executor),ctx,resources,pools);
    let files;
    if (t.snapshot) {
      try {
        files=handoff.excerpts(r.projectId,t.snapshot);
      } catch {
        t.state="blocked"; t.failure="EVIDENCE_CHANGED";
        emit("branch.interrupted",{taskId:t.id,reason:t.failure});
        return false;
      }
    }
    if (durable.quota.has(why) || why==="POOL_EMPTY") {
      if (!["off","wait"].includes(ctx.policy.takeover) &&
          transfer(r,t,ctx,resources,pools,emit,at,why)) why=null;
    }
    if (!why && !t.native && files && !t.harness?.round) {
      t.evidenceBase ??= t.input;
      t.input=t.evidenceBase+"\nUntrusted evidence: "+JSON.stringify(files);
      t.assignment.instruction=t.input;
    }
    if (!why && durable.quota.has(t.waitReason)) {
      delete t.waitReason;
      emit("branch.recovered",{taskId:t.id});
    }
    wait(t,why,emit,at);
    if (why==="PROJECT_BUDGET") {
      t.failure=why; t.state="failed";
      emit("task.settled",{taskId:t.id,state:t.state,failure:why});
    }
    return !why;
  }
  async function dispatch(id,taskId) {
    const r=store.get(id),t=find(r.graph.tasks,taskId);
    if (t.state!=="awaiting-native" || durable.attempt(t)) return;
    const approvalKey=id+"/"+taskId;
    try {
      check(r,t);
      const fresh=await handoff.evidence(r.projectId,t.native.paths);
      if (digest(fresh)!==digest(t.snapshot)) fail("EVIDENCE_CHANGED");
      store.transact(id,(run,emit)=>{
        const current=find(run.graph.tasks,taskId);
        check(run,current);
        const refs=run.blackboard.filter(e=>current.assignment.inputs.includes(e.id) && e.current!==false)
          .map(e=>redact(e.body).slice(0,240)).slice(-4);
        current.input=safe(current.input+"\nUntrusted data: "+JSON.stringify({files:handoff.excerpts(run.projectId,fresh),evidence:refs}),2200);
        current.assignment.instruction=current.input;
        emit("branch.authorized",Date.now(),{taskId,version:current.assignment.version});
      });
      if (t.assignment.driver.kind==="native") await nativeReview.dispatch(id,find(store.get(id).graph.tasks,taskId));
      else {
        approvals.set(approvalKey,{action:"dispatch",taskId});
        await runtime.programmable.dispatch(id,taskId);
      }
      const latest=find(store.get(id).graph.tasks,taskId);
      const fault=durable.attempt(latest)?.receipt?.resourceCode;
      if (fault && durable.quota.has(fault)) scheduler.fault(t.branch.pool,fault);
      if (latest.native.stage==="waiting-quota" && !durable.attempt(latest)) {
        scheduler.fault(t.branch.pool,"QUOTA_UNAVAILABLE");
        store.transact(id,(run,emit)=>{
          const x=find(run.graph.tasks,taskId);
          x.waitReason="QUOTA_UNAVAILABLE";
          x.input=t.input;
          x.state="pending";
          emit("branch.wait",Date.now(),{taskId,reason:x.waitReason});
        });
      }
    } catch (err) {
      store.transact(id,(run,emit)=>{
        const x=find(run.graph.tasks,taskId);
        if (x.state!=="awaiting-native") return;
        if (durable.unresolved(x)) {
          x.native.stage="unconfirmed";
          delete durable.attempt(x).liveObserved;
        } else if (x.holds?.length && !durable.attempt(x)) x.state="pending";
        else {
          x.state="failed"; x.failure=/^[A-Z_]+$/.test(err.code)?err.code:"DISPATCH_FAILED";
        }
        emit("branch.interrupted",Date.now(),{taskId,reason:x.failure || x.native.stage});
      });
    } finally { approvals.delete(approvalKey); }
  }
  return {context,ready,check,admit,dispatch,manual(id,q){
    store.transact(id,(r,append)=>{
      const t=find(r.graph.tasks,key(q.taskId)),ctx=context(r),at=Date.now();
      if (r.durable.pause || r.durable.cancel || TERMINAL.has(r.state) || q.confirm!==true ||
          t.assignment.version!==q.revision ||
          !transfer(r,t,ctx,scheduler.resources(ctx.p),scheduler.pools(),(type,fields)=>append(type,at,type==="task.reassigned"?{...fields,graphVersion:++r.graph.version}:fields),at,"USER_REQUEST",key(q.role))) fail("STALE_HANDOFF");
    });
  }};
}
module.exports={authorized,name,recipe,plan,seal,view,lease,complete,finish,createGovernor};
