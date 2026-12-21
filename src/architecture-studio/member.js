"use strict";
// Organization Studio's renderInspector / roleFields. Only binding metadata
// crosses the bridge. The server owns effective permissions and model selection.
window.createMemberInspector=function({L,esc,ic,current,call,state,modal,note,request,notify,refresh,render}){
  const choices=new Map();
  const panels={};
  const button=(action,arg,label,body,attrs="")=>`<button type="button" class="icon-btn" data-action="${action}" data-arg="${esc(arg)}" aria-label="${esc(label)}" title="${esc(label)}" ${attrs}>${body}</button>`;
  const join=(k,r)=>r.id+"."+k;
  const permissions=()=>[
    ["read","file",L("读取文件","Read files")],["write","edit",L("编辑文件","Edit files")],
    ["run","terminal",L("运行命令","Run commands")],["net","globe",L("联网","Use internet")],
    ["spend","bolt",L("动用 API 额度","Spend API credit")]
  ];
  function pill(r,a,[key,glyph,label],library=false){
    const status=a[key],on=status==="on",disabled=!["on","off"].includes(status);
    const info=status==="limited"?L("受项目限制","Limited by project"):disabled?L("暂不支持","Unsupported"):
      library?(on?L("默认开启","On by default"):L("默认关闭","Off by default")):
      on?L("已授权","Allowed"):L("未授权","Not allowed");
    const hint=key==="read"&&r.driver==="api"?L("仅校验所选文件摘要","Digest of selected file only"):
      key==="write"?L("仅限另行批准的隔离副本","Separately approved isolated copy only"):"";
    const title=[label,info,hint].filter(Boolean).join(" · ");
    return `<button type="button" class="pill perm ${on?"on":""}" data-action="${library?"libPermission":"permission"}" data-arg="${key}" data-state="${status}"
      title="${esc(title)}" aria-label="${esc(title)}" aria-pressed="${on}" ${disabled?"disabled":""}>${ic(glyph,13)}${label}${status==="limited"?ic("lock",12):""}</button>`;
  }
  function roleFields(r,a){
    const {project:p}=current(),ai=a.choice;
    const prompt=!!panels[join("prompt",r)],adv=!!panels[join("adv",r)];
    const locked=p.production && !p.production.canvasDraft && !p.production.scope.includes("duties");
    const aiPills=[["auto",L("自动","Auto")],["codex","Codex","#10a37f"],["antigravity","Antigravity","#4a7cf6"],["api","API","var(--accent)"]];
    const needsFile=ai!=="auto"&&ai!=="api"&&!r.files.length;
    return `<div class="fld"><label>${L("使用的 AI","AI")}</label><div class="pills">
      ${aiPills.map(([id,label,hue])=>`<button class="pill ${ai===id?"on":""}" data-action="memberAI" data-arg="${id}" aria-pressed="${ai===id}">${hue?`<i class="d" style="background:${hue}"></i>`:ic("spark",13)}${label}</button>`).join("")}</div>
      ${ai==="auto"?note(L("符合条件的单文件审阅优先用订阅，其他任务需授权 API。","Eligible single-file reviews prefer subscriptions. Other tasks need API consent.")):
        needsFile?note(L("此任务需要选择可复核的文件。","Choose a file to review.")):
        ai==="api"&&!current().profiles.some(m=>m.hasKey!==false)?note(L("请先在设置中连接 API 模型。","Connect an API model in Settings.")):""}</div>
      <div class="fld"><label>${L("负责什么","Responsibility")}</label><textarea data-bind="duty" rows="2" maxlength="300" ${locked?"readonly":""}>${esc(r.responsibility)}</textarea></div>
      <div class="fld"><button class="adv-t ${prompt?"open":""}" data-action="memberPanel" data-arg="prompt" aria-expanded="${prompt}">${ic("chevr",13)}Prompt</button>
        ${prompt?`<textarea data-bind="prompt" rows="6" maxlength="420" ${locked?"readonly":""}>${esc(r.card?.method||"")}</textarea>`:""}</div>
      <div class="fld"><label>${L("允许它","Allowed to")}</label><div class="pills">${permissions().map(k=>pill(r,a,k)).join("")}</div>
        ${a.read==="on" && r.driver==="api"?note(L("仅校验已选文件的摘要","Only checks the selected file’s digest")):""}</div>
      <button class="adv-t ${adv?"open":""}" data-action="memberPanel" data-arg="adv" aria-expanded="${adv}">${ic("chevr",13)}${L("高级","Advanced")}</button>
      ${adv?advanced(r,a):""}`;
  }
  function advanced(r,a){
    const {project:p,profiles}=current();
    const ai=a.choice,api=ai==="api";
    const list=api?profiles.filter(m=>m.hasKey!==false):(choices.get(ai)||[]).filter(m=>!m.disabled&&!m.exhausted&&m.efforts?.length);
    const key=api?"profileId":"model";
    const selected=list.find(m=>m[key]===r[key]);
    const levels=selected?.efforts||selected?.supportedEfforts||[];
    const fields=(label,control)=>`<div class="row"><span>${label}</span>${control}</div>`;
    const select=(field,values,active,extra="")=>`<select class="sel" data-member="${field}" ${extra}>${values.map(([v,label])=>`<option value="${esc(v)}" ${active===v?"selected":""}>${esc(label)}</option>`).join("")}</select>`;
    const job=p.design?.jobs.find(j=>j.role===r.id);
    const from=new Set([job?.parent,...(p.design?.delegations||[]).filter(e=>e.to===r.id).map(e=>e.from)]);
    const reports=p.roles.filter(x=>from.has(x.id)).map(x=>x.name);
    const reporting=job && !job.parent && reports.length<=1 && current().structureEditable?
      select("reportsTo",[["",L("未指定","Unassigned")],...p.roles.filter(x=>x.id!==r.id).map(x=>[x.id,x.name])],
        p.design.delegations.find(e=>e.to===r.id)?.from||""):`<em class="v">${esc(reports.join("、")||L("未指定","Unassigned"))}</em>`;
    const auto=L("自动","Auto");
    const opts=list.map(m=>[m[key],api?m.name+" · "+m.model:m.model]);
    if(!selected)opts.unshift([r[key]||"",ai==="auto"?auto:r.model||L("默认","Default")]);
    return `<div class="adv">
      ${fields(L("模型","Model"),ai==="auto"?auto:select("model",opts,r[key],!list.length?"disabled":""))}
      ${fields(L("推理强度","Reasoning"),ai!=="auto" && levels.length?select("effort",[...(api?[["",auto]]:[]),...levels.map(v=>[v,v])],r.effort||""):ai==="auto"?auto:r.effort||"—")}
      ${fields(L("任务预算","Task budget"),a.budget?select("budget",Array.from({length:Math.max(6,a.budget)},(_,i)=>[i+1,(i+1)+L(" 次调用"," calls")]).filter(([n])=>n>=(job?.calls||1)),a.budget):L("遵循项目预算","Project budget"))}
      ${fields(L("允许创建子代理","May spawn subagents"),`<button class="switch ${a.sub?"on":""}" data-action="memberSub" role="switch" aria-checked="${a.sub}" title="${L("仅限组织托管的子代理","Organization-managed agents only")}" ${p.design?.jobs.some(j=>j.parent===r.id)?"disabled":""}><i></i></button>`)}
      ${fields(L("汇报给","Reports to"),reporting)}</div>`;
  }
  function inspector(r){
    const {project:p,memberAccess}=current();
    const locked=p.production && !p.production.canvasDraft && !p.production.scope.includes("duties");
    const fixed=!current().structureEditable;
    return `<div class="insp-h">${OrgCatalog.avatarHtml(r,30)}<input class="name-in" data-bind="name" value="${esc(r.name)}" maxlength="90" spellcheck="false" ${locked?"readonly":""}>
      ${button("member",r.id,L("对话","Chat"),ic("chat",16))}${button("remove",r.id,L("移除","Remove"),ic("trash",15),fixed?"disabled":"")}
      ${button("insp","",L("关闭","Close"),ic("x",15))}</div>
      <div class="insp-b" id="ibody" data-target="${esc(r.id)}">${roleFields(r,memberAccess[r.id])}</div>
      <div class="insp-f"><button class="btn" data-action="saveMember">${ic("bookmark",14)}${L("存为我的角色","Save as my role")}</button>
      <button class="btn ghost" data-action="duplicateMember" ${fixed?"disabled":""}>${ic("copy",14)}${L("复制","Duplicate")}</button></div>`;
  }

  // Serialize patches. Each patch targets the original project/role and the
  // last revision acknowledged by the host. Never retry a stale edit blindly.
  let tail=Promise.resolve(),latest=tail,pending=0,pointer,release;
  document.addEventListener("pointerdown",()=>{
    if(document.activeElement?.matches("#insp [data-bind],#goalIn2")){
      released();
      pointer=new Promise(resolve=>{release=resolve;});
    }
  },true);
  function released(){
    const done=release;
    if(!done)return;
    pointer=release=null;
    setTimeout(done,0);
  }
  window.addEventListener("pointerup",released,true);
  window.addEventListener("pointercancel",released,true);
  window.addEventListener("blur",released);
  const queued=new Map();
  function save(field,value,extra={},point){
    const {project:p}=current(),role=state.selected;
    const id=p.id, key=(extra.role||role)+"."+field+(extra.permission||"");
    queued.set(key,value);
    pending++;
    const job=tail.then(async()=>{
      // p is the snapshot captured at the gesture. Only earlier accepted
      // patches from this same queue may advance its expected revision.
      if(current().project?.id!==id||current().project.version!==p.version)throw Error("VERSION_CONFLICT");
      const result=await call("member-change",{field,value,role,...extra,id,version:p.version});
      if(!result)return;
      if(current().project?.id===id){
        if(current().project.version>result.version)throw Error("VERSION_CONFLICT");
        p.version=current().project.version=result.version;
        if(field==="goal" && state.goalDraft===value)state.goalDraft=null;
        if(field==="add"){
          state.tab="planned";state.open=false;state.dock="dock.comms";state.linking=null;
          state.view="nav.canvas";state.inspector=true;state.flyout=false;
          state.selected=result.roles.at(-1).id;
          if(point)state.positions.set(id+":"+state.selected,point);
        }
      }
    }).finally(async()=>{
      if(queued.get(key)===value)queued.delete(key);
      try{
        if(pending===1 && current().project?.id===id){
          // A blur can precede the next click by an entire IPC round trip.
          // Keep that target alive until the browser has dispatched the click.
          if(pointer)await pointer;
          if(pending===1)await refresh(id);
        }
      }finally{pending--;}
    });
    latest=job;
    tail=job.catch(()=>{});
    return job;
  }
  async function act(name,arg,r){
    const a=current().memberAccess[r.id];
    switch(name){
      case "memberPanel":{
        const k=join(arg,r);
        panels[k]=!panels[k];render();
        if(arg==="adv"&&panels[k]&&["codex","antigravity"].includes(a.choice)){
          const list=await call("member-models",{provider:a.choice});
          choices.set(a.choice,list);
          if(state.selected===r.id && panels[k])render();
        }
        return;
      }
      case "memberAI":{
        if((queued.get(r.id+".ai")??a.choice)===arg)return;
        await save("ai",arg);
        if(state.selected===r.id && panels[join("adv",r)] && ["codex","antigravity"].includes(arg)){
          choices.set(arg,await call("member-models",{provider:arg}));
          if(state.selected===r.id)render();
        }
        return;
      }
      case "memberSub":return save("sub",!(queued.get(r.id+".sub")??a.sub));
      case "permission":{
        if(!["on","off"].includes(a[arg]))return;
        const key=r.id+".permission"+arg;
        const on=!(queued.get(key)??(a[arg]==="on"));
        const project=current().project;
        const apply=()=>{
          if(state.selected!==r.id || current().project!==project)throw Error("VERSION_CONFLICT");
          return save("permission",on,{permission:arg,confirm:true});
        };
        if(on&&["write","spend"].includes(arg))return modal(arg==="write"?L("允许编辑文件？","Allow file edits?"):L("允许使用 API 额度？","Allow API usage?"),
          note(arg==="write"?L("仅可在另行批准的副本中写入，发布仍需核验。","Only separately approved copies may be edited."):L("运行时可能产生费用，仍受项目预算限制。","Runs may incur charges within the project budget.")),
          async()=>{await apply();document.getElementById("sheet").close();},"save");
        return apply();
      }
    }
  }
  let goalTimer;
  document.addEventListener("input",event=>{
    const el=event.target;
    if(el.id!=="goalIn2"||el.readOnly||current().project?.lifecycle!=="draft")return;
    clearTimeout(goalTimer);
    if(!event.isComposing)goalTimer=setTimeout(()=>{
      if(el.isConnected&&document.activeElement===el)el.dispatchEvent(new Event("change",{bubbles:true}));
    },450);
  });
  document.addEventListener("change",event=>{
    const el=event.target;
    if(!state.editable)return;
    if(el.id==="goalIn2" && !el.readOnly){
      const value=el.value.trim();
      clearTimeout(goalTimer);
      if((value||current().project.lifecycle==="draft")&&value!==(current().project.goal||"")&&
        queued.get(state.selected+".goal")!==value)save("goal",value).catch(err=>{
        state.goalDraft=null;
        render();
        notify(err.message);
      });
      return;
    }
    if(!el.closest("#insp"))return;
    const field=el.dataset.bind||el.dataset.member;
    if(field)save(field,field==="budget"?Number(el.value):el.value.trim()).catch(err=>notify(err.message));
  });
  const defaultPills=a=>permissions().map(k=>pill({},a,k,true)).join("");
  return {inspector,defaultPills,act,save,wait:()=>latest,busy:()=>pending>0};
};
