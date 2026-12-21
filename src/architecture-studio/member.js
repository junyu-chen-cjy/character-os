"use strict";
// Organization Studio's 3-mode Staged Role Inspector (Create / Edit / Read-only helper).
// All edits stay in a local frontend draft until explicit Create / Save commits atomically.
// Switching AI NEVER silently alters user permission intent; unsupported capabilities show inline hints.
window.createMemberInspector = function ({ L, esc, ic, current, call, state, modal, note, request, notify, refresh, render }) {
  const choices = new Map();
  const loadingProviders = new Set();
  let advOpen = false;
  let draft = null; // { mode: 'create'|'edit', roleId, baseVersion, source, revision, point, dirty, val, base }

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
      const model = actor.pinnedModel?.model || driver?.model || r.model || L("默认模型", "Default model");
      const auto = d?.memberAccess?.[r.id]?.choice === "auto";
      if (kind === "api") {
        const prof = profiles.find(m => m.profileId === (actor.pinnedModel?.profileId || driver?.profileId || r.profileId));
        const src = prof?.name || "API";
        return { theme: "api", bound: true, auto, source: src, model, hue: providerHue(src) };
      }
      if (prov === "codex") return { theme: "codex", bound: true, auto, source: "Codex", model, hue: "#10a37f" };
      if (prov === "antigravity") return { theme: "agy", bound: true, auto, source: "Antigravity", model, hue: "#4a7cf6" };
      return { theme: "api", bound: true, auto, source: prov || "API", model, hue: "#8a5cf5" };
    }
    const access = d?.memberAccess?.[r.id];
    const choice = access?.choice || (r.driver === "api" ? (r.profileId ? "api" : "auto") : r.provider || "auto");
    if (choice === "auto") {
      return { theme: "auto-unbound", bound: false, auto: true, source: L("自动", "Auto"), model: L("待分配", "Pending"), hue: "var(--ink-3)" };
    }
    if (choice === "codex") {
      return { theme: "codex", bound: true, auto: false, source: "Codex", model: r.model || L("默认模型", "Default"), hue: "#10a37f" };
    }
    if (choice === "antigravity") {
      return { theme: "agy", bound: true, auto: false, source: "Antigravity", model: r.model || L("默认模型", "Default"), hue: "#4a7cf6" };
    }
    const prof = profiles.find(m => m.profileId === r.profileId) || profiles.find(m => m.hasKey !== false);
    const src = prof?.name || "API";
    const mdl = r.model || prof?.model || L("未选择模型", "Select model");
    return { theme: "api", bound: !!prof, auto: false, source: src, model: mdl, hue: providerHue(src) };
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
      if (draft && draft.val.ai === provider) redrawInspector();
    }
  }

  function snapshotFromRole(r) {
    const d = current(), p = d.project;
    const access = d.memberAccess?.[r.id] || {};
    const ai = access.choice || (r.driver === "api" ? (r.profileId ? "api" : "auto") : r.provider || "auto");
    const job = p?.design?.jobs?.find(j => j.role === r.id);
    const reportsTo = p?.design?.delegations?.find(e => e.to === r.id)?.from || "";
    return {
      ai,
      model: ai === "api" ? (r.profileId || "") : (r.model || ""),
      effort: r.effort || "",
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
    const model = ai === "api" ? (r?.profileId || defaultProfileId) : (r?.model || "");
    const val = {
      ai,
      model,
      effort: r?.effort || "",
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
        spend: r?.roleDefaults?.spend === true,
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

  function renderModelField(v, r) {
    const d = current(), p = d.project;
    const profiles = (d.profiles || []).filter(m => m.hasKey !== false);
    if (v.ai === "auto") {
      return `<div class="fld"><label>${L("模型", "Model")}</label>
        <div class="model-auto-card unbound">${ic("spark", 14)}<div class="grow">
          <b>${L("待分配 · 启动前自动匹配", "Pending · Auto-matched at launch")}</b>
          <small>${L("订阅优先：符合条件的单文件审阅优先用本机订阅，其余按授权与项目预算选择可用模型。", "Subscription first: eligible reviews prefer local subscriptions; other tasks follow authorization and budget.")}</small>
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
        const grp = m.accountName || m.providerLabel || m.name || "API";
        if (!byAcct.has(grp)) byAcct.set(grp, []);
        byAcct.get(grp).push(m);
      }
      const defLabel = L(`跟随项目默认（${defProf.name} · ${defProf.model}）`, `Use project default (${defProf.name} · ${defProf.model})`);
      const groups = [...byAcct.entries()].map(([grp, list]) =>
        `<optgroup label="${esc(grp)}">${list.map(m =>
          `<option value="${esc(m.profileId)}" ${v.model === m.profileId ? "selected" : ""}>${esc(m.name)} · ${esc(m.model)}</option>`
        ).join("")}</optgroup>`
      ).join("");
      return `<div class="fld"><label>${L("服务商与模型", "Provider & Model")}<button type="button" class="lnk" data-action="openSettings" data-arg="models">${L("管理 API", "Manage APIs")}</button></label>
        <select class="inp model-sel" data-draft-select="model">
          <option value="" ${!v.model ? "selected" : ""}>${esc(defLabel)}</option>
          ${groups}
        </select></div>`;
    }
    // Codex or Antigravity real discovered models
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
        ${usable.map(m => `<option value="${esc(m.model)}" ${v.model === m.model ? "selected" : ""}>${esc(provLabel)} · ${esc(m.model)}${m.pool ? ` (${esc(m.pool)})` : ""}</option>`).join("")}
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
      hints.push(L("选择 API 模型不会自动授权付费，启动前需手动开启「动用 API 额度」。", "Choosing an API model does not auto-authorize spend — enable “Spend API credit” manually before launch."));
    }
    if (v.ai === "api" && budgetZero) {
      hints.push(`${L("当前项目 API 调用预算为 0，启动前需在项目设置中配置预算。", "Project API call budget is 0 — set a budget in Project settings before launch.")} <button type="button" class="lnk" data-action="settings">${L("项目设置", "Project settings")}</button>`);
    }
    const unsupSelected = permissions().filter(([k]) => v.perms[k] && effectiveCapState(v, k, r) === "unsupported").map(([, , lbl]) => lbl);
    if (unsupSelected.length) {
      hints.push(L(`已保留你的权限意图；当前执行环境暂不支持「${unsupSelected.join("、")}」，实际启动前将由权限治理核验。`, `Your permission choices are preserved; the current execution harness does not yet support ${unsupSelected.join(", ")} and will be verified at launch.`));
    }
    if (v.ai === "api" && v.perms.read) {
      hints.push(L("API 角色「读取文件」仅校验已授权文件的安全摘要。", "API Read files checks only the selected file's verified digest."));
    }

    const profiles = (d.profiles || []).filter(m => m.hasKey !== false);
    const selProf = v.ai === "api" ? (profiles.find(m => m.profileId === v.model) || profiles.find(m => m.profileId === p?.defaultProfile) || profiles[0]) : null;
    const selSub = ["codex", "antigravity"].includes(v.ai) ? (choices.get(v.ai) || []).find(m => !v.model || m.model === v.model) : null;
    const efforts = v.ai === "api" ? (selProf?.supportedEfforts || []) : (selSub?.efforts || []);
    const showLayer = state.layout !== "free" && (draft.mode === "create" || d.structureEditable);
    const job = r ? p?.design?.jobs?.find(j => j.role === r.id) : null;
    const canEditReport = draft.mode === "edit" && job && !job.parent && d.structureEditable;
    const fromSet = r ? new Set([job?.parent, ...(p?.design?.delegations || []).filter(e => e.to === r.id).map(e => e.from)]) : new Set();
    const reportNames = (p?.roles || []).filter(x => fromSet.has(x.id)).map(x => x.name);

    return `
      <div class="fld"><label>${L("使用的 AI", "AI")}</label><div class="pills">
        ${aiPills.map(([id, label, hue]) => `<button type="button" class="pill ai-pick ${v.ai === id ? "on" : ""}" data-action="draftAI" data-arg="${id}" aria-pressed="${v.ai === id}">${id === "auto" ? ic("spark", 13) : id === "api" ? ic("key", 12) : `<i class="d" style="background:${hue}"></i>`}${label}</button>`).join("")}
      </div></div>
      ${renderModelField(v, r)}
      <div class="fld"><label>${L("角色名称", "Role name")}</label><input class="inp" data-draft="name" value="${esc(v.name)}" maxlength="90" placeholder="${L("例如：前端工程师、独立审计员", "e.g. Frontend Engineer, Auditor")}" spellcheck="false" ${locked ? "readonly" : ""}></div>
      <div class="fld"><label>${L("角色职责", "Responsibility")}</label><textarea data-draft="duty" rows="2" maxlength="300" placeholder="${L("一句话说明这位成员负责什么", "Describe what this member is responsible for")}" ${locked ? "readonly" : ""}>${esc(v.duty)}</textarea></div>
      <div class="fld"><label>Prompt</label><textarea data-draft="prompt" rows="5" maxlength="420" placeholder="${L("输入工作指令、产出规范与注意事项…", "Work instructions, output format and guardrails…")}" ${locked ? "readonly" : ""}>${esc(v.prompt)}</textarea></div>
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
        ${showLayer ? `<div class="row"><span>${L("所属层级", "Layer")}</span><div class="seg s">${[["L1", L("决策层", "L1")], ["L2", L("协作层", "L2")], ["L3", L("执行层", "L3")]].map(([lv, lb]) => `<button type="button" class="${v.layer === lv ? "on" : ""}" data-action="draftLayer" data-arg="${lv}">${lb}</button>`).join("")}</div></div>` : ""}
        <div class="row"><span>${L("推理强度", "Reasoning")}</span>${v.ai !== "auto" && efforts.length
          ? `<select class="sel" data-draft-select="effort"><option value="" ${!v.effort ? "selected" : ""}>${L("默认", "Default")}</option>${efforts.map(lv => `<option value="${esc(lv)}" ${v.effort === lv ? "selected" : ""}>${esc(lv)}</option>`).join("")}</select>`
          : `<em class="v">${v.ai === "auto" ? L("自动", "Auto") : esc(v.effort || L("默认", "Default"))}</em>`}</div>
        <div class="row"><span>${L("任务预算", "Task budget")}</span><select class="sel" data-draft-select="budget">${Array.from({ length: Math.max(6, Number(v.budget) || 6) }, (_, i) => i + 1).filter(n => n >= (v._jobCalls || 1)).map(n => `<option value="${n}" ${Number(v.budget) === n ? "selected" : ""}>${n}${L(" 次调用", " calls")}</option>`).join("")}</select></div>
        <div class="row"><span>${L("允许创建子代理", "May spawn subagents")}</span><button type="button" class="switch ${v.sub ? "on" : ""}" data-action="draftSub" role="switch" aria-checked="${!!v.sub}" ${r && p?.design?.jobs?.some(j => j.parent === r.id) ? "disabled" : ""}><i></i></button></div>
        ${draft.mode === "edit" ? `<div class="row"><span>${L("汇报给", "Reports to")}</span>${canEditReport
          ? `<select class="sel" data-draft-select="reportsTo"><option value="" ${!v.reportsTo ? "selected" : ""}>${L("未指定", "Unassigned")}</option>${(p?.roles || []).filter(x => x.id !== r.id).map(x => `<option value="${esc(x.id)}" ${v.reportsTo === x.id ? "selected" : ""}>${esc(x.name)}</option>`).join("")}</select>`
          : `<em class="v">${esc(reportNames.join("、") || L("未指定", "Unassigned"))}</em>`}</div>` : ""}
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
    const submit = async () => {
      const res = await save("add", null, {
        definition: def,
        source: draft.source || undefined,
        revision: draft.revision || undefined,
        layer: state.layout === "free" ? undefined : v.layer,
        confirm: def.spend === true,
      }, draft.point);
      if (res) notify(L("已创建角色并加入画布", "Role created and added to canvas"));
    };
    if (def.spend) {
      return modal(
        L("允许该角色使用 API 额度？", "Allow API credit for this role?"),
        note(L("运行时可能产生费用，仍受项目预算限制。", "Runs may incur charges within the project budget.")),
        async () => { document.getElementById("sheet").close(); await submit(); },
        "save",
        { size: "small" }
      );
    }
    return submit();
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

    let needsSpendConfirm = false, needsWriteConfirm = false;
    for (const [k] of permissions()) {
      if (!!v.perms[k] !== !!b.perms[k]) {
        const cap = effectiveCapState(v, k, current().project?.roles?.find(x => x.id === draft.roleId));
        if (cap === "unsupported" || cap === "limited") {
          if (v.perms[k]) return notify(L(`当前执行环境或项目限制暂不支持开启该权限`, `Current harness or project policy does not support enabling this permission`));
          continue;
        }
        if (k === "spend" && v.perms[k]) needsSpendConfirm = true;
        if (k === "write" && v.perms[k]) needsWriteConfirm = true;
        patches.push({ field: "permission", permission: k, value: !!v.perms[k], confirm: true });
      }
    }
    if (!patches.length) { draft.dirty = false; redrawInspector(); return; }

    const apply = async () => {
      const res = await save("batch", null, { role: draft.roleId, patches });
      if (res) {
        draft = null;
        notify(L("角色修改已保存", "Role changes saved"));
      }
    };
    if (needsSpendConfirm || needsWriteConfirm) {
      const msg = [
        needsWriteConfirm ? L("编辑文件仅限另行批准的隔离副本，发布仍需核验。", "File edits apply only to separately approved isolated copies.") : "",
        needsSpendConfirm ? L("动用 API 额度在运行时可能产生费用，仍受项目预算限制。", "API usage may incur charges within the project budget.") : "",
      ].filter(Boolean).join(" ");
      return modal(
        L("确认权限授权并保存修改？", "Confirm permissions & save changes?"),
        note(msg),
        async () => { document.getElementById("sheet").close(); await apply(); },
        "save",
        { size: "small" }
      );
    }
    return apply();
  }

  async function act(name, arg, r) {
    switch (name) {
      case "draftAI": {
        if (!draft || draft.val.ai === arg) return;
        draft.val.ai = arg;
        draft.val.effort = "";
        if (arg === "auto") draft.val.model = "";
        else if (arg === "api") {
          const profs = (current().profiles || []).filter(m => m.hasKey !== false);
          draft.val.model = current().project?.defaultProfile || profs[0]?.profileId || "";
        } else {
          draft.val.model = "";
          void ensureModels(arg);
        }
        // NEVER silently modify draft.val.perms!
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

  // Input & select handlers for staged inspector draft (NEVER calls backend IPC on keystroke/select!)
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
    const k = el.dataset.draft;
    if (!k) return;
    draft.val[k] = el.value;
    const wasDirty = draft.dirty;
    draft.dirty = computeDirty();
    const hdr = document.querySelector("#insp .insp-h b");
    if (k === "name" && hdr && draft.mode === "edit") hdr.textContent = el.value || L("未命名角色", "Untitled role");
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

  let goalTimer;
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
