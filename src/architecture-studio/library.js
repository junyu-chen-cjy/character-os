"use strict";
// Team cards instantiate projects. Role cards open an isolated definition draft.
window.createLibraryPanel=function({sheet,state,t,L,b,ic,esc,field,note,row,modal,notify,call,refresh,current,members,showProject,chosen,render}){
  const roles=()=>[...(current().presets||[]),...(current().library||[])];
  const list=kind=>kind==="role"?roles():current().templates||[];
  const label=v=>(CO.lang==="zh"?v.title:v.en)||v.name;
  const ref=(kind,v)=>[kind,v.id,v.version].join("|");
  const close=()=>`<button class="icon-btn" data-action="home" aria-label="${esc(t("close"))}">${ic("x",16)}</button>`;
  const more=(kind,v)=>`<button class="icon-btn library-more" data-action="libMore" data-arg="${esc(ref(kind,v))}" aria-label="${L("更多","More")}">•••</button>`;
  let query="",draft=null;
  function roleGrid(){
    const group=(items,title)=>{
      const cards=items.filter(r=>(label(r)+" "+r.name+" "+r.responsibility).toLowerCase().includes(query.toLowerCase())).map(r=>
        `<div class="library-item"><button class="role-card" data-action="libRole" data-arg="${esc(ref("role",r))}">
          <span class="card-top">${OrgCatalog.avatarHtml(r,28)}<b class="grow">${esc(label(r))}</b></span>
          <span class="summary">${esc(r.responsibility)}</span></button>${more("role",r)}</div>`).join("");
      return cards?`<div class="sec">${title}</div><div class="role-grid">${cards}</div>`:"";
    };
    return group(current().library,L("我的角色","My roles"))+group(current().presets,L("预置角色","Built-in roles"))||note(L("没有匹配的角色","No matches"));
  }
  function listing(kind){
    if(state.view==="role.detail")return roleModal();
    if(kind==="role")return `<div class="m-h"><h2>${L("角色库","Role library")}</h2>${close()}</div>
      <div class="lib-tools"><input class="inp" id="libFind" data-bind="library" value="${esc(query)}" placeholder="${L("搜索角色或职责","Search roles or duties")}">
      ${b("libNew",L("新建角色","New role"),"","btn pri","plus")}</div>
      <div class="library" id="roleGrid">${roleGrid()}</div><footer class="m-f">${b("libImport",L("导入","Import"),kind,"btn ghost")}</footer>`;
    const cards=list(kind).slice().sort((a,b)=>Number(!!a.builtin)-Number(!!b.builtin)).map(v=>
      `<div class="library-item"><button class="tpl" data-action="libTemplate" data-arg="${esc(ref(kind,v))}">${OrgCatalog.templateTopo(v)}
        <b>${esc(label(v))}${v.builtin?"":`<span class="tagx">${L("我的","Mine")}</span>`}</b>
        <small>${esc(v.fit)}</small><span class="cnt">${v.slots.length} ${L("位成员","members")}</span></button>${more(kind,v)}</div>`).join("");
    return `<header class="m-h"><h2>${L("团队模板","Team templates")}</h2>${close()}</header>
      <div class="tpl-grid">${cards}</div><footer class="m-f">${b("libImport",L("导入","Import"),kind,"btn ghost")}</footer>`;
  }

  function blocked(){
    const {project:p,run,busy,scheduling}=current();
    if(!p)return L("请先打开一个项目。","Open a project first.");
    if(!current().structureEditable)return L("当前团队结构已固定，无法添加成员。","This team has a fixed structure.");
    if(p.roles.length>=12)return L("团队已达到成员上限。","This team is full.");
    if(busy||["queued","running","paused"].includes(run?.state)||["waiting","reserved","paused","running","unknown"].includes(scheduling?.jobs[0]?.state))
      return L("执行结束后可添加成员。","Wait until the run finishes.");
    if(state.tab==="template"||state.runId||state.dock==="dock.replay")return L("请先返回编辑视图。","Switch to Edit first.");
    return "";
  }
  function openRole(r){
    const ai=r?.roleDefaults?.ai||(r?.driver&&r.driver!=="api"?r.provider:r?.profileId?"api":"auto");
    draft={source:r?.id,revision:r?.version,mine:r&&!r.builtin,project:current().project?.id,advanced:false,
      models:[],value:{
        name:r?.name||"",duty:r?.responsibility||"",prompt:r?.card?.method||r?.responsibility||"",
        ai,model:r?.profileId||r?.model||"",effort:r?.effort||"",budget:r?.card?.calls||6,
        sub:!!r?.card?.managed,read:!!r?.roleDefaults?.read,spend:r?.roleDefaults?.spend??(ai==="api"?false:null)
      }};
    state.view="role.detail";render();
    if(!r)document.querySelector(".role-form .name-in")?.focus();
  }
  function redraw(){
    const form=document.querySelector(".role-form");
    if(!form)return;
    const top=form.scrollTop;
    form.closest(".role-edit").innerHTML=roleModal();
    document.querySelector(".role-form").scrollTop=top;
  }
  // roleModal / roleFields(n,true) from org-studio. No member IDs or autosave
  // handlers are bound to this form. Only Save and Add cross a write boundary.
  function roleModal(){
    const d=draft,n=d.value,why=blocked();
    const ai=[["auto",L("自动","Auto")],["codex","Codex","#10a37f"],["antigravity","Antigravity","#4a7cf6"],["api","API","var(--accent)"]];
    const chip=(key,id,on,body,disabled=false)=>`<button class="pill ${on?"on":""}" data-action="${key}" data-arg="${id}" aria-pressed="${!!on}" ${disabled?"disabled":""}>${body}</button>`;
    const access={choice:n.ai,read:n.read?"on":"off",write:"unsupported",net:"unsupported",run:"unsupported",
      spend:["auto","api"].includes(n.ai)?n.spend?"on":"off":"unsupported"};
    return `<div class="m-h"><button class="back-link" data-action="libBack">${ic("chevr",13)}${L("角色库","Role library")}</button>${close()}</div>
      <div class="m-b role-form"><div class="card-top">${OrgCatalog.avatarHtml(n,30)}
        <input class="name-in" data-bind="name" maxlength="90" placeholder="${L("角色名称","Role name")}" value="${esc(n.name)}" spellcheck="false"></div>
      <div class="fld"><label>${L("使用的 AI","AI")}</label><div class="pills">
        ${ai.map(([id,title,hue])=>chip("libAI",id,n.ai===id,(hue?`<i class="d" style="background:${hue}"></i>`:ic("spark",13))+title)).join("")}</div></div>
      <div class="fld"><label>${L("负责什么","Responsibility")}</label><textarea data-bind="duty" rows="2" maxlength="300">${esc(n.duty)}</textarea></div>
      <div class="fld"><label>Prompt</label><textarea data-bind="prompt" rows="6" maxlength="420">${esc(n.prompt)}</textarea></div>
      <div class="fld"><label>${L("允许它","Allowed to")}</label><div class="pills">${members.defaultPills(access)}</div>
        ${n.read?note(L("加入时需单独选择授权文件。","Choose a file when joining a team.")):""}</div>
      <button class="adv-t ${d.advanced?"open":""}" data-action="libAdvanced" aria-expanded="${d.advanced}">${ic("chevr",13)}${L("高级","Advanced")}</button>
      ${d.advanced?advanced(d):""}</div>
      ${why?`<p class="note join-reason">${esc(why)}</p>`:""}
      <div class="m-f">${b("libSave",d.mine?L("保存修改","Save changes"):L("存为我的角色","Save as my role"),"",why?"btn pri":"btn","bookmark")}
        ${b("libJoin",L("加入当前团队","Add to team"),"","btn pri","plus",why?"disabled":"")}</div>`;
  }
  function advanced(d){
    const n=d.value,api=n.ai==="api",auto=L("自动","Auto");
    const options=api?current().profiles.filter(m=>m.hasKey!==false):d.models;
    const key=api?"profileId":"model",m=options.find(v=>v[key]===n.model);
    const levels=m?.supportedEfforts||m?.efforts||[];
    const sel=(name,label,items)=>`<div class="row"><span>${label}</span><select class="sel" data-bind="${name}">
      ${items.map(([v,title])=>`<option value="${esc(v)}" ${v===n[name]?"selected":""}>${esc(title)}</option>`).join("")}</select></div>`;
    return `<div class="adv">${n.ai==="auto"?"":sel("model",L("模型","Model"),[[n.model&&!m?n.model:"",n.model&&!m?n.model:auto],...options.map(x=>[x[key],api?x.name+" · "+x.model:x.model])])}
      ${levels.length?sel("effort",L("推理强度","Reasoning"),[["",auto],...levels.map(v=>[v,v])]):""}
      ${sel("budget",L("任务预算","Task budget"),Array.from({length:Math.max(6,n.budget)},(_,i)=>[i+1,i+1+L(" 次调用"," calls")]))}
      <div class="row"><span>${L("允许创建子代理","May spawn subagents")}</span><button class="switch ${n.sub?"on":""}" role="switch" aria-checked="${n.sub}" data-action="libSub"><i></i></button></div></div>`;
  }

  let loading=false;
  async function createTeam(source,revision){
    if(loading||state.view!=="tb.templates")return;
    const previous=current().draft;
    const apply=async()=>{
      if(loading)return;
      loading=true;
      try{
        const next=await call("draft",{goal:previous?.goal||state.homeGoal.trim(),source,revision,
          replace:previous?.id,expected:previous?.version,confirm:!!previous?.modified});
        state.homeGoal="";
        localStorage.removeItem("org-new-goal");
        if(sheet.open)sheet.close();
        state.goalDraft=null;
        await showProject(next.id);
        document.getElementById("goalIn2")?.focus();
      }finally{loading=false;}
    };
    if(previous?.modified)return modal(L("替换草稿团队？","Replace draft team?"),
      note(L("将保留目标，替换草稿中的成员、关系和团队配置。历史项目不受影响。","Keep the goal and replace the draft’s members, links and settings. Existing projects are unaffected.")),apply,"save");
    return apply();
  }
  function editDraft(event){
    const el=event.target;
    if(el.id==="libFind"){
      query=el.value;
      document.getElementById("roleGrid").innerHTML=roleGrid();
      return;
    }
    if(!draft||!el.closest(".role-form"))return;
    const k=el.dataset.bind;
    if(!["name","duty","prompt","model","effort","budget"].includes(k))return;
    draft.value[k]=k==="budget"?Number(el.value):el.value;
    if(k==="model"){draft.value.effort="";redraw();}
  }
  document.addEventListener("input",editDraft);
  document.addEventListener("change",e=>{if(e.target.matches(".role-form select"))editDraft(e);});
  async function showModels(){
    const d=draft,provider=d.value.ai;
    if(!d.advanced||!["codex","antigravity"].includes(provider))return;
    const models=await call("library-models",{provider});
    if(draft===d&&state.view==="role.detail"&&d.value.ai===provider){
      d.models=models.filter(x=>!x.disabled&&!x.exhausted&&x.efforts?.length);
      redraw();
    }
  }
  async function add(args,point,defaults){
    if(loading)return;
    const why=blocked();
    if(why)return notify(why);
    const project=current().project;
    const apply=async()=>{
      if(loading||current().project!==project)throw Error("VERSION_CONFLICT");
      loading=true;
      try{
        await members.save("add",null,{...args,layer:point?.layer,confirm:defaults?.spend===true},point);
        if(state.view==="nav.canvas")draft=null;
        if(sheet.open)sheet.close();
      }finally{loading=false;}
    };
    if(defaults?.spend)return modal(L("允许使用 API 额度？","Allow API usage?"),
      note(L("运行时可能产生费用，仍受项目预算限制。","Runs may incur charges within the project budget.")),apply,"save");
    return apply();
  }
  function quick(id,point){
    if(!id)return add({name:L("新成员","New member")},point);
    const r=roles().find(x=>x.id===id);
    if(!r)throw Error("VERSION_CONFLICT");
    return add({source:r.id,revision:r.version,requestRead:!!r.roleDefaults?.read},point,r.roleDefaults);
  }
  async function commit(join){
    const d=draft;
    if(!d||loading)return;
    if(!d.value.name.trim())return notify(L("请填写角色名","Name this role"));
    const args={definition:structuredClone(d.value),source:d.source,revision:d.revision};
    if(join){
      if(d.project!==current().project?.id)throw Error("VERSION_CONFLICT");
      return add(args,null,args.definition);
    }
    loading=true;
    try{
      await call("library-save",{kind:"role",...args,confirm:true,...(d.mine?{item:d.source,expected:d.revision}:{})});
      if(draft===d&&state.view==="role.detail"){state.view="nav.library";query="";draft=null;}
      await refresh();notify(L("已保存至我的角色","Saved to My roles"));
    }finally{loading=false;}
  }
  async function save(kind,value,extra={}){
    await call("library-save",{kind,value,...extra,confirm:true});
    if(sheet.open)sheet.close();
    await refresh();
    notify(L("已保存","Saved"));
  }
  async function action(name,arg="",point){
    const [kind,item,version]=arg.split("|"),revision=Number(version),q={kind,item,revision};
    if(name==="libTemplate")return createTeam(item,revision);
    if(name==="libBack"){draft=null;state.view="nav.library";return render();}
    if(name==="libNew")return openRole(null);
    if(name==="libRole"){
      const role=roles().find(r=>r.id===item&&r.version===revision);
      if(!role)throw Error("VERSION_CONFLICT");
      return openRole(role);
    }
    if(name==="libSave"||name==="libJoin")return commit(name==="libJoin");
    if(name==="libAI"){
      if(draft.value.ai===arg)return;
      Object.assign(draft.value,{ai:arg,model:"",effort:"",spend:arg==="api"?false:null});
      draft.models=[];redraw();return showModels();
    }
    if(name==="libAdvanced"){
      draft.advanced=!draft.advanced;redraw();
      if(draft.advanced)document.querySelector(".role-form .adv")?.scrollIntoView({block:"nearest"});
      return showModels();
    }
    if(name==="libSub"){draft.value.sub=!draft.value.sub;return redraw();}
    if(name==="libPermission"&&["read","spend"].includes(arg)){draft.value[arg]=!draft.value[arg];return redraw();}
    if(name==="libSaveRole")return save("role",null,{member:chosen().id});
    if(name==="libCapture"){
      const value=await call("library-capture",{kind});
      const fork=current().project.production?.needsRebuild;
      const own=list(kind).find(v=>!v.builtin&&v.name===value.name);
      if(fork&&own)value.name=value.name.slice(0,75)+L(" 副本"," copy");
      return modal(L("保存为团队模板","Save as team template"),field("name","name",value.name,"required maxlength=90 autofocus")+
        (current().project.production?.needsRebuild?note(L("将按现有依赖与职责生成新模板。请检查分工与审阅关系，使用新模板创建项目后再启动。","Review responsibilities and dependencies. Create a new project from this template before running.")):"")+
        (own&&!fork?note(L("同名保存将为此模板添加新版本。","Saving under the same name adds a version.")):""),
        f=>{
          const nextName=String(f.get("name")||"").trim();
          const existing=list(kind).find(v=>!v.builtin&&v.name===nextName);
          if(fork&&existing)return notify(L("请为新团队选择不同名称。","Choose a new team name."));
          return save(kind,{...value,name:nextName,title:nextName},existing?{item:existing.id,expected:existing.version}:{});
        },"save");
    }
    if(name==="libImport"){
      const input=document.createElement("input");
      input.type="file";input.accept=".json";
      input.onchange=async()=>{
        try{
          const file=input.files[0];
          if(!file)return;
          if(file.size>131072)throw Error(L("文件过大","File too large"));
          const value=await call("library-import",{kind,document:JSON.parse(await file.text())});
          modal(L("导入","Import"),note(value.name),()=>save(kind,value),"save");
        }catch(err){notify(err.message);}
      };
      return input.click();
    }
    if(name==="libExport")return call("library-file-save",q);
    const v=await call("library-read",q);
    if(name==="libMore")return modal(label(v)+" · v"+revision,row(
      b("libExport",L("导出","Export"),arg),
      revision>1?b("libMore",L("上一版","Previous version"),[kind,item,revision-1].join("|")):"",
      kind==="template"?b("libTemplate",L("使用","Use"),arg):"",
      v.builtin?"":b("libDelete",L("删除","Delete"),arg)),null);
    if(name==="libDelete")return modal(L("确认删除？","Delete?"),note(label(v)),async()=>{
      await call("library-delete",{kind,item,expected:revision,confirm:true});sheet.close();await refresh();
    },"remove");
  }
  return {roles,listing,action,quick,reset(){draft=null;query="";},
    panelClass:()=>state.view==="tb.templates"?"teams":state.view==="role.detail"?"role-edit":"catalog"};
};
