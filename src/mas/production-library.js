"use strict";

const {randomUUID}=require("node:crypto");
const {digest}=require("../agent-integration/dispatch-authorization");
const {fields,one,key,integer,list,flag}=require("./agent-spec");
const {fail,validateGraph,find}=require("./domain");
const architecture=require("./architecture");
const {compileTopology}=require("./hybrid-organization");
const {text,scopes,taskInstruction}=require("./design-contract");
const presets=require("./production-presets");
const layers=["L1","L2","L3"];
const messages=["result","task-request","information-request","task-response"];
const categories={role:"library",template:"organization-template"};
const strings=(items,max=8)=>list(items,s=>text(s,80),max);

function card(v) {
  const c={};
  for (const [k,n] of Object.entries({identity:90,description:200,method:420,input:120,output:120,acceptance:200,failure:140,escalation:100})) c[k]=text(v[k],n);
  c.layers=list(v.layers,x=>one(x,layers));
  c.skills=strings(v.skills);
  c.recommended=list(v.recommended,key,12);
  c.required=list(v.required,key,12);
  c.calls=integer(v.calls,64,1);c.cost=integer(v.cost,1000000,1);c.concurrency=integer(v.concurrency,8,1);
  c.managed=integer(v.managed,12);c.native=one(v.native,["block","provider","allow"]);
  c.messages=list(v.messages,x=>one(x,messages));
  fields(v,Object.keys(c));
  if (!c.layers.length || !c.skills.length) fail("INCOMPLETE_ROLE");
  return c;
}
function instructions(c) {
  return [c.method,"Input: "+c.input,"Output: "+c.output,"Failure: "+c.failure,"Escalate: "+c.escalation].join("\n");
}
function defaults(r) {
  return {...presets.roles.find(x=>x.id==="builtin-executor").card,identity:r.name,
    method:(r.responsibility || "Follow the project contract.").slice(0,420),
    description:(r.responsibility || r.name).slice(0,200),native:r.driver==="api"?"block":"provider"};
}
function roleSpec(r) {
  const c=r.card;
  if (!c) return {};
  if (!c.layers.includes(r.layer)) fail("LAYER_SCOPE");
  return {identity:c.identity,resourceBudget:{calls:c.calls,cost:c.cost,concurrency:c.concurrency},
    communicationPolicy:{send:c.messages,receive:c.messages},verificationPolicy:{criteria:[c.acceptance]},
    delegationPolicy:{allowNativeSubagents:r.driver==="api" || c.native==="block"?false:c.native==="allow"?true:null}};
}
function definition(r) {
  // Portable role content is an allow-list. Driver selection and local grants
  // belong to the importing user, never to the exported document.
  return {name:text(r.name,90),layer:one(r.layer,layers),responsibility:text(r.responsibility || r.name,300),card:card(r.card || defaults(r))};
}
function validateTemplate(v) {
  if (!Array.isArray(v.slots) || !v.slots.length || v.slots.length>12 || !Array.isArray(v.links) || v.links.length>264) fail("INVALID_TEMPLATE");
  const slots=v.slots.map(s=>{
    const slot={key:key(s.key),name:text(s.name,90),layer:one(s.layer,layers),work:text(s.work,300),
      after:list(s.after,key,12),reviewOf:list(s.reviewOf,key,12),owner:s.owner?key(s.owner):"",calls:integer(s.calls,4,1)};
    if (s.contract) {
      const labels=items=>list(items,x=>text(x,120),6);
      slot.contract={inputs:labels(s.contract.inputs),outputs:labels(s.contract.outputs),acceptance:text(s.contract.acceptance,200)};
      if (!slot.contract.inputs.length || !slot.contract.outputs.length) fail("TASK_CONTRACT");
    }
    if (s.definition && s.ref) fail("INVALID_TEMPLATE");
    if (s.definition) slot.definition=definition(s.definition);
    if (s.ref) {slot.ref=key(s.ref);slot.version=integer(s.version,1e9,1);}
    if (!slot.ref && !slot.definition) fail("UNKNOWN_ROLE");
    if (slot.reviewOf.some(k=>!slot.after.includes(k))) fail("AUDIT_DEPENDENCY");
    return slot;
  });
  const links=v.links.map(l=>({type:one(l.type,["communicates","delegates"]),from:key(l.from),to:key(l.to)}));
  const bindings=slots.map(s=>({key:s.key,specId:s.key,version:1}));
  architecture.template({id:"library",bindings,edges:links});
  validateGraph(slots.map(s=>({id:s.key,dependsOn:s.after})));
  validateGraph(slots.map(s=>({id:s.key,dependsOn:s.owner?[s.owner]:[]})));
  if (new Set(slots.map(x=>x.name)).size!==slots.length) fail("DUPLICATE_ROLE");
  list(text(v.criteria,964).split(/\r?\n/),line=>text(line,240),4);
  if (v.rounds && !links.some(l=>l.type==="communicates")) fail("DISCUSSION_ROUTE");
  return {name:text(v.name,90),title:text(v.title||v.name,90),fit:text(v.fit,240),avoid:text(v.avoid,240),
    criteria:text(v.criteria,964),supervision:text(v.supervision,240),reworkLimit:integer(v.reworkLimit??0,2),concurrency:integer(v.concurrency,3,1),
    rounds:integer(v.rounds,3),adaptable:list(v.adaptable,k=>one(k,scopes)),slots,links};
}
function makeLibrary({store,space,normalize,compile,scheduler,profiles,catalog,model,toolRegistry}) {
  const built=kind=>kind==="role"?presets.roles:presets.templates;
  function lookup(kind,id,version) {
    one(kind,Object.keys(categories));key(id);
    const item=built(kind).find(v=>v.id===id) || store.lookup(space,categories[kind],id,version);
    if (!item || version!=null && version!==item.version) fail("UNKNOWN_DEFINITION");
    return item;
  }
  const all=kind=>[...built(kind),...store.list(space,categories[kind])];
  const resolve=s=>s.definition || lookup("role",s.ref,s.version);
  function clean(v,id) {
    const r=normalize({...v,...definition(v),files:[],origins:[],sourceWrite:false,proposePatch:false},id);
    if (r.driver==="api" && !r.profileId && (r.model || r.effort)) fail("PROFILE_REQUIRED");
    compile({allowed:[],defaults:[]},r);
    return r;
  }
  function packageFor(kind,v) {
    if (kind==="role") return definition(v);
    const template=validateTemplate(v);
    template.slots=template.slots.map(s=>{
      const {ref,version,...item}=s;
      return {...item,definition:definition(resolve(s))};
    });
    return template;
  }
  function fromProject(p) {
    p=baseGraph(p);
    if (!p.roles.length) fail("EMPTY_PLAN");
    const names=new Map(p.roles.map((r,i)=>[r.id,"slot"+i]));
    const id=k=>names.get(k) ?? fail("UNKNOWN_ROLE");
    return validateTemplate({name:p.name,fit:"Project workflow",avoid:"Requires new project permissions",
      reworkLimit:p.design?.analysis?.reworkLimit||0,criteria:p.design?.criteria?.join("\n") || "Check each deliverable against the new goal.",
      supervision:p.design?.supervision || "Review results before delivery.",rounds:p.design?.analysis?.discussionRounds||0,
      concurrency:p.production?.concurrency || p.resources?.concurrency || 3,adaptable:[],
      links:[...p.edges,...(p.design?.delegations||[])].map(l=>({type:l.type,from:id(l.from),to:id(l.to)})),
      slots:p.roles.map(r=>{
        const j=p.design?.jobs.find(x=>x.role===r.id);
        return {key:id(r.id),name:r.name,layer:r.layer,definition:definition(r),work:j?.work || r.responsibility || r.name,
          contract:j?.contract,owner:j?.parent?id(j.parent):"",after:(j?.after||[]).map(id),reviewOf:(j?.task?.reviewOf||[]).map(id),calls:j?.calls||1};
      })});
  }
  function command(op,q,p) {
    const kind=one(q.kind,Object.keys(categories)),category=categories[kind];
    if (op==="library-capture") return fromProject(p);
    if (op==="library-read") return lookup(kind,q.item,q.revision);
    if (op==="library-export") {
      const item=lookup(kind,q.item,q.revision);
      const doc={schema:"character.library.v1",kind,value:packageFor(kind,item)};
      const body=JSON.stringify(doc);
      if (architecture.redact(body)!==body || Buffer.byteLength(body)>131072) fail("UNSAFE_EXPORT");
      return doc;
    }
    if (op==="library-import") {
      const doc=q.document;
      if (doc.schema!=="character.library.v1" || doc.kind!==kind || Buffer.byteLength(JSON.stringify(doc))>131072) fail("INVALID_CONTRACT");
      if (kind==="template" && doc.value.slots.some(s=>s.ref || !s.definition)) fail("IMPORT_SCOPE");
      const v=packageFor(kind,doc.value);
      if (kind==="role") return {...v,driver:"api",readOnly:true,inherit:false,allow:[],toolBudget:0};
      return v;
    }
    const id=q.item?key(q.item):randomUUID(),expected=integer(q.expected??0,1e9);
    if (q.confirm!==true || q.item && !expected || built(kind).some(v=>v.id===id)) fail("LIBRARY_SCOPE");
    if (op==="library-delete") return store.save(space,category,id,expected,null);
    if (op!=="library-save") fail("INVALID_CONTROL");
    const item=kind==="role"?clean(q.value,id):validateTemplate(q.value);
    // Local library preferences stay outside the portable export allow-list.
    if(kind==="role" && q.value.roleDefaults){
      const {ai,read,spend}=q.value.roleDefaults;
      item.roleDefaults={ai:one(ai,["auto","api","codex","antigravity"]),read:flag(read),
        ...(spend!=null?{spend:flag(spend)}:{})};
    }
    if (kind==="template") for (const slot of item.slots) {
      const r=resolve(slot);
      if (r.card && !r.card.layers.includes(slot.layer)) fail("LAYER_SCOPE");
      if (slot.calls>(r.card?.calls??64) || item.slots.filter(s=>s.owner===slot.key).length>(r.card?.managed??0)) fail("ROLE_BUDGET");
      if (slot.reviewOf.length && r.readOnly===false) fail("AUDIT_PERMISSION");
      if (r.card && !r.card.messages.includes("result") && item.links.some(l=>
        l.type==="communicates" && (l.from===slot.key || l.to===slot.key))) fail("COMMUNICATION_DENIED");
    }
    return store.save(space,category,id,expected,{...item,id,version:expected+1});
  }

  function select(p,role,choice) {
    if (!choice && role.driver!=="api") return role;
    let available=profiles().filter(x=>x.hasKey!==false);
    if (choice==="match") {
      const pools=scheduler.pools();
      const verified=new Set();
      available=available.filter(m=>{
        const [r]=scheduler.resources({...p,roles:[{...role,driver:"api",profileId:m.profileId,model:m.model,effort:null}]});
        const status=pools.get(r.pool);
        if (status?.source==="observed" && status.remaining>0) verified.add(m);
        return !r.issue && !status?.reason && status?.remaining!==0 && (!(role.card?.required.length || r.tools.length) || r.supportsTools);
      }).sort((a,b)=>Number(verified.has(b))-Number(verified.has(a)));
    }
    let profile=choice==="match"?available[0]:available.find(m=>m.profileId===choice);
    if (!choice) {
      let projectDefault=p.defaultProfile;
      if (!projectDefault) try {projectDefault=catalog().defaultSelection?.profileId;} catch {}
      profile=available.find(m=>m.profileId===(role.profileId || projectDefault));
    }
    if (!profile && (choice || role.profileId || p.defaultProfile)) fail("PROFILE_REQUIRED");
    return profile?{...role,driver:"api",provider:"configured-api",profileId:profile.profileId,model:profile.model,
      effort:profile.profileId===role.profileId?role.effort:null}:role;
  }

  function instantiate(p,change,{draft=false}={}) {
    const saved=lookup("template",change.source,change.revision);
    const v=validateTemplate(saved);
    const goal=draft && !change.goal ? "" : text(change.goal,600);
    const ids=new Map(v.slots.map(s=>[s.key,"t-"+digest([p.id,p.version,s.key]).slice(0,24)]));
    const id=k=>ids.get(k) ?? fail("UNKNOWN_ROLE");
    const sources={};
    const roles=v.slots.map(s=>{
      const r=resolve(s);
      if (s.ref) sources[id(s.key)]={id:s.ref,version:s.version};
      const selection=change.bindings?.[s.key] || change.profile;
      const initial={...r,driver:r.driver || "api",name:s.name,layer:s.layer,
        inherit:r.inherit??false,files:[],origins:[],sourceWrite:false,proposePatch:false};
      const value=draft ? initial : select(p,initial,selection);
      return normalize(value,id(s.key));
    });
    const edges=v.links.map(l=>({type:l.type,from:id(l.from),to:id(l.to)}));
    const adapt=change.adapt===true?v.adaptable:[];
    const jobs=v.slots.map((s,i)=>{
      const c=roles[i].card || defaults(roles[i]);
      const task={role:id(s.key),work:s.work,inputs:[c.input],outputs:[c.output],acceptance:c.acceptance,...s.contract,
        reviewOf:s.reviewOf.map(id),calls:s.calls,libraryId:s.ref||"",reason:v.fit.slice(0,200)};
      const job={role:task.role,parent:s.owner?id(s.owner):null,after:s.after.map(id),work:s.work,calls:s.calls,task,
        contract:{inputs:task.inputs,outputs:task.outputs,acceptance:task.acceptance,
          reviewOf:task.reviewOf.map(k=>find(roles,k).name),protocol:v.supervision}};
      if (s.calls>c.calls || roles[i].driver!=="api" && s.calls>1 || task.reviewOf.length && !roles[i].readOnly) fail("INVALID_TASK_POLICY");
      taskInstruction(job,s.work);
      return job;
    });
    const design={schemaVersion:2,requestId:null,goal,constraints:"",criteria:list(v.criteria.split(/\r?\n/),line=>text(line,240),4),supervision:v.supervision,
      rationale:v.fit,risks:[v.avoid],jobs,delegations:edges.filter(x=>x.type==="delegates"),
      locks:adapt.length?[]:roles.map(r=>r.id),adaptScope:adapt,
      analysis:{discussionRounds:v.rounds,independentAudit:jobs.some(j=>j.task.reviewOf.length),protocol:v.supervision,
        reworkLimit:v.reworkLimit,onFailure:"Stop on missing evidence",deliverables:jobs.at(-1).task.outputs}};
    const next={...p,goal,version:p.version+1,mode:"template",blueprint:saved.id,sources,roles,design,
      production:{id:saved.id,version:saved.version,scope:adapt,concurrency:v.concurrency},edges:edges.filter(x=>x.type==="communicates")};
    delete next.evolution;delete next.evolutionPins;
    next.resources=scheduler.policy(next,{apiCalls:p.resources?.apiCalls??18,totalCalls:p.resources?.totalCalls,
      concurrency:p.resources?.concurrency??3});
    if (!draft && jobs.reduce((n,j,i)=>n+(roles[i].driver==="api"?j.calls:0),0)>next.resources.apiCalls) fail("PROJECT_BUDGET");
    const specs=new Map(roles.map(r=>[r.id,compile(next,r)]));
    const topology=compileTopology(next,jobs.map((j,i)=>({...j,id:j.role,external:roles[i].driver!=="api"})),specs);
    const plan=architecture.template({id:"production",bindings:roles.map(r=>({key:r.id,specId:r.id,version:1})),edges:topology});
    for (const binding of plan.bindings) binding.spec=specs.get(binding.key);
    const problems=architecture.issues(plan,toolRegistry,d=>({modelCapabilities:model.capabilitiesFor(d)}));
    if (problems.length) fail(problems[0].code);
    return next;
  }
  // Standbys belong to a project binding, never the portable task graph.
  // Route clones let the existing Handoff governor verify communication parity.
  function baseGraph(p) {
    const spare=new Set(Object.keys(p.production?.reserves || {}));
    return {...p,roles:p.roles.filter(r=>!spare.has(r.id)),edges:p.edges.filter(e=>!spare.has(e.from) && !spare.has(e.to))};
  }
  function reserves(p,bindings) {
    if (!p.production || p.evolution?.mode && p.evolution.mode!=="off") fail("TEMPLATE_SCOPE");
    const next=baseGraph(p),targets={},extra=[];
    const routes=next.edges.slice();
    for (const [source,profile] of Object.entries(bindings)) {
      const role=find(next.roles,key(source));
      if (!profile || profile==="match" || role.driver!=="api" || !role.readOnly || role.profileId===profile ||
          p.design.jobs.some(j=>j.parent===source || j.role===source && j.parent)) fail("TEMPLATE_SCOPE");
      const id="spare-"+digest([p.id,p.version,source]).slice(0,24);
      targets[id]=source;
      const spare=normalize(select(p,{...role,name:role.name.slice(0,72)+" · standby"},profile),id);
      compile(next,spare);
      extra.push(spare);
      for (const e of routes) {
        if (e.from!==source && e.to!==source) continue;
        next.edges.push({...e,from:e.from===source?id:e.from,to:e.to===source?id:e.to});
      }
    }
    next.roles.push(...extra);
    if (next.roles.length>12 || new Set(next.roles.map(x=>x.name)).size!==next.roles.length) fail("INVALID_ROLE");
    next.production={...p.production,reserves:targets};
    next.version++;
    next.resources=scheduler.policy(next,{...p.resources,successors:Object.keys(targets),alternatives:[],preferred:"",
      paidFallback:false,takeover:"off",auto:false});
    return next;
  }
  function readiness(p) {
    const available=profiles();
    const pools=scheduler.pools();
    return scheduler.resources(p).map((res,i)=>{
      const r=p.roles[i],pool=pools.get(res.pool);
      const missing=(r.card?.required||[]).filter(id=>!res.tools.includes(id) || !r.toolBudget || !p.toolBudget);
      const issue=missing.length?"TOOL_REQUIRED":res.issue || (res.billing==="api"?
        !res.profileId || !available.some(m=>m.profileId===res.profileId && m.hasKey!==false)?"PROFILE_REQUIRED":
          res.tools.length && !res.supportsTools?"CAPABILITY_MISMATCH":null:
        !p.root || !r.files.length?"FILE_SCOPE":null);
      return {id:r.id,name:r.name,model:res.model,issue,missing,pool:res.pool,source:pool?.source||"unknown",quota:pool?.remaining??null,wait:pool?.reason || null};
    });
  }
  return {lookup,command,all,instantiate,readiness,select,reserves};
}
module.exports={makeLibrary,card,roleSpec,instructions,defaults};
