/* Character OS — Workspace v2.1 prototype logic.
   render() is pure UI over a view-model (see DESIGN.md §9). Replace MOCK.build() to wire real data. */
(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const state = { scenario: "normal", data: null, expanded: new Set(), projTab: "active" };

  /* ---------- icons: 24px grid, 1.6 stroke, round caps (one family) ---------- */
  const ic = (d, s = 20) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const I = {
    chev: `<span class="chev">${ic('<path d="m9.5 6 6 6-6 6"/>', 16)}</span>`,
    caret: `<span class="pool-caret">${ic('<path d="m9.5 6 6 6-6 6"/>', 16)}</span>`,
    sun: ic('<circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4"/>'),
    moon: ic('<path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5Z"/>'),
    proto: ic('<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>'),
    refresh: ic('<path d="M20 11a8 8 0 0 0-14.3-4.5L4 8.5M4 4v4.5h4.5M4 13a8 8 0 0 0 14.3 4.5l1.7-2M20 20v-4.5h-4.5"/>'),
    close: ic('<path d="m6 6 12 12M18 6 6 18"/>', 16),
    check: ic('<path d="m5 12.5 4.5 4.5L19 7.5"/>', 11),
    info: ic('<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 7.8v.2"/>', 15),
    chat: ic('<path d="M5 5h14a1.5 1.5 0 0 1 1.5 1.5v8A1.5 1.5 0 0 1 19 16h-7l-4.5 3.5V16H5a1.5 1.5 0 0 1-1.5-1.5v-8A1.5 1.5 0 0 1 5 5Z"/>', 22),
    ws: ic('<rect x="4" y="4" width="7" height="9" rx="1.8"/><rect x="13" y="4" width="7" height="5" rx="1.8"/><rect x="13" y="11" width="7" height="9" rx="1.8"/><rect x="4" y="15" width="7" height="5" rx="1.8"/>', 22),
    mem: ic('<path d="m12 4 8 4.2-8 4.2L4 8.2 12 4Z"/><path d="m4 12.2 8 4.2 8-4.2M4 16.2l8 4.2 8-4.2"/>', 22),
    set: ic('<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>', 22)
  };

  /* ---------- formatting ---------- */
  const dur = m => m < 60 ? `${Math.max(1, Math.round(m))}m` : m < 1440 ? `${Math.floor(m / 60)}h ${String(Math.round(m % 60)).padStart(2, "0")}m`.replace(" 00m", "") : `${Math.floor(m / 1440)}d ${Math.floor((m % 1440) / 60)}h`.replace(" 0h", "");
  const ago = m => m == null ? "never" : m < 1 ? "just now" : m < 60 ? `${Math.round(m)} min ago` : `${Math.round(m / 60)} h ago`;
  const agoSec = s => s < 60 ? `${s}s ago` : ago(s / 60);
  const tok = n => n >= 1e6 ? (n / 1e6).toFixed(2) + "M" : n >= 1e3 ? Math.round(n / 1e3) + "K" : String(n);
  const clock = min => {
    const t = new Date(Date.now() + min * 60000), now = new Date();
    const hm = t.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
    if (t.toDateString() === now.toDateString()) return `Today ${hm}`;
    return `${t.toLocaleDateString("en-US", { weekday: "short" })} ${hm}`;
  };
  const STALE_MIN = 30;

  /* ---------- quota semantics (DESIGN.md §6) ---------- */
  const WIN = { "5h": { k: "5h", name: "5-hour window", ticks: 5, trend: "last 24h" }, wk: { k: "Wk", name: "Weekly window", ticks: 7, trend: "last 7 days" }, day: { k: "24h", name: "Daily window", ticks: 4, trend: "last 24h" } };
  function level(w) {
    if (w.remaining == null) return "unknown";
    if (w.updatedAgoMin != null && w.updatedAgoMin > STALE_MIN) return "stale";
    if (w.remaining <= 0) return "empty";
    if (w.remaining <= 5) return "critical";
    if (w.remaining <= 20) return "low";
    return "ok";
  }
  const SEV = { empty: 5, critical: 4, unknown: 3, stale: 3, low: 2, ok: 0 };
  const worst = q => q.windows.map(level).sort((a, b) => SEV[b] - SEV[a])[0];
  const FLAG = { low: ["Low", "warn"], critical: ["Almost out", "danger"], empty: ["Out", "danger"], stale: ["Stale", ""], unknown: ["No data", ""] };

  const barHtml = (w, lv) => `<div class="bar ticked" style="--v:0;--ticks:${WIN[w.key].ticks}" data-v="${w.remaining ?? 0}" role="meter" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${w.remaining ?? ""}" aria-label="${w.remaining == null ? "Remaining unknown" : w.remaining + "% remaining"}"><i></i></div>`;
  function winRow(w) {
    const lv = level(w), unk = lv === "unknown";
    return `<div class="win lv-${lv}"><span class="win-k">${WIN[w.key].k}</span>${barHtml(w, lv)}
      <span class="win-pct num">${unk ? "—" : `${w.remaining}<small>%</small>`}</span>
      <span class="win-reset num ${unk ? "none" : ""}">${unk ? "—" : dur(w.resetsInMin)}</span></div>`;
  }
  const poolById = id => state.data.quota.find(q => q.id === id);

  /* ---------- derived ---------- */
  const agentLabel = { working: "Working", idle: "Idle", waiting: "Waiting", offline: "Offline", unknown: "Unknown" };
  const agentTone = { working: "work", idle: "ok", waiting: "warn", offline: "", unknown: "" };
  const pip = { working: "work", idle: "idle", waiting: "wait", offline: "off", unknown: "off" };
  const projStatus = { running: ["Running", "accent"], queued: ["Queued", ""], waiting_quota: ["Waiting for quota", "warn"], waiting_approval: ["Needs approval", "warn"], paused: ["Paused", ""] };
  const resumeIn = p => { const q = p.waitingOn && poolById(p.waitingOn); if (!q) return null; const w = q.windows.filter(x => x.remaining === 0).sort((a, b) => b.resetsInMin - a.resetsInMin)[0]; return w ? dur(w.resetsInMin) : null; };

  /* ---------- renderers ---------- */
  function renderDevice(d) {
    const dv = d.device, tone = dv.status === "online" ? "ok" : dv.status === "degraded" ? "warn" : "danger";
    const txt = dv.link === "connected" ? `synced <span id="sync" class="num">${agoSec(dv.syncedAgoSec)}</span>` : dv.link === "reconnecting" ? "reconnecting…" : `offline · last seen <span class="num">${agoSec(dv.syncedAgoSec)}</span>`;
    $("#device").innerHTML = `<span class="dot ${tone}"></span><b>${dv.name}</b><span class="faint">·</span><span class="t">${txt}</span>`;
    $("#app").classList.toggle("is-offline", dv.status === "offline");
  }

  function renderAttention(d) {
    $("#attention").innerHTML = d.device.blockers.map(b => `
      <div class="attention ${b.kind === "auth" ? "danger" : ""}" role="alert">
        <div class="a-body"><div class="a-title">${b.title}</div><div class="a-sub">${b.detail}</div></div>
        <button class="btn ${b.kind === "approval" ? "primary" : ""}" data-blocker="${b.id}">${b.kind === "approval" ? "Review" : "Details"}</button>
      </div>`).join("");
  }

  /* Quota: pools are shared resources, listed as the primary module. */
  function hintHtml(d) {
    if (d.device.status === "offline") return `<div class="hint"><span class="hint-k">Dispatch</span><span>Device offline — nothing can be assigned</span></div>`;
    const cands = d.agents.filter(a => a.state !== "offline").map(a => {
      const pl = a.pools.find(p => p.active), q = pl && poolById(pl.id); if (!q) return null;
      const lvs = q.windows.map(level);
      if (lvs.includes("unknown") || lvs.includes("stale")) return null;
      if (lvs.includes("empty")) return { a, blocked: Math.max(...q.windows.filter(w => w.remaining === 0).map(w => w.resetsInMin)) };
      return { a, score: Math.min(...q.windows.map(w => w.remaining)), vals: q.windows.map(w => w.remaining) };
    }).filter(Boolean);
    const ok = cands.filter(c => c.score != null).sort((x, y) => y.score - x.score)[0];
    if (ok) return `<div class="hint"><span class="hint-k">Most headroom</span><b>${ok.a.name}</b><span class="hint-v num">${ok.vals.join(" · ")}%</span></div>`;
    const bl = cands.filter(c => c.blocked).sort((x, y) => x.blocked - y.blocked)[0];
    return bl ? `<div class="hint"><span class="hint-k">Dispatch</span><span>No agent has headroom — <b>${bl.a.name}</b> back in ${dur(bl.blocked)}</span></div>` : `<div class="hint"><span class="hint-k">Dispatch</span><span>Quota data is unverified</span></div>`;
  }

  function detailWin(w) {
    const lv = level(w), unk = lv === "unknown", cap = WIN[w.key];
    const est = unk ? "—" : `≈ ${Math.round(w.remaining / 100 * w.capTotal)} of ${w.capTotal} heavy tasks`;
    return `<div class="dw"><div class="dw-head"><b>${cap.name}</b><span class="faint">Updated ${ago(w.updatedAgoMin)}</span></div>
      <dl class="kv"><dt>Resets</dt><dd>${unk ? "Unknown" : `${clock(w.resetsInMin)} · in ${dur(w.resetsInMin)}`}</dd>
      <dt>Capacity est.</dt><dd>${est}</dd><dt>API equivalent used</dt><dd class="num">$${w.usedApi.toFixed(2)}</dd></dl>
      ${unk ? "" : sparkRem(w.trend)}<div class="spark-cap"><span>Remaining, ${cap.trend}</span><span class="num">now ${w.remaining}%</span></div></div>`;
  }
  function noteFor(q) {
    const lv = worst(q);
    const msg = { empty: "Work that needs this pool is paused and resumes automatically after reset.", critical: "Character OS avoids assigning new work to this pool.", low: "Heavy tasks may be routed to another pool.", stale: "Value may be outdated — the device has not reported recently.", unknown: "No quota information has been reported for this pool." }[lv];
    return msg ? `<div class="pool-note">${I.info}<span>${msg}</span></div>` : "";
  }
  function poolHtml(q, inSheet = false) {
    const open = state.expanded.has(q.id), lv = worst(q), flag = FLAG[lv];
    return `<div class="pool" role="button" tabindex="0" aria-expanded="${open}" data-pool="${q.id}" id="pool-${inSheet ? "s-" : ""}${q.id}">
      <div class="pool-head"><span class="pool-name">${q.name}</span><span class="pool-flag ${flag ? flag[1] : ""}">${flag ? flag[0] : ""}</span>${I.caret}</div>
      ${q.windows.map(winRow).join("")}
      <div class="pool-more"><div>${q.windows.map(detailWin).join("")}${noteFor(q)}
        <div class="clients">Shared pool · used by <b>${q.clients.join(", ")}</b></div></div></div></div>`;
  }
  function renderQuota(d) {
    $("#quota").innerHTML = `
      <div class="block-head"><h2>Quota</h2><span class="cap">Remaining · resets in</span></div>
      <div class="group">${d.quota.map(q => poolHtml(q)).join("")}${hintHtml(d)}</div>`;
  }

  function chipHtml(pl) {
    const q = poolById(pl.id); if (!q) return "";
    const lv = worst(q);
    const vals = q.windows.map(w => { const l = level(w); return `${WIN[w.key].k} <b>${l === "unknown" ? "—" : w.remaining + "%"}</b>`; }).join(" · ");
    return `<span class="chip lv-${lv}" role="link" tabindex="0" data-gopool="${q.id}" title="Open ${q.name} quota"><i class="cd"></i><span class="cn">${q.short}</span><span class="cv num">${vals}</span></span>`;
  }

  function renderAgents(d) {
    const working = d.agents.filter(a => a.state === "working").length;
    $("#agents").innerHTML = `
      <div class="block-head"><h2>Agents</h2><span class="cap">${working} of ${d.agents.length} working</span></div>
      <div class="group">${d.agents.map(a => {
        const act = a.pools.find(p => p.active);
        const task = a.state === "waiting" && a.waitingReason ? `<span style="color:var(--warn)">${a.waitingReason}</span><span class="mute"> — ${a.task}</span>`
          : a.state === "offline" ? `<span class="mute">Last task: ${a.task}</span>` : a.state === "unknown" ? `<span class="mute">Status unavailable · ${a.task}</span>` : a.task;
        return `<button class="row agent-row" data-agent="${a.id}">
          <div class="glyph">${a.glyph}<span class="pip ${pip[a.state]}"></span></div>
          <div class="row-main">
            <div class="row-title">${a.name}${a.role ? `<span class="role">${a.role}</span>` : ""}<span class="status ${agentTone[a.state]}">${agentLabel[a.state]}</span></div>
            <div class="row-sub"><span class="model">${a.model} · ${a.effort}</span>${a.device ? `<span class="faint"> · ${a.device}</span>` : ""}</div>
            <div class="task">${task}</div>
            ${act ? chipHtml(act) : ""}
          </div>${I.chev}</button>`;
      }).join("")}</div>`;
  }

  function renderProjects(d) {
    const act = d.projects.active, done = d.projects.done;
    const list = state.projTab === "active" ? act.map(p => {
      const [lbl, tone] = projStatus[p.status], r = p.status === "waiting_quota" ? resumeIn(p) : null;
      const bars = p.steps.map(s => `<i class="${s.state === "todo" ? "" : s.state}"></i>`).join("");
      return `<button class="row" data-project="${p.id}"><div class="row-main">
        <div class="row-title">${p.name}${p.status !== "running" ? `<span class="tag ${tone}">${lbl}</span>` : ""}</div>
        <div class="phases" aria-label="Stage ${p.phase + 1} of ${p.steps.length}">${bars}</div>
        <div class="p-meta"><span style="color:var(--ink);font-weight:540">${p.steps[p.phase].name}</span><span class="faint">·</span><span>${p.agent}</span><span class="faint">·</span><span>${ago(p.updatedAgoMin)}</span>${r ? `<span class="faint">·</span><span class="resume">resumes in ${r}</span>` : ""}</div>
        <div class="row-sub wrap" style="margin-top:3px">${p.summary}</div></div>${I.chev}</button>`;
    }).join("") : done.map(p => `<button class="row" data-done="${p.id}"><div class="row-main">
        <div class="row-title">${p.name}</div><div class="row-sub">${p.summary}</div></div>
        <div class="row-end"><div class="faint" style="font-size:var(--fs-meta)">${p.doneAgo}</div><div class="tag" style="margin-top:3px">${p.files.length} file${p.files.length > 1 ? "s" : ""}</div></div></button>`).join("");
    $("#projects").innerHTML = `
      <div class="block-head"><h2>Projects</h2>
        <div class="seg" role="tablist"><button role="tab" data-ptab="active" aria-selected="${state.projTab === "active"}">Active · ${act.length}</button><button role="tab" data-ptab="done" aria-selected="${state.projTab === "done"}">Done</button></div></div>
      <div class="group">${list || '<div class="blank-state">No projects yet</div>'}</div>`;
  }

  function spark(series, cls = "") {
    const w = 100, h = 26, max = Math.max(...series), min = Math.min(...series);
    const pts = series.map((v, i) => [i / (series.length - 1) * w, h - 3 - ((v - min) / (max - min || 1)) * (h - 6)]);
    const line = pts.map((p, i) => (i ? "L" : "M") + p[0].toFixed(1) + " " + p[1].toFixed(1)).join(" ");
    return `<svg class="spark ${cls}" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none"><path class="area" d="${line} L${w} ${h} L0 ${h}Z"/><path d="${line}" vector-effect="non-scaling-stroke"/></svg>`;
  }
  const sparkRem = s => spark(s, "neutral");

  function renderTelemetry(d) {
    const t = d.telemetry, off = d.device.status === "offline";
    $("#telemetry").innerHTML = `
      <div class="block-head"><h2>Today</h2><button class="link" id="btnHistory">History</button></div>
      <div class="group"><div class="tele" style="${off ? "opacity:.55" : ""}">
        <div><div class="t-label">Tokens</div><div class="t-val num">${tok(t.tokensToday)}</div><div class="t-sub">${t.tokensDeltaPct >= 0 ? "+" : ""}${t.tokensDeltaPct}% vs yesterday</div></div>
        <div><div class="t-label">API equivalent</div><div class="t-val num">$${t.apiValue.toFixed(2)}</div><div class="t-sub">Pay-as-you-go value</div></div>
        <div><div class="t-label">Cache hit</div><div class="t-val num">${t.cacheHit}<small>%</small></div><div class="t-sub">Of input tokens</div></div>
        <div><div class="t-label">Speed</div><div class="t-val num">${t.speed}<small>tok/s</small></div>${spark(t.speedSeries)}</div>
      </div></div>`;
  }

  function renderNav() {
    const items = [["Chat", I.chat], ["Workspace", I.ws], ["Memory", I.mem], ["Settings", I.set]];
    const html = items.map(([n, icn]) => `<a class="tab" href="#" data-nav="${n}" ${n === "Workspace" ? 'aria-current="page"' : ""}><span class="tab-ic">${icn}${n === "Workspace" && state.data.device.blockers.length ? '<i class="badge"></i>' : ""}</span><span>${n}</span></a>`).join("");
    $("#tabbar").innerHTML = html;
    $("#rail").innerHTML = `<div class="brand"><span class="brand-mark">C</span>Character OS</div>${html}<div class="rail-foot">Prototype v2.1</div>`;
  }

  // Bars mount at 0 and grow — a subtle entrance, also replays on scenario change.
  function animateBars(root = document) {
    requestAnimationFrame(() => requestAnimationFrame(() => root.querySelectorAll(".bar[data-v]").forEach(b => b.style.setProperty("--v", b.dataset.v))));
  }

  function render() {
    const d = state.data;
    renderDevice(d); renderAttention(d); renderQuota(d); renderAgents(d); renderProjects(d); renderTelemetry(d); renderNav();
    animateBars();
  }

  /* ---------- sheet ---------- */
  const sheet = $("#sheet"), scrim = $("#scrim");
  let lastFocus, isOpen = false;
  function openSheet(title, html) {
    lastFocus = document.activeElement;
    $("#sheetTitle").textContent = title; $("#sheetBody").innerHTML = html; $("#sheetBody").scrollTop = 0;
    sheet.style.removeProperty("--dy"); sheet.classList.remove("drag");
    sheet.classList.add("on"); scrim.classList.add("on"); sheet.setAttribute("aria-hidden", "false"); isOpen = true;
    animateBars(sheet);
    setTimeout(() => $("#sheetClose").focus({ preventScroll: true }), 30);
  }
  function closeSheet() {
    if (!isOpen) return; isOpen = false;
    sheet.style.removeProperty("--dy"); sheet.classList.remove("drag", "on"); scrim.classList.remove("on"); sheet.setAttribute("aria-hidden", "true");
    if (lastFocus && document.contains(lastFocus) && lastFocus.focus) lastFocus.focus({ preventScroll: true });
  }
  // drag-to-dismiss (bottom sheet only)
  (() => {
    let y0 = null, dy = 0;
    const down = e => { if (matchMedia("(min-width:1024px)").matches || e.target.closest("button")) return; y0 = e.clientY; dy = 0; sheet.classList.add("drag"); e.currentTarget.setPointerCapture(e.pointerId); };
    const move = e => { if (y0 == null) return; dy = Math.max(0, e.clientY - y0); sheet.style.setProperty("--dy", dy + "px"); };
    const up = () => { if (y0 == null) return; y0 = null; sheet.classList.remove("drag"); dy > 100 ? closeSheet() : sheet.style.removeProperty("--dy"); };
    ["#sheetGrab", "#sheetHead"].forEach(s => { const el = $(s); el.addEventListener("pointerdown", down); el.addEventListener("pointermove", move); el.addEventListener("pointerup", up); el.addEventListener("pointercancel", up); });
  })();

  const timeline = items => `<ul class="timeline">${items.map(a => `<li><time>${a.agoMin < 1 ? "now" : dur(a.agoMin)}</time><div>${a.text}${a.sub ? `<div class="tl-sub">${a.sub}</div>` : ""}</div></li>`).join("")}</ul>`;

  function agentSheet(a) {
    const proj = state.data.projects.active.find(p => p.name === a.project);
    const dotCls = { working: "work", idle: "ok", waiting: "warn" }[a.state] || "off";
    openSheet(a.name, `
      <div class="status ${agentTone[a.state]}" style="margin:0"><span class="dot ${dotCls}"></span>${agentLabel[a.state]}</div>
      ${a.waitingReason ? `<div class="pool-note" style="color:var(--warn)">${I.info}<span>${a.waitingReason}</span></div>` : ""}
      <dl class="kv"><dt>Model</dt><dd class="model">${a.model}</dd><dt>Reasoning</dt><dd style="text-transform:capitalize">${a.effort}</dd><dt>Project</dt><dd>${a.project || "—"}</dd>${a.device ? `<dt>Device</dt><dd>${a.device}</dd>` : ""}</dl>
      <div class="sh-title">Current task</div><div>${a.task}</div>
      <div class="sh-title">Draws on</div>
      <div class="group" style="border-radius:var(--r-md)"><div style="padding:0 var(--s3)">${a.pools.map(pl => { const q = poolById(pl.id); return `<div class="pool" style="padding:10px 0"><div class="pool-head"><span class="pool-name">${q.name}</span>${pl.active ? '<span class="tag accent" style="margin-left:auto">Current model</span>' : ""}</div>${q.windows.map(winRow).join("")}<div class="clients">Shared with <b>${q.clients.filter(c => c !== a.name).join(", ") || "no other clients"}</b></div></div>`; }).join("")}</div></div>
      <div class="sh-title">Recent activity</div>${timeline(a.activity)}
      ${proj ? `<div class="btn-row" style="margin-top:var(--s4)"><button class="btn block" data-open-project="${proj.id}">Open project</button></div>` : ""}`);
  }

  function projectSheet(p) {
    const [lbl, tone] = projStatus[p.status], r = p.status === "waiting_quota" ? resumeIn(p) : null;
    openSheet(p.name, `
      <div><span class="tag ${tone}">${lbl}</span>${r ? `<span class="resume" style="color:var(--warn);font-size:var(--fs-meta);margin-left:8px;font-weight:560">resumes in ${r}</span>` : ""}</div>
      <dl class="kv"><dt>Agent</dt><dd>${p.agent}</dd><dt>Stage</dt><dd>${p.steps[p.phase].name} · ${p.phase + 1} of ${p.steps.length}</dd><dt>Updated</dt><dd>${ago(p.updatedAgoMin)}</dd></dl>
      <div class="sh-title">Latest</div><div>${p.summary}</div>
      <div class="sh-title">Stages</div>
      <ol class="steps">${p.steps.map(s => `<li class="${s.state}"><span class="step-dot">${s.state === "done" ? I.check : ""}</span><div><div style="font-weight:580">${s.name}</div>${s.note ? `<div class="mute" style="font-size:var(--fs-meta)">${s.note}</div>` : ""}</div></li>`).join("")}</ol>
      <div class="btn-row" style="margin-top:var(--s4)"><button class="btn block" data-toast="Opening in Chat…">Discuss in Chat</button></div>`);
  }

  function doneSheet(p) {
    openSheet(p.name, `
      <div class="mute">${p.summary}</div><div class="faint" style="font-size:var(--fs-meta);margin-top:4px">Completed ${p.doneAgo}</div>
      <div class="sh-title">Deliverables</div>
      ${p.files.map(f => `<button class="file" data-toast="Downloading ${f.name}…"><span class="f-ic">${f.kind}</span><span class="f-main"><div class="f-name">${f.name}</div><div class="faint" style="font-size:var(--fs-meta)">${f.size}</div></span>${I.chev}</button>`).join("")}`);
  }

  function blockerSheet(b) {
    const approval = b.kind === "approval";
    openSheet(b.title, `
      <div class="mute">${b.detail}</div>
      <dl class="kv">${b.agent ? `<dt>Agent</dt><dd>${b.agent}</dd>` : ""}${b.project ? `<dt>Project</dt><dd>${b.project}</dd>` : ""}<dt>Waiting</dt><dd>3 min</dd></dl>
      ${approval ? `<div class="pool-note">${I.info}<span>Runs on your MacBook Air with your user permissions.</span></div>
      <div class="btn-row" style="margin-top:var(--s5)"><button class="btn block" data-resolve="Denied">Deny</button><button class="btn primary block" data-resolve="Approved">Approve</button></div>` :
      `<div class="btn-row" style="margin-top:var(--s5)"><button class="btn block" data-resolve="Retrying connection…">${b.kind === "auth" ? "Retry connection" : "Got it"}</button></div>`}`);
  }

  function historySheet() {
    const t = state.data.telemetry, max = Math.max(...t.history.map(h => h.v));
    openSheet("Usage history", `
      <div class="t-label" style="margin-top:4px">Tokens per day (M)</div>
      <div class="hist">${t.history.map(h => `<div><i style="height:${h.v / max * 100}%"></i><span>${h.d}</span></div>`).join("")}</div>
      <div class="sh-title">Today by agent</div>
      <div class="mix">${t.byAgent.map((a, i) => `<i style="width:${a.pct}%;background:${i ? "var(--surface-3)" : "var(--accent)"}"></i>`).join("")}</div>
      <div style="display:flex;gap:16px;font-size:var(--fs-meta)" class="mute">${t.byAgent.map(a => `<span>${a.name} ${a.pct}%</span>`).join("")}</div>
      <div class="btn-row" style="margin-top:var(--s5)"><button class="btn block" data-toast="Full history opens in Settings → Usage">Open full history</button></div>`);
  }

  /* ---------- helpers ---------- */
  let tt;
  function toast(msg) { const el = $("#toast"); el.textContent = msg; el.classList.add("on"); clearTimeout(tt); tt = setTimeout(() => el.classList.remove("on"), 1800); }

  function gotoPool(id) {
    closeSheet(); state.expanded.add(id);
    const el = $("#pool-" + id); if (!el) return;
    el.setAttribute("aria-expanded", "true");
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    el.classList.remove("flash"); void el.offsetWidth; el.classList.add("flash");
  }

  function setTheme(t) {
    document.documentElement.dataset.theme = t;
    $("#btnTheme").innerHTML = t === "dark" ? I.sun : I.moon;
    document.querySelector('meta[name="theme-color"]').content = t === "dark" ? "#0d0e10" : "#f5f5f3";
    try { localStorage.setItem("cos-theme", t); } catch (e) {}
  }
  let saved = null; try { saved = localStorage.getItem("cos-theme"); } catch (e) {}
  setTheme(saved || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"));
  $("#btnTheme").onclick = () => setTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark");
  $("#btnRefresh").innerHTML = I.refresh; $("#sheetClose").innerHTML = I.close; $("#btnProto").innerHTML = I.proto;

  /* ---------- scenarios (prototype only) ---------- */
  function renderProto() {
    $("#protoMenu").innerHTML = `<div class="cap">PROTOTYPE · SCENARIO</div>` + Object.entries(MOCK.scenarios).map(([k, s]) => `<button data-scn="${k}" aria-pressed="${k === state.scenario}">${s.label}${k === state.scenario ? "<span>✓</span>" : ""}</button>`).join("");
  }
  $("#btnProto").onclick = e => { e.stopPropagation(); $("#protoMenu").classList.toggle("on"); };
  document.addEventListener("click", e => { if (!e.target.closest("#proto")) $("#protoMenu").classList.remove("on"); });
  let startedAt = Date.now();
  function setScenario(k) { state.scenario = k; state.data = MOCK.build(k); closeSheet(); render(); renderProto(); startedAt = Date.now(); }

  /* ---------- events ---------- */
  $("#sheetClose").addEventListener("click", e => { e.stopPropagation(); closeSheet(); });
  scrim.addEventListener("click", closeSheet);
  $("#btnRefresh").addEventListener("click", e => { const b = e.currentTarget; b.classList.remove("spin"); void b.offsetWidth; b.classList.add("spin"); startedAt = Date.now(); state.data.device.syncedAgoSec = 0; toast("Synced"); });

  document.addEventListener("click", e => {
    const t = e.target.closest("[data-gopool],[data-agent],[data-project],[data-done],[data-pool],[data-blocker],[data-ptab],[data-scn],[data-toast],[data-resolve],[data-open-project],#btnHistory,[data-nav]");
    if (!t) return;
    const d = state.data;
    if (t.dataset.gopool) { e.stopPropagation(); gotoPool(t.dataset.gopool); }
    else if (t.matches("[data-nav]")) { e.preventDefault(); if (t.dataset.nav !== "Workspace") toast(`${t.dataset.nav} is outside this prototype`); }
    else if (t.dataset.agent) agentSheet(d.agents.find(a => a.id === t.dataset.agent));
    else if (t.dataset.openProject) projectSheet(d.projects.active.find(p => p.id === t.dataset.openProject));
    else if (t.dataset.project) projectSheet(d.projects.active.find(p => p.id === t.dataset.project));
    else if (t.dataset.done) doneSheet(d.projects.done.find(p => p.id === t.dataset.done));
    else if (t.dataset.pool) { if (t.closest("#sheet")) return; const id = t.dataset.pool; state.expanded.has(id) ? state.expanded.delete(id) : state.expanded.add(id); t.setAttribute("aria-expanded", state.expanded.has(id)); }
    else if (t.dataset.blocker) blockerSheet(d.device.blockers.find(b => b.id === t.dataset.blocker));
    else if (t.dataset.ptab) { state.projTab = t.dataset.ptab; renderProjects(d); }
    else if (t.dataset.scn) { setScenario(t.dataset.scn); $("#protoMenu").classList.remove("on"); }
    else if (t.dataset.resolve) {
      closeSheet(); toast(t.dataset.resolve);
      if (/Approved|Denied/.test(t.dataset.resolve)) { d.device.blockers = []; d.agents.forEach(a => { if (a.state === "waiting") { a.state = "working"; a.waitingReason = null; } }); d.projects.active.forEach(p => { if (p.status === "waiting_approval") { p.status = "running"; p.steps.forEach(s => { if (s.state === "hold") s.state = "now"; }); } }); render(); }
    }
    else if (t.dataset.toast) toast(t.dataset.toast);
    else if (t.id === "btnHistory") historySheet();
  });
  document.addEventListener("keydown", e => {
    if (e.key === "Escape") closeSheet();
    if ((e.key === "Enter" || e.key === " ") && e.target.matches("[data-pool],[data-gopool]")) { e.preventDefault(); e.target.click(); }
  });
  addEventListener("scroll", () => $("#topbar").classList.toggle("scrolled", scrollY > 4), { passive: true });

  setInterval(() => {
    const el = $("#sync"); if (!el || state.data.device.link !== "connected") return;
    el.textContent = agoSec(state.data.device.syncedAgoSec + Math.floor((Date.now() - startedAt) / 1000));
  }, 1000);

  const q = new URLSearchParams(location.search).get("scenario");
  if (new URLSearchParams(location.search).get("open") === "1") MOCK.base.quota.forEach(x => state.expanded.add(x.id));
  setScenario(q && MOCK.scenarios[q] ? q : "normal");
})();
