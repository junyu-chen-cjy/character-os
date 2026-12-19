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
const schema = object({
  roles:array(object({id:str,name:str,layer:str,responsibility:str,binding:str,tools:array(str),
    owner:str,after:array(str)})),
  links:array(object({from:str,to:str,type:str})),
  concurrency:{type:"integer"}, criteria:array(str), supervision:str, rationale:str, risks:array(str)
});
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
function validate(p,request,result,{normalize,compile,toolAccess,scheduler,toolRegistry,model,store}) {
  exact(result,schema);
  const {base,config,bindings}=request;
  const editable = category=>config.scope.includes(category);
  const locked = id=>config.locked.includes(id);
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
    const target=bindings.find(b=>b.id===binding) ?? fail("MODEL_UNAVAILABLE");
    const tools=list(item.tools), after=list(item.after,key,12);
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
    const role=normalize({...existing, ...(binding===id && existing ? {} : target.driver),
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
  return {next,diff};
}
module.exports={schema,scopes,describe,validate,text};
