"use strict";
// Organization Studio's Unified 3-Mode Staged Role Inspector (Create / Edit / Read-only helper).
// Core order: AI → Model → Discrete Reasoning Effort Slider → Role Name → Duty → Collapsible Prompt → 5 Permissions → Collapsed Advanced → Create/Save.
// All edits stay in a local frontend draft until explicit Create / Save commits atomically.
window.createMemberInspector = function ({ L, esc, ic, current, call, state, modal, note, request, notify, refresh, render }) {
  const choices = new Map();
  const loadingProviders = new Set();
  let advOpen = false;
  let promptOpen = false;
  let draft = null; // { mode: 'create'|'edit', roleId, baseVersion, source, revision, point, dirty, val, base }

  const EFFORT_SUFFIX_RE = /^(.+)-(minimal|low|medium|high|xhigh|max)$/;
  const EFFORT_LABELS = {
    minimal: () => L("极低", "Minimal"),
    low: () => L("低", "Low"),
    medium: () => L("中", "Medium"),
    high: () => L("高", "High"),
    xhigh: () => L("极高", "X-High"),
    max: () => L("最高", "Max"),
  };

  const effortLabel = lv => (EFFORT_LABELS[lv] ? EFFORT_LABELS[lv]() : lv || L("默认", "Default"));

  function parseBaseModel(provider, rawModel, rawEffort, list = []) {
    if (!rawModel) return { baseModel: "", effort: rawEffort || "" };
    for (const m of list) {
      if (m.model === rawModel) return { baseModel: m.model, effort: rawEffort || "" };
      if (m.effortModelMap) {
        const hit = Object.entries(m.effortModelMap).find(([, raw]) => raw === rawModel);
        if (hit) return { baseModel: m.model, effort: rawEffort || hit[0] };
      }
    }
    if (provider === "antigravity") {
      const m = EFFORT_SUFFIX_RE.exec(rawModel);
      if (m) return { baseModel: m[1], effort: rawEffort || m[2] };
    }
    return { baseModel: rawModel, effort: rawEffort || "" };
  }

  function renderEffortSlider({ levels, value, defaultEffort = "", attrRange, attrTickAction }) {
    if (!Array.isArray(levels) || levels.length < 2) return "";
    const effective = (value && levels.includes(value))
      ? value
      : (defaultEffort && levels.includes(defaultEffort) ? defaultEffort : levels[0]);
    const idx = Math.max(0, levels.indexOf(effective));
    const pct = levels.length > 1 ? (idx / (levels.length - 1)) * 100 : 0;
    const isDefault = !value && !!defaultEffort;
    return `<div class="fld effort-fld">
      <div class="effort-head">
        <label>${L("推理强度", "Reasoning effort")}</label>
        <span class="effort-val">${esc(effortLabel(effective))}${isDefault ? `<small> · ${L("默认", "Default")}</small>` : ""}</span>
      </div>
      <div class="effort-slider" style="--pct:${pct}%">
        <div class="effort-track"><i class="effort-fill"></i></div>
        <input type="range" class="effort-range" min="0" max="${levels.length - 1}" step="1" value="${idx}"
          ${attrRange} data-levels="${esc(levels.join(","))}" aria-label="${esc(L("推理强度", "Reasoning effort"))}">
        <div class="effort-ticks">${levels.map((lv, i) =>
          `<button type="button" class="effort-tick ${i === idx ? "on" : ""} ${i < idx ? "passed" : ""}" data-action="${attrTickAction}" data-arg="${esc(lv)}" aria-pressed="${i === idx}">
            <i class="tk-dot"></i><span>${esc(effortLabel(lv))}</span>
          </button>`
        ).join("")}</div>
      </div>
    </div>`;
  }

  const button = (action, arg, label, body, attrs = "") =>
    `<button type="button" class="icon-btn" data-action="${action}" data-arg="${esc(arg)}" aria-label="${esc(label)}" title="${esc(label)}" ${attrs}>${body}</button>`;

  const permissions = () => [
    ["read", "file", L("读取文件", "Read files")],
    ["write", "edit", L("编辑文件", "Edit files")],
    ["run", "terminal", L("运行命令", "Run commands")],
    ["net", "globe", L("联网", "Use internet")],
    ["spend", "bolt", L("动用 API 额度", "Spend API credit")],
  ];

  function providerHue(name = "") {
    const s = String(name).toLowerCase();
    if (s.includes("deepseek")) return "#4e6ef2";
    if (s.includes("anthropic") || s.includes("claude")) return "#d97757";
    if (s.includes("openai") || s.includes("gpt")) return "#10a37f";
    if (s.includes("gemini") || s.includes("google")) return "#4a7cf6";
    if (s.includes("kimi") || s.includes("moonshot")) return "#6366f1";
    return "#8a5cf5";
  }

  function aiVisualOf(r, actor, d = current()) {
    const profiles = d?.profiles || [];
    const run = d?.run;
    if (actor) {
      const driver = run?.specs?.find(s => s.id === actor.binding?.specId && s.version === actor.binding?.version)?.driver;
      const kind = driver?.kind || r.driver;
      const prov = driver?.provider || r.provider;
      const rawModel = actor.pinnedModel?.model || driver?.model || r.model || "";
      const parsed = parseBaseModel(prov, rawModel, actor.pinnedModel?.effort || driver?.effort || r.effort || "");
      const model = parsed.baseModel || L("默认模型", "Default model");
      const auto = d?.memberAccess?.[r.id]?.choice === "auto";
      if (kind === "api") {
        const prof = profiles.find(m => m.profileId === (actor.pinnedModel?.profileId || driver?.profileId || r.profileId));
        const src = prof?.name || "API";
        return { theme: "api", bound: true, auto, source: src, model, effort: parsed.effort, hue: providerHue(src) };
      }
      if (prov === "codex") return { theme: "codex", bound: true, auto, source: "Codex", model, effort: parsed.effort, hue: "#10a37f" };
      if (prov === "antigravity") return { theme: "agy", bound: true, auto, source: "Antigravity", model, effort: parsed.effort, hue: "#4a7cf6" };
      return { theme: "api", bound: true, auto, source: prov || "API", model, effort: parsed.effort, hue: "#8a5cf5" };
    }
    const access = d?.memberAccess?.[r.id];
    const choice = access?.choice || (r.driver === "api" ? (r.profileId ? "api" : "auto") : r.provider || "auto");
    if (choice === "auto") {
      return { theme: "auto-unbound", bound: false, auto: true, source: L("自动", "Auto"), model: L("待分配", "Pending"), effort: "", hue: "var(--ink-3)" };
    }
    if (choice === "codex") {
      const parsed = parseBaseModel("codex", r.model, r.effort, choices.get("codex") || []);
      return { theme: "codex", bound: true, auto: false, source: "Codex", model: parsed.baseModel || L("默认模型", "Default"), effort: parsed.effort, hue: "#10a37f" };
    }
    if (choice === "antigravity") {
      const parsed = parseBaseModel("antigravity", r.model, r.effort, choices.get("antigravity") || []);
      return { theme: "agy", bound: true, auto: false, source: "Antigravity", model: parsed.baseModel || L("默认模型", "Default"), effort: parsed.effort, hue: "#4a7cf6" };
    }
    const prof = profiles.find(m => m.profileId === r.profileId) || profiles.find(m => m.hasKey !== false);
    const src = prof?.name || "API";
    const mdl = r.model || prof?.model || L("未选择模型", "Select model");
    return { theme: "api", bound: !!prof, auto: false, source: src, model: mdl, effort: r.effort || "", hue: providerHue(src) };
  }

  async function ensureModels(provider, force = false) {
    if (!["codex", "antigravity"].includes(provider)) return;
    if (!force && choices.has(provider)) return;
    if (loadingProviders.has(provider)) return;
    loadingProviders.add(provider);
    try {
      const list = await call("member-models", { provider });
      if (Array.isArray(list)) choices.set(provider, list);
    } catch {
      if (!choices.has(provider)) choices.set(provider, []);
    } finally {
      loadingProviders.delete(provider);
      if (draft && draft.val.ai === provider) {
        const norm = parseBaseModel(provider, draft.val.model, draft.val.effort, choices.get(provider) || []);
        if (norm.baseModel && norm.baseModel !== draft.val.model) {
          draft.val.model = norm.baseModel;
          if (!draft.val.effort && norm.effort) draft.val.effort = norm.effort;
          if (draft.mode === "edit" && !draft.dirty) {
            draft.base.model = draft.val.model;
            draft.base.effort = draft.val.effort;
          }
        }
        redrawInspector();
      }
    }
  }

  function snapshotFromRole(r) {
    const d = current(), p = d.project;
    const access = d.memberAccess?.[r.id] || {};
    const ai = access.choice || (r.driver === "api" ? (r.profileId ? "api" : "auto") : r.provider || "auto");
    const job = p?.design?.jobs?.find(j => j.role === r.id);
    const reportsTo = p?.design?.delegations?.find(e => e.to === r.id)?.from || "";
    const parsed = ["codex", "antigravity"].includes(ai)
      ? parseBaseModel(ai, r.model || "", r.effort || "", choices.get(ai) || [])
      : { baseModel: ai === "api" ? (r.profileId || "") : "", effort: r.effort || "" };
    return {
      ai,
      model: parsed.baseModel,
      effort: parsed.effort,
      name: r.name || "",
      duty: r.responsibility || "",
      prompt: r.card?.method || r.responsibility || "",
      layer: r.layer || "L3",
      budget: access.budget || r.card?.calls || 6,
      sub: !!access.sub,
      reportsTo,
      perms: {
        read: access.read === "on",
        write: access.write === "on",
        run: access.run === "on",
        net: access.net === "on",
        spend: access.spend === "on",
      },
      _jobCalls: job?.calls || 1,
    };
  }

  function openCreate(roleTemplate = null, ctx = {}) {
    const r = roleTemplate;
    const ai = r?.roleDefaults?.ai || (r?.driver && r.driver !== "api" ? r.provider : r?.profileId ? "api" : "auto");
    const profiles = (current().profiles || []).filter(m => m.hasKey !== false);
    const defaultProfileId = current().project?.defaultProfile || profiles[0]?.profileId || "";
    const parsed = ["codex", "antigravity"].includes(ai)
      ? parseBaseModel(ai, r?.model || "", r?.effort || "", choices.get(ai) || [])
      : { baseModel: ai === "api" ? (r?.profileId || defaultProfileId) : "", effort: r?.effort || "" };
    const defaultSpend = r?.roleDefaults?.spend != null ? r.roleDefaults.spend === true : (ai === "api");
    const val = {
      ai,
      model: parsed.baseModel,
      effort: parsed.effort,
      name: r ? ((CO.lang === "zh" ? r.title || r.name : r.en || r.name) || r.name || "") : "",
      duty: r?.responsibility || "",
      prompt: r?.card?.method || r?.responsibility || "",
      layer: ctx?.layer || r?.layer || "L3",
      budget: r?.card?.calls || 6,
      sub: !!r?.card?.managed,
      reportsTo: "",
      perms: {
        read: !!r?.roleDefaults?.read,
        write: false,
        run: false,
        net: false,
        spend: defaultSpend,
      },
      _jobCalls: 1,
    };
    draft = {
      mode: "create",
      roleId: null,
      baseVersion: current().project?.version || 0,
      source: r?.id || null,
      revision: r?.version || null,
      point: ctx?.point || null,
      dirty: true,
      val,
      base: structuredClone(val),
    };
    advOpen = false;
    promptOpen = false;
    state.selected = null;
    state.inspector = true;
    state.flyout = false;
    state.open = false;
    render();
    if (["codex", "antigravity"].includes(ai)) void ensureModels(ai);
    if (!r) document.querySelector("#insp [data-draft=name]")?.focus();
  }

  function syncEditDraft(r) {
    const p = current().project;
    if (draft?.mode === "create") return;
    if (!r) { draft = null; return; }
    if (draft?.mode === "edit" && draft.roleId === r.id && draft.baseVersion === p?.version) return;
    const snap = snapshotFromRole(r);
    draft = {
      mode: "edit",
      roleId: r.id,
      baseVersion: p?.version || 0,
      source: null,
      revision: null,
      point: null,
      dirty: false,
      val: snap,
      base: structuredClone(snap),
    };
    promptOpen = false;
    if (["codex", "antigravity"].includes(snap.ai)) void ensureModels(snap.ai);
  }

  function computeDirty() {
    if (!draft) return false;
    if (draft.mode === "create") return true;
    const a = draft.val, b = draft.base;
    return a.ai !== b.ai || a.model !== b.model || a.effort !== b.effort ||
      a.name !== b.name || a.duty !== b.duty || a.prompt !== b.prompt ||
      a.layer !== b.layer || Number(a.budget) !== Number(b.budget) ||
      !!a.sub !== !!b.sub || a.reportsTo !== b.reportsTo ||
      Object.keys(a.perms).some(k => !!a.perms[k] !== !!b.perms[k]);
  }

  function isCreating() { return draft?.mode === "create"; }
  function isDirty() { return draft?.mode === "edit" && draft.dirty; }
  function clearDraft() { draft = null; }

  function guardDiscard(proceed) {
    if (isDirty()) {
      return modal(
        L("有未保存的角色修改", "Unsaved role changes"),
        note(L("当前角色的修改尚未保存，离开后将丢失这些改动。", "Your edits to this role have not been saved yet and will be discarded.")),
        () => {
          draft = null;
          document.getElementById("sheet")?.close();
          return proceed();
        },
        "remove",
        { size: "small" }
      );
    }
    if (isCreating()) draft = null;
    return proceed();
  }

  function resolveModelAndEfforts(v) {
    const d = current(), p = d.project;
    const profiles = (d.profiles || []).filter(m => m.hasKey !== false);
    if (v.ai === "api") {
      const selProf = profiles.find(m => m.profileId === v.model)
        || profiles.find(m => m.profileId === p?.defaultProfile)
        || profiles[0]
        || null;
      return {
        profiles,
        usable: [],
        levels: selProf?.supportedEfforts || [],
        defaultEffort: selProf?.defaultEffort || "",
      };
    }
    if (v.ai === "codex" || v.ai === "antigravity") {
      const raw = choices.get(v.ai) || [];
      const usable = raw.filter(m => !m.disabled && !m.exhausted && m.efforts?.length);
      const selSub = (v.model ? usable.find(m => m.model === v.model) : usable[0]) || usable[0] || null;
      return {
        profiles,
        usable,
        levels: selSub?.efforts || [],
        defaultEffort: selSub?.efforts?.[0] || "",
      };
    }
    return { profiles, usable: [], levels: [], defaultEffort: "" };
  }

  function renderModelField(v) {
    const d = current(), p = d.project;
    const profiles = (d.profiles || []).filter(m => m.hasKey !== false);
    if (v.ai === "auto") {
      return `<div class="fld"><label>${L("模型", "Model")}</label>
        <div class="model-auto-card unbound">${ic("spark", 14)}<div class="grow">
          <b>${L("自动分配", "Auto-assigned")}</b>
          <small>${L("订阅优先：符合条件的审阅优先使用本机订阅，其余按授权与项目预算匹配可用模型。", "Subscription first: eligible reviews prefer local subscriptions; other tasks match authorization and budget.")}</small>
        </div></div></div>`;
    }
    if (v.ai === "api") {
      if (!profiles.length) {
        return `<div class="fld"><label>${L("服务商与模型", "Provider & Model")}<button type="button" class="lnk" data-action="openSettings" data-arg="models">${L("去配置 API", "Configure API")}</button></label>
          <p class="note warning">${L("尚未连接任何 API 模型，请先在「设置 → 模型与 API」添加。", "No API models configured yet. Add one under Settings → Models & API.")}</p></div>`;
      }
      const defProf = profiles.find(m => m.profileId === p?.defaultProfile) || profiles[0];
      const byAcct = new Map();
      for (const m of profiles) {
        const grp = m.accountName || m.providerLabel || m.provider || m.name || "API";
        if (!byAcct.has(grp)) byAcct.set(grp, []);
        byAcct.get(grp).push(m);
      }
      const defLabel = L(`跟随项目默认（${defProf.name} · ${defProf.model}）`, `Project default (${defProf.name} · ${defProf.model})`);
      const groups = [...byAcct.entries()].map(([grp, list]) =>
        `<optgroup label="${esc(grp)}">${list.map(m =>
          `<option value="${esc(m.profileId)}" ${v.model === m.profileId ? "selected" : ""}>${esc(m.name)} · ${esc(m.model)}</option>`
        ).join("")}</optgroup>`
      ).join("");
      return `<div class="fld"><label>${L("模型", "Model")}<button type="button" class="lnk" data-action="openSettings" data-arg="models">${L("管理 API", "Manage APIs")}</button></label>
        <select class="inp model-sel" data-draft-select="model">
          <option value="" ${!v.model ? "selected" : ""}>${esc(defLabel)}</option>
          ${groups}
        </select></div>`;
    }
    const provLabel = v.ai === "codex" ? "Codex" : "Antigravity";
    const loading = loadingProviders.has(v.ai);
    const raw = choices.get(v.ai) || [];
    const usable = raw.filter(m => !m.disabled && !m.exhausted && m.efforts?.length);
    const defaultM = usable[0];
    const hasCustom = v.model && !usable.some(m => m.model === v.model);
    const defText = defaultM
      ? L(`跟随默认（${defaultM.model}）`, `Default (${defaultM.model})`)
      : loading ? L("正在读取可用模型…", "Discovering available models…") : L("跟随客户端默认模型", "Use client default model");
    return `<div class="fld"><label>${L("模型", "Model")}${defaultM?.remaining != null ? `<span class="tagx">${Math.round(defaultM.remaining)}% ${L("剩余额度", "quota left")}</span>` : ""}</label>
      <select class="inp model-sel" data-draft-select="model" ${loading && !usable.length ? "disabled" : ""}>
        <option value="" ${!v.model ? "selected" : ""}>${esc(defText)}</option>
        ${hasCustom ? `<option value="${esc(v.model)}" selected>${esc(provLabel + " · " + v.model)}</option>` : ""}
        ${usable.map(m => `<option value="${esc(m.model)}" ${v.model === m.model ? "selected" : ""}>${esc(provLabel)} · ${esc(m.model)}</option>`).join("")}
      </select>
      ${!loading && raw.length === 0 ? `<p class="note">${L(`未探测到 ${provLabel} 模型列表，可检查本机连接或稍后重试。`, `No ${provLabel} models discovered yet. Check local connections or retry.`)} <button type="button" class="lnk" data-action="retryModels" data-arg="${esc(v.ai)}">${L("重新检测", "Retry")}</button></p>` : ""}
    </div>`;
  }

  function effectiveCapState(v, key, r) {
    const d = current(), p = d.project;
    const access = r ? d.memberAccess?.[r.id] : null;
    if (key === "run" || key === "net") return "unsupported";
    if (key === "write") {
      if (v.ai === "codex" || v.ai === "antigravity") {
        if (access && access.write === "limited") return "limited";
        return "supported";
      }
      return "unsupported";
    }
    if (key === "spend") {
      if (!["auto", "api"].includes(v.ai)) return "unsupported";
      if (p?.resources?.apiCalls === 0 || (d.scheduling?.policy?.apiCalls === 0)) return "limited";
      return "supported";
    }
    if (key === "read") {
      if (access && access.read === "limited") return "limited";
      return "supported";
    }
    return "supported";
  }

  function renderFields(r) {
    const d = current(), p = d.project, v = draft.val;
    const locked = p?.production && !p.production.canvasDraft && !p.production.scope.includes("duties");
    const aiPills = [
      ["auto", L("自动", "Auto"), null],
      ["codex", "Codex", "#10a37f"],
      ["antigravity", "Antigravity", "#4a7cf6"],
      ["api", "API", "#8a5cf5"],
    ];

    const hints = [];
    const budgetZero = (d.scheduling?.policy?.apiCalls ?? p?.resources?.apiCalls ?? 0) === 0;
    if (v.ai === "api" && !v.perms.spend) {
      hints.push(L("已关闭「动用 API 额度」，此角色在启动前需开启或切换至本机订阅。", "“Spend API credit” is turned off — enable it or switch to a local subscription before launch."));
    }
    if (v.ai === "api" && budgetZero) {
      hints.push(`${L("当前项目 API 调用预算为 0，启动前需在项目设置中配置预算。", "Project API call budget is 0 — set a budget in Project settings before launch.")} <button type="button" class="lnk" data-action="settings">${L("项目设置", "Project settings")}</button>`);
    }
    const unsupSelected = permissions().filter(([k]) => v.perms[k] && effectiveCapState(v, k, r) === "unsupported").map(([, , lbl]) => lbl);
    if (unsupSelected.length) {
      hints.push(L(`已保留你的权限意图；当前执行环境暂不支持「${unsupSelected.join("、")}」，实际启动前将由权限治理核验。`, `Your permission choices are preserved; the current execution harness does not yet support ${unsupSelected.join(", ")} and will be verified at launch.`));
    }

    const { levels, defaultEffort } = resolveModelAndEfforts(v);
    const effortHtml = v.ai !== "auto"
      ? renderEffortSlider({ levels, value: v.effort, defaultEffort, attrRange: `data-draft-effort="1"`, attrTickAction: "draftEffort" })
      : "";

    const showLayer = state.layout !== "free" && (draft.mode === "create" || d.structureEditable);
    const job = r ? p?.design?.jobs?.find(j => j.role === r.id) : null;
    const canEditReport = draft.mode === "edit" && job && !job.parent && d.structureEditable;
    const fromSet = r ? new Set([job?.parent, ...(p?.design?.delegations || []).filter(e => e.to === r.id).map(e => e.from)]) : new Set();
    const reportNames = (p?.roles || []).filter(x => fromSet.has(x.id)).map(x => x.name);
    const promptPreview = (v.prompt || "").trim().replace(/\s+/g, " ");
    const budgetMax = Math.max(12, Number(v.budget) || 6);

    return `
      <div class="fld"><label>${L("使用的 AI", "AI")}</label><div class="pills">
        ${aiPills.map(([id, label, hue]) => `<button type="button" class="pill ai-pick ${v.ai === id ? "on" : ""}" data-action="draftAI" data-arg="${id}" aria-pressed="${v.ai === id}">${id === "auto" ? ic("spark", 13) : id === "api" ? ic("key", 12) : `<i class="d" style="background:${hue}"></i>`}${label}</button>`).join("")}
      </div></div>
      ${renderModelField(v)}
      ${effortHtml}
      <div class="fld"><label>${L("角色名称", "Role name")}</label><input class="inp" data-draft="name" value="${esc(v.name)}" maxlength="90" placeholder="${L("例如：前端工程师、独立审计员", "e.g. Frontend Engineer, Auditor")}" spellcheck="false" ${locked ? "readonly" : ""}></div>
      <div class="fld"><label>${L("角色职责", "Responsibility")}</label><textarea data-draft="duty" rows="2" maxlength="300" placeholder="${L("一句话说明这位成员负责什么", "Describe what this member is responsible for")}" ${locked ? "readonly" : ""}>${esc(v.duty)}</textarea></div>
      <div class="fld">
        <details class="prompt-fold" data-prompt-fold="1" ${promptOpen ? "open" : ""}>
          <summary><span class="pf-title">${ic("chevr", 12)}<b>Prompt</b></span><small class="pf-prev">${esc(promptPreview ? promptPreview.slice(0, 42) + (promptPreview.length > 42 ? "…" : "") : L("点击展开编辑完整指令", "Expand to edit full prompt"))}</small></summary>
          <div class="pf-body"><textarea data-draft="prompt" rows="5" maxlength="420" placeholder="${L("输入工作指令、产出规范与注意事项…", "Work instructions, output format and guardrails…")}" ${locked ? "readonly" : ""}>${esc(v.prompt)}</textarea></div>
        </details>
      </div>
      <div class="fld"><label>${L("允许它", "Allowed to")}</label><div class="pills">${permissions().map(([k, glyph, lbl]) => {
        const cap = effectiveCapState(v, k, r);
        const on = !!v.perms[k];
        const conflict = on && cap === "unsupported";
        const limited = cap === "limited";
        return `<button type="button" class="pill perm ${on ? "on" : ""} ${conflict ? "perm-unsup" : cap === "unsupported" ? "perm-cap-na" : ""}" data-action="draftPerm" data-arg="${k}" data-state="${on ? "on" : limited ? "limited" : cap === "unsupported" ? "unsupported" : "off"}" aria-pressed="${on}">${ic(glyph, 13)}${lbl}${conflict ? `<em class="perm-na">${L("暂不支持", "N/A")}</em>` : limited ? ic("lock", 12) : ""}</button>`;
      }).join("")}</div>
      ${hints.length ? `<div class="perm-hints">${hints.map(h => `<p class="perm-hint">${ic("alert", 12)}<span>${h}</span></p>`).join("")}</div>` : ""}</div>
      <button type="button" class="adv-t ${advOpen ? "open" : ""}" data-action="draftAdv" aria-expanded="${advOpen}">${ic("chevr", 13)}${L("高级设置", "Advanced")}</button>
      ${advOpen ? `<div class="adv">
        <div class="row"><span>${L("允许创建子代理", "May spawn subagents")}</span><button type="button" class="switch ${v.sub ? "on" : ""}" data-action="draftSub" role="switch" aria-checked="${!!v.sub}" ${r && p?.design?.jobs?.some(j => j.parent === r.id) ? "disabled" : ""}><i></i></button></div>
        <div class="row"><span>${L("角色预算上限", "Role call budget")}</span><select class="sel" data-draft-select="budget">${Array.from({ length: budgetMax }, (_, i) => i + 1).filter(n => n >= (v._jobCalls || 1)).map(n => `<option value="${n}" ${Number(v.budget) === n ? "selected" : ""}>${n}${L(" 次调用", " calls")}</option>`).join("")}</select></div>
        ${draft.mode === "edit" ? `<div class="row"><span>${L("汇报对象", "Reports to")}</span>${canEditReport
          ? `<select class="sel" data-draft-select="reportsTo"><option value="" ${!v.reportsTo ? "selected" : ""}>${L("未指定", "Unassigned")}</option>${(p?.roles || []).filter(x => x.id !== r.id).map(x => `<option value="${esc(x.id)}" ${v.reportsTo === x.id ? "selected" : ""}>${esc(x.name)}</option>`).join("")}</select>`
          : `<em class="v">${esc(reportNames.join("、") || L("未指定", "Unassigned"))}</em>`}</div>` : ""}
        ${showLayer ? `<div class="row"><span>${L("所属层级", "Layer")}</span><div class="seg s">${[["L1", L("决策层", "L1")], ["L2", L("协作层", "L2")], ["L3", L("执行层", "L3")]].map(([lv, lb]) => `<button type="button" class="${v.layer === lv ? "on" : ""}" data-action="draftLayer" data-arg="${lv}">${lb}</button>`).join("")}</div></div>` : ""}
      </div>` : ""}`;
  }

  function inspector(r) {
    if (draft?.mode === "create") {
      const v = draft.val;
      return `<div class="insp-h">${OrgCatalog.avatarHtml({ name: v.name || L("新", "N") }, 30)}
        <div class="grow"><b>${L("新建角色", "Create role")}</b>
          <small class="insp-mode-sub">${L("配置完成后点击下方按钮加入画布", "Configure below, then add to canvas")}</small></div>
        ${button("cancelDraft", "", L("取消", "Cancel"), ic("x", 15))}</div>
        <div class="insp-b" id="ibody" data-target="create">${renderFields(null)}</div>
        <div class="insp-f"><button type="button" class="btn" data-action="cancelDraft">${L("取消", "Cancel")}</button>
        <button type="button" class="btn pri grow" data-action="commitCreate">${ic("plus", 14)}${L("创建角色", "Create role")}</button></div>`;
    }
    if (!r) return "";
    syncEditDraft(r);
    const v = draft.val;
    const fixed = !current().structureEditable;
    const foot = draft.dirty
      ? `<button type="button" class="btn" data-action="resetDraft">${L("放弃修改", "Discard")}</button>
         <button type="button" class="btn pri grow" data-action="commitEdit">${ic("check", 14)}${L("保存修改", "Save changes")}</button>`
      : `<button type="button" class="btn" data-action="saveMember">${ic("bookmark", 14)}${L("存为我的角色", "Save as my role")}</button>
         <button type="button" class="btn ghost" data-action="duplicateMember" ${fixed ? "disabled" : ""}>${ic("copy", 14)}${L("复制", "Duplicate")}</button>
         <button type="button" class="btn pri" data-action="commitEdit" disabled>${L("已保存", "Saved")}</button>`;
    return `<div class="insp-h">${OrgCatalog.avatarHtml(r, 30)}
      <div class="grow"><b>${esc(v.name || r.name)}</b>
        <small class="insp-mode-sub">${draft.dirty ? `<span class="dirty-dot"></span>${L("有未保存修改", "Unsaved changes")}` : L("编辑角色", "Edit role")}</small></div>
      ${button("member", r.id, L("对话", "Chat"), ic("chat", 16))}
      ${button("remove", r.id, L("移除", "Remove"), ic("trash", 15), fixed ? "disabled" : "")}
      ${button("insp", "", L("关闭", "Close"), ic("x", 15))}</div>
      <div class="insp-b" id="ibody" data-target="${esc(r.id)}">${renderFields(r)}</div>
      <div class="insp-f">${foot}</div>`;
  }

  function redrawInspector() {
    const body = document.getElementById("ibody");
    if (!body || !draft) return;
    const scroll = body.scrollTop;
    const r = draft.mode === "edit" ? current().project?.roles?.find(x => x.id === draft.roleId) : null;
    const aside = body.closest(".insp");
    if (!aside) return;
    aside.innerHTML = inspector(r);
    const nextBody = document.getElementById("ibody");
    if (nextBody) nextBody.scrollTop = scroll;
  }

  // Serialized IPC queue for atomic writes (goal, layer drag, create, atomic batch edit)
  let tail = Promise.resolve(), latest = tail, pending = 0;
  function save(field, value, extra = {}, point) {
    const { project: p } = current(), role = state.selected;
    const id = p.id;
    pending++;
    const job = tail.then(async () => {
      if (current().project?.id !== id || current().project.version !== p.version) throw Error("VERSION_CONFLICT");
      const result = await call("member-change", { field, value, role, ...extra, id, version: p.version });
      if (!result) return null;
      if (current().project?.id === id) {
        if (current().project.version > result.version) throw Error("VERSION_CONFLICT");
        p.version = current().project.version = result.version;
        if (field === "goal" && state.goalDraft === value) state.goalDraft = null;
        if (field === "add") {
          state.tab = "planned"; state.open = false; state.dock = "dock.comms"; state.linking = null;
          state.view = "nav.canvas"; state.inspector = true; state.flyout = false;
          state.selected = result.roles.at(-1).id;
          if (point) state.positions.set(id + ":" + state.selected, point);
          draft = null;
        }
      }
      return result;
    }).finally(async () => {
      try {
        if (pending === 1 && current().project?.id === id) await refresh(id);
      } finally { pending--; }
    });
    latest = job;
    tail = job.catch(() => {});
    return job;
  }

  async function commitCreate() {
    if (draft?.mode !== "create") return;
    const v = draft.val;
    if (!v.name.trim()) {
      document.querySelector("#insp [data-draft=name]")?.focus();
      return notify(L("请先填写角色名称", "Please enter a role name"));
    }
    const def = {
      name: v.name.trim(),
      duty: v.duty.trim(),
      prompt: v.prompt.trim() || v.duty.trim(),
      ai: v.ai,
      model: v.model || "",
      effort: v.effort || "",
      budget: Number(v.budget) || 6,
      sub: !!v.sub,
      read: !!v.perms.read,
      spend: ["auto", "api"].includes(v.ai) ? !!v.perms.spend : null,
    };
    // Atomic single-commit creation; no extra per-item permission popups.
    const res = await save("add", null, {
      definition: def,
      source: draft.source || undefined,
      revision: draft.revision || undefined,
      layer: state.layout === "free" ? undefined : v.layer,
      confirm: true,
    }, draft.point);
    if (res) notify(L("已创建角色并加入画布", "Role created and added to canvas"));
  }

  async function commitEdit() {
    if (draft?.mode !== "edit" || !draft.dirty) return;
    const v = draft.val, b = draft.base;
    if (!v.name.trim()) {
      document.querySelector("#insp [data-draft=name]")?.focus();
      return notify(L("角色名称不能为空", "Role name cannot be empty"));
    }
    const patches = [];
    if (v.name.trim() !== b.name) patches.push({ field: "name", value: v.name.trim() });
    if (v.duty.trim() !== b.duty) patches.push({ field: "duty", value: v.duty.trim() });
    if (v.prompt.trim() !== b.prompt) patches.push({ field: "prompt", value: v.prompt.trim() });
    if (v.layer !== b.layer && state.layout !== "free") patches.push({ field: "layer", value: v.layer });
    if (v.ai !== b.ai) {
      patches.push({ field: "ai", value: v.ai, model: v.model || null, effort: v.effort || null });
    } else {
      if (v.model !== b.model && v.ai !== "auto") patches.push({ field: "model", value: v.model, effort: v.effort || null });
      else if (v.effort !== b.effort && v.ai !== "auto") patches.push({ field: "effort", value: v.effort });
    }
    if (Number(v.budget) !== Number(b.budget)) patches.push({ field: "budget", value: Number(v.budget) });
    if (!!v.sub !== !!b.sub) patches.push({ field: "sub", value: !!v.sub });
    if (v.reportsTo !== b.reportsTo) patches.push({ field: "reportsTo", value: v.reportsTo });

    for (const [k] of permissions()) {
      if (!!v.perms[k] !== !!b.perms[k]) {
        const cap = effectiveCapState(v, k, current().project?.roles?.find(x => x.id === draft.roleId));
        if (cap === "unsupported" || cap === "limited") {
          if (v.perms[k]) return notify(L("当前执行环境或项目限制暂不支持开启该权限", "Current harness or project policy does not support enabling this permission"));
          continue;
        }
        patches.push({ field: "permission", permission: k, value: !!v.perms[k], confirm: true });
      }
    }
    if (!patches.length) { draft.dirty = false; redrawInspector(); return; }

    // Atomic single-commit save; no extra per-item permission or budget popups.
    const res = await save("batch", null, { role: draft.roleId, patches });
    if (res) {
      draft = null;
      notify(L("角色修改已保存", "Role changes saved"));
    }
  }

  async function act(name, arg) {
    switch (name) {
      case "draftAI": {
        if (!draft || draft.val.ai === arg) return;
        draft.val.ai = arg;
        draft.val.effort = "";
        if (arg === "auto") {
          draft.val.model = "";
        } else if (arg === "api") {
          const profs = (current().profiles || []).filter(m => m.hasKey !== false);
          draft.val.model = current().project?.defaultProfile || profs[0]?.profileId || "";
          // Explicitly choosing API defaults Spend API credit to ON (user can still turn it off).
          // Never alters project budget or any other permission.
          draft.val.perms.spend = true;
        } else {
          draft.val.model = "";
          void ensureModels(arg);
        }
        draft.dirty = computeDirty();
        redrawInspector();
        return;
      }
      case "draftEffort": {
        if (!draft || draft.val.ai === "auto") return;
        draft.val.effort = arg;
        draft.dirty = computeDirty();
        redrawInspector();
        return;
      }
      case "retryModels":
        return ensureModels(arg, true);
      case "draftPerm": {
        if (!draft) return;
        draft.val.perms[arg] = !draft.val.perms[arg];
        draft.dirty = computeDirty();
        redrawInspector();
        return;
      }
      case "draftAdv":
        advOpen = !advOpen;
        redrawInspector();
        return;
      case "draftLayer":
        if (!draft) return;
        draft.val.layer = arg;
        draft.dirty = computeDirty();
        redrawInspector();
        return;
      case "draftSub":
        if (!draft) return;
        draft.val.sub = !draft.val.sub;
        draft.dirty = computeDirty();
        redrawInspector();
        return;
      case "resetDraft":
        if (draft?.mode === "edit") {
          draft.val = structuredClone(draft.base);
          draft.dirty = false;
          redrawInspector();
          notify(L("已放弃未保存修改", "Changes discarded"));
        }
        return;
      case "cancelDraft":
        draft = null;
        state.inspector = false;
        render();
        return;
      case "commitCreate":
        return commitCreate();
      case "commitEdit":
        return commitEdit();
    }
  }

  document.addEventListener("toggle", event => {
    const el = event.target;
    if (el?.matches?.("#insp details[data-prompt-fold]")) promptOpen = el.open;
  }, true);

  let goalTimer;
  document.addEventListener("input", event => {
    const el = event.target;
    if (el.id === "goalIn2" && !el.readOnly && current().project?.lifecycle === "draft") {
      clearTimeout(goalTimer);
      if (!event.isComposing) goalTimer = setTimeout(() => {
        if (el.isConnected && document.activeElement === el) el.dispatchEvent(new Event("change", { bubbles: true }));
      }, 500);
      return;
    }
    if (!draft || !el.closest("#insp")) return;
    if (el.dataset.draftEffort) {
      const levels = (el.dataset.levels || "").split(",").filter(Boolean);
      const next = levels[Number(el.value)] || "";
      if (next && draft.val.effort !== next) {
        draft.val.effort = next;
        draft.dirty = computeDirty();
        redrawInspector();
      }
      return;
    }
    const k = el.dataset.draft;
    if (!k) return;
    draft.val[k] = el.value;
    const wasDirty = draft.dirty;
    draft.dirty = computeDirty();
    const hdr = document.querySelector("#insp .insp-h b");
    if (k === "name" && hdr && draft.mode === "edit") hdr.textContent = el.value || L("未命名角色", "Untitled role");
    if (k === "prompt") {
      const prev = document.querySelector("#insp .pf-prev");
      const clean = el.value.trim().replace(/\s+/g, " ");
      if (prev) prev.textContent = clean ? clean.slice(0, 42) + (clean.length > 42 ? "…" : "") : L("点击展开编辑完整指令", "Expand to edit full prompt");
    }
    if (wasDirty !== draft.dirty) {
      const sub = document.querySelector("#insp .insp-mode-sub");
      if (sub && draft.mode === "edit") {
        sub.innerHTML = draft.dirty ? `<span class="dirty-dot"></span>${L("有未保存修改", "Unsaved changes")}` : L("编辑角色", "Edit role");
      }
      const foot = document.querySelector("#insp .insp-f");
      if (foot && draft.mode === "edit") {
        const fixed = !current().structureEditable;
        foot.innerHTML = draft.dirty
          ? `<button type="button" class="btn" data-action="resetDraft">${L("放弃修改", "Discard")}</button>
             <button type="button" class="btn pri grow" data-action="commitEdit">${ic("check", 14)}${L("保存修改", "Save changes")}</button>`
          : `<button type="button" class="btn" data-action="saveMember">${ic("bookmark", 14)}${L("存为我的角色", "Save as my role")}</button>
             <button type="button" class="btn ghost" data-action="duplicateMember" ${fixed ? "disabled" : ""}>${ic("copy", 14)}${L("复制", "Duplicate")}</button>
             <button type="button" class="btn pri" data-action="commitEdit" disabled>${L("已保存", "Saved")}</button>`;
      }
    }
  });

  document.addEventListener("change", event => {
    const el = event.target;
    if (!state.editable) return;
    if (el.id === "goalIn2" && !el.readOnly) {
      const value = el.value.trim();
      clearTimeout(goalTimer);
      if ((value || current().project.lifecycle === "draft") && value !== (current().project.goal || "")) {
        save("goal", value).catch(err => {
          state.goalDraft = null;
          render();
          notify(err.message);
        });
      }
      return;
    }
    if (!draft || !el.closest("#insp")) return;
    const k = el.dataset.draftSelect;
    if (!k) return;
    draft.val[k] = k === "budget" ? Number(el.value) : el.value;
    if (k === "model") draft.val.effort = "";
    draft.dirty = computeDirty();
    redrawInspector();
  });

  const defaultPills = a => permissions().map(([key, glyph, label]) => {
    const status = a[key], on = status === "on", disabled = !["on", "off"].includes(status);
    return `<button type="button" class="pill perm ${on ? "on" : ""}" data-action="libPermission" data-arg="${key}" data-state="${status}" aria-pressed="${on}" ${disabled ? "disabled" : ""}>${ic(glyph, 13)}${label}</button>`;
  }).join("");

  return {
    inspector,
    defaultPills,
    renderEffortSlider,
    effortLabel,
    parseBaseModel,
    act,
    save,
    openCreate,
    isCreating,
    isDirty,
    clearDraft,
    guardDiscard,
    aiVisualOf,
    wait: () => latest,
    busy: () => pending > 0,
  };
};
