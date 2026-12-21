"use strict";
// Role Library, Role Detail, and Team Templates (Claude prototype layout + real MAS library backend).
window.createLibraryPanel = function ({
  sheet, state, t, L, b, ic, esc, field, select, check, note, row, details, modal, notify,
  call, refresh, preview, current, roleEditor, showRun, render, openSettings,
}) {
  const cat = window.OrgCatalog;
  const roles = () => [...(current().presets || []), ...(current().library || [])];
  const seed = () => (current().presets || []).find(r => r.id === "builtin-executor") || roles()[0];
  const fold = (label, body, open = false) =>
    `<details class="fold" ${open ? "open" : ""}><summary>${esc(label)}</summary><div class="fold-body">${body}</div></details>`;
  const number = (key, n, min, max, name = key) =>
    field(name, "lib_" + key, n, `type="number" required min="${min}" max="${max}"`);
  const displayName = v => (CO.lang === "zh" ? v.title || v.name : v.en || v.name) || v.name || "";
  const title = v => displayName(v) + " · v" + v.version;
  const ref = (kind, v) => [kind, v.id, v.version].join("|");
  const layers = ["L1", "L2", "L3"];
  const strings = ["identity", "description", "method", "input", "output", "acceptance", "failure", "escalation"];
  const lists = ["skills", "recommended", "required"];

  let filter = "libAll";
  let query = "";
  let detail = null; // { kind: "role"|"template", item, draft, editing, original, adv }

  const profile = (name, selected, match = true) => select(name, "profile", [
    ["", t(match ? "libInherit" : "default")],
    ...(match ? [["match", t("libMatch")]] : []),
    ...(current().profiles || []).filter(x => x.hasKey !== false).map(m => [m.profileId, m.name + " · " + m.model]),
  ], selected);

  function cardFields(c) {
    return fold(t("libCard"),
      strings.map(k => k === "method"
        ? `<label class="fld-lbl">${esc(t("lib_method"))}<textarea rows="4" name="method" required maxlength="420">${esc(c.method)}</textarea></label>`
        : field(k, "lib_" + k, c[k], "required")).join("") +
      lists.map(k => field(k, "lib_" + k, (c[k] || []).join(", "))).join("") +
      `<div class="sc-group-h" style="margin-top:4px">${esc(t("lib_layers"))}</div>` +
      row(...layers.map(k => check("layers", k, (c.layers || []).includes(k), k))) +
      `<div class="sc-group-h" style="margin-top:4px">${esc(t("lib_messages"))}</div>` +
      ["result", "task-request", "information-request", "task-response"].map(k => check("messages", k, (c.messages || []).includes(k), k)).join("") +
      row(number("calls", c.calls, 1, 64), number("cost", c.cost, 1, 1000000)) +
      row(number("concurrency", c.concurrency, 1, 8), number("managed", c.managed, 0, 12)) +
      select("native", "lib_native", [["block", t("libBlock")], ["provider", t("libProvider")], ["allow", t("libAllow")]], c.native));
  }

  function readCard(f) {
    const c = { layers: f.getAll("layers"), messages: f.getAll("messages"), native: f.get("native") };
    for (const k of strings) c[k] = f.get(k);
    for (const k of lists) c[k] = (f.get(k) || "").split(/[,，]/).map(x => x.trim()).filter(Boolean);
    for (const k of ["calls", "cost", "concurrency", "managed"]) c[k] = Number(f.get(k));
    return c;
  }

  function status(id) {
    const x = (current().readiness || []).find(v => v.id === id);
    if (!x) return "";
    const issueText = x.issue ? cat.humanReadinessIssue(x.issue) : "";
    const parts = [x.model || x.pool, x.source === "unknown" && !x.issue && t("libUnknown"), issueText, ...(x.missing || []),
      x.wait && t("libWait") + " · " + x.wait].filter(Boolean);
    return parts.length ? `<p class="note ${x.issue ? "warning" : ""}">${esc(parts.join(" · "))}</p>` : "";
  }

  function driverShort(v) {
    if (v.driver === "api") return v.model || "API";
    if (v.provider === "codex") return v.driver === "programmable" ? "Codex · " + L("可编程", "CLI") : "Codex";
    if (v.provider === "antigravity") return v.driver === "programmable" ? "Antigravity · " + L("可编程", "CLI") : "Antigravity";
    return t("driver." + (v.driver || "api"));
  }

  // ---- Role Library Panel (Claude 2-column card catalog) ----
  function renderRoleLibrary() {
    const all = roles();
    const ql = query.trim().toLowerCase();
    const match = v => {
      const tags = [v.builtin ? "libBuilt" : "libUser", v.layer || ""];
      if (filter !== "libAll" && !tags.includes(filter)) return false;
      if (!ql) return true;
      return (displayName(v) + " " + (v.name || "") + " " + (v.responsibility || "") + " " + (v.card?.description || "")).toLowerCase().includes(ql);
    };
    const mine = all.filter(v => !v.builtin && match(v));
    const built = all.filter(v => v.builtin && match(v));
    const cardHtml = v => {
      const nm = displayName(v);
      const summary = v.card?.description || v.responsibility || "";
      return `<button type="button" class="role-card" data-lib="${v.builtin ? "libBuilt" : "libUser"} ${esc(v.layer || "")}" data-action="libOpen" data-arg="${esc(ref("role", v))}">
        <span class="card-top">${cat.avatarHtml(v, 28)}<b class="grow" title="${esc(nm)}">${esc(nm)}</b><span class="lyr">${esc(cat.layerLabel(v.layer))}</span></span>
        <span class="summary">${esc(summary)}</span>
        <span class="card-foot"><span>${esc(driverShort(v))}</span><span>v${v.version}</span></span>
      </button>`;
    };
    const groupHtml = (list, heading) => list.length
      ? `<div class="sec">${esc(heading)} (${list.length})</div><div class="role-grid">${list.map(cardHtml).join("")}</div>`
      : "";
    const filterPills = [
      ["libAll", L("全部", "All")],
      ["libUser", L("我的角色", "My roles")],
      ["libBuilt", L("预置", "Built-in")],
      ["L1", "L1"], ["L2", "L2"], ["L3", "L3"],
    ].map(([k, lbl]) => `<button type="button" class="pill ${filter === k ? "on" : ""}" data-action="libFilter" data-arg="${k}">${esc(lbl)}</button>`).join("");

    const gridBody = groupHtml(mine, L("我的角色", "My roles")) + groupHtml(built, L("预置角色", "Built-in roles")) ||
      `<p class="note" style="padding:18px 4px">${L("没有匹配的角色。", "No matching roles.")}</p>`;

    return `<div class="m-h">
        <div class="grow"><h2>${L("角色库", "Role library")}</h2><p>${L("点击任意角色查看详情、自定义或加入当前团队。", "Click a role to inspect, customize, or add to your team.")}</p></div>
        <button type="button" class="icon-btn" data-action="home" title="${t("close")}">${ic("x", 16)}</button>
      </div>
      <div class="lib-tools">
        <label class="search-box">${ic("search", 15)}<input id="libFind" value="${esc(query)}" placeholder="${L("搜索角色或职责", "Search roles or duties")}" autocomplete="off"></label>
        <button type="button" class="btn pri sm" data-action="libNew" data-arg="role">${ic("plus", 14)}${L("新建角色", "New role")}</button>
        <button type="button" class="icon-btn" data-action="libImport" data-arg="role" title="${L("导入角色 (JSON)", "Import role (JSON)")}">${ic("download", 15)}</button>
      </div>
      <div class="lib-filters">${filterPills}</div>
      <div class="library" id="roleGrid">${gridBody}</div>`;
  }

  // ---- Role Detail Panel (Claude right-docked .modal.role-edit) ----
  function renderRoleDetail() {
    if (!detail || detail.kind !== "role") return renderRoleLibrary();
    const d = detail;
    const r = d.draft;
    const ro = !d.editing;
    const latest = roles().find(x => x.id === d.item?.id)?.version || r.version || 1;
    const dProfiles = (current().profiles || []).filter(m => m.hasKey !== false);
    const activeProfile = dProfiles.find(m => m.profileId === r.profileId);
    const perms = cat.rolePermissions(r, current().capabilities || []);
    const allTools = (current().capabilities || []).filter(c => c.execution === "harness" && c.available);

    const driverChoice = r.driver === "api" ? "api"
      : `${r.driver || "programmable"}:${r.provider || "codex"}`;
    const drivers = [
      ["api", L("API 模型", "API Model"), "#8a5cf5"],
      ["programmable:codex", "Codex · " + L("可编程", "CLI"), "#10a37f"],
      ["programmable:antigravity", "Antigravity · " + L("可编程", "CLI"), "#4a7cf6"],
      ["native:codex", "Codex · " + L("原生", "Native"), "#10a37f"],
      ["native:antigravity", "Antigravity · " + L("原生", "Native"), "#4a7cf6"],
    ];

    const versionBar = d.item && !d.isNew ? `<div class="row" style="gap:4px">
      ${d.item.version > 1 ? `<button type="button" class="btn sm ghost" data-action="libOpen" data-arg="${esc(ref("role", { id: d.item.id, version: d.item.version - 1 }))}">‹ v${d.item.version - 1}</button>` : ""}
      <span class="badge">v${d.item.version}</span>
      ${d.item.version < latest ? `<button type="button" class="btn sm ghost" data-action="libOpen" data-arg="${esc(ref("role", { id: d.item.id, version: d.item.version + 1 }))}">v${d.item.version + 1} ›</button>` : ""}
    </div>` : "";

    const moreActions = d.item && !d.isNew ? `<div class="row" style="gap:4px">
      <button type="button" class="icon-btn" data-action="libCopy" data-arg="${esc(ref("role", d.item))}" title="${L("复制角色", "Duplicate")}">${ic("copy", 15)}</button>
      <button type="button" class="icon-btn" data-action="libExport" data-arg="${esc(ref("role", d.item))}" title="${L("导出 JSON", "Export JSON")}">${ic("download", 15)}</button>
      ${!d.item.builtin && d.item.version === latest ? `<button type="button" class="icon-btn" data-action="libDelete" data-arg="${esc(ref("role", d.item))}" title="${L("删除角色", "Delete role")}" style="color:var(--danger)">${ic("trash", 15)}</button>` : ""}
    </div>` : "";

    const aiBindingHtml = r.driver === "api"
      ? `<div style="margin-top:8px;display:flex;flex-direction:column;gap:6px">
          <select class="inp" data-ld="profileId" ${ro ? "disabled" : ""}>
            <option value="" ${!r.profileId ? "selected" : ""}>${esc(t("libInherit"))}</option>
            <option value="match" ${r.profileId === "match" ? "selected" : ""}>${esc(t("libMatch"))}</option>
            ${dProfiles.map(m => `<option value="${esc(m.profileId)}" ${r.profileId === m.profileId ? "selected" : ""}>${esc(m.name + " · " + m.model)}</option>`).join("")}
          </select>
          ${!dProfiles.length ? `<p class="note warning">${L("尚未配置可用的 API 模型。", "No API model profile configured.")} <button type="button" class="lnk" data-action="openSettings" data-arg="models">${L("前往配置", "Configure")}</button></p>` : ""}
        </div>`
      : `<div class="sc-form-grid" style="margin-top:8px">
          <div class="fld" style="margin:0"><label>${L("模型 ID", "Model ID")}</label><input class="inp" data-ld="model" value="${esc(r.model || "")}" placeholder="${r.provider === "codex" ? "gpt-5.4" : "gemini-2.5-pro"}" ${ro ? "disabled" : ""}></div>
          <div class="fld" style="margin:0"><label>${L("推理档位", "Effort")}</label><input class="inp" data-ld="effort" value="${esc(r.effort || "")}" placeholder="medium / high" ${ro ? "disabled" : ""}></div>
        </div>
        <p class="note" style="margin-top:6px">${r.driver === "programmable"
          ? L("可编程通道在启动运行时按任务核验授权，不使用未声明权限。", "Programmable drivers verify authorization per task at run time.")
          : L("原生客户端在外部桌面应用内运行，提示词无法强制限制工具权限。", "Native agents run in their desktop app; prompts cannot hard-enforce permissions.")}</p>`;

    const effortAdvHtml = r.driver === "api" && activeProfile?.supportedEfforts?.length
      ? `<div class="row"><span>${L("推理强度", "Reasoning")}</span>
          <div class="seg s">
            <button type="button" class="${!r.effort ? "on" : ""}" data-action="libDraftField" data-arg="effort|" ${ro ? "disabled" : ""}>${L("默认", "Auto")}</button>
            ${activeProfile.supportedEfforts.map(v => `<button type="button" class="${r.effort === v ? "on" : ""}" data-action="libDraftField" data-arg="effort|${esc(v)}" ${ro ? "disabled" : ""}>${esc(v)}</button>`).join("")}
          </div></div>`
      : `<div class="row"><span>${L("推理强度", "Reasoning")}</span><em class="v">${esc(r.effort || (activeProfile ? L("模型未声明档位", "Not declared by profile") : L("跟随默认", "Default")))}</em></div>`;

    const c = r.card || seed().card;
    const footerHtml = ro
      ? `<button type="button" class="btn ${current().project ? "" : "pri"}" data-action="libCopy" data-arg="${esc(ref("role", d.item))}">${ic("copy", 14)}${L("复制并自定义", "Duplicate & customize")}</button>
         <span class="grow"></span>
         ${current().project ? `<button type="button" class="btn pri" data-action="libUse" data-arg="${esc(ref("role", d.item))}">${ic("plus", 14)}${L("加入当前团队", "Add to team")}</button>` : ""}`
      : `<button type="button" class="btn pri" data-action="libDraftSave">${ic("bookmark", 14)}${d.original ? L("保存修改", "Save changes") : L("保存至我的角色", "Save to My roles")}</button>
         <span class="grow"></span>
         ${d.item && !d.isNew && current().project ? `<button type="button" class="btn" data-action="libUse" data-arg="${esc(ref("role", d.item))}">${ic("plus", 14)}${L("加入当前团队", "Add to team")}</button>` : ""}`;

    return `<div class="m-h" style="flex-direction:column;gap:8px;align-items:stretch">
        <div class="frow">
          <button type="button" class="back-link" style="margin:0" data-action="page" data-arg="nav.library">${ic("chevr", 13)}${L("角色库", "Role library")}</button>
          <div class="row" style="gap:4px">${versionBar}${moreActions}<button type="button" class="icon-btn" data-action="home" title="${t("close")}">${ic("x", 16)}</button></div>
        </div>
        ${d.item?.builtin ? `<div class="badge" style="align-self:flex-start">${L("预置角色 · 只读定义（复制后可编辑）", "Built-in preset · Read-only (duplicate to customize)")}</div>` : ""}
      </div>
      <div class="m-b role-form" id="roleDetailBody">
        <div class="card-top" style="margin-bottom:14px">
          ${cat.avatarHtml(r, 32)}
          <input class="name-in" data-ld="name" placeholder="${L("角色名称", "Role name")}" value="${esc(d.editing ? (r.name || "") : displayName(r))}" ${ro ? "disabled" : ""} maxlength="90">
        </div>

        <div class="fld">
          <label>${L("使用的 AI", "AI & execution")}</label>
          <div class="pills">${drivers.map(([k, lbl, dot]) =>
            `<button type="button" class="pill ${driverChoice === k ? "on" : ""}" data-action="libDraftDriver" data-arg="${k}" ${ro ? "disabled" : ""}><i class="d" style="background:${dot}"></i>${esc(lbl)}</button>`).join("")}
          </div>
          ${aiBindingHtml}
        </div>

        <div class="fld">
          <label>${L("负责什么", "Responsibility")}</label>
          <textarea data-ld="responsibility" rows="2" maxlength="300" placeholder="${L("简短描述该角色的核心职责", "Briefly describe this role's duties")}" ${ro ? "disabled" : ""}>${esc(r.responsibility || "")}</textarea>
        </div>

        <div class="fld">
          <label>Prompt <span class="tagx">${d.item?.builtin ? L("推荐", "Recommended") : L("系统指令", "Instructions")}</span></label>
          <textarea data-ld="method" rows="5" maxlength="420" placeholder="${L("系统指令与工作边界…", "System instructions and boundaries…")}" ${ro ? "disabled" : ""}>${esc(c.method || "")}</textarea>
        </div>

        <div class="fld">
          <label>${L("允许它", "Allowed to")}</label>
          <div class="pills">${perms.map(pm =>
            `<button type="button" class="pill perm ${pm.on ? "on" : ""} ${pm.supported ? "" : "off-cap"}" data-action="libDraftPerm" data-arg="${pm.key}" title="${esc(pm.note)}" ${ro ? "disabled" : ""}>${ic(pm.icon, 13)}${esc(pm.label)}</button>`).join("")}
          </div>
          <p class="note">${esc(r.driver === "api"
            ? (r.readOnly !== false ? L("当前为只读 API 角色（无命令与联网；副作用工具受限）。", "Read-only API role (no shell/network; side effects restricted).") : L("当前为可写 API 角色（非只读工具调用仍需逐次审批）。", "Writable API role (side-effect tools require per-call approval)."))
            : L("外部驱动能力受客户端与沙箱边界约束，运行时按任务核验。", "External capabilities are bounded by client sandbox and verified per task."))}</p>
        </div>

        <div class="fld">
          <label>${L("所属层级", "Layer")}</label>
          <div class="pills">${layers.map(l =>
            `<button type="button" class="pill ${r.layer === l ? "on" : ""}" data-action="libDraftField" data-arg="layer|${l}" ${ro ? "disabled" : ""}>${esc(cat.layerLabel(l))} · ${l}</button>`).join("")}
          </div>
        </div>

        <button type="button" class="adv-t ${d.adv ? "open" : ""}" data-action="libDraftAdv">${ic("chevr", 13)}${L("高级配置", "Advanced")}</button>
        ${d.adv ? `<div class="adv">
          ${effortAdvHtml}
          <div class="row"><span>${L("每次运行工具调用上限", "Tool call cap")}</span>
            <input type="number" class="inp ps-num" data-ld="toolBudget" min="0" max="100" value="${Number(r.toolBudget ?? 6)}" ${ro ? "disabled" : ""}></div>
          <div class="row"><span>${L("合同调用 / MAS 成本 / 并发", "Calls / MAS cost / Concurrency")}</span>
            <div class="row" style="gap:6px">
              <input type="number" class="inp" style="width:58px" data-ld="card.calls" min="1" max="64" value="${Number(c.calls ?? 2)}" title="${t("lib_calls")}" ${ro ? "disabled" : ""}>
              <input type="number" class="inp" style="width:76px" data-ld="card.cost" min="1" max="1000000" value="${Number(c.cost ?? 16000)}" title="${t("lib_cost")}" ${ro ? "disabled" : ""}>
              <input type="number" class="inp" style="width:54px" data-ld="card.concurrency" min="1" max="8" value="${Number(c.concurrency ?? 1)}" title="${t("lib_concurrency")}" ${ro ? "disabled" : ""}>
            </div></div>
          <div class="row"><span>${L("托管子代理上限", "Managed subagents limit")}</span>
            <input type="number" class="inp ps-num" data-ld="card.managed" min="0" max="12" value="${Number(c.managed ?? 0)}" ${ro ? "disabled" : ""}></div>
          <div class="row"><span>${L("厂商内部子代理策略", "Vendor subagent policy")}</span>
            <select class="inp compact" data-ld="card.native" ${ro || r.driver === "api" ? "disabled" : ""}>
              <option value="block" ${(r.driver === "api" || c.native === "block") ? "selected" : ""}>${esc(t("libBlock"))}</option>
              <option value="provider" ${r.driver !== "api" && c.native === "provider" ? "selected" : ""}>${esc(t("libProvider"))}</option>
              <option value="allow" ${r.driver !== "api" && c.native === "allow" ? "selected" : ""}>${esc(t("libAllow"))}</option>
            </select></div>
          ${r.driver === "api" ? `<div class="row col">
            <span>${L("工具授权（与项目上限取交集）", "Tool grants (intersected with project ceiling)")}</span>
            <label class="chk"><input type="checkbox" data-ld-chk="inherit" ${r.inherit !== false ? "checked" : ""} ${ro ? "disabled" : ""}><span>${esc(t("inherit"))}</span></label>
            <label class="chk"><input type="checkbox" data-ld-chk="readOnly" ${r.readOnly !== false ? "checked" : ""} ${ro ? "disabled" : ""}><span>${esc(t("strict"))}</span></label>
            <label class="chk"><input type="checkbox" data-ld-chk="skill" ${(r.skills || []).includes("integrity_review") ? "checked" : ""} ${ro ? "disabled" : ""}><span>${esc(t("skill"))}</span></label>
            <label class="chk"><input type="checkbox" data-ld-chk="group" ${(r.groups || []).includes("integrity") ? "checked" : ""} ${ro ? "disabled" : ""}><span>${esc(t("group"))}</span></label>
            ${allTools.length ? `<div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:4px">${allTools.map(tool => {
              const allowed = (r.allow || []).includes(tool.id);
              return `<button type="button" class="pill ${allowed ? "on" : ""}" data-action="libDraftTool" data-arg="${esc(tool.id)}" ${ro ? "disabled" : ""}>${esc(cat.humanToolName(tool.id, tool))}</button>`;
            }).join("")}</div>` : ""}
          </div>` : ""}
          <details class="fold" style="margin-top:8px"><summary>${L("完整角色合同", "Full role contract")}</summary>
            <div class="fold-body">
              <div class="fld"><label>${esc(t("lib_identity"))}</label><input class="inp" data-ld="card.identity" value="${esc(c.identity || "")}" ${ro ? "disabled" : ""}></div>
              <div class="fld"><label>${esc(t("lib_description"))}</label><input class="inp" data-ld="card.description" value="${esc(c.description || "")}" ${ro ? "disabled" : ""}></div>
              <div class="fld"><label>${esc(t("lib_input"))}</label><input class="inp" data-ld="card.input" value="${esc(c.input || "")}" ${ro ? "disabled" : ""}></div>
              <div class="fld"><label>${esc(t("lib_output"))}</label><input class="inp" data-ld="card.output" value="${esc(c.output || "")}" ${ro ? "disabled" : ""}></div>
              <div class="fld"><label>${esc(t("lib_acceptance"))}</label><input class="inp" data-ld="card.acceptance" value="${esc(c.acceptance || "")}" ${ro ? "disabled" : ""}></div>
              <div class="fld"><label>${esc(t("lib_failure"))}</label><input class="inp" data-ld="card.failure" value="${esc(c.failure || "")}" ${ro ? "disabled" : ""}></div>
              <div class="fld"><label>${esc(t("lib_escalation"))}</label><input class="inp" data-ld="card.escalation" value="${esc(c.escalation || "")}" ${ro ? "disabled" : ""}></div>
            </div>
          </details>
        </div>` : ""}
      </div>
      <div class="m-f">${footerHtml}</div>`;
  }

  // ---- Team Templates Panel (Claude 2-column topology preview cards) ----
  function renderTemplates() {
    const tpls = current().templates || [];
    const ql = query.trim().toLowerCase();
    const list = tpls.filter(v => {
      if (!ql) return true;
      return (displayName(v) + " " + (v.name || "") + " " + (v.fit || "") + " " + (v.criteria || "")).toLowerCase().includes(ql);
    });
    const sorted = [...list.filter(v => !v.builtin), ...list.filter(v => v.builtin)];
    const blueprints = current().blueprints || [];
    const p = current().project;

    const cardsHtml = sorted.map(v => {
      const nm = displayName(v);
      return `<button type="button" class="tpl" data-lib="${v.builtin ? "libBuilt" : "libUser"}" data-action="libOpen" data-arg="${esc(ref("template", v))}">
        ${cat.templateTopo(v)}
        <b><span class="truncate">${esc(nm)}</span>${!v.builtin ? `<span class="tagx">${L("我的", "Mine")}</span>` : ""}</b>
        <small>${esc(v.fit || "")}</small>
        <span class="cnt"><span>${v.slots.length} ${L("位成员", "members")}</span><span>v${v.version}</span></span>
      </button>`;
    }).join("") || `<p class="note" style="grid-column:1/-1">${L("没有匹配的团队模板。", "No matching team templates.")}</p>`;

    const bpSection = p && blueprints.length ? `<div style="padding:0 18px 20px">
      <div class="sec" style="padding:6px 2px 8px">${L("本项目已保存蓝图", "Saved project blueprints")}</div>
      <div style="display:flex;flex-direction:column;gap:6px">${blueprints.map(x => `<div class="slot-row" style="align-items:center">
        <div class="grow"><b>${esc(x.name)}</b><small>v${x.revision}</small></div>
        <button type="button" class="btn sm" data-action="load" data-arg="${esc(x.id)}">${L("载入", "Load")}</button>
      </div>`).join("")}</div>
    </div>` : "";

    return `<div class="m-h">
        <div class="grow"><h2>${L("团队模板", "Team templates")}</h2><p>${L("每张卡片预览真实组织拓扑，点击查看分工或直接应用。", "Real topologies from each template — click to inspect or apply.")}</p></div>
        <button type="button" class="icon-btn" data-action="home" title="${t("close")}">${ic("x", 16)}</button>
      </div>
      <div class="lib-tools">
        <label class="search-box">${ic("search", 15)}<input id="libFind" value="${esc(query)}" placeholder="${L("搜索团队模板或适用场景", "Search team templates")}" autocomplete="off"></label>
        <button type="button" class="btn pri sm" data-action="libNew" data-arg="template">${ic("plus", 14)}${L("新建", "New")}</button>
        ${p?.roles?.length ? `<button type="button" class="btn sm" data-action="libCapture" data-arg="template" title="${L("从当前项目保存为团队模板", "Save current team as template")}">${ic("bookmark", 14)}${L("保存当前", "Save current")}</button>` : ""}
        <button type="button" class="icon-btn" data-action="libImport" data-arg="template" title="${L("导入模板 (JSON)", "Import template (JSON)")}">${ic("download", 15)}</button>
      </div>
      <div style="flex:1;min-height:0;overflow:auto;overscroll-behavior:contain">
        <div class="tpl-grid" style="overflow:visible;flex:none">${cardsHtml}</div>
        ${bpSection}
      </div>`;
  }

  // ---- Template Detail Panel ----
  function renderTemplateDetail() {
    if (!detail || detail.kind !== "template" || !detail.item) return renderTemplates();
    const v = detail.item;
    const latest = (current().templates || []).find(x => x.id === v.id)?.version || v.version;
    const nm = displayName(v);
    const rArg = ref("template", v);
    const hasProj = !!current().project;

    return `<div class="m-h" style="flex-direction:column;gap:8px;align-items:stretch">
        <div class="frow">
          <button type="button" class="back-link" style="margin:0" data-action="page" data-arg="nav.lab">${ic("chevr", 13)}${L("团队模板", "Team templates")}</button>
          <div class="row" style="gap:4px">
            ${v.version > 1 ? `<button type="button" class="btn sm ghost" data-action="libOpen" data-arg="${esc(ref("template", { id: v.id, version: v.version - 1 }))}">‹ v${v.version - 1}</button>` : ""}
            <span class="badge">v${v.version}</span>
            ${v.version < latest ? `<button type="button" class="btn sm ghost" data-action="libOpen" data-arg="${esc(ref("template", { id: v.id, version: v.version + 1 }))}">v${v.version + 1} ›</button>` : ""}
            <button type="button" class="icon-btn" data-action="libCopy" data-arg="${esc(rArg)}" title="${L("复制并编辑", "Duplicate & edit")}">${ic("copy", 15)}</button>
            <button type="button" class="icon-btn" data-action="libExport" data-arg="${esc(rArg)}" title="${L("导出 JSON", "Export JSON")}">${ic("download", 15)}</button>
            ${!v.builtin && v.version === latest ? `<button type="button" class="icon-btn" data-action="libEdit" data-arg="${esc(rArg)}" title="${L("编辑模板", "Edit template")}">${ic("edit", 15)}</button>
              <button type="button" class="icon-btn" data-action="libDelete" data-arg="${esc(rArg)}" title="${L("删除模板", "Delete")}" style="color:var(--danger)">${ic("trash", 15)}</button>` : ""}
            <button type="button" class="icon-btn" data-action="home" title="${t("close")}">${ic("x", 16)}</button>
          </div>
        </div>
        <div class="frow" style="align-items:baseline">
          <h2>${esc(nm)}</h2>
          <span class="badge ${v.builtin ? "" : "acc"}">${v.builtin ? L("预置模板", "Built-in") : L("我的模板", "Custom")}</span>
        </div>
      </div>
      <div class="tpl-detail-body">
        <div class="tpl-detail-topo">${cat.templateTopo(v, { w: 460, h: 136 })}</div>
        <div class="sc-card" style="gap:6px">
          <div class="kv"><span>${L("适用场景", "Best for")}</span><strong>${esc(v.fit || "—")}</strong></div>
          ${v.avoid ? `<div class="kv"><span>${L("不适用", "Avoid for")}</span><strong>${esc(v.avoid)}</strong></div>` : ""}
          <div class="kv"><span>${L("验收标准", "Criteria")}</span><strong>${esc(v.criteria || "—")}</strong></div>
          <div class="kv"><span>${L("并发 / 讨论 / 返工", "Concurrency / Rounds / Rework")}</span><strong>${v.concurrency} / ${v.rounds} / ${v.reworkLimit || 0}</strong></div>
        </div>
        <div>
          <div class="sc-group-h">${L("团队成员分工", "Team members")} (${v.slots.length})</div>
          <div class="slot-list">${v.slots.map(s => `<div class="slot-row">
            ${cat.avatarHtml(s, 28)}
            <div class="grow">
              <div class="frow"><b>${esc(s.name)}</b><span class="badge">${esc(s.layer)} · ${esc(cat.layerLabel(s.layer))}</span></div>
              <small>${esc(s.work || "")}</small>
            </div>
          </div>`).join("")}</div>
        </div>
        ${fold(L("查看模板定义详情", "Template technical definition"), `<pre>${esc(JSON.stringify(v, null, 2))}</pre>`)}
      </div>
      <div class="m-f">
        <button type="button" class="btn ghost" data-action="libCopy" data-arg="${esc(rArg)}">${ic("copy", 14)}${L("复制编辑", "Duplicate")}</button>
        <span class="grow"></span>
        <button type="button" class="btn ${hasProj ? "" : "pri"}" data-action="libNewProject" data-arg="${esc(rArg)}">${ic("plus", 14)}${L("以此创建新项目", "New project")}</button>
        ${hasProj ? `<button type="button" class="btn pri" data-action="libUse" data-arg="${esc(rArg)}">${ic("check", 14)}${L("应用到当前项目", "Apply to project")}</button>` : ""}
      </div>`;
  }

  function quick() {
    return `<div class="tpl-grid" style="padding:0;overflow:visible">${(current().templates || []).map(v =>
      `<button type="button" class="tpl" data-action="libUse" data-arg="${esc(ref("template", v))}">
        ${cat.templateTopo(v)}
        <b>${esc(displayName(v))}</b>
        <small>${esc(v.fit || "")}</small>
        <span class="cnt"><span>${v.slots.length} ${L("位成员", "members")}</span><span>v${v.version}</span></span>
      </button>`).join("")}</div>`;
  }

  function listing(kind) {
    if (kind === "role") return state.view === "role.detail" ? renderRoleDetail() : renderRoleLibrary();
    return state.view === "template.detail" ? renderTemplateDetail() : renderTemplates();
  }

  function panelClass() {
    if (state.view === "role.detail") return "role-edit";
    if (state.view === "tb.templates" || state.view === "template.detail") return "teams";
    return "catalog";
  }

  // ---- Input syncing for library search and Role Detail live draft ----
  document.addEventListener("input", e => {
    if (e.target.id === "libFind") {
      query = e.target.value;
      const curView = state.view;
      if (curView === "nav.library") {
        const host = document.getElementById("roleGrid");
        if (host) {
          const all = roles(), ql = query.trim().toLowerCase();
          const match = v => {
            const tags = [v.builtin ? "libBuilt" : "libUser", v.layer || ""];
            if (filter !== "libAll" && !tags.includes(filter)) return false;
            if (!ql) return true;
            return (displayName(v) + " " + (v.name || "") + " " + (v.responsibility || "") + " " + (v.card?.description || "")).toLowerCase().includes(ql);
          };
          const cardHtml = v => `<button type="button" class="role-card" data-lib="${v.builtin ? "libBuilt" : "libUser"} ${esc(v.layer || "")}" data-action="libOpen" data-arg="${esc(ref("role", v))}">
            <span class="card-top">${cat.avatarHtml(v, 28)}<b class="grow">${esc(displayName(v))}</b><span class="lyr">${esc(cat.layerLabel(v.layer))}</span></span>
            <span class="summary">${esc(v.card?.description || v.responsibility || "")}</span>
            <span class="card-foot"><span>${esc(driverShort(v))}</span><span>v${v.version}</span></span></button>`;
          const g = (list, lbl) => list.length ? `<div class="sec">${esc(lbl)} (${list.length})</div><div class="role-grid">${list.map(cardHtml).join("")}</div>` : "";
          host.innerHTML = g(all.filter(v => !v.builtin && match(v)), L("我的角色", "My roles")) +
            g(all.filter(v => v.builtin && match(v)), L("预置角色", "Built-in roles")) ||
            `<p class="note" style="padding:18px 4px">${L("没有匹配的角色。", "No matching roles.")}</p>`;
        }
      } else if (curView === "tb.templates") {
        const start = e.target.selectionStart, end = e.target.selectionEnd;
        render();
        const inp = document.getElementById("libFind");
        if (inp) { inp.focus(); inp.setSelectionRange(start, end); }
      }
      return;
    }

    if (detail?.kind === "role" && detail.editing && e.target.dataset.ld) {
      const k = e.target.dataset.ld;
      const r = detail.draft;
      r.card ||= structuredClone(seed().card);
      if (k === "method") r.card.method = e.target.value;
      else if (k.startsWith("card.")) {
        const ck = k.slice(5);
        r.card[ck] = ["calls", "cost", "concurrency", "managed"].includes(ck) ? Number(e.target.value) : e.target.value;
      } else if (k === "toolBudget") r.toolBudget = Number(e.target.value);
      else r[k] = e.target.value;
    }
  });

  document.addEventListener("change", e => {
    if (!detail || detail.kind !== "role" || !detail.editing) return;
    const r = detail.draft;
    r.card ||= structuredClone(seed().card);
    if (e.target.dataset.ld === "profileId") {
      r.profileId = e.target.value || null;
      const prof = (current().profiles || []).find(m => m.profileId === r.profileId);
      r.model = prof?.model || "";
      if (prof && !prof.supportedEfforts?.includes(r.effort)) r.effort = "";
      render();
    } else if (e.target.dataset.ld === "card.native") {
      r.card.native = e.target.value;
    } else if (e.target.dataset.ldChk) {
      const ck = e.target.dataset.ldChk;
      if (ck === "inherit") r.inherit = e.target.checked;
      else if (ck === "readOnly") r.readOnly = e.target.checked;
      else if (ck === "skill") r.skills = e.target.checked ? ["integrity_review"] : [];
      else if (ck === "group") r.groups = e.target.checked ? ["integrity"] : [];
      render();
    }
  });

  async function finish() { if (sheet.open) sheet.close(); await refresh(); }

  function openRoleDraft(v, original = null, editing = true, isNew = false) {
    const baseCard = structuredClone(seed().card);
    const draft = structuredClone({
      ...v,
      driver: v.driver || "api",
      layer: v.layer || "L2",
      inherit: v.inherit ?? true,
      readOnly: v.readOnly ?? (v.driver === "api"),
      allow: [...(v.allow || [])],
      deny: [...(v.deny || [])],
      skills: [...(v.skills || [])],
      groups: [...(v.groups || [])],
      toolBudget: v.toolBudget ?? (v.driver === "api" ? 6 : 1),
      card: v.card ? structuredClone(v.card) : { ...baseCard, identity: v.name || "", description: (v.responsibility || "").slice(0, 200), method: v.responsibility || baseCard.method, native: (v.driver || "api") === "api" ? "block" : "provider" },
    });
    detail = { kind: "role", item: original || (isNew ? null : v), draft, editing, original, isNew, adv: false };
    state.view = "role.detail";
    render();
  }

  function edit(kind, v, original) {
    const save = async value => {
      const saved = await call("library-save", { kind, value, item: original?.id, expected: original?.version || 0, confirm: true });
      if (sheet.open) sheet.close();
      await refresh();
      if (kind === "role") {
        detail = null;
        state.view = "nav.library";
        render();
      } else if (saved) {
        detail = { kind: "template", item: saved };
        state.view = "template.detail";
        render();
      }
    };
    if (kind === "role") return openRoleDraft(v, original, true, !original);
    templateEditor(v, save);
  }

  const scope = ["roles", "duties", "layers", "models", "tools", "links", "ownership", "dependencies", "strategy"];
  function templateEditor(v, save) {
    const pool = roles(), links = v.links || [];
    const options = pool.map(r => [r.id + "|" + r.version, title(r)]);
    const refKey = s => s.ref ? s.ref + "|" + s.version : "";
    const textKeys = ["fit", "avoid", "supervision"];
    function slot(s, i) {
      const others = v.slots.filter(x => x !== s);
      const targets = (label, ids) => !others.length ? "" : `<div class="sc-group-h" style="margin-top:4px">${esc(t(label))}</div>` + others.map(x => check(label + i, x.name, (ids || []).includes(x.key), x.key)).join("");
      const choices = options.slice();
      if (!choices.some(x => x[0] === refKey(s))) choices.unshift([refKey(s), s.ref ? s.ref + " · v" + s.version : t("libEmbedded")]);
      const outgoing = type => links.filter(l => l.from === s.key && l.type === type).map(l => l.to);
      return fold((i + 1) + " · " + s.name,
        select("ref" + i, "role", choices, refKey(s)) +
        field("name" + i, "name", s.name) + field("work" + i, "libTask", s.work) +
        row(select("layer" + i, "layer", layers.map(k => [k, k]), s.layer), number("calls", s.calls, 1, 4, "calls" + i)) +
        select("owner" + i, "libOwner", [["", "—"], ...others.map(x => [x.key, x.name])], s.owner) +
        (s.contract ? details(t("libCard"), s.contract) : "") +
        targets("libAfter", s.after) + targets("libReview", s.reviewOf) +
        targets("libLinks", outgoing("communicates")) + targets("libDelegate", outgoing("delegates")) +
        (s.definition ? details(t("libEmbedded"), s.definition) : "") +
        check("remove" + i, t("libPrune"), false));
    }
    function read(f) {
      const next = {
        name: f.get("name"), concurrency: Number(f.get("concurrency")), rounds: Number(f.get("rounds")),
        criteria: f.get("criteria"), reworkLimit: Number(f.get("reworkLimit")), slots: [], links: [], adaptable: f.getAll("adaptable"),
      };
      for (const k of textKeys) next[k] = f.get(k);
      const removed = v.slots.filter((s, i) => f.has("remove" + i)).map(s => s.key);
      v.slots.forEach((s, i) => {
        if (removed.includes(s.key)) return;
        const targets = k => f.getAll(k + i).filter(id => !removed.includes(id));
        const [refId, ver] = f.get("ref" + i).split("|"), owner = f.get("owner" + i);
        next.slots.push({
          key: s.key, ...(refId ? { ref: refId, version: Number(ver) } : { definition: s.definition }),
          contract: f.get("ref" + i) === refKey(s) ? s.contract : null, name: f.get("name" + i), work: f.get("work" + i),
          layer: f.get("layer" + i), calls: Number(f.get("calls" + i)),
          owner: removed.includes(owner) ? "" : owner, after: targets("libAfter"), reviewOf: targets("libReview"),
        });
        for (const [k, type] of [["libLinks", "communicates"], ["libDelegate", "delegates"]])
          for (const to of targets(k)) next.links.push({ type, from: s.key, to });
      });
      return next;
    }
    modal(L("编辑团队模板", "Edit team template"),
      field("name", "name", v.name, "required autofocus") +
      textKeys.map(k => field(k, "lib_" + k, v[k], "required")).join("") +
      `<label class="fld-lbl">${t("lib_criteria")}<textarea name="criteria" required rows="3">${esc(v.criteria)}</textarea></label>` +
      row(number("concurrency", v.concurrency, 1, 3), number("rounds", v.rounds, 0, 3), number("reworkLimit", v.reworkLimit || 0, 0, 2)) +
      fold(t("libGrant"), scope.map(k => check("adaptable", t("allow_" + k), (v.adaptable || []).includes(k), k)).join("")) +
      v.slots.map(slot).join("") +
      `<button class="btn sm" id="libSlot" type="button">${ic("plus", 14)}${t("libSlot")}</button>` + note(t("libSafe")),
      f => save(read(f)), "save", { size: "wide" });
    const fields = sheet.querySelector("form").elements;
    v.slots.forEach((s, i) => {
      fields["ref" + i].onchange = () => {
        const r = pool.find(x => refKey({ ref: x.id, version: x.version }) === fields["ref" + i].value);
        if (!r) return;
        fields["name" + i].value = r.name;
        fields["layer" + i].value = r.layer;
        fields["work" + i].value = r.responsibility || r.name;
      };
    });
    document.getElementById("libSlot").onclick = () => {
      const draft = read(new FormData(sheet.querySelector("form")));
      if (draft.slots.length >= 12) return;
      const r = seed();
      draft.slots.push({
        key: crypto.randomUUID(), ref: r.id, version: r.version, layer: r.layer, name: r.name + " " + (draft.slots.length + 1),
        work: r.responsibility, after: [], reviewOf: [], calls: 1,
      });
      templateEditor(draft, save);
      sheet.querySelector("form details.fold:last-of-type").open = true;
    };
  }

  function runDialog() {
    const { project: p, readiness } = current();
    const body = `<div class="sc-card" style="gap:6px"><b>${esc(p.goal || p.name)}</b><small style="color:var(--ink-2)">${esc(p.design.criteria.join(" · "))}</small></div>` +
      note(t("libRun")) +
      p.roles.map(r => `<div class="sc-card" style="gap:6px">
        <div class="frow">${cat.avatarHtml(r, 24)}<b class="grow">${esc(r.name)}</b><span class="badge">${esc(r.layer)}</span></div>
        ${status(r.id)}
        <small style="color:var(--ink-2)">${esc(p.design.jobs.find(j => j.role === r.id)?.work || t("libIdle"))}</small>
        ${r.files.length && !p.production.reserves?.[r.id] ? select("file" + r.id, "file", [...(r.driver === "api" ? [["", "—"]] : []), ...r.files.map(k => [k, k])]) : ""}
      </div>`).join("") +
      (p.roles.some(r => r.driver !== "api") ? check("vendorBlock", t("hybridBlock"), false) : "") +
      (p.roles.some(r => r.provider === "antigravity") ? check("restricted", t("hybridRestricted"), false) : "") +
      details(t("config"), p.design);
    modal(t("hybrid"), body, readiness.some(x => x.issue) ? null : async f => {
      const files = Object.fromEntries(p.roles.map(r => [r.id, f.get("file" + r.id)]));
      await call("start", { type: "hybrid", confirm: true, files, restricted: f.has("restricted"), requireVendorBlock: f.has("vendorBlock") });
      await showRun();
    }, "run", { size: "default" });
  }

  async function action(name, arg) {
    if (name === "libRun") return runDialog();
    if (name === "libFilter") { filter = arg || "libAll"; render(); return; }
    if (name === "libDraftAdv") { if (detail) { detail.adv = !detail.adv; render(); } return; }
    if (name === "libDraftDriver") {
      if (!detail?.editing) return;
      const r = detail.draft;
      if (arg === "api") { r.driver = "api"; r.provider = null; r.readOnly = true; if (r.card) r.card.native = "block"; }
      else {
        const [drv, prov] = arg.split(":");
        r.driver = drv; r.provider = prov; r.profileId = null;
        r.readOnly = prov === "codex" && !!r.model;
        if (r.card && r.card.native === "block") r.card.native = "provider";
      }
      render(); return;
    }
    if (name === "libDraftField") {
      if (!detail?.editing) return;
      const [k, v] = arg.split("|");
      detail.draft[k] = v;
      render(); return;
    }
    if (name === "libDraftTool") {
      if (!detail?.editing) return;
      const list = new Set(detail.draft.allow || []);
      if (list.has(arg)) list.delete(arg); else list.add(arg);
      detail.draft.allow = [...list];
      render(); return;
    }
    if (name === "libDraftPerm") {
      if (!detail?.editing) return;
      const r = detail.draft;
      const pm = cat.rolePermissions(r, current().capabilities || []).find(x => x.key === arg);
      if (pm && !pm.supported) { notify(pm.note); return; }
      if (arg === "edit") {
        if (r.driver === "api") r.readOnly = !(r.readOnly !== false);
        else if (r.driver === "programmable") r.sourceWrite = !r.sourceWrite;
      } else if (arg === "read") {
        if (r.driver === "api") r.inherit = !(r.inherit !== false);
      } else if (arg === "spend") {
        if (r.driver !== "api") { r.driver = "api"; r.provider = null; r.readOnly = true; if (r.card) r.card.native = "block"; }
        else notify(L("API 角色固定使用项目 API 额度；如需使用订阅请切换上方执行方式。", "API roles use API quota; switch driver above to use a subscription."));
      }
      render(); return;
    }
    if (name === "libDraftSave") {
      if (!detail?.editing) return;
      const r = detail.draft;
      if (!String(r.name || "").trim()) throw Error(L("请填写角色名称", "Enter a role name"));
      const c = r.card || structuredClone(seed().card);
      c.identity = (c.identity || r.name).trim();
      c.description = (c.description || r.responsibility || r.name).trim().slice(0, 200);
      c.method = (c.method || r.responsibility || r.name).trim().slice(0, 420);
      if (r.driver === "api") c.native = "block";
      const prof = (current().profiles || []).find(m => m.profileId === r.profileId);
      const value = {
        id: r.id, name: r.name.trim(), responsibility: (r.responsibility || "").trim(),
        layer: r.layer || "L2", driver: r.driver || "api",
        provider: r.driver === "api" ? null : (r.provider || "codex"),
        profileId: r.driver === "api" ? (r.profileId || null) : null,
        model: r.driver === "api" ? (prof?.model || "") : (r.model || ""),
        effort: r.effort || "",
        inherit: r.inherit !== false,
        readOnly: r.driver === "api" ? r.readOnly !== false : (r.provider === "codex" && !!r.model),
        sourceWrite: Boolean(r.sourceWrite),
        proposePatch: Boolean(r.proposePatch),
        allow: r.allow || [], deny: r.deny || [],
        skills: r.skills || [], groups: r.groups || [],
        toolBudget: Number(r.toolBudget ?? (r.driver === "api" ? 6 : 1)),
        card: c,
      };
      const saved = await call("library-save", {
        kind: "role", value, item: detail.original?.id, expected: detail.original?.version || 0, confirm: true,
      });
      await refresh();
      openRoleDraft(saved, saved, true, false);
      return;
    }

    const [kind, item, version] = (arg || "").split("|"), role = kind === "role", p = current().project;

    if (name === "libReserve") {
      const reserves = p.production.reserves || {};
      const active = p.roles.filter(r => r.driver === "api" && r.readOnly && !reserves[r.id] &&
        !p.design.jobs.some(j => j.parent === r.id || j.role === r.id && j.parent));
      const options = current().profiles.filter(m => m.hasKey !== false);
      return modal(t("libReserve"), note(t("libReserveNote")) + active.map(r => {
        const spare = p.roles.find(s => reserves[s.id] === r.id);
        return `<div class="sc-card" style="gap:6px"><b>${esc(r.name)}</b>` +
          select("reserve" + r.id, "profile", [["", "—"], ...options.filter(m => m.profileId !== r.profileId)
            .map(m => [m.profileId, m.name + " · " + m.model])], spare?.profileId) + `</div>`;
      }).join(""), f => preview({ action: "reserves", bindings: Object.fromEntries(active.map(r => [r.id, f.get("reserve" + r.id)]).filter(x => x[1])) }), "preview");
    }

    if (name === "libCapture") return edit(kind, await call("library-capture", { kind }));
    if (name === "libNew") {
      if (role) return openRoleDraft({ ...seed(), id: undefined, builtin: false, name: "", title: "", en: "", responsibility: "", card: { ...seed().card, identity: "", description: "", method: "" } }, null, true, true);
      const base = (current().templates || []).find(v => v.id === "preset-single") || current().templates[0];
      return edit(kind, { ...base, name: "" });
    }
    if (name === "libImport") {
      return modal(t("libImport"), note(t("libSafe")) +
        `<label class="fld-lbl">${t("libFile")}<input type="file" name="doc" accept=".json" required></label>`, async f => {
          const file = f.get("doc");
          if (file.size > 131072) throw Error("INVALID_CONTRACT");
          const value = await call("library-import", { kind, document: JSON.parse(await file.text()) });
          modal(t("libImport"), note(t("libSafe")) + details(t("config"), value), () => { sheet.close(); edit(kind, value); }, "edit");
        }, "preview", { size: "small" });
    }

    const q = { kind, item, revision: Number(version) };
    const v = await call("library-read", q);

    if (name === "libOpen" || name === "libView") {
      if (role) {
        const latest = roles().find(x => x.id === v.id)?.version || v.version;
        const canEdit = !v.builtin && v.version === latest;
        return openRoleDraft(v, canEdit ? v : null, canEdit, false);
      }
      detail = { kind: "template", item: v };
      state.view = "template.detail";
      render();
      return;
    }

    if (name === "libNewProject") {
      return modal(L("从模板创建新项目", "New project from template"),
        `<div class="tpl-detail-topo" style="height:110px">${cat.templateTopo(v, { w: 420, h: 108 })}</div>` +
        field("name", "name", displayName(v), "required maxlength=90 autofocus") +
        `<label class="fld-lbl">${t("task")}<textarea name="goal" rows="2" maxlength="600" placeholder="${L("描述你想让这支团队完成的目标", "Describe what this team should accomplish")}"></textarea></label>` +
        check("choose", t("folder"), false),
        async f => {
          const next = await call("create", { name: f.get("name"), mode: "template", goal: f.get("goal"), choose: f.has("choose") });
          if (next) {
            sheet.close();
            await refresh(next.id);
            return action("libUse", arg);
          }
        }, "next", { size: "default", subtitle: displayName(v) });
    }

    if (name === "libUse") {
      const change = { action: role ? "pull" : "instantiate", source: item, revision: v.version };
      const body = role
        ? `<div class="sc-card" style="gap:6px"><div class="card-top">${cat.avatarHtml(v, 28)}<div class="grow"><b>${esc(displayName(v))}</b><small style="display:block;color:var(--ink-2)">${esc(v.responsibility || "")}</small></div></div></div>` +
          note(L(`将作为新成员实例加入项目「${p.name}」，不修改角色库原定义。`, `Will be added to “${p.name}” as an isolated member instance.`)) +
          profile("profile")
        : `<div class="tpl-detail-topo" style="height:110px">${cat.templateTopo(v, { w: 420, h: 108 })}</div>` +
          `<p class="note warning">${esc(t("libUse"))}</p>` +
          field("goal", "task", p.goal || "", "required maxlength=600 autofocus") +
          profile("profile") +
          fold(t("libBind"), v.slots.map(s => `<div class="fld"><label>${esc(s.name)} (${esc(s.layer)})</label>${profile("bind" + s.key)}</div>`).join("")) +
          (v.adaptable?.length ? check("adapt", t("libAdapt"), false) + note(v.adaptable.map(k => t("allow_" + k)).join(" · ")) : "");
      return modal(role ? L("加入当前团队", "Add to current team") : L("应用团队模板", "Apply team template"),
        body,
        f => preview({
          ...change, profile: f.get("profile"),
          ...(!role ? { goal: f.get("goal"), adapt: f.has("adapt"), bindings: Object.fromEntries(v.slots.map(s => [s.key, f.get("bind" + s.key)])) } : {}),
        }), "preview", { size: "default", subtitle: title(v) });
    }

    if (name === "libCopy") return edit(kind, { ...v, id: undefined, builtin: false, name: displayName(v) + " · " + L("副本", "Copy"), title: undefined, en: undefined });
    if (name === "libEdit") return edit(kind, v, v);
    if (name === "libDelete") {
      return modal(t("remove"), note(title(v)) + note(t("libPinned")), async () => {
        await call("library-delete", { kind, item, expected: v.version, confirm: true });
        detail = null;
        state.view = role ? "nav.library" : "tb.templates";
        await finish();
      }, "remove", { size: "small" });
    }
    if (name === "libExport") {
      const doc = await call("library-export", q);
      return modal(t("libExport"), note(t("libSafe")) + details(t("config"), doc), async () => {
        if (await call("library-file-save", q)) sheet.close();
      }, "libExport", { size: "default" });
    }
  }

  return { roles, listing, panelClass, cardFields, readCard, runDialog, profile, status, quick, action, resetDetail: () => { detail = null; } };
};
