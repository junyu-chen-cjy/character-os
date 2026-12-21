"use strict";
// Organization Studio chrome. Project, run and role data always come from the
// controller's latest snapshot. This layer owns only UI selection and drafts.
window.createOrganizationUI = function({state,esc,t,L,b,ic,call,request,notify,modal,note,row,
  current,render,refresh,onCanvas,isLive,readOnly,chosen,plan,preview,showRun}) {
  const $=id=>document.getElementById(id);
  const button=(key,glyph,label,arg="",cls="icon-btn",text=false,attrs="")=>
    `<button type="button" class="${cls}" data-action="${key}" data-arg="${esc(arg)}" title="${esc(label)}" aria-label="${esc(label)}" ${attrs}>${ic(glyph,cls==="tb"?17:16)}${text?`<span>${esc(label)}</span>`:""}</button>`;
  const item=(key,glyph,label,arg)=>button(key,glyph,label,arg,"row-item",true);
  const sep='<div class="div"></div>';
  function projects(){
    const el=$("projects"),d=current();
    const list=d.projects.filter(x=>!!x.archived===state.archived && x.name.toLowerCase().includes(state.search.trim().toLowerCase()));
    el.innerHTML=list.map(x=>`<div class="project ${x.id===d.project?.id?"current":""}">
      <button class="row-item" data-action="${x.archived?"restore":"project"}" data-arg="${esc(x.id)}" title="${esc(x.name)}">
      ${ic(x.archived?"refresh":"folder",15)}<span class="grow">${esc(x.name)}</span><small>${x.archived?L("恢复","Restore"):esc(status(x.state))}</small></button>
      ${x.archived?"":button("projectOptions","more",L("项目操作","Project actions"),x.id)}</div>`).join("") ||
      `<small class="no-project">${L("暂无项目","No projects")}</small>`;
  }
  function status(code) {
    return ({running:L("运行中","Running"),queued:L("排队中","Queued"),paused:L("已暂停","Paused"),
      failed:L("失败","Failed"),completed:L("已完成","Done"),cancelled:L("已取消","Cancelled")})[code]||code||"";
  }
  function chrome(){
    const d=current(),p=d.project,win=$("app");
    win.classList.toggle("expanded",state.side);
    $("side").inert=!state.side;
    const scroll=$("projects")?.scrollTop||0;
    $("side").innerHTML=`<div class="panel-head"><b>${state.archived?L("已归档","Archived"):L("项目","Projects")}</b>
      ${button("archives",state.archived?"folder":"archive",state.archived?L("全部项目","All projects"):L("归档项目","Archives"))}
      ${button("side","panel",L("收起项目","Collapse projects"))}</div>
      <label class="search-box">${ic("search",15)}<input id="projectSearch" value="${esc(state.search)}" placeholder="${L("搜索项目","Search projects")}"></label>
      <div class="project-list" id="projects"></div>
      <div class="side-foot">${item("newSpace","plus",L("新建项目","New project"))}${item("chat","spark",L("个人 Agent","Personal Agent"))}</div>`;
    projects();$("projects").scrollTop=scroll;
    $("projectSearch").oninput=e=>{state.search=e.target.value;projects();};
    $("toolbar").innerHTML=`<div class="l">${button("side","panel",L("项目","Projects"),"","icon-btn",false,`id="sideBtn" aria-expanded="${state.side}"`)}
      ${p?`<button class="proj-btn" data-action="projectMenu" id="projectMenu"><b>${esc(p.name)}</b>${ic("chev",13)}</button>`:`<b>${L("新建项目","New project")}</b>`}</div>
      <div class="c">${p?`<div class="seg big" id="modeSeg">${button("tab","edit",L("编辑","Edit"),"planned",state.tab==="planned"?"on":"",true)}
      ${button("tab","play",L("运行","Run"),"live",isLive()?"on":"",true)}</div>`:""}</div>
      <div class="r"><button class="ai-pill" data-action="connections" id="connectionBtn">${ic("bolt",15)}${L("AI 连接","AI connections")}${ic("chev",12)}</button></div>`;
    const tools=[
      ["page","user",L("角色库","Role library"),"nav.library"],["page","grid",L("团队模板","Team templates"),"nav.lab"],null,
      ["metrics","activity",L("遥测","Telemetry")],["messages","thread",L("团队通信","Team messages")],["results","box",L("项目成果","Project results")],null,
      ["devices","monitor",L("设备与远程连接","Devices & remote")],["preferences","settings",L("设置","Settings")]];
    const label=state.tools?L("收起工具栏","Collapse dock"):L("展开工具栏","Expand dock");
    const dock=$("dock");
    dock.classList.toggle("closed",!state.tools);
    dock.innerHTML=[["toolsDock",state.tools?"chevr":"dock",label],...(state.tools?tools:[])].map(tool=>{
      if (!tool) return "<i></i>";
      const [act,glyph,title,arg]=tool;
      const disabled=!p && ["messages","results"].includes(act);
      return `<button class="icon-btn" data-action="${act}" data-arg="${arg||""}" aria-label="${title}" data-tip="${title}" ${disabled?"disabled":""}>${ic(glyph,18)}</button>`;
    }).join("");
  }
  function home(){
    const mode=(v,glyph,title,sub)=>`<button class="mode" data-action="new" data-arg="${v}"><span class="mi">${ic(glyph,20)}</span><b>${title}</b><small>${sub}</small></button>`;
    return `<section class="home"><div class="home-in"><h1>${L("你想让团队完成什么？","What should your team accomplish?")}</h1>
      <p class="sub">${L("描述最终目标，选择组队方式。","Describe your goal and choose how to build the team.")}</p>
      <div class="goalbox"><textarea rows="3" id="homeGoal" maxlength="600" placeholder="${L("描述你想得到的成果","Describe the outcome you want")}">${esc(state.homeGoal)}</textarea></div>
      <div class="modes">${mode("automatic","spark",L("AI 自动组队","Let AI assemble"),L("授权后生成组织提案","Review a proposal after authorization"))}
      ${mode("template","grid",L("使用现成团队","Use a ready-made team"),L("从团队模板开始","Start from a team template"))}
      ${mode("manual","users",L("自己组队","Build my own"),L("从空白画布添加成员","Add members to an empty canvas"))}</div></div></section>`;
  }
  function card(n){
    const code=n.status;
    const model=n.model || n.provider || t("default");
    const desc=isLive()?[n.title,n.task].filter(Boolean).join(" · "):n.duty||t("driver."+n.driver);
    const color=({1:254,2:186,3:215})[n.layer];
    return `${button("member","chat",L("成员对话","Member conversation"),n.id,"node-chat")}
      <div class="n-top"><span class="av" style="--s:26px;--h:${color}">${esc(Array.from(n.name)[0])}</span>
      <div class="n-tt"><b>${esc(n.name)}</b><span class="n-ai" title="${esc(model)}"><i style="background:var(--accent)"></i>${esc(model)}</span></div>
      ${isLive() && code==="running"?'<i class="pulse"></i>':""}</div>
      <p class="n-duty" title="${esc(desc)}">${esc(desc)}</p>
      ${state.editable?`<i class="handle" title="${L("拖动建立通信","Drag to connect")}"></i>`:""}`;
  }
  function mission(edit,count){
    const {project:p,run,busy,scheduling}=current();
    const frozen=!edit || !!p.design || !!p.production;
    const goal=frozen?plan()?.goal||p.goal||p.name:state.goalDraft??p.goal??"";
    const locked=busy || ["queued","running","paused"].includes(run?.state) ||
      ["waiting","paused","unknown","reserved","running"].includes(scheduling?.jobs[0]?.state);
    const main=edit?button("launch","play",L("启动","Start"),"","btn pri",true,locked||!count?"disabled":""):
      !isLive() ? b("tab",L("返回编辑","Back to edit"),"planned","btn pri"):
      button("toggle","activity",L("运行记录","Run log"),"","btn",true);
    const live=isLive()&&run?`<small class="run-state">${esc(status(run.state))}</small>`:"";
    return `<div id="mission" class="float mission-wrap"><div class="mission">${ic("target",17)}
      <input id="goalIn2" maxlength="600" value="${esc(goal)}" placeholder="${L("描述最终目标","Describe your goal")}" ${frozen?"readonly":""}>
      ${live}${main}</div></div>
      ${count?"":`<div class="empty-hint"><div><h3>${edit?L("从第一位成员开始","Start with your first member"):t("noRun")}</h3>
        ${edit?row(b("planner",t("planner")),b("add",t("tb.newRole"))):b("tab",L("返回编辑","Back to edit"),"planned")}</div></div>`}
      ${isLive()&&run?`<div class="actchip">${button("toggle","activity",L("动态","Activity")+" · "+run.events.length,"","chip-btn",true)}</div>`:""}`;
  }
  function tools(edit){
    const tool=(key,glyph,title,arg="",on=false)=>button(key,glyph,title,arg,"tb"+(on?" on":""),key==="fly");
    return `<div class="float toolbar" id="cvTools">${tool("clear","cursor",L("选择","Select"),"",!state.linking)}
      ${edit?tool("fly","plus",L("添加成员","Add member"))+tool("connect","link",L("建立通信","Connect"),"",!!state.linking):
        tool("results","box",L("项目成果","Project results"))}<i class="sep"></i>
      ${tool("layoutMenu",state.layout==="free"?"topology":"layers",L("布局","Layout"))}${tool("fit","fit",t("cv.fitTip"))}
      <i class="sep"></i>${tool("zoom","minus",t("cv.zoomOut"),"0.82")}<span class="zv" id="zlabel"></span>${tool("zoom","plus",t("cv.zoomIn"),"1.22")}</div>`;
  }
  function picker(){
    return `<aside class="pop member-picker"><label class="search-box">${ic("search")}<input id="flyQ" placeholder="${esc(t("fly.search"))}"></label>
      <div id="flyList"></div>${item("add","plus",t("tb.newRole"))}</aside>`;
  }
  function secondary(content){
    return `<button class="pop-bg" data-action="home" aria-label="${t("close")}"></button><aside class="modal catalog catalogue">
      ${button("home","x",t("close"),"","icon-btn catalogue-close")}${content}</aside>`;
  }
  function guidance(actor,task,model,directGuide){
    if(!actor || !task)return note(t("noRun"));
    const advice=task.advice||[];
    const canAdvise=task.canAdvise && !readOnly();
    const native=task.program?.guidance;
    const context=[model,task.name,task.state].filter(Boolean).join(" · ");
    return note(context)+
      (native?.message?note(native.message):"")+
      advice.map(a=>`<div class="live-msg">${esc(a.message)}</div>`).join("")+
      (directGuide?note(L("仅指导当前会话","Guide the current session only"))+directGuide:
        canAdvise?note(t("obsNotice"))+b("obsAdvise",t("obsAdvise"),task.taskId,"btn primary"):
        note(L("当前任务不支持实时指导。","Live guidance is unavailable for this task.")))+
      b("pane",L("查看工作记录","View work log"),"overview","btn ghost");
  }
  function pop(html,anchor="dock",pos="right"){
    const host=$("popover"),rect=$(anchor)?.getBoundingClientRect();
    host.innerHTML=`<button class="pop-bg" data-action="dismiss" aria-label="${t("close")}"></button><div class="pop options">${html}</div>`;
    const el=host.lastElementChild;
    const left=pos==="bottom"?rect.left:pos==="above"?(rect.left+rect.right-el.offsetWidth)/2:rect.left-el.offsetWidth-10;
    const top=pos==="bottom"?rect.bottom+8:pos==="above"?rect.top-el.offsetHeight-10:rect.top;
    el.style.left=Math.max(10,Math.min(innerWidth-el.offsetWidth-10,left))+"px";
    el.style.top=Math.max(10,Math.min(innerHeight-el.offsetHeight-10,top))+"px";
  }
  const actions={
    dismiss(){},
    archives(){state.archived=!state.archived;state.search="";chrome();},
    toolsDock(){state.tools=!state.tools;chrome();},
    newSpace(){
      if (innerWidth<1060) state.side=false;
      Object.assign(state,{view:"nav.canvas",runId:null,selected:null,open:false,tab:"planned",homeGoal:"",flyout:false});
      return refresh(null);
    },
    projectOptions(id){
      const x=current().projects.find(v=>v.id===id);
      modal(x.name,row(b("project",L("打开项目","Open project"),id),b("archive",L("归档项目","Archive project"),id)));
    },
    async archive(id){
      const x=current().projects.find(v=>v.id===id);
      await call("archive",{id,version:x.version,listingVersion:x.listingVersion,archived:true});
      $("sheet").close();
      if (id!==current().project?.id) return refresh();
      const next=current().projects.find(v=>v.id!==id&&!v.archived);
      if(next)return request("project",next.id);
      return actions.newSpace();
    },
    async restore(id){
      const x=current().projects.find(v=>v.id===id);
      await call("archive",{id,version:x.version,listingVersion:x.listingVersion,archived:false});
      request("project",id);
    },
    projectMenu(){
      const {project:p,evolution}=current();
      pop(item("title","edit",L("项目名称与目标","Name and goal"))+item("settings","settings",L("项目设置","Project settings"))+
        item("resources","shield",L("预算与备用策略","Budget & fallback"))+
        item("planner","spark",t("mode."+p.mode))+
        item("change","bolt",t("change"))+sep+
        item("obsRevision","history",L("架构版本","Architecture versions"),String(p.version))+
        item("page","activity",L("运行与回放","Runs & replay"),"nav.runs")+
        (isLive()?(evolution?item("evShow","layers",t("ev")+(evolution.requests.some(x=>x.state==="pending")?" •":"")):""):item("evPolicy","layers",t("evPolicy")))+
        (p.blueprint?item("tab","grid",t("template"),"template"):"")+
        (p.roles.length?item("blueprint","bookmark",L("保存团队模板","Save team template")):"")+
        sep+item("archive","archive",L("归档项目","Archive project"),p.id),"projectMenu","bottom");
    },
    title(){
      const p=current().project;
      modal(L("项目名称与目标","Name and goal"),`<label>${t("name")}<input name="name" required maxlength="90" value="${esc(p.name)}"></label>
        <label>${t("task")}<textarea name="goal" maxlength="600" ${p.design||p.production?"disabled":""}>${esc(state.goalDraft??p.goal)}</textarea></label>`,
        f=>preview({action:"title",name:f.get("name"),goal:f.get("goal")?.trim()||undefined}),"preview");
    },
    launch(){
      const p=current().project;
      if (state.goalDraft?.trim() && state.goalDraft.trim()!==p.goal) return actions.title();
      if (p.mode==="automatic" && !p.design) return request("planner");
      if (p.roles.length===1 && !p.design) {
        const r=p.roles[0];
        state.selected=r.id;
        if(r.driver!=="api"){
          if(p.root && r.files.length && (r.driver==="programmable" || r.provider==="codex" && r.model && r.readOnly))
            return request("start",r.driver==="programmable" && r.provider==="codex"?"guidance":"review");
          notify(t("externalPlan"));
          return request("node",r.id);
        }
        if(!current().profiles.length){
          notify(t("noModel"));
          return actions.preferences();
        }
        return request("start","api");
      }
      return request("start","hybrid");
    },
    layoutMenu(){
      pop(item("layout","layers",L("分层视图","Layers"),"layers")+item("layout","topology",L("自由拓扑视图","Free"),"free")+
        sep+item("arrange","tidy",L("自动排列","Auto arrange"))+item("mini","grid",t("cv.miniTip")),"cvTools","above");
    },
    async connections(){
      const clients=await call("connections");
      pop(`<div class="pop-h"><b>${L("本机 AI 连接","Local AI connections")}</b></div>`+
        clients.map(c=>`<div class="client"><b>${esc(c.id==="codex"?"Codex":"Antigravity")}</b>
          ${note(c.running?L("客户端运行中","Client running"):c.installed?L("已安装 · 未运行","Installed · Not running"):L("未检测到客户端","Client not detected"))}
          ${note(c.integrated&&c.enabled?L("观测已启用","Observation enabled"):L("观测未启用","Observation off"))}</div>`).join("")+
        note(L("执行授权按任务检查。","Execution authorization is checked per task."))+
        item("surface","settings",L("管理连接","Manage connections"),"agents")+item("connections","refresh",L("重新检测","Check again")),"connectionBtn","bottom");
    },
    surface(target){return call("surface",{target});},
    metrics(){return actions.surface("telemetry");},
    preferences(){
      pop(item("surface","key",L("模型与 API","Models & API"),"models")+item("surface","settings",L("通用设置","General settings"),"general")+
        item("surface","memory",L("个人记忆","Personal memory"),"memory")+item("surface","pet",L("桌面伙伴","Companion"),"character")+
        item("page","shield",t("tb.tools"),"tb.tools")+sep+item("theme","sun",L("切换外观","Toggle theme"))+item("lang","globe",L("English","简体中文"))+
        item("help","help",t("help")));
    },
    devices(){return actions.surface("general");},
    messages(){
      if(!current().run)return notify(t("noRun"));
      if(!isLive())return showRun();
      return request("dock","dock.comms");
    },
    results(){
      const run=current().run;
      if(!run)return notify(t("noRun"));
      const records=run.results.map(r=>`<div class="live-msg">${esc(r.verification)} · ${esc(r.body)}</div>`).join("");
      modal(L("项目成果","Project results"),note(run.runId)+ (records||note(t("empty")))+
        run.artifacts.map(a=>`<details><summary>${esc(a.name||a.id)}</summary><pre>${esc(JSON.stringify(a,null,2))}</pre></details>`).join(""));
    },
    async member(id){
      const d=current();
      if(!d.run?.instances.some(a=>a.binding?.key===id)) return notify(L("此成员还没有关联的运行会话。","No run session for this member."));
      if(!isLive()){state.tab="live";state.dock="dock.comms";state.linking=null;}
      Object.assign(state,{selected:id,inspector:true,pane:"guidance",open:false});
      render();
    }
  };
  document.addEventListener("input",e=>{
    if(e.target.id==="homeGoal")state.homeGoal=e.target.value;
    if(e.target.id==="goalIn2")state.goalDraft=e.target.value;
  });
  return {chrome,home,mission,card,tools,picker,secondary,guidance,actions};
};
