"use strict";
(() => {
  const $ = id => document.getElementById(id);
  const cat = window.OrgCatalog;
  const esc = text => String(text ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const t = id => CO.t(id.includes(".") && !id.startsWith("h.") ? id : "live." + id);
  const L = (zh, en) => CO.lang === "zh" ? zh : en;
  const date = at => new Date(at).toLocaleString(CO.lang === "zh" ? "zh-CN" : "en");
  const b = (action, label, arg = "", cls = "btn", icon = "", attrs = "") =>
    `<button type="button" class="${cls}" data-action="${action}" data-arg="${esc(arg)}" ${attrs}>${icon ? I(icon, 15) : ""}${esc(label)}</button>`;
  const icon = (action, label, glyph) =>
    `<button type="button" class="icon-btn" data-action="${action}" title="${esc(label)}" aria-label="${esc(label)}">${ic(glyph, 16)}</button>`;
  const row = (...items) => `<div class="row">${items.join("")}</div>`;
  const note = body => `<p class="note">${esc(body)}</p>`;
  const pre = data => `<pre>${esc(JSON.stringify(data, null, 2))}</pre>`;
  const details = (title, data) => `<details class="fold"><summary>${esc(title)}</summary><div class="fold-body">${pre(data)}</div></details>`;
  const field = (name, label, value = "", attrs = "") =>
    `<label class="fld-lbl">${esc(t(label))}<input name="${name}" value="${esc(value)}" ${attrs}></label>`;
  const select = (name, label, choices, current) =>
    `<label class="fld-lbl">${esc(t(label))}<select name="${name}" class="inp">${choices.map(([k, v]) =>
      `<option value="${esc(k)}" ${k === current ? "selected" : ""}>${esc(v)}</option>`).join("")}</select></label>`;
  const check = (name, label, on, value = "yes") =>
    `<label class="chk"><input type="checkbox" name="${name}" value="${esc(value)}" ${on ? "checked" : ""}><span>${esc(label)}</span></label>`;
  const help = key => `<button type="button" class="icon-btn" data-action="help" data-arg="${esc(key)}" title="${esc(t(key))}" style="width:24px;height:24px">${ic("help", 14)}</button>`;
  const state = {
    view: "nav.canvas", tab: "planned", layout: "layers", inspector: false,
    homeGoal:localStorage.getItem("org-new-goal")||"", side: innerWidth >= 1240, tools: innerWidth >= 740, search: "", archived: false,
    pane: "overview", flyout: false, rel: { comm: true, own: true, delegate: true },
    camera: null, mini: false, replayIndex: null, replayPlaying: false, selected: null, runId: null,
    dock: "dock.comms", drawerTab: "comms", commFilter: "all", expandedMsgs: {}, open: false, positions: new Map(), linking: null,
  };
  let replayTimer = null;
  function stopReplayTimer() {
    if (replayTimer) { clearInterval(replayTimer); replayTimer = null; }
    state.replayPlaying = false;
  }
  let data = {}, p, run, sequence = 0, drawing = false;
  let hostEnv = {
    embedded: new URLSearchParams(location.search).get("workbench") === "embedded",
    managedByWorkbench: new URLSearchParams(location.search).get("workbench") === "embedded",
  };
  const sheet = $("sheet");

  const theme = () => {
    const resolved = hostEnv.effectiveTheme || localStorage.getItem("as-theme") ||
      (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
    document.documentElement.dataset.theme = resolved;
  };
  function syncWorkbenchChrome() {
    if ($("app")) $("app").dataset.window = hostEnv.managedByWorkbench ? "standalone" : "";
  }
  function applyHostEnv(env) {
    if (!env || typeof env !== "object") return;
    const previousMode = hostEnv.embedded;
    const previousLang = CO.lang;
    const prevTeleAt = hostEnv.openTelemetryAt || 0;
    hostEnv = { ...hostEnv, ...env };
    if (hostEnv.effectiveTheme) {
      localStorage.setItem("as-theme", hostEnv.effectiveTheme);
      document.documentElement.dataset.theme = hostEnv.effectiveTheme;
    }
    if (typeof hostEnv.lang === "string" && hostEnv.lang) {
      const targetLang = hostEnv.lang.toLowerCase().startsWith("zh") ? "zh" : "en";
      if (CO.lang !== targetLang) CO.setLang(targetLang);
    }
    syncWorkbenchChrome();
    if (hostEnv.openTelemetryAt && hostEnv.openTelemetryAt !== prevTeleAt) {
      telemetryCenter?.show?.();
    }
    if (data?.projects && (previousMode !== hostEnv.embedded || previousLang !== CO.lang)) {
      render();
      if (telemetryCenter?.isOpen?.()) telemetryCenter.render();
    }
  }

  const isLive = () => state.tab === "live";
  const templateView = () => state.tab === "template" && state.templateBase?.id === p?.id && !!state.templateBase;
  const readOnly = () => templateView() || !!state.runId || state.dock === "dock.replay";
  const historic = () => isLive() && state.dock === "dock.replay" && state.replayIndex != null && data.evolution?.history.find(h => h.version === (run.events[state.replayIndex]?.liveVersion || 1));
  const plan = () => {
    if (!isLive()) return templateView() ? state.templateBase : p;
    const h = historic();
    if (!h) return data.revision;
    return {
      ...data.revision,
      roles: h.roles.map(r => {
        const existing = data.revision.roles.find(v => v.id === r.id);
        const binding = run.instances.find(a => a.id === r.agent)?.binding;
        const spec = run.specs.find(s => s.id === binding?.specId && s.version === binding?.version);
        return existing || { ...r, driver: spec?.driver?.kind, provider: spec?.driver?.provider, files: [] };
      }),
    };
  };
  const instance = id => isLive() && run?.instances.find(a => a.binding?.key === id);
  const roles = () => (plan()?.roles || []).filter(r => !isLive() || instance(r.id));
  const chosen = () => roles().find(r => r.id === state.selected);
  const args = extra => ({ id: p?.id, version: p?.version, ...extra });
  const scope = () => ({ runId: run.runId, agentId: instance(state.selected)?.id });

  function notify(text) {
    if(!text)return;
    if(text.startsWith("HARD_REQUIREMENT:"))text=L("此 AI 无法保证当前的只读或子代理限制，已保留原配置。","This AI cannot enforce the required restrictions. Previous settings retained.");
    text=({
      VERSION_CONFLICT:L("项目版本已更新，已同步最新状态，请重试。","Project updated. Synced latest state, please retry."),
      MODEL_UNAVAILABLE:L("该模型当前不可用，请检查 AI 连接。","Model unavailable. Check AI connections."),
      PROFILE_REQUIRED:L("请先在设置中连接可用的 API 模型。","Connect an API model in Settings first."),
      API_DISABLED:L("项目或成员未允许使用 API 额度。","API usage is disabled by the project or member."),
      CHILD_SCOPE:L("子代理的权限或路径范围不能超过其所属管理者。","Subagent permissions or paths cannot exceed its manager."),
      MANAGED_DENIED:L("只有 API 角色支持托管子代理；Codex / Antigravity 由其客户端内部管理子代理。","Only API roles can own managed subagents; Codex / Antigravity manage their own internal agents."),
      DUPLICATE_EDGE:L("这两位成员之间已存在该关系。","This relationship already exists between these two members."),
      INVALID_LINK:L("不能将成员连接到自身。","Cannot connect a member to itself."),
      DEPENDENCY_CYCLE:L("汇报、子代理或任务依赖不能形成循环。","Reporting, ownership, or task dependencies cannot form a cycle."),
      API_AUTH_REQUIRED:L("当前没有可用的订阅额度，本次自动分配需要授权按预算调用 API。","No available subscription quota; auto-assignment requires approval to use API within budget."),
      CLEAR_STANDBYS:L("已有固定备用绑定，无法自动改派。","An existing standby binding prevents reassignment."),
      PROJECT_BUDGET:L("可用调用预算不足，请在项目设置中调高预算。","Insufficient call budget. Adjust budget in Project settings."),
      PROJECT_BUSY:L("运行中暂时无法编辑。","Editing is locked during a run."),
      INVALID_ROLE:L("请使用不同的成员名称。","Choose a unique name."),
      INVALID_ORGANIZATION:L("组织结构无效，请检查成员数量与连接关系。","Invalid organization structure. Check members and connections."),
      PROJECT_ROOT_IN_USE:L("此文件夹已关联其他项目。","This folder belongs to another project."),
      FILE_SCOPE:L("该操作涉及受控工作区文件，请先在项目中关联有效目录或授权目标文件。","This workspace file action requires an authorized project folder or file."),
      PERMISSION_SCOPE:L("当前角色或项目未开放该项能力。","This capability is not enabled for the current role or project."),
      RUN_BUSY:L("运行期间无法修改此配置。","This setting is locked during a run."),
      LOCKED_TEMPLATE:L("固定工作流模板不允许此项修改。","This change is locked by the workflow template."),
      BINDING_SCOPE:L("当前权限与所选 AI 不兼容。","Incompatible access for this AI."),
    })[text]||text;
    if (sheet.open && $("error")) { $("error").textContent = text; return; }
    const toast = document.createElement("div");
    toast.className = "toast";
    toast.textContent = text;
    $("toasts").replaceChildren(toast);
    setTimeout(() => toast.remove(), 4000);
  }
  const handle = fn => async e => { try { await fn(e); } catch (err) { notify(err.message); } };
  async function call(action, extra) {
    const result = await architecture.command(action, args(extra));
    if (result.error) throw new Error(result.error);
    return result.value;
  }

  async function refresh(id = p?.id, poll = false) {
    const seq = ++sequence;
    const next = await call("snapshot", { id, runId: state.runId });
    if (seq !== sequence || (poll && (sheet.open || drawing || members.busy()))) return;
    if (poll && next.run?.cursor === run?.cursor && next.busy === data.busy && !!next.waiting === !!data.waiting
      && !next.run?.tasks.some(x => x.program?.preview !== run?.tasks.find(y => y.taskId === x.taskId)?.program?.preview)
      && next.planner?.revision === data.planner?.revision && next.project.version === p.version && next.error === data.error
      && next.run?.runId === run?.runId
      && next.scheduling?.jobs[0]?.revision === data.scheduling?.jobs[0]?.revision) return;
    if (!data.projects && !id && (next.projects.length||next.draft)) {
      const saved = localStorage.getItem("as-project");
      const active = next.projects.filter(x => !x.archived);
      const target = saved==="new"&&!next.draft ? null :
        active.find(x=>x.id===saved)||next.draft||active[0];
      state.view = "nav.canvas";
      if (target && next.project?.id !== target.id) return refresh(target.id);
    }
    if (!poll && next.project?.id) localStorage.setItem("as-project", next.project.id);
    const switched = p?.id !== next.project?.id;
    const prevRunId = run?.runId;
    const prevRunState = run?.state;
    data = next; p = data.project; run = data.run;
    if (switched) {
      state.goalDraft = null;

      restoreLayout();
      if (p && run && ["queued", "running", "paused"].includes(run.state)) state.tab = "live";
    }
    // Auto-surface final deliverable the moment a live run completes!
    if (!switched && run && run.runId === prevRunId && ["queued", "running"].includes(prevRunState) && run.state === "completed") {
      state.tab = "live";
      state.open = true;
      state.inspector = false;
      state.drawerTab = "result";
    }
    if (state.selected && !chosen()) state.selected = null;
    render();
  }

  // ---- Upgraded Modal matching Claude .modal (.m-h / .m-b / .m-f) ----
  function modal(title, html, submit, label = "next", opts = {}) {
    sheet.dataset.size = opts.size || "";
    const sub = opts.subtitle ? `<p>${esc(opts.subtitle)}</p>` : "";
    const footer = submit
      ? `<footer class="m-f">${opts.footerLeft || ""}<button type="button" class="btn" data-action="close">${esc(t("close"))}</button><button class="btn pri" type="submit">${esc(t(label))}</button></footer>`
      : (opts.footer ? `<footer class="m-f">${opts.footer}</footer>` : "");
    sheet.innerHTML = `<form tabindex="-1">
      <header class="m-h"><div class="grow"><h2>${esc(title)}</h2>${sub}</div>
        <button type="button" class="icon-btn" data-action="close" aria-label="${esc(t("close"))}">${ic("x", 16)}</button>
      </header>
      <div class="m-b">${html}</div>
      <div id="error" class="sheet-err" role="alert"></div>
      ${footer}
    </form>`;
    if (!sheet.open) sheet.showModal();
    const form = sheet.querySelector("form");
    // Prevent close button from receiving an unintended initial focus ring
    const auto = form.querySelector("[autofocus]");
    if (auto) auto.focus(); else form.focus({ preventScroll: true });
    form.onsubmit = handle(async event => {
      event.preventDefault();
      if (!submit) return;
      const submitBtn = event.currentTarget.querySelector("[type=submit]");
      if (submitBtn) submitBtn.disabled = true;
      try { await submit(new FormData(event.currentTarget)); } finally { if (submitBtn) submitBtn.disabled = false; }
    });
  }

  async function preview(change, point) {
    const id=p.id, base=p.version;
    const apply=async()=>{
      const {hash}=await call("preview",{id,version:base,change});
      const saved=await call("apply",{id,version:base,change,hash});
      if(p.id!==id)return;
      if(saved.roles.length>p.roles.length){
        state.selected=saved.roles.at(-1).id;
        if(point)state.positions.set(keyFor(state.selected),point);
        state.inspector=true;
      }
      state.linking=null;
      if(sheet.open)sheet.close();
      await refresh(id);
    };
    if(change.action==="evolution" && change.value.mode!=="off")
      return modal(t("evPolicy"),note(t("evHelp"))+note(t("ev_"+change.value.mode)),apply,"save");
    if(change.action==="remove")return modal(L("移除成员？","Remove member?"),note(chosen().name)+
      (p.production?.canvasDraft?note(L("会一并移除该成员的任务及相关依赖。请检查分工后另存模板。","This removes the member’s task and related dependencies. Check assignments before saving a template.")):""),apply,"remove");
    return apply();
  }

  // ---- Unified Settings Center (Scheme A) ----
  const settingsCenter = createSettingsCenter({
    call, current: () => data, notify, refresh, ic, esc, L, t,
    hostEnv: () => hostEnv,
    onTheme: async nextTheme => {
      const target = nextTheme === "system"
        ? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")
        : nextTheme;
      localStorage.setItem("as-theme", target);
      hostEnv.effectiveTheme = target;
      hostEnv.themePreference = nextTheme;
      theme();
      await architecture.command("set-theme", { theme: nextTheme });
    },
    onLang: async nextLang => {
      CO.setLang(nextLang);
      await architecture.command("set-lang", { lang: nextLang });
      render();
    },
    openHelp: () => request("help"),
    runStudioAction: (act, arg) => request(act, arg),
  });

  const evolutionAction = createEvolutionPanel({
    sheet, t, b, esc, field, select, check, note, row, details, modal, call, refresh, preview, current: () => data,
    readOnly,
    replay(version) {
      const i = run.events.findIndex(x => x.type === "evolution.applied" && x.liveVersion === version);
      Object.assign(state, { tab: "live", dock: "dock.replay", open: true, selected: null, query: null, replayIndex: Math.max(0, i) });
      render();
    },
  });

  function projectSettings(){
    const ticket=data.scheduling.jobs[0];
    const queue=ticket && ["waiting","paused"].includes(ticket.state)
      ?row(b("schedule",t(ticket.state==="paused"?"resume":"pause"),ticket.state==="paused"?"resume":"pause"),b("schedule",t("cancel"),"cancel")):"";
    const renameHtml=`<div class="fld"><label>${L("项目名称","Project name")}</label>
      <div class="ws-rename-row"><input id="projSetName" class="inp" maxlength="90" value="${esc(p.name)}">
        <button type="button" class="btn sm pri" data-action="renameProject">${L("保存名称","Rename")}</button></div>
      <small class="mute">${L("重命名或更换目录不会改变项目 ID，历史记录与原生会话将完整保留。","Renaming or changing folder keeps Project ID, run history, and native sessions intact.")}</small>
    </div>`;
    const wsHtml=`<div class="fld"><label>${L("本地工作目录（可选）","Local workspace directory (optional)")}</label>
      <div class="ws-card">
        ${p.root
          ? `<div class="ws-path">${esc(p.root)}</div>
             <div class="ws-meta">${ic("monitor",13)}<span>${L("执行设备：","Device: ")}${esc(p.workspaceDevice||L("本机","This device"))}</span></div>`
          : `<p class="note" style="margin:0">${L("当前未关联本地目录。普通问答、分析、研究与多智能体协作可直接运行；关联目录后无需 Git 仓库即可作为 Agent 默认工作目录。","No local folder linked. General tasks run directly; linking a folder passes it as default working directory without requiring Git.")}</p>`}
        <div class="row">
          <button type="button" class="btn sm" data-action="pickWorkspace">${ic("folder",13)}${p.root?L("更换目录","Change folder"):L("选择本地目录","Link local folder")}</button>
          ${p.root?`<button type="button" class="btn sm ghost" data-action="unlinkWorkspace">${L("解除关联","Unlink")}</button>`:""}
        </div>
      </div>
    </div>`;
    const quotaNote=`<p class="note">${L("Codex 与 Antigravity 遵循真实订阅额度；API 模型遵循服务商账户与全局消费保护，不再设置人工角色或项目调用次数上限。","Codex & Antigravity use real subscription quotas; API models follow provider accounts and global spend protection without artificial role/project call caps.")}</p>`;
    modal(L("项目设置","Project settings"),queue+renameHtml+wsHtml+quotaNote+row(b("openSettings",L("管理模型与 API","Manage models & APIs"),"models","btn sm")),null,"close",{size:"default"});
  }

  let starting=false;
  function showAutoProgress(goal, stepIdx = 0) {
    const steps = [
      L("理解目标与任务复杂度", "Assessing goal & complexity"),
      L("自主组建组织并匹配订阅资源", "Assembling team & matching subscriptions"),
      L("直接启动执行", "Launching execution immediately"),
    ];
    const html = `<div class="gen-progress">
      <div class="gen-ic">${ic("spark", 22)}</div>
      <b>${L("正在为你自主组织并启动…", "Auto-organizing & launching…")}</b>
      <div class="goalq">${esc(goal)}</div>
      <div class="gsteps">${steps.map((s, i) => `<div class="gs ${i < stepIdx ? "done" : i === stepIdx ? "cur" : ""}">
        <span>${i < stepIdx ? ic("check", 11) : ""}</span>${esc(s)}</div>`).join("")}</div>
    </div>`;
    modal(L("一句话自主执行", "Autonomous execution"), html, null, "close", { size: "small" });
  }

  async function autoLaunch(goalText, grantApi = false) {
    if (starting || !p) return;
    const goal = (goalText || "").trim();
    if (!goal) { $("goalIn2")?.focus(); return; }
    const id = p.id;
    starting = true;
    showAutoProgress(goal, 0);
    try {
      showAutoProgress(goal, 1);
      const res = await call("auto-organize", { id, version: p.version, goal, grantApi });
      const saved = res?.project;
      if (!saved || saved.id !== id) return;
      data.project = saved; p = saved;
      showAutoProgress(goal, 2);
      const external = saved.roles.some(r => r.driver !== "api");
      await call("start", {
        id: saved.id, version: saved.version, type: "hybrid",
        confirm: true, restricted: external, grantApi, requestId: crypto.randomUUID(),
      });
      if (sheet.open) sheet.close();
      await showRun();
    } catch (err) {
      if (sheet.open) sheet.close();
      if (err?.message === "API_AUTH_REQUIRED" && !grantApi) {
        starting = false;
        modal(L("订阅额度不可用，是否使用已配置 API？", "Subscription unavailable — use configured API?"),
          note(goal) + note(L("当前没有可用的本地订阅额度。确认后将使用你已配置的 API 模型直接完成自动组队与执行，仍受全局消费保护。",
            "No local subscription quota is currently available. Confirm to auto-organize and run with your configured API models under global spend protection.")),
          () => autoLaunch(goal, true), "run", { size: "small" });
        return;
      }
      await refresh(id);
      throw err;
    } finally { starting = false; }
  }

  async function launch(){
    if(starting||!p)return;
    if(members.isCreating())return notify(L("请先完成或取消右侧的新建角色","Finish or cancel creating the role first"));
    if(members.isDirty()){
      const ok=await members.commitEdit();
      if(!ok)return;
    }
    await members.wait().catch(()=>{});
    if(!p)return;
    const goal=($("goalIn2")?.value??p.goal??"").trim();
    if(!goal){$("goalIn2")?.focus();return;}
    const id=p.id;
    // True One-Sentence Autonomous Execution: empty canvas or automatic project without a team
    // automatically assesses complexity, builds the right team, and launches immediately!
    if(!p.roles.length || (p.mode==="automatic" && !p.design)) return autoLaunch(goal, false);
    if(goal!==p.goal){
      await members.save("goal",goal);
      await members.wait().catch(()=>{});
    }
    if(p?.id!==id)return;

    const hasAuto=p.roles.some(r=>p.memberChoices?.[r.id]?.ai==="auto");
    const hasExplicitApi=p.roles.some(r=>p.memberChoices?.[r.id]?.ai==="api"||(!p.memberChoices?.[r.id]&&r.driver==="api"&&r.profileId));
    const hasWriteRisk=p.roles.some(r=>r.sourceWrite===true);

    const executeStart=async(grantAutoApi=false,consentEl=null)=>{
      if(starting)return;
      if(p?.id!==id)return;
      starting=true;
      try{
        if(p.roles.some(r=>p.memberChoices?.[r.id]?.ai==="auto")){
          await members.save("prepare",null,{grantApi:grantAutoApi});
          await members.wait().catch(()=>{});
          if(p?.id!==id)return;
        }
        if(consentEl&&(!sheet.open||sheet.firstElementChild!==consentEl))return;
        const external=p.roles.some(r=>r.driver!=="api");
        const base={confirm:true,restricted:external,grantApi:grantAutoApi||hasExplicitApi,requestId:crypto.randomUUID()};
        // Unified hybrid execution handles single-member (Codex / Antigravity / API),
        // free multi-member orgs, and edited templates identically using real topology.
        await call("start",{...base,type:"hybrid"});
        if(sheet.open)sheet.close();
        if(p?.id===id)await showRun();
      }catch(err){
        if(sheet.open)sheet.close();
        if(err?.message==="API_AUTH_REQUIRED" && !grantAutoApi){
          starting=false;
          modal(L("订阅额度不可用，是否使用已配置 API？","Subscription unavailable — use configured API?"),
            note(goal)+note(L("当前自动分配角色没有可用的本地订阅额度。确认后将使用你已配置的 API 模型执行本次任务，仍受全局消费保护。",
              "No local subscription quota is currently available for auto-assigned roles. Confirm to use your configured API models under global spend protection.")),
            ()=>executeStart(true,sheet.firstElementChild),"run",{size:"small"});
          return;
        }
        if(p?.id===id)await refresh(id);
        throw err;
      }finally{starting=false;}
    };

    if(!hasWriteRisk)return executeStart(false);
    modal(L("确认工作区写入","Confirm workspace writes"),
      note(goal)+note(L("包含工作区文件写入角色，写入仅限批准的隔离副本并经由宿主校验。",
        "Includes workspace write roles; edits apply only to approved isolated copies verified by host.")),
      ()=>executeStart(false,sheet.firstElementChild),"run",{size:"small"});
  }

  let viewport, graph;
  const onCanvas = () => state.view === "nav.canvas" && !!p;
  const liveNow = () => run && ["queued", "running"].includes(run.state);
  let display;
  const statusText = value => display && value ? display.t(value) : value;
  const request = (key, arg, point) => handle(() => action(key, arg, point))();

  const telemetryCenter = createTelemetryCenter({
    call, current: () => data, ic, esc, L, notify,
  });

  const ui = createOrganizationUI({
    state, esc, t, L, b, ic, call, request, notify, modal, note, row,
    current: () => data, render, refresh, onCanvas, isLive, readOnly, chosen, plan, preview, showRun,
    openSettings: tabName => settingsCenter.show(tabName),
    isSettingsOpen: () => settingsCenter.isOpen(),
    openTelemetry: () => telemetryCenter.show(),
    isTelemetryOpen: () => telemetryCenter.isOpen(),
  });
  const planner = createPlannerPanel({
    sheet, t, L, ic, b, esc, field, select, check, note, row, details, modal, notify, call, refresh,
    showProject: id => action("project", id), current: () => data,
  });
  const members=createMemberInspector({L,esc,ic,current:()=>data,call,state,modal,note,request,notify,refresh,render});
  const shelf=createLibraryPanel({
    sheet,state,t,L,b,ic,esc,field,note,row,modal,notify,call,refresh,current:()=>data,
    members,showProject:id=>action("project",id),chosen,render,
  });
  const observer = createStudioObserver({
    sheet, state, current: () => data, t, L, ic, b, esc, field, select, check, note, row, details,
    modal, call, refresh, preview, render, readOnly, statusText: s => statusText(s), date, roleFor: id => roleFor(id), plan, messageRow,
  });

  function restoreLayout() {
    let saved;
    try { saved = JSON.parse(localStorage.getItem("org-layout:" + p?.id)); } catch {}
    state.layout = saved?.layout === "free" ? "free" : "layers";
    state.positions = new Map();
    for (const [id, pos] of Object.entries(saved?.positions || {})) {
      if (Number.isFinite(pos?.fx) && Number.isFinite(pos?.fy)) state.positions.set(keyFor(id), pos);
    }
    state.camera = null;
  }
  function saveLayout() {
    for (const { id, fx, fy } of graph.nodes) {
      if (Number.isFinite(fx) && Number.isFinite(fy)) state.positions.set(keyFor(id), { fx, fy });
    }
    const positions = Object.fromEntries([...state.positions].map(([key, point]) => [key.slice(p.id.length + 1), point]));
    try { localStorage.setItem("org-layout:" + p.id, JSON.stringify({ layout: state.layout, positions })); } catch {}
  }

  function render() {
    const cv = !!p;
    display = data.scheduling ? resourceDisplay.format(data.scheduling, CO.lang) : null;
    const focused=document.activeElement;
    const editing=focused?.matches("#insp [data-bind]")&&focused.closest("[data-target]")?.dataset.target===state.selected ||
      focused?.id==="goalIn2" && focused.dataset.project===p?.id;
    const saved = {};
    for (const id of ["guide", "flyQ", "ibody", "stream", "projects", "roleDetailBody", "roleGrid"]) {
      const el = $(id);
      if (el && (!el.dataset.project || el.dataset.project === (p?.id || "")) &&
        (!el.dataset.target || el.dataset.target === state.selected && (!el.dataset.pane || el.dataset.pane === state.pane)))
        saved[id] = { value: el.value, top: el.scrollTop };
    }
    viewport?.destroy(); viewport = null;
    ui.chrome();
    $("view").innerHTML = cv ? canvas() : ui.home();
    if (cv) mountGraph();
    if (state.view !== "nav.canvas") $("view").insertAdjacentHTML("beforeend", ui.secondary(page(), shelf.panelClass()));
    for (const id of ["guide", "flyQ", "ibody", "stream", "projects", "roleDetailBody", "roleGrid"]) {
      const el = $(id); if (!el) continue;
      el.dataset.project = p?.id || "";
      if (saved[id]) {
        if (saved[id].value != null && el.value !== saved[id].value) el.value = saved[id].value;
        if (id === "flyQ" && el.oninput) el.oninput();
        el.scrollTop = saved[id].top;
      }
    }
    if($("goalIn2"))$("goalIn2").dataset.project=p.id;
    if(editing){
      const next=focused.id==="goalIn2"?$("goalIn2"):document.querySelector(`#insp [data-bind="${focused.dataset.bind}"]`);
      if(next&&!next.readOnly){
        next.value=focused.value;
        next.focus({preventScroll:true});
        next.setSelectionRange(focused.selectionStart,focused.selectionEnd);
      }
    }
    observer.mount();
    if ($("seek")) $("seek").onchange = e => { state.replayIndex = Number(e.target.value); render(); $("stream").scrollTop = 0; };
    if ($("history")) $("history").onchange = handle(e => showRun(e.target.value));
  }

  async function showRun(id) {
    Object.assign(state, {
      view: "nav.canvas", tab: "live", runId: id || null, selected: null, edge: null, linking: null, flyout: false,
      dock: id ? "dock.replay" : "dock.comms", open: true, query: null, replayIndex: null, inspector: false, pane: "overview",
    });
    await refresh();
    if (!id && run?.state === "completed" && state.drawerTab !== "result") {
      state.drawerTab = "result";
      render();
    }
  }

  function page() {
    if (state.view === "nav.library" || state.view === "role.detail") return shelf.listing("role");
    if (state.view === "tb.templates" || state.view === "template.detail") return shelf.listing("template");
    if (state.view === "tb.experiments" || state.view === "nav.runs") {
      return `<div class="m-h"><div class="grow"><h2>${L("运行历史与回放", "Runs & replay")}</h2></div>
        <button type="button" class="icon-btn" data-action="home">${ic("x", 16)}</button></div>
        <div class="library">${(data.history || []).map(x => `<div class="hist-card" style="margin-bottom:8px">
          <div class="grow"><b>${esc(date(x.at))}</b><small>${esc(statusText(x.state))} · ${esc(x.id.slice(0, 10))}</small></div>
          <button type="button" class="btn sm" data-action="record" data-arg="${esc(x.id)}">${ic("play", 13)}${L("回放", "Replay")}</button>
        </div>`).join("") || note(t("empty"))}</div>`;
    }
    return "";
  }

  const keyFor = id => p.id + ":" + id;
  const roleFor = id => run?.instances.find(a => a.id === id)?.binding?.key;

  function actualAI(a,r){
    const driver=run?.specs?.find(s=>s.id===a.binding?.specId && s.version===a.binding?.version)?.driver;
    const provider=driver?.provider||r.provider;
    const name=provider==="codex"?"Codex":provider==="antigravity"?"Antigravity":"API";
    return name+" · "+(a.pinnedModel?.model||driver?.model||r.model||L("未报告模型","Model unknown"));
  }
  function diagram() {
    const rev = plan(), frame = isLive() && observer.frame();
    const nodes = roles().map(r => {
      const a = instance(r.id);
      const observed = a && (frame ? frame(a.id) : observer.node(a));
      const vis = members.aiVisualOf(r, a, data);
      return {
        id: r.id, name: r.name, duty: r.responsibility, task: a && !readOnly() ? observer.primary(a.id)?.name : null,
        layer: Number(r.layer[1]), driver: r.driver, provider: r.provider,
        title: observed?.title || t("obsIdle") + " · " + (r.responsibility || L("尚未填写职责","No responsibility yet")),
        status: observed?.status,
        model: vis.model,
        aiTheme: vis.theme, aiAuto: vis.auto, aiSource: vis.source, aiModel: vis.model, aiHue: vis.hue,
        effort: a?.pinnedModel?.effort || r.effort,
        resident: plan()?.sources?.[r.id],
        ...state.positions.get(keyFor(r.id)),
      };
    });
    const kinds = { delegates: "delegate", owns: "own", communicates: "comm" };
    const links = isLive()
      ? (run?.graph.edges || []).filter(e => Object.hasOwn(kinds, e.type))
          .map(e => ({ a: roleFor(e.from.slice(6)), b: roleFor(e.to.slice(6)), kind: kinds[e.type] }))
      : [...rev.edges.map(e => ({ a: e.from, b: e.to, kind: "comm" })),
         ...(rev.design?.jobs || []).filter(j => j.parent).map(j => ({ a: j.parent, b: j.role, kind: "own" })),
         ...(rev.design?.delegations || []).map(e => ({ a: e.from, b: e.to, kind: "delegate" }))];
    if (historic()) {
      const h = historic();
      links.splice(0, links.length, ...links.filter(l => l.kind !== "comm"), ...h.links.map(e => ({ a: roleFor(e.from), b: roleFor(e.to), kind: "comm" })));
    }
    const ids = new Set(nodes.map(n => n.id));
    const edges = links.filter((e, i) => ids.has(e.a) && ids.has(e.b) && links.findIndex(x => x.kind === e.kind && x.a === e.a && x.b === e.b) === i).map((e, i) => ({ ...e, id: "edge-" + i }));
    const active = new Set();
    if (isLive() && liveNow() && !readOnly()) for (const msg of run.messages) {
      if (msg.status === "consumed") continue;
      for (const edge of edges) if (edge.kind === "comm" && edge.a === roleFor(msg.sender) && msg.recipients.some(r => !r.consumed && roleFor(r.id) === edge.b)) active.add(edge.id);
    }
    return { nodes, edges, active, esc, nodeInner, library: shelf.roles() };
  }

  function nodeInner(n) { return ui.card(n); }
  function canvas() {
    const edit = !isLive() && !readOnly();
    graph = diagram();
    state.editable = edit;
    const panel = (edit && members.isCreating()) || (state.inspector && chosen()) ? inspector(edit) : "";
    const hasInsp = !!panel;
    const hasDrawer = isLive() && state.open && !hasInsp;
    $("app")?.classList.toggle("has-insp", hasInsp);
    $("app")?.classList.toggle("has-drawer", hasDrawer);
    const lanes = state.layout === "free" ? "" : [1, 2, 3].map(i => `<div class="lane" style="top:${(i - 1) * 230 - 42}px"><span>${esc(cat.layerLabel(i))}</span></div>`).join("");
    return `<div id="cv" class="cv ${hasInsp ? "has-insp" : ""}" data-layout="${state.layout}">
      <div class="world" id="world"><div id="lanes">${lanes}</div>
        <svg class="edges" id="edges" width="1" height="1"><defs>
          ${["", "-h"].map(s => `<marker id="mk-d${s}" viewBox="0 0 10 10" refX="9.5" refY="5" markerWidth="11" markerHeight="11" markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path class="mk-d ${s ? "mk-hl" : ""}" d="M0 1.2 L9.5 5 L0 8.8 z"/></marker>
          <marker id="mk-c${s}" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="10" markerHeight="10" markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path class="mk-c ${s ? "mk-hl" : ""}" d="M2.5 1.5 L7.5 5 L2.5 8.5"/></marker>
          <marker id="mk-o${s}" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="9" markerHeight="9" markerUnits="userSpaceOnUse"><circle class="mk-o ${s ? "mk-hl" : ""}" cx="5" cy="5" r="3"/></marker>`).join("")}
        </defs></svg>
        <div id="nodes"></div><div class="edge-label" id="edgeLabel"></div>
      </div>
      <div class="minimap" id="mini"></div>
    </div>
    ${ui.mission(edit, graph.nodes.length, observer)}
    ${ui.tools(edit)}
    ${state.flyout && edit ? ui.picker() : ""}
    ${panel ? `<div id="insp"><aside class="insp">${panel}</aside></div>` : ""}
    ${isLive() ? dock() : ""}`;
  }

  function mountGraph() {
    state.sel = chosen() ? { type: "node", id: state.selected } : null;
    state.connect = state.linking ? { from: state.linking } : null;
    state.editable = !isLive() && !readOnly();
    viewport = createStudioViewport({
      P: graph, CV: state, request, interaction: active => { drawing = active; },
      savePosition: saveLayout,
    });
    if ($("stream")) {
      $("stream").onmouseover = e => {
        const msg = run?.messages.find(m => m.id === e.target.closest(".msg")?.dataset.arg);
        viewport.trace(msg && graph.edges.find(e => e.kind === "comm" && e.a === roleFor(msg.sender) && msg.recipients.some(r => roleFor(r.id) === e.b))?.id);
      };
      $("stream").onmouseleave = () => viewport.trace(null);
    }
    if ($("flyQ")) {
      $("flyQ").oninput = () => {
        const q = $("flyQ").value.trim().toLowerCase();
        const all = shelf.roles().filter(r => {
          const nm = (CO.lang === "zh" ? r.title || r.name : r.en || r.name) || r.name;
          return !q || (nm + " " + (r.responsibility || "")).toLowerCase().includes(q);
        });
        const mine = all.filter(r => !r.builtin);
        const built = all.filter(r => r.builtin);
        const mkRow = r => {
          const nm = (CO.lang === "zh" ? r.title || r.name : r.en || r.name) || r.name;
          return `<button type="button" class="row-item role li" draggable="true" data-action="pull" data-arg="${esc(r.id)}">
            ${cat.avatarHtml(r, 26)}
            <span class="grow"><b>${esc(nm)}</b><small>${esc(r.responsibility || "")}</small></span>
          </button>`;
        };
        const sec = (heading, arr) => arr.length ? `<div class="sec">${esc(heading)}</div>${arr.map(mkRow).join("")}` : "";
        $("flyList").innerHTML =
          `<button type="button" class="row-item" data-action="add">${ic("user", 15)}<span class="grow"><b>${L("空白角色", "Blank role")}</b><small>${L("自己填写身份、AI 与职责", "Define identity, AI and duties yourself")}</small></span></button>` +
          sec(L("我的角色", "My roles"), mine) + sec(L("预置角色", "Built-in roles"), built);
      };
      $("flyQ").oninput();
      $("flyList").ondragstart = e => { const li = e.target.closest(".li"); if (li) e.dataTransfer.setData("text/plain", "role:" + li.dataset.arg); };
    }
  }

  function inspector(edit) {
    if (edit && members.isCreating()) return members.inspector(null);
    const r = chosen();
    if (!r) return "";
    if (edit) return members.inspector(r);
    const actor = instance(r.id);
    const task = actor && observer.primary(actor.id);
    const session = actor && run.nativeSessions.find(x => x.agentId === actor.id && x.taskId === task?.taskId && !x.releasedAt);
    const vis = members.aiVisualOf(r, actor, data);
    const access = data.memberAccess?.[r.id] || {};
    const permNames = [
      ["read", L("读取文件", "Read files")],
      ["write", L("编辑文件", "Edit files")],
      ["run", L("运行命令", "Run commands")],
      ["net", L("联网", "Internet")],
    ].filter(([k]) => access[k] === "on").map(([, lbl]) => lbl);

    // ---- UNIFIED READ-ONLY RUN / REPLAY INSPECTOR ----
    let liveBody = "";
    let directGuide = "";
    const effort = vis.effort || actor?.pinnedModel?.effort || r.effort || "";
    const aiDot = vis.theme === "api"
      ? `<span class="ai-dot api" style="--c:${esc(vis.hue)}">${ic("key", 11)}</span>`
      : `<span class="ai-dot ${esc(vis.theme)}" style="--c:${esc(vis.hue)}">${vis.theme === "codex" ? "C" : "A"}</span>`;
    liveBody += `<div class="ro-ai-card ai-${esc(vis.theme)}" ${vis.theme === "api" ? `style="--api-hue:${esc(vis.hue)}"` : ""}>
      ${aiDot}
      <div class="grow"><b>${esc(vis.source)} · ${esc(vis.model)}</b>
        <small>${effort ? L(`推理强度：${members.effortLabel(effort)}`, `Reasoning: ${members.effortLabel(effort)}`) : L("实际执行绑定", "Bound execution model")}${vis.auto ? ` · ${L("自动分配", "Auto-assigned")}` : ""}</small>
      </div>
    </div>`;

    if (r.responsibility) {
      liveBody += `<div class="fld"><label>${L("角色职责", "Responsibility")}</label><div class="ro-duty">${esc(r.responsibility)}</div></div>`;
    }
    const roPrompt = (r.card?.method || "").trim();
    if (roPrompt) {
      const prev = roPrompt.replace(/\s+/g, " ");
      liveBody += `<div class="fld"><details class="prompt-fold">
        <summary><span class="pf-title">${ic("chevr", 12)}<b>Prompt</b></span><small class="pf-prev">${esc(prev.slice(0, 40) + (prev.length > 40 ? "…" : ""))}</small></summary>
        <div class="pf-body"><pre class="ro-prompt-txt">${esc(roPrompt)}</pre></div>
      </details></div>`;
    }

    if (actor) {
      const model = actualAI(actor, r);
      if (task?.failure) {
        const failInfo = observer.humanFailure(task.failure);
        liveBody += `<div class="fail-inl"><b>${ic("alert", 13)}${esc(failInfo.title)}</b><p>${esc(failInfo.desc)}</p></div>`;
      } else if (task?.nativeReason) {
        liveBody += `<p class="note warning">${esc(task.nativeReason)}</p>`;
      }
      liveBody += observer.controls(actor);

      if (session?.sessionId) {
        const canSend = session.provider === "codex" && (data.waiting?.taskId === session.taskId || task?.program?.controls?.steer);
        if (!data.hybrid && !data.writes?.length && canSend && !readOnly() && data.busy && !data.execution?.stopping && !data.execution?.cancelled) {
          directGuide = `<textarea id="guide" data-target="${esc(r.id)}" rows="3" maxlength="600" placeholder="${esc(t("waiting"))}"></textarea>` +
            row(b("send", t("send"), "", "btn pri sm"), b("interrupt", t("interrupt"), "", "btn sm"));
        }
      }
      if (state.pane === "guidance") {
        liveBody += ui.guidance(actor, task, model, directGuide);
      } else if (directGuide) {
        liveBody += `<div class="work-section">${directGuide}</div>`;
      }

      const execution = data.execution;
      if (!readOnly() && execution && !execution.paused && !execution.cancelled && (data.hybrid || !session && task?.harness)) {
        const scopeCtrl = (key, id) => {
          const paused = execution.scopes.some(s => s.holds.includes(id));
          const act = paused ? "resume" : "pause";
          return row(`<span class="mute">${esc(t(key))}</span>`,
            b(key, t(act), act + "|" + id, "btn sm", "", paused && data.busy && !data.hybrid ? "disabled" : ""),
            b(key, t("cancel"), "cancel|" + id, "btn sm"));
        };
        const openScopes = execution.scopes.filter(s => s.agentId === actor.id && !s.stop);
        if (openScopes.length) {
          liveBody += `<div class="work-section">${scopeCtrl("roleScope", actor.id)}${openScopes.map(s => `<small class="mute">${esc(s.taskId.slice(0, 8))}</small>` + scopeCtrl("branchScope", s.taskId)).join("")}</div>`;
        }
      }

      if (data.hybrid) {
        for (const br of data.hybrid.branches.filter(x => x.owner === actor.id)) {
          if (br.reason) liveBody += note(statusText(br.reason));
          if (br?.portable && !readOnly() && !execution.paused && !execution.cancelled) {
            for (const target of run.instances.filter(i => data.revision.resources?.successors?.includes(i.binding.key) && !data.hybrid.branches.some(x => x.role === i.binding.key || x.owner === i.id))) {
              const tid = target.binding.key;
              liveBody += b("branchH", t("transfer") + " → " + br.id.slice(0, 8) + " · " + (plan().roles.find(x => x.id === tid)?.name || tid), [br.id, br.version, tid].join("|"), "btn sm");
            }
          }
        }
      }

      liveBody += `<div class="work-section">
        ${row(
          p.root && !readOnly() ? b("location", t("folderH"), "", "btn sm") : "",
          session?.provider === "codex" && session.sessionId && !readOnly() ? b("location", t("sessionH"), session.sessionId, "btn sm") : ""
        )}
        <details class="fold"><summary>${L("技术与任务详情", "Technical & task details")}</summary>
          <div class="fold-body">${observer.inspect(actor)}
            ${(data.handoffs || []).filter(h => [h.source.agent, h.target?.agent].includes(actor.id)).map(h => details(t("transfer") + " · " + t("h." + h.state), h)).join("")}
          </div>
        </details>
      </div>`;
    } else {
      liveBody += `<p class="note">${esc(t("noRun"))}</p>`;
    }

    const stLabel = actor ? statusText(task?.state || actor.state) : L("未运行", "Idle");
    return `<div class="insp-h">
        ${cat.avatarHtml(r, 30)}
        <div class="insp-title grow truncate"><h3 class="truncate" title="${esc(r.name)}">${esc(r.name)}</h3>
          <small>${state.layout === "free" ? "" : esc(cat.layerLabel(r.layer)) + " · "}${esc(stLabel)}</small></div>
        <span class="ro-badge">${L("只读", "Read-only")}</span>
        ${icon("insp", t("close"), "x")}
      </div>
      <div class="insp-b" id="ibody" data-target="${esc(r.id)}" data-pane="${state.pane}">${liveBody}</div>
      <div class="insp-f">
        ${actor ? b("obsTrace", L("运行动态", "Activity"), "@" + actor.id, "btn sm") : ""}
        <span class="grow"></span>
        ${b("tab", L("返回编辑", "Edit team"), "planned", "btn sm ghost")}
      </div>`;
  }

  function transferDialog() {
    const targets = data.scheduling.resources.filter(r => !r.issue && !instance(r.id));
    const options = targets.map(r => [r.id, r.name + " · " + r.provider + " / " + r.model]);
    if (p.resources?.successors?.length) options.unshift(["", t("policyH")]);
    const taskId = run.tasks.at(-1).taskId, runId = run.runId, requestId = crypto.randomUUID();
    modal(t("transfer"), note(t("infoH")) + select("role", "successor", options) +
      field("reason", "reasonH", "", "required maxlength=160 autofocus") + field("remaining", "remainingH", "", "maxlength=300"), async f => {
      await call("handoff", { ...Object.fromEntries(f), runId, taskId, requestId, confirm: true });
      sheet.close(); await refresh();
    }, "transfer", { size: "default" });
  }

  function dock() {
    const options = (data.history || []).map((x, i) => `<option value="${i ? esc(x.id) : ""}" ${x.id === run?.runId ? "selected" : ""}>${date(x.at)} · ${esc(statusText(x.state))}</option>`).join("");
    if (!state.open || (state.inspector && chosen())) return "";
    const replay = state.dock === "dock.replay";
    const tab = state.drawerTab || "comms";
    let controlsHtml = "";
    if (run) {
      const e = data.execution;
      if (e) {
        const last = data.handoffs?.at(-1);
        const moving = last && !["succeeded", "failed", "cancelled"].includes(last.state);
        const writing = !!data.writes?.length;
        const between = writing && data.writes.length === 1 && data.writes[0].receipt?.state === "verified" && run.state === "running";
        if (!readOnly() && moving && !last.target) {
          controlsHtml += b("cancelH", t("cancelH"), last.id, "btn sm") + (writing ? "" : b("waitH", t("waitH"), last.id, "btn sm"));
        } else if (!data.hybrid && (!writing || between) && !readOnly() && !moving && !e.paused && !e.cancelled && data.revision.version === p.version &&
          run.instances.length < 4 && run.tasks.length === (data.handoffs || []).filter(h => h.target).length + 1 &&
          data.scheduling.resources.some(r => !r.issue && !instance(r.id))) controlsHtml += b("handoff", t("transfer"), "", "btn sm");
        if (!readOnly() && (!["cancelled", "completed", "timed-out", "failed", "budget-exhausted"].includes(run.state) || e.retryable)) {
          if (e.pending && !data.busy) controlsHtml += b("recover", t("reconcile"), "", "btn sm");
          const manual = data.hybrid ? e.paused || e.state === "network-interrupted" : e.paused || e.retryable || e.exit || e.uncertain || ["network-interrupted", "external-stopped"].includes(e.state);
          if (!between && !e.cancelled && (!e.pending || data.hybrid) && manual && !data.busy) controlsHtml += b("control", t("resume"), "resume", "btn sm pri");
          else if (!between && !manual && !e.stopping && !e.cancelled && !data.waiting) controlsHtml += b("control", t("pause"), "pause", "btn sm");
          if (!e.cancelled && !e.retryable) controlsHtml += b("control", t("cancel"), "cancel", "btn sm");
        }
      } else if (!readOnly() && !run.nativeSessions.length && ["running", "paused"].includes(run.state)) {
        const act = run.state === "paused" ? "resume" : "pause";
        controlsHtml = b("control", t(act), act, "btn sm pri") + b("control", t("cancel"), "cancel", "btn sm");
      }
      if (!e && !readOnly() && !data.busy && ["running", "queued"].includes(run.state) &&
        !run.tasks.some(task => task.state === "awaiting-approval")) controlsHtml += b("recover", t("recover"), "", "btn sm");
    }
    const commsCnt = run ? observer.collectComms(replay).length : 0;
    const actCnt = run ? (run.events || []).filter(e => observer.describeEvent(e)).length : 0;
    const bodyHtml = run ? observer.feed(replay) : note(t("dock.noEvents"));
    const stText = run ? (data.waiting ? t("waiting") : statusText(run.state)) : L("就绪", "Ready");
    const stCls = run?.state === "running" ? "acc" : run?.state === "completed" ? "ok" : ["failed", "timed-out", "budget-exhausted"].includes(run?.state) ? "danger" : "";
    return `<section class="drawer runtime">
      <div class="dr-h"><b class="grow">${replay ? L("回放 · 团队记录", "Replay · Team log") : L("团队通信与动态", "Team chat & activity")}</b>
        ${run ? `<button type="button" class="icon-btn" data-action="obsDiag" title="${L("技术诊断与原始事件", "Technical diagnostics")}">${ic("terminal", 15)}</button>` : ""}
        ${icon("toggle", t("close"), "x")}</div>
      <div class="dock-bar">
        <div class="seg s">
          <button type="button" class="${tab === "result" ? "on" : ""}" data-action="drawerTab" data-arg="result">${L("成果", "Result")}</button>
          <button type="button" class="${tab === "comms" ? "on" : ""}" data-action="drawerTab" data-arg="comms">${L("通信", "Chat")} (${commsCnt})</button>
          <button type="button" class="${tab === "activity" ? "on" : ""}" data-action="drawerTab" data-arg="activity">${L("动态", "Activity")} (${actCnt})</button>
        </div>
        ${options && (data.history || []).length > 1 ? `<select id="history" class="inp compact" style="flex:1" aria-label="${esc(t("nav.runs"))}">${options}</select>` : ""}
      </div>
      <div class="dock-ctrl">
        <span class="badge ${stCls}">${esc(stText)}</span>
        ${controlsHtml}
        <span class="grow"></span>
        ${run?.events?.length && !replay ? b("dock", L("回放", "Replay"), "dock.replay", "btn sm ghost", "history") : ""}
      </div>
      <div class="live-dock" id="stream">${!readOnly() && ["waiting", "paused"].includes(data.scheduling.jobs[0]?.state)
        ? note(L("等待可用额度，可在项目设置中管理。", "Waiting for resources. Manage in project settings.")) + b("settings", L("项目设置", "Project settings")) : ""}${bodyHtml}</div>
    </section>`;
  }

  function messageRow(m) {
    const rName = id => data.revision?.roles.find(r => r.id === roleFor(id))?.name || id;
    const sender = rName(m.sender);
    const time = new Date(m.at).toTimeString().slice(0, 5);
    return `<button type="button" class="msg" data-action="message" data-arg="${esc(m.id)}">
      <span class="ft">${cat.avatarHtml({ name: sender }, 20)}<span class="truncate">${esc(sender)}</span><span>→</span><span class="truncate">${esc(m.recipients.map(r => rName(r.id)).join(", "))}</span><span class="tm" style="margin-left:auto">${esc(time)}</span></span>
      <span class="tx">${esc(m.body ?? m.status)}</span>
    </button>`;
  }

  async function action(name, arg, point, triggerEl) {
    if(members.busy()&&!["permission","memberAI","memberSub"].includes(name))await members.wait();
    if(name==="launch"&&sheet.open)return;
    if (ui.actions[name] && Object.hasOwn(ui.actions, name)) return ui.actions[name](arg, point, triggerEl);
    if (name.startsWith("obs")) return observer.action(name, arg);
    if (name.startsWith("lib")) return shelf.action(name, arg);
    const r = chosen();
    switch (name) {
      case "close": return sheet.close();
      case "tutorial": return call("tutorial", { lang: CO.lang });
      case "chat": return call("chat");
      case "help": return modal(L("帮助与核心概念", "Help & concepts"),
        [...new Set([arg, "hLayer", "hMode", "hDriver", "hRole", "hTools", "hGraph", "hResume"].filter(Boolean))]
          .map(k => `<div class="sc-card"><p style="font-size:12.5px;color:var(--ink-2);line-height:1.55">${esc(t(k))}</p></div>`).join(""),
        null, "close", { size: "default" });
      case "theme": {
        const nextTheme = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
        localStorage.setItem("as-theme", nextTheme);
        hostEnv.effectiveTheme = nextTheme;
        hostEnv.themePreference = nextTheme;
        theme();
        void architecture.command("set-theme", { theme: nextTheme });
        return;
      }
      case "lang": {
        const nextLang = CO.lang === "zh" ? "en" : "zh";
        CO.setLang(nextLang);
        void architecture.command("set-lang", { lang: nextLang });
        break;
      }
      case "dockback": return call("dock-back");
      case "side": state.side = !state.side; ui.chrome(); return;
      case "home": shelf.reset();state.view = "nav.canvas";  return refresh();
      case "page":
        if (arg === "tb.models") return settingsCenter.show("models");

        shelf.reset();
        state.view = arg === "nav.lab" ? "tb.templates" : arg;
        return render();


      case "planner": case "planConfig": case "planCancelWait": case "planReject": case "planEdit": return planner.action(name, arg);
      case "evShow": case "evPolicy": case "evNew": case "evAccept": case "evEdit": case "evReject":
      case "evPause": case "evResume": case "evReplay": case "evPlan": return evolutionAction(name, arg);
      case "planManual":
        if (p.mode === "manual") return sheet.close();
        return preview({ action: "project", mode: "manual", allowed: p.allowed, defaults: p.defaults, toolBudget: p.toolBudget, share: p.share });
      case "planTemplates":sheet.close();state.view="tb.templates";break;
      case "new":{
        const goal=($("homeGoal")?.value||state.homeGoal||"").trim();
        if(arg==="template"){state.view="tb.templates";break;}
        const previous=data.draft;
        const proceed=async()=>{
          const next=await call("draft",{
            name:goal.slice(0,40)||L("未命名新项目","Untitled draft"),
            mode:arg,goal,
            ...(previous?{replace:previous.id,expected:previous.version,confirm:!!previous.modified}:{}),
          });
          state.homeGoal="";
          localStorage.removeItem("org-new-goal");
          if(sheet.open)sheet.close();
          await action("project",next.id);
          if(arg==="automatic")return goal?autoLaunch(goal,false):$("goalIn2")?.focus();
          members.openCreate(null);
        };
        if(previous?.modified){
          return modal(L("替换当前新项目草稿？","Replace current draft?"),
            note(L("当前草稿包含你输入的目标或团队修改，替换后原草稿将被覆盖。","Your current draft has goal or team edits and will be overwritten.")),
            proceed,"save",{size:"small"});
        }
        return proceed();
      }
      case "project":
        return members.guardDiscard(async () => {
          stopReplayTimer();
          if (sheet.open) sheet.close();
          Object.assign(state, {
            search: "", archived: false, side: innerWidth >= 1060 && state.side, camera: null, pane: "overview",
            inspector: false, flyout: false, open: false, view: "nav.canvas", tab: "planned", runId: null,
            dock: "dock.comms", drawerTab: "comms", selected: null, linking: null, replayIndex: null,
          });
          return refresh(arg);
        });
      case "tab":
        return members.guardDiscard(async () => {
          stopReplayTimer();
          state.templateBase = arg === "template" && p.blueprint ? await call("template-base") : null;
          Object.assign(state, {
            tab: arg, replayIndex: null, query: null, selected: null, linking: null, runId: null,
            dock: "dock.comms", drawerTab: "comms", pane: "overview", inspector: false, flyout: false, camera: null, open: false,
          });
          return refresh();
        });
      case "editFailed":
        return members.guardDiscard(async () => {
          stopReplayTimer();
          Object.assign(state, {
            tab: "planned", replayIndex: null, query: null, selected: arg || null, linking: null, runId: null,
            dock: "dock.comms", pane: "overview", inspector: !!arg, flyout: false, camera: null, open: false,
          });
          return refresh();
        });
      case "moveLayer":
        if(!state.editable||state.layout==="free"||!data.structureEditable)return render();
        return members.save("layer",point,{role:arg});
      case "linkNodes": {
        const toId = typeof point === "string" ? point : point?.to;
        if (!toId || toId === arg) return;
        const fromRole = p.roles.find(x => x.id === arg);
        const toRole = p.roles.find(x => x.id === toId);
        if (!fromRole || !toRole) return;
        const relChoices = [
          ["delegates", "delegate", L("委派任务", "Delegate task"),
            L(`${fromRole.name} 向 ${toRole.name} 下达任务并接收汇报`, `${fromRole.name} assigns tasks to ${toRole.name}`), false],
          ["communicates", "comm", L("横向沟通", "Lateral communication"),
            L(`${fromRole.name} 与 ${toRole.name} 交换信息与阶段结果，不产生互相阻塞的依赖`, `${fromRole.name} exchanges updates with ${toRole.name} without blocking dependencies`), false],
          ["owns", "own", L("拥有子代理", "Own subagent"),
            fromRole.driver !== "api"
              ? L(`仅 API 角色支持托管子代理（${fromRole.name} 当前使用订阅客户端，由客户端内部管理子代理）`, `Only API roles can own managed subagents (${fromRole.name} uses a subscription client)`)
              : L(`${fromRole.name} 作为管理者拥有并调度子代理 ${toRole.name}`, `${fromRole.name} owns and manages ${toRole.name} as a subagent`),
            fromRole.driver !== "api"],
        ];
        const glyph = k => k === "delegate"
          ? `<svg viewBox="0 0 28 12" width="28" height="12"><path d="M2 6H21" stroke="var(--accent)" stroke-width="1.8"/><path d="M19 2.2 26 6l-7 3.8z" fill="var(--accent)"/></svg>`
          : k === "comm"
            ? `<svg viewBox="0 0 28 12" width="28" height="12"><path d="M5 6H23" stroke="#4a7cf6" stroke-width="1.8" stroke-dasharray="3.5 2.5"/><path d="M8 2.5 3.5 6 8 9.5M20 2.5 24.5 6 20 9.5" stroke="#4a7cf6" stroke-width="1.5" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>`
            : `<svg viewBox="0 0 28 12" width="28" height="12"><circle cx="5" cy="6" r="2.8" fill="var(--ink-2)"/><path d="M10 6H25" stroke="var(--ink-2)" stroke-width="1.8" stroke-dasharray="1.5 3.2" stroke-linecap="round"/></svg>`;
        const html = `<div class="rel-picker-hd"><b>${esc(fromRole.name)}</b><span class="cm-arrow">→</span><b>${esc(toRole.name)}</b></div>
          <div class="rel-picker-list">${relChoices.map(([rt, gk, title, desc, dis]) =>
            `<button type="button" class="row-item rel ${gk === "comm" ? "rec" : ""}" data-action="createLink" data-arg="${esc([arg, toId, rt].join("|"))}" ${dis ? "disabled" : ""}>
              <span class="rel-g">${glyph(gk)}</span>
              <span class="grow"><b>${esc(title)}</b><small>${esc(desc)}</small></span>
            </button>`).join("")}</div>`;
        return modal(L("选择成员关系", "Choose relationship"), html, null, "close", { size: "small" });
      }
      case "createLink": {
        const [from, to, relType, replaceType] = arg.split("|");
        await preview({ action: "link", from, to, relType, ...(replaceType ? { replaceType } : {}) });
        if (sheet.open) sheet.close();
        return;
      }
      case "removeLink": {
        const [from, to, relType] = arg.split("|");
        await preview({ action: "link", from, to, relType, remove: true });
        if (sheet.open) sheet.close();
        return;
      }
      case "record": if (sheet.open) sheet.close(); return showRun(arg);
      case "dock":
        stopReplayTimer();
        if (arg === "dock.replay" && !isLive()) return showRun(data.history[0]?.id);
        Object.assign(state, { dock: arg, open: true, inspector: false, replayIndex: arg === "dock.replay" ? 0 : null }); break;
      case "openDrawerTab":
        if (state.open && state.drawerTab === arg && !state.inspector) { state.open = false; break; }
        state.open = true; state.drawerTab = arg || "comms"; state.inspector = false; break;
      case "drawerTab":
        state.drawerTab = arg || "comms"; break;
      case "commFilter":
        state.commFilter = arg || "all"; break;
      case "toggleMsg":
        state.expandedMsgs[arg] = !state.expandedMsgs[arg]; break;
      case "replayStep": {
        stopReplayTimer();
        const total = run?.events?.length || 0;
        if (!total) return;
        const curIdx = state.replayIndex ?? total - 1;
        state.replayIndex = Math.max(0, Math.min(total - 1, curIdx + Number(arg)));
        break;
      }
      case "replayPlay": {
        const total = run?.events?.length || 0;
        if (total < 2) return;
        if (state.replayPlaying) { stopReplayTimer(); break; }
        if (state.replayIndex == null || state.replayIndex >= total - 1) state.replayIndex = 0;
        state.replayPlaying = true;
        replayTimer = setInterval(() => {
          const n = run?.events?.length || 0;
          if (!n || state.dock !== "dock.replay" || state.replayIndex >= n - 1) {
            stopReplayTimer(); render(); return;
          }
          state.replayIndex++; render();
        }, 900);
        break;
      }
      case "exitReplay":
        stopReplayTimer();
        Object.assign(state, { dock: "dock.comms", replayIndex: null, runId: null });
        return refresh();
      case "toggle": state.open = !state.open || state.inspector; state.inspector = false; break;
      case "layout":
        if (arg === state.layout) return;
        saveLayout(); state.layout = arg; state.camera = null; render(); saveLayout(); return;
      case "arrange": viewport.arrange(); saveLayout(); return;
      case "zoom": return viewport.zoomBtn(Number(arg));
      case "fit": return viewport.fit(true);
      case "mini": return viewport.mini();
      case "legtoggle": return viewport.filter(arg);
      case "insp":
        return members.guardDiscard(() => { state.inspector = !state.inspector; render(); });
      case "pane": state.pane = arg; break;
      case "fly":
        if(!data.structureEditable)return notify(L("当前团队已固定。","The team structure is locked."));
        state.flyout = !state.flyout; state.linking = null; break;
      case "clear":
        return members.guardDiscard(() => {
          Object.assign(state, { selected: null, inspector: false, linking: null, flyout: false, open: false });
          render();
        });

      case "draftAI": case "draftEffort": case "draftPerm": case "draftAdv": case "draftLayer": case "draftSub":
      case "resetDraft": case "cancelDraft": case "commitCreate": case "commitEdit": case "retryModels":
        if (state.editable) return members.act(name, arg, r);
        return;
      case "saveMember":return shelf.action("libSaveRole");
      case "duplicateMember":return preview({action:"duplicate",role:r.id,name:r.name.slice(0,75)+L(" 副本"," copy")});
      case "message": return modal(t("dock.comms"), pre(run.messages.find(m => m.id === arg)), null, "close", { size: "default" });
      case "edge": {
        const edge = graph.edges.find(e => e.id === arg); if (!edge) return;
        const nName = id => graph.nodes.find(n => n.id === id)?.name || id;
        const relMap = { delegate: "delegates", comm: "communicates", own: "owns" };
        const curType = relMap[edge.kind] || "communicates";
        const fromRole = p.roles.find(x => x.id === edge.a);
        const typeButtons = state.editable ? `<div class="rel-picker-list" style="margin-top:8px">${[
          ["delegates", L("委派任务", "Delegate task"), false],
          ["communicates", L("横向沟通", "Lateral communication"), false],
          ["owns", L("拥有子代理", "Own subagent"), fromRole?.driver !== "api"],
        ].map(([rt, lbl, dis]) => `<button type="button" class="row-item ${curType === rt ? "cur" : ""}" data-action="createLink" data-arg="${esc([edge.a, edge.b, rt, curType].join("|"))}" ${curType === rt || dis ? "disabled" : ""}>
          <span class="grow"><b>${esc(lbl)}</b></span>${curType === rt ? ic("check", 14) : ""}</button>`).join("")}</div>` : "";
        return modal(t("rel." + edge.kind),
          `<div class="sc-card"><b>${esc(nName(edge.a))} → ${esc(nName(edge.b))}</b><small style="color:var(--ink-2)">${esc(edge.kind === "comm" ? L("横向沟通，不形成互相阻塞的任务依赖", "Lateral communication without blocking dependencies") : edge.kind === "own" ? L("子代理归属关系", "Managed subagent ownership") : L("任务委派与汇报方向", "Task delegation direction"))}</small></div>${typeButtons}`,
          state.editable ? () => preview({ action: "link", from: edge.a, to: edge.b, relType: curType, remove: true }) : null, "remove", { size: "small" });
      }
      case "handoff": return transferDialog();
      case "cancelH": case "waitH":
        await call("cancel-handoff", { runId: run.runId, handoffId: arg, wait: name === "waitH" }); return refresh();
      case "location": return call("location", { runId: run.runId, session: arg });
      case "resources": await refresh(); return projectSettings();
      case "recharge": {
        const fault = data.scheduling.unconfirmed.find(x => x.pool === arg);
        return modal(t("recharge"), note(t("rechargeWarning")) +
          data.scheduling.resources.filter(x => x.pool === arg).map(x => note(x.name + " · " + x.model)).join(""), async () => {
          await call("confirm-recharge", { ...fault, confirm: true }); sheet.close(); await refresh();
        }, "recharge", { size: "small" });
      }
      case "schedule":
        await call("schedule", { ticket: data.scheduling.jobs[0].id, action: arg });
        sheet.close(); return refresh();
      case "settings": return projectSettings();
      case "renameProject": {
        const nextName = ($("projSetName")?.value || "").trim();
        if (!nextName || nextName === p.name) return;
        await preview({ action: "title", name: nextName, goal: p.goal || undefined });
        notify(L("项目名称已更新", "Project renamed"));
        return projectSettings();
      }
      case "pickWorkspace": {
        const picked = await call("pick-workspace-dir");
        if (!picked?.root) return;
        await preview({ action: "workspace", root: picked.root, device: picked.device });
        notify(L("已关联本地工作目录", "Local workspace linked"));
        return projectSettings();
      }
      case "unlinkWorkspace": {
        await preview({ action: "workspace", root: null });
        notify(L("已解除本地目录关联", "Local workspace unlinked"));
        return projectSettings();
      }
      case "add":return shelf.quick();
      case "pull":return shelf.quick(arg,point);
      case "remove": return preview({ action: "remove", id: r.id });
      case "connect": state.linking = state.linking ? null : r?.id || true; break;
      case "unlink": return preview({ action: "link", from: r.id, to: arg, remove: true });
      case "node":
        if (state.linking && state.linking !== true && state.linking !== arg) return preview({ action: "link", from: state.linking, to: arg });
        if (state.linking) state.linking = arg;
        if (arg === state.selected && state.inspector && !members.isCreating()) return;
        return members.guardDiscard(() => {
          state.open = false;
          Object.assign(state, { selected: arg, inspector: true, pane: "overview", flyout: false });
          render();
        });
      case "blueprint":return shelf.action("libCapture","template");
      case "branchH": {
        const [taskId, version, role] = arg.split("|");
        return modal(t("transfer"), note(t("hybridHelp")) + note(plan().roles.find(x => x.id === role).name), async () => {
          await call("branch-handoff", { runId: run.runId, taskId, role, revision: Number(version), confirm: true });
          sheet.close(); await refresh();
        }, "transfer", { size: "small" });
      }
      case "launch": case "launchTeam": return launch();
      case "control": case "roleScope": case "branchScope": {
        const [act, id] = arg.split("|");
        const target = name === "roleScope" ? { agentId: id } : name === "branchScope" ? { taskId: id } : {};
        const apply = async () => { await call("control", { runId: run.runId, action: act, ...target }); if (sheet.open) sheet.close(); await refresh(); };
        return act === "resume" ? modal(t("resume"), note(t("continueHelp")), apply, "resume", { size: "small" }) : apply();
      }
      case "continueMaxRounds":
        if (sheet.open) sheet.close();
        await call("recover", { runId: run.runId, confirm: true });
        notify(L("已从检查点继续执行 (+2 轮)", "Continuing from checkpoint (+2 rounds)"));
        return refresh();
      case "recover": return modal(t(data.execution?.pending ? "reconcile" : "recover"), note(t(data.execution?.pending ? "hResume" : "recovery")), async () => {
        await call("recover", { runId: run.runId, confirm: true }); sheet.close(); await refresh();
      }, data.execution?.pending ? "reconcile" : "recover", { size: "small" });
      case "approve": case "reject": {
        const [taskId, executionId] = arg.split("|");
        await call("approve", { ...scope(), taskId, executionId, approved: name === "approve" });
        return refresh();
      }
      case "interrupt": case "send": {
        const session = run.nativeSessions.find(x => x.agentId === scope().agentId && !x.releasedAt && x.taskId === observer.primary(scope().agentId)?.taskId);
        await call(name, { ...scope(), sessionId: session.sessionId, turnId: session.turnId, message: $("guide").value });
        $("guide").value = ""; return refresh();
      }
    }
    render();
  }

  document.addEventListener("click", handle(e => {
    const target = e.target.closest("[data-action]");
    if (target && !target.closest("dialog") && !target.closest("#projNameSave")) $("popover").replaceChildren();
    if (target) return action(target.dataset.action, target.dataset.arg, null, target);
  }));
  document.addEventListener("keydown", e => {
    if (settingsCenter.isOpen() || sheet.open) return;
    if (e.key === "Escape" && $("popover").childElementCount) return $("popover").replaceChildren();
    if (e.key === "Escape" && state.view !== "nav.canvas") return request("home");
    if (!onCanvas()) return;
    if (e.target.id === "goalIn2" && !e.target.readOnly && !e.isComposing && e.key === "Enter") return request("launchTeam");
    if (e.key === "Escape") return request("clear");
    if (e.target.closest("input,textarea,select")) return;
    if (e.key === "Enter" && e.target.matches(".node")) return request("node", e.target.dataset.id);
    if ((e.metaKey || e.ctrlKey) && e.key === "k") { e.preventDefault(); $("goalIn2")?.focus(); }
    if (e.key === "f" && !e.metaKey && !e.ctrlKey) viewport.fit(true);
  });
  window.addEventListener("resize", () => {
    $("popover").replaceChildren();
    if (innerWidth < 1060 && state.side) { state.side = false; chromeResize(); }
  });
  function chromeResize() { if (data.projects) ui.chrome(); }

  CO.syncLocaleData(); syncWorkbenchChrome(); theme();
  if (typeof architecture?.onEnv === "function") architecture.onEnv(applyHostEnv);
  architecture?.command?.("env").then(res => { if (res?.value) applyHostEnv(res.value); }).catch(() => {});
  handle(() => refresh())();
  setInterval(handle(async () => {
    if (!members.busy() && !members.isDirty() && !members.isCreating() && p && !state.runId && !document.hidden && !sheet.open && !drawing &&
      !document.querySelector("#popover>*,#goalIn2:focus,#projectSearch:focus,#libFind:focus,#guide:focus,#flyQ:focus,#history:focus,#seek:focus,[data-query]:focus,[data-bind]:focus,[data-draft]:focus,[data-draft-select]:focus,[data-member]:focus,[data-ld]:focus") &&
      (["planning", "discovering", "waiting"].includes(data.planner?.state) || data.busy ||
        data.handoffs?.some(h => !["succeeded", "failed", "manual", "cancelled"].includes(h.state)) ||
        data.scheduling?.jobs[0]?.state === "waiting" || ["queued", "running"].includes(run?.state)))
      await refresh(p.id, true);
  }), 1000);
})();
