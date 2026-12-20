"use strict";

// A design can name capabilities, never supply a Driver spec, a file grant,
// credentials, an execution command or a replacement project policy.
const {fields, key, list, safe, one, integer} = require("./agent-spec");
const {validateGraph, fail} = require("./domain");
const {template, issues, redact} = require("./architecture");
const {compileTopology}=require("./hybrid-organization");
const {digest} = require("../agent-integration/dispatch-authorization");

const str = {type:"string"};
const array = items => ({type:"array", items});
const object = properties => ({type:"object", properties, required:Object.keys(properties), additionalProperties:false});
const legacy = object({
  roles:array(object({id:str,name:str,layer:str,responsibility:str,binding:str,tools:array(str),
    owner:str,after:array(str)})),
  links:array(object({from:str,to:str,type:str})),
  concurrency:{type:"integer"}, criteria:array(str), supervision:str, rationale:str, risks:array(str)
});
const number={type:"integer"};
const analysisSchema=object({
  complexity:{type:"string",enum:["small","moderate","complex"]},scale:str,skills:array(str),
  deliverables:array(str),resources:array(str),independentAudit:{type:"boolean"},
  discussionRounds:number,protocol:str,reworkLimit:number,onFailure:str,conflicts:array(str),alternatives:array(str)
});
const taskSchema=object({role:str,work:str,inputs:array(str),outputs:array(str),acceptance:str,
  reviewOf:array(str),calls:number,libraryId:str,reason:str});
const schema=object({...legacy.properties,analysis:analysisSchema,tasks:array(taskSchema)});
const scopes = ["roles","duties","layers","models","tools","links","ownership","dependencies","strategy"];
const equal = (a,b) => digest(a)===digest(b);
const text = (s,n) => {
  if (redact(safe(s,n))!==s) fail("SECRET_IN_CONFIGURATION");
  return s;
};
function exact(input,shape) {
  fields(input,shape.required);
  if (shape.required.some(k=>!Object.hasOwn(input,k))) fail("INVALID_CONTRACT");
}
function describe(p, tools) {
  return {
    analysis:p.design?.analysis || null,
    tasks:p.design?.jobs.filter(j=>j.task).map(j=>j.task) || [],
    roles:p.roles.map(r=>{
      const job=p.design?.jobs.find(j=>j.role===r.id);
      return {id:r.id,name:r.name,layer:r.layer,responsibility:r.responsibility,binding:r.id,
        tools:tools(p,r).tools,owner:job?.parent || "",after:job?.after || []};
    }),
    links:[...p.edges,...(p.design?.delegations || [])],
    concurrency:p.resources?.concurrency ?? 3,
    criteria:p.design?.criteria || [], supervision:p.design?.supervision || ""
  };
}
function validate(p,request,result,{normalize,compile,toolAccess,scheduler,toolRegistry,model,store,definitions}) {
  const adaptive=request.schemaVersion===2;
  exact(result,adaptive?schema:legacy);
  if (adaptive) {
    const analysis=validateAnalysis(result.analysis);
    if (analysis.conflicts.length) {
      if (!analysis.alternatives.length) fail("MISSING_ALTERNATIVES");
      const error=request.mode==="template"?"TEMPLATE_CONFLICT":"GOAL_CONFLICT";
      throw Object.assign(Error(error),{code:error,conflict:{issues:analysis.conflicts,alternatives:analysis.alternatives}});
    }
  }
  const {base,config,bindings}=request;
  const editable = category=>config.scope.includes(category) && (!p.production || p.production.scope.includes(category));
  const locked = id=>config.locked.includes(id) || p.production && p.design.locks.includes(id);
  const requireChange=(category,id)=>{
    if (!editable(category) || locked(id)) fail("LOCKED_"+category.toUpperCase());
  };
  if (!Array.isArray(result.roles) || !result.roles.length || result.roles.length>12 ||
      !Array.isArray(result.links) || result.links.length>264) fail("INVALID_ORGANIZATION");
  const seen=new Set(), ids=new Map(), roles=[], jobs=[], diff=[];
  const original=new Map(base.roles.map(r=>[r.id,r]));
  for (const r of result.roles) {
    exact(r,schema.properties.roles.items);
    const id=key(r.id);
    if (seen.has(id)) fail("DUPLICATE_ROLE");
    seen.add(id);
    ids.set(id,original.has(id)?id:"d-"+digest([p.id,request.id,id]).slice(0,24));
  }
  const resolve=id=>ids.get(key(id)) ?? fail("UNKNOWN_REFERENCE");
  for (const old of base.roles) if (!seen.has(old.id)) {
    requireChange("roles",old.id);
    if (old.owner) {requireChange("ownership",old.id);requireChange("ownership",old.owner);}
    if (old.after.length) requireChange("dependencies",old.id);
    if ([...(p.resources?.successors || []),...(p.resources?.alternatives || [])].includes(old.id)) fail("RESOURCE_IN_USE");
    diff.push({field:"role",before:old,after:null});
  }
  for (const item of result.roles) {
    const {id,owner,binding}=item, old=original.get(id), existing=p.roles.find(r=>r.id===id);
    if (adaptive && !item.responsibility?.trim()) fail("MISSING_DUTY");
    const target=bindings.find(b=>b.id===binding) ?? fail("MODEL_UNAVAILABLE");
    const tools=list(item.tools), after=list(item.after,key,12);
    if (adaptive && target.unavailable) fail("MODEL_UNAVAILABLE");
    if (adaptive && tools.some(t=>request.tools.find(x=>x.id===t)?.available!==true)) fail("PERMISSION_SCOPE");
    if (tools.length!==item.tools.length || after.length!==item.after.length) fail("INVALID_LIST");
    if (!old) {
      requireChange("roles",id);
      if (owner!=="") requireChange("ownership",id);
      if (after.length) requireChange("dependencies",id);
      if (tools.length) requireChange("tools",id);
      diff.push({field:"role",before:null,after:item});
    } else {
      for (const [field,category] of Object.entries({name:"duties",responsibility:"duties",layer:"layers",binding:"models",
        tools:"tools",owner:"ownership",after:"dependencies"})) {
        if (equal(old[field],item[field])) continue;
        requireChange(category,id);
        if (field==="owner" && [old.owner,owner].some(locked)) fail("LOCKED_OWNERSHIP");
        diff.push({id,field,before:old[field],after:item[field]});
      }
    }
    if (!old && locked(owner)) fail("LOCKED_OWNERSHIP");
    if ((!existing || binding!==id) && !target.selectable) fail("MODEL_SCOPE");
    if (existing && binding!==id && (!existing.readOnly || existing.sourceWrite || existing.proposePatch ||
      existing.files.length || existing.origins.length || existing.skills.length || existing.groups.length)) fail("PERMISSION_SCOPE");
    const changeTools=!old || !equal(old.tools,tools);
    if (changeTools && tools.some(t=>!config.tools.includes(t))) fail("PERMISSION_SCOPE");
    if (changeTools && existing && (existing.groups.length || existing.skills.length)) fail("PERMISSION_SCOPE");
    const ref=adaptive && Array.isArray(result.tasks) && result.tasks.find(t=>t?.role===id)?.libraryId;
    const permitted=ref && request.library.find(x=>x.id===ref);
    const source=permitted && definitions?.lookup("role",ref,permitted.version);
    if (source?.card && source.card.required.some(k=>!tools.includes(k))) fail("TOOL_REQUIRED");
    const role=normalize({...(!existing && source?.card?{card:source.card}:{}),...existing, ...(binding===id && existing ? {} : target.driver),
      ...(!existing?{inherit:false,readOnly:target.driver.provider!=="antigravity",toolBudget:Math.min(p.toolBudget,6)}:{}),
      ...(changeTools?{inherit:false,allow:tools}:{}),
      name:text(item.name,90),responsibility:item.responsibility==="" && old? "":text(item.responsibility,300),
      layer:one(item.layer,["L1","L2","L3"])},resolve(id));
    if (roles.some(r=>r.name===role.name)) fail("DUPLICATE_ROLE");
    if (!equal(toolAccess(p,role).tools.slice().sort(),tools.slice().sort())) fail("PERMISSION_SCOPE");
    if (tools.length && (!role.toolBudget || !p.toolBudget)) fail("TOOL_BUDGET");
    roles.push(role);
    jobs.push({role:role.id,parent:owner===""?null:resolve(owner),after:after.map(resolve)});
  }
  validateGraph(jobs.map(j=>({id:j.role,dependsOn:j.after})));
  const edges=[],delegations=[];
  for (const link of result.links) {
    exact(link,schema.properties.links.items);
    const type=one(link.type,["communicates","delegates"]);
    const edge={from:resolve(link.from),to:resolve(link.to),type};
    (type==="communicates"?edges:delegations).push(edge);
  }
  for (const [a,b,added] of [[base.links,result.links,false],[result.links,base.links,true]]) {
    for (const link of a) if (!b.some(e=>equal(e,link))) {
      requireChange("links",link.from);
      requireChange("links",link.to);
      diff.push({field:"link",before:added?null:link,after:added?link:null});
    }
  }
  // Validate user-supplied routes before deduplicating the implicit owner routes.
  const bindingsSpec=roles.map(r=>({key:r.id,specId:r.id,version:1}));
  template({id:"proposal",bindings:bindingsSpec,edges:[...edges,...delegations]});
  const concurrency=integer(result.concurrency,base.concurrency,1);
  const criteria=list(result.criteria,v=>text(v,240),4);
  if (!criteria.length) fail("ACCEPTANCE_REQUIRED");
  const supervision=text(result.supervision,300);
  for (const [field,after] of Object.entries({concurrency,criteria,supervision})) {
    if (equal(base[field],after)) continue;
    if (base[field]?.length || field==="concurrency") requireChange("strategy");
    diff.push({field,before:base[field],after});
  }
  const design={schemaVersion:1,requestId:request.id,goal:request.goal,constraints:request.constraints,
    locks:[...new Set([...(p.design?.locks || []),...config.locked])],
    adaptScope:request.mode==="template"?config.scope:undefined,
    criteria,supervision,jobs,delegations,rationale:text(result.rationale,500),risks:list(result.risks,s=>text(s,240),8)};
  const next={...p,version:p.version+1,goal:request.goal,mode:request.mode,roles,edges,design,
    sources:Object.fromEntries(Object.entries(p.sources || {}).filter(([id])=>seen.has(id)))};
  if (base.concurrency!==concurrency) next.resources={...(p.resources || scheduler.policy(next,{})),concurrency};
  const specs=new Map(roles.map(r=>[r.id,compile(next,r)]));
  const topology=compileTopology(next,jobs.map(j=>({...j,id:j.role,external:specs.get(j.role).driver.kind!=="api"})),specs);
  const plan=template({id:"proposal",bindings:bindingsSpec,edges:topology});
  for (const b of plan.bindings) b.spec=specs.get(b.key);
  const problems=issues(plan,toolRegistry,d=>({modelCapabilities:model.capabilitiesFor(d)}),{modelService:model});
  if (problems.length) fail(problems[0].code);
  const resources=scheduler.resources(next);
  for (const r of resources) {
    if (r.issue || !r.pin) fail(r.issue || "PROFILE_CHANGED");
    if (r.tools.length && !r.supportsTools) fail("CAPABILITY_MISMATCH");
    const binding=bindings.find(b=>b.id===result.roles[roles.findIndex(x=>x.id===r.id)].binding);
    if (binding.pin!==r.pin || (p.resources?.pins?.[r.id] && p.resources.pins[r.id]!==r.pin)) fail("PROFILE_CHANGED");
  }
  const apiCount=resources.filter(r=>r.billing==="api").length;
  if (apiCount>(p.resources?.apiCalls ?? 6) || (apiCount && p.resources?.totalCalls!=null &&
      apiCount+store.scheduling.spent(p.root || p.id)>p.resources.totalCalls)) fail("PROJECT_BUDGET");
  if (!adaptive) return {next,diff};
  const quality=compileTasks({p,next,request,result,diff,resolve,resources,requireChange,store});
  return {next,diff,...quality};
}

function phrases(items,max=8) {
  const unique=list(items,s=>text(s,120),max);
  if (unique.length!==items.length) fail("DUPLICATE_ITEM");
  return unique;
}
function validateAnalysis(a) {
  exact(a,analysisSchema);
  one(a.complexity,analysisSchema.properties.complexity.enum);
  text(a.scale,200);
  phrases(a.skills);phrases(a.resources);phrases(a.deliverables,12);
  phrases(a.conflicts,4);phrases(a.alternatives,4);
  one(a.independentAudit,[true,false]);
  integer(a.discussionRounds,3);integer(a.reworkLimit,2);
  text(a.protocol,240);text(a.onFailure,240);
  if (!a.conflicts.length && (!a.skills.length || !a.deliverables.length)) fail("INCOMPLETE_GOAL");
  return a;
}

// Task fields are data. Never spread a model job into Runtime: audit, write,
// continuation, tool arguments and workspace paths are separate host authorities.
function compileTasks({p,next,request,result,diff,resolve,resources,requireChange,store}) {
  const {analysis:a,tasks}=result, {design,roles}=next;
  if (!Array.isArray(tasks) || tasks.length!==roles.length) fail("TASK_COVERAGE");
  const warnings=[], allocations=[], delivered=new Set(), duties=new Set();
  const warn=(code,role)=>warnings.push({code,...(role?{role}:{})});
  let apiCalls=0, audits=0;
  for (const t of tasks) {
    exact(t,taskSchema);
    const id=resolve(t.role),job=design.jobs.find(j=>j.role===id);
    if (job.task) fail("TASK_COVERAGE");
    const role=roles.find(r=>r.id===id), resource=resources.find(r=>r.id===id);
    const old=request.base.tasks.find(x=>x.role===t.role);
    const binding=request.bindings.find(b=>b.id===result.roles.find(r=>r.id===t.role).binding);
    const prior=request.base.roles.find(r=>r.id===t.role);
    if (!old && prior && prior.responsibility!==t.work) requireChange("duties",t.role);
    if (old) {
      for (const k of ["work","inputs","outputs","acceptance","reviewOf","calls","libraryId"]) {
        if (equal(old[k],t[k])) continue;
        requireChange(k==="reviewOf"?"dependencies":k==="calls" || k==="acceptance"?"strategy":"duties",t.role);
      }
    }
    text(t.work,300);text(t.acceptance,200);text(t.reason,200);
    const outputs=phrases(t.outputs,6), inputs=phrases(t.inputs,6);
    if (!outputs.length || !inputs.length) fail("TASK_CONTRACT");
    for (const o of outputs) delivered.add(o);
    const reviewOf=list(t.reviewOf,key,12).map(resolve);
    if (reviewOf.length!==t.reviewOf.length || reviewOf.some(peer=>!job.after.includes(peer) || peer===id)) fail("AUDIT_DEPENDENCY");
    if (reviewOf.length) {
      audits++;
      if (!role.readOnly || role.sourceWrite || role.proposePatch) fail("AUDIT_PERMISSION");
      if (reviewOf.some(peer=>design.jobs.find(j=>j.role===peer).parent===id || job.parent===peer)) warn("REVIEW_REPORTING_LINE",t.role);
    }
    if (old?.libraryId && t.libraryId==="") delete next.sources[id];
    if (t.libraryId!=="" && t.libraryId!==old?.libraryId) {
      const source=request.library.find(r=>r.id===key(t.libraryId));
      if (!source || (old?.libraryId!==t.libraryId && p.roles.some(r=>r.id===id) && p.sources?.[id]?.id!==source.id)) fail("LIBRARY_SCOPE");
      next.sources[id]={id:source.id,version:source.version};
    }
    const calls=integer(t.calls,resource.billing==="api"?4:1,1);
    if (resource.billing==="api") apiCalls+=calls;
    if (binding.status?.reason || binding.status?.slots===0) warn("RESOURCE_WAIT",t.role);
    if (!binding.status?.source || binding.status.source==="unknown") warn("UNKNOWN_QUOTA",t.role);
    if (resource.billing==="api" && binding.cost==null) warn("UNKNOWN_PRICE",t.role);
    if (resource.billing!=="api" && (!p.root || !role.files.length)) warn("NEEDS_FILE_SCOPE",t.role);
    if (resource.tools.length && calls<2) warn("NO_TOOL_FOLLOWUP",t.role);
    const duty=role.responsibility.toLowerCase().replace(/\s+/g,"");
    if (duties.has(duty)) warn("SIMILAR_DUTIES",t.role);
    duties.add(duty);
    job.task={...t,role:id,reviewOf};
    job.work=t.work;
    job.calls=calls;
    job.contract={inputs,outputs,acceptance:t.acceptance,reviewOf:reviewOf.map(k=>roles.find(r=>r.id===k).name)};
    if (roles.length>1) job.contract.protocol=a.protocol;
    taskInstruction(job,t.work);
    if (resource.billing!=="api" && role.files.length===1) job.file=role.files[0];
    if (!equal(old || null,t)) diff.push({field:"task",id:t.role,before:old || null,after:t,reason:t.reason});
    allocations.push({role:t.role,driver:role.driver,provider:resource.provider,model:resource.model,effort:resource.effort,
      calls,pool:resource.pool,tools:resource.tools,workspace:role.readOnly?"read-only":"restricted",
      files:role.files.length,cost:binding.cost??null,availability:binding.status});
  }
  if (a.deliverables.some(o=>!delivered.has(o))) fail("UNCOVERED_DELIVERABLE");
  if (a.independentAudit && !audits) fail("MISSING_AUDIT");
  for (const job of design.jobs) {
    const upstream=job.after.flatMap(k=>design.jobs.find(j=>j.role===k).contract.outputs);
    if (upstream.length && !job.contract.inputs.some(v=>upstream.includes(v))) {
      warn("CHECK_INPUTS",result.roles.find(r=>resolve(r.id)===job.role).id);
    }
  }
  if (a.discussionRounds && !next.edges.length) fail("DISCUSSION_ROUTE");
  for (const k of ["independentAudit","discussionRounds","protocol","reworkLimit","onFailure","deliverables"]) {
    const before=p.design?.analysis?.[k] ?? null;
    if (equal(before,a[k])) continue;
    if (before!==null) requireChange("strategy");
    diff.push({field:k,before,after:a[k]});
  }
  if (apiCalls>(p.resources?.apiCalls??6) || (apiCalls && p.resources?.totalCalls!=null &&
      apiCalls+store.scheduling.spent(p.root || p.id)>p.resources.totalCalls)) fail("PROJECT_BUDGET");
  const completed=new Set(),waves=[];
  while (completed.size<roles.length) {
    const ready=design.jobs.filter(j=>!completed.has(j.role) && j.after.every(k=>completed.has(k)));
    if (!ready.length) fail("DEPENDENCY_CYCLE");
    waves.push(ready.map(j=>j.role));
    ready.forEach(j=>completed.add(j.role));
  }
  const width=Math.max(...waves.map(w=>w.length));
  if (a.complexity==="small" && roles.length>2) warn("OVERSIZED");
  if (a.complexity==="complex" && !audits) warn("CONSIDER_AUDIT");
  if (result.concurrency>width) warn("EXCESS_CONCURRENCY");
  if (width>1 && result.concurrency===1) warn("SERIAL_BOTTLENECK");
  if (a.discussionRounds || a.reworkLimit) warn("REVIEW_POLICY_ONLY");
  design.schemaVersion=2;
  design.analysis=a;
  design.waves=waves;
  design.allocations=allocations.map(x=>({...x,role:resolve(x.role)}));
  const reasons=new Map(tasks.map(t=>[t.role,t.reason]));
  for (const change of diff) change.reason??=reasons.get(change.id || change.after?.id) || design.rationale;
  return {warnings,allocations,waves:waves.map(w=>w.map(id=>result.roles.find(r=>resolve(r.id)===id).id))};
}

function taskInstruction(job,work) {
  if (!job?.contract) return work;
  const message=work+"\nTask contract: "+JSON.stringify(job.contract);
  if (message.length>1600) fail("TASK_CONTRACT");
  return message;
}
module.exports={schema,scopes,describe,validate,text,taskInstruction};
