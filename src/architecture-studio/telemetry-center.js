"use strict";
// Unified Telemetry & Quota Center for Organization Studio.
// Directly inherits design/org-studio/telemetry.js layout, cards, dot-grid surface, and controls,
// backed 100% by real telemetry, quota-view-model, quota-api-reference, and live session snapshots.
window.createTelemetryCenter = function ({ call, current, ic, esc, L, notify }) {
  const surfaceEl = () => document.getElementById("surface");
  const RANGES = [
    { id: "5m", zh: "5 分钟", en: "5m" },
    { id: "1h", zh: "1 小时", en: "1h" },
    { id: "6h", zh: "6 小时", en: "6h" },
    { id: "1d", zh: "24 小时", en: "24h" },
    { id: "7d", zh: "7 天", en: "7d" },
    { id: "30d", zh: "30 天", en: "30d" },
  ];
  const filters = { projectId: "", client: "", model: "", range: "7d", metric: "total", mode: "bucket" };
  let open = false;
  let snap = null;
  let loading = false;
  let pollTimer = null;

  const unk = () => L("未知", "Unknown");
  const num = n => n == null || !Number.isFinite(n) ? unk() : n >= 1e6 ? (n / 1e6).toFixed(2) + "M" : n >= 1000 ? (n / 1000).toFixed(1) + "k" : n.toLocaleString();
  const axisNum = n => n == null || !Number.isFinite(n) ? "—" : n >= 1e6 ? (n / 1e6).toFixed(1) + "M" : n >= 1000 ? (n / 1000).toFixed(1) + "k" : String(Math.round(n));

  function fmtReset(resetAt) {
    if (!Number.isFinite(resetAt)) return unk();
    const diff = resetAt - Date.now();
    if (diff <= 0) return L("即将重置", "Resetting");
    const mins = Math.round(diff / 60000);
    if (mins < 60) return L(`${mins}m 后重置`, `${mins}m to reset`);
    const hrs = Math.floor(mins / 60), remM = mins % 60;
    if (hrs < 24) return L(`${hrs}h${remM ? ` ${remM}m` : ""} 后重置`, `${hrs}h${remM ? ` ${remM}m` : ""} to reset`);
    const days = Math.floor(hrs / 24), remH = hrs % 24;
    return L(`${days}d${remH ? ` ${remH}h` : ""} 后重置`, `${days}d${remH ? ` ${remH}h` : ""} to reset`);
  }

  function aiLogoHtml(id, size = 23) {
    const isCodex = String(id).includes("codex");
    const isAgy = String(id).includes("antigravity");
    const bg = isCodex ? "#10a37f" : isAgy ? "#4a7cf6" : "#8a5cf5";
    const ch = isCodex ? "C" : isAgy ? "A" : "G";
    return `<span class="ai-logo" style="width:${size}px;height:${size}px;font-size:${Math.round(size * 0.5)}px;background:${bg}">${ch}</span>`;
  }

  function quotaCardHtml(row) {
    const titles = {
      codex: "Codex",
      "antigravity-gemini": "Antigravity · Gemini",
      "antigravity-claude-gpt": "Antigravity · Claude / GPT",
      "gemini-chat": "Gemini",
    };
    const title = titles[row.id] || row.groupLabel || row.id;
    const renderSlot = (label, slot) => {
      if (!slot || slot.kind !== "value") {
        const msg = slot?.disabled ? L("已停用", "Disabled") : unk();
        return `<div class="quota-line"><span>${label}</span><div class="qbar"><i style="width:0%"></i></div><b>${msg}</b><small>${unk()}</small></div>`;
      }
      const pct = Math.max(0, Math.min(100, Number(slot.remaining)));
      const resetTxt = slot.expired ? L("已过期", "Expired") : slot.resetAt ? fmtReset(slot.resetAt) : (slot.stale ? L("数据较旧", "Stale") : unk());
      const cls = pct <= 15 ? "low" : "";
      return `<div class="quota-line"><span>${label}</span><div class="qbar ${cls}"><i style="width:${pct}%"></i></div><b>${pct}%</b><small>${esc(resetTxt)}</small></div>`;
    };
    return `<section class="tile">
      <div class="card-top">${aiLogoHtml(row.id, 23)}<b>${esc(title)}</b>${row.stale ? `<span class="badge warn" style="margin-left:auto">${L("已陈旧", "Stale")}</span>` : ""}</div>
      ${row.unknown
        ? `<p class="note">${L("尚未采集到额度信号 · 额度未知", "No quota signal observed yet · Unknown")}</p>`
        : renderSlot(L("5 小时", "5 hr"), row.shortWindow) + renderSlot(L("每周", "Week"), row.weeklyWindow)}
    </section>`;
  }

  function filterPicker(key, label, items) {
    const curVal = filters[key];
    const activeLabel = items.find(([k]) => k === curVal)?.[1];
    return `<details class="picker"><summary>${esc(activeLabel || label)}${ic("chev", 13)}</summary><div class="pick-list">
      ${[["", label], ...items].map(([k, t]) => `<button type="button" class="row-item ${k === curVal ? "cur" : ""}" data-tele-filter="${key}" data-v="${esc(k)}">${esc(t)}</button>`).join("")}
    </div></details>`;
  }

  function fmtBucketTime(at, range) {
    if (!Number.isFinite(at)) return "";
    const d = new Date(at);
    if (range === "7d" || range === "30d") return `${d.getMonth() + 1}/${d.getDate()}`;
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  }

  function trendHtml(cons, live, speedInfo) {
    const metric = filters.metric;
    const isSpeed = metric === "speed";
    const mode = isSpeed ? "bucket" : filters.mode;
    const pts = isSpeed
      ? (live?.series || []).map(p => ({ at: p.at, value: p.value, hasData: p.value != null }))
      : (cons?.points || []).filter(p => !p.isFuture);

    let values;
    if (isSpeed) {
      values = pts.map(p => p.value);
    } else if (metric === "requests") {
      values = pts.map(p => mode === "cumulative" ? (p.cumulativeRequests > 0 ? p.cumulativeRequests : null) : (p.requests > 0 ? p.requests : null));
    } else {
      values = pts.map(p => mode === "cumulative" ? p.cumulative : p.value);
    }

    const known = values.filter(v => v != null && Number.isFinite(v));
    const max = Math.max(1, ...known), top = Math.ceil(max / 4) * 4;
    const nPts = pts.length || 1;
    const x = i => nPts <= 1 ? 400 : 12 + 776 * i / (nPts - 1);
    const y = v => 154 - 140 * ((v ?? 0) / top);
    const coords = values.map((v, i) => [x(i), y(v), v, pts[i]?.at]);
    const pathPts = coords.filter(c => c[2] != null);
    const path = pathPts.length ? "M" + pathPts.map(p => `${p[0]},${p[1]}`).join(" L") : "";
    const tickCount = Math.min(nPts, nPts <= 7 ? nPts : 6);
    const tickIdx = Array.from({ length: tickCount }, (_, i) => tickCount <= 1 ? 0 : Math.round(i * (nPts - 1) / (tickCount - 1)));
    const fmtTip = v => v == null ? unk() : isSpeed ? `${Number(v).toFixed(1)} tok/s` : Math.round(v).toLocaleString();

    const modeSeg = isSpeed
      ? `<span class="trend-tag">${esc(speedInfo.tag || L("近 60 秒实时流", "Live 60s stream"))}</span>`
      : `<div class="seg s">${[["bucket", L("分时段", "Per interval")], ["cumulative", L("累计", "Cumulative")]].map(([k, l]) =>
          `<button type="button" class="${mode === k ? "on" : ""}" data-tele-mode="${k}">${l}</button>`).join("")}</div>`;

    const bars = !isSpeed && mode === "bucket"
      ? coords.map(([px, py, v, at]) => {
          if (v == null) return "";
          const bw = Math.max(4, Math.min(24, Math.floor(620 / nPts)));
          const bh = Math.max(1, 154 - py);
          return `<rect x="${px - bw / 2}" y="${py}" width="${bw}" height="${bh}" rx="3" fill="var(--accent-soft)" stroke="var(--accent-ring)" stroke-width="1"><title>${esc(fmtBucketTime(at, filters.range))} · ${esc(fmtTip(v))}</title></rect>`;
        }).join("")
      : (path ? `<path d="${path}L${pathPts[pathPts.length - 1][0]},154L${pathPts[0][0]},154Z" fill="var(--accent-soft)"/>` : "");

    return `<div class="trend-head"><b>${L("使用趋势", "Usage trend")}</b>
      <div class="trend-ctrls">
        ${modeSeg}
        <div class="seg s">${[["total", L("Token 消耗", "Tokens")], ["speed", L("实时速度", "Live tok/s")], ["requests", L("请求数", "Requests")]].map(([k, l]) =>
          `<button type="button" class="${metric === k ? "on" : ""}" data-tele-metric="${k}">${l}</button>`).join("")}</div>
      </div></div>
      ${known.length ? `<div class="plot">
        <div class="scale">${[1, 0.75, 0.5, 0.25, 0].map(i => `<small>${axisNum(i * top)}</small>`).join("")}</div>
        <svg viewBox="0 0 800 160" preserveAspectRatio="none" aria-label="${esc(metric)}">
          ${[14, 49, 84, 119, 154].map(yy => `<path d="M0 ${yy}H800" stroke="var(--line)"/>`).join("")}
          ${bars}
          ${path ? `<path d="${path}" fill="none" vector-effect="non-scaling-stroke" stroke="var(--accent)" stroke-width="2.2" stroke-linejoin="round"/>` : ""}
          ${pathPts.length <= 36 ? pathPts.map(([px, py, v, at]) => `<circle cx="${px}" cy="${py}" r="3.4" fill="var(--surface)" stroke="var(--accent)" stroke-width="2"><title>${esc(fmtBucketTime(at, filters.range))} · ${esc(fmtTip(v))}</title></circle>`).join("") : ""}
        </svg>
        <div class="time-axis">${tickIdx.map(idx => `<small>${esc(fmtBucketTime(pts[idx]?.at, isSpeed ? "5m" : filters.range))}</small>`).join("")}</div>
      </div>` : `<p class="empty-chart">${isSpeed
        ? L("当前无活跃流式生成样本 · 实时速度未知", "No active streaming samples right now · Live speed unknown")
        : L("当前时间范围和筛选下暂无记录", "No recorded telemetry samples in this range")}</p>`}`;
  }

  function resolveSpeed(snapData) {
    const liveRate = snapData?.live?.rate;
    if (Number.isFinite(liveRate) && liveRate > 0) {
      return { value: `${liveRate.toFixed(1)} tok/s`, sub: L("实时流式速度", "Live streaming"), tag: L("实时流式", "Live stream") };
    }
    const gen = snapData?.generationSpeed;
    if (gen && Number.isFinite(gen.value) && gen.value > 0) {
      const sub = gen.accuracy === "native" || gen.accuracy === "measured"
        ? L("请求实测均速", "Measured average")
        : L("估算均速", "Estimated average");
      return { value: `${gen.value.toFixed(1)} tok/s`, sub, tag: sub };
    }
    return { value: unk(), sub: L("暂无速率样本", "No rate samples"), tag: L("近 60 秒实时流", "Live 60s stream") };
  }

  function activeAgentsHtml(snapData) {
    const d = current();
    const masActive = [];
    if (d?.run && ["queued", "running"].includes(d.run.state)) {
      for (const task of d.run.tasks || []) {
        if (!["running", "awaiting-native", "awaiting-approval"].includes(task.state)) continue;
        const inst = d.run.instances?.find(a => a.id === task.recipient);
        const role = d.revision?.roles?.find(r => r.id === inst?.binding?.key) || d.project?.roles?.find(r => r.id === inst?.binding?.key);
        const model = inst?.pinnedModel?.model || role?.model || unk();
        masActive.push(`<div class="srow">${window.OrgCatalog.avatarHtml({ name: role?.name || "Agent" }, 25)}
          <div class="grow"><b>${esc(role?.name || "Agent")} · ${esc(d.project?.name || "")}</b>
          <small>${esc(model)} · ${esc(task.name || task.state)}</small></div></div>`);
      }
    }
    const liveActive = (snapData?.live?.items || []).filter(x => x.active).map(item =>
      `<div class="srow">${aiLogoHtml(item.agent, 24)}
        <div class="grow"><b>${esc(item.client || item.agent)}${item.project ? ` · ${esc(item.project)}` : ""}</b>
        <small>${esc(item.model || unk())}${item.rate?.value != null ? ` · ${item.rate.value.toFixed(1)} tok/s` : ` · ${L("运行中", "Active")}`}</small></div></div>`
    );
    return [...masActive, ...liveActive].join("") || `<p class="note">${L("当前没有正在执行的 Agent", "No agents currently active")}</p>`;
  }

  function externalSessionsHtml(snapData) {
    const list = snapData?.externalSessions || [];
    if (!list.length) return `<p class="note">${L("未检测到外部客户端会话", "No external client sessions detected")}</p>`;
    return list.slice(0, 10).map(s => {
      const tokText = s.tokensTotal != null ? `${num(s.tokensTotal)} Tokens` : L("Token 用量未知", "Token usage unknown");
      const statusLbl = s.active ? L("运行中", "Active") : L("空闲", "Idle");
      const title = [s.client || s.agent, s.project || L("未归属目录", "Unattributed workspace")].join(" · ");
      return `<details class="external"><summary>${aiLogoHtml(s.agent, 24)}<span class="grow">${esc(title)}</span><small>${esc(statusLbl)}</small>${ic("chevr", 14)}</summary>
        <p>${esc(s.model || unk())} · ${esc(tokText)}</p></details>`;
    }).join("");
  }

  function render() {
    const el = surfaceEl();
    if (!el) return;
    if (!open) {
      el.className = "";
      el.innerHTML = "";
      return;
    }
    const scroll = el.querySelector(".tele-page")?.scrollTop || 0;
    const cons = snap?.consumption || null;
    const tokens = cons?.tokens || {};
    const total = tokens.total ?? null;
    const reqCount = cons?.hasData ? cons.recordCount : null;
    const speed = resolveSpeed(snap);
    const apiCharges = snap?.apiChargesUsd != null ? `$${Number(snap.apiChargesUsd).toFixed(2)}` : unk();
    const subRef = snap?.subscriptionRef;
    const subValue = subRef?.usd != null
      ? `$${subRef.usd.toFixed(2)}`
      : subRef?.pricedSubtotalUSD != null
        ? `$${subRef.pricedSubtotalUSD.toFixed(2)}*`
        : unk();
    const subNote = subRef?.unpricedRecords > 0
      ? L(`仅统计已定价模型（${subRef.pricedRecords}/${subRef.totalRecords}）`, `Priced models only (${subRef.pricedRecords}/${subRef.totalRecords})`)
      : L("按公开标准文本费率参考估算", "Public text-tariff reference estimate");

    // Disjoint Token Breakdown: NEVER double-count cached inside input or reasoning inside output!
    const uncached = tokens.uncached ?? (tokens.input != null && tokens.cached == null ? tokens.input : null);
    const cached = tokens.cached ?? null;
    const reasoning = tokens.reasoning ?? null;
    const visibleOutput = tokens.output != null
      ? (reasoning != null && reasoning <= tokens.output ? tokens.output - reasoning : tokens.output)
      : null;
    const parts = [
      [L("未缓存输入", "Uncached input"), uncached, "var(--part0)"],
      [L("缓存输入", "Cached input"), cached, "var(--part1)"],
      [L("可见输出", "Output"), visibleOutput, "var(--part2)"],
      [L("推理", "Reasoning"), reasoning, "var(--part3)"],
    ];
    const partSum = parts.reduce((s, [, v]) => s + (v || 0), 0);
    const cacheRate = cons?.cacheRate != null ? `${(cons.cacheRate * 100).toFixed(1)}%` : unk();

    const quotas = snap?.quotas || [];
    const projOpts = (cons?.options?.projectId || []).filter(([id, name]) => id && name);
    const agentOpts = (cons?.options?.client || []).map(([id, name]) => [id, name || id]);
    const modelOpts = (cons?.options?.model || []).map(([id, name]) => [id, name || id]);

    const stats = [
      [L("Token 总量", "Total tokens"), num(total), cons?.partialCoverage ? L("覆盖不完整", "Partial range") : ""],
      [L("生成速度", "Generation"), speed.value, speed.sub],
      [L("请求数", "Requests"), num(reqCount), ""],
      [L("API 实际费用", "API charges"), apiCharges, apiCharges === unk() ? L("未上报账单", "Unreported") : ""],
      [L("订阅等效价值 · 估算", "Subscription · est."), subValue, subNote],
    ];

    el.className = "show";
    el.innerHTML = `<header class="page-head">
      <button type="button" class="btn ghost" data-tele-act="close">${ic("back", 16)}${L("返回组织", "Back to team")}</button>
      <i></i><b>${L("遥测与额度", "Telemetry & Quota")}</b>
      <button type="button" class="btn sm ghost" style="margin-left:auto" data-tele-act="refresh" ${loading ? "disabled" : ""}>${ic("refresh", 13)}${loading ? L("刷新中…", "Refreshing…") : L("刷新额度", "Refresh quotas")}</button>
    </header>
    <main class="tele-page"><div class="tele-inner">
      <div class="trend-head"><h2>${L("订阅剩余额度", "Subscription quota")}</h2>
        <small>${L("账户范围（不受下方项目筛选影响）· 未知数据明确显示「未知」，不使用零值", "Account-wide (independent of filters) · Unknown values show “Unknown”, never fake zeros")}</small></div>
      <div class="pools">${quotas.length ? quotas.map(quotaCardHtml).join("") : `<section class="tile"><p class="note">${L("正在读取本机订阅额度…", "Loading local subscription quotas…")}</p></section>`}</div>

      <div class="filters"><h2>${L("用量与费用", "Usage & cost")}</h2>
        ${filterPicker("projectId", L("所有项目", "All projects"), projOpts)}
        ${filterPicker("client", L("所有 Agent", "All agents"), agentOpts)}
        ${filterPicker("model", L("所有模型", "All models"), modelOpts)}
        <div class="seg">${RANGES.map(r => `<button type="button" class="${filters.range === r.id ? "on" : ""}" data-tele-range="${r.id}">${L(r.zh, r.en)}</button>`).join("")}</div>
      </div>

      <section class="tile stats">
        <div class="stats-row">${stats.map(([lbl, val, sub]) => `<div><small>${esc(lbl)}</small><strong class="${val === unk() ? "is-unk" : ""}">${esc(val)}</strong>${sub ? `<div class="tele-subnote">${esc(sub)}</div>` : ""}</div>`).join("")}</div>
        <div class="stats-body">
          <div>${trendHtml(cons, snap?.live, speed)}</div>
          <div class="parts"><b>${L("Token 构成", "Token breakdown")}</b>
            <div class="part-bar">${parts.map(([, v, c]) => `<i style="width:${partSum && v ? (v / partSum * 100) : 0}%;background:${c}"></i>`).join("")}</div>
            ${parts.map(([lbl, v, c]) => `<div><i style="background:${c}"></i><span class="grow">${esc(lbl)}</span><b class="${v == null ? "is-unk" : ""}">${esc(num(v))}</b></div>`).join("")}
            <div class="cache-hit"><span class="grow">${L("缓存命中率", "Cache hit rate")}</span><b class="${cacheRate === unk() ? "is-unk" : ""}">${esc(cacheRate)}</b></div>
          </div>
        </div>
      </section>

      <div class="tele-bottom">
        <section class="tile"><b>${L("当前活跃 Agent", "Active agents")}</b><div id="activeAgents">${activeAgentsHtml(snap)}</div></section>
        <section class="tile"><b>${L("外部客户端会话 · 只读", "External client sessions · Read-only")}</b>${externalSessionsHtml(snap)}</section>
      </div>
    </div></main>`;
    const page = el.querySelector(".tele-page");
    if (page) page.scrollTop = scroll;
  }

  async function load(nudge = true) {
    if (!open) return;
    loading = true;
    try {
      const f = {};
      if (filters.projectId) f.projectId = filters.projectId;
      if (filters.client) f.client = filters.client;
      if (filters.model) f.model = filters.model;
      snap = await call("telemetry-snapshot", { range: filters.range, filters: f, nudge });
    } catch (e) {
      notify?.(e.message);
    } finally {
      loading = false;
      if (open) render();
    }
  }

  function show() {
    open = true;
    render();
    void load(true);
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = setInterval(() => { if (open && !document.hidden) void load(false); }, 4000);
  }

  function close() {
    open = false;
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
    render();
  }

  document.addEventListener("click", e => {
    const el = e.target.closest("[data-tele-act],[data-tele-filter],[data-tele-range],[data-tele-metric],[data-tele-mode]");
    if (!el || !open) return;
    if (el.dataset.teleAct === "close") return close();
    if (el.dataset.teleAct === "refresh") {
      loading = true; render();
      void call("telemetry-refresh").catch(() => {}).finally(() => load(true));
      return;
    }
    if (el.dataset.teleFilter) {
      filters[el.dataset.teleFilter] = el.dataset.v || "";
      void load(false);
      return;
    }
    if (el.dataset.teleRange) { filters.range = el.dataset.teleRange; void load(false); return; }
    if (el.dataset.teleMetric) { filters.metric = el.dataset.teleMetric; render(); return; }
    if (el.dataset.teleMode) { filters.mode = el.dataset.teleMode; render(); return; }
  });
  document.addEventListener("pointerdown", e => {
    if (!open) return;
    for (const d of document.querySelectorAll("#surface .picker[open]")) if (!d.contains(e.target)) d.open = false;
  });
  document.addEventListener("keydown", e => {
    if (open && e.key === "Escape") { e.preventDefault(); close(); }
  });

  return { show, close, isOpen: () => open, render };
};
