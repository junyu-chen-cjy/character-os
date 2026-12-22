"use strict";

// Translate the five user decisions into the existing, versioned Studio contract.
// No runtime, credentials or persistent storage of its own.
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { fail, find, validateGraph } = require("./domain");
const { safe, one, flag, integer } = require("./agent-spec");
const { defaults } = require("./production-library");
const { validateWorkflow, editableDraft, syncMembers } = require("./studio-operations");
const { roles } = require("./production-presets");
const { normalizeProviderModels, resolveUnderlyingModel } = require("./model-effort-catalog");

function uniqueName(name, items) {
  const base = safe(name.trim(),90);
  let candidate = base;
  for (let n=2;items.some(x=>x.name===candidate);n++)
    candidate = base.slice(0,80)+" "+n;
  return candidate;
}

function createOrganizationAdapter({shelf,profiles,normalize,compile,toolAccess,scheduler,planner,projects,project,commit,assertIdle,hasRuns}) {
  function permissions(p,r) {
    const api = r.driver==="api";
    const prefs = p.memberChoices?.[r.id];
    const choice = prefs?.ai || (api?"api":r.provider);
    const active = toolAccess(p,r).tools;
    const files = !!(r.files.length && p.root);
    const granted = (api ? files && active.includes("file_digest") && !!r.toolBudget && !!p.toolBudget : files)
      || prefs?.read === true;
    const readLimited = api && (!p.allowed.includes("file_digest") || r.deny.includes("file_digest"));
    const audit = p.design?.jobs.some(j=>j.role===r.id && j.task?.reviewOf?.length);
    const write = r.driver==="programmable" && (r.sourceWrite || prefs?.write === true);
    const allowApi = choice==="api" ? prefs?.spend!==false : choice==="auto" && prefs?.spend===true;
    return {choice,read:granted?"on":readLimited?"limited":"off",
      write:write?"on":r.driver!=="programmable"?"unsupported":audit?"limited":"off",
      run:"unsupported",net:"unsupported",
      spend:!["auto","api"].includes(choice)?"unsupported":p.resources?.apiCalls===0?"limited":allowApi?"on":"off",
      sub:r.card?.managed>0, budget:r.card?.calls || null};
  }

  function snapshot(p) {
    return Object.fromEntries(p.roles.map(r=>[r.id,permissions(p,r)]));
  }
  // Resolve editable fields against the exact library revision. Never accept
  // cloned project paths, tool bindings, credentials or member IDs from the UI.
  async function definition(q){
    const source=q.source?shelf.lookup("role",q.source,q.revision):null;
    const v=q.definition, base=source||roles.find(r=>r.id==="builtin-executor");
    const name=safe(v.name.trim(),90), ai=one(v.ai,["auto","api","codex","antigravity"]);
    const card=base.card||defaults(base);
    // Legacy storage requires a layer. It is not the placement of a new member.
    const layer=base.layer;
    const prompt=v.prompt.trim()||v.duty.trim()||card.method;
    const role=normalize({...base,name,layer,responsibility:v.duty.trim(),files:[],origins:[],
      sourceWrite:false,proposePatch:false,
      card:{...card,identity:name,method:safe(prompt,420),calls:integer(v.budget,64,1),
        managed:flag(v.sub)?Math.max(1,card.managed):0,native:source?card.native:"provider"}
    },base.id);
    const resolved=ai==="auto"?withAI(role,"api",null,null):
      await bind({},role,ai,{model:v.model||null,effort:v.effort||null});
    return {...resolved,roleDefaults:{ai,read:flag(v.read),
      ...(v.spend!=null && ["auto","api"].includes(ai)?{spend:flag(v.spend)}:{})}};
  }
  function fromMember(p,id){
    const r=find(p.roles,id);
    const {choice:ai,read}=permissions(p,r);
    // An automatic member may already have resolved to a project-specific model.
    const role=ai==="auto"?withAI(r,"api",null,null):r;
    const spend=p.memberChoices?.[id]?.spend;
    return {...role,roleDefaults:{ai,read:read==="on",
      ...(ai==="api"?{spend:spend!==false}:ai==="auto"&&spend!=null?{spend}:{})}};
  }
  function assertStructure(p){
    assertIdle(p);
    if(editableDraft(p)&&!hasRuns(p))return;
    if(p.production||p.mode!=="manual"||p.design?.locks?.length)fail("LOCKED_TEMPLATE");
  }
  async function add(p,q) {
    assertStructure(p);
    if(p.roles.length>=12)fail("ROLE_BUDGET");
    const source=q.source?shelf.lookup("role",q.source,q.revision):null;
    const role=q.definition?await definition(q):source || {...roles.find(x=>x.id==="builtin-executor"),name:q.name,responsibility:""};
    const id=randomUUID(),name=uniqueName(role.name,p.roles);
    const allowed=role.card?.layers||["L1","L2","L3"];
    const preferred=p.roles.length?(p.roles.some(x=>x.layer==="L1")?"L3":"L1"):"L1";
    const layer=q.layer?one(q.layer,allowed):allowed.includes(preferred)?preferred:allowed[0];
    const r=normalize({...role,name,layer,files:[],origins:[],sourceWrite:false,proposePatch:false,
      card:{...(role.card||defaults(role)),identity:name,native:source?(role.card?.native||"block"):"provider"}},id);
    compile(p,r);
    p.roles.push(r);
    syncMembers(p);
    if(source)(p.sources??={})[id]={id:source.id,version:source.version};
    if(role.roleDefaults){
      const {ai,spend,read}=role.roleDefaults;
      const effectiveSpend = spend!=null ? spend : (ai==="api" ? true : undefined);
      if(effectiveSpend && q.confirm!==true)fail("CONFIRM_REQUIRED");
      (p.memberChoices??={})[id]={ai,...(effectiveSpend!=null?{spend:effectiveSpend}:{})};
      // Role-level read capability does not force an immediate file picker; concrete
      // file scope remains enforced by project authorization & Runtime governance.
      if(read)await edit(p,{role:id,field:"permission",permission:"read",value:true,selectedFile:q.selectedFile});
    }else if(r.driver==="api"&&!r.profileId)(p.memberChoices??={})[id]={ai:"auto"};
  }

  // Non-blocking Stale-While-Revalidate (SWR) provider model cache.
  // Never blocks role editing or saving on expired CLI discovery; launch-time prepare()
  // still forces a fresh verification before dispatch.
  const modelCache=new Map();
  const modelInflight=new Map();
  const FRESH_TTL_MS=60000;
  const STALE_TTL_MS=600000;
  function refreshModels(p,key){
    if(modelInflight.has(key))return modelInflight.get(key);
    const job=planner.command(p,"planner-options",{provider:key}).then(list=>{
      const normalized=normalizeProviderModels(key,list);
      modelCache.set(key,{at:Date.now(),list:normalized});
      return normalized;
    }).finally(()=>{if(modelInflight.get(key)===job)modelInflight.delete(key);});
    modelInflight.set(key,job);
    return job;
  }
  function warmModels(p){
    for(const key of ["codex","antigravity"]){
      const hit=modelCache.get(key);
      if(!hit || Date.now()-hit.at>=FRESH_TTL_MS){
        refreshModels(p||{},key).catch(()=>{});
      }
    }
  }
  async function models(p,provider,opts={}) {
    if(provider==="api")return profiles().filter(m=>m.hasKey!==false);
    const key=one(provider,["codex","antigravity"]);
    const hit=modelCache.get(key);
    const age=hit?Date.now()-hit.at:Infinity;
    if(!opts.force && hit && age<FRESH_TTL_MS)return hit.list;
    if(!opts.force && hit && age<STALE_TTL_MS){
      // Return stale cache immediately (<1ms) and refresh asynchronously in background.
      refreshModels(p,key).catch(()=>{});
      return hit.list;
    }
    const job=refreshModels(p,key);
    if(opts.nonBlocking){
      const limit=Number.isFinite(opts.timeoutMs)?opts.timeoutMs:6000;
      return Promise.race([job,new Promise(resolve=>setTimeout(()=>resolve(hit?.list||[]),limit))]);
    }
    return job;
  }
  function withAI(r,provider,m,effort) {
    const api=provider==="api";
    const switching = api !== (r.driver==="api");
    if(switching && (r.sourceWrite || r.proposePatch || r.card?.required.length || r.groups.length || r.skills.length || r.allow.some(k=>k!=="file_digest")))
      fail("BINDING_SCOPE");
    const nextAllow = api ? r.allow : r.allow.filter(k=>k!=="file_digest");
    // External subscription clients (Codex / Antigravity) manage their own internal agents ("provider");
    // Antigravity CLI cannot guarantee OS-level strict readOnly (it still denies write_file(*) in settings unless sourceWrite=true).
    const nextCard = r.card
      ? {...r.card, native: api ? (r.card.native || "block") : "provider"}
      : r.card;
    const changes = switching
      ? {allow:api&&r.files.length?["file_digest"]:nextAllow,inherit:false,readOnly:provider!=="antigravity",sourceWrite:false,proposePatch:false}
      : {allow:nextAllow,readOnly:provider==="antigravity"?false:(provider==="codex"&&!r.sourceWrite?true:r.readOnly)};
    return normalize({...r,...changes,...(nextCard?{card:nextCard}:{}),
      driver:api?"api":r.driver==="native"&&r.provider===provider?"native":"programmable",
      provider,profileId:m?.profileId,model:m?.model,effort:effort||null},r.id);
  }
  function eligible(p,r,provider,m) {
    if (m.disabled || m.exhausted || m.remaining===0) return false;
    try {compile(p,r);} catch(err) {
      if(err.code?.startsWith("HARD_REQUIREMENT:")||err.code==="DRIVER_SCOPE")return false;
      throw err;
    }
    const [res]=scheduler.resources({...p,roles:[r]});
    const pool=scheduler.pools().get(res.pool);
    return !res.issue && !pool?.reason && pool?.remaining!==0 &&
      (provider!=="api" || !res.tools.length || res.supportsTools);
  }
  async function bind(p,r,ai,q) {
    const choices=await models(p,ai,{force:false});
    if(ai==="api"){
      const item=q.model?choices.find(m=>m.profileId===q.model):choices.find(m=>m.profileId===p.defaultProfile)||choices[0];
      if(!item)fail("PROFILE_REQUIRED");
      if(q.effort && !item.supportedEfforts?.includes(q.effort))fail("MODEL_UNAVAILABLE");
      return withAI(r,ai,item,q.effort);
    }
    const resolved=resolveUnderlyingModel(choices,q.model,q.effort);
    if(!resolved)fail("MODEL_UNAVAILABLE");
    return withAI(r,ai,{model:resolved.model},resolved.effort);
  }

  async function edit(p,q) {
    const r=find(p.roles,q.role), access=permissions(p,r);
    const prefs=(p.memberChoices??={})[r.id]??={ai:access.choice};
    const job=p.design?.jobs.find(j=>j.role===r.id);
    const oldName=r.name;
    if(p.production?.reserves?.[r.id] || Object.values(p.production?.reserves||{}).includes(r.id))fail("CLEAR_STANDBYS");
    if(["name","prompt","duty"].includes(q.field) && p.production && !p.production.canvasDraft && !p.production.scope.includes("duties"))fail("LOCKED_TEMPLATE");
    switch(q.field){
      case "reportsTo":{
        assertStructure(p);
        if(!job||job.parent||p.design.delegations.filter(e=>e.to===r.id).length>1)fail("LOCKED_TEMPLATE");
        const edges=p.design.delegations.filter(e=>e.to!==r.id);
        if(q.value)edges.push({type:"delegates",from:find(p.roles,q.value).id,to:r.id});
        // A reporting change never rewrites ownership or a task dependency.
        validateGraph(p.design.jobs.map(j=>({id:j.role,dependsOn:[...new Set([
          ...edges.filter(e=>e.to===j.role).map(e=>e.from),...(j.parent?[j.parent]:[])])]})));
        p.design.delegations=edges;
        break;
      }
      case "layer":
        assertStructure(p);
        r.layer=one(q.value,r.card?.layers||["L1","L2","L3"]);
        break;
      case "name":
        r.name=safe(q.value.trim(),90);
        if(p.roles.some(x=>x!==r&&x.name===r.name))fail("INVALID_ROLE");
        if(r.card?.identity===oldName)r.card.identity=r.name;
        break;
      case "duty": r.responsibility=q.value?safe(q.value.trim(),300):"";break;
      case "prompt":
      case "sub":
      case "budget": {
        r.card??=defaults(r);
        if(q.field==="prompt")r.card.method=safe(q.value.trim(),420);
        if(q.field==="budget"){
          const calls=integer(q.value,Math.max(6,r.card.calls),1);
          if(calls<(job?.calls||1))fail("ROLE_BUDGET");
          r.card.calls=calls;
        }
        if(q.field==="sub"){
          if(!q.value && p.design?.jobs.some(j=>j.parent===r.id))fail("ROLE_BUDGET");
          r.card.managed=flag(q.value)?Math.max(1,r.card.managed):0;
        }
        break;
      }
      case "ai":
      case "model":
      case "effort": {
        const ai=q.field==="ai"?one(q.value,["auto","api","codex","antigravity"]):access.choice;
        if(ai==="auto"){
          if(q.field!=="ai")fail("MODEL_UNAVAILABLE");
          if(r.sourceWrite || r.proposePatch)fail("BINDING_SCOPE");
          prefs.ai="auto";
          delete prefs.spend;
          break;
        }
        const model=q.field==="effort"?r.profileId||r.model:q.field==="model"?q.value:(q.model||null);
        const effort=q.field==="effort"?q.value:(q.effort||null);
        Object.assign(r,await bind(p,r,ai,{model,effort}));
        prefs.ai=ai;
        // API is an execution resource: choosing API automatically records resource intent
        // (still bounded by project budget & safety policies); choosing Codex/Antigravity clears API spend.
        if(ai==="api") {
          if(prefs.spend===undefined)prefs.spend=true;
        } else {
          delete prefs.spend;
        }
        // Preserve role-level read intent cleanly across AI switches
        if(prefs.read===true && r.driver==="api" && p.allowed.includes("file_digest")){
          r.allow=[...new Set([...r.allow,"file_digest"])];
          if(!r.toolBudget && p.toolBudget)r.toolBudget=1;
        }
        break;
      }
      case "permission": {
        const k=one(q.permission,["read","write","spend","net","run"]);
        if(!["on","off"].includes(access[k]))fail("PERMISSION_SCOPE");
        const on=flag(q.value);
        if(k==="spend"){
          if(on&&q.confirm!==true)fail("CONFIRM_REQUIRED");
          prefs.spend=on;
        }
        if(k==="write"){
          if(on && q.confirm!==true)fail("CONFIRM_REQUIRED");
          prefs.write=on;
          r.sourceWrite=on;
        }
        if(k==="read"){
          if(on){
            prefs.read=true;
            if(q.selectedFile){
              // Optional explicit file binding (preserves legacy scoped-file API).
              const file=fs.realpathSync(q.selectedFile);
              if(!fs.statSync(file).isFile())fail("FILE_SCOPE");
              if(!p.root){
                if(hasRuns(p))fail("FILE_SCOPE");
                p.root=path.dirname(file);
                if(projects().some(x=>x.id!==p.id&&x.root===p.root))fail("PROJECT_ROOT_IN_USE");
              }
              const rel=path.relative(p.root,file);
              if(!rel || rel.startsWith("..") || path.isAbsolute(rel))fail("FILE_SCOPE");
              r.files=[rel];
            }
            if(r.driver==="api" && p.allowed.includes("file_digest") && !r.deny.includes("file_digest")){
              r.allow=[...new Set([...r.allow,"file_digest"])];
              if(!r.toolBudget && p.toolBudget)r.toolBudget=1;
            }
          } else {
            if(r.sourceWrite || r.proposePatch)fail("PERMISSION_SCOPE");
            prefs.read=false;
            r.files=[];
            r.allow=r.allow.filter(x=>x!=="file_digest");
          }
        }
        break;
      }
      default:fail("INVALID_CONTROL");
    }
    const normalized=normalize(r,r.id);
    compile(p,normalized);
    p.roles[p.roles.indexOf(r)]=normalized;
  }

  async function prepare(p,q) {
    if(p.production?.needsRebuild && !p.production.canvasDraft)fail("REBUILD_REQUIRED");
    if(!p.goal?.trim() || !p.roles.length) fail("EMPTY_PLAN");
    const discovered=new Map();
    const {spent,policy}=scheduler.describe(p);
    let remaining=Math.min(policy.apiCalls,policy.totalCalls==null?Infinity:Math.max(0,policy.totalCalls-spent));
    // Explicit bindings keep their budget ahead of new automatic choices.
    const calls=r=>p.design?.jobs.find(j=>j.role===r.id)?.calls||1;
    for(const r of p.roles)if(r.driver==="api"&&p.memberChoices?.[r.id]?.ai!=="auto")remaining-=calls(r);
    if(remaining<0)fail("PROJECT_BUDGET");
    for(const [i,r] of p.roles.entries()){
      const prefs=p.memberChoices?.[r.id];
      if(prefs?.ai!=="auto")continue;
      if(p.resources?.pins?.[r.id]||p.production?.reserves?.[r.id]||
          Object.values(p.production?.reserves||{}).includes(r.id))fail("CLEAR_STANDBYS");
      const job=p.design?.jobs.find(j=>j.role===r.id);
      // The existing subscription driver supports scoped reviews only. It
      // cannot stand in for a coordinator, an owner or a tool-using API role.
      const review=permissions(p,r).read==="on" && !r.sourceWrite && !r.proposePatch && !r.skills.length && !r.groups.length && !r.allow.some(k=>k!=="file_digest") && !!p.root && r.files.length===1 && !r.card?.required.length &&
        !p.design?.jobs.some(j=>j.parent===r.id) && (job?.calls||1)===1 &&
        (job?.task?.reviewOf?.length || r.card?.recommended.includes("file_digest") || p.roles.length===1);
      let selected;
      const providers=r.provider==="antigravity"?["antigravity","codex"]:["codex","antigravity"];
      if(review)for(const provider of providers){
        if(!discovered.has(provider))discovered.set(provider,await models(p,provider,{force:true}).catch(()=>[]));
        const candidates=discovered.get(provider).slice().sort((a,b)=>
          Number(b.model===r.model)-Number(a.model===r.model)||b.remaining-a.remaining);
        for(const m of candidates){
          if(!(m.remaining>0) || !m.efforts?.length)continue;
          const eff=m.efforts.includes(r.effort)?r.effort:m.efforts[0];
          const underlyingModel=m.effortModelMap?.[eff] || m.model;
          const candidate=withAI(r,provider,{model:underlyingModel},eff);
          if(eligible(p,candidate,provider,m)){selected=candidate;break;}
        }
        if(selected)break;
      }
      if(!selected){
        if(prefs.spend===false || p.resources?.apiCalls===0)fail("API_DISABLED");
        if(!prefs.spend && q.grantApi!==true)fail("API_AUTH_REQUIRED");
        if(remaining<calls(r))fail("PROJECT_BUDGET");
        remaining-=calls(r);
        const base=withAI(r,"api",null,null);
        // Project default first, then a compatible, available account.
        const preferred=p.defaultProfile||r.profileId;
        if(preferred && profiles().some(m=>m.profileId===preferred && m.hasKey!==false)){
          const candidate=shelf.select(p,base,preferred);
          if(eligible(p,candidate,"api",{}))selected=candidate;
        }
        selected??=shelf.select(p,base,"match");
        if(!eligible(p,selected,"api",{}))fail("PROFILE_REQUIRED");
      }
      p.roles[i]=selected;
    }
    for(const r of p.roles){
      if(r.driver==="api"&&p.memberChoices?.[r.id]?.spend===false)fail("API_DISABLED");
      compile(p,r);
    }
  }

  async function change(original,q){
    assertIdle(original);
    const p=structuredClone(original);
    if(q.field==="add")await add(p,q);
    else if(q.field==="batch"){
      const patches=Array.isArray(q.patches)?q.patches:[];
      if(!patches.length || patches.length>24)fail("INVALID_CONTROL");
      for(const patch of patches){
        if(!patch || typeof patch!=="object")fail("INVALID_CONTROL");
        await edit(p,{...patch,role:q.role,selectedFile:patch.field==="permission"&&patch.permission==="read"?q.selectedFile:undefined});
      }
    }
    else if(q.field==="prepare")await prepare(p,q);
    else if(q.field==="projectBudget"){
      // Updating the ceiling must not re-pin previously approved alternatives.
      if(q.confirm!==true)fail("CONFIRM_REQUIRED");
      p.resources={...(p.resources||scheduler.policy(p,{})),apiCalls:integer(q.value,64)};
    } else if(q.field==="goal"){
      if(p.design && p.mode!=="manual" && !p.production?.canvasDraft)fail("LOCKED_TEMPLATE");
      p.goal=p.lifecycle==="draft"&&!q.value.trim()?"":safe(q.value.trim(),600);
      if(p.design)p.design.goal=p.goal;
    } else await edit(p,q);
    if(p.design&&!Object.keys(p.production?.reserves||{}).length)validateWorkflow(p,compile);
    const current=project(p.id);
    if(current.version!==p.version)fail("VERSION_CONFLICT");
    assertIdle(current);
    return commit(p);
  }
  return {snapshot,change,models,warmModels,definition,fromMember,assertIdle,assertStructure};
}
module.exports={createOrganizationAdapter,uniqueName};
