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
    const fold=(title,body,open=false)=>'<details '+(open?'open':'')+'><summary>'+esc(t(title))+'</summary>'+body+'</details>';
    const formBody=field("goal","task",goal || d?.request.goal || p.goal || "","required maxlength=600")+
      field("constraints","designLimits",d?.request.constraints || "","maxlength=300")+
      selector("primary","driver",c.primary)+note(t("nativeOff"))+
      fold("plannerBudget",selector("alternate","fallbackPlan",c.alternate)+
        row(number("calls","planCalls",1,1,3),number("timeout","planTimeout",90,5,120))+
        row(number("tokens","planTokens",32000,512,1000000),number("cost","planCost",32000,512,1000000))+
        select("failure","onFailure",[["stop",t("stopPlan")],["format",t("retryPlan")]],c.failure)+note(t("budgetNote"))) +
      fold("editScope",note(t("scopeNote"))+scopes.map(k=>check("scope",t("allow_"+k),blank && k!=="tools",k)).join("")+
        (p.roles.length?note(t("lockPlan"))+p.roles.map(r=>check("locked",r.name,false,r.id)).join(""):"")+
        (p.allowed.includes("text_digest")?check("tools",t("digestPlan"),false,"text_digest"):"")+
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
      config.digestTool=f.has("digestTool");config.library=f.has("library");config.failure=f.get("failure");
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
  function panel() {
    const {project:p,planner:d}=current();
    const busy=["planning","discovering"].includes(d?.state);
    const pending=d?.state==="proposed" && !d.stale;
    let body=note(t("auto"));
    if (d) body+=note(t(d.state)+" · v"+d.version+" · "+d.calls+" "+t("planCalls"))+
      (d.error?note(d.error):"")+(d.stale?note(t("planStale")):"")+
      details(t("planner"),{...d.request,selected:d.selected,reason:d.reason,receipts:d.receipts});
    if (d?.proposal) {
      const v=d.proposal;
      body+=note(v.rationale)+v.roles.map(r=>note([r.layer,r.name,r.binding,r.responsibility].join(" · "))).join("")+
        note(v.criteria.join(" · "))+note(v.supervision)+v.risks.map(note).join("")+
        details(t("details"),v)+details(t("diff"),d.diff);
    }
    if (pending) body+=row(b("planEdit",t("edit")),b("planReject",t("reject")));
    else if (busy) body+=note(t("noRetry"))+b("planner",t("state"));
    else body+=row(b("planConfig",t("mode.automatic"),"automatic","btn primary"),b("planTemplates",t("mode.template")),b("planManual",t("mode.manual")))+
      (p.mode==="template" && p.blueprint?b("planConfig",t("adaptPlan"),"template"):"")+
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
    if (name==="planReject") {
      await call("planner-reject",{requestId:d.id,revision:d.revision});
      await refresh();return panel();
    }
    if (name==="planEdit") {
      const proposal=structuredClone(d.proposal);
      const html=proposal.roles.map((r,i)=>field("name"+i,"name",r.name,"required maxlength=90")+
        field("work"+i,"task",r.responsibility,"maxlength=300")+
        select("layer"+i,"layer",["L1","L2","L3"].map(l=>[l,l]),r.layer)).join("")+
        proposal.criteria.map((v,i)=>field("criteria"+i,"criteriaH",v,"required maxlength=240"));
      modal(t("edit"),html,async f=>{
        proposal.roles.forEach((r,i)=>Object.assign(r,{name:f.get("name"+i),layer:f.get("layer"+i),responsibility:f.get("work"+i)}));
        proposal.criteria=proposal.criteria.map((_,i)=>f.get("criteria"+i));
        await call("planner-revise",{requestId:d.id,revision:d.revision,proposal});
        await refresh();panel();
      },"preview");
    }
  }
  return {action,configurePanel};
};
