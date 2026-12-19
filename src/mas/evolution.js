"use strict";

// One Live lineage per Hybrid run. Only the trusted host can supply commands.
// Patches never contain AgentSpecs, credentials, grants or scheduler mutations.
const {randomUUID}=require("node:crypto");
const {digest}=require("../agent-integration/dispatch-authorization");
const {fields,integer,key,one,list,agentSpec}=require("./agent-spec");
const {text}=require("./design-contract");
const {fail,find,TERMINAL}=require("./domain");
const durable=require("./durable-execution");


const kinds=["add","supplement","depend","link","retire","rollback"];
const categories={add:"roles",supplement:"duties",depend:"dependencies",link:"links",retire:"roles"};
const actor=(r,id)=>r.agents.find(a=>a.binding.key===id && a.state!=="reclaimed" && a.state!=="transferred") ?? fail("UNKNOWN_ROLE");
const tasks=(r,id)=>r.graph.tasks.filter(t=>t.branch.executor===id);
const code=e=>/^[A-Z_]+$/.test(e.code)?e.code:"INVALID_EVOLUTION";
const pending=e=>e.requests.find(x=>["pending","planning"].includes(x.state));

function policy(p,v) {
  fields(v,["mode","proposers","targets","sources","locked","auto","layers","roles","concurrency","revisions","calls","tokens","cost"]);
  const roles=a=>list(a||[],id=>one(id,p.roles.map(r=>r.id)),16);
  const sources=roles(v.sources);
  for (const id of sources) {
    const r=find(p.roles,id);
    if (r.driver!=="api" || !r.profileId || !r.readOnly) fail("EVOLUTION_SOURCE");
  }
  return {mode:one(v.mode,["off","review","auto"]),proposers:roles(v.proposers),targets:roles(v.targets),
    sources,locked:roles(v.locked),auto:list(v.auto||[],k=>one(k,kinds)),layers:list(v.layers||[],k=>one(k,["L1","L2","L3"])),
    roles:integer(v.roles,16,1),concurrency:integer(v.concurrency,3,1),revisions:integer(v.revisions,8,1),
    calls:integer(v.calls,8),tokens:integer(v.tokens,500000),cost:integer(v.cost,500000)};
}

function snapshot(r,at,reason) {
  const e=r.hybrid.evolution;
  return {version:e.version,at,reason,graph:r.graph.version,topology:r.topology.version,
    roles:r.agents.filter(a=>a.state!=="reclaimed").map(a=>({id:a.binding.key,agent:a.id,layer:a.binding.layer,
      name:find(r.specs,a.binding.specId).identity,model:a.binding.modelSelection?.model})),
    links:r.topology.communication.map(l=>({...l})),
    tasks:r.graph.tasks.map(t=>({id:t.id,role:t.branch.executor,state:t.state,after:t.dependsOn.slice(),assignment:t.assignment.version})),
    usage:{...e.spent}};
}
function init(r,p,at) {
  if (!p.evolution || p.evolution.mode==="off") return;
  const config=policy(p,p.evolution);
  const e=r.hybrid.evolution={projectVersion:p.version,version:1,policy:config,requests:[],history:[],
    spent:{calls:0,tokens:0,cost:0},paused:false,failures:0,added:[],seen:[]};
  e.history.push(snapshot(r,at,"initial"));
}
function request(input) {
  fields(input,["reason","benefit","evidence","affected","change"]);
  const affected=list(input.affected,key,12);
  if (!affected.length) fail("AFFECTED_REQUIRED");
  const c=fields(input.change,["kind","target","source","layer","name","work"]);
  const kind=one(c.kind,kinds),target=key(c.target);
  if (!affected.includes(target)) fail("AFFECTED_REQUIRED");
  const change={kind,target};
  if (["add","depend","link"].includes(kind)) change.source=key(c.source);
  if (kind==="add") Object.assign(change,{layer:one(c.layer,["L1","L2","L3"]),name:text(c.name,90)});
  if (["add","supplement"].includes(kind)) change.work=text(c.work,240);
  return {reason:text(input.reason,240),benefit:text(input.benefit,180),evidence:text(input.evidence,300),affected,change};
}
function projectView(r,p) {
  const e=r.hybrid?.evolution;
  if (!e) return p;
  return {...p,roles:[...p.roles,...e.added.filter(a=>!a.retired).map(a=>a.role)]};
}
function binding(r,id) {
  return r.hybrid?.evolution?.added.find(a=>a.role.id===id && !a.retired)?.source || id;
}
function budget(e,calls,tokens,cost) {
  if (e.unknown || e.spent.calls+calls>e.policy.calls || e.spent.tokens+tokens>e.policy.tokens ||
      e.spent.cost+cost>e.policy.cost) fail("EVOLUTION_BUDGET");
}
function idle(r,id) {
  const group=tasks(r,id);
  if (group.length!==1) fail("UNSAFE_MIGRATION");
  const t=group[0];
  if (t.state!=="pending" || t.branch.turn || t.branch.history.length || t.claim || t.stop || t.holds?.length ||
      t.native || t.edit || t.kind!=="model" || t.harness?.pendingRound || t.harness?.round ||
      t.outputRefs.length || durable.unresolved(t) || durable.uncertainTool(t)) fail("HANDOFF_REQUIRED");
  return t;
}
function boundary(r,p,e,c) {
  const rule=e.policy,locked=new Set([...rule.locked,...(p.design?.locks || [])]);
  const scope=p.mode==="template" ? p.design?.adaptScope || [] : null;
  const affected=[c.target,...(["depend","link"].includes(c.kind)?[c.source]:[])];
  for (const id of affected) {
    if (locked.has(id)) fail("LOCKED_ROLE");
    actor(r,id);
  }
  if (scope && !scope.includes(categories[c.kind])) fail("LOCKED_TEMPLATE");
  if (c.kind==="add") {
    if (scope && (!scope.includes("layers") || !scope.includes("models") || !scope.includes("dependencies"))) fail("LOCKED_TEMPLATE");
    if (!rule.sources.includes(c.source) || !rule.layers.includes(c.layer)) fail("EVOLUTION_SOURCE");
    if (r.agents.length>=rule.roles) fail("AGENT_BUDGET");
  }
  return affected.every(id=>rule.targets.includes(id) || e.added.some(a=>a.role.id===id && !a.retired));
}
function localChange(r,p,e,x,api,emit,ctx) {
  const {kind,target,source,work}=x.effective;
  const member=actor(r,target);
  const changed=tasks(r,target);
  if (changed.some(t=>t.stop || t.holds?.length || durable.unresolved(t) || durable.uncertainTool(t))) fail("UNSAFE_MIGRATION");
  if (kind==="add") {
    const {name,layer}=x.effective;
    const base=find(p.roles,source),resource=find(ctx.resources,source);
    if (base.driver!=="api" || !base.readOnly || !base.profileId || resource.issue ||
        !ctx.row.decision.selected.some(a=>a.id===source) || resource.pin!==ctx.row.pins[source]) fail("PROFILE_CHANGED");
    if (p.roles.some(a=>a.name===name)) fail("DUPLICATE_ROLE");
    if (changed.length!==1 || ["failed","blocked"].includes(changed[0].state)) fail("INVALID_DEPENDENCIES");
    const remaining=r.graph.tasks.filter(t=>t.kind==="model" && t.state==="pending").length;
    if (r.usage.modelCalls+remaining+1>ctx.policy.apiCalls ||
        ctx.policy.totalCalls!=null && ctx.total+remaining+1>ctx.policy.totalCalls) fail("PROJECT_BUDGET");
    // Escrow the entire extra turn. It cannot be recycled by removing a role.
    const reserve=Math.min(70000,e.policy.cost-e.spent.cost,e.policy.tokens-e.spent.tokens);
    if (reserve<r.budget.outputTokens+512) fail("EVOLUTION_BUDGET");
    budget(e,1,reserve,reserve);
    const id="live-"+x.id;
    const role={id,name,layer,driver:"api",provider:"configured-api",profileId:base.profileId,
      model:resource.model,effort:resource.effort,responsibility:work,allow:[],deny:[],skills:[],groups:[],
      inherit:false,readOnly:true,files:[],origins:[],toolBudget:0};
    const spec=agentSpec({id,layer,identity:name,responsibilities:[work],driver:{kind:"api",profileId:base.profileId,
      model:resource.model,effort:resource.effort},permissionPolicy:{readOnly:true,grants:["publish","communicate"]},
      toolBindings:[],delegationPolicy:{allowNativeSubagents:false}});
    r.architecture.bindings.push({key:id,specId:id,version:1,spec});
    const agentId=api.spawn({binding:id,goal:work,allocation:{calls:1,cost:reserve}});
    const taskId=api.task({agentId,name,input:work,dependsOn:[changed[0].id],harness:{maxRounds:1,autoPublishResult:true}});
    const t=find(r.graph.tasks,taskId);
    t.noSpawn=true;
    t.branch={role:id,executor:id,provider:resource.provider,pool:resource.pool,exclusive:false,
      isSource:false,isTool:false,file:null,origin:id,history:[],turn:0};
    r.hybrid.jobs.push({id,name,after:[target],work,external:false,provider:resource.provider,pool:resource.pool,
      exclusive:false,standby:false,parent:null,file:null,calls:1});
    e.added.push({role,source,taskId,agentId});
    e.spent.calls++;e.spent.cost+=reserve;e.spent.tokens+=reserve;
    x.inverse={kind:"retire",target:id};
    return {added:id,name,layer,work,after:changed[0].id,resource:source,model:resource.model,pool:resource.pool,reserve};
  }
  if (kind==="retire") {
    const item=e.added.find(a=>a.role.id===target && !a.retired);
    if (!item) fail("PROTECTED_ROLE");
    const t=idle(r,target);
    if (r.graph.tasks.some(v=>v.dependsOn.includes(t.id)) || r.architecture.edges.some(l=>[l.from,l.to].includes(target)) ||
        r.messages.some(m=>m.sender===member.id || m.recipients.includes(member.id))) fail("RESOURCE_IN_USE");
    item.retired=true;
    r.graph.tasks=r.graph.tasks.filter(v=>v!==t);
    r.hybrid.jobs=r.hybrid.jobs.filter(v=>v.id!==target);
    r.architecture.bindings=r.architecture.bindings.filter(v=>v.key!==target);
    member.state="reclaimed";
    emit("agent.reclaimed",{agentId:member.id,spent:member.spent});
    emit("evolution.retired",{taskId:t.id,agentId:member.id,graphVersion:++r.graph.version});
    return {retired:target,taskId:t.id};
  }
  if (kind==="link") {
    const peer=actor(r,source);
    if (target===source || [target,source].some(id=>tasks(r,id).some(t=>t.state==="running" || durable.unresolved(t)))) fail("UNSAFE_MIGRATION");
    const edges=r.architecture.edges;
    if (x.undo) {
      if (r.messages.some(m=>m.sender===member.id && m.recipients.includes(peer.id))) fail("ROUTE_USED");
      r.architecture.edges=edges.filter(l=>l.from!==target || l.to!==source || l.type!=="communicates");
      r.topology.communication=r.topology.communication.filter(l=>l.from!==member.id || l.to!==peer.id);
      emit("topology.unlink",{from:member.id,to:peer.id});
    } else {
      if (edges.some(l=>l.from===target && l.to===source && l.type==="communicates")) fail("DUPLICATE_EDGE");
      edges.push({from:target,to:source,type:"communicates"});
      api.link(member.id,peer.id);
      x.inverse=x.effective;
    }
    return {from:target,to:source,linked:!x.undo};
  }
  const t=idle(r,target),job=find(r.hybrid.jobs,target);
  if (kind==="supplement") {
    const before=t.input;
    t.input=x.undo?work:text(before+"\n"+work,1600);
    job.work=t.assignment.instruction=t.input;
    t.assignment.version++;
    x.inverse={kind,target,work:before};
    return {taskId:t.id,before,after:t.input};
  }
  if (kind==="depend") {
    const upstream=tasks(r,source);
    if (upstream.length!==1 || ["failed","blocked"].includes(upstream[0].state)) fail("INVALID_DEPENDENCIES");
    const id=upstream[0].id,before=t.dependsOn;
    if (!x.undo && before.includes(id)) fail("DUPLICATE_EDGE");
    api.replan(t.id,x.undo?before.filter(k=>k!==id):[...before,id],x.reason);
    job.after=t.dependsOn.map(k=>find(r.graph.tasks,k).branch.role);
    x.inverse=x.effective;
    return {taskId:t.id,before,after:t.dependsOn};
  }
  fail("INVALID_CHANGE");
}

function createEvolution({context,scheduler,store,planner,runtime,checkpoint}) {
  const inFlight=new Set();
  function operate(r,emit,at,commands,op,q={},by="human") {
    const e=r.hybrid?.evolution;
    if (!e || TERMINAL.has(r.state) || r.durable.cancel) fail("EVOLUTION_DISABLED");
    const current=pending(e);
    const event=(state,x)=>emit("evolution."+state,{requestId:x.id,actor:x.by,liveVersion:e.version,
      ...(x.error?{error:x.error}:{})});
    if (op==="pause" || op==="resume") {
      e.paused=op==="pause";
      emit("evolution."+op,{actor:"human"});
      return;
    }
    if (op==="reject" || op==="interrupt") {
      if (!current || current.id!==q.id) fail("STALE_PROPOSAL");
      current.state=op==="reject"?"rejected":"interrupted";
      current.decisionAt=at;current.approver=by;
      if (op==="interrupt") {current.error="OUTCOME_UNKNOWN";e.unknown=true;}
      event(current.state,current);
      return current;
    }
    if (e.paused || r.durable.pause || r.durable.exit || r.state!=="running") fail("EVOLUTION_PAUSED");
    if (e.version!==q.version) fail("STALE_PROPOSAL");
    if (e.version>e.policy.revisions || e.failures>=2 || e.requests.length>=24 && !["accept","planned"].includes(op)) fail("EVOLUTION_LIMIT");
    const ctx=context(r),p=ctx.p;
    if (p.version!==e.projectVersion) fail("VERSION_CONFLICT");
    if (r.durable.frozenAt==null && at>=r.deadline) fail("RUN_TIMEOUT");
    if (op==="plan") {
      if (current) fail("PROPOSAL_PENDING");
      if (ctx.policy.totalCalls!=null && store.scheduling.spent(r.projectId)>=ctx.policy.totalCalls) fail("PROJECT_BUDGET");
      budget(e,1,q.tokens,q.tokens);
      e.plannerCalls=(e.plannerCalls||0)+1;
      e.spent.calls++;e.spent.cost+=q.tokens;e.spent.tokens+=q.tokens;
      const x={id:key(q.id),by:"planner",state:"planning",base:e.version,at,goal:text(q.goal,300),driver:q.driver,reserve:q.tokens};
      e.requests.push(x);event("planning",x);return x;
    }
    let x;
    if (op==="accept" || op==="planned") {
      if (!current || current.id!==q.id || current.base!==e.version || current.state!==(op==="accept"?"pending":"planning")) fail("STALE_PROPOSAL");
      x=current;
    } else {
      if (current && op!=="edit") fail("PROPOSAL_PENDING");
      if (op==="edit" && (current?.state!=="pending" || current.id!==q.id)) fail("STALE_PROPOSAL");
      const data=request(q.input);
      if (by!=="human" && e.requests.some(y=>y.reason===data.reason && ["rejected","failed"].includes(y.state))) fail("REPEATED_CAUSE");
      const hash=digest(data.change);
      if (e.requests.some(v=>v.hash===hash && v.state!=="superseded" && (data.change.kind!=="rollback" || v.base===e.version))) fail("DUPLICATE_PROPOSAL");
      if (current) {current.state="superseded";event("superseded",current);}
      x={id:randomUUID(),hash,by,at,base:e.version,state:"pending",...data,previous:current?.id};
      e.requests.push(x);
      event("requested",x);
    }
    try {
      if (op==="planned") {
        x.receipt=q.receipt;
        if (!q.error && q.receipt?.tokens==null) e.unknown=true;
        if (q.error) fail(q.error);
        Object.assign(x,request(q.input),{state:"pending"});
        x.hash=digest(x.change);
        if (e.requests.some(y=>y!==x && y.hash===x.hash)) fail("DUPLICATE_PROPOSAL");
      }
      x.tasks=x.affected.flatMap(id=>{
        const refs=tasks(r,id);
        if (!refs.length) fail("UNKNOWN_TASK");
        return refs.map(t=>t.id);
      });
      x.undo=x.change.kind==="rollback";
      x.effective=x.change;
      if (x.undo) {
        const last=e.requests.find(y=>y.applied===e.version);
        if (!last?.inverse || last.inverse.target!==x.change.target || last.undo) fail("NO_SAFE_ROLLBACK");
        x.effective=last.inverse;
      }
      const within=boundary(r,p,e,x.effective);
      if (x.effective.kind==="supplement" && !find(p.roles,x.effective.target).readOnly) fail("HANDOFF_REQUIRED");
      const auto=by!=="human" && e.policy.mode==="auto" && within && e.policy.auto.includes(x.change.kind)
        && (!x.undo || e.policy.auto.includes(x.effective.kind));
      // Stage the same Runtime commands on a copy. Only a complete migration
      // and its audit events can be committed in the enclosing SQLite transaction.
      const draft=structuredClone(r),events=[],out=(type,data)=>events.push([type,data]);
      const live=draft.hybrid.evolution;
      const change=live.requests.find(y=>y.id===x.id);
      const diff=localChange(draft,p,live,change,commands(draft,out),out,
        {...ctx,resources:scheduler.resources(p),total:store.scheduling.spent(r.projectId)});
      runtime.validateEvolution(draft);
      if (op!=="accept" && !auto) {
        x.diff=diff;x.within=within;event("pending",x);return x;
      }
      if (op==="accept" && digest(diff)!==digest(x.diff)) fail("STALE_DIFF");
      checkpoint?.("staged",x.id);
      Object.assign(change,{state:"applied",applied:++live.version,diff,approver:auto?"policy":"human",decisionAt:at});
      draft.hybrid.version++;
      Object.assign(r,draft);
      for (const [type,data] of events) emit(type,data);
      live.history.push(snapshot(r,at,change.reason));
      emit("evolution.applied",{requestId:x.id,liveVersion:live.version,actor:change.approver,base:x.base});
      return change;
    } catch(err) {
      x.state="failed";x.error=code(err);x.decisionAt=at;e.failures++;
      event("failed",x);
      return x;
    }
  }
  function collect(r,emit,at,commands) {
    const e=r.hybrid?.evolution;
    if (!e || r.durable.cancel || r.durable.pause || e.paused) return;
    for (const t of r.graph.tasks) {
      if (t.state!=="completed" || e.seen.includes(t.id) || !e.policy.proposers.includes(t.branch.executor)) continue;
      const body=t.harness?.rounds?.at(-1)?.assistantContent;
      if (!body) continue;
      let input;
      try {input=JSON.parse(body)?.evolution;} catch {continue;}
      if (!input) continue;
      e.seen.push(t.id);
      try {
        operate(r,emit,at,commands,"request",{input,version:e.version},t.agentId);
        if (r.hybrid.evolution!==e) return;
      } catch(err) {
        e.failures++;
        emit("evolution.denied",{taskId:t.id,agentId:t.agentId,error:code(err)});
      }
    }
  }
  function update(id,op,q) {
    return runtime.evolve(id,(r,emit,at,commands)=>operate(r,emit,at,commands,op,q,op==="planned"?"planner":"human"));
  }
  async function plan(p,id,q) {
    const keyId=key(q.id);
    if (inFlight.has(id) || store.get(id).hybrid.evolution.requests.some(x=>x.id===keyId)) fail("DUPLICATE_REQUEST");
    const tokens=integer(q.tokens,32000,4096);
    const driver=planner.subscription(p,q.driver);
    if (driver.provider==="antigravity" && q.restricted!==true) fail("RESTRICTED_REQUIRED");
    const x=update(id,"plan",{...q,driver,tokens});
    inFlight.add(id);
    let result;
    try {
      const r=store.get(id),e=r.hybrid.evolution;
      const summary={goal:r.objective,criteria:r.criteria,adjustment:x.goal,version:e.version,policy:e.policy,
        roles:projectView(r,p).roles.map(({id,name,layer,driver,model})=>({id,name,layer,driver,model})),
        remainingProjectCalls:p.resources?.totalCalls==null?null:Math.max(0,p.resources.totalCalls-store.scheduling.spent(r.projectId)),
        receipt:r.hybrid.receipt?.tasks.map(t=>t.task),
        locked:p.design?.locks,scope:p.design?.adaptScope,spent:e.spent,usage:r.usage,
        tasks:r.graph.tasks.map(t=>({id:t.id,role:t.branch.executor,name:t.name,state:t.state,blocked:t.failure || t.branch.reason,
          after:t.dependsOn,results:t.outputRefs,accepted:t.write?.state})),
        pools:[...scheduler.pools().values()].filter(v=>r.hybrid.jobs.some(j=>j.pool===v.pool)).map(({pool,remaining,reason})=>({pool,remaining,reason}))};
      const response=await planner.adjust(p,driver,summary,tokens,()=>{
        const run=store.get(id),state=run.hybrid.evolution;
        if (state.paused || run.durable.pause || run.durable.cancel || pending(state)?.id!==x.id) fail("STALE_REQUEST");
      });
      result={receipt:response.receipt,input:response.input};
    } catch(err) {result={error:code(err)};}
    finally {inFlight.delete(id);}
    try {return update(id,"planned",{id:x.id,version:x.base,...result});}
    catch(err) {
      if (pending(store.get(id).hybrid.evolution)?.id===x.id) update(id,"interrupt",{id:x.id});
      throw err;
    }
  }
  return {collect,update,plan,recover(id){
    const e=store.get(id).hybrid?.evolution;
    const x=e && pending(e);
    if (x?.state==="planning" && !inFlight.has(id)) {
      update(id,"interrupt",{id:x.id});return true;
    }
  }};
}
module.exports={policy,init,pending,binding,projectView,createEvolution};
