"use strict";

// A planned organization is a recipe of the existing MAS runtime. Only the
// project host can bind children; models never construct grants or leases.
const {createDecisionContext}=require("../decision-context");
const {randomUUID}=require("node:crypto");
const {digest}=require("../agent-integration/dispatch-authorization");
const {find,fail,validateGraph,TERMINAL,inbox,send}=require("./domain");
const {safe,list,key,integer,agentSpec}=require("./agent-spec");
const assignment=require("./assignment");
const durable=require("./durable-execution");
const handoff=require("./handoff");
const sources=require("./source-workspace");
const {judgment}=require("./deliberation");
const {normalizeScope}=require("./organization");
const {redact}=require("./architecture");

const name="hybrid-organization";
const active=t=>t.state==="running" || durable.unresolved(t) ||
  t.state==="awaiting-native" && (!durable.attempt(t)?.receipt || (t.edit && t.write?.state!=="verified")) && !t.waitReason && !t.holds?.length && !t.stop;
const lease=t=>!!t.branch && (active(t) || durable.uncertainTool(t));
const bound=(r,k)=>r.agents.find(a=>a.binding.key===k);
const policyOf=p=>p.resources || {concurrency:3,apiCalls:256,successors:[],takeover:"off"};
// Only an unsent assignment or an explicit rejection before streaming is
// portable. Completed read-only results may cross the boundary, never memory.
function portable(t) {
  if (t.outputRefs.length || t.program || t.nativeTransport || t.native?.bindingId || t.harness?.pendingRound) return false;
  if (!t.branch.turn) return true;
  return t.quotaRetry && durable.quota.has(t.waitReason) && t.harness?.toolExecutions.every(e=>
    e.sideEffect==="read-only" && e.status==="completed" && e.receiptCommitted && !e.toolId.startsWith("mas_"));
}

async function plan(p,q,compile,resources,writePolicies=[]) {
  if (p.mode==="automatic" || !Array.isArray(q.jobs) || q.jobs.length<1 || q.jobs.length>12) fail("INVALID_ORGANIZATION");
  const jobs=[],specs=new Map(),policy=policyOf(p);
  const sourceInputs=q.jobs.filter(j=>j.kind==="source" || j.source===true);
  const sourceRoleIds=sourceInputs.map(j=>key(j.role));
  if (sourceRoleIds.length) {
    for (const input of q.jobs) {
      if (input.standby===true) {
        const r=find(p.roles,key(input.role));
        if (r.sourceWrite===true && !sourceRoleIds.includes(r.id)) sourceRoleIds.push(r.id);
      }
    }
  }
  const delivery=sourceRoleIds.length ? sources.authorizeHybrid(p,q,sourceRoleIds,writePolicies) : null;
  for (const input of q.jobs) {
    const role=find(p.roles,key(input.role)),id=role.id;
    if (specs.has(id)) fail("DUPLICATE_ROLE");
    const resource=find(resources,id);
    if (resource.issue || !resource.pin) fail(resource.issue || "PROFILE_CHANGED");
    const external=role.driver!=="api", standby=input.standby===true;
    const isSource=input.kind==="source" || input.source===true || (standby && role.sourceWrite===true && !!delivery);
    const isTool=input.kind==="tool" && !external && !standby;
    if (standby && !policy.successors?.includes(id) && input.purpose!=="verify") fail("NOT_AUTHORIZED");
    if (isSource && (!delivery || role.driver!=="programmable" || !role.sourceWrite)) fail("WRITE_SCOPE");
    if (external && !isSource && (role.driver==="native" && role.provider!=="codex")) fail("DRIVER_SCOPE");
    if (!external && !isTool && !resource.profileId) fail("PROFILE_REQUIRED");
    if (!external && resource.tools.length && !resource.supportsTools && !isTool) fail("CAPABILITY_MISMATCH");
    let tool=null, toolInput=null;
    if (isTool) {
      tool=key(input.tool);
      if (!resource.tools.includes(tool)) fail("PERMISSION_SCOPE");
      toolInput=typeof input.toolInput==="string" ? input.toolInput : JSON.stringify(input.toolInput ?? {});
    }
    const rawFile=isSource ? sources.entry : (input.file || null);
    const file = rawFile && !isSource && !p.root ? null : rawFile;
    if (file && !isSource && (!p.root || !role.files.includes(file))) fail("FILE_SCOPE");
    const snapshot=file && !isSource ? await handoff.evidence(p.root,[file]) : null;
    if (snapshot) handoff.excerpts(p.root,snapshot);
    const parent=input.parent ? key(input.parent) : null;
    const after=list(input.after || [],key,12);
    if (standby && after.length) fail("INVALID_DEPENDENCIES");
    let continuation=null;
    if (input.continuation) {
      if (!isSource || standby) fail("INVALID_ORGANIZATION");
      const cStage=integer(input.continuation.stage ?? 2,2,1);
      continuation={
        name:safe(input.continuation.name || (role.name+" · Stage "+cStage),90),
        work:safe(input.continuation.work,1600),
        stage:cStage,
        verifyStage:integer(input.continuation.verifyStage ?? cStage,2,1),
      };
    }
    let audit=null;
    if (input.audit) {
      if (external || standby || isTool || !resource.tools.includes("source_verify")) fail("PERMISSION_SCOPE");
      audit={
        reworkTarget:key(input.audit.reworkTarget),
        verifyRole:key(input.audit.verifyRole),
        coordinatorRole:key(input.audit.coordinatorRole),
        stage:integer(input.audit.stage ?? 2,2,1),
        maxRework:integer(input.audit.maxRework ?? 1,2,1),
        reworkWork:safe(input.audit.reworkWork || "Fix the objectively verified defect(s) reported by the independent audit.",600),
      };
    }
    const spec=compile(p,external || role.profileId ? role : {...role,profileId:resource.profileId,model:resource.model,effort:resource.effort},false,isSource);
    specs.set(id,spec);
    const planned=!isSource && !isTool && !standby && p.design?.jobs.find(j=>j.role===id && j.contract);
    if (planned && planned.contract.reviewOf.length && planned.task.reviewOf.some(k=>!after.includes(k))) fail("AUDIT_DEPENDENCY");
    const work=safe(input.work || role.responsibility || q.goal,1600);
    jobs.push({id,parent,after,standby,purpose:input.purpose || null,file,snapshot,external,isSource,isTool,tool,toolInput,
      stage:isSource ? integer(input.stage ?? 1,2,1) : null,
      verifyStage:isSource ? integer(input.verifyStage ?? input.stage ?? 1,2,1) : null,
      continuation,audit,name:role.name,
      work:planned?require("./design-contract").taskInstruction(planned,work):work,
      ...(planned?{calls:planned.calls,contract:planned.contract}:{}),
      exclusive:isSource || input.exclusive===true,
      provider:isTool ? "character" : resource.provider,pool:isTool ? "local-tool" : resource.pool});
  }
  const executing=jobs.filter(j=>!j.standby);
  if (executing.length<1) fail("INVALID_ORGANIZATION");
  for (const j of executing) {
    if (j.audit) {
      const target=jobs.find(x=>x.id===j.audit.reworkTarget && x.isSource && !x.standby);
      const verifier=jobs.find(x=>x.id===j.audit.verifyRole && find(resources,x.id).tools.includes("source_verify"));
      const coord=jobs.find(x=>x.id===j.audit.coordinatorRole && !x.standby && !x.external);
      if (!target || !verifier || !coord) fail("INVALID_ORGANIZATION");
    }
  }
  validateGraph(executing.map(j=>({id:j.id,dependsOn:j.after})));
  const edges=compileTopology(p,jobs,specs);
  const scope=normalizeScope({objective:safe(q.goal,600),
    organizationPolicy:p.design?.supervision,constraints:p.design?.constraints?[p.design.constraints]:[],criteria:list(q.criteria || [],v=>safe(v,240),4),
    nativeClients:[...new Set(jobs.filter(j=>j.external).map(j=>j.provider))],
    verifyPaths:[...new Set([...jobs.map(j=>j.file).filter(Boolean),...(delivery?.paths || [])])],verifier:delivery?"source-and-branch-receipts":"branch-receipts"});
  return {jobs,scope,edges,specs:[...specs.values()],panel:q.panel===true,requireVendorBlock:q.requireVendorBlock===true,delivery};
}

// Used by Studio validation and execution alike. The caller owns the job/spec copies.
function compileTopology(p,jobs,specs) {
  const policy=policyOf(p);
  validateGraph(jobs.map(j=>({id:j.id,dependsOn:j.parent?[j.parent]:[]})));
  const edges=p.edges.filter(e=>specs.has(e.from) && specs.has(e.to));
  for (const e of edges) {
    if (e.type==="communicates" && (!specs.get(e.from).communicationPolicy.send.includes("result") ||
      !specs.get(e.to).communicationPolicy.receive.includes("result"))) fail("COMMUNICATION_DENIED");
  }
  const walk=(j,depth)=>{
    if (depth>4) fail("DEPTH_BUDGET");
    const children=jobs.filter(x=>x.parent===j.id);
    const card=find(p.roles,j.id).card;
    if (children.length && (j.external || j.standby)) fail("MANAGED_DENIED");
    j.units=1+(j.continuation?1:0)+(j.audit?j.audit.maxRework*2:0);
    // Engineering runaway-loop ceiling rather than an artificial 4/6-call role cap.
    j.callAllocation=j.external ? Math.max(j.calls || 1, 4) : Math.max(j.calls || 0, j.units*32);
    const s=specs.get(j.id);
    const grants=new Set(s.permissionPolicy.grants);
    const route=p.design?.delegations.some(e=>e.from===j.id && specs.has(e.to));
    if (route) grants.add("delegate");
    for (const c of children) {
      const parent=find(p.roles,j.id), child=find(p.roles,c.id);
      const childSpec=specs.get(c.id);
      if (child.files.some(f=>!parent.files.includes(f)) ||
          child.origins.some(o=>!parent.origins.includes(o)) || (parent.readOnly && !childSpec.permissionPolicy.readOnly)) fail("CHILD_SCOPE");
      walk(c,depth+1);
      j.units+=c.units;
      j.callAllocation+=c.callAllocation;
      for (const type of ["owns","manages","delegates"]) edges.push({from:j.id,to:c.id,type});
      // Execution routing is limited to the named child bindings. No parent
      // receives a tool that was absent from its own effective tool policy.
      for (const g of specs.get(c.id).permissionPolicy.grants) {
        if (g.startsWith("tool:") && !grants.has(g)) fail("PERMISSION_SCOPE");
        grants.add(g);
      }
    }
    if (route && !children.length) specs.set(j.id,agentSpec({...s,permissionPolicy:{...s.permissionPolicy,grants:[...grants]}}));
    if (children.length) {
      grants.add("spawn"); grants.add("delegate");
      const all=[...grants];
      specs.set(j.id,agentSpec({...s,permissionPolicy:{...s.permissionPolicy,grants:all},
        delegationPolicy:{...s.delegationPolicy,permissionCeiling:all,allowManagedSubagents:true,
          maxDirect:children.length,maxConcurrent:Math.min(policy.concurrency,card?.concurrency??3),maxDepth:4,allowRedelegation:true,
          roles:children.map(c=>c.id),drivers:[...new Set(children.map(c=>specs.get(c.id).driver.kind))],
          inheritTools:s.toolBindings}}));
    }
  };
  for (const j of jobs.filter(x=>!x.parent)) walk(j,0);
  for (const e of p.design?.delegations || []) {
    if (specs.has(e.from) && specs.has(e.to) && !edges.some(x=>x.type===e.type && x.from===e.from && x.to===e.to)) edges.push(e);
  }
  return edges;
}

const recipe={
  version:1,
  start(api,{scope,jobs,edges,panel,ticket,delivery}) {
    api.organization(scope);
    const tasks=new Map(), entryTasks=new Map();
    function add(job,commands) {
      const agentId=commands.spawn({binding:job.id,goal:job.work.slice(0,500),allocation:{calls:Math.min(256,job.callAllocation ?? Math.max(32,job.units*32)),cost:Math.min(10_000_000,Math.max(1_000_000,job.units*1_000_000))}});
      if (job.standby) return;
      const id=commands.task({agentId,name:job.name,input:job.isTool ? job.toolInput : job.work,context:{phase:job.isTool?"verify":"work"},
        ...(job.isSource ? {kind:"native",native:{protocol:"mas.v1",purpose:"source",paths:delivery.paths}}
          : job.isTool ? {kind:"tool",tool:job.tool}
          : job.external ? {kind:"native",native:{protocol:"mas.v1",purpose:"review",paths:job.file?[job.file]:[]}}
          : {harness:{maxRounds:Math.max(job.calls || 0, 24),autoPublishResult:true}})});
      entryTasks.set(job.id,id);
      let terminalId=id;
      if (job.continuation) {
        const id2=commands.task({agentId,name:job.continuation.name,input:job.continuation.work,context:{phase:"work"},
          dependsOn:[id],kind:"native",native:{protocol:"mas.v1",purpose:"source",paths:delivery.paths}});
        terminalId=id2;
      }
      tasks.set(job.id,terminalId);
      for (const child of jobs.filter(j=>j.parent===job.id)) add(child,api.branchParent(terminalId));
    }
    for (const j of jobs.filter(j=>!j.parent)) add(j,api);
    for (const e of edges) if (e.type==="communicates") api.link(api.instance(e.from),api.instance(e.to));
    for (const j of jobs.filter(j=>j.after.length)) api.replan(entryTasks.get(j.id),j.after.map(k=>tasks.get(k)),"Authorized dependencies");
    api.sealBranches({jobs,panel,ticket,delivery});
  },
  complete(api,{kind,output}){
    if (kind==="tool") {
      api.result(api.publish({type:"result",body:JSON.stringify(output),claim:"fact",verification:"verified"}));
    }
  }
};

function seal(run,{jobs,panel,ticket,delivery},emit) {
  run.durable={version:1,ticket,...(delivery?{delivery,files:delivery.paths}:{})};
  run.hybrid={version:1,panel,jobs,transfers:[],reworks:[]};
  for (const j of jobs.filter(x=>!x.standby)) {
    const owned=run.graph.tasks.filter(x=>x.agentId===bound(run,j.id).id);
    for (const [idx,t] of owned.entries()) {
      const isCont=idx===1 && !!j.continuation;
      t.branch={role:j.id,executor:j.id,provider:j.provider,pool:j.pool,exclusive:j.exclusive,
        isSource:j.isSource,isTool:j.isTool,audit:idx===0 ? j.audit : null,
        file:j.file,origin:t.assignment.specId,history:[],turn:0,
        ...(isCont?{continuation:true}:{})};
      // The plan has already spent its delegated creation authority.
      t.permissions=t.assignment.permissions=t.permissions.filter(k=>!["spawn","delegate"].includes(k) &&
        (!k.startsWith("execution:") || k==="execution:"+t.native?.client));
      t.noSpawn=true;
      if (j.isSource) {
        const st=isCont ? j.continuation.stage : j.stage;
        const vst=isCont ? j.continuation.verifyStage : j.verifyStage;
        t.edit={stage:st,verifyStage:vst,source:true,work:isCont ? j.continuation.work : j.work};
        t.snapshot=delivery.snapshot;
        t.assignment.dispatchScope={paths:delivery.paths,purpose:"source",workspaceWrite:delivery.paths};
      } else {
        t.snapshot=j.snapshot;
        if (t.native) t.review=true;
      }
      t.assignment.instruction=t.input;
    }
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
  if (t.edit?.source && t.native?.bindingId) {
    const sess=run.nativeSessions?.find(s=>s.id===t.native.bindingId);
    if (sess && !sess.releasedAt) sess.releasedAt=at;
  }
  if (t.state!=="completed") return;
  // Objective independent audit defect -> autonomous rework + deterministic re-verify.
  if (t.branch.audit && run.durable?.delivery?.kind==="source") {
    const audit=t.branch.audit;
    const checks=(t.harness?.toolExecutions || []).filter(e=>
      e.toolId==="source_verify" && e.status==="completed" && e.receiptCommitted);
    let verdict=null;
    for (const c of [...checks].reverse()) {
      try { verdict=JSON.parse(c.resultText); break; } catch {}
    }
    const reworks=(run.hybrid.reworks ??= []);
    if (verdict && verdict.passed===false && reworks.length<audit.maxRework && run.graph.tasks.length+2<=run.budget.tasks) {
      const devTask=[...run.graph.tasks].reverse().find(x=>x.branch?.role===audit.reworkTarget && x.edit?.source);
      const verifyAgent=bound(run,audit.verifyRole);
      const coordTask=run.graph.tasks.find(x=>x.branch?.role===audit.coordinatorRole && x.state==="pending");
      if (devTask && verifyAgent && coordTask) {
        const devAgent=find(run.agents,devTask.agentId);
        const reworkNum=reworks.length+1;
        const defectText=JSON.stringify({sourceHash:verdict.sourceHash,passedCount:verdict.passedCount,
          totalCases:verdict.totalCases,failedCases:verdict.failedCases}).slice(0,1200);
        const auditResult=run.blackboard.find(x=>x.taskId===t.id && x.type==="result" && x.current!==false);
        const reworkPrompt=safe(audit.reworkWork+" Audit findings: "+defectText+
          (auditResult ? " Auditor summary: "+redact(auditResult.body).slice(0,300) : ""),1600);
        if (run.topology.communication.some(e=>e.from===t.agentId && e.to===devAgent.id) &&
            run.messages.length<run.budget.messages) {
          assignment.communication(run,find(run.agents,t.agentId),devAgent.id,"task-request");
          send(run,t,{to:devAgent.id,type:"task-request",key:"rework:"+t.id+":"+reworkNum,
            body:reworkPrompt.slice(0,600),refs:auditResult?[auditResult.id]:[]},emit,at);
        }
        const reworkId=assignment.assign(run,{agentId:devAgent.id,goal:audit.reworkWork.slice(0,500),name:devTask.name+" · Rework #"+reworkNum,
          input:reworkPrompt,dependsOn:[t.id],context:{phase:"rework"},kind:"native",
          native:{protocol:"mas.v1",purpose:"source",paths:run.durable.delivery.paths}},null,emit);
        const reworkTask=find(run.graph.tasks,reworkId);
        reworkTask.parentId=devTask.parentId;
        reworkTask.assignment.causedBy=t.id;
        reworkTask.permissions=reworkTask.assignment.permissions=[...devTask.permissions];
        reworkTask.noSpawn=true;
        reworkTask.edit={stage:audit.stage,verifyStage:audit.stage,source:true,rework:reworkNum,work:reworkPrompt};
        reworkTask.snapshot=devTask.write?.after || run.durable.delivery.snapshot;
        reworkTask.assignment.dispatchScope={paths:run.durable.delivery.paths,purpose:"source",workspaceWrite:run.durable.delivery.paths};
        reworkTask.branch={role:devTask.branch.role,executor:devTask.branch.executor,provider:devTask.branch.provider,
          pool:devTask.branch.pool,exclusive:true,isSource:true,file:sources.entry,origin:reworkTask.assignment.specId,
          history:[],turn:0,reworkOf:t.id};
        const verifyId=assignment.assign(run,{agentId:verifyAgent.id,name:find(run.hybrid.jobs,audit.verifyRole).name+" · Re-Verify #"+reworkNum,
          input:JSON.stringify({stage:audit.stage}),dependsOn:[reworkId],context:{phase:"verify"},
          kind:"tool",tool:"source_verify"},null,emit);
        const verifyTask=find(run.graph.tasks,verifyId);
        verifyTask.parentId=devTask.parentId;
        verifyTask.assignment.causedBy=t.id;
        verifyTask.permissions=verifyTask.assignment.permissions=verifyAgent.permissions.filter(k=>!["spawn","delegate"].includes(k));
        verifyTask.noSpawn=true;
        verifyTask.branch={role:audit.verifyRole,executor:audit.verifyRole,provider:"character",pool:"local-tool",
          exclusive:false,isTool:true,file:null,origin:verifyTask.assignment.specId,history:[],turn:0,reworkOf:t.id};
        coordTask.dependsOn=[...new Set([...coordTask.dependsOn,verifyId])];
        coordTask.assignment.dependencies=[...coordTask.dependsOn];
        run.graph.version++;
        run.hybrid.version++;
        const record={id:randomUUID(),rework:reworkNum,auditTaskId:t.id,sourceHash:verdict.sourceHash,
          failedCases:verdict.failedCases,reworkTaskId:reworkId,reworkRole:devTask.branch.executor,
          verifyTaskId:verifyId,verifyRole:audit.verifyRole,at};
        reworks.push(record);
        emit("organization.rework-planned",{reworkId:record.id,auditTaskId:t.id,reworkTaskId:reworkId,
          verifyTaskId:verifyId,rework:reworkNum,failedCount:verdict.failedCases.length,graphVersion:run.graph.version});
      }
    }
  }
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
    reworks:r.hybrid.reworks || [],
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
    if (r.hybrid.evolution) {
      const evo=require("./evolution");
      const pins={...row.pins};
      for (const a of r.hybrid.evolution.added) pins[a.role.id]=pins[a.source];
      return {p:evo.projectView(r,p),row:{...row,pins},policy:policyOf(p)};
    }
    return {p,row,policy:policyOf(p)};
  }
  function check(r,t,{reconcile=false}={}) {
    const {p,row}=context(r),b=t.branch;
    const actor=find(r.agents,t.agentId);
    if (r.durable.exit || r.state!=="running" || r.durable.pause || r.durable.cancel || durable.held(t) ||
        actor.binding.key!==b.executor || t.assignment.recipient!==t.agentId ||
        !lease(t) || t.assignment.version!==b.claimVersion) fail("STALE_EXECUTION");
    const resource=find(scheduler.resources(p),b.executor);
    if (resource.issue || resource.pin!==row.pins[b.executor]) fail("PROFILE_CHANGED");
    if (t.edit?.source) {
      const role=find(p.roles,b.executor);
      if (!r.durable.delivery || !role.sourceWrite || role.driver!=="programmable") fail("WRITE_SCOPE");
      if (!reconcile) {
        sources.guard(r,t,sources.inspect(p.root,r.durable.delivery));
        if (!t.write && ((r.toolCount||0)>=p.toolBudget || (actor.toolCount||0)>=role.toolBudget)) fail("TOOL_BUDGET");
      }
    } else if (t.snapshot) handoff.excerpts(p.root,t.snapshot);
    if (b.history.length) handoff.verify(r.hybrid.transfers.find(h=>h.target.task===t.id).packet,r,
      r.hybrid.transfers.find(h=>h.target.task===t.id));
    if (scheduler.workspaceBusy(p,b.exclusive)) fail("WORKSPACE_BUSY");
  }
  function reason(r,t,j,ctx,inventory,pools) {
    const {p,row,policy}=ctx,s=find(inventory,j.id);
    if (s.issue || s.pin!==row.pins[j.id]) return "PROFILE_CHANGED";
    if (t.kind==="tool" || j.isTool) {
      const held=r.graph.tasks.filter(x=>x!==t && lease(x));
      if (scheduler.workspaceBusy(p,false) || held.some(x=>x.branch.exclusive)) return "WORKSPACE_BUSY";
      return null;
    }
    if (!j.external && !t.harness?.pendingRound && (policy.apiCalls===0 ||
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
    if (r.hybrid.evolution?.added.some(a=>a.role.id===b.role) || !portable(t) || b.history.length || durable.uncertainTool(t) || t.stop || t.holds?.length ||
        t.state!=="pending" || r.graph.tasks.some(x=>x.parentId===t.id) ||
        r.hybrid.jobs.some(x=>x.parent===b.role) || !policy.successors?.length) return false;
    const route=(a,z)=>r.topology.communication.some(e=>e.from===a && e.to===z);
    const candidates=[];
    for (const id of policy.successors) {
      if (p.production && p.production.reserves?.[id]!==b.role) continue;
      const j=r.hybrid.jobs.find(x=>x.id===id && x.standby);
      if (!j || choice && id!==choice || j.parent!==original.parent || j.file!==b.file ||
          Boolean(j.isSource)!==Boolean(t.edit?.source) ||
          j.exclusive!==b.exclusive || (!j.external && !policy.paidFallback) ||
          policy.pins?.[id]!==find(inventory,id).pin || reason(r,t,j,ctx,inventory,pools)) continue;
      const peer=bound(r,id),role=find(p.roles,id),prior=find(p.roles,b.executor);
      if (r.graph.tasks.some(x=>x.agentId===peer.id) || peer.binding.layer!==source.binding.layer ||
          peer.binding.tools.effective.some(tool=>!source.binding.tools.effective.includes(tool)) ||
          role.files.some(f=>!prior.files.includes(f)) || role.origins.some(o=>!prior.origins.includes(o)) ||
          (!t.edit?.source && !role.readOnly && prior.readOnly) || !original.external && !prior.readOnly && (j.external || role.readOnly) ||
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
      const isSource=Boolean(t.edit?.source);
      if (isSource) {
        const cur=sources.inspect(p.root,r.durable.delivery);
        t.snapshot=cur.snapshot;
        sources.guard(r,t,cur);
      } else if (t.snapshot) handoff.excerpts(p.root,t.snapshot);
      const remainingWork=t.edit?.work || original.work;
      const h={id:randomUUID(),source:handoff.identity(r,t),at,reason:why,remaining:remainingWork,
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
      peer.goal=remainingWork.slice(0,500);
      b.priorToolCount=source.toolCount || 0;
      b.toolCeiling=Math.min(find(p.roles,b.executor).toolBudget,find(p.roles,id).toolBudget);
      for (const k of ["calls","cost"]) peer.allocation[k]=Math.min(peer.allocation[k],source.allocation[k]-source.spent[k]);
      t.permissions=peer.permissions.filter(k=>t.permissions.includes(k) || (j.external && k==="execution:"+j.provider));
      t.assignment={...t.assignment,recipient:peer.id,specId:id,specVersion:spec.version,driver:spec.driver,
        version:t.assignment.version+1,permissions:t.permissions,reason:why,
        dispatchScope:isSource ? {paths:r.durable.delivery.paths,purpose:"source",workspaceWrite:r.durable.delivery.paths}
          : j.external ? {paths:[j.file],purpose:"review"} : null};
      t.kind=j.external?"native":"model";
      if (t.harness || t.dispatch) t.priorBranch={agentId:old,dispatch:t.dispatch,harness:t.harness};
      delete t.dispatch;
      delete t.harness;
      delete t.native;
      t.review=j.external && !isSource;
      if (isSource) {
        t.native={protocol:"mas.v1",paths:r.durable.delivery.paths,purpose:"source",client:j.provider,stage:"not-requested",programmable:true};
      } else if (j.external) {
        t.native={protocol:"mas.v1",paths:[j.file],purpose:"review",client:j.provider,stage:"not-requested",
          programmable:spec.driver.kind==="programmable"};
      } else {
        const harness=require("./api-harness");
        t.harness=harness.createInitialHarnessState(harness.normalizeHarnessConfig({maxRounds:4,autoPublishResult:true}));
      }
      t.input=remainingWork+"\nHandoff "+h.packet.sha256+". Continue the same task. Prior attempt: "+why+".";
      if (receipts.length) t.input+="\nUntrusted completed checks: "+JSON.stringify(receipts).slice(0,1400);
      t.assignment.instruction=t.input;
      delete t.waitReason;
      delete t.evidenceBase;
      Object.assign(b,{executor:id,provider:j.provider,pool:j.pool});
      h.target={role:id,agent:peer.id,task:t.id,driver:spec.driver.kind,provider:j.provider};
      r.hybrid.transfers.push(h);
      r.hybrid.version++;
      if (!r.graph.tasks.some(x=>x.agentId===old && x.state==="completed")) source.state="transferred";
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
      if (r.hybrid.evolution && require("./evolution").pending(r.hybrid.evolution)?.tasks?.includes(t.id)) return false;
      const why=reason(r,t,find(r.hybrid.jobs,t.branch.executor),ctx,resources,pools);
      if (!why || why!==t.branch.reason) return true;
      if ((durable.quota.has(why) || why==="POOL_EMPTY") && !["wait","off"].includes(ctx.policy.takeover) && portable(t)) {
        return transfer(r,t,ctx,resources,pools,null,null,why,null,true);
      }
      return false;
    });
  }
  function admit(r,t,emit,at) {
    const proposal=r.hybrid.evolution && require("./evolution").pending(r.hybrid.evolution);
    if (proposal?.tasks?.includes(t.id) && !t.branch.turn) {
      wait(t,"EVOLUTION_REVIEW",emit,at);return false;
    }
    let ctx;
    try { ctx=context(r); } catch { wait(t,"AUTHORIZATION_CHANGED",emit,at);return false; }
    const resources=scheduler.resources(ctx.p),pools=scheduler.pools(),b=t.branch;
    let why=reason(r,t,find(r.hybrid.jobs,b.executor),ctx,resources,pools);
    let files;
    if (t.edit?.source) {
      try {
        const cur=sources.inspect(r.projectId,r.durable.delivery);
        t.snapshot=cur.snapshot;
        sources.guard(r,t,cur);
      } catch {
        t.state="blocked"; t.failure="EVIDENCE_CHANGED";
        emit("branch.interrupted",{taskId:t.id,reason:t.failure});
        return false;
      }
    } else if (t.snapshot) {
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
      if (t.edit?.source) {
        const cur=sources.inspect(r.projectId,r.durable.delivery);
        sources.guard(r,t,cur);
        store.transact(id,(run,emit)=>{
          const current=find(run.graph.tasks,taskId);
          check(run,current);
          current.snapshot=cur.snapshot;
          const refs=run.blackboard.filter(e=>current.assignment.inputs.includes(e.id) && e.current!==false)
            .map(e=>redact(e.body).slice(0,240)).slice(-4);
          const transfer=run.hybrid.transfers.find(h=>h.target.task===taskId);
          current.input=safe(JSON.stringify({
            ...(transfer?{handoff:transfer.packet.sha256}:{}),
            baseline:digest(cur.snapshot),
            evidence:refs,
          }),1800);
          current.assignment.instruction=current.input;
          emit("branch.authorized",Date.now(),{taskId,version:current.assignment.version});
        });
      } else if (t.native.paths.length) {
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
      } else {
        store.transact(id,(run,emit)=>{
          const current=find(run.graph.tasks,taskId);
          check(run,current);
          const refs=run.blackboard.filter(e=>current.assignment.inputs.includes(e.id) && e.current!==false)
            .map(e=>redact(e.body).slice(0,240)).slice(-4);
          if (refs.length) {
            current.input=safe(current.input+"\nUpstream context: "+JSON.stringify(refs),2200);
            current.assignment.instruction=current.input;
          }
          emit("branch.authorized",Date.now(),{taskId,version:current.assignment.version});
        });
      }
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
module.exports={compileTopology,authorized,name,recipe,plan,seal,view,lease,complete,finish,createGovernor};
