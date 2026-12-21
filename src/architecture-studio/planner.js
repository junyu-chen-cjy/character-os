"use strict";
window.createPlannerPanel=function({sheet,t,b,esc,field,select,check,note,row,details,modal,call,refresh,showProject,current}) {
  const scopes=["roles","duties","layers","models","tools","links","ownership","dependencies","strategy"];
  const selector=(name,label,settings)=>{
    const choices=[["codex","Programmable · Codex"],["antigravity","Programmable · Antigravity"],["api","API"]];
    if (name==="alternate") choices.unshift(["","—"]);
    return select(name,label,choices,settings?.driver==="api"?"api":settings?.provider)+
      '<div id="'+name+'Binding"></div>';
  };
  async function configure(name,settings,data) {
    const form=sheet.querySelector("form"), provider=form.elements[name].value;
    const box=form.querySelector("#"+name+"Binding");
    if (!provider) {box.replaceChildren();return;}
    box.textContent=t("discovering");
    const api=provider==="api";
    try {
      const options=api?data.profiles.filter(x=>x.hasKey!==false).map(x=>({...x,efforts:x.supportedEfforts || []})):
        await call("planner-options",{provider});
      if (!box.isConnected || form.elements[name].value!==provider) return;
      if (!options.length) throw Error(t(api?"noModel":"unavailable"));
      const key=api?"profileId":"model";
      const choices=options.map(x=>[x[key],api?x.name+" · "+x.model:x.model+" · "+x.pool]);
      box.innerHTML=select(name+"Model",api?"profile":"model",choices,settings?.[key])+"<div></div>";
      const model=box.querySelector("select");
      (model.onchange=()=>{
        const m=options[model.selectedIndex];
        const choices=m.efforts.map(v=>[v,v]);
        if (api) choices.unshift(["",t("default")]);
        box.lastElementChild.innerHTML=select(name+"Effort","effort",choices,settings?.effort);
        model.dataset.model=m.model;
        model.dataset.pool=m.pool || "";
      })();
    } catch(e) { box.textContent=t("unavailable")+" · "+e.message; }
  }
  function configurePanel(mode,goal) {
    const {project:p,planner:d,...data}=current();
    const c=d?.request.config || {}, blank=mode==="automatic" && !p.roles.length;
    const number=(k,label,value,min,max)=>field(k,label,c[k]??value,'type="number" required min="'+min+'" max="'+max+'"');
    const fold=(title,body,open=false)=>'<details class="fold" '+(open?'open':'')+'><summary>'+esc(t(title))+'</summary><div class="fold-body">'+body+'</div></details>';
    const formBody=field("goal","task",goal || d?.request.goal || p.goal || "","required maxlength=600")+
      field("constraints","designLimits",d?.request.constraints || "","maxlength=300")+
      selector("primary","driver",c.primary)+note(t("nativeOff"))+
      fold("plannerBudget",selector("alternate","fallbackPlan",c.alternate)+
        row(number("calls","planCalls",1,1,3),number("timeout","planTimeout",90,5,120))+
        row(number("tokens","planTokens",32000,512,1000000),number("cost","planCost",32000,512,1000000))+
        select("failure","onFailure",[["stop",t("stopPlan")],["format",t("retryPlan")],["repair",t("repairPlan")]],c.failure)+
        check("wait",t("waitPlan"),false)+note(t("budgetNote"))) +
      fold("editScope",note(t("scopeNote"))+scopes.filter(k=>!p.production || p.production.scope.includes(k)).map(k=>check("scope",t("allow_"+k),blank && k!=="tools",k)).join("")+
        (p.roles.length?note(t("lockPlan"))+p.roles.map(r=>check("locked",r.name,false,r.id)).join(""):"")+
        (data.plannerTools || []).map(x=>check("tools",t("allow_tools")+" · "+(window.OrgCatalog?window.OrgCatalog.humanToolName(x.id,x):x.id),false,x.id)).join("")+
        check("varyEffort",t("varyPlan"),false)+check("templates",t("templatesPlan"),false)+
        check("library",t("libraryPlan"),false)+
        (data.profiles.length?note(t("bindingPlan"))+data.profiles.filter(m=>m.hasKey!==false).map(m=>check("profiles",m.name+" · "+m.model,false,m.profileId)).join(""):""),!blank)+
      '<div id="consent"></div>'+note(t("dataPlan"));
    modal(t("planner")+" · "+t("mode."+mode),formBody,async f=>{
      const config={};
      for (const name of ["primary","alternate"]) {
        const provider=f.get(name);
        if (!provider) continue;
        const el=form.elements[name+"Model"];
        if (!el) throw Error(t("unavailable"));
        config[name]={model:el.dataset.model,effort:f.get(name+"Effort") || null,
          ...(provider==="api"?{driver:"api",profileId:el.value}:{driver:"programmable",provider,pool:el.dataset.pool})};
      }
      for (const k of ["calls","timeout","tokens","cost"]) config[k]=Number(f.get(k));
      for (const k of ["scope","locked","tools","profiles"]) config[k]=f.getAll(k);
      for (const k of ["digestTool","library","wait","varyEffort","templates"]) config[k]=f.has(k);
      config.failure=f.get("failure");
      if (!config.scope.length) throw Error(t("scopeNote"));
      const q={requestId:crypto.randomUUID(),mode,goal:f.get("goal"),constraints:f.get("constraints"),config,
        allowApi:f.has("allowApi"),restricted:f.has("restricted"),confirm:true,revision:d?.revision || 0};
      const job=call("planner-request",q);
      modal(t("planner"),note(t("planning"))+note(t("noRetry")));
      const waiting=sheet.firstElementChild;
      try {await job;} catch(e) {
        if (waiting.isConnected && sheet.open) modal(t("planner"),note(e.message)+b("planConfig",t("edit"),mode));
        return;
      }
      if (current().project?.id!==p.id) return;
      await refresh();
      if (sheet.open && waiting.isConnected) panel();
    },"requestPlan");
    const form=sheet.querySelector("form");
    const consent=()=>{
      const providers=[form.elements.primary.value,form.elements.alternate.value];
      form.querySelector("#consent").innerHTML=(providers.includes("api")?check("allowApi",t("apiPlan"),false)+(p.allowed.includes("text_digest")?check("digestTool",t("plannerDigest"),false):""):"")+
        (providers.includes("antigravity")?check("restricted",t("hybridRestricted"),false):"");
    };
    for (const k of ["primary","alternate"]) {
      form.elements[k].onchange=()=>{consent();void configure(k,null,data);};
      void configure(k,c[k],data);
    }
    consent();
  }
  function assessment(d) {
    const {analysis:a,roles,tasks,concurrency}=d.proposal;
    if (!a) return "";
    const name=id=>roles.find(r=>r.id===id)?.name || id;
    const line=(label,values)=>values.length?note(t(label)+" · "+values.join(" / ")):"";
    const sections=roles.map(r=>{
      const task=tasks.find(x=>x.role===r.id), m=d.allocations.find(x=>x.role===r.id);
      return '<details class="fold"><summary>'+esc([r.layer,r.name,m.model].join(" · "))+'</summary><div class="fold-body">'+
        note(r.responsibility)+note(task.work)+note(task.inputs.join(", ")+" → "+task.outputs.join(", "))+
        line("hybridAfter",r.after.map(name))+line("reviewTargets",task.reviewOf.map(name))+
        line("criteriaH",[task.acceptance])+note(task.reason)+
        note([m.provider,m.pool,m.effort,m.calls+" × "+t("planCalls"),...m.tools.map(id=>window.OrgCatalog?window.OrgCatalog.humanToolName(id):id)].filter(Boolean).join(" · "))+
        details(t("planAllocation"),m)+'</div></details>';
    }).join("");
    const warnings=new Map();
    for (const w of d.warnings) {
      if (!warnings.has(w.code)) warnings.set(w.code,[]);
      if (w.role) warnings.get(w.code).push(name(w.role));
    }
    return note(t("size_"+a.complexity)+" · "+a.scale)+line("planOutputs",a.deliverables)+
      line("planNeeds",[...a.skills,...a.resources])+line("planWaves",[d.waves.map(w=>w.map(name).join(" + ")).join(" → "),"≤ "+concurrency])+
      sections+note(a.protocol+" · "+t("planRounds")+" × "+a.discussionRounds)+
      note(a.onFailure+" · "+t("planRework")+" ≤ "+a.reworkLimit)+
      (warnings.size?'<strong>'+esc(t("qualityHints"))+'</strong>'+Array.from(warnings,([code,names])=>
        note([t("warn_"+code),...names].join(" · "))).join(""):"");
  }
  const status=state=>t(state==="waiting"?"planWaiting":state==="cancelled"?"h.cancelled":state);
  function panel() {
    const {project:p,planner:d}=current();
    const busy=["planning","discovering"].includes(d?.state);
    const pending=d?.state==="proposed" && !d.stale;
    let body=note(t("auto"));
    if (d) body+=note(status(d.state)+" · v"+d.version+" · "+d.calls+" "+t("planCalls"))+
      (d.error?note(d.error):"")+(d.stale?note(t("planStale")):"")+
      details(t("planner"),{...d.request,selected:d.selected,reason:d.reason,receipts:d.receipts});
    if (d?.diagnostics?.length) body+=details(t("planDiagnostics"),d.diagnostics);
    if (d?.conflict) body+=d.conflict.issues.map(note).join("")+d.conflict.alternatives.map(x=>
      note(["KEEP_TEMPLATE","REVIEW_SCOPE"].includes(x)?t(x):x)).join("");
    if (d?.proposal) {
      const v=d.proposal;
      body+=note(v.rationale)+(v.analysis?assessment(d):v.roles.map(r=>note([r.layer,r.name,r.binding,r.responsibility].join(" · "))).join(""))+
        note(v.criteria.join(" · "))+note(v.supervision)+v.risks.map(note).join("")+
        details(t("details"),v)+details(t("diff"),d.diff);
    }
    if (pending) body+=row(b("planEdit",t("edit")),b("planReject",t("reject")));
    else if (d?.state==="waiting") body+=note(d.reason)+row(b("planner",t("state")),b("planCancelWait",t("cancel")));
    else if (busy) body+=note(t("noRetry"))+b("planner",t("state"));
    else body+=row(b("planConfig",t("mode.automatic"),"automatic","btn primary"),b("planTemplates",t("mode.template")),b("planManual",t("mode.manual")))+
      (p.mode==="template" && p.blueprint && (!p.production || p.production.scope.length)?b("planConfig",t("adaptPlan"),"template"):"")+
      (p.mode==="manual"?b("planConfig",t("assistPlan"),"manual"):"")+b("settings",t("config"));
    modal(t("planner"),body,pending?async()=>{
      await call("planner-accept",{requestId:d.id,revision:d.revision,confirm:true});
      await showProject(p.id);
    }:null,"save");
  }
  async function action(name,arg) {
    const {project:p,planner:d}=current();
    if (name==="planner") {await refresh();return panel();}
    if (name==="planConfig") return configurePanel(arg);
    if (name==="planReject" || name==="planCancelWait") {
      await call(name==="planReject"?"planner-reject":"planner-cancel-wait",{requestId:d.id,revision:d.revision});
      await refresh();return panel();
    }
    if (name==="planEdit") {
      const proposal=structuredClone(d.proposal);
      const taskFields=(task,i)=>task?field("task"+i,"task",task.work,"required maxlength=300")+
        field("check"+i,"criteriaH",task.acceptance,"required maxlength=200")+
        field("calls"+i,"planCalls",task.calls,'type="number" required min="1" max="4"'):"";
      const html=proposal.roles.map((r,i)=>field("name"+i,"name",r.name,"required maxlength=90")+
        field("work"+i,"planDuty",r.responsibility,"maxlength=300")+
        taskFields(proposal.tasks?.find(x=>x.role===r.id),i)+
        select("layer"+i,"layer",["L1","L2","L3"].map(l=>[l,l]),r.layer)).join("")+
        proposal.criteria.map((v,i)=>field("criteria"+i,"criteriaH",v,"required maxlength=240"));
      modal(t("edit"),html,async f=>{
        proposal.roles.forEach((r,i)=>Object.assign(r,{name:f.get("name"+i),layer:f.get("layer"+i),responsibility:f.get("work"+i)}));
        for (const task of proposal.tasks || []) {
          const i=proposal.roles.findIndex(r=>r.id===task.role);
          Object.assign(task,{work:f.get("task"+i),acceptance:f.get("check"+i),calls:Number(f.get("calls"+i))});
        }
        proposal.criteria=proposal.criteria.map((_,i)=>f.get("criteria"+i));
        await call("planner-revise",{requestId:d.id,revision:d.revision,proposal});
        await refresh();panel();
      },"preview");
    }
  }
  return {action,configurePanel,status};
};
