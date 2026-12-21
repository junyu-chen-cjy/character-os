"use strict";
window.createPlannerPanel=function({sheet,t,L,ic,b,esc,field,select,check,note,row,details,modal,notify,call,refresh,showProject,current}) {
  const scopes=["roles","duties","layers","models","links","ownership","dependencies","strategy"];
  const humanError=code=>({
    PLANNER_TIMEOUT:L("规划耗时过长已超时，你可以重新尝试或切换其他 AI。","Team assembly timed out. Retry or choose another AI."),
    PAID_NOT_AUTHORIZED:L("使用 API 组建团队需要你的明确付费授权。","Explicit API authorization is required to assemble with an API model."),
    RESTRICTED_REQUIRED:L("使用 Antigravity 规划需要确认受限模式说明。","Please confirm Antigravity restricted-mode notice."),
    PROFILE_REQUIRED:L("尚未配置可用 API 模型，请先在设置中连接。","No API model configured. Connect one in Settings first."),
    MODEL_UNAVAILABLE:L("所选模型当前不可用，请检查 AI 连接或切换模型。","Selected model is currently unavailable."),
    ADAPTER_UNAVAILABLE:L("未检测到本机客户端或适配器不可用。","Local client adapter is unavailable."),
    PLANNER_BUSY:L("当前已有正在进行的组队请求，请稍候。","Another assembly request is already in progress."),
    OUTPUT_FORMAT_ERROR:L("规划结果格式未通过校验，请重试或换一个模型。","The generated team failed format validation. Please retry or try another model."),
    LOCKED_TEMPLATE:L("当前团队结构已锁定，无法直接覆盖。","This team structure is locked."),
  })[code] || L("自动组队未能完成，你的目标已保留，可调整后重试。","Could not assemble the team. Your goal has been kept — adjust and retry.");

  const progressHtml=(goal,step)=>{
    const steps=[
      L("理解最终目标","Understanding your goal"),
      L("生成角色与协作结构","Building team roles & links"),
      L("校验并生成到画布草稿","Validating & placing on draft canvas"),
    ];
    return `<div class="gen-progress">
      <div class="gen-ic">${ic("spark",22)}</div>
      <p class="goalq">“${esc(goal)}”</p>
      <div class="gsteps">${steps.map((s,i)=>`<div class="gs ${i<step?"done":i===step?"cur":""}"><span>${i<step?ic("check",12):i===step?'<i class="pulse"></i>':""}</span>${esc(s)}</div>`).join("")}</div>
    </div>`;
  };

  const selector=(name,settings)=>{
    const choices=[["codex","Codex"],["antigravity","Antigravity"],["api","API"]];
    const currentVal=settings?.driver==="api"?"api":(settings?.provider||"codex");
    return `<label class="fld-lbl">${esc(L("规划所使用的 AI","AI for team assembly"))}<select name="${name}" class="inp">${choices.map(([k,v])=>
      `<option value="${esc(k)}" ${k===currentVal?"selected":""}>${esc(v)}</option>`).join("")}</select></label><div id="${name}Binding"></div>`;
  };

  async function configure(name,settings,data) {
    const form=sheet.querySelector("form"), provider=form?.elements[name]?.value;
    const box=form?.querySelector("#"+name+"Binding");
    if (!provider || !box) return;
    box.innerHTML=note(L("正在检测可用模型…","Checking available models…"));
    const api=provider==="api";
    try {
      const options=api?data.profiles.filter(x=>x.hasKey!==false).map(x=>({...x,efforts:x.supportedEfforts || []})):
        await call("planner-options",{provider});
      if (!box.isConnected || form.elements[name].value!==provider) return;
      if (!options.length) throw Error(t(api?"noModel":"unavailable"));
      const key=api?"profileId":"model";
      const choices=options.map(x=>[x[key],api?x.name+" · "+x.model:x.model+(x.pool?" · "+x.pool:"")]);
      box.innerHTML=select(name+"Model",api?"profile":"model",choices,settings?.[key])+"<div></div>";
      const model=box.querySelector("select");
      (model.onchange=()=>{
        const m=options[model.selectedIndex];
        const effortChoices=(m.efforts||[]).map(v=>[v,v]);
        if (api) effortChoices.unshift(["",t("default")]);
        box.lastElementChild.innerHTML=effortChoices.length?select(name+"Effort","effort",effortChoices,settings?.effort):"";
        model.dataset.model=m.model;
        model.dataset.pool=m.pool || "";
      })();
    } catch(e) {
      box.innerHTML=`<p class="note warning">${esc(L("当前 AI 不可用：","Unavailable: ")+humanError(e.message))}</p>`;
    }
  }

  function showFailure(mode,goal,errorCode,diagnostics) {
    const diag=diagnostics?details(L("技术诊断详情","Technical diagnostics"),{error:errorCode,diagnostics}):"";
    modal(L("自动组队未能完成","Team assembly failed"),
      `<p class="note warning">${esc(humanError(errorCode))}</p>`+
      `<div class="sc-card"><small style="color:var(--ink-3)">${L("已保留你的目标","Your goal is preserved")}</small><div style="font-size:12.5px;color:var(--ink)">${esc(goal)}</div></div>`+
      diag,
      null,"close",{
        size:"small",
        footer:`<button type="button" class="btn" data-action="close">${esc(L("关闭","Close"))}</button>`+
          b("planConfig",L("调整配置重试","Retry assembly"),mode,"btn pri","spark"),
      });
  }

  function configurePanel(mode,goal) {
    const {project:p,planner:d,...data}=current();
    if (!p) return;
    const isDraftFlow=p.lifecycle==="draft" && !(data.history?.length) && mode==="automatic";
    const c=d?.request.config||{};
    const goalText=goal||d?.request.goal||p.goal||"";
    const formBody=
      `<label class="fld-lbl">${esc(L("最终目标","Final goal"))}<textarea name="goal" rows="2" required maxlength="600" placeholder="${esc(L("一句话描述你想让团队完成什么","Describe what the team should deliver"))}">${esc(goalText)}</textarea></label>`+
      selector("primary",c.primary)+
      '<div id="consent"></div>'+
      note(isDraftFlow
        ? L("组队完成后将直接生成到画布草稿，你可自由修改后再启动。规划器所用模型与生成成员的执行资源相互独立。","The assembled team will be placed directly on your draft canvas to review and edit before launch. Planner model selection is independent from member execution resources.")
        : t("dataPlan"));
    modal(isDraftFlow?L("AI 自动组队","Let AI assemble"):(t("planner")+" · "+t("mode."+mode)),formBody,async f=>{
      const config={};
      const goalVal=String(f.get("goal")||"").trim();
      if (!goalVal) throw Error(L("请先输入最终目标","Please describe the final goal"));
      const provider=f.get("primary");
      const el=form.elements.primaryModel;
      if (!el) throw Error(L("请先选择一个可用模型","Select an available model first"));
      config.primary={model:el.dataset.model,effort:f.get("primaryEffort") || null,
        ...(provider==="api"?{driver:"api",profileId:el.value}:{driver:"programmable",provider,pool:el.dataset.pool})};
      Object.assign(config,{calls:1,timeout:90,tokens:32000,cost:32000,failure:"stop",
        scope:scopes.filter(k=>!p.production||p.production.scope.includes(k)),locked:[],tools:[],profiles:[],
        digestTool:false,library:false,wait:false,varyEffort:false,templates:false});
      if (!config.scope.length) throw Error(t("scopeNote"));
      const q={requestId:crypto.randomUUID(),mode,goal:goalVal,constraints:d?.request.constraints||"",config,
        allowApi:f.has("allowApi"),restricted:f.has("restricted"),confirm:true,revision:d?.revision || 0};

      let step=0;
      const paintProgress=()=>modal(L("AI 正在组建团队","AI is assembling your team"),progressHtml(goalVal,step),null,"close",{size:"small"});
      paintProgress();
      const waiting=sheet.firstElementChild;
      const ticker=setInterval(()=>{
        if (step<1 && sheet.open) {
          step=1;
          const body=sheet.querySelector(".m-b");
          if (body) body.innerHTML=progressHtml(goalVal,step);
        }
      },900);

      let res;
      try {
        res=await call("planner-request",q);
      } catch(e) {
        clearInterval(ticker);
        if (sheet.open) showFailure(mode,goalVal,e.message);
        return;
      } finally {
        clearInterval(ticker);
      }
      if (current().project?.id!==p.id) return;

      // Streamlined direct-to-canvas flow strictly limited to unlaunched drafts!
      if (isDraftFlow) {
        if (res?.state==="proposed" && !res.stale && res.valid!==false) {
          step=2;
          const body=sheet.querySelector(".m-b");
          if (body) body.innerHTML=progressHtml(goalVal,step);
          try {
            await call("planner-accept",{requestId:res.id,revision:res.revision,confirm:true});
            if (sheet.open) sheet.close();
            await showProject(p.id);
            notify?.(L("团队已直接生成到画布草稿，可自由调整后启动","Team generated on your draft canvas — edit freely then launch"));
            return;
          } catch(e) {
            if (sheet.open) showFailure(mode,goalVal,e.message,res.diagnostics);
            return;
          }
        }
        await refresh();
        if (res?.state==="waiting") {
          modal(L("等待资源就绪","Waiting for resources"),
            note(L("当前所选规划 AI 额度暂不可用，已排队等待并在恢复后自动继续。","Selected planner quota is temporarily unavailable. Queued until available.")),
            null,"close",{size:"small"});
          return;
        }
        showFailure(mode,goalVal,res?.error||"INVALID_PROPOSAL",res?.diagnostics);
        return;
      }

      // Non-draft / launched project adaptation preserves explicit proposal review & governance
      await refresh();
      if (sheet.open && waiting.isConnected) panel();
    },isDraftFlow?"next":"requestPlan",{size:"small"});

    const form=sheet.querySelector("form");
    const submitBtn=form.querySelector("[type=submit]");
    if (isDraftFlow && submitBtn) submitBtn.textContent=L("开始组建团队","Assemble team");
    const consent=()=>{
      const provider=form.elements.primary.value;
      form.querySelector("#consent").innerHTML=
        (provider==="api"?check("allowApi",t("apiPlan"),false):"")+
        (provider==="antigravity"?check("restricted",t("hybridRestricted"),false):"");
    };
    form.elements.primary.onchange=()=>{consent();void configure("primary",null,data);};
    void configure("primary",c.primary,data);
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
        note([m.provider,m.effort].filter(Boolean).join(" · "))+'</div></details>';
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
    if (d) body+=note(status(d.state)+" · v"+d.version)+
      (d.error?note(humanError(d.error)):"")+(d.stale?note(t("planStale")):"")+
      (d.reason?note(d.reason):"");
    if (d?.conflict) body+=d.conflict.issues.map(note).join("")+d.conflict.alternatives.map(x=>
      note(["KEEP_TEMPLATE","REVIEW_SCOPE"].includes(x)?t(x):x)).join("");
    if (d?.proposal) {
      const v=d.proposal;
      body+=note(v.rationale)+(v.analysis?assessment(d):v.roles.map(r=>note([r.layer,r.name,r.binding,r.responsibility].join(" · "))).join(""))+
        note(v.criteria.join(" · "))+note(v.supervision)+v.risks.map(note).join("");
    }
    if (pending) body+=row(b("planEdit",t("edit")),b("planReject",t("reject")));
    else if (d?.state==="waiting") body+=note(d.reason)+row(b("planner",t("state")),b("planCancelWait",t("cancel")));
    else if (busy) body+=note(t("noRetry"))+b("planner",t("state"));
    else body+=row(b("planConfig",t("mode.automatic"),"automatic","btn pri"),b("planTemplates",t("mode.template")),b("planManual",t("mode.manual")))+
      (p.mode==="template" && p.blueprint && (!p.production || p.production.scope.length)?b("planConfig",t("adaptPlan"),"template"):"")+
      (p.mode==="manual"?b("planConfig",t("assistPlan"),"manual"):"")+b("settings",t("config"));
    modal(t("planner"),body,pending?async()=>{
      await call("planner-accept",{requestId:d.id,revision:d.revision,confirm:true});
      await showProject(p.id);
    }:null,"save");
  }
  async function action(name,arg) {
    const {project:p,planner:d}=current();
    if (name==="planner") {
      await refresh();
      if (p?.lifecycle==="draft" && !current().history?.length && !["proposed","waiting","planning","discovering"].includes(current().planner?.state)) {
        return configurePanel("automatic",p.goal||"");
      }
      return panel();
    }
    if (name==="planConfig") return configurePanel(arg);
    if (name==="planReject" || name==="planCancelWait") {
      await call(name==="planReject"?"planner-reject":"planner-cancel-wait",{requestId:d.id,revision:d.revision});
      await refresh();return panel();
    }
    if (name==="planEdit") {
      const proposal=structuredClone(d.proposal);
      const html=proposal.roles.map((r,i)=>field("name"+i,"name",r.name,"required maxlength=90")+
        field("work"+i,"planDuty",r.responsibility,"maxlength=300")).join("");
      modal(t("edit"),html,async f=>{
        proposal.roles.forEach((r,i)=>Object.assign(r,{name:f.get("name"+i),responsibility:f.get("work"+i)}));
        await call("planner-revise",{requestId:d.id,revision:d.revision,proposal});
        await refresh();panel();
      },"preview");
    }
  }
  return {action,configurePanel,status};
};
