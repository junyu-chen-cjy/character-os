"use strict";
window.createEvolutionPanel=function({sheet,t,b,esc,field,select,check,note,row,details,modal,call,refresh,preview,current,readOnly,replay}) {
  const kinds=["add","supplement","depend","link","retire","rollback"];
  const layers=["L1","L2","L3"];
  const fold=(label,body)=>'<details class="fold"><summary>'+esc(t(label))+'</summary><div class="fold-body">'+body+'</div></details>';
  function configure(p) {
    const v=p.evolution || {};
    const choices=(k,items)=>fold(k==="auto"?"ev_autoKinds":"ev_"+k,items.map(([id,label])=>check(k,label,v[k]?.includes(id),id)).join(""));
    const ids=p.roles.map(r=>[r.id,r.name]);
    const caps={roles:[Math.max(5,p.roles.length),16],concurrency:[2,3],revisions:[2,8],calls:[2,8],tokens:[80000,500000],cost:[80000,500000]};
    modal(t("evPolicy"),note(t("evHelp"))+
      select("mode","evPolicy",["off","review","auto"].map(k=>[k,t("ev_"+k)]),v.mode || "off")+
      choices("proposers",p.roles.filter(r=>r.driver==="api").map(r=>[r.id,r.name]))+
      choices("targets",ids)+choices("locked",ids)+choices("auto",kinds.map(k=>[k,t("ev_"+k)]))+
      choices("sources",p.roles.filter(r=>r.driver==="api" && r.profileId && r.readOnly).map(r=>[r.id,r.name+" · "+r.profileId]))+
      choices("layers",layers.map(k=>[k,k]))+
      Object.entries(caps).map(([k,[value,max]])=>field(k,"ev_"+k,v[k]??value,'type="number" required min="'+(max<=16 && k!=="calls"?1:0)+'" max="'+max+'"')).join(""),
      f=>{
        const value={mode:f.get("mode")};
        for (const k of ["proposers","targets","locked","auto","sources","layers"]) value[k]=f.getAll(k);
        for (const k of Object.keys(caps)) value[k]=Number(f.get(k));
        return preview({action:"evolution",value});
      },"preview");
  }
  async function submit(action,x={},extra={}) {
    const {run,evolution:e}=current();
    await call("evolution",{runId:run.runId,liveVersion:e.version,confirm:true,action,requestId:x.id,...extra});
    await refresh();show();
  }
  function edit(x) {
    const {revision,evolution:e}=current(),c=x?.change || {};
    const ids=revision.roles.map(r=>[r.id,r.name]);
    modal(t("evChange"),note(t("evLimit"))+
      field("reason","evReason",x?.reason,"required maxlength=240")+field("evidence","evEvidence",x?.evidence,"required maxlength=300")+
      field("benefit","evBenefit",x?.benefit,"required maxlength=180")+
      select("kind","evChange",kinds.map(k=>[k,t("ev_"+k)]),c.kind)+select("target","evTarget",ids,c.target)+
      '<div id="evFields"></div>',f=>{
        const change={kind:f.get("kind"),target:f.get("target")};
        for (const k of ["source","layer","name","work"]) if (f.has(k)) change[k]=f.get(k);
        const input={change,affected:[change.target],reason:f.get("reason"),benefit:f.get("benefit"),evidence:f.get("evidence")};
        return submit(x?"edit":"request",x,{input});
      },"preview");
    const kind=sheet.querySelector("[name=kind]");
    (kind.onchange=()=>{
      const k=kind.value;
      sheet.querySelector("#evFields").innerHTML=(k==="add"?
        select("source","ev_sources",ids.filter(([id])=>e.policy.sources.includes(id)),c.source)+
        field("name","name",c.name,"required maxlength=90")+select("layer","layer",e.policy.layers.map(l=>[l,l]),c.layer):
        ["depend","link"].includes(k)?select("source",k==="link"?"evTo":"evAfter",ids,c.source):"")+
        (["add","supplement"].includes(k)?field("work","task",c.work,"required maxlength=240"):"");
    })();
  }
  async function plan(provider) {
    const options=(await call("planner-options",{provider})).filter(m=>!m.exhausted && !m.disabled && m.remaining!=null);
    if (!options.length) throw Error(t("unavailable"));
    modal(t("planner"),note(t("evPlanHelp"))+field("goal","task","","required maxlength=300")+
      select("model","model",options.map(m=>[m.model,m.model+" · "+m.remaining+"%"]))+'<div id="evEffort"></div>'+
      field("tokens","planTokens",16000,'type="number" min="4096" max="32000" required')+
      (provider==="antigravity"?check("restricted",t("hybridRestricted"),false):""),async f=>{
        const driver={driver:"programmable",provider,model:f.get("model"),effort:f.get("effort")};
        await submit("plan",{id:crypto.randomUUID()},{driver,goal:f.get("goal"),tokens:Number(f.get("tokens")),restricted:f.has("restricted")});
      },"requestPlan");
    const m=sheet.querySelector("[name=model]");
    (m.onchange=()=>{sheet.querySelector("#evEffort").innerHTML=select("effort","effort",options[m.selectedIndex].efforts.map(v=>[v,v]));})();
  }
  function show() {
    const {run,evolution:e,history}=current();
    if (!e) return modal(t("ev"),note(t("evHelp")));
    const x=e.requests.find(v=>["pending","planning"].includes(v.state));
    const live=!readOnly() && history[0]?.id===run.runId && ["running","paused"].includes(run.state);
    const controls=!live?"":row(b(e.paused?"evResume":"evPause",t(e.paused?"resume":"pause")),
      !x && !e.paused?b("evNew",t("evChange")):"")+
      (!x && !e.paused?row(...["codex","antigravity"].map(k=>b("evPlan",t("planner")+" · "+k,k))):"");
    const actions=x && live?row(x.state==="pending" && !e.paused?b("evAccept",t("save"),x.id,"btn primary")+b("evEdit",t("edit"),x.id):"",
      b("evReject",t("reject"),x.id)):"";
    modal(t("ev")+" · Live v"+e.version,note(t("evLimit"))+controls+
      (x?note(x.reason || t("planning"))+note(x.evidence)+note(x.benefit)+details(t("diff"),x.diff || x.change).replace("<details ","<details open ")+actions:"")+
      details(t("evPolicy"),{policy:e.policy,spent:e.spent,failures:e.failures})+
      e.requests.slice().reverse().map(v=>note([v.state,v.error,v.reason].filter(Boolean).join(" · "))+details(t("details"),v)).join("")+
      e.history.map(h=>row(b("evReplay","Live v"+h.version,String(h.version)),details(h.reason,h))).join(""));
  }
  return async(name,arg)=>{
    const {project,evolution:e}=current();
    if (name==="evPolicy") return configure(project);
    if (name==="evShow") {await refresh();return show();}
    if (name==="evReplay") {sheet.close();return replay(Number(arg));}
    if (name==="evPlan") return plan(arg);
    if (name==="evNew" || name==="evEdit") return edit(e.requests.find(x=>x.id===arg));
    return submit(name.slice(2).toLowerCase(),{id:arg});
  };
};
