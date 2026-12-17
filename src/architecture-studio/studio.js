"use strict";
(() => {
  const $ = id => document.getElementById(id);
  const esc = text => String(text ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
  const t = id => CO.t(id.includes(".") && !id.startsWith("h.") ? id : "live." + id);
  const date = at => new Date(at).toLocaleString(CO.lang === "zh" ? "zh-CN" : "en");
  const b = (action, label, arg = "", cls = "btn", icon = "", attrs = "") =>
    `<button type="button" class="${cls}" data-action="${action}" data-arg="${esc(arg)}" ${attrs}>${icon ? I(icon,15) : ""}${esc(label)}</button>`;
  const icon = (action, label, glyph) => b(action,"","","rb",glyph,`title="${esc(label)}" aria-label="${esc(label)}"`);
  const row = (...items) => `<div class="row">${items.join("")}</div>`;
  const note = body => `<p class="mute">${esc(body)}</p>`;
  const pre = data => `<pre>${esc(JSON.stringify(data,null,2))}</pre>`;
  const details = (title,data) => `<details><summary>${esc(title)}</summary>${pre(data)}</details>`;
  const segment = (action, values, current) => `<div class="seg">${values.map(key =>
    b(action,t(key),key,"","",`aria-pressed="${key===current}"`)).join("")}</div>`;
  const field = (name, label, value = "", attrs = "") =>
    `<label>${esc(t(label))}<input name="${name}" value="${esc(value)}" ${attrs}></label>`;
  const select = (name, label, choices, current) => `<label>${esc(t(label))}<select name="${name}">${choices.map(([k,v]) =>
    `<option value="${esc(k)}" ${k === current ? "selected" : ""}>${esc(v)}</option>`).join("")}</select></label>`;
  const check = (name,label,on,value="yes") => `<label><input type="checkbox" name="${name}" value="${esc(value)}" ${on ? "checked" : ""}> ${esc(label)}</label>`;
  const help = key => b("help","?",key,"ib sm","",`title="${esc(t(key))}"`);
  const controls = (name, val) => `<div><b>${t(name)}</b>${tools().map(id => check(name,id,val?.includes(id),id)).join("")}</div>`;
  const tools = () => data.capabilities.filter(c => c.execution === "harness" && c.available).map(c => c.id);
  const state = { view:"nav.overview", tab:"planned", layout:"lanes", selected:null, runId:null,
    dock:"dock.comms", open:true, zoom:1, positions:new Map(), linking:null };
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
    if ($("app")) {
      $("app").dataset.window = hostEnv.managedByWorkbench ? "standalone" : "";
    }
  }
  function applyHostEnv(env) {
    if (!env || typeof env !== "object") return;
    const previousMode = hostEnv.embedded;
    const previousLang = CO.lang;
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
    if (data?.projects && (previousMode !== hostEnv.embedded || previousLang !== CO.lang)) render();
  }
  const isLive = () => state.tab === "live";
  const readOnly = () => !!state.runId || state.dock === "dock.replay";
  const plan = () => isLive() ? data.revision : p;
  const instance = id => isLive() && run?.instances.find(a => a.binding.key === id);
  const roles = () => (plan()?.roles || []).filter(r => !isLive() || instance(r.id));
  const chosen = () => roles().find(r => r.id === state.selected);
  const args = extra => ({id:p?.id,version:p?.version,...extra});
  const scope = () => ({runId:run.runId,agentId:instance(state.selected)?.id});
  function notify(text) {
    if (sheet.open) { $("error").textContent = text; return; }
    const toast = document.createElement("div");
    toast.className = "toast";
    toast.textContent = text;
    $("toasts").append(toast);
    setTimeout(() => toast.remove(),4000);
  }
  const handle = fn => async e => { try { await fn(e); } catch (err) { notify(err.message); } };
  async function call(action, extra) {
    const result = await architecture.command(action, args(extra));
    if (result.error) throw new Error(result.error);
    return result.value;
  }
  async function refresh(id = p?.id, poll = false) {
    const seq = ++sequence;
    const next = await call("snapshot", {id,runId:state.runId});
    if (seq !== sequence || (poll && (sheet.open || drawing))) return;
    if (poll && next.run?.cursor === run?.cursor && next.busy === data.busy && !!next.waiting === !!data.waiting
      && next.project.version === p.version && next.error === data.error
      && next.scheduling?.jobs[0]?.revision === data.scheduling?.jobs[0]?.revision) return;
    if (!data.projects && !id && next.projects.length) {
      const saved = localStorage.getItem("as-project");
      const target = next.projects.find(x => x.id === saved) || next.projects[0];
      state.view = "nav.canvas";
      if (next.project?.id !== target.id) return refresh(target.id);
    }
    if (!poll && next.project?.id) localStorage.setItem("as-project", next.project.id);
    data = next; p = data.project; run = data.run;
    if (isLive() && roles().length === 1 && !chosen()) state.selected = roles()[0].id;
    render();
  }
  function modal(title, html, submit, label = "next") {
    sheet.innerHTML = `<form><header class="row"><h2 class="grow">${esc(title)}</h2>${b("close","","","ib","x")}</header>
      ${html}<div id="error" role="alert" style="color:var(--danger)"></div>
      ${submit ? `<footer class="row">${b("close",t("close"))}<button class="btn primary" type="submit">${t(label)}</button></footer>` : ""}</form>`;
    if (!sheet.open) sheet.showModal();
    sheet.querySelector("form").onsubmit = handle(async event => {
      event.preventDefault();
      if (!submit) return;
      const button = event.currentTarget.querySelector("[type=submit]");
      button.disabled = true;
      try { await submit(new FormData(event.currentTarget)); } finally { button.disabled = false; }
    });
  }
  async function preview(change) {
    const {version,hash,diff} = await call("preview",{change});
    modal(t("diff") + " · v" + version, note(t("pending")) + pre(diff), async () => {
      const saved = await call("apply",{change,hash});
      state.tab = "planned"; state.linking = null;
      if (saved.roles.length > p.roles.length) state.selected = saved.roles.at(-1).id;
      await refresh();
      sheet.close();
    }, "save");
  }
  function resourceSettings() {
    const info = data.scheduling, policy = info.policy;
    const display = resourceDisplay.format(info, CO.lang);
    const available = info.resources.filter(r => !r.issue);
    const label = r => display.binding(r) + (r.profileId ? " · " + (data.profiles.find(m => m.profileId === r.profileId)?.name || r.profileId) : "");
    const job = info.jobs[0];
    const queue = ["waiting","paused"].includes(job?.state) ?
      row(b("schedule", t(job.state === "paused" ? "resume" : "pause"), job.state === "paused" ? "resume" : "pause"),
        b("schedule", t("cancel"), "cancel")) : "";
    modal(t("resources"), display.jobs.flat().map(note).join("") + queue +
      note(display.slots) + display.pools.map(note).join("") +
      info.unconfirmed.map(({pool}) => b("recharge",t("recharge")+" · "+
        info.resources.filter(r => r.pool === pool).map(label).join(", "),pool)).join("") +
      select("preferred","preferred",[["",t("original")], ...available.map(r => [r.id,label(r)])],policy.preferred) +
      "<b>"+t("alternatives")+"</b>" + available.map(r => check("alternatives",label(r),policy.alternatives.includes(r.id),r.id)).join("") +
      note(t("resHelp")) + check("auto",t("resAuto"),policy.auto) + check("waitFirst",t("waitFirst"),policy.waitFirst) +
      select("takeover","policyH",["off","wait","available","quality","cost","order"].map(k=>[k,t("h."+k)]),policy.takeover) +
      note(t("infoH")) + available.map((_,i)=>select("successors","priorityH",
        [["","—"],...available.map(r=>[r.id,label(r)])],policy.successors?.[i])).join("") +
      check("auditAfter",t("auditH"),policy.auditAfter) +
      check("paidFallback",t("paidFallback"),policy.paidFallback) + note(t("spent")+" · "+info.spent) +
      field("calls","perRun",policy.apiCalls,'type="number" required min="0" max="6"') +
      field("total","totalCalls",policy.totalCalls ?? "",'type="number" min="0" max="1000000"') +
      field("parallel","parallel",policy.concurrency,'type="number" required min="1" max="3"'),
      f => preview({action:"resources",value:{preferred:f.get("preferred"),alternatives:f.getAll("alternatives"),
        takeover:f.get("takeover"),successors:[...new Set(f.getAll("successors").filter(Boolean))],auditAfter:f.has("auditAfter"),
        auto:f.has("auto"),waitFirst:f.has("waitFirst"),paidFallback:f.has("paidFallback"),apiCalls:Number(f.get("calls")),
        totalCalls:f.get("total")===""?null:Number(f.get("total")),concurrency:Number(f.get("parallel"))}}),"preview");
  }
  function projectSettings() {
    modal(t("project"), note(p.root || t("local")) +
      select("mode","project",["manual","template","automatic"].map(k => [k,t("mode."+k)]),p.mode) +
      note(t("auto")) + row(controls("allowed",p.allowed), controls("defaults",p.defaults)) +
      field("budget","budget",p.toolBudget,'type="number" min="0" max="200" required') +
      check("share",t("share"),p.share) + note(p.id),
      f => preview({action:"project",mode:f.get("mode"),allowed:f.getAll("allowed"),defaults:f.getAll("defaults"),
        toolBudget:Number(f.get("budget")),share:f.has("share")}),"preview");
  }
  function roleEditor(r = {}) {
    modal(t("role"), field("name","name",r.name,"required maxlength=90") +
      field("responsibility","responsibility",r.responsibility,"maxlength=300") +
      select("layer","layer",[1,2,3].map(i => ["L"+i,"L"+i+" · "+t("layer."+i)]),r.layer || "L2") +
      select("driver","driver",["api","programmable","native"].map(d => [d,t("driver."+d)]),r.driver) +
      '<div id="binding"></div><details open><summary>'+t("advanced")+'</summary><div id="policy"></div>'+
      `<label>${t("files")}<textarea rows="2" name="files">${esc(r.files?.join("\n"))}</textarea></label></details>`,
      f => {
        const driver = f.get("driver"), provider = f.get("provider"), profileId = f.get("profile") || null;
        const profile = data.profiles.find(item => item.profileId === profileId);
        return preview({ action:"role",value:{ id:r.id, name:f.get("name"), responsibility:f.get("responsibility"),
          layer:f.get("layer"),driver,provider,profileId,model:profile?.model || f.get("model"), effort:f.get("effort"),
          sourceWrite:f.has("sourceWrite"),proposePatch:f.has("proposePatch"),inherit:f.has("inherit"), readOnly:driver==="api" ? f.has("strict") : provider==="codex" && !!f.get("model"),
          allow:f.getAll("allow"), deny:f.getAll("deny"), skills:f.has("skill") ? ["integrity_review"] : [],
          groups:f.has("group") ? ["integrity"] : [],toolBudget:Number(f.get("budget") || 0),
          files:f.get("files").trim().split(/\r?\n/).filter(Boolean) } });
      }, "preview");
    const form = sheet.querySelector("form").elements;
    function bindings() {
      const kind = form.driver.value, api = kind==="api";
      $("binding").innerHTML = api ? select("profile","profile",[["",t("default")],...data.profiles.map(m =>
        [m.profileId,m.name+" · "+m.model])],r.profileId) + '<div id="effort"></div>' + (data.profiles.length ? "" : note(t("noModel")))
        : select("provider","driver",[["codex","Codex"],["antigravity","Antigravity"]],r.provider) +
          (kind==="programmable" || kind==="native" ? field("model","model",r.model,kind==="programmable"?"required":"")+field("effort","effort",r.effort,kind==="programmable"?"required":"") : "");
      $("policy").innerHTML = api ? row(controls("allow",r.allow),controls("deny",r.deny)) +
        check("inherit",t("inherit"),r.inherit ?? true)+check("strict",t("strict"),r.readOnly ?? true)+check("group",t("group"),r.groups?.length)+check("skill",t("skill"),r.skills?.length)+
        field("budget","budget",r.toolBudget ?? 6,'type="number" min="0" max="100" required')+note(t("noNetwork"))
        : note(t("advisory"))+note(t("constraints"))+(kind==="programmable" ?
          check("sourceWrite",t("sourceWrite"),r.sourceWrite)+check("proposePatch",t("proposePatch"),r.proposePatch)+field("budget","budget",r.toolBudget ?? 1,'type="number" min="0" max="100" required'):"");
      if (!api) return;
      const effort = () => {
        const item = data.profiles.find(m => m.profileId === form.profile.value);
        $("effort").innerHTML = item?.supportedEfforts.length ? select("effort","effort",
          [["",t("default")+" · "+(item.defaultEffort || "—")],...item.supportedEfforts.map(v => [v,v])],item.profileId===r.profileId ? r.effort : "") : "";
      };
      form.profile.onchange = effort;
      effort();
    }
    form.driver.onchange = bindings;
    bindings();
  }
  function organizationDialog() {
    let body=note(t("hybridHelp"))+field("goal","task","","required maxlength=600")+field("criterion","criteriaH","","required maxlength=240");
    for (const [i,r] of p.roles.entries()) {
      const modes=[["run",t("hybridActive")],["skip",t("hybridSkip")]];
      const standby=p.resources?.successors.includes(r.id);
      if (standby) modes.push(["standby",t("hybridReserve")]);
      const parents=p.roles.filter(x=>x.layer<r.layer && x.driver==="api");
      body+=note([r.layer,r.name,r.provider,r.model || r.profileId].filter(Boolean).join(" · "))+
        row(select("mode"+i,"hybridMode",modes,standby?"standby":"run"),
          parents.length?select("parent"+i,"hybridParent",[["","—"],...parents.map(x=>[x.id,x.name])]):"")+
        field("work"+i,"task",r.responsibility,"maxlength=600")+
        (r.files.length?select("file"+i,"file",[...(r.driver==="api"?[["","—"]]:[]),...r.files.map(k=>[k,k])]):"")+
        check("exclusive"+i,t("hybridExclusive"),!r.readOnly)+
        note(t("hybridAfter"))+p.roles.filter(x=>x!==r).map(x=>check("after"+i,x.name,false,x.id)).join("");
    }
    body+=check("panel",t("hybridPanel"),false);
    if (p.roles.some(r=>r.driver!=="api")) body+=check("vendorBlock",t("hybridBlock"),false);
    if (p.roles.some(r=>r.provider==="antigravity")) body+=check("restricted",t("hybridRestricted"),false);
    modal(t("hybrid"),body,async f=>{
      const jobs=p.roles.flatMap((r,i)=>f.get("mode"+i)==="skip"?[]:[{role:r.id,work:f.get("work"+i),
        standby:f.get("mode"+i)==="standby",file:f.get("file"+i),parent:f.get("parent"+i),
        after:f.getAll("after"+i),exclusive:f.has("exclusive"+i)}]);
      await call("start",{type:"hybrid",jobs,confirm:true,requireVendorBlock:f.has("vendorBlock"),restricted:f.has("restricted"),panel:f.has("panel"),
        goal:f.get("goal"),criteria:[f.get("criterion")]});
      sheet.close();
      Object.assign(state,{tab:"live",runId:null,dock:"dock.comms",open:true});
      await refresh();
    },"run");
  }
  function startDialog(kind) {
    if (kind==="hybrid") return organizationDialog();
    const r = chosen(), direct = kind === "integrity";
    const files = r.files.map(k => [k,k]);
    let body = note(r.name+" · v"+p.version+" · "+(p.root || p.name));
    if (kind==="implement" || kind==="source") {
      const targets=(p.resources?.successors || []).map(id=>p.roles.find(v=>v.id===id)).filter(v=>v && v.id!==r.id);
      body+=(kind==="source" ? note(t("sourceHelp"))+note(r.files.join(" · ")) : note(t("editHelp"))+select("file","file",files.filter(([f])=>f.endsWith(".sql"))))+
        field("goal","task","","required maxlength=600")+field("initial","initialEdit","","required maxlength=300")+
        field("remaining","continueEdit","","required maxlength=300")+field("criterion","criteriaH","","required maxlength=240")+
        note([r,...targets].map(v=>v.name+" · "+v.provider+" / "+v.model).join(" → "))+
        check("allowWrite",t(kind==="source"?"grantSource":"grantWrite"),false);
    } else if (direct) {
      body += select("tool","tb.tools",data.effective[r.id].filter(k => ["text_digest","file_digest"].includes(k)).map(k => [k,k])) +
        field("text","text","","maxlength=1800") + (files.length ? select("file","file",files) : "");
    } else {
      body += field("goal","task","","required maxlength=600") + field("criterion","criteriaH","","maxlength=240") + note(t("resRetry"));
      if (kind==="review") body+=note(t("fileH"))+(r.provider==="codex"?check("restricted",t("restrictedH"),false):note(t("restrictedH")));
      const policy = data.scheduling?.policy;
      if (policy?.auto && !policy.waitFirst) body += note(t("alternatives")+" · "+
        data.scheduling.resources.filter(r => policy.alternatives.includes(r.id)).map(r => r.provider+" / "+r.model).join(", "));
      if (kind==="guidance" || kind==="review") body += select("file","file",files) + (kind==="guidance"?note(t("guidance")):"");
      else body += (files.length && p.root ? select("handoffFile","file",[["","—"],...files])+note(t("fileH")):"") + note(t("api")) + (p.roles.length>1 ? check("ensemble",t("ensemble"),false) : "");
    }
    modal(t("run"),body,async f => {
      const started = await call("start",{type:kind,role:r.id,confirm:true,...Object.fromEntries(f),allowWrite:f.has("allowWrite"),criteria:[f.get("criterion")].filter(Boolean),restricted:f.has("restricted"),ensemble:f.has("ensemble")});
      sheet.close();
      Object.assign(state,{tab:"live",runId:null,dock:"dock.comms",open:true});
      await refresh();
      const ticket = data.scheduling?.jobs[0];
      if (started === ticket?.id && ticket.state === "waiting") {
        state.tab = "planned";
        render();
        resourceSettings();
      }
    }, "run");
  }

  function render() {
    const cv = state.view==="nav.canvas" && !!p;
    const draft = $("guide")?.dataset.target===state.selected ? $("guide").value : null;
    const scroll = $("cv") && [$("cv").scrollLeft,$("cv").scrollTop];
    $("rail").innerHTML = hostEnv.managedByWorkbench ? "" : icon("chat",t("mod.Chat"),"chat")+b("home","","","rb","arch",'aria-current="page"')+
      '<div class="sp"></div>'+icon("tutorial",t("tutorial"),"play")+icon("theme",t("theme"),"sun")+
      b("lang",CO.lang==="zh"?"EN":"中","","rb")+b("help","?","","rb");
    $("side").innerHTML = `<div class="side-head"><h2>${t("nav.arch")}</h2>${b("side","","","ib","sidebar")}</div>`+
      ["nav.overview","nav.library","tb.tools","tb.models"].map((v,i) => b("page",t(v),v,"nav",["overview","user","tools","cpu"][i],
        v===state.view?'aria-current="page"':"")).join("")+
      `<div class="grp"><span class="overline">${t("nav.projects")}</span>${b("new","","","ib sm","plus")}</div><div class="projects">`+
      data.projects.map(x => b("project",x.name,x.id,"proj truncate "+(p?.id===x.id?"open":""),"arch",`title="${esc(x.name)}"`)+
        (cv && x.id===p.id ? `<div class="proj-sub open"><div>${b("tab",t("nav.canvas"),"planned","nav","arch")}${b("tab",t("nav.runs"),"live","nav","history")}</div></div>`:"")).join("")+
      '</div>'+b("tutorial",t("tutorial"),"","nav","play");
    const standaloneTools = (hostEnv.managedByWorkbench && !hostEnv.embedded)
      ? icon("theme",t("theme"),"sun") + b("lang",CO.lang==="zh"?"EN":"中","","btn sm") + b("dockback",CO.lang==="zh"?"收回主窗口":"Dock","","btn sm")
      : "";
    const admission = data.scheduling?.jobs[0];
    const queueLabel = admission?.state === "waiting" ? "resWait" : admission?.state === "paused" ? "resPaused" : "resources";
    $("toolbar").innerHTML = b("side","","","ib","sidebar") + `<b class="truncate">${esc(cv?p.name:t(state.view))}</b><span class="grow"></span>`+
      (cv && !state.runId ? b("resources",t(queueLabel),"","btn sm") : "")+
      (cv ? segment("tab",["template","planned","live"],state.tab)+help("hMode")+'<span class="grow"></span>'+ (readOnly() ? t("history") :
        b("settings",t("mode."+p.mode),"","btn","template")+b("change",t("change"),"","btn","sparkle")+
        b("add",t("tb.newRole"),"","btn primary","plus")) : help("hLayer")+b("new",t("nav.newProj"),"","btn primary","plus")) + standaloneTools;
    $("view").innerHTML = cv ? canvas() : page();
    if (draft && $("guide")) $("guide").value = draft;
    if (scroll && $("cv")) $("cv").scrollTo(...scroll);
    if ($("history")) $("history").onchange = handle(async e => {
      state.runId = e.target.value || null; state.selected = null;
      state.dock = state.runId ? "dock.replay" : "dock.comms"; state.open = true; await refresh();
    });
  }
  function page() {
    let body, sub = "";
    if (state.view==="nav.overview") {
      sub = data.projects.length ? t("overview") : t("new");
      body = data.projects.map(x => `<button class="tr" data-action="project" data-arg="${x.id}"><b>${esc(x.name)}</b>
        <span>${CO.t("tb.rolesCount",{n:x.count})}</span><span>${t("mode."+x.mode)}</span><span class="chip">v${x.version}</span></button>`).join("")+
        '<div class="live-box">'+row(b("tutorial",t("tutorial"),"","btn","play"),b("help",t("help")))+note(t("constraints"))+'</div>';
    } else if (state.view==="nav.library") {
      sub = t("hRole");
      body = data.library.map(r => `<div class="tr"><b>${esc(r.name)}</b><span>${r.layer} · ${esc(r.driver)}</span><span>v${r.version}</span>
        ${p?b("pull",t("add")+" · "+p.name,r.id):""}</div>`).join("");
    } else if (state.view==="tb.models") {
      sub = t("hDriver");
      body = data.profiles.map(m => `<div class="tr"><b>${esc(m.name)}</b><span>${esc(m.model)}</span><span>${esc(m.supportedEfforts.join(" · "))}</span>
        <span>${esc(m.defaultEffort || "—")}</span></div>`).join("") || note(t("noModel"));
    } else {
      sub = t("hTools");
      body = data.capabilities.map(c => `<div class="tr"><div>${details(c.name,c)}</div><span>${esc(c.provider)} · ${esc(c.type)}</span>
        <span>${esc(c.configuration)} · ${esc(c.verification)}</span><span>v${c.version}</span></div>`).join("");
    }
    return `<div class="page"><div class="page-in"><div class="page-head"><div><h1>${esc(t(state.view))}</h1>${note(sub)}</div></div>
      <div class="live-list">${body || note(t("empty"))}</div></div></div>`;
  }

  function canvas() {
    const edit = !isLive() && !readOnly();
    const panel = state.tab==="template" ? templates() : inspector(edit);
    return `<section class="studio-wrap">
      <div class="ctx-bar">${segment("layout",["lanes","free"],state.layout)}${help("hLayer")}
      ${edit ? b("connect",state.linking?t("target"):t("connect"),"","btn sm","branch") : ""}
      ${b("zoom","−","-1","ib sm")}${Math.round(state.zoom*100)}%${b("zoom","+","1","ib sm")}
      <span class="grow"></span>${isLive() && readOnly() ? t("history") : ""} v${plan()?.version || "—"}
      ${p.version!==plan()?.version ? " → v"+p.version : ""}${help("hRole")}</div>
      <div class="studio"><div class="cv-col"><div id="cv" class="cv">${diagram()}</div></div>
      <aside class="insp"><div class="insp-in">${panel}</div></aside></div>${dock()}</section>`;
  }
  const positionKey = id => p.id+":"+state.layout+":"+id;
  function diagram() {
    const list = roles(), lanes = state.layout==="lanes";
    if (!list.length) return `<div class="live-empty">${note(t(isLive()?"noRun":"inspect"))}${isLive()?b("tab",t("planned"),"planned"):b("add",t("tb.newRole"))}</div>`;
    const pts = new Map(), counts = [0,0,0];
    let w = 0,h = 0;
    const nodes = list.map((r,i) => {
      const a = instance(r.id), lane = Number(r.layer[1])-1;
      const {x,y} = state.positions.get(positionKey(r.id)) || (lanes ? {x:40+254*counts[lane]++,y:40+148*lane} :
        {x:36+i%3*250,y:40+Math.floor(i/3)*140+35*(i%2)});
      pts.set(r.id,{x,y});
      w=Math.max(w,x+255);h=Math.max(h,y+120);
      const branch=a && data.hybrid?.branches.find(x=>x.owner===a.id);
      const status=a && data.hybrid && (branch ? resourceDisplay.format(data.scheduling,CO.lang).t(branch.reason || branch.state) :
        t(data.hybrid.branches.some(x=>x.role===r.id)?"hybridMoved":"hybridStandby"));
      const model = a?.pinnedModel?.model || r.model || (r.driver==="api"?t("default"):r.provider);
      return `<button class="node ${r.id===state.selected?"selected":""} ${state.linking===r.id?"connect-src":""}" data-action="node" data-arg="${r.id}" style="left:${x}px;top:${y}px">
        <div class="nb"><div class="n-top"><span class="av">${esc(r.name.slice(0,2))}</span><div class="tx">
        <div class="n-name truncate">${esc(r.name)}</div><div class="n-sub"><span class="ltag">${r.layer}</span>${esc((a && data.handoffs?.at(-1)?.target?.agent===a.id ? t("currentH")+" · " : "")+(status || a?.state || r.responsibility || t("driver."+r.driver)))}</div></div></div>
        <div class="n-foot"><span class="app-tag">${esc(t("driver."+r.driver))}</span><span class="mdl truncate">${esc(model)}</span>
        <span class="tools">${I("tools",12)}${a ? a.binding.tools.effective.length : data.effective[r.id].length}</span></div></div></button>`;
    });
    const live=isLive() && data.hybrid?.topology;
    const role=id=>run.instances.find(a=>a.id===id)?.binding.key;
    const links=live?[...live.ownership,...live.communication].map(e=>({from:role(e.from),to:role(e.to)})):plan().edges;
    const edges = links.filter(e=>pts.has(e.from)&&pts.has(e.to)).map(e=>{
      const a=pts.get(e.from),d=pts.get(e.to),down=Math.abs(d.y-a.y)>80;
      const x=a.x+106,y=a.y+40,dx=d.x+106,dy=d.y+40;
      const sign=Math.sign(down?dy-y:dx-x);
      const path=down ? `M${x} ${y+40*sign} C${x} ${(y+dy)/2} ${dx} ${(y+dy)/2} ${dx} ${dy-44*sign}` :
        `M${x+106*sign} ${y} L${dx-110*sign} ${dy}`;
      return `<path d="${path}" fill="none" stroke="var(--accent)" stroke-width="1.5" marker-end="url(#arrow)"/>`;
    }).join("");
    return `<div class="board" style="zoom:${state.zoom};width:${w}px;height:${Math.max(h,lanes?444:0)}px">
      ${lanes?[1,2,3].map(i=>`<div class="band" style="top:${148*(i-1)}px;height:148px" title="${t("layer."+i+".hint")}">L${i}　${t("layer."+i)}</div>`).join(""):""}
      <svg width="100%" height="100%"><defs><marker id="arrow" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto"><path d="M0 0L6 3L0 6Z" fill="var(--accent)"/></marker></defs>${edges}</svg>${nodes.join("")}</div>`;
  }
  function panel(title, body) {
    return `<div class="insp-head"><div class="insp-title"><h3 class="grow truncate">${esc(title)}</h3>${help("hTools")}</div></div><div class="inside">${body}</div>`;
  }
  function templates() {
    return panel(t("template"),note(t("hMode"))+(p.roles.length?b("blueprint",t("templates")):"")+
      data.blueprints.map(x=>`<div class="live-box">${esc(x.name)} · v${x.revision}${b("load",t("useTemplate"),x.id)}</div>`).join(""));
  }
  function inspector(edit) {
    const r=chosen(), rev=plan();
    const intro = rev ? note("v"+rev.version+" · "+date(rev.at)+" · "+t("author")) : "";
    if (!r) return panel(t("project"), intro + note(t(isLive() && !run ? "noRun":"inspect"))+
      (edit?row(b("add",t("tb.newRole"),"","btn primary","plus"),b("settings",t("config"))):"")+
      note(t("pending"))+note(p.root || p.id)+note(t("hRole"))+note(t("hGraph")));
    const actor=instance(r.id), session = actor && run.nativeSessions.find(x=>x.agentId===actor.id);
    const task=actor && run.tasks.find(x=>x.recipient===actor.id);
    const effective=actor?actor.binding.tools.effective:data.effective[r.id];
    const active = run && ["queued","running","paused"].includes(run.state);
    const def=data.library.find(x=>x.id===(p.sources?.[r.id]?.id || r.id));
    let actions="";
    if (edit) {
      const ready = p.mode!=="automatic" && !active && !["waiting","paused","unknown","reserved","running"].includes(data.scheduling?.jobs[0]?.state);
      const api = r.driver==="api";
      const program = (r.driver==="programmable" || (r.driver==="native" && r.provider==="codex" && r.model && r.readOnly)) && r.files.length && p.root;
      actions = row(b("edit",t("edit")),b("remove",t("remove")),b("publish",t("publish")),def?b("update",t("pull")+" v"+def.version,def.id):"")+
        row(api && effective.length && ready?b("start",t("tools"),"integrity"):"",
          program && r.driver==="programmable" && r.provider==="codex" ? b("start",t("verifyH"),"review","btn","play",ready?"":"disabled"):"",
          b("start",program?(r.driver==="programmable" && r.provider==="codex"?"Codex":t("verifyH")):api?"API":t("unavailable"),api?"api":r.driver==="programmable" && r.provider==="codex"?"guidance":"review","btn primary","play",
            ready && (program || (api && data.profiles.length)) ? "" : "disabled"))+
        note(p.mode==="automatic"?t("auto"):api?t("hTools"):t("constraints"));
      if (p.roles.length>=2) actions+=row(b("start",t("hybrid"),"hybrid","btn","branch",ready?"":"disabled"));
      if (program && r.sourceWrite) {
        const configured=p.resources?.takeover && p.resources.takeover!=="off" && p.resources.successors.some(id=>id!==r.id);
        actions+=row(b("start",t("source"),"source","btn","play",ready && configured?"":"disabled"),
          configured?"":b("resources",t("resources")))+note(t("sourceHelp"));
      }
      if (program && r.proposePatch && r.files.some(file=>file.endsWith(".sql"))) {
        const configured=p.resources?.takeover && p.resources.takeover!=="off" && p.resources.successors.some(id=>id!==r.id);
        actions+=row(b("start",t("implement"),"implement","btn","play",ready && configured?"":"disabled"),
          configured?"":b("resources",t("resources")));
      }
      if (!api) actions+=note(t("advisory"));
      if (!api && r.driver==="programmable" && r.provider==="codex" && !program) actions+=note(t("scopeHint"));
    } else if (actor) {
      actions=note(t("instance")+" · "+actor.id)+note(task?.nativeReason || task?.failure || task?.state);
      const execution = data.execution;
      if (!readOnly() && execution && !execution.paused && !execution.cancelled && (data.hybrid || !session && task?.harness)) {
        const scope = (key,id) => {
          const paused = execution.scopes.some(s => s.holds.includes(id));
          const action = paused ? "resume" : "pause";
          return row(note(t(key)),b(key,t(action),action+"|"+id,"btn sm","",paused && data.busy && !data.hybrid ? "disabled" : ""),
            b(key,t("cancel"),"cancel|"+id,"btn sm"));
        };
        const open = execution.scopes.filter(s=>s.agentId===actor.id && !s.stop);
        if (open.length) actions+=scope("roleScope",actor.id)+open.map(s=>note(s.taskId.slice(0,8))+scope("branchScope",s.taskId)).join("");
      }
      if (data.hybrid && task) {
        const br=data.hybrid.branches.find(x=>x.id===task.taskId);
        actions+=details(t("hybridTree"),br);
        if (br?.portable && !readOnly() && !execution.paused && !execution.cancelled) {
          for (const target of run.instances.filter(i=>!data.hybrid.branches.some(x=>x.role===i.binding.key || x.owner===i.id))) {
            const id=target.binding.key;
            actions+=b("branchH",t("transfer")+" → "+plan().roles.find(x=>x.id===id).name,[br.id,br.version,id].join("|"));
          }
        }
      }
      if (p.root && !readOnly()) actions+=b("location",t("folderH"));
      if (session?.sessionId) {
        if (session.provider==="codex" && !readOnly()) actions+=b("location",t("sessionH"),session.sessionId);
        actions+=note(t("session")+" · "+session.sessionId);
        const canSend = data.waiting?.agentId===actor.id || (task.nativeStage==="started" && task.program && !task.program.providerTerminal);
        if (!data.hybrid && !data.writes?.length && canSend && !readOnly() && data.busy && !execution?.stopping && !execution?.cancelled) actions+=`<textarea id="guide" data-target="${r.id}" rows="3" maxlength="600" placeholder="${t("waiting")}"></textarea>`+
          row(b("send",t("send"),"","btn primary"),b("interrupt",t("interrupt")));
        actions+=details(t("receipt"),session);
      }
      for (const e of task?.harness?.toolExecutions || []) if (e.status==="pending-approval" && !readOnly()) {
        actions+=pre([e.toolId,e.args])+row(b("approve",t("approve"),e.executionId),b("reject",t("reject"),e.executionId));
      }
      for (const h of data.handoffs || []) if ([h.source.agent,h.target?.agent].includes(actor.id))
        actions+=details(t("transfer")+" · "+t("h."+h.state),h);
      actions+=details(t("details"),{actor,task});
    }
    return panel(r.name,`<div class="live-box">${row('<span class="chip">'+r.layer+'</span>',t("driver."+r.driver),help("hDriver"))}
      ${esc(r.responsibility)}${actions}</div><div class="live-box">${t("model")} · ${esc(actor?.pinnedModel?.model || r.model || t("default"))} / ${esc(actor?.pinnedModel?.effort || r.effort || "—")}
      ${note(t("tb.tools")+" · "+(effective.join(", ")||"—"))}${t("budget")} · ${r.toolBudget} / ${rev.toolBudget}
      ${details(t("config"),r)}${intro}</div>`+
      rev.edges.filter(e=>e.from===r.id).map(e=>row("→ "+esc(rev.roles.find(x=>x.id===e.to).name),edit?b("unlink",t("remove"),e.to):"")).join(""));
  }
  function transferDialog() {
    const targets = data.scheduling.resources.filter(r=>!r.issue && !instance(r.id));
    const options = targets.map(r=>[r.id,r.name+" · "+r.provider+" / "+r.model]);
    if (p.resources?.successors?.length) options.unshift(["",t("policyH")]);
    const taskId = run.tasks.at(-1).taskId, runId = run.runId, requestId = crypto.randomUUID();
    modal(t("transfer"),note(t("infoH"))+select("role","successor",options)+
      field("reason","reasonH","","required maxlength=160")+field("remaining","remainingH","","maxlength=300"),async f=>{
      await call("handoff",{...Object.fromEntries(f),runId,taskId,requestId,confirm:true});
      sheet.close();await refresh();
    },"transfer");
  }
  function dock() {
    const options=data.history.map((x,i)=>`<option value="${i?x.id:""}" ${x.id===run?.runId?"selected":""}>${date(x.at)} · ${esc(x.state)}</option>`).join("");
    let body="", controls="";
    if (run) {
      for (const task of run.tasks) {
        const g=task.program?.guidance;
        if (g) body+=note(t("author")+" → "+g.agentId+" · "+g.sessionId+" · "+(task.program.providerTerminal ||
          (task.native?.runId?t("started"):task.program.submittedAt?t("submitted"):t("pendingSend"))))+
          `<div class="live-msg">${esc(g.message)}</div>`;
        if (task.program?.interventions?.length) body+=pre(task.program.interventions);
      }
      for (const message of run.messages) body+=pre(message);
      for (const result of run.results) body+=`<div class="live-msg">${esc(result.verification)} · ${esc(result.body)}</div>`;
      if (state.dock==="dock.replay") body=note(t("history"))+run.events.map(e=>details(date(e.at)+" · "+e.type,e)).join("");
      else body+=details(t("details"),{usage:run.usage,budget:run.budget,resources:run.resourceLedger,tasks:run.tasks});
      const e = data.execution;
      if (e) {
        const display = resourceDisplay.format(data.scheduling,CO.lang);
        const auto = data.scheduling.jobs.find(j => j.runId===run.runId)?.execution?.auto;
        body=display.lifecycle({...e,auto}).map(note).join("")+body;
        const last = data.handoffs?.at(-1);
        const moving = last && !["succeeded","failed","cancelled"].includes(last.state);
        const name = id=>data.revision.roles.find(r=>r.id===id)?.name || "…";
        for (const h of data.handoffs || []) {
          body=note(date(h.at)+" · "+name(h.source.role)+" → "+name(h.target?.role || h.requested)+" · "+t("h."+h.state)+" · "+(h.error || h.reason))+
            note(t("remainingH")+" · "+h.remaining)+(h.basis?.reasons || []).filter(x=>x.reason).map(x=>note(name(x.role)+" · "+x.reason)).join("")+details(t("packetH"),h)+body;
        }
        if (data.hybrid) body=note(t("hybridTree"))+display.branches(data.hybrid,data.revision.roles).map(note).join("")+
          details(t("details"),data.hybrid)+body;
        const writing=!!data.writes?.length;
        const between=writing && data.writes.length===1 && data.writes[0].receipt?.state==="verified" && run.state==="running";
        for (const w of data.writes || []) {
          const count=w.receipt?.state==="verified" && w.receipt.verification?.passed;
          body=note(t("editLog")+" · "+w.stage+" · "+name(w.role)+" / "+w.provider+" · "+(w.failure || (count ? t("testsPassed")+" "+count : t("pending"))))+
            (w.receipt?.changes || []).map(c=>note(display.t("file."+c.kind)+" · "+(c.from?c.from+" → ":"")+c.file)).join("")+
            (count && w.receipt.verification.build==="linked" ? note(t("buildOK")):"")+
            details(w.receipt?.kind==="provider-workspace" ? t("sourceReceipt"):w.receipt?.file || t("details"),w)+body;
        }
        if (between) body=note(t("handoffNeeded"))+body;
        controls=help("hResume");
        if (!readOnly() && moving && !last.target) {
          controls+=b("cancelH",t("cancelH"),last.id)+(writing?"":b("waitH",t("waitH"),last.id));
        } else if (!data.hybrid && (!writing || between) && !readOnly() && !moving && !e.paused && !e.cancelled && data.revision.version===p.version &&
          run.instances.length<4 && run.tasks.length===(data.handoffs || []).filter(h=>h.target).length+1 &&
          data.scheduling.resources.some(r=>!r.issue && !instance(r.id))) controls+=b("handoff",t("transfer"));
        if (!readOnly() && (!["cancelled","completed","timed-out","failed","budget-exhausted"].includes(run.state) || e.retryable)) {
          if (e.pending && !data.busy) controls+=b("recover",t("reconcile"));
          const manual = data.hybrid ? e.paused || e.state==="network-interrupted" : e.paused || e.retryable || e.exit || e.uncertain || ["network-interrupted","external-stopped"].includes(e.state);
          if (!between && !e.cancelled && (!e.pending || data.hybrid) && manual && !data.busy) controls+=b("control",t("resume"),"resume");
          else if (!between && !manual && !e.stopping && !e.cancelled && !data.waiting) controls+=b("control",t("pause"),"pause");
          if (!e.cancelled && !e.retryable) controls+=b("control",t("cancel"),"cancel");
        }
      } else if (!readOnly() && !run.nativeSessions.length && ["running","paused"].includes(run.state)) {
        const action = run.state==="paused"?"resume":"pause";
        controls=b("control",t(action),action)+b("control",t("cancel"),"cancel");
      }
      if (!e && !readOnly() && !data.busy && ["running","queued"].includes(run.state) &&
        !run.tasks.some(task=>task.state==="awaiting-approval")) controls+=b("recover",t("recover"));
    }
    return `<div class="dock" data-open="${state.open}"><div class="dock-bar">${segment("dock",["dock.comms","dock.replay"],state.dock)}
      ${options?`<select id="history">${options}</select>`:""}<span class="grow truncate">${esc(data.error || run?.failure || (data.waiting?t("waiting"):run?.state))}</span>
      ${controls}${b("toggle","","","ib",state.open?"cd":"cu")}</div>${state.open?`<div class="live-dock">${body||note(t("dock.noEvents"))}</div>`:""}</div>`;
  }
  async function action(name,arg) {
    const r=chosen();
    switch(name) {
      case "close": return sheet.close();
      case "tutorial": return call("tutorial",{lang:CO.lang});
      case "chat": return call("chat");
      case "help": return modal(t("help"),[...new Set([arg,"hResume","hLayer","hMode","hDriver","hRole","hTools","hGraph"].filter(Boolean))].map(k=>note(t(k))).join(""));
      case "theme": {
        const nextTheme = document.documentElement.dataset.theme==="dark"?"light":"dark";
        localStorage.setItem("as-theme", nextTheme);
        hostEnv.effectiveTheme = nextTheme;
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
      case "side": $("app").dataset.side=$("app").dataset.side==="closed"?"open":"closed";return;
      case "home": case "page": state.view=arg||"nav.overview";return refresh();
      case "new": return modal(t("nav.newProj"),field("name","name","","required maxlength=90")+check("choose",t("folder"),false),async f=>{
        const next=await call("create",{name:f.get("name"),choose:f.has("choose")});
        if (next) {sheet.close();await action("project",next.id);}
      },"create");
      case "project":
        Object.assign(state,{view:"nav.canvas",tab:"planned",runId:null,dock:"dock.comms",selected:null,linking:null});
        return refresh(arg);
      case "tab":
        Object.assign(state,{tab:arg,selected:null,linking:null,runId:null,dock:"dock.comms"});
        return refresh();
      case "dock": state.dock=arg;state.open=true;break;
      case "toggle":state.open=!state.open;break;
      case "layout":state.layout=arg;break;
      case "zoom":state.zoom=Math.max(.5,Math.min(1.6,state.zoom+Number(arg)*.1));break;
      case "handoff":return transferDialog();
      case "cancelH":case "waitH":
        await call("cancel-handoff",{runId:run.runId,handoffId:arg,wait:name==="waitH"});return refresh();
      case "location":return call("location",{runId:run.runId,session:arg});
      case "resources":await refresh();return resourceSettings();
      case "recharge": {
        const fault = data.scheduling.unconfirmed.find(r => r.pool === arg);
        return modal(t("recharge"),note(t("rechargeWarning")) +
          data.scheduling.resources.filter(r => r.pool === arg).map(r => note(r.name+" · "+r.model)).join(""),async()=>{
          await call("confirm-recharge",{...fault,confirm:true});sheet.close();await refresh();
        },"recharge");
      }
      case "schedule":
        await call("schedule",{ticket:data.scheduling.jobs[0].id,action:arg});
        sheet.close();return refresh();
      case "settings":return projectSettings();
      case "change":return modal(t("change"),note(t("changeHint"))+note(t("example"))+field("text","change","","required"),
        f=>preview({action:"language",text:f.get("text")}),"preview");
      case "add":return roleEditor();
      case "edit":return roleEditor(r);
      case "remove":return preview({action:"remove",id:r.id});
      case "connect":state.linking=state.linking?null:r?.id||true;break;
      case "unlink":return preview({action:"link",from:r.id,to:arg,remove:true});
      case "node":
        if (state.linking && state.linking!==true && state.linking!==arg) return preview({action:"link",from:state.linking,to:arg});
        if (state.linking) state.linking=arg;
        state.selected=arg;break;
      case "blueprint":return modal(t("templates"),field("name","name",p.name+" v"+p.version,"required"),async f=>{
        await call("blueprint",{name:f.get("name")});sheet.close();await refresh();
      },"templates");
      case "load":return preview({action:"blueprint",source:arg});
      case "publish": {
        const {files,origins,...definition}=r;
        const expected=data.library.find(x=>x.id===r.id)?.version||0;
        return modal(t("publish"),note(t("global"))+pre(definition),async ()=>{
          await call("publish",{role:r.id,expected});sheet.close();await refresh();
        },"publish");
      }
      case "pull":case "update":
        state.view="nav.canvas";
        return preview({action:"pull",source:arg||r.id,target:name==="update"?r.id:undefined});
      case "branchH": {
        const [taskId,version,role]=arg.split("|");
        return modal(t("transfer"),note(t("hybridHelp"))+note(plan().roles.find(r=>r.id===role).name),async()=>{
          await call("branch-handoff",{runId:run.runId,taskId,role,revision:Number(version),confirm:true});
          sheet.close();await refresh();
        },"transfer");
      }
      case "start":return startDialog(arg);
      case "control":case "roleScope":case "branchScope": {
        const [action,id]=arg.split("|");
        const target=name==="roleScope"?{agentId:id}:name==="branchScope"?{taskId:id}:{};
        const apply=async()=>{
          await call("control",{runId:run.runId,action,...target});sheet.close();await refresh();
        };
        return action==="resume"?modal(t("resume"),note(t("continueHelp")),apply,"resume"):apply();
      }
      case "recover":return modal(t(data.execution?.pending?"reconcile":"recover"),note(t(data.execution?.pending?"hResume":"recovery")),async()=>{
        await call("recover",{runId:run.runId,confirm:true});sheet.close();await refresh();
      },data.execution?.pending?"reconcile":"recover");
      case "approve":case "reject":
        await call("approve",{...scope(),taskId:run.tasks.find(x=>x.recipient===scope().agentId).taskId,executionId:arg,approved:name==="approve"});
        return refresh();
      case "interrupt":case "send":{
        const session=run.nativeSessions.find(x=>x.agentId===scope().agentId);
        await call(name,{...scope(),sessionId:session.sessionId,turnId:session.turnId,message:$("guide").value});
        $("guide").value=""; return refresh();
      }
    }
    render();
  }
  document.addEventListener("click",handle(e=>{
    const target=e.target.closest("[data-action]");
    if (target) return action(target.dataset.action,target.dataset.arg);
  }));
  document.addEventListener("pointerdown",e=>{
    const node=e.target.closest(".node");
    if (!node || e.button || state.layout!=="free" || readOnly()) return;
    const x=node.offsetLeft,y=node.offsetTop;
    node.setPointerCapture(e.pointerId);
    drawing=true;
    node.onpointermove=ev=>{
      const left=Math.max(0,x+(ev.clientX-e.clientX)/state.zoom);
      const top=Math.max(0,y+(ev.clientY-e.clientY)/state.zoom);
      state.positions.set(positionKey(node.dataset.arg),{x:left,y:top});
      node.style.left=left+"px";node.style.top=top+"px";
    };
    node.onlostpointercapture=()=>{ drawing=false;node.onpointermove=null; };
  });
  CO.syncLocaleData(); syncWorkbenchChrome(); theme();
  if (typeof architecture?.onEnv === "function") {
    architecture.onEnv(applyHostEnv);
  }
  architecture?.command?.("env").then(res => { if (res?.value) applyHostEnv(res.value); }).catch(() => {});
  handle(()=>refresh())();
  setInterval(handle(async()=>{
    if (p && !document.hidden && !sheet.open && !drawing && !$("guide")?.matches(":focus") &&
      (data.busy || data.handoffs?.some(h=>!["succeeded","failed","manual","cancelled"].includes(h.state)) || data.scheduling?.jobs[0]?.state === "waiting" || ["queued","running"].includes(run?.state))) await refresh(p.id,true);
  }),1000);
})();
