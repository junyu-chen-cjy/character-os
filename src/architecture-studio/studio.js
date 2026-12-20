"use strict";
(() => {
  const $ = id => document.getElementById(id);
  const esc = text => String(text ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
  const t = id => CO.t(id.includes(".") && !id.startsWith("h.") ? id : "live." + id);
  const date = at => new Date(at).toLocaleString(CO.lang === "zh" ? "zh-CN" : "en");
  const b = (action, label, arg = "", cls = "btn", icon = "", attrs = "") =>
    `<button type="button" class="${cls}" data-action="${action}" data-arg="${esc(arg)}" ${attrs}>${icon ? I(icon,15) : ""}${esc(label)}</button>`;
  const icon = (action, label, glyph) => b(action,"","","ib",glyph,`title="${esc(label)}" aria-label="${esc(label)}"`);
  const row = (...items) => `<div class="row">${items.join("")}</div>`;
  const note = body => `<p class="mute">${esc(body)}</p>`;
  const pre = data => `<pre>${esc(JSON.stringify(data,null,2))}</pre>`;
  const details = (title,data) => `<details><summary>${esc(title)}</summary>${pre(data)}</details>`;
  const segment = (action, values, current) => `<div class="seg">${values.map(key =>
    b(action,t(action==="layout"?"cv."+key:key==="nav.library"?"tb.roles":key),key,"",({layers:"layers",free:"free",live:"play",planned:"arch",template:"template"})[key],`aria-pressed="${key===current}"`)).join("")}</div>`;
  const field = (name, label, value = "", attrs = "") =>
    `<label>${esc(t(label))}<input name="${name}" value="${esc(value)}" ${attrs}></label>`;
  const select = (name, label, choices, current) => `<label>${esc(t(label))}<select name="${name}">${choices.map(([k,v]) =>
    `<option value="${esc(k)}" ${k === current ? "selected" : ""}>${esc(v)}</option>`).join("")}</select></label>`;
  const check = (name,label,on,value="yes") => `<label><input type="checkbox" name="${name}" value="${esc(value)}" ${on ? "checked" : ""}> ${esc(label)}</label>`;
  const help = key => b("help","?",key,"ib sm","",`title="${esc(t(key))}"`);
  const controls = (name, val) => `<div><b>${t(name)}</b>${tools().map(id => check(name,(data.capabilities.find(c=>c.id===id)?.type==="mcp"?"MCP · "+data.capabilities.find(c=>c.id===id).name+" · ":"")+id,val?.includes(id),id)).join("")}</div>`;
  const tools = () => data.capabilities.filter(c => c.execution === "harness" && c.available).map(c => c.id);
  const state = { view:"nav.canvas", tab:"planned", layout:"layers", inspector:true,pane:"overview",flyout:false,rel:{comm:true,own:true,delegate:true},camera:null,mini:false,replayIndex:null, selected:null, runId:null,
    dock:"dock.comms", open:false, positions:new Map(), linking:null };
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
  const templateView=()=>state.tab==="template" && state.templateBase?.id===p?.id && !!state.templateBase;
  const readOnly = () => templateView() || !!state.runId || state.dock === "dock.replay";
  const historic=()=>isLive() && state.dock==="dock.replay" && state.replayIndex!=null && data.evolution?.history.find(h=>h.version===(run.events[state.replayIndex]?.liveVersion || 1));
  const plan = () => {
    if (!isLive()) return templateView()?state.templateBase:p;
    const h=historic();
    if (!h) return data.revision;
    return {...data.revision,roles:h.roles.map(r=>{
      const existing=data.revision.roles.find(v=>v.id===r.id);
      const binding=run.instances.find(a=>a.id===r.agent)?.binding;
      const spec=run.specs.find(s=>s.id===binding?.specId && s.version===binding?.version);
      return existing || {...r,driver:spec?.driver?.kind,provider:spec?.driver?.provider,files:[]};
    })};
  };
  const instance = id => isLive() && run?.instances.find(a => a.binding?.key === id);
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
      && !next.run?.tasks.some(x=>x.program?.preview!==run?.tasks.find(y=>y.taskId===x.taskId)?.program?.preview)
      && next.planner?.revision===data.planner?.revision && next.project.version === p.version && next.error === data.error
      && next.run?.runId===run?.runId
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
  async function preview(change,point) {
    const {version,hash,diff} = await call("preview",{change});
    modal(t("diff") + " · v" + version, note(t("pending")) + pre(diff), async () => {
      const saved = await call("apply",{change,hash});
      Object.assign(state,{view:"nav.canvas",tab:"planned",linking:null,inspector:true,pane:"overview",flyout:false});
      if (change.action==="language" && $("askIn")) $("askIn").value="";
      if (point && saved.roles.length > p.roles.length) state.positions.set(keyFor(saved.roles.at(-1).id),point);
      if (saved.roles.length > p.roles.length) state.selected = saved.roles.at(-1).id;
      await refresh();
      sheet.close();
    }, "save");
  }
  const evolutionAction=createEvolutionPanel({sheet,t,b,esc,field,select,check,note,row,details,modal,call,refresh,preview,current:()=>data,
    readOnly,replay(version) {
      const i=run.events.findIndex(x=>x.type==="evolution.applied" && x.liveVersion===version);
      Object.assign(state,{tab:"live",dock:"dock.replay",open:true,selected:null,query:null,replayIndex:Math.max(0,i)});
      render();
    }});
  function resourceSettings() {
    const info = data.scheduling, policy = info.policy;
    const display = resourceDisplay.format(info, CO.lang);
    const available = info.resources.filter(r => !r.issue);
    const label = r => display.binding(r) + (r.profileId ? " · " + (data.profiles.find(m => m.profileId === r.profileId)?.name || r.profileId) : "");
    const job = info.jobs[0];
    const queue = ["waiting","paused"].includes(job?.state) ?
      row(b("schedule", t(job.state === "paused" ? "resume" : "pause"), job.state === "paused" ? "resume" : "pause"),
        b("schedule", t("cancel"), "cancel")) : "";
    modal(t("resources"), (p.production?b("libReserve",t("libReserve")):"")+display.jobs.flat().map(note).join("") + queue +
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
  const planner=createPlannerPanel({sheet,t,b,esc,field,select,check,note,row,details,modal,call,refresh,
    showProject:id=>action("project",id),current:()=>data});
  const shelf=createLibraryPanel({sheet,t,b,esc,field,select,check,note,row,details,modal,call,refresh,preview,
    current:()=>data,roleEditor,showRun:async()=>{
      sheet.close();
      Object.assign(state,{tab:"live",runId:null,dock:"dock.comms",open:true});
      await refresh();
    }});
  const observer=createStudioObserver({sheet,state,current:()=>data,t,b,esc,field,select,check,note,row,details,
    modal,call,refresh,preview,render,readOnly,statusText:s=>statusText(s),date,roleFor:id=>roleFor(id),plan,messageRow});
  function projectSettings() {
    modal(t("project"), note(p.root || t("local")) +
      select("mode","project",["manual","template","automatic"].map(k => [k,t("mode."+k)]),p.mode) +
      shelf.profile("defaultProfile",p.defaultProfile,false)+b("obsMcp","MCP")+b("planner",t("planner"))+note(t("auto")) + row(controls("allowed",p.allowed), controls("defaults",p.defaults)) +
      field("budget","budget",p.toolBudget,'type="number" min="0" max="200" required') +
      check("share",t("share"),p.share)+note(t("obsTools"))+note(p.id),
      f => preview({action:"project",defaultProfile:f.get("defaultProfile"),mode:f.get("mode"),allowed:f.getAll("allowed"),defaults:f.getAll("defaults"),
        toolBudget:Number(f.get("budget")),share:f.has("share")}),"preview");
  }
  function roleEditor(r = {},save=null) {
    const fallback={...data.presets.find(x=>x.id==="builtin-executor").card,identity:r.name || "",
      description:r.responsibility?.slice(0,200)||"",method:r.responsibility||"",native:r.driver==="api"?"block":"provider"};
    modal(t("role"), field("name","name",r.name,"required maxlength=90") +
      field("responsibility","responsibility",r.responsibility,"maxlength=300") +
      select("layer","layer",[1,2,3].map(i => ["L"+i,"L"+i+" · "+t("layer."+i)]),r.layer || "L2") +
      select("driver","driver",["api","programmable","native"].map(d => [d,t("driver."+d)]),r.driver) +
      '<div id="binding"></div><details open><summary>'+t("advanced")+'</summary><div id="policy"></div>'+
      (save?"":`<label>${t("files")}<textarea rows="2" name="files">${esc(r.files?.join("\n"))}</textarea></label>`)+"</details>"+(r.card?shelf.cardFields(r.card):
        check("useContract",t("obsPolicy"),false)+'<fieldset id="optCard" hidden disabled>'+shelf.cardFields(fallback)+'</fieldset>')+
        note(t("obsTools"))+(data.capabilities.some(c=>c.type==="mcp" && c.available && c.execution==="harness")?"":note(t("obsNoMcp"))),
      f => {
        const driver = f.get("driver"), provider = f.get("provider"), profileId = f.get("profile") || null;
        const profile = data.profiles.find(item => item.profileId === profileId);
        const value={...(r.card || f.has("useContract")?{card:shelf.readCard(f)}:{}),id:r.id, name:f.get("name"), responsibility:f.get("responsibility"),
          layer:f.get("layer"),driver,provider,profileId,model:profile?.model || f.get("model"), effort:f.get("effort"),
          sourceWrite:f.has("sourceWrite"),proposePatch:f.has("proposePatch"),inherit:f.has("inherit"), readOnly:driver==="api" ? f.has("strict") : provider==="codex" && !!f.get("model"),
          allow:f.getAll("allow"), deny:f.getAll("deny"), skills:f.has("skill") ? ["integrity_review"] : [],
          groups:f.has("group") ? ["integrity"] : [],toolBudget:Number(f.get("budget") || 0),
          files:(f.get("files")||"").trim().split(/\r?\n/).filter(Boolean)};
        return save?save(value):preview({action:"role",value});
      },save?"save":"preview");
    const form = sheet.querySelector("form").elements;
    if (form.useContract) form.useContract.onchange=()=>{
      const box=$("optCard");
      box.hidden=box.disabled=!form.useContract.checked;
      box.querySelector("details").open=true;
      if (!form.identity.value) form.identity.value=form.namedItem("name").value;
      if (!form.description.value) form.description.value=form.responsibility.value.slice(0,200);
      if (!form.namedItem("method").value) form.namedItem("method").value=form.responsibility.value;
      form.native.value=form.driver.value==="api"?"block":"provider";
    };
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
          (save?"":check("sourceWrite",t("sourceWrite"),r.sourceWrite)+check("proposePatch",t("proposePatch"),r.proposePatch))+field("budget","budget",r.toolBudget ?? 1,'type="number" min="0" max="100" required'):"");
      if (!api) return;
      const effort = () => {
        const item = data.profiles.find(m => m.profileId === form.profile.value);
        $("effort").innerHTML = item?.supportedEfforts?.length ? select("effort","effort",
          [["",t("default")+" · "+(item.defaultEffort || "—")],...item.supportedEfforts.map(v => [v,v])],item.profileId===r.profileId ? r.effort : "") : "";
      };
      form.profile.onchange = effort;
      effort();
    }
    form.driver.onchange = ()=>{
      bindings();
      if (form.native) form.native.value=form.driver.value==="api"?"block":"provider";
    };
    bindings();
  }
  function organizationDialog() {
    if (p.production) return shelf.runDialog();
    const design=p.design;
    let body=note(t("hybridHelp"))+field("goal","task",p.goal,"required maxlength=600")+
      (design?.criteria?.length?design.criteria:[""]).map(v=>field("criterion","criteriaH",v,"required maxlength=240")).join("")+
      (design?note(design.constraints)+note(design.supervision):"");
    for (const [i,r] of p.roles.entries()) {
      const job=design?.jobs.find(j=>j.role===r.id);
      const modes=[["run",t("hybridActive")],["skip",t("hybridSkip")]];
      const standby=p.resources?.successors.includes(r.id);
      if (standby) modes.push(["standby",t("hybridReserve")]);
      const parents=p.roles.filter(x=>x.layer<r.layer && x.driver==="api");
      body+=note([r.layer,r.name,r.provider,r.model || r.profileId].filter(Boolean).join(" · "))+
        row(select("mode"+i,"hybridMode",modes,standby?"standby":"run"),
          parents.length?select("parent"+i,"hybridParent",[["","—"],...parents.map(x=>[x.id,x.name])],job?.parent):"")+
        field("work"+i,"task",job?.work || r.responsibility,"maxlength=600")+
        (job?.contract?details(t("criteriaH"),job.contract):"")+
        (r.files.length?select("file"+i,"file",[...(r.driver==="api"?[["","—"]]:[]),...r.files.map(k=>[k,k])],job?.file):"")+
        check("exclusive"+i,t("hybridExclusive"),!r.readOnly)+
        note(t("hybridAfter"))+p.roles.filter(x=>x!==r).map(x=>check("after"+i,x.name,job?.after.includes(x.id),x.id)).join("");
    }
    body+=check("panel",t("hybridPanel"),!!design?.analysis?.discussionRounds);
    if (p.roles.some(r=>r.driver!=="api")) body+=check("vendorBlock",t("hybridBlock"),false);
    if (p.roles.some(r=>r.provider==="antigravity")) body+=check("restricted",t("hybridRestricted"),false);
    modal(t("hybrid"),body,async f=>{
      const jobs=p.roles.flatMap((r,i)=>f.get("mode"+i)==="skip"?[]:[{role:r.id,work:f.get("work"+i),
        standby:f.get("mode"+i)==="standby",file:f.get("file"+i),parent:f.get("parent"+i),
        after:f.getAll("after"+i),exclusive:f.has("exclusive"+i)}]);
      await call("start",{type:"hybrid",jobs,confirm:true,requireVendorBlock:f.has("vendorBlock"),restricted:f.has("restricted"),panel:f.has("panel"),
        goal:f.get("goal"),criteria:f.getAll("criterion")});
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
      body += field("goal","task",p.goal,"required maxlength=600") + (p.design?.criteria || [""]).map(v=>field("criterion","criteriaH",v,"maxlength=240")).join("") + note(t("resRetry"));
      if (kind==="review") body+=note(t("fileH"))+(r.provider==="codex"?check("restricted",t("restrictedH"),false):note(t("restrictedH")));
      const policy = data.scheduling?.policy;
      if (policy?.auto && !policy.waitFirst) body += note(t("alternatives")+" · "+
        data.scheduling.resources.filter(r => policy.alternatives.includes(r.id)).map(r => r.provider+" / "+r.model).join(", "));
      if (kind==="guidance" || kind==="review") body += select("file","file",files) + (kind==="guidance"?note(t("guidance")):"");
      else body += (files.length && p.root ? select("handoffFile","file",[["","—"],...files])+note(t("fileH")):"") + note(t("api")) + (p.roles.length>1 ? check("ensemble",t("ensemble"),false) : "");
    }
    modal(t("run"),body,async f => {
      const started = await call("start",{type:kind,role:r.id,confirm:true,...Object.fromEntries(f),allowWrite:f.has("allowWrite"),criteria:f.getAll("criterion").filter(Boolean),restricted:f.has("restricted"),ensemble:f.has("ensemble")});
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

  // Keep view state separate from the versioned project and from the pinned run.
  let viewport, graph;
  const initials = name => String(name).match(/[\u4e00-\u9fff]/)?.[0] ||
    String(name).split(/\s+/).slice(0,2).map(w=>w[0]).join("").toUpperCase();
  const av = (name,cls="") => `<span class="av ${cls}">${esc(initials(name))}</span>`;
  const badge = d => `<span class="drv ${d}"><span class="drv-ic ${d}">${I({native:"terminal",programmable:"code",api:"plug"}[d],12)}</span>${esc(t("driver."+d))}</span>`;
  const nav = (id,glyph,current) => b("page",t(id),id,"nav",glyph,current?'aria-current="page"':"");
  const onCanvas = () => state.view==="nav.canvas" && !!p;
  const liveNow = () => run && ["queued","running"].includes(run.state);
  let display;
  const statusText = value => display && value ? display.t(value) : value;
  const projectDot = id => `<span class="sdot ${id===p?.id && liveNow()?"live":"planned"}"><i></i></span>`;
  const libraryTabs = ["nav.library","tb.tools","tb.models"];
  const labTabs = ["tb.templates","tb.experiments"];
  const request = (key,arg,point) => handle(()=>action(key,arg,point))();

  function render() {
    const cv = onCanvas(), view = state.view;
    display = data.scheduling ? resourceDisplay.format(data.scheduling,CO.lang) : null;
    const saved = {};
    for (const id of ["askIn","guide","flyQ","ibody","stream","projects"]) {
      const el = $(id);
      if (el && el.dataset.project === p?.id && (!el.dataset.target || el.dataset.target===state.selected && (!el.dataset.pane || el.dataset.pane===state.pane)))
        saved[id] = {value:el.value,top:el.scrollTop};
    }
    viewport?.destroy(); viewport = null;
    const lib=libraryTabs.includes(view), lab=labTabs.includes(view);
    $("rail").innerHTML = hostEnv.managedByWorkbench ? "" : icon("chat",t("mod.Chat"),"chat")+
      b("home","","","rb","arch",'aria-current="page" title="'+esc(t("nav.arch"))+'"')+'<div class="sp"></div>'+icon("theme",t("theme"),"sun")+b("lang",CO.lang==="zh"?"EN":"中","","rb");
    $("side").innerHTML = `<div class="side-head"><h2>${t("nav.arch")}</h2>${icon("side",t("nav.hideSide"),"sidebar")}</div>`+
      nav("nav.overview","overview",view==="nav.overview")+nav("nav.library","book",lib)+nav("nav.lab","flask",lab)+
      `<div class="grp"><span class="overline">${t("nav.projects")}</span>${icon("new",t("nav.newProj"),"plus")}</div><div class="projects" id="projects">`+
      data.projects.map(x=>{
        const open=(cv||view==="nav.runs") && x.id===p?.id;
        return `<button class="proj ${open?"open":""}" data-action="project" data-arg="${esc(x.id)}" title="${esc(x.name)}">${projectDot(x.id)}<span class="truncate">${esc(x.name)}</span><span class="ch">${I("cr",13)}</span></button>`+
          (open?`<div class="proj-sub open"><div>${b("project",t("nav.canvas"),x.id,"nav","arch",cv?'aria-current="page"':"")}${nav("nav.runs","history",!cv)}</div></div>`:"");
      }).join("")+'</div><div class="side-foot">'+b("tutorial",t("tutorial"),"","nav","play")+help("hLayer")+'</div>';
    const standalone = hostEnv.managedByWorkbench && !hostEnv.embedded ?
      icon("theme",t("theme"),"sun")+b("lang",CO.lang==="zh"?"EN":"中","","ib")+b("dockback",t("tb.dockIn"),"","btn sm"):"";
    const head = lib?"nav.library":lab?"nav.lab":view;
    const crumb = cv || view==="nav.runs" ? `<button class="pbtn" data-action="projects" title="${t("tb.switchProj")}">${projectDot(p.id)}<span class="truncate">${esc(p.name)}</span>${I("cd",11)}</button><span class="sep">/</span><span class="cur">${t(cv?"tb.arch":"tb.runs")}</span><span class="chip line num">v${cv?plan()?.version||p.version:p.version}</span>` : `<span class="cur">${t(head)}</span>`;
    const mid = cv ? segment("tab",["template","planned","live"],state.tab) :
      lib ? segment("page",libraryTabs,view) : lab ? segment("page",labTabs,view) : "";
    const end = cv ? (templateView()?b("tab",t("planned"),"planned"):readOnly()?b("tab",t("backLive"),"live","btn sm","history"):
      b("planner",t("mode."+p.mode),"","btn",p.mode==="automatic"?"bolt":p.mode==="template"?"template":"user")+
      (isLive()?b("page",t("tb.runs"),"nav.runs","btn","history"):b("add",t("tb.newRole"),"","btn primary","plus"))) +
      icon("insp",t("tb.inspector"),"inspector") : b("new",t("nav.newProj"),"","btn primary","plus");
    $("toolbar").innerHTML=`<div class="crumb">${b("side","","","ib","sidebar",'id="sideBtn" title="'+esc(t("nav.showSide"))+'"')}${crumb}</div><div class="mid">${mid}</div><div class="end">${end}${standalone}</div>`;
    $("view").innerHTML = cv ? canvas() : page();
    if (cv) mountGraph();
    for (const btn of document.querySelectorAll("#cvTools button:not([title])")) btn.title=btn.textContent;
    for (const id of ["askIn","guide","flyQ","ibody","stream","projects"]) {
      const el = $(id); if (!el) continue;
      el.dataset.project=p?.id || "";
      if (saved[id]) {
        if (saved[id].value!=null) el.value=saved[id].value;
        if (id==="flyQ") el.oninput();
        el.scrollTop=saved[id].top;
      }
    }
    observer.mount();
    if ($("seek")) $("seek").onchange = e=>{state.replayIndex=Number(e.target.value);render();$("stream").scrollTop=0;};
    if ($("history")) $("history").onchange = handle(e=>showRun(e.target.value));
  }
  async function showRun(id) {
    Object.assign(state,{view:"nav.canvas",tab:"live",runId:id||null,selected:null,edge:null,linking:null,flyout:false,
      dock:id?"dock.replay":"dock.comms",open:true,query:null,replayIndex:null,inspector:true,pane:"overview"});
    await refresh();
  }

  function emptyCanvas() {
    return `<div class="studio-wrap"><div class="cv" data-layout="layers"><div class="cv-grid"></div>
      <div class="live-empty"><h2>${t("tb.arch")}</h2>${note(t("new"))}
        ${row(b("new",t("nav.newProj"),"","btn primary","plus"),b("tutorial",t("tutorial"),"","btn","play"))}
      </div></div></div>`;
  }
  function page() {
    let body, sub = "";
    if (state.view==="nav.canvas") return emptyCanvas();
    if (state.view==="nav.overview") {
      sub = data.projects.length ? t("overview") : t("new");
      body = data.projects.map(x => `<button class="tr" data-action="project" data-arg="${esc(x.id)}"><b>${esc(x.name)}</b>
        <span>${CO.t("tb.rolesCount",{n:x.count})}</span><span>${t("mode."+x.mode)}</span><span class="chip">v${x.version}</span></button>`).join("")+
        '<div class="live-box">'+row(b("tutorial",t("tutorial"),"","btn","play"),b("help",t("help")))+note(t("constraints"))+'</div>';
    } else if (state.view==="tb.templates") {
      sub=t("hMode");
      body=shelf.listing("template")+(p?templates(true,true):note(t("new")));
    } else if (state.view==="tb.experiments" || state.view==="nav.runs") {
      sub=state.view==="tb.experiments"?t("labNote"):t("history");
      body=data.history.map(x=>b("record",date(x.at)+" · "+statusText(x.state)+" · "+x.id,x.id,"nav","history")).join("");
    } else if (state.view==="nav.library") {
      sub = t("hRole");
      body=shelf.listing("role");
    } else if (state.view==="tb.models") {
      sub = t("hDriver");
      body = data.profiles.map(m => `<div class="tr"><b>${esc(m.name)}</b><span>${esc(m.model)}</span><span>${esc(m.supportedEfforts.join(" · "))}</span>
        <span>${esc(m.defaultEffort || "—")}</span></div>`).join("") || note(t("noModel"));
    } else {
      sub = t("hTools");
      body = (p?b("obsMcp","MCP"):"")+data.capabilities.map(c => `<div class="tr"><div>${details(c.name,c)}</div><span>${esc(c.provider)} · ${esc(c.type)}</span>
        <span>${esc(c.configuration)} · ${esc(c.verification)}</span><span>v${c.version}</span></div>`).join("");
    }
    return `<div class="page"><div class="page-in"><div class="page-head"><div><h1>${esc(t(state.view))}</h1>${note(sub)}</div></div>
      <div class="live-list">${body || note(t("empty"))}</div></div></div>`;
  }

  const keyFor = id => p.id+":"+id;
  const roleFor = id => run?.instances.find(a=>a.id===id)?.binding?.key;
  function diagram() {
    const rev=plan(),frame=isLive() && observer.frame();
    const nodes = roles().map(r=>{
      const a=instance(r.id);
      const observed=a && (frame?frame(a.id):observer.node(a));
      return {id:r.id,name:r.name,layer:Number(r.layer[1]),driver:r.driver,provider:r.provider,
        title:observed?.title || t("obsIdle")+" · "+(r.responsibility || t("driver."+r.driver)),status:observed?.status,
        model:a?.pinnedModel?.model || r.model || (r.driver==="api"?t("default"):r.provider),
        effort:a?.pinnedModel?.effort || r.effort,
        tools:a?a.binding.tools.effective:templateView()?r.tools||[]:data.effective[r.id] || [],resident:plan()?.sources?.[r.id],
        ...state.positions.get(keyFor(r.id))};
    });
    const kinds={delegates:"delegate",owns:"own",communicates:"comm"};
    // Live permissions come from this run's graph, never a newer project revision.
    const links=isLive() ? (run?.graph.edges||[]).filter(e=>Object.hasOwn(kinds,e.type))
      .map(e=>({a:roleFor(e.from.slice(6)),b:roleFor(e.to.slice(6)),kind:kinds[e.type]})) :
      [...rev.edges.map(e=>({a:e.from,b:e.to,kind:"comm"})),
        ...(rev.design?.jobs || []).filter(j=>j.parent).map(j=>({a:j.parent,b:j.role,kind:"own"})),
        ...(rev.design?.delegations || []).map(e=>({a:e.from,b:e.to,kind:"delegate"}))];
    if (historic()) {
      const h=historic();
      links.splice(0,links.length,...links.filter(l=>l.kind!=="comm"),...h.links.map(e=>({a:roleFor(e.from),b:roleFor(e.to),kind:"comm"})));

    }
    const ids=new Set(nodes.map(n=>n.id));
    const edges=links.filter((e,i)=>ids.has(e.a)&&ids.has(e.b) && links.findIndex(x=>x.kind===e.kind && x.a===e.a && x.b===e.b)===i).map((e,i)=>({...e,id:"edge-"+i}));
    const active=new Set();
    if(isLive() && liveNow() && !readOnly()) for (const msg of run.messages) {
      if(msg.status==="consumed") continue;
      for (const edge of edges) if (edge.kind==="comm" && edge.a===roleFor(msg.sender) && msg.recipients.some(r=>!r.consumed && roleFor(r.id)===edge.b)) active.add(edge.id);
    }
    return {nodes,edges,active,esc,nodeInner,library:shelf.roles()};
  }

  function nodeInner(n) {
    const glyph={api:"plug",native:"terminal",programmable:"code"}[n.driver];
    const status=n.status==="paused"?"paused":["working","running","busy"].includes(n.status)?"working":n.status==="failed"?"error":n.status==="waiting"?"attention":"idle";
    return `<div class="nb"><div class="n-top">${av(n.name)}<div class="tx"><div class="n-name"><span class="truncate" title="${esc(n.name)}">${esc(n.name)}</span>${n.resident?I("pin",10):""}</div>
      <div class="n-sub" title="${esc(n.title)}"><span class="ltag">L${n.layer}</span>${esc(n.title)}</div></div>
      ${n.status?`<span class="sd ${status}" title="${esc(n.status)}"></span>`:""}</div>
      <div class="n-foot"><span class="drv-ic ${n.driver}" title="${esc(t("driver."+n.driver))}">${I(glyph,11)}</span>
      <span class="mdl truncate" title="${esc(n.model)}">${esc(n.model)}</span>
      ${n.effort?`<span class="app-tag">${esc(n.effort)}</span>`:""}<span class="tools" title="${esc(t("tb.tools"))}">${I("tools",11)}${n.tools.length}</span></div></div>`;
  }
  function canvas() {
    const edit=!isLive() && !readOnly();
    graph=diagram();
    const panel=state.tab==="template" && !chosen() ? templates() : inspector(edit);
    const admission=data.scheduling?.jobs[0];
    const queue=admission?.state==="waiting"?"resWait":admission?.state==="paused"?"resPaused":"resources";
    const CV=state;
    const evo=isLive()?(data.evolution?b("evShow",t("ev")+" v"+(historic()?.version || data.evolution.version)+
      (data.evolution.requests.some(x=>x.state==="pending")?" •":""),"","btn sm ghost"):""):templateView()?"":b("evPolicy",t("evPolicy"),"","btn sm ghost");
    const ctx=`<span class="truncate">${esc(state.linking?t("target"):templateView()?t("template"):readOnly()?t("history"):isLive()?statusText(run?.state)||t("noRun"):p.mode==="automatic" && !p.design?t("auto"):CO.t("tb.rolesCount",{n:p.roles.length}))}</span>
      ${help("hMode")}<span class="end">${b("obsRevision",t("obsArchive")+" v"+(plan()?.version||p.version),String(plan()?.version||p.version),"btn sm ghost")}${edit && p.production?b("libRun",t("hybrid"),"","btn sm","play",data.busy?"disabled":""):""}${evo}${readOnly()?"":b("resources",t(queue),"","btn sm ghost","cpu")}${help("hResume")}</span>`;
    const BAND={1:[-52,134],2:[134,320],3:[320,544]};
    const lanes=[1,2,3].map(i=>`<div class="lane-label" data-l="${i}" title="${esc(t("layer."+i+".hint"))}"><b><i>L${i}</i>${esc(t("layer."+i))}</b></div>`).join("");
    const tools=segment("layout",["layers","free"],state.layout)+(edit?'<span class="vsep"></span>'+
      b("connect",t("cv.connect"),"","btn sm ghost"+(state.linking?" on":""),"branch",'title="'+esc(t("hGraph"))+'"')+
      b("fly",t("cv.roleBtn"),"","btn sm ghost"+(state.flyout?" on":""),"plus"):"");
    const zoom=b("zoom","","0.82","ib sm","minus",'title="'+esc(t("cv.zoomOut"))+'"')+'<span class="z" id="zlabel"></span>'+
      b("zoom","","1.22","ib sm","plus",'title="'+esc(t("cv.zoomIn"))+'"')+'<span class="vsep"></span>'+
      icon("fit",t("cv.fitTip"),"fit")+icon("mini",t("cv.miniTip"),"map");
    const ask=edit?`<div class="ask-in glass">${I("sparkle",15)}<input id="askIn" placeholder="${esc(t("ask.placeholder"))}" title="${esc(t("example"))}" autocomplete="off"><span class="kbd">⌘K</span>${b("ask","","","btn sm primary","up",'title="'+esc(t("preview"))+'"')}</div>`:"";
    const fly=edit&&state.flyout?`<div class="fh"><div class="t"><b>${t("fly.title")}</b>${icon("fly",t("close"),"x")}</div>
      <label class="search">${I("search",14)}<input id="flyQ" placeholder="${esc(t("fly.search"))}"></label></div><div class="fl" id="flyList"></div>
      <div class="ff">${b("add",t("tb.newRole"),"","btn","plus")}</div>`:"";
    const empty=nodesEmpty();
    return `<div class="studio-wrap">
      <div class="ctx-bar" id="ctxBar">${ctx}</div>
      <div class="studio" id="studio" data-insp="${state.inspector ? 'open' : 'closed'}">
        <div class="cv-col">
          <div class="cv ${CV.flyout ? 'fly-open' : ''}" id="cv" data-layout="${CV.layout}">
            <div class="cv-grid"></div>
            <div class="lane-labels" id="laneLabels">${lanes}</div>
            <div class="world" id="world">
              <div class="lanes" id="lanes">${[1, 2, 3].map(l => `<div class="lane" style="top:${BAND[l][0]}px;height:${BAND[l][1] - BAND[l][0]}px"></div>`).join('')}</div>
              <svg class="edges" id="edges" width="1" height="1"><defs>
                ${['', '-h'].map(s => `<marker id="mk-d${s}" viewBox="0 0 10 10" refX="9.5" refY="5" markerWidth="11" markerHeight="11" markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path class="mk-d ${s ? 'mk-hl' : ''}" d="M0 1.2 L9.5 5 L0 8.8 z"/></marker>
                <marker id="mk-c${s}" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="10" markerHeight="10" markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path class="mk-c ${s ? 'mk-hl' : ''}" d="M2.5 1.5 L7.5 5 L2.5 8.5"/></marker>
                <marker id="mk-o${s}" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="9" markerHeight="9" markerUnits="userSpaceOnUse"><circle class="mk-o ${s ? 'mk-hl' : ''}" cx="5" cy="5" r="3"/></marker>`).join('')}
              </defs></svg>
              <div class="nodes" id="nodes"></div><div class="edge-label" id="edgeLabel"></div>
            </div>
            <div class="cv-tools glass" id="cvTools">${tools}</div>
            <div class="cv-zoom glass" id="cvZoom">${zoom}</div>
            <div class="cv-legend glass" id="legend"></div>
            <div class="minimap glass" id="mini"></div>
            <aside class="flyout ${CV.flyout ? 'open' : ''}" id="fly">${fly}</aside>
            <div class="askbar" id="ask">${ask}</div>${empty}
          </div>
          ${dock()}
        </div>
        <aside class="insp" id="insp"><div class="insp-in" id="inspIn">${panel}</div></aside>
      </div>
    </div>`;

  }
  function nodesEmpty() {
    return graph.nodes.length?"":`<div class="live-empty">${note(t(isLive()?"noRun":"inspect"))}${isLive()?b("tab",t("planned"),"planned"):row(b("planner",t("planner")),b("add",t("tb.newRole")))}</div>`;
  }
  function mountGraph() {
    state.sel=chosen()?{type:"node",id:state.selected}:null;
    state.connect=state.linking?{from:state.linking}:null;
    state.editable=!isLive()&&!readOnly();
    viewport=createStudioViewport({P:graph,CV:state,request,toast:notify,interaction:active=>{drawing=active;},
      savePosition:(id,n)=>{if(Number.isFinite(n.fx))state.positions.set(keyFor(id),{fx:n.fx,fy:n.fy});}});
    if ($("stream")) {
      $("stream").onmouseover=e=>{
        const msg=run?.messages.find(m=>m.id===e.target.closest(".msg")?.dataset.arg);
        viewport.trace(msg && graph.edges.find(e=>e.kind==="comm" && e.a===roleFor(msg.sender) && msg.recipients.some(r=>roleFor(r.id)===e.b))?.id);
      };
      $("stream").onmouseleave=()=>viewport.trace(null);
    }
    if ($("flyQ")) {
      $("flyQ").oninput=()=>{
        const q=$("flyQ").value.toLowerCase();
        $("flyList").innerHTML=shelf.roles().filter(r=>r.name.toLowerCase().includes(q)).map(r=>
          `<button class="li" draggable="true" data-action="pull" data-arg="${esc(r.id)}">${av(r.name,"sm")}<span class="grow truncate">${esc(r.name)}</span>${r.layer}${I("plus",12)}</button>`).join("")||note(t("empty"));
      };
      $("flyQ").oninput();
      $("flyList").ondragstart=e=>{const li=e.target.closest(".li");if(li)e.dataTransfer.setData("text/plain","role:"+li.dataset.arg);};
    }
  }

  function panel(title, body) {
    return `<div class="insp-head"><div class="insp-title"><h3 class="grow truncate">${esc(title)}</h3>${icon("insp",t("close"),"x")}</div></div><div class="ibody inside" id="ibody">${body}</div>`;
  }
  function templates(page,classicOnly=false) {
    const body=(classicOnly?"":shelf.quick())+note(t("hMode"))+(p.roles.length?b("blueprint",t("templates")):"")+
      data.blueprints.map(x=>`<div class="live-box">${esc(x.name)} · v${x.revision}${b("load",t("useTemplate"),x.id)}</div>`).join("");
    return page?body:panel(t("template"),body);
  }
  function inspector(edit) {
    const r=chosen(), rev=plan();
    const intro = rev ? note("v"+rev.version+" · "+date(rev.at)+" · "+t("author")) : "";
    if (!r) return panel(t("project"), intro + note(t(isLive() && !run ? "noRun":"inspect"))+
      (edit?row(b("add",t("tb.newRole"),"","btn primary","plus"),b("settings",t("config"))):"")+
      (edit?b("planner",t("planner")+(data.planner?" · "+planner.status(data.planner.state):""),"","btn","sparkle"):"")+
      (rev.design?details(t("planner"),rev.design):"")+
      (edit?row(b("change",t("change")),p.roles.length?b("blueprint",t("templates")):""):"")+note(t("pending"))+note(p.root || p.id)+note(t("hRole"))+note(t("hGraph")));
    const actor=instance(r.id);
    const task=actor && observer.primary(actor.id);
    const session=actor && run.nativeSessions.find(x=>x.agentId===actor.id && x.taskId===task?.taskId && !x.releasedAt);
    const effective=actor?actor.binding.tools.effective:templateView()?r.tools||[]:data.effective[r.id]||[];
    const active = run && ["queued","running","paused"].includes(run.state);
    const def=shelf.roles().find(x=>x.id===(rev.sources?.[r.id]?.id || r.id));
    let actions="";
    if (edit) {
      const ready = (p.mode!=="automatic" || p.design) && !active && !["waiting","paused","unknown","reserved","running"].includes(data.scheduling?.jobs[0]?.state);
      const api = r.driver==="api";
      const program = (r.driver==="programmable" || (r.driver==="native" && r.provider==="codex" && r.model && r.readOnly)) && r.files.length && p.root;
      actions = row(api && effective.length && ready?b("start",t("tools"),"integrity"):"",
          program && r.driver==="programmable" && r.provider==="codex" ? b("start",t("verifyH"),"review","btn","play",ready?"":"disabled"):"",
          b("start",program?(r.driver==="programmable" && r.provider==="codex"?"Codex":t("verifyH")):api?"API":t("unavailable"),api?"api":r.driver==="programmable" && r.provider==="codex"?"guidance":"review","btn primary","play",
            ready && (program || (api && data.profiles.length)) ? "" : "disabled"))+
        note(p.mode==="automatic" && !p.design?t("auto"):api?t("hTools"):!program?t("externalPlan"):t("constraints"));
      if (p.roles.length>=2 || p.production) actions+=row(b("start",t("hybrid"),"hybrid","btn","branch",ready?"":"disabled"));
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
      actions=note(t("instance")+" · "+actor.id)+note(task?.nativeReason || task?.failure || statusText(task?.state))+
        observer.controls(actor);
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
      if (data.hybrid) for (const br of data.hybrid.branches.filter(x=>x.owner===actor.id)) {
        actions+=details(t("hybridTree"),br);
        if (br?.portable && !readOnly() && !execution.paused && !execution.cancelled) {
          for (const target of run.instances.filter(i=>data.revision.resources?.successors?.includes(i.binding.key) && !data.hybrid.branches.some(x=>x.role===i.binding.key || x.owner===i.id))) {
            const id=target.binding.key;
            actions+=b("branchH",t("transfer")+" → "+br.id.slice(0,8)+" · "+(plan().roles.find(x=>x.id===id)?.name || id),[br.id,br.version,id].join("|"));
          }
        }
      }
      if (p.root && !readOnly()) actions+=b("location",t("folderH"));
      if (session?.sessionId) {
        if (session.provider==="codex" && !readOnly()) actions+=b("location",t("sessionH"),session.sessionId);
        actions+=note(t("session")+" · "+session.sessionId);
        const canSend = session.provider==="codex" && (data.waiting?.taskId===session.taskId || task?.program?.controls?.steer);
        if (!canSend || data.hybrid) actions+=note(t("obsControl"));
        if (!data.hybrid && !data.writes?.length && canSend && !readOnly() && data.busy && !execution?.stopping && !execution?.cancelled) actions+=`<textarea id="guide" data-target="${r.id}" rows="3" maxlength="600" placeholder="${t("waiting")}"></textarea>`+
          row(b("send",t("send"),"","btn primary"),b("interrupt",t("interrupt")));
        actions+=details(t("receipt"),session);
      }
      if (!session && r.driver!=="api") actions+=note(t("obsControl"));
      actions+=observer.inspect(actor);
      for (const h of data.handoffs || []) if ([h.source.agent,h.target?.agent].includes(actor.id))
        actions+=details(t("transfer")+" · "+t("h."+h.state),h);
      actions+=details(t("details"),{actor,task});
    }
    const panes=["overview","bindings","policy","comms","live"];
    const model=actor?.pinnedModel?.model || r.model || t("default");
    const effort=actor?.pinnedModel?.effort || r.effort || "—";
    const line=(label,value)=>`<div class="kv"><span>${esc(t(label))}</span><strong>${esc(value)}</strong></div>`;
    const links = graph.edges.filter(e=>e.kind==="comm").map(e=>({from:e.a,to:e.b})).filter(e=>e.from===r.id || e.to===r.id).map(e=>{
      const outgoing=e.from===r.id, other=rev.roles.find(x=>x.id===(outgoing?e.to:e.from));
      return row(b("node",(outgoing?"→ ":"← ")+other.name,other.id,"btn ghost"),edit&&outgoing?b("unlink",t("remove"),e.to,"btn sm"):"");
    }).join("");
    const info=line("model",model+" / "+effort)+line("tb.tools",effective.join(", ")||"—")+line("budget",(r.toolBudget??t("obsUnknown"))+" / "+rev.toolBudget);
    const section=(label,content,button="")=>`<section class="isec"><div class="isec-h"><span class="overline">${esc(t(label))}</span>${button}</div>${content}</section>`;
    const choice=(kind,id,label,glyph)=>b(kind,label,id,"",glyph,
      `aria-pressed="${id===r[kind]}"${edit?"":" disabled"}`);
    const mission=section("insp.mission",`<div class="inherit">${esc(r.responsibility||"—")}</div>`,
      edit?b("edit",t("edit"),"","btn sm ghost"):"");
    const placement=section("insp.placement",`<div class="frow"><span class="lbl">${t("insp.respLayer")}</span>
      <div class="seg xs">${["L1","L2","L3"].map(id=>choice("layer",id,id)).join("")}</div></div>
      <div class="frow col"><span class="lbl">${t("driver")} <span class="faint">${t("insp.driverOrth")}</span></span>
      <div class="seg full xs">${["native","programmable","api"].map(id=>choice("driver",id,t("driver."+id),{native:"terminal",programmable:"code",api:"plug"}[id])).join("")}</div></div>`);
    const library=edit?section("insp.libDef",(def?`<div class="inherit">${I("book",15)}${esc(def.name)} · v${rev.sources?.[r.id]?.version ?? def.version}</div>`:"")+
      row(def && !p.production?b("update",t("insp.pullDef"),def.id,"btn sm"):"",b("publish",t("publish"),"","btn sm"))):"";

    let body;
    switch(state.pane) {
      case "bindings":body=(edit?b("edit",t("edit")):"")+info+details(t("config"),r);break;
      case "policy":body=(edit?b("edit",t("edit")):"")+info+note(t("hTools"))+details(t("config"),{tools:r.tools,files:r.files,readOnly:r.readOnly,resources:rev.resources});break;
      case "comms":body=note(t("hGraph"))+links+(actor?run.messages.filter(m=>m.sender===actor.id||m.recipients.some(z=>z.id===actor.id)).map(m=>details(m.type,m)).join(""):"");break;
      case "live":body=actor?actions:(run?b("tab",t("live"),"live"):note(t("noRun")));break;
      default:body=mission+placement+(!isLive()?observer.planned(r):"")+(edit && r.card?shelf.status(r.id):"")+library+section("insp.isoState",info+actions)+details(t("config"),r)+intro+
        (edit?b("remove",t("remove"),"","btn sm ghost"):"");
    }
    return `<div class="insp-head"><div class="insp-title">${av(r.name)}<div class="grow truncate"><h3 class="truncate" title="${esc(r.name)}">${esc(r.name)}</h3>
      <span class="s">${r.layer} · ${esc(t("layer."+r.layer[1]))}</span></div>${icon("insp",t("close"),"x")}</div>
      ${row(badge(r.driver),r.driver==="api"?"":esc(r.provider),help("hDriver"))}</div>
      <div class="itabs">${panes.map(k=>b("pane",t("insp.tab."+k),k,"","",`aria-selected="${k===state.pane}"`)).join("")}</div>
      <div class="ibody inside" id="ibody" data-target="${esc(r.id)}" data-pane="${state.pane}"><div class="role-content">${body}</div></div>`;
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
    const options=data.history.map((x,i)=>`<option value="${i?esc(x.id):""}" ${x.id===run?.runId?"selected":""}>${date(x.at)} · ${esc(statusText(x.state))}</option>`).join("");
    let body="", controls="";
    if (run) {
      for (const task of run.tasks) {
        const g=task.program?.guidance;
        if (g) body+=note(t("author")+" → "+g.agentId+" · "+g.sessionId+" · "+(task.program.providerTerminal ||
          (task.native?.runId?t("started"):task.program.submittedAt?t("submitted"):t("pendingSend"))))+
          `<div class="live-msg">${esc(g.message)}</div>`;
        if (task.program?.interventions?.length) body+=pre(task.program.interventions);
      }

      for (const result of run.results) body+=`<div class="live-msg">${esc(result.verification)} · ${esc(result.body)}</div>`;
      if (state.dock==="dock.replay") body="";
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
    if (run) {
      const archive=state.dock==="dock.replay";
      if (state.open) body=observer.feed(archive)+(archive?details(t("obsSnapshot"),{tasks:run.tasks,artifacts:run.artifacts,results:run.results,usage:run.resourceLedger.runtime}):'<details><summary>'+esc(t("resources"))+'</summary>'+
        observer.usage(run.resourceLedger.runtime)+details(t("budget"),{run:run.budget,project:readOnly()?undefined:data.scheduling.spent,measurements:run.resourceLedger.providerMeasurements})+'</details>'+body);
    }
    const tabs=["dock.comms","dock.replay"].map((k,i)=>b("dock",t(k),k,"",i?"history":"msg",`aria-selected="${state.dock===k}"`)).join("");
    return `<section class="dock" id="dock" data-open="${state.open}"><div class="dock-bar"><div class="dock-tabs">${tabs}</div>
      ${options?`<select id="history" aria-label="${t("nav.runs")}">${options}</select>`:""}<span class="grow truncate">${esc(data.error || run?.failure || (data.waiting?t("waiting"):statusText(run?.state)))}</span>
      ${controls}${icon("toggle",t(state.open?"dock.collapse":"dock.expand"),state.open?"cd":"cu")}</div>${state.open?`<div class="dock-body live-dock" id="stream">${body||note(t("dock.noEvents"))}</div>`:""}</section>`;
  }
  function messageRow(m) {
    const name=id=>data.revision?.roles.find(r=>r.id===roleFor(id))?.name || id;
    const time=new Date(m.at).toTimeString().slice(0,5);
    return `<button class="msg" data-action="message" data-arg="${esc(m.id)}"><span class="tm">${esc(time)}</span>
      <span class="ft">${av(name(m.sender),"sm")}<span class="truncate">${esc(name(m.sender))}</span>${I("arrow",12)}<span class="truncate">${esc(m.recipients.map(r=>name(r.id)).join(", "))}</span></span>
      <span class="chip truncate" title="${esc(m.type)}">${esc(m.type)}</span><span class="tx">${esc(m.body??m.status)}</span></button>`;
  }
  async function action(name,arg,point) {
    if (name.startsWith("obs")) return observer.action(name,arg);
    if (name.startsWith("lib")) return shelf.action(name,arg);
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
      case "home":state.view="nav.canvas";return refresh();
      case "page":
        Object.assign(state,{view:arg==="nav.lab"?"tb.templates":arg||"nav.overview",runId:null,dock:"dock.comms",tab:"planned",linking:null});return refresh();
      case "planner":case "planConfig":case "planCancelWait":case "planReject":case "planEdit":return planner.action(name,arg);
      case "evShow":case "evPolicy":case "evNew":case "evAccept":case "evEdit":case "evReject":
      case "evPause":case "evResume":case "evReplay":case "evPlan":return evolutionAction(name,arg);
      case "planManual":
        if (p.mode==="manual") return sheet.close();
        return preview({action:"project",mode:"manual",allowed:p.allowed,defaults:p.defaults,toolBudget:p.toolBudget,share:p.share});
      case "planTemplates":return modal(t("template"),templates(true));
      case "new": return modal(t("nav.newProj"),field("name","name","","required maxlength=90")+
        select("mode","project",["automatic","template","manual"].map(k=>[k,t("mode."+k)]),"manual")+
        field("goal","task","","maxlength=600")+check("choose",t("folder"),false),async f=>{
        const next=await call("create",{name:f.get("name"),mode:f.get("mode"),goal:f.get("goal"),choose:f.has("choose")});
        if (next) {
          sheet.close();await action("project",next.id);
          if (next.mode==="automatic") planner.configurePanel("automatic",next.goal);
          if (next.mode==="template") await action("planTemplates");
        }
      },"create");
      case "project":
        sheet.close();
        Object.assign(state,{camera:null,pane:"overview",inspector:true,flyout:false,open:false,view:"nav.canvas",tab:"planned",runId:null,dock:"dock.comms",selected:null,linking:null});
        return refresh(arg);
      case "tab":
        state.templateBase=arg==="template" && p.blueprint?await call("template-base"):null;
        Object.assign(state,{tab:arg,replayIndex:null,query:null,selected:null,linking:null,runId:null,dock:"dock.comms",pane:"overview",inspector:true,flyout:false,camera:null,open:arg==="live"});
        return refresh();
      case "projects":return modal(t("tb.switchProj"),data.projects.map(x=>b("project",x.name,x.id,"nav","arch")).join("")+b("new",t("nav.newProj"),"","btn","plus"));
      case "record":return showRun(arg);
      case "dock":
        if (arg==="dock.replay" && !isLive()) return showRun(data.history[0]?.id);
        Object.assign(state,{dock:arg,open:true,replayIndex:null});break;
      case "toggle":state.open=!state.open;break;
      case "layout":
        for(const btn of document.querySelectorAll('[data-action=layout]'))btn.setAttribute("aria-pressed",String(btn.dataset.arg===arg));
        return viewport.layout(arg);
      case "zoom":return viewport.zoomBtn(Number(arg));
      case "fit":return viewport.fit(true);
      case "mini":return viewport.mini();
      case "legtoggle":return viewport.filter(arg);
      case "insp":state.inspector=!state.inspector;break;
      case "pane":state.pane=arg;break;
      case "fly":state.flyout=!state.flyout;break;
      case "ask":{
        const text=$("askIn")?.value.trim();
        return text?preview({action:"language",text}):action("change");
      }
      case "clear":Object.assign(state,{selected:null,linking:null,flyout:false});break;

      case "message":return modal(t("dock.comms"),pre(run.messages.find(m=>m.id===arg)));
      case "edge":{
        const edge=graph.edges.find(e=>e.id===arg); if (!edge) return;
        const name=id=>graph.nodes.find(n=>n.id===id).name;
        return modal(t("rel."+edge.kind),note(name(edge.a)+" → "+name(edge.b))+(edge.kind==="comm"?note(t("hGraph")):"")+
          (state.editable && p.mode==="manual" && !p.production?b("obsWorkflow",t("obsWorkflow"),edge.kind==="own"?edge.b:edge.a):""),
          state.editable && edge.kind==="comm"?()=>preview({action:"link",from:edge.a,to:edge.b,remove:true}):null,"remove");
      }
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
      case "layer":
        if (!isLive() && !readOnly() && r.layer!==arg) return preview({action:"role",value:{...r,layer:arg}});
        return;
      case "driver":{
        if (isLive() || readOnly()) return;
        roleEditor(r);
        const driver=sheet.querySelector("[name=driver]");
        if (driver.value!==arg) {
          driver.value=arg;
          driver.onchange();
        }
        return;
      }
      case "remove":return preview({action:"remove",id:r.id});
      case "connect":state.linking=state.linking?null:r?.id||true;break;
      case "unlink":return preview({action:"link",from:r.id,to:arg,remove:true});
      case "node":
        if (state.linking && state.linking!==true && state.linking!==arg) return preview({action:"link",from:state.linking,to:arg});
        if (state.linking) state.linking=arg;
        Object.assign(state,{selected:arg,inspector:true,pane:"overview",flyout:false});break;
      case "blueprint":return modal(t("templates"),field("name","name",p.name+" v"+p.version,"required")+
        check("portable",t("portablePlan"),false),async f=>{
        await call("blueprint",{name:f.get("name"),portable:f.has("portable")});sheet.close();await refresh();
      },"templates");
      case "load":return modal(t("fixedPlan"),field("goal","task",p.goal || p.name,"required maxlength=600"),
        f=>preview({action:"blueprint",source:arg,goal:f.get("goal")}),"preview");
      case "publish": {
        const {files,origins,...definition}=r;
        const expected=data.library.find(x=>x.id===r.id)?.version||0;
        return modal(t("publish"),note(t("global"))+pre(definition),async ()=>{
          await call("publish",{role:r.id,expected});sheet.close();await refresh();
        },"publish");
      }
      case "pull":case "update":
        return preview({action:"pull",source:arg||r.id,target:name==="update"?r.id:undefined},point);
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
      case "approve":case "reject": {
        const [taskId,executionId]=arg.split("|");
        await call("approve",{...scope(),taskId,executionId,approved:name==="approve"});
        return refresh();
      }
      case "interrupt":case "send":{
        const session=run.nativeSessions.find(x=>x.agentId===scope().agentId && !x.releasedAt && x.taskId===observer.primary(scope().agentId)?.taskId);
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
  document.addEventListener("keydown",e=>{
    if (sheet.open || !onCanvas()) return;
    if (e.target.id==="askIn" && !e.isComposing && e.key==="Enter") return request("ask");
    if (e.key==="Escape") return request("clear");
    if (e.target.closest("input,textarea,select")) return;
    if (e.key==="Enter" && e.target.matches(".node")) return request("node",e.target.dataset.id);
    if ((e.metaKey || e.ctrlKey) && e.key==="k") { e.preventDefault();$("askIn")?.focus(); }
    if (e.key==="f" && !e.metaKey && !e.ctrlKey) viewport.fit(true);
  });
  CO.syncLocaleData(); syncWorkbenchChrome(); theme();
  if (typeof architecture?.onEnv === "function") {
    architecture.onEnv(applyHostEnv);
  }
  architecture?.command?.("env").then(res => { if (res?.value) applyHostEnv(res.value); }).catch(() => {});
  handle(()=>refresh())();
  setInterval(handle(async()=>{
    if (p && !state.runId && !document.hidden && !sheet.open && !drawing && !document.querySelector("#guide:focus,#askIn:focus,#flyQ:focus,#history:focus,#seek:focus,[data-query]:focus") &&
      (["planning","discovering","waiting"].includes(data.planner?.state) || data.busy || data.handoffs?.some(h=>!["succeeded","failed","manual","cancelled"].includes(h.state)) || data.scheduling?.jobs[0]?.state === "waiting" || ["queued","running"].includes(run?.state))) await refresh(p.id,true);
  }),1000);
})();
