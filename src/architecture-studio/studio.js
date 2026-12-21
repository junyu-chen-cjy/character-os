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
  const tools = () => (data.capabilities || []).filter(c => c.execution === "harness" && c.available).map(c => c.id);
  const controls = (name, val) => {
    const ids = tools();
    if (!ids.length) return `<div class="fld"><label>${esc(t(name))}</label><p class="note">${L("当前无可授权工具", "No grantable tools available")}</p></div>`;
    return `<div class="fld" style="flex:1;min-width:180px"><label>${esc(t(name))}</label><div style="display:flex;flex-direction:column;gap:2px">${ids.map(id => {
      const cap = (data.capabilities || []).find(c => c.id === id);
      const label = cat.humanToolName(id, cap);
      return check(name, label, val?.includes(id), id);
    }).join("")}</div></div>`;
  };

  const state = {
    view: "nav.canvas", tab: "planned", layout: "layers", inspector: false,
    side: innerWidth >= 1240, tools: innerWidth >= 740, search: "", archived: false,
    pane: "overview", flyout: false, rel: { comm: true, own: true, delegate: true },
    camera: null, mini: false, replayIndex: null, selected: null, runId: null,
    dock: "dock.comms", open: false, positions: new Map(), linking: null,
  };
  let data = {}, p, run, sequence = 0, drawing = false;
  let inspDraft = null; // { roleId, version, dirty, adv, draft }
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
    if (sheet.open && $("error")) { $("error").textContent = text; return; }
    const toast = document.createElement("div");
    toast.className = "toast";
    toast.textContent = text;
    $("toasts").append(toast);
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
    if (seq !== sequence || (poll && (sheet.open || drawing))) return;
    if (poll && next.run?.cursor === run?.cursor && next.busy === data.busy && !!next.waiting === !!data.waiting
      && !next.run?.tasks.some(x => x.program?.preview !== run?.tasks.find(y => y.taskId === x.taskId)?.program?.preview)
      && next.planner?.revision === data.planner?.revision && next.project.version === p.version && next.error === data.error
      && next.run?.runId === run?.runId
      && next.scheduling?.jobs[0]?.revision === data.scheduling?.jobs[0]?.revision) return;
    if (!data.projects && !id && next.projects.length) {
      const saved = localStorage.getItem("as-project");
      const active = next.projects.filter(x => !x.archived);
      const target = active.find(x => x.id === saved) || active[0];
      state.view = "nav.canvas";
      if (target && next.project?.id !== target.id) return refresh(target.id);
    }
    if (!poll && next.project?.id) localStorage.setItem("as-project", next.project.id);
    const switched = p?.id !== next.project?.id;
    data = next; p = data.project; run = data.run;
    if (switched) {
      state.goalDraft = null;
      inspDraft = null;
      restoreLayout();
      if (p && run && ["queued", "running", "paused"].includes(run.state)) state.tab = "live";
    }
    if (state.selected && !chosen()) { state.selected = null; inspDraft = null; }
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
    const { version, hash, diff } = await call("preview", { change });
    const items = cat.summarizeDiff(diff, p);
    const summaryHtml = items.length
      ? `<div class="diff-list">${items.map(it => `<div class="diff-item"><b>${esc(it.title)}</b><span>${esc(it.detail)}</span></div>`).join("")}</div>`
      : "";
    modal(t("diff") + " · v" + version,
      `<p class="note">${esc(t("pending"))}</p>${summaryHtml}<details class="fold"><summary>${L("查看原始 JSON 差异", "View raw JSON diff")}</summary><div class="fold-body">${pre(diff)}</div></details>`,
      async () => {
        const saved = await call("apply", { change, hash });
        if (change.action === "title" || saved.goal !== p.goal) state.goalDraft = null;
        inspDraft = null;
        Object.assign(state, { view: "nav.canvas", tab: "planned", linking: null, inspector: true, pane: "overview", flyout: false });
        if (point && saved.roles.length > p.roles.length) state.positions.set(keyFor(saved.roles.at(-1).id), point);
        if (saved.roles.length > p.roles.length) state.selected = saved.roles.at(-1).id;
        await refresh();
        sheet.close();
      }, "save", { size: "default", subtitle: p?.name });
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

  // ---- Section 4: Migrated Project Settings (Claude primary view + clean tabs for advanced) ----
  function projectSettings(activeTab = "basic") {
    const info = data.scheduling || { policy: {}, resources: [], pools: [], jobs: [], unconfirmed: [], spent: 0 };
    const policy = info.policy || {};
    const displayFmt = data.scheduling ? resourceDisplay.format(info, CO.lang) : null;
    const available = (info.resources || []).filter(r => !r.issue);
    const resLabel = r => (displayFmt ? displayFmt.binding(r) : (r.provider || r.name)) +
      (r.profileId ? " · " + (data.profiles.find(m => m.profileId === r.profileId)?.name || r.profileId) : "");

    const tabBar = `<div class="seg" style="align-self:flex-start;margin-bottom:4px">${[
      ["basic", L("基本设置", "General")],
      ["arch", L("架构与权限", "Architecture & permissions")],
      ["sched", L("调度与演化", "Scheduling & evolution")],
    ].map(([k, lbl]) => `<button type="button" class="${activeTab === k ? "on" : ""}" data-action="psTab" data-arg="${k}">${esc(lbl)}</button>`).join("")}</div>`;

    if (activeTab === "basic") {
      // Find representative resources for Codex / Antigravity if bound in project
      const codexRes = available.find(r => r.provider === "codex");
      const agRes = available.find(r => r.provider === "antigravity");
      const curPref = policy.preferred || "";
      const prefOptions = [
        ["", L("跟随全局", "Use global")],
        ...(codexRes ? [[codexRes.id, "Codex"]] : []),
        ...(agRes ? [[agRes.id, "Antigravity"]] : []),
        ...available.filter(r => r !== codexRes && r !== agRes).map(r => [r.id, resLabel(r)]),
      ];

      const body = tabBar + `<div class="ps-section">
        <div class="srow priority">
          <div class="grow"><b>${L("项目订阅偏好", "Project subscription preference")}</b>
            <small>${available.length ? L("优先使用的角色资源绑定", "Preferred resource binding for this project") : L("添加 Codex / Antigravity 或 API 角色后可在此指定偏好", "Add roles to configure project preference")}</small>
          </div>
          <div class="pills" id="psPrefPills">${prefOptions.map(([val, lbl]) =>
            `<button type="button" class="pill ${curPref === val ? "on" : ""}" data-ps-pref="${esc(val)}">${esc(lbl)}</button>`).join("")}
          </div>
          <input type="hidden" name="preferred" value="${esc(curPref)}">
        </div>

        <div class="srow">
          <div class="grow"><b>${L("单次运行 API 调用上限", "API calls per run")}</b>
            <small>${L("0 表示禁止单次运行调用付费 API（最多 6 次）", "0 disables API calls per run (max 6)")}</small></div>
          <input type="number" class="inp ps-num" name="calls" min="0" max="6" required value="${Number(policy.apiCalls ?? 2)}">
        </div>

        <div class="srow">
          <div class="grow"><b>${L("项目累计 API 调用上限", "Cumulative API cap")}</b>
            <small>${L(`已记录 ${info.spent || 0} 次调用 · 留空表示不设累计上限`, `${info.spent || 0} calls recorded · Blank for no cumulative cap`)}</small></div>
          <input type="number" class="inp ps-num" name="total" min="0" max="1000000" placeholder="∞" value="${policy.totalCalls ?? ""}">
        </div>

        <div class="srow">
          <div class="grow"><b>${L("授权使用备用 API", "Allow fallback API")}</b>
            <small>${L("仅在订阅不可用且角色允许时启用已配置的备用 API", "Use approved fallback API profiles when subscriptions are unavailable")}</small></div>
          <input type="checkbox" name="paidFallback" id="psPaidChk" ${policy.paidFallback ? "checked" : ""} hidden>
          <button type="button" class="switch ${policy.paidFallback ? "on" : ""}" id="psPaidSw" role="switch" aria-checked="${!!policy.paidFallback}"><i></i></button>
        </div>

        <div style="padding-top:12px;display:flex;align-items:center;justify-content:space-between;gap:10px">
          <button type="button" class="btn sm" data-action="psOpenModels">${ic("key", 14)}${L("模型与 API", "Models & API")}${ic("chevr", 13)}</button>
          <span class="badge">${esc(t("mode." + p.mode))}</span>
        </div>
      </div>`;

      modal(L("项目设置", "Project settings"), body, f => preview({
        action: "resources",
        value: {
          preferred: f.get("preferred") || "",
          alternatives: policy.alternatives || [],
          takeover: policy.takeover || "off",
          successors: policy.successors || [],
          auditAfter: Boolean(policy.auditAfter),
          auto: Boolean(policy.auto),
          waitFirst: Boolean(policy.waitFirst),
          paidFallback: f.has("paidFallback"),
          apiCalls: Number(f.get("calls")),
          totalCalls: f.get("total") === "" ? null : Number(f.get("total")),
          concurrency: Number(policy.concurrency || 1),
        },
      }), "preview", { size: "default", subtitle: p.name });

      sheet.querySelectorAll("[data-ps-pref]").forEach(btn => {
        btn.onclick = () => {
          const v = btn.dataset.psPref;
          sheet.querySelector('input[name="preferred"]').value = v;
          sheet.querySelectorAll("[data-ps-pref]").forEach(x => x.classList.toggle("on", x.dataset.psPref === v));
        };
      });
      const swBtn = sheet.querySelector("#psPaidSw"), swChk = sheet.querySelector("#psPaidChk");
      if (swBtn && swChk) swBtn.onclick = () => {
        swChk.checked = !swChk.checked;
        swBtn.classList.toggle("on", swChk.checked);
        swBtn.setAttribute("aria-checked", String(swChk.checked));
      };
      return;
    }

    if (activeTab === "arch") {
      const modeSelect = `<label class="fld-lbl">${L("架构模式", "Architecture mode")}<select name="mode" class="inp">${["manual", "template", "automatic"].map(k =>
        `<option value="${k}" ${k === p.mode ? "selected" : ""}>${esc(t("mode." + k))}</option>`).join("")}</select></label>`;
      const body = tabBar + `
        <div class="sc-form-grid">
          ${modeSelect}
          ${shelf.profile("defaultProfile", p.defaultProfile, false)}
        </div>
        <div class="row">
          <button type="button" class="btn sm" data-action="planner">${ic("spark", 14)}${t("planner")}</button>
          <button type="button" class="btn sm" data-action="obsMcp">${ic("shield", 14)}${L("项目 MCP 服务", "Project MCP")}</button>
        </div>
        <div class="row" style="align-items:flex-start">${controls("allowed", p.allowed)}${controls("defaults", p.defaults)}</div>
        ${field("budget", "budget", p.toolBudget, 'type="number" min="0" max="200" required')}
        ${check("share", t("share"), p.share)}
        <p class="note">${esc(t("obsTools"))}</p>
        <details class="fold"><summary>${L("工作目录与项目技术信息", "Workspace & technical details")}</summary>
          <div class="fold-body">
            <div class="kv"><span>${L("工作目录", "Workspace")}</span><strong>${esc(p.root || t("local"))}</strong></div>
            <div class="kv"><span>${L("项目版本", "Revision")}</span><strong>v${p.version}</strong></div>
            <div class="kv"><span>${L("项目 ID", "Project ID")}</span><strong style="font-family:var(--font-mono);font-size:11px">${esc(p.id)}</strong></div>
          </div>
        </details>`;
      return modal(L("项目设置", "Project settings"), body, f => preview({
        action: "project",
        defaultProfile: f.get("defaultProfile"),
        mode: f.get("mode"),
        allowed: f.getAll("allowed"),
        defaults: f.getAll("defaults"),
        toolBudget: Number(f.get("budget")),
        share: f.has("share"),
      }), "preview", { size: "default", subtitle: p.name });
    }

    // Tab 3: Scheduling, Handoff & Evolution
    const job = info.jobs?.[0];
    const queue = ["waiting", "paused"].includes(job?.state)
      ? row(b("schedule", t(job.state === "paused" ? "resume" : "pause"), job.state === "paused" ? "resume" : "pause", "btn sm pri"),
          b("schedule", t("cancel"), "cancel", "btn sm"))
      : "";
    const evMode = p.evolution?.mode || "off";
    const body = tabBar +
      (p.production ? row(b("libReserve", t("libReserve"), "", "btn sm")) : "") +
      (displayFmt ? displayFmt.jobs.flat().map(note).join("") + queue + note(displayFmt.slots) + displayFmt.pools.map(note).join("") : "") +
      (info.unconfirmed || []).map(({ pool }) => b("recharge", t("recharge") + " · " +
        info.resources.filter(r => r.pool === pool).map(resLabel).join(", "), pool, "btn sm")).join("") +
      select("preferred", "preferred", [["", t("original")], ...available.map(r => [r.id, resLabel(r)])], policy.preferred) +
      (available.length ? `<div class="fld"><label>${esc(t("alternatives"))}</label>${available.map(r => check("alternatives", resLabel(r), (policy.alternatives || []).includes(r.id), r.id)).join("")}</div>` : "") +
      check("auto", t("resAuto"), policy.auto) + check("waitFirst", t("waitFirst"), policy.waitFirst) +
      select("takeover", "policyH", ["off", "wait", "available", "quality", "cost", "order"].map(k => [k, t("h." + k)]), policy.takeover) +
      (available.length ? `<details class="fold"><summary>${esc(t("priorityH"))}</summary><div class="fold-body">${available.map((_, i) =>
        select("successors", "priorityH", [["", "—"], ...available.map(r => [r.id, resLabel(r)])], policy.successors?.[i])).join("")}</div></details>` : "") +
      check("auditAfter", t("auditH"), policy.auditAfter) +
      field("parallel", "parallel", policy.concurrency ?? 1, 'type="number" required min="1" max="3"') +
      `<div class="sc-card"><div class="frow"><div><b>${L("运行期架构演化策略", "Live evolution policy")}</b><small style="display:block;color:var(--ink-3)">${esc(t("ev_" + evMode))}</small></div>
        <button type="button" class="btn sm" data-action="evPolicy">${L("配置策略", "Configure")}</button></div></div>`;

    modal(L("项目设置", "Project settings"), body, f => preview({
      action: "resources",
      value: {
        preferred: f.get("preferred"),
        alternatives: f.getAll("alternatives"),
        takeover: f.get("takeover"),
        successors: [...new Set(f.getAll("successors").filter(Boolean))],
        auditAfter: f.has("auditAfter"),
        auto: f.has("auto"),
        waitFirst: f.has("waitFirst"),
        paidFallback: Boolean(policy.paidFallback),
        apiCalls: Number(policy.apiCalls ?? 2),
        totalCalls: policy.totalCalls ?? null,
        concurrency: Number(f.get("parallel")),
      },
    }), "preview", { size: "default", subtitle: p.name });
  }

  function resourceSettings() { return projectSettings("sched"); }

  // ---- Clean Role Editor Modal (used when creating a blank role via + Add or legacy edit) ----
  function roleEditor(r = {}, save = null) {
    const fallback = {
      ...data.presets.find(x => x.id === "builtin-executor").card,
      identity: r.name || "", description: r.responsibility?.slice(0, 200) || "",
      method: r.responsibility || "", native: (r.driver || "api") === "api" ? "block" : "provider",
    };
    modal(r.id ? L("配置角色", "Configure role") : L("新建项目角色", "New project role"),
      field("name", "name", r.name, "required maxlength=90 autofocus") +
      `<label class="fld-lbl">${esc(t("responsibility"))}<textarea name="responsibility" rows="2" maxlength="300">${esc(r.responsibility || "")}</textarea></label>` +
      `<div class="sc-form-grid">` +
      select("layer", "layer", [1, 2, 3].map(i => ["L" + i, "L" + i + " · " + t("layer." + i)]), r.layer || "L2") +
      select("driver", "driver", ["api", "programmable", "native"].map(d => [d, t("driver." + d)]), r.driver || "api") +
      `</div><div id="binding"></div>` +
      `<details class="fold"><summary>${esc(t("advanced"))}</summary><div class="fold-body"><div id="policy"></div>` +
      (save ? "" : `<label class="fld-lbl">${esc(t("files"))}<textarea rows="2" name="files">${esc(r.files?.join("\n"))}</textarea></label>`) +
      `</div></details>` +
      (r.card ? shelf.cardFields(r.card)
        : check("useContract", t("obsPolicy"), false) + '<fieldset id="optCard" hidden disabled style="border:0;padding:0;margin:0">' + shelf.cardFields(fallback) + "</fieldset>") +
      note(t("obsTools")) + (data.capabilities.some(c => c.type === "mcp" && c.available && c.execution === "harness") ? "" : note(t("obsNoMcp"))),
      f => {
        const driver = f.get("driver"), provider = f.get("provider"), profileId = f.get("profile") || null;
        const profile = data.profiles.find(item => item.profileId === profileId);
        const value = {
          ...(r.card || f.has("useContract") ? { card: shelf.readCard(f) } : {}),
          id: r.id, name: f.get("name"), responsibility: f.get("responsibility"),
          layer: f.get("layer"), driver, provider, profileId, model: profile?.model || f.get("model"), effort: f.get("effort"),
          sourceWrite: f.has("sourceWrite"), proposePatch: f.has("proposePatch"), inherit: f.has("inherit"),
          readOnly: driver === "api" ? f.has("strict") : provider === "codex" && !!f.get("model"),
          allow: f.getAll("allow"), deny: f.getAll("deny"), skills: f.has("skill") ? ["integrity_review"] : [],
          groups: f.has("group") ? ["integrity"] : [], toolBudget: Number(f.get("budget") || 0),
          files: (f.get("files") || "").trim().split(/\r?\n/).filter(Boolean),
        };
        return save ? save(value) : preview({ action: "role", value });
      }, save ? "save" : "preview", { size: "default" });

    const form = sheet.querySelector("form").elements;
    if (form.useContract) form.useContract.onchange = () => {
      const box = $("optCard");
      box.hidden = box.disabled = !form.useContract.checked;
      box.querySelector("details").open = true;
      if (!form.identity.value) form.identity.value = form.namedItem("name").value;
      if (!form.description.value) form.description.value = form.responsibility.value.slice(0, 200);
      if (!form.namedItem("method").value) form.namedItem("method").value = form.responsibility.value;
      form.native.value = form.driver.value === "api" ? "block" : "provider";
    };
    function bindings() {
      const kind = form.driver.value, api = kind === "api";
      $("binding").innerHTML = api
        ? select("profile", "profile", [["", t("default")], ...data.profiles.map(m => [m.profileId, m.name + " · " + m.model])], r.profileId) +
          '<div id="effort"></div>' + (data.profiles.length ? "" : `<p class="note warning">${esc(t("noModel"))} <button type="button" class="lnk" data-action="psOpenModels">${L("前往配置", "Configure")}</button></p>`)
        : select("provider", "driver", [["codex", "Codex"], ["antigravity", "Antigravity"]], r.provider) +
          (kind === "programmable" || kind === "native" ? `<div class="sc-form-grid">` + field("model", "model", r.model, kind === "programmable" ? "required" : "") + field("effort", "effort", r.effort, kind === "programmable" ? "required" : "") + `</div>` : "");
      $("policy").innerHTML = api
        ? row(controls("allow", r.allow), controls("deny", r.deny)) +
          check("inherit", t("inherit"), r.inherit ?? true) + check("strict", t("strict"), r.readOnly ?? true) +
          check("group", t("group"), r.groups?.length) + check("skill", t("skill"), r.skills?.length) +
          field("budget", "budget", r.toolBudget ?? 6, 'type="number" min="0" max="100" required') + note(t("noNetwork"))
        : note(t("advisory")) + note(t("constraints")) + (kind === "programmable"
          ? (save ? "" : check("sourceWrite", t("sourceWrite"), r.sourceWrite) + check("proposePatch", t("proposePatch"), r.proposePatch)) +
            field("budget", "budget", r.toolBudget ?? 1, 'type="number" min="0" max="100" required')
          : "");
      if (!api) return;
      const effort = () => {
        const item = data.profiles.find(m => m.profileId === form.profile.value);
        $("effort").innerHTML = item?.supportedEfforts?.length
          ? select("effort", "effort", [["", t("default") + " · " + (item.defaultEffort || "—")], ...item.supportedEfforts.map(v => [v, v])], item.profileId === r.profileId ? r.effort : "")
          : "";
      };
      form.profile.onchange = effort;
      effort();
    }
    form.driver.onchange = () => {
      bindings();
      if (form.native) form.native.value = form.driver.value === "api" ? "block" : "provider";
    };
    bindings();
  }

  function organizationDialog() {
    if (p.production) return shelf.runDialog();
    const design = p.design;
    let body = note(t("hybridHelp")) + field("goal", "task", p.goal, "required maxlength=600 autofocus") +
      (design?.criteria?.length ? design.criteria : [""]).map(v => field("criterion", "criteriaH", v, "required maxlength=240")).join("") +
      (design ? note(design.constraints) + note(design.supervision) : "");
    for (const [i, r] of p.roles.entries()) {
      const job = design?.jobs.find(j => j.role === r.id);
      const modes = [["run", t("hybridActive")], ["skip", t("hybridSkip")]];
      const standby = p.resources?.successors.includes(r.id);
      if (standby) modes.push(["standby", t("hybridReserve")]);
      const parents = p.roles.filter(x => x.layer < r.layer && x.driver === "api");
      body += `<details class="fold"><summary>${esc([r.layer, r.name, r.provider || "API", r.model || r.profileId || t("default")].join(" · "))}</summary><div class="fold-body">` +
        `<div class="sc-form-grid">` + select("mode" + i, "hybridMode", modes, standby ? "standby" : "run") +
        (parents.length ? select("parent" + i, "hybridParent", [["", "—"], ...parents.map(x => [x.id, x.name])], job?.parent) : "<div></div>") + `</div>` +
        field("work" + i, "task", job?.work || r.responsibility, "maxlength=600") +
        (job?.contract ? details(t("criteriaH"), job.contract) : "") +
        (r.files.length ? select("file" + i, "file", [...(r.driver === "api" ? [["", "—"]] : []), ...r.files.map(k => [k, k])], job?.file) : "") +
        check("exclusive" + i, t("hybridExclusive"), !r.readOnly) +
        `<div class="sc-group-h" style="margin-top:4px">${esc(t("hybridAfter"))}</div>` +
        p.roles.filter(x => x !== r).map(x => check("after" + i, x.name, job?.after.includes(x.id), x.id)).join("") + `</div></details>`;
    }
    body += check("panel", t("hybridPanel"), !!design?.analysis?.discussionRounds);
    if (p.roles.some(r => r.driver !== "api")) body += check("vendorBlock", t("hybridBlock"), false);
    if (p.roles.some(r => r.provider === "antigravity")) body += check("restricted", t("hybridRestricted"), false);
    modal(t("hybrid"), body, async f => {
      const jobs = p.roles.flatMap((r, i) => f.get("mode" + i) === "skip" ? [] : [{
        role: r.id, work: f.get("work" + i), standby: f.get("mode" + i) === "standby",
        file: f.get("file" + i), parent: f.get("parent" + i), after: f.getAll("after" + i), exclusive: f.has("exclusive" + i),
      }]);
      await call("start", {
        type: "hybrid", jobs, confirm: true, requireVendorBlock: f.has("vendorBlock"),
        restricted: f.has("restricted"), panel: f.has("panel"), goal: f.get("goal"), criteria: f.getAll("criterion"),
      });
      sheet.close();
      Object.assign(state, { tab: "live", runId: null, dock: "dock.comms", open: true, inspector: false, selected: null });
      await refresh();
    }, "run", { size: "default", subtitle: p.name });
  }

  function startDialog(kind) {
    if (kind === "hybrid") return organizationDialog();
    const r = chosen(), direct = kind === "integrity";
    const files = r.files.map(k => [k, k]);
    let body = `<div class="sc-card" style="gap:4px"><b>${esc(r.name)}</b><small style="color:var(--ink-3)">v${p.version} · ${esc(p.root || p.name)}</small></div>`;
    if (kind === "implement" || kind === "source") {
      const targets = (p.resources?.successors || []).map(id => p.roles.find(v => v.id === id)).filter(v => v && v.id !== r.id);
      body += (kind === "source" ? note(t("sourceHelp")) + note(r.files.join(" · ")) : note(t("editHelp")) + select("file", "file", files.filter(([f]) => f.endsWith(".sql")))) +
        field("goal", "task", "", "required maxlength=600 autofocus") + field("initial", "initialEdit", "", "required maxlength=300") +
        field("remaining", "continueEdit", "", "required maxlength=300") + field("criterion", "criteriaH", "", "required maxlength=240") +
        note([r, ...targets].map(v => v.name + " · " + v.provider + " / " + v.model).join(" → ")) +
        check("allowWrite", t(kind === "source" ? "grantSource" : "grantWrite"), false);
    } else if (direct) {
      body += select("tool", "tb.tools", data.effective[r.id].filter(k => ["text_digest", "file_digest"].includes(k)).map(k => [k, cat.humanToolName(k)])) +
        field("text", "text", "", "maxlength=1800 autofocus") + (files.length ? select("file", "file", files) : "");
    } else {
      body += field("goal", "task", p.goal, "required maxlength=600 autofocus") +
        (p.design?.criteria || [""]).map(v => field("criterion", "criteriaH", v, "maxlength=240")).join("") + note(t("resRetry"));
      if (kind === "review") body += note(t("fileH")) + (r.provider === "codex" ? check("restricted", t("restrictedH"), false) : note(t("restrictedH")));
      const policy = data.scheduling?.policy;
      if (policy?.auto && !policy.waitFirst) body += note(t("alternatives") + " · " +
        data.scheduling.resources.filter(x => policy.alternatives.includes(x.id)).map(x => x.provider + " / " + x.model).join(", "));
      if (kind === "guidance" || kind === "review") body += select("file", "file", files) + (kind === "guidance" ? note(t("guidance")) : "");
      else body += (files.length && p.root ? select("handoffFile", "file", [["", "—"], ...files]) + note(t("fileH")) : "") + note(t("api")) + (p.roles.length > 1 ? check("ensemble", t("ensemble"), false) : "");
    }
    modal(t("run"), body, async f => {
      const started = await call("start", {
        type: kind, role: r.id, confirm: true, ...Object.fromEntries(f),
        allowWrite: f.has("allowWrite"), criteria: f.getAll("criterion").filter(Boolean),
        restricted: f.has("restricted"), ensemble: f.has("ensemble"),
      });
      sheet.close();
      Object.assign(state, { tab: "live", runId: null, dock: "dock.comms", open: true, inspector: false, selected: null });
      await refresh();
      const ticket = data.scheduling?.jobs[0];
      if (started === ticket?.id && ticket.state === "waiting") {
        state.tab = "planned";
        render();
        projectSettings("sched");
      }
    }, "run", { size: "default" });
  }

  let viewport, graph;
  const onCanvas = () => state.view === "nav.canvas" && !!p;
  const liveNow = () => run && ["queued", "running"].includes(run.state);
  let display;
  const statusText = value => display && value ? display.t(value) : value;
  const request = (key, arg, point) => handle(() => action(key, arg, point))();

  const ui = createOrganizationUI({
    state, esc, t, L, b, ic, call, request, notify, modal, note, row,
    current: () => data, render, refresh, onCanvas, isLive, readOnly, chosen, plan, preview, showRun,
    openSettings: tabName => settingsCenter.show(tabName),
    isSettingsOpen: () => settingsCenter.isOpen(),
  });
  const planner = createPlannerPanel({
    sheet, t, b, esc, field, select, check, note, row, details, modal, call, refresh,
    showProject: id => action("project", id), current: () => data,
  });
  const shelf = createLibraryPanel({
    sheet, state, t, L, b, ic, esc, field, select, check, note, row, details, modal, notify,
    call, refresh, preview, current: () => data, roleEditor, render,
    openSettings: tabName => settingsCenter.show(tabName),
    showRun: async () => {
      sheet.close();
      Object.assign(state, { tab: "live", runId: null, dock: "dock.comms", open: true, inspector: false, selected: null });
      await refresh();
    },
  });
  const observer = createStudioObserver({
    sheet, state, current: () => data, t, b, esc, field, select, check, note, row, details,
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
    observer.mount();
    if ($("seek")) $("seek").onchange = e => { state.replayIndex = Number(e.target.value); render(); $("stream").scrollTop = 0; };
    if ($("history")) $("history").onchange = handle(e => showRun(e.target.value));
  }

  async function showRun(id) {
    Object.assign(state, {
      view: "nav.canvas", tab: "live", runId: id || null, selected: null, edge: null, linking: null, flyout: false,
      dock: id ? "dock.replay" : "dock.comms", open: true, query: null, replayIndex: null, inspector: true, pane: "overview",
    });
    await refresh();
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

  function diagram() {
    const rev = plan(), frame = isLive() && observer.frame();
    const nodes = roles().map(r => {
      const a = instance(r.id);
      const observed = a && (frame ? frame(a.id) : observer.node(a));
      return {
        id: r.id, name: r.name, duty: r.responsibility, task: a && !readOnly() ? observer.primary(a.id)?.name : null,
        layer: Number(r.layer[1]), driver: r.driver, provider: r.provider,
        title: observed?.title || t("obsIdle") + " · " + (r.responsibility || t("driver." + r.driver)),
        status: observed?.status,
        model: a?.pinnedModel?.model || r.model || (r.driver === "api" ? t("default") : r.provider),
        effort: a?.pinnedModel?.effort || r.effort,
        tools: a ? a.binding.tools.effective : templateView() ? r.tools || [] : data.effective[r.id] || [],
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
    const panel = state.inspector && chosen() ? inspector(edit) : "";
    const lanes = state.layout === "free" ? "" : [1, 2, 3].map(i => `<div class="lane" style="top:${(i - 1) * 230 - 42}px"><span>${esc(t("layer." + i))}</span></div>`).join("");
    return `<div id="cv" class="cv" data-layout="${state.layout}">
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
    ${ui.mission(edit, graph.nodes.length)}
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
      P: graph, CV: state, request, toast: notify, interaction: active => { drawing = active; },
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
            <span class="lyr">${esc(r.layer)}</span>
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

  function templates(isPage, classicOnly = false) {
    const body = (classicOnly ? "" : shelf.quick()) +
      (p.roles.length ? `<div style="margin-top:8px">${b("blueprint", t("templates"), "", "btn sm")}</div>` : "") +
      (data.blueprints.length ? `<div class="sc-group-h" style="margin-top:10px">${L("已保存蓝图", "Saved blueprints")}</div>` +
        data.blueprints.map(x => `<div class="slot-row" style="align-items:center"><div class="grow"><b>${esc(x.name)}</b><small>v${x.revision}</small></div>${b("load", t("useTemplate"), x.id, "btn sm")}</div>`).join("") : "");
    return body;
  }

  // ---- Section 6: Claude-style Canvas Member Inspector ----
  function ensureInspDraft(r) {
    if (!r) { inspDraft = null; return null; }
    if (inspDraft && inspDraft.roleId === r.id && inspDraft.version === p?.version) return inspDraft;
    inspDraft = {
      roleId: r.id,
      version: p?.version,
      dirty: false,
      adv: false,
      draft: structuredClone({
        ...r,
        driver: r.driver || "api",
        layer: r.layer || "L2",
        inherit: r.inherit ?? true,
        readOnly: r.readOnly ?? (r.driver === "api"),
        allow: [...(r.allow || [])],
        deny: [...(r.deny || [])],
        skills: [...(r.skills || [])],
        groups: [...(r.groups || [])],
        files: [...(r.files || [])],
        toolBudget: r.toolBudget ?? (r.driver === "api" ? 6 : 1),
      }),
    };
    return inspDraft;
  }

  function inspector(edit) {
    const r = chosen(), rev = plan();
    if (!r) return "";
    const actor = instance(r.id);
    const task = actor && observer.primary(actor.id);
    const session = actor && run.nativeSessions.find(x => x.agentId === actor.id && x.taskId === task?.taskId && !x.releasedAt);
    const effective = actor ? actor.binding.tools.effective : templateView() ? r.tools || [] : data.effective[r.id] || [];
    const active = run && ["queued", "running", "paused"].includes(run.state);
    const def = shelf.roles().find(x => x.id === (rev.sources?.[r.id]?.id || r.id));

    // ---- LIVE RUN INSPECTOR ----
    if (!edit) {
      let liveBody = "";
      let directGuide = "";
      if (actor) {
        const model = actor.pinnedModel?.model || r.model || t("default");
        const effort = actor.pinnedModel?.effort || r.effort || "";
        const metaLine = [
          L("实例", "Inst") + " " + actor.id.slice(0, 8),
          session?.sessionId ? L("会话", "Session") + " " + session.sessionId.slice(0, 12) : "",
          model + (effort ? " / " + effort : ""),
          task?.name || "",
        ].filter(Boolean).join(" · ");

        liveBody += `<div class="session-meta">${esc(metaLine)}</div>`;
        if (task?.nativeReason || task?.failure) {
          liveBody += `<p class="note warning">${esc(task.nativeReason || task.failure)}</p>`;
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
            liveBody += details(t("hybridTree"), br);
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
          <details class="fold" ${state.pane !== "guidance" ? "open" : ""}><summary>${L("运行与任务详情", "Execution & task details")}</summary>
            <div class="fold-body">${observer.inspect(actor)}
              ${(data.handoffs || []).filter(h => [h.source.agent, h.target?.agent].includes(actor.id)).map(h => details(t("transfer") + " · " + t("h." + h.state), h)).join("")}
            </div>
          </details>
        </div>`;
      } else {
        liveBody = `<p class="note">${esc(t("noRun"))}</p>`;
      }

      const stLabel = actor ? statusText(task?.state || actor.state) : L("未运行", "Idle");
      return `<div class="insp-h">
          ${cat.avatarHtml(r, 30)}
          <div class="insp-title grow truncate"><h3 class="truncate" title="${esc(r.name)}">${esc(r.name)}</h3>
            <small>${esc(r.layer)} · ${esc(stLabel)}</small></div>
          ${icon("insp", t("close"), "x")}
        </div>
        <div class="insp-b" id="ibody" data-target="${esc(r.id)}" data-pane="${state.pane}">${liveBody}</div>
        <div class="insp-f">
          ${actor ? b("obsTrace", L("筛选动态", "Timeline"), "@" + actor.id, "btn sm") : ""}
          <span class="grow"></span>
          ${b("tab", L("返回编辑", "Edit team"), "planned", "btn sm ghost")}
        </div>`;
    }

    // ---- EDIT MODE INSPECTOR (Claude single-column roleFields) ----
    const box = ensureInspDraft(r);
    const d = box.draft;
    const dProfiles = (data.profiles || []).filter(m => m.hasKey !== false);
    const activeProfile = dProfiles.find(m => m.profileId === d.profileId);
    const perms = cat.rolePermissions(d, data.capabilities || []);
    const allTools = (data.capabilities || []).filter(c => c.execution === "harness" && c.available);
    const driverChoice = d.driver === "api" ? "api" : `${d.driver || "programmable"}:${d.provider || "codex"}`;
    const drivers = [
      ["api", L("API 模型", "API"), "#8a5cf5"],
      ["programmable:codex", "Codex · " + L("可编程", "CLI"), "#10a37f"],
      ["programmable:antigravity", "Antigravity · " + L("可编程", "CLI"), "#4a7cf6"],
      ["native:codex", "Codex · " + L("原生", "Native"), "#10a37f"],
      ["native:antigravity", "Antigravity · " + L("原生", "Native"), "#4a7cf6"],
    ];

    const aiBindingHtml = d.driver === "api"
      ? `<div style="margin-top:8px;display:flex;flex-direction:column;gap:6px">
          <select class="inp" data-idraft="profileId">
            <option value="" ${!d.profileId ? "selected" : ""}>${esc(t("default"))}</option>
            ${dProfiles.map(m => `<option value="${esc(m.profileId)}" ${d.profileId === m.profileId ? "selected" : ""}>${esc(m.name + " · " + m.model)}</option>`).join("")}
          </select>
          ${!dProfiles.length ? `<p class="note warning">${L("尚未配置 API 模型。", "No API model configured.")} <button type="button" class="lnk" data-action="openSettings" data-arg="models">${L("前往配置", "Configure")}</button></p>` : ""}
        </div>`
      : `<div class="sc-form-grid" style="margin-top:8px">
          <div class="fld" style="margin:0"><label>${L("模型 ID", "Model ID")}</label><input class="inp" data-idraft="model" value="${esc(d.model || "")}" placeholder="${d.provider === "codex" ? "gpt-5.4" : "gemini-2.5-pro"}"></div>
          <div class="fld" style="margin:0"><label>${L("推理档位", "Effort")}</label><input class="inp" data-idraft="effort" value="${esc(d.effort || "")}" placeholder="medium / high"></div>
        </div>`;

    const effortAdvHtml = d.driver === "api" && activeProfile?.supportedEfforts?.length
      ? `<div class="row"><span>${L("推理强度", "Reasoning")}</span>
          <div class="seg s">
            <button type="button" class="${!d.effort ? "on" : ""}" data-action="inspEffort" data-arg="">${L("默认", "Auto")}</button>
            ${activeProfile.supportedEfforts.map(v => `<button type="button" class="${d.effort === v ? "on" : ""}" data-action="inspEffort" data-arg="${esc(v)}">${esc(v)}</button>`).join("")}
          </div></div>`
      : `<div class="row"><span>${L("推理强度", "Reasoning")}</span><em class="v">${esc(d.effort || (activeProfile ? L("模型未声明", "Not declared") : L("默认", "Default")))}</em></div>`;

    // Relationships (clearly separated!)
    const job = rev.design?.jobs?.find(j => j.role === r.id);
    const roleName = id => rev.roles.find(x => x.id === id)?.name || id;
    const commLinks = graph.edges.filter(e => e.kind === "comm" && (e.a === r.id || e.b === r.id));
    const delegations = (rev.design?.delegations || []).filter(e => e.from === r.id).map(e => roleName(e.to));

    // Single-role / specialized run buttons (preserved truthfully inside Advanced)
    const ready = (p.mode !== "automatic" || p.design) && !active && !["waiting", "paused", "unknown", "reserved", "running"].includes(data.scheduling?.jobs[0]?.state);
    const isApi = r.driver === "api";
    const program = (r.driver === "programmable" || (r.driver === "native" && r.provider === "codex" && r.model && r.readOnly)) && r.files.length && p.root;
    let runControls = row(
      isApi && effective.length && ready ? b("start", t("tools"), "integrity", "btn sm") : "",
      program && r.driver === "programmable" && r.provider === "codex" ? b("start", t("verifyH"), "review", "btn sm", "", ready ? "" : "disabled") : "",
      b("start", program ? (r.driver === "programmable" && r.provider === "codex" ? "Codex" : t("verifyH")) : isApi ? L("单角色运行 (API)", "Run API role") : t("unavailable"),
        isApi ? "api" : r.driver === "programmable" && r.provider === "codex" ? "guidance" : "review", "btn sm pri", "",
        ready && (program || (isApi && data.profiles.length)) ? "" : "disabled"),
      p.roles.length >= 2 || p.production ? b("start", t("hybrid"), "hybrid", "btn sm", "", ready ? "" : "disabled") : ""
    );
    if (program && r.sourceWrite) {
      const configured = p.resources?.takeover && p.resources.takeover !== "off" && p.resources.successors.some(id => id !== r.id);
      runControls += row(b("start", t("source"), "source", "btn sm", "", ready && configured ? "" : "disabled"), configured ? "" : b("resources", t("resources"), "", "btn sm ghost"));
    }
    if (program && r.proposePatch && r.files.some(file => file.endsWith(".sql"))) {
      const configured = p.resources?.takeover && p.resources.takeover !== "off" && p.resources.successors.some(id => id !== r.id);
      runControls += row(b("start", t("implement"), "implement", "btn sm", "", ready && configured ? "" : "disabled"), configured ? "" : b("resources", t("resources"), "", "btn sm ghost"));
    }

    const promptVal = d.card?.method ?? d.responsibility ?? "";
    const managedLimit = d.card?.managed ?? 0;
    const nativePolicy = d.driver === "api" ? "block" : (d.card?.native || "provider");
    const hasRunForMember = !!run?.instances?.some(a => a.binding?.key === r.id);

    return `<div class="insp-h">
        ${cat.avatarHtml(d, 30)}
        <input class="name-in" data-idraft="name" value="${esc(d.name)}" maxlength="90" aria-label="${L("角色名称", "Role name")}" spellcheck="false">
        ${hasRunForMember ? icon("member", L("成员对话", "Chat"), "chat").replace('data-action="member"', `data-action="member" data-arg="${esc(r.id)}"`) : ""}
        ${icon("remove", L("移除成员", "Remove"), "trash")}
        ${icon("insp", t("close"), "x")}
      </div>
      <div class="insp-scope">
        <span>${L("项目成员实例", "Project member instance")}</span>
        ${def ? `<div class="row" style="gap:6px"><span>${esc(def.name)} · v${rev.sources?.[r.id]?.version ?? def.version}</span>
          ${!p.production ? `<button type="button" class="lnk" data-action="update" data-arg="${esc(def.id)}">${L("同步库", "Sync")}</button>` : ""}</div>` : `<span>${L("仅属于当前项目", "Project-local")}</span>`}
      </div>
      <div class="insp-b" id="ibody" data-target="${esc(r.id)}" data-pane="edit">
        <div class="fld">
          <label>${L("使用的 AI", "AI & execution")}</label>
          <div class="pills">${drivers.map(([k, lbl, dot]) =>
            `<button type="button" class="pill ${driverChoice === k ? "on" : ""}" data-action="inspDriver" data-arg="${k}"><i class="d" style="background:${dot}"></i>${esc(lbl)}</button>`).join("")}
          </div>
          ${aiBindingHtml}
          ${r.card ? shelf.status(r.id) : ""}
        </div>

        <div class="fld">
          <label>${L("负责什么", "Responsibility")}</label>
          <textarea data-idraft="responsibility" rows="2" maxlength="300" placeholder="${L("描述该成员在团队中的职责", "Describe this member's role")}">${esc(d.responsibility || "")}</textarea>
        </div>

        <div class="fld">
          <label>Prompt <span class="tagx">${d.card ? L("角色合同", "Contract") : L("系统指令", "Instructions")}</span></label>
          <textarea data-idraft="method" rows="4" maxlength="420" placeholder="${L("系统指令与工作边界…", "System instructions and boundaries…")}">${esc(promptVal)}</textarea>
        </div>

        <div class="fld">
          <label>${L("允许它", "Allowed to")}</label>
          <div class="pills">${perms.map(pm =>
            `<button type="button" class="pill perm ${pm.on ? "on" : ""} ${pm.supported ? "" : "off-cap"}" data-action="inspPerm" data-arg="${pm.key}" title="${esc(pm.note)}">${ic(pm.icon, 13)}${esc(pm.label)}</button>`).join("")}
          </div>
          <p class="note">${esc(effective.length
            ? L("当前有效工具：", "Effective tools: ") + effective.map(id => cat.humanToolName(id, data.capabilities.find(c => c.id === id))).join("、")
            : d.driver === "api" ? L("纯文本/只读 API 角色（无额外工具授权）。", "Text-only / read-only API role.") : L("外部驱动能力受客户端沙箱约束。", "Bounded by external client sandbox."))}</p>
        </div>

        <div class="fld">
          <label>${L("所属层级", "Layer")}</label>
          <div class="pills">${["L1", "L2", "L3"].map(l =>
            `<button type="button" class="pill ${d.layer === l ? "on" : ""}" data-action="layer" data-arg="${l}">${esc(cat.layerLabel(l))} · ${l}</button>`).join("")}
          </div>
        </div>

        <button type="button" class="adv-t ${box.adv ? "open" : ""}" data-action="inspAdv">${ic("chevr", 13)}${L("高级配置与关系", "Advanced & relationships")}</button>
        ${box.adv ? `<div class="adv">
          ${effortAdvHtml}
          <div class="row"><span>${L("每次运行工具调用上限", "Tool calls cap")}</span>
            <input type="number" class="inp ps-num" data-idraft="toolBudget" min="0" max="100" value="${Number(d.toolBudget ?? 6)}"></div>
          <div class="row"><span>${L("托管子代理上限", "Managed subagents")}</span>
            <input type="number" class="inp ps-num" data-idraft="managed" min="0" max="12" value="${Number(managedLimit)}"></div>
          <div class="row"><span>${L("厂商内部子代理", "Vendor subagents")}</span>
            <select class="inp compact" data-idraft="native" ${d.driver === "api" ? "disabled" : ""}>
              <option value="block" ${nativePolicy === "block" ? "selected" : ""}>${esc(t("libBlock"))}</option>
              <option value="provider" ${nativePolicy === "provider" ? "selected" : ""}>${esc(t("libProvider"))}</option>
              <option value="allow" ${nativePolicy === "allow" ? "selected" : ""}>${esc(t("libAllow"))}</option>
            </select></div>

          ${d.driver === "api" ? `<div class="row col">
            <span>${L("精细工具授权", "Fine-grained tools")}</span>
            <label class="chk"><input type="checkbox" data-ichk="inherit" ${d.inherit !== false ? "checked" : ""}><span>${esc(t("inherit"))}</span></label>
            <label class="chk"><input type="checkbox" data-ichk="readOnly" ${d.readOnly !== false ? "checked" : ""}><span>${esc(t("strict"))}</span></label>
            <label class="chk"><input type="checkbox" data-ichk="skill" ${(d.skills || []).includes("integrity_review") ? "checked" : ""}><span>${esc(t("skill"))}</span></label>
            <label class="chk"><input type="checkbox" data-ichk="group" ${(d.groups || []).includes("integrity") ? "checked" : ""}><span>${esc(t("group"))}</span></label>
            ${allTools.length ? `<div class="pills" style="margin-top:4px">${allTools.map(tool => {
              const on = (d.allow || []).includes(tool.id);
              return `<button type="button" class="pill ${on ? "on" : ""}" data-action="inspTool" data-arg="${esc(tool.id)}">${esc(cat.humanToolName(tool.id, tool))}</button>`;
            }).join("")}</div>` : ""}
          </div>` : `<div class="row col">
            ${d.driver === "programmable" ? `<label class="chk"><input type="checkbox" data-ichk="sourceWrite" ${d.sourceWrite ? "checked" : ""}><span>${esc(t("sourceWrite"))}</span></label>
              <label class="chk"><input type="checkbox" data-ichk="proposePatch" ${d.proposePatch ? "checked" : ""}><span>${esc(t("proposePatch"))}</span></label>` : ""}
          </div>`}

          <div class="row col">
            <span>${esc(t("files"))}</span>
            <textarea class="inp" rows="2" data-idraft="files" placeholder="src/main.mjs">${esc((d.files || []).join("\n"))}</textarea>
          </div>

          <div class="row col">
            <div class="frow"><span>${L("组织关系与任务分工", "Relations & task")}</span>
              ${!readOnly() && p.mode === "manual" && !p.production ? b("obsWorkflow", L("编辑任务与关系", "Edit relations"), r.id, "btn sm") : ""}
            </div>
            ${job?.work ? `<small style="color:var(--ink-2)">${L("任务：", "Task: ")}${esc(job.work)}</small>` : ""}
            <div class="kv"><span>${L("托管上级", "Managed by")}</span><strong>${esc(job?.parent ? roleName(job.parent) : L("无（顶层）", "None"))}</strong></div>
            ${job?.after?.length ? `<div class="kv"><span>${L("前置依赖", "Depends on")}</span><strong>${esc(job.after.map(roleName).join("、"))}</strong></div>` : ""}
            ${delegations.length ? `<div class="kv"><span>${L("委派给", "Delegates to")}</span><strong>${esc(delegations.join("、"))}</strong></div>` : ""}
            ${commLinks.length ? `<div class="rel-list">${commLinks.map(e => {
              const out = e.a === r.id, otherId = out ? e.b : e.a;
              return `<div class="rel-chip"><span>${out ? "→" : "←"} ${esc(roleName(otherId))}</span>
                ${out ? `<button type="button" class="btn sm ghost" data-action="unlink" data-arg="${esc(otherId)}" style="height:22px;padding:0 6px">${L("断开", "Unlink")}</button>` : ""}</div>`;
            }).join("")}</div>` : ""}
          </div>

          <div class="row col">
            <span>${L("运行与完整配置", "Run & full editor")}</span>
            ${runControls}
            ${b("edit", L("打开完整表单编辑器", "Open full form editor"), "", "btn sm ghost")}
          </div>
        </div>` : `<div style="margin-top:4px">${!readOnly() && p.mode === "manual" && !p.production ? `<button type="button" class="btn sm ghost" data-action="obsWorkflow" data-arg="${esc(r.id)}" style="padding-left:0">${ic("link", 13)}${L("配置任务与组织关系", "Task & relationships")}</button>` : ""}</div>`}
      </div>
      ${box.dirty ? `<div class="insp-dirty"><span>${L("有未保存修改", "Unsaved changes")}</span>
        <div class="row" style="gap:6px"><button type="button" class="btn sm ghost" data-action="inspReset">${L("还原", "Reset")}</button>
        <button type="button" class="btn sm pri" data-action="inspSave">${L("预览并保存", "Preview & save")}</button></div></div>` : ""}
      <div class="insp-f">
        <button type="button" class="btn sm" data-action="publish">${ic("bookmark", 14)}${L("存为我的角色", "Save role")}</button>
        <button type="button" class="btn sm ghost" data-action="obsCopy" data-arg="${esc(r.id)}">${ic("copy", 14)}${L("复制", "Copy")}</button>
        <span class="grow"></span>
        <button type="button" class="btn sm ghost" data-action="connect">${ic("link", 14)}${L("连线", "Link")}</button>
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
    if (!state.open || state.inspector && chosen()) return "";
    let body = "", controlsHtml = "";
    if (run) {
      for (const task of run.tasks) {
        const g = task.program?.guidance;
        if (g) body += note(t("author") + " → " + g.agentId + " · " + g.sessionId + " · " + (task.program.providerTerminal ||
          (task.native?.runId ? t("started") : task.program.submittedAt ? t("submitted") : t("pendingSend")))) +
          `<div class="live-msg">${esc(g.message)}</div>`;
        if (task.program?.interventions?.length) body += pre(task.program.interventions);
      }
      for (const result of run.results) body += `<div class="live-msg">${esc(result.verification)} · ${esc(result.body)}</div>`;
      if (state.dock === "dock.replay") body = "";
      else body += details(t("details"), { usage: run.usage, budget: run.budget, resources: run.resourceLedger, tasks: run.tasks });

      const e = data.execution;
      if (e) {
        const fmt = resourceDisplay.format(data.scheduling, CO.lang);
        const auto = data.scheduling.jobs.find(j => j.runId === run.runId)?.execution?.auto;
        body = fmt.lifecycle({ ...e, auto }).map(note).join("") + body;
        const last = data.handoffs?.at(-1);
        const moving = last && !["succeeded", "failed", "cancelled"].includes(last.state);
        const rName = id => data.revision.roles.find(r => r.id === id)?.name || "…";
        for (const h of data.handoffs || []) {
          body = note(date(h.at) + " · " + rName(h.source.role) + " → " + rName(h.target?.role || h.requested) + " · " + t("h." + h.state) + " · " + (h.error || h.reason)) +
            note(t("remainingH") + " · " + h.remaining) + (h.basis?.reasons || []).filter(x => x.reason).map(x => note(rName(x.role) + " · " + x.reason)).join("") + details(t("packetH"), h) + body;
        }
        if (data.hybrid) body = note(t("hybridTree")) + fmt.branches(data.hybrid, data.revision.roles).map(note).join("") + details(t("details"), data.hybrid) + body;
        const writing = !!data.writes?.length;
        const between = writing && data.writes.length === 1 && data.writes[0].receipt?.state === "verified" && run.state === "running";
        for (const w of data.writes || []) {
          const count = w.receipt?.state === "verified" && w.receipt.verification?.passed;
          body = note(t("editLog") + " · " + w.stage + " · " + rName(w.role) + " / " + w.provider + " · " + (w.failure || (count ? t("testsPassed") + " " + count : t("pending")))) +
            (w.receipt?.changes || []).map(c => note(fmt.t("file." + c.kind) + " · " + (c.from ? c.from + " → " : "") + c.file)).join("") +
            (count && w.receipt.verification.build === "linked" ? note(t("buildOK")) : "") +
            details(w.receipt?.kind === "provider-workspace" ? t("sourceReceipt") : w.receipt?.file || t("details"), w) + body;
        }
        if (between) body = note(t("handoffNeeded")) + body;
        controlsHtml = help("hResume");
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
    if (run) {
      const archive = state.dock === "dock.replay";
      if (state.open) body = observer.feed(archive) + (archive
        ? details(t("obsSnapshot"), { tasks: run.tasks, artifacts: run.artifacts, results: run.results, usage: run.resourceLedger.runtime })
        : `<details class="fold"><summary>${esc(t("resources"))}</summary><div class="fold-body">${observer.usage(run.resourceLedger.runtime)}${details(t("budget"), { run: run.budget, project: readOnly() ? undefined : data.scheduling.spent, measurements: run.resourceLedger.providerMeasurements })}</div></details>` + body);
    }
    const tabs = ["dock.comms", "dock.replay"].map(k =>
      `<button type="button" class="${state.dock === k ? "on" : ""}" data-action="dock" data-arg="${k}" aria-selected="${state.dock === k}">${esc(t(k))}</button>`).join("");
    return `<section class="drawer runtime">
      <div class="dr-h"><b class="grow">${L("运行动态与通信", "Run activity & messages")}</b>${icon("toggle", t("close"), "x")}</div>
      <div class="dock-bar">
        <div class="seg s">${tabs}</div>
        ${options ? `<select id="history" class="inp compact" style="flex:1" aria-label="${esc(t("nav.runs"))}">${options}</select>` : ""}
      </div>
      <div class="dock-ctrl">
        <span class="badge ${run?.state === "running" ? "acc" : run?.state === "completed" ? "ok" : ""}">${esc(data.error || run?.failure || (data.waiting ? t("waiting") : statusText(run?.state)) || L("就绪", "Ready"))}</span>
        ${controlsHtml}
      </div>
      <div class="live-dock" id="stream">${body || note(t("dock.noEvents"))}</div>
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

  // ---- Inspector inline edit listeners ----
  document.addEventListener("input", e => {
    const k = e.target.dataset.idraft;
    if (!k || !inspDraft) return;
    const d = inspDraft.draft;
    if (k === "method") {
      if (!d.card) {
        const base = data.presets.find(x => x.id === "builtin-executor")?.card;
        if (base) d.card = { ...structuredClone(base), identity: d.name || "", description: (d.responsibility || "").slice(0, 200), method: e.target.value, native: d.driver === "api" ? "block" : "provider" };
      } else {
        d.card.method = e.target.value;
      }
    } else if (k === "toolBudget") d.toolBudget = Number(e.target.value);
    else if (k === "managed") {
      if (!d.card) {
        const base = data.presets.find(x => x.id === "builtin-executor")?.card;
        if (base) d.card = { ...structuredClone(base), identity: d.name || "", description: (d.responsibility || "").slice(0, 200), method: d.responsibility || base.method, native: d.driver === "api" ? "block" : "provider" };
      }
      if (d.card) d.card.managed = Number(e.target.value);
    } else if (k === "files") {
      d.files = e.target.value.trim().split(/\r?\n/).filter(Boolean);
    } else {
      d[k] = e.target.value;
    }
    if (!inspDraft.dirty) {
      inspDraft.dirty = true;
      const dirtyEl = document.querySelector(".insp-dirty");
      if (!dirtyEl) {
        const f = document.querySelector("#insp .insp-f");
        if (f) f.insertAdjacentHTML("beforebegin", `<div class="insp-dirty"><span>${L("有未保存修改", "Unsaved changes")}</span>
          <div class="row" style="gap:6px"><button type="button" class="btn sm ghost" data-action="inspReset">${L("还原", "Reset")}</button>
          <button type="button" class="btn sm pri" data-action="inspSave">${L("预览并保存", "Preview & save")}</button></div></div>`);
      }
    }
  });

  document.addEventListener("change", e => {
    if (!inspDraft) return;
    const d = inspDraft.draft;
    if (e.target.dataset.idraft === "profileId") {
      d.profileId = e.target.value || null;
      const prof = (data.profiles || []).find(m => m.profileId === d.profileId);
      d.model = prof?.model || "";
      if (prof && !prof.supportedEfforts?.includes(d.effort)) d.effort = "";
      inspDraft.dirty = true; render();
    } else if (e.target.dataset.idraft === "native") {
      if (!d.card) {
        const base = data.presets.find(x => x.id === "builtin-executor")?.card;
        if (base) d.card = { ...structuredClone(base), identity: d.name || "", description: (d.responsibility || "").slice(0, 200), method: d.responsibility || base.method };
      }
      if (d.card) d.card.native = e.target.value;
      inspDraft.dirty = true; render();
    } else if (e.target.dataset.ichk) {
      const ck = e.target.dataset.ichk;
      if (ck === "inherit") d.inherit = e.target.checked;
      else if (ck === "readOnly") d.readOnly = e.target.checked;
      else if (ck === "skill") d.skills = e.target.checked ? ["integrity_review"] : [];
      else if (ck === "group") d.groups = e.target.checked ? ["integrity"] : [];
      else if (ck === "sourceWrite") d.sourceWrite = e.target.checked;
      else if (ck === "proposePatch") d.proposePatch = e.target.checked;
      inspDraft.dirty = true; render();
    }
  });

  async function action(name, arg, point, triggerEl) {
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
      case "home": state.view = "nav.canvas"; shelf.resetDetail(); return refresh();
      case "page":
        if (arg === "tb.tools") return settingsCenter.show("tools");
        if (arg === "tb.models") return settingsCenter.show("models");
        shelf.resetDetail();
        state.view = arg === "nav.lab" ? "tb.templates" : arg;
        return render();
      case "psTab": return projectSettings(arg || "basic");
      case "psOpenModels": sheet.close(); return settingsCenter.show("models");
      case "planner": case "planConfig": case "planCancelWait": case "planReject": case "planEdit": return planner.action(name, arg);
      case "evShow": case "evPolicy": case "evNew": case "evAccept": case "evEdit": case "evReject":
      case "evPause": case "evResume": case "evReplay": case "evPlan": return evolutionAction(name, arg);
      case "planManual":
        if (p.mode === "manual") return sheet.close();
        return preview({ action: "project", mode: "manual", allowed: p.allowed, defaults: p.defaults, toolBudget: p.toolBudget, share: p.share });
      case "planTemplates": return modal(L("选择团队模板", "Pick a team template"), templates(true), null, "close", { size: "wide" });
      case "new":
        return modal(t("nav.newProj"),
          field("name", "name", ($("homeGoal")?.value.trim() || "").slice(0, 40), "required maxlength=90 autofocus") +
          select("mode", "project", ["automatic", "template", "manual"].map(k => [k, t("mode." + k)]), arg || "manual") +
          `<label class="fld-lbl">${esc(t("task"))}<textarea name="goal" rows="3" maxlength="600">${esc($("homeGoal")?.value || "")}</textarea></label>` +
          check("choose", t("folder"), false),
          async f => {
            const next = await call("create", { name: f.get("name"), mode: f.get("mode"), goal: f.get("goal"), choose: f.has("choose") });
            if (next) {
              state.homeGoal = ""; sheet.close(); await action("project", next.id);
              if (next.mode === "automatic") planner.configurePanel("automatic", next.goal);
              if (next.mode === "template") { state.view = "tb.templates"; render(); }
            }
          }, "create", { size: "default" });
      case "project":
        if (sheet.open) sheet.close();
        inspDraft = null;
        Object.assign(state, {
          search: "", archived: false, side: innerWidth >= 1060 && state.side, camera: null, pane: "overview",
          inspector: false, flyout: false, open: false, view: "nav.canvas", tab: "planned", runId: null,
          dock: "dock.comms", selected: null, linking: null,
        });
        return refresh(arg);
      case "tab":
        state.templateBase = arg === "template" && p.blueprint ? await call("template-base") : null;
        inspDraft = null;
        Object.assign(state, {
          tab: arg, replayIndex: null, query: null, selected: null, linking: null, runId: null,
          dock: "dock.comms", pane: "overview", inspector: true, flyout: false, camera: null, open: false,
        });
        return refresh();
      case "linkNodes": return preview({ action: "link", from: arg, to: point });
      case "record": if (sheet.open) sheet.close(); return showRun(arg);
      case "dock":
        if (arg === "dock.replay" && !isLive()) return showRun(data.history[0]?.id);
        Object.assign(state, { dock: arg, open: true, inspector: false, replayIndex: null }); break;
      case "toggle": state.open = !state.open || state.inspector; state.inspector = false; break;
      case "layout":
        if (arg === state.layout) return;
        saveLayout(); state.layout = arg; state.camera = null; render(); saveLayout(); return;
      case "arrange": viewport.arrange(); saveLayout(); return;
      case "zoom": return viewport.zoomBtn(Number(arg));
      case "fit": return viewport.fit(true);
      case "mini": return viewport.mini();
      case "legtoggle": return viewport.filter(arg);
      case "insp": state.inspector = !state.inspector; if (!state.inspector) inspDraft = null; break;
      case "pane": state.pane = arg; break;
      case "fly": state.flyout = !state.flyout; state.linking = null; break;
      case "clear": inspDraft = null; Object.assign(state, { selected: null, inspector: false, linking: null, flyout: false, open: false }); break;

      // Inspector inline actions
      case "inspAdv": if (inspDraft) { inspDraft.adv = !inspDraft.adv; render(); if (inspDraft.adv) document.querySelector("#insp .adv-t")?.scrollIntoView({ block: "nearest", behavior: "smooth" }); return; } break;
      case "inspReset": inspDraft = null; break;
      case "inspDriver": {
        if (!inspDraft) return;
        const d = inspDraft.draft;
        if (arg === "api") { d.driver = "api"; d.provider = null; d.readOnly = true; if (d.card) d.card.native = "block"; }
        else {
          const [drv, prov] = arg.split(":");
          d.driver = drv; d.provider = prov; d.profileId = null;
          d.readOnly = prov === "codex" && !!d.model;
          if (d.card && d.card.native === "block") d.card.native = "provider";
        }
        inspDraft.dirty = true; break;
      }
      case "inspEffort": if (inspDraft) { inspDraft.draft.effort = arg; inspDraft.dirty = true; } break;
      case "inspTool": {
        if (!inspDraft) return;
        const set = new Set(inspDraft.draft.allow || []);
        if (set.has(arg)) set.delete(arg); else set.add(arg);
        inspDraft.draft.allow = [...set];
        inspDraft.dirty = true; break;
      }
      case "inspPerm": {
        if (!inspDraft) return;
        const d = inspDraft.draft;
        const pm = cat.rolePermissions(d, data.capabilities || []).find(x => x.key === arg);
        if (pm && !pm.supported) { notify(pm.note); return; }
        if (arg === "edit") {
          if (d.driver === "api") d.readOnly = !(d.readOnly !== false);
          else if (d.driver === "programmable") d.sourceWrite = !d.sourceWrite;
        } else if (arg === "read") {
          if (d.driver === "api") d.inherit = !(d.inherit !== false);
        } else if (arg === "spend") {
          if (d.driver !== "api") { d.driver = "api"; d.provider = null; d.readOnly = true; if (d.card) d.card.native = "block"; }
          else { notify(L("API 角色使用项目 API 额度；如需使用订阅请切换上方执行方式。", "API roles use API quota; switch driver above to use a subscription.")); return; }
        }
        inspDraft.dirty = true; break;
      }
      case "inspSave": {
        if (!inspDraft) return;
        const d = inspDraft.draft;
        if (!String(d.name || "").trim()) { notify(L("请填写角色名称", "Enter a role name")); return; }
        const prof = (data.profiles || []).find(m => m.profileId === d.profileId);
        const value = {
          ...(d.card ? { card: d.card } : {}),
          id: d.id, name: d.name.trim(), responsibility: (d.responsibility || "").trim(),
          layer: d.layer, driver: d.driver, provider: d.driver === "api" ? null : d.provider,
          profileId: d.driver === "api" ? (d.profileId || null) : null,
          model: d.driver === "api" ? (prof?.model || "") : (d.model || ""),
          effort: d.effort || "",
          sourceWrite: Boolean(d.sourceWrite), proposePatch: Boolean(d.proposePatch),
          inherit: d.inherit !== false,
          readOnly: d.driver === "api" ? d.readOnly !== false : (d.provider === "codex" && !!d.model),
          allow: d.allow || [], deny: d.deny || [],
          skills: d.skills || [], groups: d.groups || [],
          toolBudget: Number(d.toolBudget ?? 0), files: d.files || [],
        };
        return preview({ action: "role", value });
      }

      case "message": return modal(t("dock.comms"), pre(run.messages.find(m => m.id === arg)), null, "close", { size: "default" });
      case "edge": {
        const edge = graph.edges.find(e => e.id === arg); if (!edge) return;
        const nName = id => graph.nodes.find(n => n.id === id)?.name || id;
        return modal(t("rel." + edge.kind),
          `<div class="sc-card"><b>${esc(nName(edge.a))} → ${esc(nName(edge.b))}</b><small style="color:var(--ink-2)">${esc(edge.kind === "comm" ? t("hGraph") : t("obsRelations"))}</small></div>` +
          (state.editable && p.mode === "manual" && !p.production ? b("obsWorkflow", t("obsWorkflow"), edge.kind === "own" ? edge.b : edge.a, "btn sm") : ""),
          state.editable && edge.kind === "comm" ? () => preview({ action: "link", from: edge.a, to: edge.b, remove: true }) : null, "remove", { size: "small" });
      }
      case "handoff": return transferDialog();
      case "cancelH": case "waitH":
        await call("cancel-handoff", { runId: run.runId, handoffId: arg, wait: name === "waitH" }); return refresh();
      case "location": return call("location", { runId: run.runId, session: arg });
      case "resources": await refresh(); return projectSettings("sched");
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
      case "settings": return projectSettings("basic");
      case "change": return modal(t("change"), note(t("changeHint")) + note(t("example")) + field("text", "change", "", "required autofocus"),
        f => preview({ action: "language", text: f.get("text") }), "preview", { size: "default" });
      case "add": return roleEditor();
      case "edit": return roleEditor(r);
      case "layer":
        if (!isLive() && !readOnly()) {
          if (inspDraft?.dirty) { inspDraft.draft.layer = arg; break; }
          if (r && r.layer !== arg) return preview({ action: "role", value: { ...r, layer: arg } });
        }
        return;
      case "driver": {
        if (isLive() || readOnly()) return;
        roleEditor(r);
        const drv = sheet.querySelector("[name=driver]");
        if (drv && drv.value !== arg) { drv.value = arg; drv.onchange(); }
        return;
      }
      case "remove": return preview({ action: "remove", id: r.id });
      case "connect": state.linking = state.linking ? null : r?.id || true; break;
      case "unlink": return preview({ action: "link", from: r.id, to: arg, remove: true });
      case "node":
        if (state.linking && state.linking !== true && state.linking !== arg) return preview({ action: "link", from: state.linking, to: arg });
        if (state.linking) state.linking = arg;
        state.open = false;
        if (state.selected !== arg) inspDraft = null;
        Object.assign(state, { selected: arg, inspector: true, pane: "overview", flyout: false }); break;
      case "blueprint":
        return modal(L("保存为团队模板", "Save as team template"),
          field("name", "name", p.name + " v" + p.version, "required autofocus") +
          check("portable", t("portablePlan"), false) +
          `<div style="padding-top:6px"><button type="button" class="lnk" data-action="libCapture" data-arg="template">${L("或者另存为模板库可编辑模板 →", "Or save as an editable Template Library item →")}</button></div>`,
          async f => {
            await call("blueprint", { name: f.get("name"), portable: f.has("portable") }); sheet.close(); await refresh();
            notify(L("团队蓝图已保存", "Team blueprint saved"));
          }, "templates", { size: "small", subtitle: L("之后可从「团队模板」随时复用该组织结构。", "Reuse this organization anytime from Team templates.") });
      case "load":
        return modal(t("fixedPlan"), field("goal", "task", p.goal || p.name, "required maxlength=600 autofocus"),
          f => preview({ action: "blueprint", source: arg, goal: f.get("goal") }), "preview", { size: "small" });
      case "publish": {
        const { files, origins, ...definition } = r;
        const expected = data.library.find(x => x.id === r.id)?.version || 0;
        return modal(L("保存到我的角色", "Save to My roles"),
          note(t("global")) + details(L("查看将保存的角色定义", "Review reusable role definition"), definition),
          async () => {
            await call("publish", { role: r.id, expected }); sheet.close(); await refresh();
            notify(L("已保存到全局角色库", "Saved to Role library"));
          }, "publish", { size: "small", subtitle: r.name });
      }
      case "pull": case "update":
        return preview({ action: "pull", source: arg || r.id, target: name === "update" ? r.id : undefined }, point);
      case "branchH": {
        const [taskId, version, role] = arg.split("|");
        return modal(t("transfer"), note(t("hybridHelp")) + note(plan().roles.find(x => x.id === role).name), async () => {
          await call("branch-handoff", { runId: run.runId, taskId, role, revision: Number(version), confirm: true });
          sheet.close(); await refresh();
        }, "transfer", { size: "small" });
      }
      case "start": return startDialog(arg);
      case "control": case "roleScope": case "branchScope": {
        const [act, id] = arg.split("|");
        const target = name === "roleScope" ? { agentId: id } : name === "branchScope" ? { taskId: id } : {};
        const apply = async () => { await call("control", { runId: run.runId, action: act, ...target }); if (sheet.open) sheet.close(); await refresh(); };
        return act === "resume" ? modal(t("resume"), note(t("continueHelp")), apply, "resume", { size: "small" }) : apply();
      }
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
    if (e.target.id === "goalIn2" && !e.target.readOnly && !e.isComposing && e.key === "Enter") return request("title");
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
    if (p && !state.runId && !document.hidden && !sheet.open && !drawing &&
      !document.querySelector("#popover>*,#goalIn2:focus,#projectSearch:focus,#libFind:focus,#guide:focus,#flyQ:focus,#history:focus,#seek:focus,[data-query]:focus,[data-idraft]:focus,[data-ld]:focus") &&
      (["planning", "discovering", "waiting"].includes(data.planner?.state) || data.busy ||
        data.handoffs?.some(h => !["succeeded", "failed", "manual", "cancelled"].includes(h.state)) ||
        data.scheduling?.jobs[0]?.state === "waiting" || ["queued", "running"].includes(run?.state)))
      await refresh(p.id, true);
  }), 1000);
})();
