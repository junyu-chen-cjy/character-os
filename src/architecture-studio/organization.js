"use strict";
// Organization Studio chrome. Project, run and role data always come from the
// controller's latest snapshot. This layer owns only UI selection, popovers and drafts.
window.createOrganizationUI = function ({
  state, esc, t, L, b, ic, call, request, notify, modal, note, row,
  current, render, refresh, onCanvas, isLive, readOnly, chosen, plan, preview, showRun, openSettings, isSettingsOpen, openTelemetry, isTelemetryOpen,
}) {
  const $ = id => document.getElementById(id);
  const cat = window.OrgCatalog;
  let connCache = null;

  const button = (key, glyph, label, arg = "", cls = "icon-btn", text = false, attrs = "") =>
    `<button type="button" class="${cls}" data-action="${key}" data-arg="${esc(arg)}" title="${esc(label)}" aria-label="${esc(label)}" ${attrs}>${ic(glyph, cls === "tb" ? 17 : 16)}${text ? `<span>${esc(label)}</span>` : ""}</button>`;
  const item = (key, glyph, label, arg = "", cls = "") =>
    `<button type="button" class="row-item ${cls}" data-action="${key}" data-arg="${esc(arg)}">${ic(glyph, 15)}<span class="grow">${esc(label)}</span></button>`;
  const sep = '<div class="div"></div>';

  function status(code) {
    return ({
      running: L("运行中", "Running"),
      queued: L("排队中", "Queued"),
      waiting:L("等待资源","Waiting for resources"),
      paused: L("已暂停", "Paused"),
      failed: L("失败", "Failed"),
      completed: L("已完成", "Done"),
      cancelled: L("已取消", "Cancelled"),
    })[code] || code || "";
  }
  function statusCls(code) {
    if (code === "running" || code === "queued") return "running";
    if (code === "completed") return "done";
    if (code === "failed" || code === "paused") return "warning";
    return "";
  }

  function aiBadge(id, size = 19) {
    const isCodex = id === "codex";
    const bg = isCodex ? "#10a37f" : "#4a7cf6";
    const ch = isCodex ? "C" : "A";
    return `<span class="ai-logo" style="width:${size}px;height:${size}px;font-size:${Math.round(size * 0.52)}px;background:${bg}">${ch}</span>`;
  }

  function refreshConnectionsQuiet() {
    call("connections").then(list => {
      if (!Array.isArray(list)) return;
      connCache = list;
      updateConnPill();
    }).catch(() => {});
  }

  function connPillInner() {
    if (!Array.isArray(connCache)) {
      return `${ic("bolt", 15)}<span>${L("AI 连接", "AI connections")}</span>${ic("chev", 12)}`;
    }
    const detected = connCache.filter(c => c.running || c.installed);
    const running = connCache.filter(c => c.running);
    const stack = detected.length
      ? `<span class="stack">${detected.map(c => aiBadge(c.id, 18)).join("")}</span>`
      : ic("bolt", 15);
    const label = running.length
      ? L(`${running.length} 个客户端运行中`, `${running.length} client running`)
      : detected.length
        ? L(`${detected.length} 个本机客户端`, `${detected.length} local clients`)
        : L("AI 连接", "AI connections");
    return `${stack}<span>${label}</span>${ic("chev", 12)}`;
  }

  function updateConnPill() {
    const el = $("connectionBtn");
    if (el) el.innerHTML = connPillInner();
  }

  function projects() {
    const el = $("projects"), d = current();
    if (!el || !d.projects) return;
    const q = state.search.trim().toLowerCase();
    const list = d.projects.filter(x => !!x.archived === state.archived && x.name.toLowerCase().includes(q));
    el.innerHTML = list.map(x => {
      const st = status(x.state);
      return `<div class="project ${x.id === d.project?.id ? "current" : ""}">
        <button type="button" class="row-item" data-action="${x.archived ? "restore" : "project"}" data-arg="${esc(x.id)}" title="${esc(x.name)}">
          ${ic(x.archived ? "refresh" : "folder", 15)}<span class="grow">${esc(x.name)}</span>
          ${x.archived ? `<small>${L("恢复", "Restore")}</small>` : st ? `<small class="${statusCls(x.state)}">${esc(st)}</small>` : ""}
        </button>
        ${button("projectOptions", "more", L("项目操作", "Project actions"), x.id)}
      </div>`;
    }).join("") || `<small class="no-project">${q ? L("未找到匹配项目", "No matching projects") : state.archived ? L("暂无已归档项目", "No archived projects") : L("暂无项目", "No projects yet")}</small>`;
  }

  function chrome() {
    const d = current(), p = d.project, win = $("app");
    win.classList.toggle("expanded", state.side);
    $("side").inert = !state.side;
    const scroll = $("projects")?.scrollTop || 0;
    const focusedSearch = document.activeElement?.id === "projectSearch";
    const selStart = focusedSearch ? document.activeElement.selectionStart : null;
    const selEnd = focusedSearch ? document.activeElement.selectionEnd : null;

    const draft = d.draft;
    const onDraft = !!draft && p?.id === draft.id;
    const newProjSlot = draft
      ? `<div class="draft-card ${onDraft ? "current" : ""}">
          <button type="button" class="draft-main" data-action="project" data-arg="${esc(draft.id)}" title="${esc(draft.name)}">
            <div class="draft-top"><span class="draft-dot"></span><b class="grow">${esc(draft.name)}</b><span class="draft-badge">${L("草稿", "Draft")}</span></div>
            <small>${draft.count ?? 0} ${L("位成员", "members")} · ${L("已自动保存", "Auto-saved")}</small>
          </button>
          <button type="button" class="icon-btn draft-del" data-action="discardDraft" data-arg="${esc(draft.id)}" title="${L("放弃草稿", "Discard draft")}" aria-label="${L("放弃草稿", "Discard draft")}">${ic("trash", 14)}</button>
        </div>`
      : `<button type="button" class="new-proj-btn ${!p ? "current" : ""}" data-action="newSpace">${ic("plus", 15)}<span class="grow">${L("新项目", "New project")}</span></button>`;

    $("side").innerHTML = `<div class="panel-head"><b>${state.archived ? L("已归档", "Archived") : L("项目", "Projects")}</b>
      ${button("archives", state.archived ? "folder" : "archive", state.archived ? L("历史项目", "Project history") : L("归档项目", "Archived projects"))}
      ${button("side", "panel", L("收起项目", "Collapse projects"))}</div>
      <div class="new-proj-slot" id="newProjSlot">${newProjSlot}</div>
      <label class="search-box">${ic("search", 15)}<input id="projectSearch" value="${esc(state.search)}" placeholder="${L("搜索历史项目", "Search history")}" autocomplete="off"></label>
      <div class="sec side-sec">${state.archived ? L("已归档项目", "Archived") : L("历史项目", "History")}</div>
      <div class="project-list" id="projects"></div>
      <div class="side-foot">${item("chat", "spark", L("个人 Agent", "Personal Agent"))}</div>`;
    projects();
    $("projects").scrollTop = scroll;
    const searchEl = $("projectSearch");
    searchEl.oninput = e => { state.search = e.target.value; projects(); };
    if (focusedSearch) { searchEl.focus(); if (selStart != null) searchEl.setSelectionRange(selStart, selEnd); }

    const runActive = isLive() && d.run && ["queued", "running"].includes(d.run.state);
    const runFailed = isLive() && d.run && ["failed", "timed-out", "budget-exhausted"].includes(d.run.state);
    $("toolbar").innerHTML = `<div class="l">${button("side", "panel", L("项目", "Projects"), "", "icon-btn", false, `id="sideBtn" aria-expanded="${state.side}"`)}
      ${p ? `<button type="button" class="proj-btn" data-action="projectMenu" id="projectMenu"><b>${esc(p.name)}</b>${p.lifecycle==="draft"?`<span class="draft-badge">${L("草稿","Draft")}</span>`:""}${ic("chev", 13)}</button>` : `<span class="brand">${L("新项目", "New project")}</span>`}</div>
      <div class="c">${p ? `<div class="seg big" id="modeSeg">
        <button type="button" class="${state.tab === "planned" ? "on" : ""}" data-action="tab" data-arg="planned">${ic("edit", 14)}<span>${L("编辑", "Edit")}</span></button>
        <button type="button" class="${isLive() ? "on" : ""}" data-action="tab" data-arg="live">${runActive ? '<i class="pulse"></i>' : runFailed ? ic("alert", 13) : ic("play", 13)}<span>${L("运行", "Run")}</span></button>
      </div>` : ""}</div>
      <div class="r"><button type="button" class="ai-pill" data-action="connections" id="connectionBtn" title="${L("本机 AI 连接", "Local AI connections")}">${connPillInner()}</button></div>`;

    const tools = [
      ["page", "user", L("角色库", "Role library"), "nav.library"],
      ["page", "grid", L("团队模板", "Team templates"), "nav.lab"],
      null,
      ["metrics", "activity", L("遥测", "Telemetry")],
      ["messages", "thread", L("团队通信", "Team messages")],
      ["results", "box", L("项目成果", "Project results")],
      null,
      ["devices", "monitor", L("设备与远程连接", "Devices & remote")],
      ["preferences", "settings", L("设置", "Settings")],
    ];
    const label = state.tools ? L("收起工具栏", "Collapse dock") : L("展开工具栏", "Expand dock");
    const dock = $("dock");
    dock.classList.toggle("closed", !state.tools);
    const activeSettings = typeof isSettingsOpen === "function" && isSettingsOpen();
    dock.innerHTML = [["toolsDock", state.tools ? "chevr" : "dock", label], ...(state.tools ? tools : [])].map(tool => {
      if (!tool) return "<i></i>";
      const [act, glyph, title, arg] = tool;
      const disabled = !p && ["messages", "results"].includes(act);
      const active =
        (act === "page" && arg === "nav.library" && (state.view === "nav.library" || state.view === "role.detail")) ||
        (act === "page" && arg === "nav.lab" && (state.view === "tb.templates" || state.view === "template.detail")) ||
        (act === "metrics" && typeof isTelemetryOpen === "function" && isTelemetryOpen()) ||
        (act === "messages" && isLive() && state.open) ||
        (act === "preferences" && activeSettings);
      return `<button type="button" class="icon-btn ${active ? "active" : ""}" data-action="${act}" data-arg="${arg || ""}" aria-label="${esc(title)}" data-tip="${esc(disabled ? L("请先打开项目", "Open a project first") : title)}" ${disabled ? "disabled" : ""}>${ic(glyph, 18)}</button>`;
    }).join("");

    // Top bar keeps lightweight static label until user clicks AI connections (avoids heavy macOS AX tree scan on cold boot)
  }

  // XSS-safe lightweight Markdown renderer for final deliverables & member outputs
  function renderMarkdown(src) {
    const raw = String(src ?? "");
    if (!raw.trim()) return "";
    const blocks = [];
    const fenced = raw.replace(/```([a-zA-Z0-9_+-]*)\n?([\s\S]*?)```/g, (_m, lang, code) => {
      const idx = blocks.length;
      const safeLang = esc(lang || "");
      const cleanCode = code.replace(/\n$/, "");
      blocks.push(`<div class="md-code-wrap">${safeLang ? `<div class="md-code-hd"><span>${safeLang}</span></div>` : ""}<pre class="md-code"><code>${esc(cleanCode)}</code></pre></div>`);
      return `\u0000BLOCK_${idx}\u0000`;
    });
    const inline = s => esc(s)
      .replace(/`([^`\n]+)`/g, '<code class="md-inl">$1</code>')
      .replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>")
      .replace(/\*([^*\n]+)\*/g, "<em>$1</em>");
    const lines = fenced.split(/\r?\n/);
    const out = [];
    let listTag = null;
    const closeList = () => { if (listTag) { out.push(`</${listTag}>`); listTag = null; } };
    for (const line of lines) {
      const bm = /^\u0000BLOCK_(\d+)\u0000$/.exec(line.trim());
      if (bm) { closeList(); out.push(blocks[Number(bm[1])]); continue; }
      if (!line.trim()) { closeList(); continue; }
      if (/^---+$/.test(line.trim())) { closeList(); out.push('<hr class="md-hr">'); continue; }
      const hm = /^(#{1,4})\s+(.+)$/.exec(line);
      if (hm) { closeList(); const lvl = Math.min(4, hm[1].length); out.push(`<h${lvl + 1} class="md-h">${inline(hm[2])}</h${lvl + 1}>`); continue; }
      if (/^>\s?/.test(line)) { closeList(); out.push(`<blockquote class="md-bq">${inline(line.replace(/^>\s?/, ""))}</blockquote>`); continue; }
      const ulm = /^\s*[-*•]\s+(.+)$/.exec(line);
      if (ulm) {
        if (listTag !== "ul") { closeList(); listTag = "ul"; out.push('<ul class="md-ul">'); }
        out.push(`<li>${inline(ulm[1])}</li>`);
        continue;
      }
      const olm = /^\s*\d+[.)]\s+(.+)$/.exec(line);
      if (olm) {
        if (listTag !== "ol") { closeList(); listTag = "ol"; out.push('<ol class="md-ol">'); }
        out.push(`<li>${inline(olm[1])}</li>`);
        continue;
      }
      closeList();
      out.push(`<p class="md-p">${inline(line)}</p>`);
    }
    closeList();
    return `<div class="md-view">${out.join("")}</div>`;
  }
  window.OrgRenderMarkdown = renderMarkdown;

  function home() {
    const d = current();
    const recent = (d.projects || []).find(x => !x.archived);
    const apiCount = (d.profiles || []).filter(m => m.hasKey !== false).length;
    const runningClients = (connCache || []).filter(c => c.running).map(c => c.id === "codex" ? "Codex" : "Antigravity");
    const hint = runningClients.length
      ? L(`本机运行中：${runningClients.join(" / ")} · `, `Running locally: ${runningClients.join(" / ")} · `) + (apiCount ? L(`已配置 ${apiCount} 个 API`, `${apiCount} API configured`) : L("订阅优先自主执行", "Subscription-first autonomous execution"))
      : apiCount
        ? L(`已配置 ${apiCount} 个 API 模型 · 可随时连接本机订阅客户端`, `${apiCount} API profiles ready · Connect local clients anytime`)
        : L("输入一句话目标即可自动组队并直接开始执行，或选择团队模板 / 自己组队", "Enter a goal to auto-assemble and run immediately, or pick a template / build your own");

    const draftBanner = d.draft ? `<div class="home-draft">
      <div class="grow"><b>${L("已有未启动的新项目草稿：", "Active draft: ")}${esc(d.draft.name)}</b>
        <small>${d.draft.count ?? 0} ${L("位成员", "members")} · ${L("已自动保存", "Auto-saved")}</small></div>
      <button type="button" class="btn sm pri" data-action="project" data-arg="${esc(d.draft.id)}">${L("继续编辑", "Resume draft")}</button>
      <button type="button" class="btn sm ghost" data-action="discardDraft" data-arg="${esc(d.draft.id)}">${L("放弃草稿", "Discard")}</button></div>` : "";
    const mode = (v, glyph, title, sub) =>
      `<button type="button" class="mode" data-action="new" data-arg="${v}"><span class="mi">${ic(glyph, 20)}</span><b>${title}</b><small>${sub}</small></button>`;
    return `<section class="home"><div class="home-in">
      ${draftBanner}
      <h1>${L("你想让团队完成什么？", "What should your team accomplish?")}</h1>
      <p class="sub">${L("输入一句话目标，系统自动判断复杂度、组建团队并立即启动交付；也可随时自由调整团队。", "Describe your goal in one sentence — Character OS assesses complexity, assembles the right team, and launches right away.")}</p>
      <div class="goalbox">
        <textarea rows="3" id="homeGoal" maxlength="600" placeholder="${L("例如：对比分析当前主流大模型在代码工程中的优劣，并给出选型建议", "e.g. Compare leading AI models for software engineering and recommend a practical setup")}">${esc(state.homeGoal)}</textarea>
        <div class="goalbar">
          <span class="hint">${ic("shield", 13)}${esc(hint)}</span>
          <button type="button" class="btn pri sm" data-action="new" data-arg="automatic">${ic("play", 13)}${L("一句话开始", "Run goal")}</button>
        </div>
      </div>
      <div class="modes">
        ${mode("automatic", "spark", L("自动组织并执行", "Auto-organize & run"), L("简单任务单 Agent 直出，复杂目标自动组建多角色协作并立即执行", "Single agent for simple goals, multi-agent team for complex goals — launches directly"))}
        ${mode("template", "grid", L("使用现成团队", "Use a ready-made team"), L("软件工厂、研究团队等初始模板，支持随时自由增删改角色", "Start from proven templates — freely editable anytime"))}
        ${mode("manual", "users", L("自己组队", "Build my own"), L("从空白画布开始，按需添加角色、模型与协作关系", "Start from a blank canvas and configure each member"))}
      </div>
      ${recent ? `<button type="button" class="btn ghost back-project" data-action="project" data-arg="${esc(recent.id)}">${ic("chevr", 14)}${L("查看历史项目：", "Open history: ")}${esc(recent.name)}</button>` : ""}
    </div></section>`;
  }

  function aiBadgeMicro(n) {
    if (n.aiTheme === "auto-unbound") return `<span class="ai-dot auto">${ic("spark", 10)}</span>`;
    if (n.aiTheme === "api") return `<span class="ai-dot api" style="--c:${esc(n.aiHue || "#8a5cf5")}">${ic("key", 9)}</span>`;
    return `<span class="ai-dot ${esc(n.aiTheme || "codex")}" style="--c:${esc(n.aiHue || "#10a37f")}">${n.aiTheme === "codex" ? "C" : "A"}</span>`;
  }

  function card(n) {
    const code = n.status;
    const desc = isLive() ? [n.title, n.task].filter(Boolean).join(" · ") : n.duty || L("尚未填写职责","No responsibility yet");
    const stIcon = isLive()
      ? (code === "running" ? '<span class="n-st"><i class="pulse"></i></span>'
        : code === "completed" ? `<span class="n-st ok">${ic("check", 12)}</span>`
        : code === "awaiting-approval" ? `<span class="n-st warn">${ic("lock", 12)}</span>`
        : code === "failed" ? `<span class="n-st err">${ic("alert", 12)}</span>` : "")
      : "";
    const aiLabel = n.aiTheme === "auto-unbound"
      ? `${L("自动", "Auto")} · <em>${L("待分配", "Pending")}</em>`
      : `${n.aiAuto ? `<span class="ai-auto-mk" title="${L("自动分配", "Auto-assigned")}">${ic("spark", 9)}</span>` : ""}<span class="ai-src">${esc(n.aiSource || "")}</span><span class="ai-sep">·</span><span class="ai-mdl">${esc(n.aiModel || n.model || "")}</span>`;
    const aiTip = [n.aiSource, n.aiModel || n.model].filter(Boolean).join(" · ");
    return `${button("member", "chat", L("成员对话", "Member conversation"), n.id, "node-chat")}
      <div class="n-top">${cat.avatarHtml(n, 26)}
        <div class="n-tt"><b>${esc(n.name)}</b><span class="n-ai" title="${esc(aiTip)}">${aiBadgeMicro(n)}${aiLabel}</span></div>
        ${stIcon}
      </div>
      <p class="n-duty" title="${esc(desc)}">${esc(desc)}</p>
      ${state.editable ? `<i class="handle" title="${L("拖动建立通信", "Drag to connect")}"></i>` : ""}`;
  }

  function mission(edit, count, obs) {
    const d = current(), { project: p, run, busy, scheduling, runSummary } = d;
    const frozen = !edit;
    const goal = frozen ? plan()?.goal || p.goal || p.name : state.goalDraft ?? p.goal ?? "";
    const locked = busy || ["queued", "running", "paused"].includes(run?.state) ||
      ["waiting", "paused", "unknown", "reserved", "running"].includes(scheduling?.jobs[0]?.state);

    // 1. Interactive Canvas History Replay Bar
    const replaying = isLive() && run && state.dock === "dock.replay";
    let barInner = "";
    if (replaying) {
      const evs = run.events || [];
      const total = evs.length;
      const idx = total ? Math.max(0, Math.min(total - 1, state.replayIndex ?? total - 1)) : 0;
      const curEv = evs[idx];
      const evDesc = curEv && obs ? (obs.describeEvent(curEv)?.text || status(curEv.stage || run.state)) : L("暂无可回放事件", "No replay events");
      const tm = curEv?.at ? new Date(curEv.at).toTimeString().slice(0, 5) : "";
      barInner = `<div class="mission replay">
        <div class="m-main">
          <div class="rp-top"><span class="rp-pill">${ic("history", 12)}${L("回放", "Replay")}</span><b>${esc(evDesc)}</b><small>${total ? `${idx + 1} / ${total}${tm ? " · " + tm : ""}` : L("不可用", "Unavailable")}</small></div>
          ${total > 1 ? `<div class="rp-scrub"><input id="seek" type="range" min="0" max="${total - 1}" value="${idx}" aria-label="${L("回放进度", "Replay timeline")}"></div>` : ""}
        </div>
        <div class="m-act">
          ${total > 1 ? `${button("replayStep", "chevr", L("上一步", "Step back"), "-1", "icon-btn", false, idx <= 0 ? "disabled style=\"transform:rotate(180deg)\"" : "style=\"transform:rotate(180deg)\"")}
            ${button("replayPlay", state.replayPlaying ? "pause" : "play", state.replayPlaying ? L("暂停", "Pause") : L("播放", "Play"), "", "btn sm")}
            ${button("replayStep", "chevr", L("下一步", "Step forward"), "1", "icon-btn", false, idx >= total - 1 ? "disabled" : "")}` : ""}
          ${b("exitReplay", L("退出回放", "Exit replay"), "", "btn sm pri")}
        </div>
      </div>`;
    } else if (isLive() && run && (["failed", "timed-out", "budget-exhausted"].includes(run.state) || d.error)) {
      // 2. Human-Readable Run Failure Banner
      const failCode = d.error || run.failure || (run.tasks || []).find(x => x.failure)?.failure || (run.state === "budget-exhausted" ? "BUDGET_EXHAUSTED" : "RUN_ERROR");
      const info = obs ? obs.humanFailure(failCode) : { title: status(run.state), desc: "" };
      const failedTask = (run.tasks || []).find(x => x.state === "failed" || x.failure);
      const who = failedTask && obs ? obs.nameOfActor(failedTask.recipient) : "";
      const whoRoleId = failedTask ? (run.instances.find(a => a.id === failedTask.recipient)?.binding?.key || "") : "";
      const doneTasks = (run.tasks || []).filter(x => x.state === "completed").length;
      const totalTasks = (run.tasks || []).length;
      const e = d.execution;
      const canCont = obs ? obs.canContinueMaxRounds(run, d) : false;
      const canResume = !canCont && !readOnly() && e && !e.cancelled && !d.busy &&
        (d.hybrid ? (e.paused || e.state === "network-interrupted") : (e.paused || e.retryable || e.exit || ["network-interrupted", "external-stopped"].includes(e.state)));
      barInner = `<div class="mission fail">
        <div class="fail-h"><span class="fail-ic">${ic("alert", 15)}</span>
          <div class="grow"><b>${esc(info.title)}</b>
            <div>${who ? `<span class="fail-who">${cat.avatarHtml({ name: who }, 16)}<span>${esc(who)}</span></span>` : ""}
              <small style="color:var(--ink-3)">${totalTasks ? L(`已完成 ${doneTasks} / ${totalTasks} 项任务`, `${doneTasks} / ${totalTasks} tasks completed`) : esc(status(run.state))}</small></div>
          </div>
        </div>
        <p class="fail-desc">${esc(info.desc)}</p>
        <div class="fail-act">
          ${canCont ? b("continueMaxRounds", L("继续执行 (+2 轮)", "Continue (+2 rounds)"), "", "btn sm pri", "refresh") : ""}
          ${canResume ? b("control", L("恢复执行", "Resume"), "resume", "btn sm pri", "refresh") : ""}
          ${b("editFailed", L("调整团队配置", "Edit team"), whoRoleId, "btn sm")}
          ${(run.events || []).length ? b("dock", L("回放过程", "Replay"), "dock.replay", "btn sm ghost", "history") : ""}
          ${b("obsDiag", L("诊断详情", "Diagnostics"), "", "btn sm ghost")}
        </div>
      </div>`;
    } else {
      // 3. Normal Edit / Live Mission Bar
      const canShowResult = isLive() && run && (run.state === "completed" || runSummary?.partial || runSummary?.finalAnswer);
      const main = edit
        ? button("launchTeam", "play", count ? L("启动", "Start") : L("自动组队并启动", "Auto-run"), "", "btn pri", true, locked ? "disabled" : "")
        : !isLive()
          ? b("tab", L("返回编辑", "Back to edit"), "planned", "btn pri")
          : `${canShowResult ? b("results", L("查看成果", "View result"), "", "btn sm pri", "box") : ""}${(run?.events?.length && !["queued", "running"].includes(run.state)) ? b("dock", L("回放", "Replay"), "dock.replay", "btn sm ghost", "history") : ""}${button("toggle", "thread", L("团队记录", "Team log"), "", "btn sm", true)}`;
      const live = isLive() && run ? `<small class="run-state">${run.state === "running" ? '<i class="pulse"></i>' : ""}${esc(status(run.state))}</small>` : "";
      const draftHint = edit && p.lifecycle === "draft" ? `<span class="draft-save-hint">${L("草稿已自动保存", "Draft auto-saved")}</span>` : "";
      barInner = `<div class="mission"><span class="m-ic">${ic("target", 17)}</span>
        <input id="goalIn2" maxlength="600" value="${esc(goal)}" placeholder="${L("最终目标：一句话描述你想得到什么", "Final goal: describe what you want in a sentence")}" ${frozen ? "readonly" : ""}>
        ${draftHint}${live}${main}</div>`;
    }

    const commsCount = isLive() && run && obs ? obs.collectComms(replaying).length : 0;
    const actCount = isLive() && run && obs ? (run.events || []).filter(e => obs.describeEvent(e)).length : (run?.events?.length || 0);
    const hasFinal = !!(runSummary?.finalAnswer || runSummary?.writes?.length || runSummary?.artifacts?.length || runSummary?.deliveryStatus === "intentionally-empty");
    const chips = isLive() && run && !state.open ? `<div class="actchip"><div class="chip-group">
      <button type="button" class="chip-btn" data-action="openDrawerTab" data-arg="result">${ic("box", 13)}<span>${L("成果", "Result")}</span><b>${hasFinal ? "1" : "0"}</b></button>
      <button type="button" class="chip-btn" data-action="openDrawerTab" data-arg="comms">${ic("thread", 13)}<span>${L("通信", "Chat")}</span><b>${commsCount}</b></button>
      <button type="button" class="chip-btn" data-action="openDrawerTab" data-arg="activity">${ic("activity", 13)}<span>${L("动态", "Activity")}</span><b>${actCount}</b></button>
    </div></div>` : "";

    return `<div id="mission" class="float mission-wrap">${barInner}</div>
      ${count ? "" : `<div class="empty-hint"><div><h3>${edit ? L("输入目标直接启动，或添加第一位成员", "Enter a goal to run, or add your first member") : t("noRun")}</h3>
        ${edit ? row(b("launchTeam", L("一句话自动执行", "Auto-organize & run"), "", "btn pri"), b("add", L("新建角色", "Create role"), "", "btn")) : b("tab", L("返回编辑", "Back to edit"), "planned", "btn pri")}</div></div>`}
      ${chips}`;
  }

  function tools(edit) {
    const tool = (key, glyph, title, arg = "", on = false) => button(key, glyph, title, arg, "tb" + (on ? " on" : ""), key === "fly");
    return `<div class="float toolbar" id="cvTools">${tool("clear", "cursor", L("选择", "Select"), "", !state.linking)}
      ${edit ? tool("fly", "plus", L("添加成员", "Add member")) + tool("connect", "link", L("建立通信", "Connect"), "", !!state.linking)
        : tool("results", "box", L("项目成果", "Project results"))}<i class="sep"></i>
      ${tool("layoutMenu", state.layout === "free" ? "topology" : "layers", L("布局", "Layout"))}${tool("fit", "fit", t("cv.fitTip"))}
      <i class="sep"></i>${tool("zoom", "minus", t("cv.zoomOut"), "0.82")}<span class="zv" id="zlabel"></span>${tool("zoom", "plus", t("cv.zoomIn"), "1.22")}</div>`;
  }

  function picker() {
    return `<aside class="pop member-picker">
      <div class="pop-h srch">${ic("plus", 15)}<input id="flyQ" placeholder="${L("搜索角色，或直接新建空白角色…", "Search roles, or create a blank role…")}" autocomplete="off"></div>
      <div id="flyList"></div>
    </aside>`;
  }

  function secondary(content, cls = "catalog") {
    return `<button type="button" class="pop-bg" data-action="home" aria-label="${t("close")}"></button>
      <aside class="modal ${cls}">${content}</aside>`;
  }

  function guidance(actor, task, model, directGuide) {
    if (!actor || !task) return note(t("noRun"));
    const advice = task.advice || [];
    const canAdvise = task.canAdvise && !readOnly();
    const native = task.program?.guidance;
    const context = [model, task.name, task.state].filter(Boolean).join(" · ");
    return `<div class="work-section" style="border-top:0;margin-top:0;padding-top:0">
      <p class="note">${esc(context)}</p>
      ${native?.message ? `<div class="live-msg">${esc(native.message)}</div>` : ""}
      ${advice.map(a => `<div class="live-msg">${esc(a.message)}</div>`).join("")}
      ${directGuide
        ? `<p class="note">${L("仅指导当前会话", "Guide the current session only")}</p>${directGuide}`
        : canAdvise
          ? `<p class="note">${esc(t("obsNotice"))}</p>${b("obsAdvise", t("obsAdvise"), task.taskId, "btn pri")}`
          : `<p class="note">${L("当前任务不支持实时指导。", "Live guidance is unavailable for this task.")}</p>`}
    </div>`;
  }

  function pop(html, anchor = "dock", pos = "right", cls = "") {
    const host = $("popover");
    const anchorEl = typeof anchor === "string" ? $(anchor) : anchor;
    const rect = anchorEl?.getBoundingClientRect() || { left: innerWidth - 60, right: innerWidth - 20, top: 80, bottom: 120 };
    host.innerHTML = `<button type="button" class="pop-bg" data-action="dismiss" aria-label="${t("close")}"></button><div class="pop options ${cls}">${html}</div>`;
    const el = host.lastElementChild;
    const left = pos === "bottom" ? rect.left
      : pos === "bottom-r" ? rect.right - el.offsetWidth
      : pos === "above" ? (rect.left + rect.right - el.offsetWidth) / 2
      : rect.left - el.offsetWidth - 10;
    const top = (pos === "bottom" || pos === "bottom-r") ? rect.bottom + 8
      : pos === "above" ? rect.top - el.offsetHeight - 10
      : rect.top;
    el.style.left = Math.max(10, Math.min(innerWidth - el.offsetWidth - 10, left)) + "px";
    el.style.top = Math.max(10, Math.min(innerHeight - el.offsetHeight - 10, top)) + "px";
  }

  function renderConnectionCard(c) {
    const name = c.id === "codex" ? "Codex" : "Antigravity";
    const badges = [];
    if (c.running) badges.push(["ok", L("客户端运行中", "Running")]);
    else if (c.installed) badges.push(["", L("已安装 · 未运行", "Installed · Idle")]);
    else badges.push(["warn", L("未检测到客户端", "Not detected")]);

    if (c.observationReady) badges.push(["ok", L("观测已启用", "Observation on")]);
    else if (c.integrated) badges.push(["warn", L("观测已暂停", "Observation paused")]);
    else badges.push(["", L("观测未安装", "Observation off")]);

    if (c.loginStatus === "observed") badges.push(["ok", L("已观测额度信号", "Quota observed")]);
    else badges.push(["", L("登录状态未验证", "Login unverified")]);

    if (c.programmableReady === "per-task-auth") badges.push(["acc", L("程序化按任务授权", "Per-task programmable")]);
    else if (c.programmableReady === "restricted-per-task") badges.push(["warn", L("受限模式按任务授权", "Restricted per-task")]);
    else if (c.installed) badges.push(["", L("无程序化通道", "No CLI channel")]);

    if (c.error) badges.push(["danger", L("检测异常", "Probe issue")]);

    let actionBtn = "";
    if (!c.installed) {
      actionBtn = `<button type="button" class="btn sm" data-action="openSettings" data-arg="agents">${L("查看", "Details")}</button>`;
    } else if (!c.running) {
      actionBtn = `<button type="button" class="btn pri sm" data-action="connLaunch" data-arg="${esc(c.id)}">${L("启动", "Launch")}</button>`;
    } else if (!c.integrated) {
      actionBtn = `<button type="button" class="btn pri sm" data-action="connInstall" data-arg="${esc(c.id)}">${L("启用观测", "Install hook")}</button>`;
    } else if (!c.enabled) {
      actionBtn = `<button type="button" class="btn pri sm" data-action="connEnable" data-arg="${esc(c.id)}">${L("恢复观测", "Enable")}</button>`;
    } else {
      actionBtn = `<button type="button" class="btn sm" data-action="openSettings" data-arg="agents">${L("管理", "Manage")}</button>`;
    }

    return `<div class="conn-card client">
      ${aiBadge(c.id, 32)}
      <div class="grow">
        <div class="conn-head"><b>${name}</b></div>
        <div class="conn-badges">${badges.map(([cls, txt]) => `<span class="badge ${cls}">${esc(txt)}</span>`).join("")}</div>
      </div>
      ${actionBtn}
    </div>`;
  }

  const actions = {
    dismiss() {},
    archives() { state.archived = !state.archived; state.search = ""; chrome(); },
    toolsDock() { state.tools = !state.tools; chrome(); },
    newSpace() {
      if(current().draft)return request("project",current().draft.id);
      return actions.emptySpace();
    },
    emptySpace() {
      localStorage.setItem("as-project","new");
      if (innerWidth < 1060) state.side = false;
      Object.assign(state, { view: "nav.canvas", runId: null, selected: null, open: false, tab: "planned", homeGoal: localStorage.getItem("org-new-goal")||"", flyout: false });
      return refresh(null);
    },
    discardDraft(argId){
      const d=current().draft;
      if(!d || (argId && argId!==d.id))return;
      const viewingDraft=current().project?.id===d.id;
      const discard=async()=>{
        await call("discard-draft",{id:d.id,version:d.version,listingVersion:0,confirm:true});
        if($("sheet").open)$("sheet").close();
        localStorage.removeItem("org-layout:"+d.id);
        localStorage.removeItem("org-new-goal");
        if(viewingDraft)return actions.emptySpace();
        await refresh();
      };
      if(!d.modified)return discard();
      return modal(L("放弃当前草稿？","Discard current draft?"),note(L("此草稿尚未正式启动，放弃后将移除未启动的团队及配置，不影响已有历史项目和本地文件。","This draft has not been launched yet. Discarding clears it without affecting project history or local files.")),discard,"remove",{size:"small"});
    },
    projectOptions(id, _pt, trigger) {
      const x = current().projects.find(v => v.id === id);
      if (!x) return;
      pop(`<div class="pop-h"><b>${esc(x.name)}</b></div>
        <div class="pop-b">
          ${x.archived?item("restore","refresh",L("恢复","Restore"),id):
            item("project","folder",L("打开项目","Open project"),id)+item("archive","archive",L("归档项目","Archive project"),id)}
          ${item("deleteProject","trash",L("删除项目","Delete project"),id,"danger")}
        </div>`, trigger || "side", "bottom");
    },
    deleteProject(id) {
      const x=current().projects.find(v=>v.id===id);
      if(!x)return;
      const warning=x.state?L("将删除成员、配置、运行记录和应用内成果。","Members, settings, run history and in-app results will be deleted."):
        x.count||x.version>1?L("将删除项目成员和配置。","Members and project settings will be deleted."):L("删除空白草稿。","Delete empty draft.");
      modal(L("删除项目“","Delete “")+x.name+L("”？","”?"),note(warning+L(" 保留本地文件和共享资源。"," Local files and shared resources are kept.")),async()=>{
        await call("delete-project",{id,version:x.version,listingVersion:x.listingVersion,confirm:true});
        $("sheet").close();
        localStorage.removeItem("org-layout:"+id);
        if(localStorage.getItem("as-project")===id)localStorage.removeItem("as-project");
        if(current().project?.id!==id)return refresh();
        const next=current().projects.find(v=>v.id!==id&&!v.archived);
        return next?request("project",next.id):actions.newSpace();
      },"remove");
    },
    async archive(id) {
      const x = current().projects.find(v => v.id === id);
      if (!x) return;
      await call("archive", { id, version: x.version, listingVersion: x.listingVersion, archived: true });
      if ($("sheet").open) $("sheet").close();
      if (id !== current().project?.id) return refresh();
      const next = current().projects.find(v => v.id !== id && !v.archived);
      if (next) return request("project", next.id);
      return actions.newSpace();
    },
    async restore(id) {
      const x = current().projects.find(v => v.id === id);
      if (!x) return;
      await call("archive", { id, version: x.version, listingVersion: x.listingVersion, archived: false });
      return request("project", id);
    },

    // Section 3: Exact Claude 6-item Level 1 Project Menu
    projectMenu() {
      const { project: p, evolution } = current();
      const pendingEv = isLive() && evolution?.requests?.some(x => x.state === "pending");
      pop(`<div class="pop-h">${ic("edit", 14)}
          <input id="projNameIn" class="name-in" value="${esc(p.name)}" maxlength="90" aria-label="${L("重命名项目", "Rename project")}" spellcheck="false">
          <button type="button" class="icon-btn" id="projNameSave" title="${L("保存名称", "Save name")}" style="width:24px;height:24px">${ic("check", 14)}</button>
        </div>
        <div class="pop-b">
          ${item("settings", "settings", L("项目设置", "Project settings"))}
          ${p.roles.length ? item("blueprint", "bookmark", L("保存为团队模板", "Save as team template")) : `<button type="button" class="row-item" disabled>${ic("bookmark", 15)}<span class="grow">${L("保存为团队模板", "Save as team template")}</span></button>`}
          ${item("versionHistory", "history", L("版本与回放", "History & replay"))}
          ${item("moreProjectActions", "more", L("更多操作", "More actions") + (pendingEv ? " •" : ""))}
        </div>
        <div class="pop-f">${p.lifecycle==="draft"?item("discardDraft","trash",L("放弃草稿","Discard draft"),p.id,"danger"):
          item("archive", "archive", L("归档项目", "Archive project"), p.id)+item("deleteProject","trash",L("删除项目","Delete project"),p.id,"danger")}</div>`, "projectMenu", "bottom");
      const inp = $("projNameIn");
      const commitRename = () => {
        const nextName = inp?.value.trim();
        $("popover").replaceChildren();
        if (!nextName || nextName === p.name) return;
        return preview({ action: "title", name: nextName, goal: p.goal || undefined });
      };
      if (inp) {
        inp.addEventListener("keydown", e => {
          if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); commitRename(); }
        });
      }
      if ($("projNameSave")) $("projNameSave").onclick = () => commitRename();
    },

    // Secondary modal: History & Replay (combines run history + real project revisions)
    versionHistory() {
      const { project: p, history = [] } = current();
      const runsHtml = history.length
        ? history.slice(0, 12).map(x => `<div class="hist-card">
            <div class="grow">
              <b>${esc(new Date(x.at).toLocaleString(CO.lang === "zh" ? "zh-CN" : "en"))}</b>
              <small>${esc(status(x.state))} · ${esc(x.id.slice(0, 10))}</small>
            </div>
            <button type="button" class="btn sm" data-action="record" data-arg="${esc(x.id)}">${ic("play", 13)}${L("画布回放", "Replay")}</button>
          </div>`).join("")
        : `<p class="note">${L("该项目还没有运行记录。启动运行后可在此回放过程。", "No runs recorded yet. Start a run to replay it here.")}</p>`;

      const revHtml = `<div class="hist-card">
        <div class="thumb">${cat.projectTopo(p, { w: 112, h: 64 })}</div>
        <div class="grow">
          <b>${L(`当前计划架构 · v${p.version}`, `Current planned graph · v${p.version}`)}</b>
          <small>${p.roles.length} ${L("位成员", "members")} · ${p.edges.length} ${L("条通信连接", "links")} · ${esc(new Date(p.at).toLocaleString(CO.lang === "zh" ? "zh-CN" : "en"))}</small>
        </div>
        <button type="button" class="btn sm" data-action="obsRevision" data-arg="${p.version}">${L("版本差异", "Revisions")}</button>
      </div>`;

      modal(L("版本与回放", "History & replay"), `
        <div class="sc-group-h" style="margin-bottom:4px">${L("架构版本", "Architecture revisions")}</div>
        ${revHtml}
        <div class="sc-group-h" style="margin:10px 0 4px">${L("运行历史与回放", "Run history & replay")}</div>
        <div style="display:flex;flex-direction:column;gap:8px">${runsHtml}</div>
      `, null, "close", { size: "default", subtitle: p.name });
    },

    // Secondary modal: More Project Actions (houses advanced low-freq operations)
    moreProjectActions() {
      const { project: p, evolution } = current();
      const pendingEv = isLive() && evolution?.requests?.some(x => x.state === "pending");
      const modeBadge = t("mode." + p.mode);
      const actRow = (act, glyph, title, desc, arg = "", badgeText = "") =>
        `<button type="button" class="row-item" data-action="${act}" data-arg="${esc(arg)}" style="padding:10px 12px;border:1px solid var(--line);border-radius:12px;background:var(--surface-2)">
          ${ic(glyph, 16)}
          <span class="grow"><b>${esc(title)}</b><small style="color:var(--ink-3)">${esc(desc)}</small></span>
          ${badgeText ? `<span class="badge acc">${esc(badgeText)}</span>` : ""}
          ${ic("chevr", 14)}
        </button>`;
      modal(L("更多操作", "More actions"), `<div style="display:flex;flex-direction:column;gap:8px">
        ${actRow("planner", "spark", L("架构规划器", "Architecture Planner"), L("在授权范围内生成、调整或评审组织架构提案", "Generate or review scoped architecture proposals"), "", modeBadge)}
        ${isLive() && evolution
          ? actRow("evShow", "layers", L("运行期架构演化", "Live evolution") + (pendingEv ? " •" : ""), L("查看或审批本次运行中的动态架构调整提案", "Review or approve live evolution requests"), "", pendingEv ? L("待审批", "Pending") : "")
          : actRow("evPolicy", "layers", L("运行期演化策略", "Evolution policy"), L("配置混合运行期间是否允许动态调整组织结构", "Configure runtime architecture evolution rules"))}
        ${p.blueprint ? actRow("tab", "grid", L("查看模板基线", "View template baseline"), L("以只读方式对照最初套用的团队模板基线", "Inspect the original applied template baseline read-only"), "template") : ""}
      </div>`, null, "close", { size: "small", subtitle: p.name });
    },

    launch(){return request("launchTeam");},
    layoutMenu() {
      const cur = state.layout;
      const opt = (v, glyph, label) =>
        `<button type="button" class="row-item" data-action="layout" data-arg="${v}" aria-pressed="${cur === v}">${ic(glyph, 16)}<span class="grow">${esc(label)}</span>${cur === v ? ic("check", 14) : ""}</button>`;
      pop(`<div class="pop-b">
        ${opt("layers", "layers", L("分层视图", "Layers"))}
        ${opt("free", "topology", L("自由拓扑视图", "Free topology"))}
        ${sep}
        ${item("arrange", "tidy", L("自动排列", "Auto arrange"))}
        ${item("mini", "grid", t("cv.miniTip"))}
      </div>`, "cvTools", "above");
    },

    // Section 8: Rich truthful AI Connections card popover
    async connections(arg) {
      const clients = await call("connections", { force: arg === "force" });
      connCache = Array.isArray(clients) ? clients : [];
      updateConnPill();
      pop(`<div class="pop-h"><b>${L("本机 AI 连接", "Local AI connections")}</b><small>${L("实时探测", "Live status")}</small></div>
        <div class="pop-b">${connCache.map(renderConnectionCard).join("") || `<p class="conn-note">${L("未检测到支持的客户端。", "No supported clients detected.")}</p>`}</div>
        <p class="conn-note">${L("检测到客户端或开启观测不等于获得执行授权；所有外部任务执行均按任务单独核验授权。", "Client detection and observation do not grant task execution; external runs are authorized per task.")}</p>
        <div class="pop-f">
          ${item("connections", "refresh", L("重新检测", "Check again"), "force")}
          ${item("openSettings", "settings", L("管理连接与权限", "Manage connections"), "agents")}
        </div>`, "connectionBtn", "bottom-r", "wide");
    },

    async connLaunch(id) {
      await call("settings-command", { action: "launchClient", payload: { id } });
      notify(L("正在启动客户端…", "Launching client…"));
      setTimeout(() => refreshConnectionsQuiet(), 1400);
    },
    async connInstall(id) {
      await call("settings-command", { action: "installAgentIntegration", payload: { agentId: id } });
      notify(L("已安装并启用观测集成", "Observation integration installed"));
      return actions.connections();
    },
    async connEnable(id) {
      await call("settings-command", { action: "setAgentFlag", payload: { agentId: id, flag: "enabled", value: true } });
      notify(L("已恢复观测集成", "Observation enabled"));
      return actions.connections();
    },

    surface(target) { return call("surface", { target }); },
    metrics() { return typeof openTelemetry === "function" ? openTelemetry() : actions.surface("telemetry"); },
    openSettings(target) { return openSettings(target || "general"); },

    // Section 9.1: Quick Settings Menu launching Unified Settings Center (Scheme A)
    preferences() {
      pop(`<div class="pop-b">
          ${item("openSettings", "key", L("模型与 API", "Models & API"), "models")}
          ${item("openSettings", "settings", L("通用设置", "General settings"), "general")}
          ${item("openSettings", "memory", L("个人记忆", "Personal memory"), "memory")}
          ${item("openSettings", "pet", L("桌面伙伴", "Companion"), "companion")}
          ${item("openSettings", "monitor", L("设备与远程连接", "Devices & remote"), "network")}
          ${sep}
          ${item("theme", document.documentElement.dataset.theme === "dark" ? "sun" : "moon", L("切换外观", "Toggle theme"))}
          ${item("lang", "globe", L("English", "简体中文"))}
          ${item("help", "help", L("帮助与概念", "Help & concepts"))}
          ${item("openSettings", "settings", L("全部设置", "All settings"), "general")}
        </div>`, "dock", "right");
    },

    devices() { return openSettings("network"); },

    messages() {
      if (!current().run) return notify(t("noRun"));
      if (!isLive()) return showRun();
      return request("dock", "dock.comms");
    },

    results() {
      const d = current(), { run, runSummary: sum } = d;
      if (!run) return notify(t("noRun"));
      const fmtInt = v => typeof v === "number" && Number.isFinite(v) ? v.toLocaleString() : L("未知", "Unknown");
      const fmtDur = ms => ms == null ? "—" : ms < 1000 ? `${ms}ms` : ms < 60000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.floor(ms / 60000)}m ${Math.round((ms % 60000) / 1000)}s`;
      const statusMeta = ({
        delivered: ["ok", L("已交付完整成果", "Delivered")],
        "intentionally-empty": ["ok", sum?.deliveryNote === "explicit-no-answer" ? L("按要求无需输出正文", "Completed (no output requested)") : L("正常完成（空输出）", "Completed (empty output)")],
        failed: [sum?.partial ? "warn" : "danger", sum?.partial ? L("未完全完成（已保留部分成果）", "Partially completed") : L("执行未完成", "Execution failed")],
        "in-progress": ["acc", L("执行中…", "In progress…")],
        missing: ["danger", L("成果交付异常", "Delivery anomaly")],
      })[sum?.deliveryStatus || "in-progress"] || ["", status(run.state)];

      const hasText = !!(sum?.finalAnswer && sum.finalAnswer.trim());
      const answerSection = hasText
        ? `<section class="res-hero">
            <div class="res-hero-hd">
              <div class="grow">
                <b>${sum.singleAgent ? L("最终回答", "Final answer") : L("团队最终成果", "Final team deliverable")}</b>
                <small>${esc(sum.summarizerName || "")}${sum.singleAgent ? ` · ${L("单智能体直接交付", "Direct single-agent delivery")}` : ` · ${L("综合成员产出", "Synthesized from team")}`} · ${fmtInt(sum.finalAnswer.length)} ${L("字", "chars")}</small>
              </div>
              <button type="button" class="btn sm" data-action="copyFinalResult">${ic("copy", 13)}${L("复制全文", "Copy full text")}</button>
            </div>
            <div class="res-hero-body">${renderMarkdown(sum.finalAnswer)}</div>
          </section>`
        : sum?.deliveryStatus === "intentionally-empty"
          ? `<div class="res-empty ok"><b>${ic("check", 15)}${L("任务已按要求正常完成", "Task completed as requested")}</b>
              <p>${sum.deliveryNote === "explicit-no-answer"
                ? L("你在目标中明确要求无需输出内容，本次运行已完成且未产生错误。", "Your goal explicitly requested no output. The run completed cleanly without errors.")
                : L("智能体已正常结束且返回了空输出，未发生执行异常。", "The agent completed cleanly with an empty response and no errors.")}</p></div>`
          : sum?.deliveryStatus === "in-progress"
            ? `<div class="res-empty"><b>${L("任务正在执行中", "Run is still in progress")}</b>
                <p>${L("完成后将自动在此展示最终交付成果。", "The final deliverable will appear here automatically once completed.")}</p></div>`
            : sum?.deliveryStatus === "missing"
              ? `<div class="res-empty err"><b>${ic("alert", 15)}${L("运行已结束，但未捕获到最终成果", "Run finished, but no final deliverable was captured")}</b>
                  <p>${L("请打开「运行动态」或「诊断详情」检查该成员的实际输出与执行记录。", "Open Activity or Diagnostics to inspect the member’s actual output and execution record.")}</p></div>`
              : `<div class="res-empty err"><b>${ic("alert", 15)}${L("本次运行未顺利完成", "This run did not complete")}</b>
                  <p>${sum?.openIssues?.length ? esc(sum.openIssues.map(x => `${x.memberName}: ${x.failure || L("执行异常", "Failed")}`).join("；")) : L("请查看诊断详情了解具体原因。", "Check Diagnostics for details.")}</p></div>`;

      const writes = sum?.writes || [];
      const arts = sum?.artifacts || [];
      const filesSection = (writes.length || arts.length) ? `<section class="res-sec">
        <div class="res-sec-h">${L("文件与产物交付", "File deliverables & artifacts")}</div>
        ${writes.map(w => `<div class="res-file"><span class="badge ${w.state === "verified" ? "ok" : "warn"}">${esc(w.kind || w.state)}</span><code>${esc(w.file)}</code></div>`).join("")}
        ${arts.map(a => `<div class="res-file"><span class="badge">${L("产物", "Artifact")}</span><code>${esc(a.locator || a.id)}</code></div>`).join("")}
      </section>` : "";

      const contribs = (sum?.contributions || []).filter(c => !sum?.singleAgent || !hasText || c.state !== "completed");
      const contribSection = contribs.length ? `<section class="res-sec">
        <div class="res-sec-h">${L("成员实际产出明细", "Individual member outputs")} (${contribs.length})</div>
        ${contribs.map(c => `<details class="res-contrib" ${contribs.length === 1 && !hasText ? "open" : ""}>
          <summary>
            ${cat.avatarHtml({ name: c.memberName }, 22)}
            <b class="grow truncate">${esc(c.memberName)}</b>
            <small class="mute">${esc([c.provider === "codex" ? "Codex" : c.provider === "antigravity" ? "Antigravity" : c.provider === "configured-api" ? "API" : c.provider, c.model].filter(Boolean).join(" · "))}</small>
            <span class="badge ${c.state === "completed" ? "ok" : c.state === "failed" ? "danger" : ""}">${esc(status(c.state))}</span>
          </summary>
          <div class="res-contrib-b">
            ${c.output?.trim() ? renderMarkdown(c.output) : `<p class="note">${c.failure ? esc(c.failure) : L("无文本输出", "No text output")}</p>`}
            ${c.outputRaw ? `<details class="fold" style="margin-top:8px"><summary>${L("查看原始协议载荷", "Inspect raw protocol payload")}</summary><div class="fold-body"><pre>${esc(c.outputRaw)}</pre></div></details>` : ""}
          </div>
        </details>`).join("")}
      </section>` : "";

      const m = sum?.metrics || {};
      const metricsHtml = `<div class="res-metrics">
        <span><b>${fmtInt(sum?.counts?.completed ?? 0)} / ${fmtInt(sum?.counts?.total ?? 0)}</b><small>${L("完成任务", "Tasks")}</small></span>
        <span><b>${m.knownTokens != null ? fmtInt(m.knownTokens) : L("未知", "Unknown")}</b><small>Tokens</small></span>
        <span><b>${esc(fmtDur(m.elapsedMs))}</b><small>${L("耗时", "Duration")}</small></span>
        <span><b>${fmtInt((m.modelCalls || 0) + (m.nativeDispatches || 0))}</b><small>${L("模型/原生调用", "Calls")}</small></span>
        <span><b>${fmtInt(sum?.messagesCount ?? 0)}</b><small>${L("成员通信", "Messages")}</small></span>
      </div>`;

      modal(L("项目成果", "Project deliverable"),
        `<div class="res-modal">
          <div class="res-top">
            <span class="badge ${statusMeta[0]}">${esc(statusMeta[1])}</span>
            ${sum?.goal ? `<span class="res-goal truncate" title="${esc(sum.goal)}">${esc(sum.goal)}</span>` : ""}
          </div>
          ${metricsHtml}
          ${answerSection}
          ${filesSection}
          ${contribSection}
        </div>`, null, "close", { size: "wide" });
    },

    async copyFinalResult() {
      const text = current().runSummary?.finalAnswer || "";
      if (!text) return notify(L("没有可复制的成果内容", "Nothing to copy"));
      try {
        await navigator.clipboard.writeText(text);
        notify(L("已复制完整成果到剪贴板", "Copied full deliverable to clipboard"));
      } catch {
        notify(L("复制失败，请手动选中复制", "Copy failed; select text manually"));
      }
    },

    async member(id) {
      const d = current();
      if (!d.run?.instances.some(a => a.binding?.key === id)) return notify(L("此成员还没有关联的运行会话。", "No run session for this member."));
      if (!isLive()) { state.tab = "live"; state.dock = "dock.comms"; state.linking = null; }
      Object.assign(state, { selected: id, inspector: true, pane: "guidance", open: false });
      render();
    },
  };

  document.addEventListener("input", e => {
    if (e.target.id === "homeGoal"){
      state.homeGoal=e.target.value;
      localStorage.setItem("org-new-goal",state.homeGoal);
    }
    if (e.target.id === "goalIn2") state.goalDraft = e.target.value;
  });
  document.addEventListener("contextmenu", e => {
    const rowBtn = e.target.closest("#projects .project [data-action=project]");
    if (rowBtn) {
      e.preventDefault();
      actions.projectOptions(rowBtn.dataset.arg, null, rowBtn);
    }
  });

  return { chrome, home, mission, card, tools, picker, secondary, guidance, actions, refreshConnectionsQuiet };
};
