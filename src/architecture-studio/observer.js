"use strict";

// Presentation only. Both dock modes use the same committed event cursor.
window.createStudioObserver=function({sheet,state,current,t,b,esc,field,select,check,note,row,details,modal,call,refresh,
  preview,render,readOnly,statusText,date,roleFor,plan,messageRow}) {
  const short=id=>id?.slice(0,8) || "—";
  const unknown=()=>t("obsUnknown");
  const line=(label,value)=>'<div class="kv"><span>'+esc(t(label))+'</span><strong>'+esc(value??unknown())+'</strong></div>';
  const fold=(title,body)=>'<details class="fold"><summary>'+esc(title)+'</summary><div class="fold-body">'+body+'</div></details>';
  const run=()=>current().run;
  const tasks=id=>run().tasks.filter(v=>v.recipient===id);
  const branch=task=>current().hybrid?.branches.find(x=>x.id===task.taskId);
  const status=task=>{
    const br=branch(task);
    if (["completed","failed","cancelled","superseded"].includes(task.state)) return task.state;
    if (br?.reason==="OUTCOME_UNKNOWN") return "external-unknown";
    if (br?.reason==="external-running") return br.reason;
    const scope=current().execution?.scopes.find(s=>s.taskId===task.taskId);
    if (scope?.stop) return "stop-requested";
    if (scope?.holds.length) return "user-paused";
    if (task.state==="awaiting-approval") return task.state;
    if (current().execution?.paused || run().state==="paused") return "paused";
    if (current().handoffs?.some(h=>h.source.task===task.taskId && !h.target &&
      !["cancelled","failed","succeeded"].includes(h.state))) return "obsTransfer";
    return br?.reason || task.failure || task.state;
  };
  const label=s=>s==="obsTransfer"?t(s):statusText(s) || unknown();
  function primary(id) {
    const list=tasks(id);
    return list.find(x=>x.state==="awaiting-approval") || list.find(x=>["running","awaiting-native"].includes(x.state)) ||
      list.find(x=>x.state==="pending") || list.find(x=>["blocked","failed"].includes(x.state)) || list.at(-1);
  }
  function node(a) {
    const task=primary(a.id);
    const code=task?status(task):a.state;
    return {title:task?label(code):current().hybrid?t(current().hybrid.branches.some(x=>x.role===a.binding.key)?"hybridMoved":"hybridStandby"):label(code),
      status:task && !["running","completed","failed","cancelled","paused"].includes(code)?"waiting":code};
  }
  // Snapshot topology comes from evolution history. Project only task events
  // committed up to the selected sequence, never infer success from a session.
  function frame() {
    const r=run(),index=state.replayIndex;
    if (!r || state.dock!=="dock.replay" || index==null || index>=r.events.length-1) return null;
    const work=new Map();
    for (const e of r.events.slice(0,index+1)) {
      if (e.type==="task.created") work.set(e.taskId,{agent:e.agentId,state:e.stage||"pending",holds:new Set()});
      for (const id of e.taskIds||[]) {
        const task=work.get(id);
        if (!task) continue;
        if (e.type==="execution.pause") task.holds.add(e.scope);
        if (e.type==="execution.resume") task.holds.delete(e.scope);
        if (e.type==="execution.cancel") task.state="stopping";
      }
      const x=work.get(e.taskId);
      if (!x) continue;
      switch (e.type) {
        case "task.reassigned":x.agent=e.agentId;x.state="pending";break;
        case "task.settled":x.state=e.stage;x.holds.clear();break;
        case "task.blocked":case "branch.interrupted":case "branch.wait":x.state=e.failure||"blocked";break;
        case "branch.recovered":case "tool.approval-decided":x.state="pending";break;
        case "attempt.started":x.state="running";break;
        case "tool.approval-requested":x.state="awaiting-approval";break;
        case "task.replaced":x.state="superseded";break;
      }
    }
    const owners=new Map();
    for (const x of work.values()) {
      const code=x.holds.size?"paused":x.state;
      if (!owners.has(x.agent) || code==="running" || owners.get(x.agent).status==="completed")
        owners.set(x.agent,{title:label(code),status:code});
    }
    return id=>owners.get(id)||{title:t("obsIdle"),status:"pending"};
  }
  function workflow(r) {
    const p=current().project,j=p.design?.jobs.find(x=>x.role===r.id);
    const others=p.roles.filter(x=>x.id!==r.id);
    const peers=(name,key,on)=>note(t(key))+others.map(x=>check(name,x.layer+" · "+x.name,on(x.id),x.id)).join("");
    modal(r.name+" · "+t("obsWorkflow"),note(t("obsRelations"))+
      field("work","libTask",j?.work || r.responsibility,"required maxlength=300")+
      ((p.design?.criteria?.length||0)>1?note(p.design.criteria.join(" · ")):field("criteria","criteriaH",p.design?.criteria?.[0],"required maxlength=240"))+
      select("parent","libOwner",[["","—"],...others.filter(x=>x.driver==="api" && x.layer<r.layer)
        .map(x=>[x.id,x.name+" · "+(x.card?.managed??t("default"))])],j?.parent)+
      peers("after","libAfter",id=>j?.after.includes(id))+
      peers("delegates","libDelegate",id=>p.design?.delegations.some(e=>e.from===r.id && e.to===id))+
      peers("communicates","libLinks",id=>p.edges.some(e=>e.from===r.id && e.to===id)),
      f=>preview({action:"workflow",role:r.id,work:f.get("work"),criteria:f.get("criteria"),
        parent:f.get("parent"),after:f.getAll("after"),delegates:f.getAll("delegates"),communicates:f.getAll("communicates")}),"preview");
  }
  function planned(r) {
    const p=plan(),job=p.design?.jobs.find(j=>j.role===r.id);
    const names=ids=>ids?.map(id=>p.roles.find(x=>x.id===id)?.name || id).join(", ");
    const links=p.design?.delegations.filter(e=>e.from===r.id).map(e=>e.to);
    return (job?.work?note(job.work):"")+(job?.parent?line("libOwner",names([job.parent])):"")+
      (job?.after.length?line("libAfter",names(job.after)):"")+(links?.length?line("libDelegate",names(links)):"")+
      (!readOnly() && p.mode==="manual" && !p.production?row(b("obsWorkflow",t("obsWorkflow"),r.id,"btn sm"),
        b("obsCopy",t("libCopy"),r.id,"btn sm ghost")):"");
  }
  function usage(bucket,external=false) {
    if (!bucket) return note(unknown());
    const missing=bucket.unknownUsageCalls??bucket.unknownCalls;
    const reported=!external && (bucket.providerReportedTokens || (!missing && (bucket.modelCalls??bucket.calls)));
    return line("obsTokens",reported?bucket.providerReportedTokens:null)+
      (missing?line("obsMissing",missing):"")+
      line("obsCalls",external?null:bucket.modelCalls??bucket.calls)+line("obsReserve",external?null:bucket.estimatedReservation)+
      line("obsTime",external?null:bucket.elapsedMs??bucket.activeRuntimeMs)+line("obsBilled",bucket.billedAmount)+line("obsEstimate",null);
  }
  const model=(m,e)=>[m??unknown(),e??unknown()].join(" / ");
  function history(task) {
    const r=run(),d=task.dispatch,program=task.program;
    const records=task.harness?.rounds || [];
    const receipts=records.length?records.map(x=>x.apiRun):[d?.apiRun];
    const evidence=r.results.filter(v=>v.taskId===task.taskId || task.outputs.includes(v.id));
    const artifacts=r.artifacts.filter(a=>a.taskId===task.taskId);
    const sessions=r.nativeSessions.filter(s=>s.taskId===task.taskId && s.agentId===task.recipient);
    return fold(short(task.taskId)+" · "+task.name+" · "+label(status(task)),
      line("obsTask",task.taskId)+line("libAfter",task.dependsOn.join(", ")||"—")+line("obsAssignment",task.assignment?.version)+line("state",label(status(task)))+
      receipts.map((v,i)=>note((i+1)+" · "+t("obsRound"))+
        line("obsRequested",model(v?.requestedModel??d?.model??task.assignment?.driver?.model,v?.requestedEffort??d?.effort??task.assignment?.driver?.effort))+
        line("obsSent",model(v?.sentModel,v?.sentEffort))+
        line("obsConfirmed",model(v?.reportedModel??(!records.length?d?.reportedModel??task.native?.model:null),v?.confirmedEffort))+
        (records[i]?details(t("obsRound"),records[i]):"")).join("")+
      sessions.map(s=>line("session",s.sessionId)+line("obsSessionState",s.state)+details(t("receipt"),s)+
        (s.releasedAt && !readOnly() && s.provider==="codex" && s.sessionId?b("location",t("sessionH"),s.sessionId):"")).join("")+
      (task.nativeStage?note(t("obsNative"))+details(t("obsChildren"),task.nativeChildren || []):"")+
      (program?.preview?note(program.preview):"")+
      details(t("obsInstruction"),{assignment:task.assignment,advice:task.advice,dispatch:d,program,observed:task.native,tools:task.nativeTools})+
      (task.harness?details(t("obsContext"),{context:task.harness.context,memory:task.harness.workingMemory})+details(t("tb.tools"),task.harness.toolExecutions):"")+
      details(t("obsEvidence"),{evidence,artifacts,files:current().writes.filter(w=>w.taskId===task.taskId),branch:branch(task)})+
      b("obsTrace",t("obsTrace"),task.taskId,"btn sm"));
  }
  function inspect(actor) {
    const d=current(),r=run(),rev=plan(),binding=actor.binding;
    const spec=r.specs.find(s=>s.id===binding.specId && s.version===binding.version);
    const own=tasks(actor.id),prior=r.tasks.filter(x=>x.prior?.agentId===actor.id);
    const children=r.instances.filter(x=>x.binding.ownerId===actor.id).map(x=>({agentId:x.id,role:x.binding.key,state:x.state}));
    const ledger=r.resourceLedger,measurements=ledger.providerMeasurements.filter(m=>m.agentId===actor.id);
    const bucket=ledger.byAgent[actor.id];
    const pool=own.map(x=>branch(x)?.pool).find(Boolean) || measurements.at(-1)?.resource;
    const quota=!readOnly() && pool && d.scheduling.pools?.find(x=>x.pool===pool);
    return (readOnly()?note(t("obsSnapshot")):"")+line("project",rev.name+" · v"+rev.version)+line("obsGroup",r.groupId)+
      line("obsRoleState",statusText(actor.state))+line("obsRoot",rev.root || t("local"))+
      details(t("obsBinding"),{project:rev.id,revision:rev.version,template:rev.production,organization:r.groupId,run:r.runId,
        live:r.events[state.replayIndex]?.liveVersion??d.evolution?.version??1,delegations:rev.design?.delegations?.filter(e=>[e.from,e.to].includes(binding.key)),role:binding.key,source:rev.sources?.[binding.key],instance:actor.id,spec,tools:binding.tools,pinned:actor.pinnedModel})+
      fold(t("resources"),usage(bucket?.own,spec?.driver.kind!=="api")+line("obsPool",pool)+
        line("obsQuota",quota && quota.remaining!=null?quota.remaining+"% · "+statusText(quota.source):null)+
        details(t("budget"),{role:spec?.resourceBudget,allocated:bucket?.allocatedBudget,spent:actor.spent,measurements}))+
      details(t("obsChildren"),children)+details(t("obsContext"),actor.workingMemory)+
      own.map(history).join("")+prior.map(x=>details(t("transfer")+" · "+short(x.taskId),x.prior)).join("")+
      b("obsTrace",t("obsTrace"),"@"+actor.id,"btn sm ghost");
  }
  function controls(actor) {
    if (readOnly()) return "";
    let html="";
    for (const x of tasks(actor.id)) {
      if (x.canAdvise) html+=b("obsAdvise",t("obsAdvise")+" · "+short(x.taskId),x.taskId,"btn sm");
      for (const e of x.harness?.toolExecutions || []) if (e.status==="pending-approval" && e.decision==null) {
        const d=current(),scope=d.execution?.scopes.find(v=>v.taskId===x.taskId);
        const blocked=d.execution?.paused || d.execution?.cancelled || scope?.stop || !!scope?.holds.length || d.busy && !d.hybrid;
        const cap=(d.capabilities||[]).find(c=>c.id===e.toolId);
        const toolLabel=window.OrgCatalog?window.OrgCatalog.humanToolName(e.toolId,cap):e.toolId;
        html+='<div class="appr inl"><div class="appr-h"><b>'+esc(toolLabel)+'</b><small style="margin-left:auto;color:var(--ink-3)">'+esc(short(x.taskId))+'</small></div>'+
          details(t("details"),e.args)+
          '<div class="appr-f">'+b("reject",t("reject"),x.taskId+"|"+e.executionId,"btn sm","",blocked?"disabled":"")+
          b("approve",t("approve"),x.taskId+"|"+e.executionId,"btn sm pri","",blocked?"disabled":"")+'</div></div>';
      }
    }
    return html;
  }
  function filters() {
    const r=run();
    if (state.query?.run!==r.runId) state.query={run:r.runId};
    return state.query;
  }
  function feed(replay) {
    const r=run(),q=filters(),events=r.events;
    const choice=(k,title,choices)=>'<select class="inp compact" data-query="'+k+'" aria-label="'+esc(t(title))+'"><option value="">'+esc(t(title))+'</option>'+
      choices.map(([value,text])=>'<option value="'+esc(value)+'" '+(q[k]===value?"selected":"")+'>'+esc(text)+'</option>').join("")+'</select>';
    const names=id=>current().revision.roles.find(x=>x.id===roleFor(id))?.name || short(id);
    const bar='<div class="dock-filter">'+choice("actor","role",r.instances.map(a=>[a.id,names(a.id)]))+
      choice("task","obsTask",r.tasks.map(x=>[x.taskId,short(x.taskId)+" · "+x.name]))+
      choice("type","obsType",[...new Set(events.map(x=>x.type))].sort().map(k=>[k,k]))+
      choice("message","dock.comms",[...new Set(r.messages.map(m=>m.type))].map(k=>[k,k]))+
      choice("version","obsVersion",[...new Set(events.map(x=>String(x.liveVersion||1)))].map(k=>[k,"Live v"+k]))+'</div>';
    const rows=events.filter(e=>(!q.actor || [e.agentId,e.previous,e.from,e.to,e.parentId,...(e.recipients||[]),...(e.agents||[])].includes(q.actor)) &&
      (!q.message || e.messageType===q.message) && (!q.task || e.taskId===q.task || e.taskIds?.includes(q.task)) && (!q.type || e.type===q.type) && (!q.version || String(e.liveVersion||1)===q.version));
    if (!rows.length) return bar+note(t("dock.noEvents"));
    const msgs=new Map(r.messages.map(m=>[m.id,m]));
    const show=e=>{
      const m=e.type==="message.sent" && msgs.get(e.messageId);
      const advice=e.type==="human.guidance" && r.tasks.find(x=>x.taskId===e.taskId)?.advice?.find(a=>a.id===e.requestId);
      const evidence=e.entryId && r.results.find(v=>v.id===e.entryId);
      return (m?messageRow(m):"")+details("#"+e.sequence+" · "+date(e.at)+" · v"+(e.liveVersion||1)+" · "+
        (e.agentId?names(e.agentId)+" · ":"")+e.activity,{...e,...(evidence?{evidence}:{}),...(advice?{advice}:{}),...(m?{message:m}:{})})
        .replace("<details ",'<details data-event="'+esc(e.type)+'" ');
    };
    const index=state.replayIndex??events.length-1,event=events[index];
    const seek=replay?'<div class="row"><span id="eventIndex">'+(index+1)+' / '+events.length+'</span><input class="grow" id="seek" aria-label="'+
      esc(t("dock.replay"))+'" type="range" min="0" max="'+(events.length-1)+'" value="'+index+'"></div>':"";
    const selected=replay && rows.includes(event)?event:null;
    return bar+seek+(selected?show(selected).replace("<details data-event","<details open data-event"):"")+
      rows.slice().reverse().filter(e=>e!==selected).map(e=>(replay?b("obsSeek","#"+e.sequence,String(e.sequence),"btn sm ghost"):"")+show(e)).join("");
  }
  function mount() {
    for (const el of document.querySelectorAll("[data-query]")) el.onchange=()=>{
      filters()[el.dataset.query]=el.value;
      render();
    };
  }
  function mcpDialog() {
    const p=current().project;
    modal("MCP",note(t("obsMcpNote"))+note(p.root||t("local"))+
      (p.root?b("obsMcpConnect",t("obsConnect")):"")+current().mcp.map(s=>{
        const status=note(s.executable+" · "+s.status+" · v"+s.revision);
        if (s.status!=="ready") return status;
        return status+note(new Date(s.expiresAt).toLocaleString())+row(b("obsMcpRefresh",t("obsRefresh"),s.id),
          b("obsMcpDisconnect",t("obsDisconnect"),s.id))+s.items.map((x,i)=>details(x.type+" · "+x.name,x)+
          (x.type==="mcp" && !s.expired?b("obsMcpBind",t("obsBind")+" · "+x.name,[s.id,i].join("|")):"")).join("");
      }).join("")+b("settings",t("config")));
  }
  async function action(name,arg) {
    if (name.startsWith("obsMcp") && !readOnly()) {
      const [server,i]=arg.split("|"),s=current().mcp.find(x=>x.id===server);
      if (name==="obsMcpBind") {
        const item=s.items[Number(i)];
        return modal(t("obsBind"),note(t("obsMcpNote"))+details(item.name,item).replace("<details ","<details open "),async()=>{
          await call("mcp-bind",{server,revision:s.revision,name:item.name,confirm:true});
          await refresh();mcpDialog();
        },"obsBind");
      }
      if (name!=="obsMcp") await call("mcp-"+name.slice(6).toLowerCase(),{server,confirm:true});
      await refresh();return mcpDialog();
    }
    if (name==="obsTrace") {
      const r=run();
      state.query={run:r.runId,...(arg.startsWith("@")?{actor:arg.slice(1)}:{task:arg})};
      state.open=true;render();document.getElementById("stream").scrollTop=0;return;
    }
    if (name==="obsSeek") {
      state.replayIndex=run().events.findIndex(x=>x.sequence===Number(arg));
      render();document.getElementById("stream").scrollTop=0;return;
    }
    const p=current().project;
    if (name==="obsRevision") {
      const {revision,diff}=await call("project-revision",{revision:Number(arg)||p.version});
      const v=revision.version;
      const jump=n=>b("obsRevision","v"+n,String(n),"btn sm");
      const cat=window.OrgCatalog;
      const topoHtml=cat?'<div class="tpl-detail-topo" style="height:124px">'+cat.projectTopo(revision,{w:440,h:122})+'</div>':"";
      const diffItems=cat?cat.summarizeDiff(diff,revision):[];
      const diffSummary=diffItems.length?'<div class="diff-list">'+diffItems.map(it=>'<div class="diff-item"><b>'+esc(it.title)+'</b><span>'+esc(it.detail)+'</span></div>').join("")+'</div>':note(t("empty"));
      return modal(p.name+" · v"+v,topoHtml+
        '<div class="frow"><small style="color:var(--ink-2)">'+esc(date(revision.at))+' · '+revision.roles.length+' '+(CO.lang==="zh"?"位成员":"members")+'</small><div class="row">'+(v>1?jump(v-1):"")+(v<p.version?jump(v+1):"")+'</div></div>'+
        diffSummary+details(t("diff"),diff)+details(t("config"),revision),null,"close",{size:"default"});
    }
    if (readOnly()) return;
    if (name==="obsAdvise") {
      const r=run(),x=r.tasks.find(v=>v.taskId===arg);
      const target={runId:r.runId,agentId:x.recipient,taskId:arg,assignment:x.assignment.version,
        count:x.advice?.length||0,requestId:crypto.randomUUID(),confirm:true,liveVersion:current().evolution?.version||1};
      return modal(t("obsAdvise"),note(x.name+" · "+arg)+note(t("obsNotice"))+field("message","obsAdvise","","required maxlength=400"),
        async f=>{await call("advise",{...target,message:f.get("message")});sheet.close();await refresh();},"send");
    }
    const r=p.roles.find(x=>x.id===arg);
    if (name==="obsWorkflow") return workflow(r);
    if (name==="obsCopy") return modal(t("libCopy"),field("name","name",r.name+" · "+t("libCopy"),"required maxlength=90"),
      f=>preview({action:"duplicate",role:r.id,name:f.get("name")}),"preview");
  }
  return {planned,node,frame,primary,controls,inspect,usage,feed,action,mount};
};
