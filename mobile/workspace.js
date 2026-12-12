"use strict";

const { node, row, card, muted, button, label, title, formatTime, picker, prose, statusText } = require("./ui");
const { icon, sparkline } = require("./icons");
const { describeScope } = require("./scopes");
const {
  formatDurationMin,
  formatAgoSec,
  formatAgoMs,
  formatTokens,
  formatLocalClock,
  quotaWindowLevel,
  localizeIntelReason,
  adaptUsageHistory,
  adaptWorkspaceViewModel,
} = require("./workspace-adapter");

const projectRoute = id => "/projects/" + encodeURIComponent(id);
const ordinary = name => String(name || "").replace(/[^\p{Letter}\p{Number}._() -]/gu, "_").slice(0, 160) || "artifact";

const wsState = {
  expandedPools: new Set(),
  projTab: "active",
  projectDetails: Object.create(null),
  windowIntel: Object.create(null),
  windowTrend: Object.create(null),
  loadingPools: new Set(),
  activityMap: Object.create(null),
  pendingPlans: [],
  prevBars: new Map(),
  activeSheet: null, // { kind, id }
  latestVm: null,
  latestBag: null,
};

const AGENT_STATUS_TEXT = {
  working: "工作中",
  idle: "空闲",
  waiting: "等待确认",
  offline: "离线",
  unknown: "未知",
};
const AGENT_TONE = { working: "work", idle: "ok", waiting: "warn", offline: "", unknown: "" };
const AGENT_PIP = { working: "work", idle: "idle", waiting: "wait", offline: "off", unknown: "off" };

let sheetWired = false;
let sheetOpen = false;
let lastFocus = null;
let toastTimer = null;
let syncTicker = null;

function toast(msg) {
  const el = document.querySelector("#ws-toast");
  if (!el) return;
  el.textContent = msg;
  el.classList.add("on");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("on"), 2000);
}

function getSheetElements() {
  return {
    sheet: document.querySelector("#ws-sheet"),
    scrim: document.querySelector("#ws-scrim"),
    grab: document.querySelector("#ws-sheet-grab"),
    head: document.querySelector("#ws-sheet-head"),
    titleEl: document.querySelector("#ws-sheet-title"),
    closeBtn: document.querySelector("#ws-sheet-close"),
    body: document.querySelector("#ws-sheet-body"),
  };
}

function wireSheetOnce() {
  if (sheetWired) return;
  const { sheet, scrim, grab, head, closeBtn } = getSheetElements();
  if (!sheet || !scrim || !closeBtn) return;
  sheetWired = true;
  closeBtn.replaceChildren(icon("close", 16));

  closeBtn.addEventListener("click", e => {
    e.stopPropagation();
    closeWorkspaceSheet();
  });
  scrim.addEventListener("click", () => closeWorkspaceSheet());

  document.addEventListener("keydown", e => {
    if (e.key === "Escape" && sheetOpen) {
      const topDialog = document.querySelector("#dialog");
      if (topDialog?.open) return;
      e.preventDefault();
      closeWorkspaceSheet();
    }
  });

  // Touch / pointer drag-to-dismiss on mobile & tablet bottom sheet
  let y0 = null;
  let dy = 0;
  const down = e => {
    if (!sheetOpen || matchMedia("(min-width: 1024px)").matches || e.target.closest("button")) return;
    y0 = e.clientY;
    dy = 0;
    sheet.classList.add("drag");
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch {}
  };
  const move = e => {
    if (y0 == null) return;
    dy = Math.max(0, e.clientY - y0);
    sheet.style.setProperty("--dy", dy + "px");
  };
  const up = () => {
    if (y0 == null) return;
    y0 = null;
    sheet.classList.remove("drag");
    if (dy > 90) closeWorkspaceSheet();
    else sheet.style.removeProperty("--dy");
  };
  for (const el of [grab, head]) {
    if (!el) continue;
    el.addEventListener("pointerdown", down);
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
  }
}

function openSheet(heading, contents, meta = null, preserveScroll = false) {
  wireSheetOnce();
  const { sheet, scrim, titleEl, closeBtn, body } = getSheetElements();
  if (!sheet || !body) return;
  const wasOpen = sheetOpen;
  if (!wasOpen) lastFocus = document.activeElement;
  const prevTop = preserveScroll ? body.scrollTop : 0;
  wsState.activeSheet = meta;
  titleEl.textContent = heading;
  body.replaceChildren(...[contents].flat(Infinity).filter(Boolean));
  body.scrollTop = prevTop;
  sheet.style.removeProperty("--dy");
  sheet.classList.remove("drag");
  sheet.classList.add("on");
  scrim.classList.add("on");
  sheet.setAttribute("aria-hidden", "false");
  sheetOpen = true;
  animateBars(body, "sheet");
  if (!wasOpen) {
    setTimeout(() => closeBtn.focus({ preventScroll: true }), 30);
  }
}

function closeWorkspaceSheet() {
  const { sheet, scrim } = getSheetElements();
  if (!sheet || !sheetOpen) return;
  sheetOpen = false;
  wsState.activeSheet = null;
  sheet.style.removeProperty("--dy");
  sheet.classList.remove("drag", "on");
  scrim?.classList.remove("on");
  sheet.setAttribute("aria-hidden", "true");
  if (lastFocus && document.contains(lastFocus) && typeof lastFocus.focus === "function") {
    lastFocus.focus({ preventScroll: true });
  }
}

function animateBars(root = document, scopePrefix = "main") {
  const bars = root.querySelectorAll(".bar[data-v]");
  bars.forEach(bar => {
    const key = scopePrefix + ":" + (bar.dataset.bkey || "");
    const prev = wsState.prevBars.has(key) ? wsState.prevBars.get(key) : "0";
    bar.style.setProperty("--v", String(prev));
  });
  requestAnimationFrame(() => requestAnimationFrame(() => {
    bars.forEach(bar => {
      const target = bar.dataset.v || "0";
      const key = scopePrefix + ":" + (bar.dataset.bkey || "");
      bar.style.setProperty("--v", target);
      if (bar.dataset.bkey) wsState.prevBars.set(key, target);
    });
  }));
}

function kvList(pairs) {
  const dl = node("dl", { className: "ws-kv" });
  for (const item of pairs) {
    if (!item) continue;
    const [k, v, cls] = item;
    dl.append(node("dt", {}, k), node("dd", cls ? { className: cls } : {}, v));
  }
  return dl;
}

function buildBar(win, poolId) {
  const bar = node("div", {
    className: "bar ticked",
    "data-v": String(win.remaining ?? 0),
    "data-bkey": `${poolId}:${win.key}`,
    role: "meter",
    "aria-valuemin": "0",
    "aria-valuemax": "100",
    ...(win.remaining != null ? { "aria-valuenow": String(win.remaining) } : {}),
    "aria-label": win.remaining == null ? "剩余额度未知" : `剩余 ${win.remaining}%`,
  }, node("i"));
  bar.style.setProperty("--ticks", String(win.ticks || 1));
  return bar;
}

function buildWinRow(win, poolId) {
  const lv = quotaWindowLevel(win);
  const unk = lv === "unknown";
  let resetLabel = "—";
  let noArrow = false;
  if (unk) {
    noArrow = true;
    resetLabel = win.disabled ? "未启用" : "—";
  } else if (lv === "expired") {
    noArrow = true;
    resetLabel = "待刷新";
  } else if (win.resetsInMin != null) {
    resetLabel = formatDurationMin(win.resetsInMin);
  } else {
    noArrow = true;
  }

  const pct = node("span", { className: "win-pct num" });
  if (unk) pct.textContent = "—";
  else pct.append(String(win.remaining), node("small", {}, "%"));

  return node("div", { className: `win lv-${lv}` },
    node("span", { className: "win-k" }, win.shortLabel),
    buildBar(win, poolId),
    pct,
    node("span", { className: "win-reset num" + (noArrow ? " none" : "") }, resetLabel),
  );
}

function buildWindowDetail(win, pool, now) {
  const lv = quotaWindowLevel(win);
  const unk = lv === "unknown";
  const intel = win.intel || {};
  const pairs = [];

  if (!unk) {
    const resetDesc = lv === "expired"
      ? `${formatLocalClock(win.resetAtMs, now)} · 已过重置点`
      : win.resetAtMs != null
        ? `${formatLocalClock(win.resetAtMs, now)} · ${formatDurationMin(win.resetsInMin)} 后`
        : "未知";
    pairs.push(["重置时间", resetDesc, "num"]);
  }

  if (Number.isFinite(intel.remainingTokens) && Number.isFinite(intel.fullTokens)) {
    const rangeSuffix = intel.fullRange
      ? `（满窗区间 ${formatTokens(intel.fullRange[0])}–${formatTokens(intel.fullRange[1])}）`
      : "";
    pairs.push(["容量估计", `剩 ≈ ${formatTokens(intel.remainingTokens)} / 满 ≈ ${formatTokens(intel.fullTokens)} Token${rangeSuffix}`, "num"]);
  } else if (Number.isFinite(intel.fullTokens)) {
    pairs.push(["满窗容量估计", `≈ ${formatTokens(intel.fullTokens)} Token`, "num"]);
  } else {
    pairs.push(["容量估计", pool.id === "gemini-chat" ? "无 Token 遥测" : "样本不足"]);
  }

  if (intel.similarTasks) {
    pairs.push(["同类回合余量", `约 ${intel.similarTasks.low}–${intel.similarTasks.high} 个同类完成回合`, "num"]);
  }

  if (Number.isFinite(intel.tokensPerPoint)) {
    const nw = Number.isFinite(intel.newWorkPerPoint) ? ` · 新增工作 ${formatTokens(intel.newWorkPerPoint)}` : "";
    pairs.push(["消耗率参考", `≈ ${formatTokens(intel.tokensPerPoint)} Token / 1%${nw}`, "num"]);
  }

  if (Number.isFinite(intel.observedWindowTokens)) {
    const debit = intel.debitPoints > 0 ? `（对应 ${intel.debitPoints}% 额度变化）` : "";
    pairs.push(["本周期观测用量", `${formatTokens(intel.observedWindowTokens)} Token${debit}`, "num"]);
  }

  if (Number.isFinite(intel.observedApiUSD)) {
    const unp = intel.unpricedRecords > 0 ? `（另 ${intel.unpricedRecords} 条未计价）` : "（公开费率折算，非实付）";
    pairs.push(["API 等效参考", `$${intel.observedApiUSD.toFixed(2)} ${unp}`, "num"]);
  } else if (Number.isFinite(intel.estFullUSD)) {
    const remPart = Number.isFinite(intel.estRemUSD) ? `剩 ≈ $${intel.estRemUSD.toFixed(2)} / ` : "";
    pairs.push(["API 等效参考", `${remPart}满 ≈ $${intel.estFullUSD.toFixed(2)}（公开费率，非实付）`, "num"]);
  }

  if (intel.changeStatus && intel.changeStatus.startsWith("possible_") && Number.isFinite(intel.changePercent)) {
    const sign = intel.changePercent > 0 ? "+" : "";
    pairs.push(["历史容量变化", `${sign}${Math.round(intel.changePercent)}%（近 ${pool.compareDays} 天可比负载）`, "num"]);
  }

  const trendSvg = intel.tokenTrend ? sparkline(intel.tokenTrend, "neutral") : null;
  const updatedStr = win.lastSeenMs ? `更新于 ${formatAgoMs(win.lastSeenMs, now)}` : "暂无读数";

  return node("div", { className: "dw" },
    node("div", { className: "dw-head" },
      node("b", {}, win.name),
      node("span", { className: "faint" }, updatedStr),
    ),
    kvList(pairs),
    trendSvg && [
      trendSvg,
      node("div", { className: "spark-cap" },
        node("span", {}, "本周期已观测 Token 分布"),
        win.remaining != null && node("span", { className: "num" }, `当前剩余 ${win.remaining}%`),
      ),
    ],
  );
}

function poolNoteText(pool) {
  const lv = pool.level;
  if (pool.allDisabled) return "该额度窗口在当前账号或客户端下未启用。";
  if (lv === "empty") return "需要此额度池的任务将暂停，待重置后在有效授权范围内继续。";
  if (lv === "critical") return "剩余额度极低，Character OS 调度时将尽量避免分配重负载任务。";
  if (lv === "low") return "剩余额度偏低，重负载任务建议改派其他可用额度池或等待重置。";
  if (lv === "expired") return "已过上一周期重置时间，等待本机客户端产生最新额度读数。";
  if (lv === "stale") return "读数距今较久，可能尚未反映其他设备或近期的最新消耗。";
  if (lv === "unknown") return "尚未从本机收到该额度池的有效读数。";
  return localizeIntelReason(pool.id, pool.windows[0]?.intel);
}

async function ensurePoolWindowIntel(bag, pool) {
  if (bag.connection().phase !== "online") return;
  const keyPrefix = pool.id;
  if (wsState.loadingPools.has(keyPrefix)) return;
  const targets = pool.windows.filter(w => w.key === "short" || w.key === "weekly");
  if (!targets.length) return;
  wsState.loadingPools.add(keyPrefix);
  try {
    await Promise.all(targets.map(async w => {
      const k = `${pool.id}:${w.key}`;
      const detail = await bag.get(`/quota/intelligence?view=window&pool=${encodeURIComponent(pool.id)}&window=${encodeURIComponent(w.key)}`).catch(() => null);
      if (detail) wsState.windowIntel[k] = detail;
      if (detail?.window?.accountVerified) {
        const trend = await bag.get(`/telemetry/usage?period=quota_window&pool=${encodeURIComponent(pool.id)}&window=${encodeURIComponent(w.key)}&view=trend`).catch(() => null);
        if (trend) wsState.windowTrend[k] = trend;
      }
    }));
    if (wsState.expandedPools.has(pool.id) && bag.state.tab === "workspace") {
      bag.show();
    }
  } finally {
    wsState.loadingPools.delete(keyPrefix);
  }
}

function buildPoolElement(bag, pool, now) {
  const open = wsState.expandedPools.has(pool.id);
  const flag = pool.flag;
  const note = poolNoteText(pool);
  const caretWrap = node("span", { className: "pool-caret" }, icon("chev", 16));

  const toggle = () => {
    if (wsState.expandedPools.has(pool.id)) {
      wsState.expandedPools.delete(pool.id);
      el.setAttribute("aria-expanded", "false");
    } else {
      wsState.expandedPools.add(pool.id);
      el.setAttribute("aria-expanded", "true");
      void ensurePoolWindowIntel(bag, pool);
    }
  };

  const el = node("div", {
    className: "pool",
    id: `pool-${pool.id}`,
    role: "button",
    tabIndex: 0,
    "aria-expanded": String(open),
    click: toggle,
    keydown: e => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        toggle();
      }
    },
  },
    node("div", { className: "pool-head" },
      node("span", { className: "pool-name" }, pool.name),
      node("span", { className: "pool-flag" + (flag?.[1] ? " " + flag[1] : "") }, flag ? flag[0] : ""),
      caretWrap,
    ),
    ...pool.windows.map(w => buildWinRow(w, pool.id)),
    node("div", { className: "pool-more" },
      node("div", {},
        ...pool.windows.map(w => buildWindowDetail(w, pool, now)),
        note && node("div", { className: "pool-note" }, icon("info", 15), node("span", {}, note)),
        pool.clients.length > 0 && node("div", { className: "clients" },
          "共享额度池 · 使用方：", node("b", {}, pool.clients.join("、")),
        ),
      ),
    ),
  );
  return el;
}

function gotoPool(bag, poolId) {
  closeWorkspaceSheet();
  wsState.expandedPools.add(poolId);
  const pool = wsState.latestVm?.quota.find(q => q.id === poolId);
  if (pool) void ensurePoolWindowIntel(bag, pool);
  const el = document.querySelector(`#pool-${CSS.escape(poolId)}`);
  if (!el) return;
  el.setAttribute("aria-expanded", "true");
  el.scrollIntoView({ behavior: "smooth", block: "center" });
  el.classList.remove("flash");
  void el.offsetWidth;
  el.classList.add("flash");
}

function buildPoolChip(bag, pool) {
  if (!pool) return null;
  const valSpan = node("span", { className: "cv num" });
  pool.windows.forEach((w, idx) => {
    if (idx > 0) valSpan.append(" · ");
    const lv = quotaWindowLevel(w);
    if (w.shortLabel !== "—") valSpan.append(w.shortLabel + " ");
    valSpan.append(node("b", {}, lv === "unknown" ? "—" : `${w.remaining}%`));
  });

  return node("span", {
    className: `ws-chip lv-${pool.level}`,
    role: "link",
    tabIndex: 0,
    title: `查看 ${pool.name} 额度详情`,
    click: e => {
      e.stopPropagation();
      gotoPool(bag, pool.id);
    },
    keydown: e => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        e.stopPropagation();
        gotoPool(bag, pool.id);
      }
    },
  },
    node("i", { className: "cd" }),
    node("span", { className: "cn" }, pool.short),
    valSpan,
  );
}

function reportDialog(bag, titleText, route) {
  const body = node("div");
  let next = 0;
  let text = "";
  const more = button("继续读取", () => bag.handle(load));
  async function load() {
    more.disabled = true;
    try {
      const report = await bag.get(route + "?offset=" + next + "&limit=2400");
      text += report.text || "";
      next = report.nextOffset;
      body.replaceChildren(text ? prose(text) : muted("暂未收到可用报告。"), next == null ? "" : more);
    } finally {
      more.disabled = false;
    }
  }
  bag.dialog(titleText, body);
  return bag.handle(load);
}

function buildAgentSheetContent(bag, agent, vm, activityState) {
  const poolById = new Map(vm.quota.map(q => [q.id, q]));
  const dotCls = { working: "work", idle: "ok", waiting: "warn" }[agent.state] || "off";
  const relatedProj = vm.projects.active.find(p => p.agent === agent.id || p.agent.toLowerCase() === agent.name.toLowerCase());

  const activityNodes = [];
  if (activityState === "loading") {
    activityNodes.push(node("div", { className: "mute" }, "正在读取本机最近原生回合…"));
  } else if (activityState && activityState.status === "ok") {
    const act = activityState;
    const statusLabel = act.nativeStatus === "inProgress" ? "原生执行中"
      : act.nativeStatus === "observed_unclosed" ? "已观测启动（终态待确认）"
        : statusText(act.nativeStatus || act.sessionStatus);
    const startedStr = act.time?.started?.local || "未知";
    const lastStr = act.time?.completed?.local || act.time?.lastObserved?.local || null;
    const elapsedSec = Number.isFinite(act.time?.elapsedMs) ? Math.max(1, Math.round(act.time.elapsedMs / 1000)) : null;
    const tokTotal = act.usage?.tokens?.total;
    const cacheRate = act.usage?.cacheHitRate;
    const items = [];
    items.push({
      time: act.currentEvidence ? "当前" : "最近",
      title: [statusLabel, act.title].filter(Boolean).join(" · "),
      sub: [
        act.model,
        act.effort,
        elapsedSec != null ? `耗时 ${elapsedSec < 60 ? elapsedSec + "s" : formatDurationMin(elapsedSec / 60)}` : null,
      ].filter(Boolean).join(" · "),
    });
    if (Number.isFinite(tokTotal)) {
      const cachePart = Number.isFinite(cacheRate) ? ` · 缓存命中 ${Math.round(cacheRate <= 1 ? cacheRate * 100 : cacheRate)}%` : "";
      items.push({
        time: "用量",
        title: `${formatTokens(tokTotal)} Token${cachePart}`,
        sub: `起始 ${startedStr}${lastStr ? " → " + lastStr : ""}`,
      });
    } else if (startedStr !== "未知") {
      items.push({
        time: "时间",
        title: `起始 ${startedStr}`,
        sub: lastStr ? `最后观测 ${lastStr}` : (act.note || ""),
      });
    }
    const ul = node("ul", { className: "ws-timeline" },
      ...items.map(it => node("li", {},
        node("time", {}, it.time),
        node("div", {}, it.title, it.sub && node("div", { className: "tl-sub" }, it.sub)),
      )),
    );
    activityNodes.push(ul);
  } else {
    activityNodes.push(node("div", { className: "mute" }, "暂无可核实的最近原生回合记录。"));
  }

  return [
    node("div", { className: `ws-status ${AGENT_TONE[agent.state]}` },
      node("span", { className: `dot ${dotCls}` }),
      AGENT_STATUS_TEXT[agent.state],
    ),
    agent.waitingReason && node("div", { className: "pool-note warn" },
      icon("info", 15),
      node("span", {}, agent.waitingReason),
    ),
    kvList([
      ["当前模型", agent.model, "ws-model"],
      ["推理档位", agent.effort || "未知"],
      ["当前项目", agent.project || "—"],
      ["可投递桌面会话", `${agent.delegatableCount} 个`, "num"],
    ]),
    node("div", { className: "sh-title" }, "当前状态与任务"),
    node("div", {}, agent.task),
    agent.pools.length > 0 && [
      node("div", { className: "sh-title" }, "关联共享额度池"),
      node("div", { className: "ws-group" },
        node("div", { className: "ws-sheet-pools" },
          ...agent.pools.map(pl => {
            const q = poolById.get(pl.id);
            if (!q) return null;
            const others = q.clients.filter(c => c.toLowerCase() !== agent.name.toLowerCase());
            return node("div", { className: "pool" },
              node("div", { className: "pool-head" },
                node("span", { className: "pool-name" }, q.name),
                pl.active && agent.hasVerifiedModel && node("span", { className: "ws-tag accent" }, "当前模型使用"),
              ),
              ...q.windows.map(w => buildWinRow(w, `sheet-${q.id}`)),
              node("div", { className: "clients" },
                others.length ? ["与其他客户端共享：", node("b", {}, others.join("、"))] : "共享账号额度池",
              ),
            );
          }),
        ),
      ),
    ],
    agent.sessions.length > 0 && [
      node("div", { className: "sh-title" }, "已观测会话"),
      node("ul", { className: "ws-timeline" },
        ...agent.sessions.map(s => node("li", {},
          node("time", { className: "num" }, s.updatedAtMs ? formatAgoMs(s.updatedAtMs) : "—"),
          node("div", {},
            s.title,
            node("div", { className: "tl-sub" },
              [statusText(s.status), s.model, s.effort, s.canDelegate ? "可后台准备" : null].filter(Boolean).join(" · "),
            ),
          ),
        )),
      ),
    ],
    node("div", { className: "sh-title" }, "最近原生回合"),
    ...activityNodes,
    (relatedProj || agent.recentReportTask) && node("div", { className: "ws-btn-row ws-sheet-actions" },
      relatedProj && node("button", {
        type: "button",
        className: "ws-btn block",
        click: () => openProjectSheet(bag, relatedProj.id),
      }, "查看关联项目"),
      agent.recentReportTask && (bag.allowed("reports")
        ? node("button", {
          type: "button",
          className: "ws-btn block",
          click: () => reportDialog(bag, `${agent.name} · 工作报告`, "/tasks/" + encodeURIComponent(agent.recentReportTask.id) + "/report"),
        }, "读取最近工作报告")
        : node("div", { className: "pool-note" },
          icon("info", 15),
          node("span", {}, `读取任务报告需在 Mac 批准「${describeScope("reports").short}」权限。`),
        )),
    ),
  ];
}

function openAgentSheet(bag, agentId, preserveScroll = false) {
  const vm = wsState.latestVm;
  const agent = vm?.agents.find(a => a.id === agentId);
  if (!agent) return;
  const cached = wsState.activityMap[agentId];
  openSheet(
    agent.name,
    buildAgentSheetContent(bag, agent, vm, cached || (bag.connection().phase === "online" ? "loading" : null)),
    { kind: "agent", id: agentId },
    preserveScroll,
  );
  if (bag.connection().phase === "online" && ["codex", "antigravity"].includes(agentId)) {
    void bag.get(`/agents/activity?client=${encodeURIComponent(agentId)}&scope=latest`)
      .then(res => {
        wsState.activityMap[agentId] = res;
        if (sheetOpen && wsState.activeSheet?.kind === "agent" && wsState.activeSheet?.id === agentId && wsState.latestVm) {
          const freshAgent = wsState.latestVm.agents.find(a => a.id === agentId) || agent;
          openSheet(freshAgent.name, buildAgentSheetContent(bag, freshAgent, wsState.latestVm, res), { kind: "agent", id: agentId }, true);
        }
      })
      .catch(() => {
        if (sheetOpen && wsState.activeSheet?.kind === "agent" && wsState.activeSheet?.id === agentId && wsState.latestVm) {
          openSheet(agent.name, buildAgentSheetContent(bag, agent, wsState.latestVm, { status: "unknown" }), { kind: "agent", id: agentId }, true);
        }
      });
  }
}

async function downloadArtifact(bag, projectId, file) {
  if (!bag.allowed("artifacts")) {
    toast(`需在 Mac 批准「${describeScope("artifacts").short}」权限`);
    return;
  }
  toast(`正在下载 ${file.name}…`);
  await bag.handle(async () => {
    const artifact = await bag.get(projectRoute(projectId) + "/artifact?name=" + encodeURIComponent(file.name));
    const data = Uint8Array.from(atob(artifact.base64), ch => ch.charCodeAt(0));
    if (artifact.size !== data.byteLength) throw new Error("下载未完整，请重试。");
    const url = URL.createObjectURL(new Blob([data], { type: "application/octet-stream" }));
    const anchor = node("a", { href: url, download: ordinary(artifact.name), hidden: true });
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
    toast(`已下载 ${file.name}`);
  });
}

function buildProjectSheetContent(bag, project) {
  const resumeStr = project.resumeInMin != null ? `预计 ${formatDurationMin(project.resumeInMin)} 后尝试恢复` : null;
  const controls = [];
  if (!project.terminal && bag.allowed("control")) {
    const cmds = [
      project.canPause && ["pause", "暂停", ""],
      project.canResume && ["resume", "恢复执行", "primary"],
      project.canCancel && ["cancel", "取消项目", "danger"],
    ].filter(Boolean);
    for (const [cmd, lbl, cls] of cmds) {
      controls.push(node("button", {
        type: "button",
        className: `ws-btn block ${cls}`.trim(),
        click: () => bag.dialog(`${lbl}`, bag.form(
          [muted("此操作会同步到 Mac 上的同一自主项目。")],
          `确认${lbl}`,
          async () => {
            await bag.write("POST", projectRoute(project.id) + "/control", { command: cmd });
            bag.closeDialog();
            await bag.refresh();
            toast(`已发送${lbl}指令`);
          },
        )),
      }, lbl));
    }
  }

  return [
    node("div", { className: "row" },
      node("span", { className: `ws-tag ${project.statusTone}` }, project.statusLabel),
      resumeStr && node("span", { className: "ws-resume num" }, resumeStr),
    ),
    kvList([
      ["执行客户端", project.agent],
      ["当前阶段", `${project.currentStageLabel} · ${project.phaseIndex + 1} / ${project.steps.length}`],
      ["最近更新", project.updatedMs ? formatAgoMs(project.updatedMs) : "未知"],
      project.dispatchCount != null && ["已投递回合", `${project.dispatchCount} 次`, "num"],
      project.quotaResetMs != null && ["计划重置时间", formatTime(project.quotaResetMs), "num"],
    ]),
    project.goal && [
      node("div", { className: "sh-title" }, "项目目标"),
      node("div", {}, project.goal),
    ],
    (project.error || project.waitingReason) && [
      node("div", { className: "sh-title" }, project.error ? "阻塞或异常说明" : "等待状态"),
      node("div", { className: "mute" }, project.error || project.waitingReason),
    ],
    node("div", { className: "sh-title" }, "执行阶段"),
    node("ol", { className: "ws-steps" },
      ...project.steps.map(s => node("li", { className: s.state },
        node("span", { className: "step-dot" }, s.state === "done" ? icon("check", 11) : null),
        node("div", { className: "row-main" },
          node("div", { className: "row space" },
            node("span", { className: "step-name" }, s.name),
            s.canReadReport && bag.allowed("reports") && node("button", {
              type: "button",
              className: "ws-link",
              click: () => reportDialog(bag, `${s.name} · 任务报告`, "/tasks/" + encodeURIComponent(s.taskId) + "/report"),
            }, "任务报告"),
          ),
          s.note && node("div", { className: "step-note" }, s.note),
        ),
      )),
    ),
    node("div", { className: "sh-title" }, "交付物"),
    !project.detailLoaded
      ? node("div", { className: "mute" }, "正在读取交付物清单…")
      : project.artifacts.length
        ? node("div", {},
          ...project.artifacts.map(f => node("button", {
            type: "button",
            className: "ws-file",
            disabled: !f.downloadable,
            click: () => downloadArtifact(bag, project.id, f),
          },
            node("span", { className: "f-ic" }, f.kind),
            node("span", { className: "f-main" },
              node("div", { className: "f-name" }, f.name),
              node("div", { className: "f-sub" },
                [
                  f.sizeLabel,
                  f.downloadable
                    ? (bag.allowed("artifacts") ? "已核验 · 点击下载" : `需「${describeScope("artifacts").short}」权限`)
                    : (f.status === "verified_file" ? "项目完成后可下载" : statusText(f.status)),
                ].filter(Boolean).join(" · "),
              ),
            ),
            f.downloadable && node("span", { className: "ws-chev" }, icon("chev", 16)),
          )),
        )
        : node("div", { className: "mute" }, "暂无已登记的可下载交付文件。"),
    node("div", { className: "sh-title" }, "操作"),
    node("div", { className: "ws-btn-row" },
      project.hasReport && (bag.allowed("reports")
        ? node("button", {
          type: "button",
          className: "ws-btn block",
          click: () => reportDialog(bag, `${project.name} · 项目报告`, projectRoute(project.id) + "/report"),
        }, "读取项目报告")
        : node("div", { className: "pool-note" },
          icon("info", 15),
          node("span", {}, `读取项目报告需在 Mac 批准「${describeScope("reports").short}」权限。`),
        )),
      project.chatId && node("button", {
        type: "button",
        className: "ws-btn block",
        click: () => {
          closeWorkspaceSheet();
          bag.openChat(project.chatId);
        },
      }, "在 Chat 中查看"),
    ),
    controls.length > 0 && [
      node("div", { className: "sh-title" }, "运行控制"),
      node("div", { className: "ws-btn-row" }, ...controls),
    ],
  ];
}

function openProjectSheet(bag, projectId, preserveScroll = false) {
  const vm = wsState.latestVm;
  const project = [...(vm?.projects.active || []), ...(vm?.projects.done || [])].find(p => p.id === projectId);
  if (!project) return;
  openSheet(project.name, buildProjectSheetContent(bag, project), { kind: "project", id: projectId }, preserveScroll);
  if (bag.connection().phase === "online" && !wsState.projectDetails[projectId]) {
    void bag.get(projectRoute(projectId))
      .then(detail => {
        wsState.projectDetails[projectId] = detail;
        if (bag.state.tab === "workspace") bag.show();
      })
      .catch(() => {});
  }
}

function openBlockerSheet(bag, blocker) {
  if (blocker.kind === "quota" && blocker.poolId) {
    gotoPool(bag, blocker.poolId);
    return;
  }
  if (blocker.kind === "native_approval" && blocker.agentId) {
    openAgentSheet(bag, blocker.agentId);
    return;
  }
  if (blocker.kind === "auth") {
    openSheet(blocker.title, [
      node("div", { className: "mute" }, blocker.detail),
      node("div", { className: "pool-note" },
        icon("info", 15),
        node("span", {}, "网页端离线期间，Mac 上已获批的后台项目仍会按授权范围继续执行。"),
      ),
      node("div", { className: "sh-title" }, "连接操作"),
      node("div", { className: "ws-btn-row" },
        node("button", {
          type: "button",
          className: "ws-btn primary block",
          click: () => {
            closeWorkspaceSheet();
            toast("正在重新检查连接…");
            void bag.probe?.();
          },
        }, "重试连接"),
        node("button", {
          type: "button",
          className: "ws-btn block",
          click: () => {
            closeWorkspaceSheet();
            bag.navTo?.("settings");
          },
        }, "前往设置"),
      ),
    ], { kind: "blocker", id: blocker.id });
    return;
  }

  // Real Plan Approval Card
  const plan = blocker.plan;
  if (!plan) return;
  const scope = plan.scope;
  const canDecide = plan.coreDecidable && bag.allowed("approve") && plan.expiresAt > Date.now();

  const decide = async approved => {
    const route = "/chats/" + encodeURIComponent(plan.sessionId) + "/plans/" + encodeURIComponent(plan.id) + "/decision";
    await bag.handle(async () => {
      try {
        const decision = await bag.write("POST", route, { version: plan.version, approved });
        closeWorkspaceSheet();
        await bag.refresh();
        toast(approved ? (decision.projectId ? "项目已批准执行" : "已批准执行") : "已拒绝该授权");
      } catch (error) {
        if (bag.ambiguous?.(error) || error.code === "PLAN_DECIDED") {
          const decision = await bag.get(route).catch(() => null);
          if (decision) {
            closeWorkspaceSheet();
            await bag.refresh();
            toast("授权状态已同步");
            return;
          }
        }
        throw error;
      }
    });
  };

  openSheet("项目与委托授权", [
    node("div", {}, scope?.goal || plan.preview?.message || blocker.detail),
    kvList([
      plan.preview?.client && ["目标客户端", plan.preview.client],
      plan.preview?.model && ["执行模型", [plan.preview.model, plan.preview.effort].filter(Boolean).join(" · "), "ws-model"],
      scope?.verifyPaths && ["核验范围", scope.verifyPaths.join("、") || "工作报告"],
      scope?.writePaths && ["写入权限", scope.writePaths.length ? `可写：${scope.writePaths.join("、")}` : "严格只读"],
      plan.expiresAt && ["卡片有效期至", formatTime(plan.expiresAt), "num"],
    ]),
    plan.preview?.message && node("details", {},
      node("summary", { className: "ws-link" }, "查看完整授权摘要"),
      node("p", { className: "plan-preview mute" }, plan.preview.message),
    ),
    node("div", { className: "pool-note" },
      icon("info", 15),
      node("span", {}, canDecide
        ? "批准后将在你的 Mac 上按上述核验路径与后台边界执行。"
        : !plan.coreDecidable
          ? "此授权卡涉及本机前台交互，请在 Mac 客户端窗口确认。"
          : !bag.allowed("approve")
            ? `当前浏览器未获批「${describeScope("approve").name}」权限。`
            : "此授权卡已过有效期，请重新发起。"),
    ),
    node("div", { className: "sh-title" }, "操作"),
    canDecide
      ? node("div", { className: "ws-btn-row" },
        node("button", { type: "button", className: "ws-btn block", click: () => decide(false) }, "拒绝"),
        node("button", { type: "button", className: "ws-btn primary block", click: () => decide(true) }, "批准执行"),
      )
      : node("div", { className: "ws-btn-row" },
        node("button", {
          type: "button",
          className: "ws-btn block",
          click: () => {
            closeWorkspaceSheet();
            bag.openChat(plan.sessionId);
          },
        }, "在 Chat 中查看"),
      ),
  ], { kind: "blocker", id: blocker.id });
}

function openHistorySheet(bag) {
  const vm = wsState.latestVm;
  openSheet("用量历史", [node("div", { className: "mute" }, "正在读取近 7 日统计…")], { kind: "history", id: "usage" });
  if (bag.connection().phase !== "online") {
    openSheet("用量历史", [node("div", { className: "mute" }, "Mac 当前离线，连接恢复后可读取近 7 日统计。")], { kind: "history", id: "usage" });
    return;
  }
  void Promise.all([
    bag.get("/telemetry/usage?period=7d&view=trend&bucket=1d").catch(() => null),
    bag.get("/telemetry/usage?period=today&view=groups&group_by=agent").catch(() => null),
  ]).then(([trend7d, agentGroupsToday]) => {
    if (!sheetOpen || wsState.activeSheet?.kind !== "history") return;
    const hist = adaptUsageHistory({ trend7d, agentGroupsToday });
    const maxVal = Math.max(1, ...hist.bars.map(b => b.tokens));
    const histEl = node("div", { className: "ws-hist" },
      ...hist.bars.map((b, idx) => {
        const barFill = node("i", {
          title: b.hasData ? `${b.label}: ${formatTokens(b.tokens)} Token` : `${b.label}: 无记录`,
        });
        const pct = b.tokens > 0 ? Math.max(6, Math.round((b.tokens / maxVal) * 100)) : 3;
        barFill.style.height = `${pct}%`;
        return node("div", { className: idx === hist.bars.length - 1 ? "today" : "" },
          barFill,
          node("span", {}, b.label),
        );
      }),
    );

    const mixEl = hist.byAgent.length > 0 && node("div", { className: "ws-mix" },
      ...hist.byAgent.map(a => {
        const seg = node("i");
        seg.style.width = `${a.pct}%`;
        return seg;
      }),
    );

    const rawToday = bag.state.workspace?.usageToday;
    const tok = rawToday?.tokens || {};

    openSheet("用量历史", [
      node("div", { className: "t-label" }, "近 7 个本地日 Token 总量"),
      hist.bars.length ? histEl : node("div", { className: "mute" }, "暂无近 7 日历史记录。"),
      node("div", { className: "sh-title" }, "今日各端占比"),
      hist.byAgent.length
        ? [
          mixEl,
          node("div", { className: "ws-legend" },
            ...hist.byAgent.map(a => node("span", { className: "num" }, `${a.name} ${a.pct}%（${formatTokens(a.tokens)}）`)),
          ),
        ]
        : node("div", { className: "mute" }, "今日暂无分客户端用量记录。"),
      node("div", { className: "sh-title" }, "今日 Token 构成"),
      kvList([
        ["上报总计", formatTokens(tok.total), "num"],
        ["总输入", formatTokens(tok.input), "num"],
        ["其中缓存命中", formatTokens(tok.cached), "num"],
        ["非缓存新增输入", formatTokens(tok.uncached), "num"],
        ["总输出", formatTokens(tok.output), "num"],
        tok.reasoning != null && ["其中推理输出", formatTokens(tok.reasoning), "num"],
      ]),
      node("div", { className: "pool-note" },
        icon("info", 15),
        node("span", {}, "仅统计这台 Mac 本机记录的用量。API 等效参考按固定公开文本费率折算已定价记录，不代表实际账单或订阅扣费。"),
      ),
    ], { kind: "history", id: "usage" });
  });
}

function ensureSyncTicker() {
  if (syncTicker) return;
  syncTicker = setInterval(() => {
    const el = document.querySelector("#ws-sync-age");
    if (!el || !wsState.latestBag) return;
    const conn = wsState.latestBag.connection();
    if (conn.phase !== "online") return;
    const basis = wsState.latestBag.state.lastData || conn.lastSeen;
    if (basis) el.textContent = formatAgoSec(Math.max(0, Math.floor((Date.now() - basis) / 1000)));
  }, 1000);
}

const workspace = {
  openProject(bag, projectId) {
    wsState.activeSheet = { kind: "project", id: projectId };
    if (bag.state.workspace) {
      openProjectSheet(bag, projectId);
    }
  },

  async load(bag, epoch) {
    const [
      agents,
      sessions,
      quota,
      intelSummary,
      projects,
      tasks,
      usageToday,
      usageYesterday,
      genToday,
      genRequestsToday,
    ] = await Promise.all([
      bag.get("/agents"),
      bag.get("/agents/sessions?limit=100"),
      bag.get("/quota"),
      bag.get("/quota/intelligence?view=summary").catch(() => null),
      bag.get("/projects?limit=24"),
      bag.get("/tasks?limit=20"),
      bag.get("/telemetry/usage?period=today&view=summary").catch(() => null),
      bag.get("/telemetry/usage?period=yesterday&view=summary").catch(() => null),
      bag.get("/telemetry/generation?period=today&view=summary").catch(() => null),
      bag.get("/telemetry/generation?period=today&view=requests&limit=10").catch(() => null),
    ]);
    if (!bag.valid(epoch)) return;

    // Fetch details for active projects (up to 6) + any currently opened project in sheet
    const activeIds = (projects?.items || []).filter(p => !p.terminal).slice(0, 6).map(p => p.id);
    if (wsState.activeSheet?.kind === "project" && wsState.activeSheet.id && !activeIds.includes(wsState.activeSheet.id)) {
      activeIds.push(wsState.activeSheet.id);
    }
    const detailPairs = await Promise.all(activeIds.map(async id => {
      const detail = await bag.get(projectRoute(id)).catch(() => null);
      return [id, detail];
    }));

    // Check pending confirmation plans on active/selected chats if client can view plans
    const pendingPlans = [];
    if (bag.allowed("approve") || bag.allowed("prepare")) {
      const candidateChats = new Set();
      if (bag.state.chatId) candidateChats.add(bag.state.chatId);
      for (const p of projects?.items || []) {
        if (!p.terminal && p.chatId) candidateChats.add(p.chatId);
      }
      for (const t of tasks?.items || []) {
        if (!t.terminal && t.chatId) candidateChats.add(t.chatId);
      }
      const chatMetas = await Promise.all([...candidateChats].slice(0, 4).map(cid =>
        bag.get("/chats/" + encodeURIComponent(cid)).catch(() => null)
      ));
      const seenPlans = new Set();
      for (const meta of chatMetas) {
        if (meta?.plan?.id && meta.plan.expiresAt > Date.now() && !seenPlans.has(meta.plan.id)) {
          seenPlans.add(meta.plan.id);
          pendingPlans.push(meta.plan);
        }
      }
    }

    if (!bag.valid(epoch)) return;
    for (const [id, detail] of detailPairs) {
      if (detail) wsState.projectDetails[id] = detail;
    }
    wsState.pendingPlans = pendingPlans;
    bag.state.workspace = {
      agents,
      sessions,
      quota,
      intelSummary,
      projects,
      tasks,
      usageToday,
      usageYesterday,
      genToday,
      genRequestsToday,
    };

    // Refresh expanded pool intelligence in background
    for (const poolId of wsState.expandedPools) {
      const vm = adaptWorkspaceViewModel({
        connection: bag.connection(),
        lastDataAt: Date.now(),
        raw: bag.state.workspace,
        projectDetailsMap: wsState.projectDetails,
        windowIntelMap: wsState.windowIntel,
        windowTrendMap: wsState.windowTrend,
        activityMap: wsState.activityMap,
        pendingPlans: wsState.pendingPlans,
      });
      const pool = vm.quota.find(q => q.id === poolId);
      if (pool) void ensurePoolWindowIntel(bag, pool);
    }
  },

  blockerCount(bag) {
    if (!bag.connection()?.credentials) return 0;
    const vm = adaptWorkspaceViewModel({
      connection: bag.connection(),
      lastDataAt: bag.state.lastData,
      raw: bag.state.workspace,
      projectDetailsMap: wsState.projectDetails,
      windowIntelMap: wsState.windowIntel,
      windowTrendMap: wsState.windowTrend,
      activityMap: wsState.activityMap,
      pendingPlans: wsState.pendingPlans,
    });
    return vm.device.blockers.length;
  },

  render(bag) {
    wireSheetOnce();
    ensureSyncTicker();
    wsState.latestBag = bag;
    const now = Date.now();
    const vm = adaptWorkspaceViewModel({
      connection: bag.connection(),
      lastDataAt: bag.state.lastData,
      raw: bag.state.workspace,
      projectDetailsMap: wsState.projectDetails,
      windowIntelMap: wsState.windowIntel,
      windowTrendMap: wsState.windowTrend,
      activityMap: wsState.activityMap,
      pendingPlans: wsState.pendingPlans,
      now,
    });
    wsState.latestVm = vm;
    const poolById = new Map(vm.quota.map(q => [q.id, q]));

    // 1. Sticky Topbar with Live Device Status Line
    const dv = vm.device;
    const dotTone = dv.status === "online" ? "ok" : dv.status === "degraded" ? "warn" : "danger";
    const deviceStatusNode = node("span", { className: "t" });
    if (dv.link === "connected") {
      deviceStatusNode.append(
        "已同步 ",
        node("span", { id: "ws-sync-age", className: "num" }, dv.syncedAgoSec != null ? formatAgoSec(dv.syncedAgoSec) : "刚刚"),
      );
    } else if (dv.link === "reconnecting") {
      deviceStatusNode.textContent = "正在重连…";
    } else {
      deviceStatusNode.append("离线");
      if (dv.lastSeenMs) {
        deviceStatusNode.append(" · 上次在线 ", node("span", { className: "num" }, formatAgoMs(dv.lastSeenMs, now)));
      }
    }

    const isDark = bag.isDarkTheme ? bag.isDarkTheme() : document.documentElement.dataset.theme === "dark";
    const btnRefresh = node("button", {
      type: "button",
      className: "icon-btn",
      "aria-label": "刷新数据",
      title: "刷新数据",
      click: e => {
        const b = e.currentTarget;
        b.classList.remove("spin");
        void b.offsetWidth;
        b.classList.add("spin");
        if (bag.connection().phase === "online") {
          void bag.handle(async () => {
            await bag.refresh();
            toast("已同步最新状态");
          });
        } else {
          toast("正在尝试连接 Mac…");
          void bag.probe?.();
        }
      },
    }, icon("refresh", 20));

    const btnTheme = node("button", {
      type: "button",
      className: "icon-btn",
      "aria-label": "切换深浅色主题",
      title: "切换深浅色主题",
      click: () => bag.toggleTheme?.(),
    }, icon(isDark ? "sun" : "moon", 20));

    const topbar = node("header", { className: "topbar" },
      node("div", { className: "tb-left" },
        node("h1", {}, "Workspace"),
        node("div", { className: "device" },
          node("span", { className: `dot ${dotTone}` }),
          node("b", {}, dv.name),
          node("span", { className: "faint" }, "·"),
          deviceStatusNode,
        ),
      ),
      node("div", { className: "topbar-actions" }, btnRefresh, btnTheme),
    );

    // 2. Attention Banner (only when blockers/approvals exist)
    const attentionWrap = node("div", { className: "attention-wrap" },
      ...dv.blockers.map(b => node("div", {
        className: "attention" + (b.kind === "auth" ? " danger" : ""),
        role: "alert",
      },
        node("div", { className: "a-body" },
          node("div", { className: "a-title" }, b.title),
          node("div", { className: "a-sub" }, b.detail),
        ),
        node("button", {
          type: "button",
          className: "ws-btn" + (b.kind === "approval" ? " primary" : ""),
          click: () => openBlockerSheet(bag, b),
        }, b.actionLabel || (b.kind === "approval" ? "审阅" : "详情")),
      )),
    );

    // 3. Quota Section (Primary Module)
    const quotaSection = node("section", { className: "block", id: "ws-quota" },
      node("div", { className: "block-head" },
        node("h2", {}, "额度"),
        node("span", { className: "cap" }, "剩余比例 · 重置倒计时"),
      ),
      vm.loading
        ? node("div", { className: "ws-group" }, node("div", { className: "blank-state" }, "正在读取 Mac 上的额度快照…"))
        : node("div", { className: "ws-group" },
          ...vm.quota.map(pool => buildPoolElement(bag, pool, now)),
          node("div", { className: "hint" },
            node("span", { className: "hint-k" }, vm.dispatch.label),
            node("span", { className: "hint-body" }, vm.dispatch.text),
            vm.dispatch.right && node("span", { className: "hint-v num" }, vm.dispatch.right),
          ),
        ),
    );

    // 4. Agents Section
    const workingCount = vm.agents.filter(a => a.state === "working").length;
    const agentsSection = node("section", { className: "block", id: "ws-agents" },
      node("div", { className: "block-head" },
        node("h2", {}, "智能体"),
        node("span", { className: "cap" }, vm.loading ? "读取中" : `${workingCount} / ${vm.agents.length} 工作中`),
      ),
      node("div", { className: "ws-group" },
        vm.loading
          ? node("div", { className: "blank-state" }, "正在读取智能体状态…")
          : vm.agents.length
            ? vm.agents.map(a => {
              const modelStr = a.effort ? `${a.model} · ${a.effort}` : a.model;
              const taskNode = node("div", { className: "ws-task" });
              if (a.state === "waiting" && a.waitingReason) {
                taskNode.append(
                  node("span", { className: "ws-status warn" }, a.waitingReason),
                  node("span", { className: "mute" }, ` — ${a.task}`),
                );
              } else if (a.state === "offline" || a.state === "unknown") {
                taskNode.append(node("span", { className: "mute" }, a.task));
              } else {
                taskNode.textContent = a.task;
              }
              const chips = a.chipPoolIds.map(pid => buildPoolChip(bag, poolById.get(pid))).filter(Boolean);
              return node("button", {
                type: "button",
                className: "ws-row agent-row",
                click: () => openAgentSheet(bag, a.id),
              },
                node("div", { className: "glyph" },
                  a.glyph,
                  node("span", { className: `pip ${AGENT_PIP[a.state]}` }),
                ),
                node("div", { className: "row-main" },
                  node("div", { className: "row-title" },
                    node("span", { className: "row-name" }, a.name),
                    node("span", { className: `ws-status ${AGENT_TONE[a.state]}` }, AGENT_STATUS_TEXT[a.state]),
                  ),
                  node("div", { className: "row-sub" },
                    node("span", { className: "ws-model" }, modelStr),
                  ),
                  taskNode,
                  chips.length > 0 && node("div", { className: "ws-chips" }, ...chips),
                ),
                node("span", { className: "ws-chev" }, icon("chev", 16)),
              );
            })
            : node("div", { className: "blank-state" }, "未检测到已注册的执行客户端"),
      ),
    );

    // 5. Projects Section
    const actList = vm.projects.active;
    const doneList = vm.projects.done;
    const isActTab = wsState.projTab === "active";
    const shownProjects = isActTab ? actList : doneList;

    const projectRows = shownProjects.map(p => {
      if (isActTab) {
        const resumeStr = p.resumeInMin != null ? `预计 ${formatDurationMin(p.resumeInMin)} 后恢复` : null;
        return node("button", {
          type: "button",
          className: "ws-row",
          click: () => openProjectSheet(bag, p.id),
        },
          node("div", { className: "row-main" },
            node("div", { className: "row-title" },
              node("span", { className: "row-name" }, p.name),
              p.status !== "running" && node("span", { className: `ws-tag ${p.statusTone}` }, p.statusLabel),
            ),
            node("div", {
              className: "phases",
              "aria-label": `阶段 ${p.phaseIndex + 1} / ${p.steps.length}`,
            }, ...p.steps.map(s => node("i", { className: s.state === "todo" ? "" : s.state }))),
            node("div", { className: "p-meta" },
              node("span", { className: "p-stage" }, p.currentStageLabel),
              node("span", { className: "faint" }, "·"),
              node("span", {}, p.agent),
              p.updatedMs && [
                node("span", { className: "faint" }, "·"),
                node("span", { className: "num" }, formatAgoMs(p.updatedMs, now)),
              ],
              resumeStr && [
                node("span", { className: "faint" }, "·"),
                node("span", { className: "resume num" }, resumeStr),
              ],
            ),
            p.summary && node("div", { className: "row-sub wrap" }, p.summary),
          ),
          node("span", { className: "ws-chev" }, icon("chev", 16)),
        );
      }

      const fileCount = p.artifacts.length;
      return node("button", {
        type: "button",
        className: "ws-row",
        click: () => openProjectSheet(bag, p.id),
      },
        node("div", { className: "row-main" },
          node("div", { className: "row-title" },
            node("span", { className: "row-name" }, p.name),
            p.rawStage !== "completed" && node("span", { className: `ws-tag ${p.statusTone}` }, p.statusLabel),
          ),
          p.summary && node("div", { className: "row-sub" }, p.summary),
        ),
        node("div", { className: "row-end" },
          node("div", { className: "faint end-time num" }, p.updatedMs ? formatAgoMs(p.updatedMs, now) : "已结束"),
          fileCount > 0
            ? node("div", { className: "ws-tag" }, `${fileCount} 个文件`)
            : (p.hasReport ? node("div", { className: "ws-tag" }, "含报告") : null),
        ),
      );
    });

    if (vm.projects.nextOffset != null && bag.state.workspace?.projects) {
      projectRows.push(node("button", {
        type: "button",
        className: "ws-row",
        click: () => bag.handle(async () => {
          const data = bag.state.workspace.projects;
          const next = await bag.get("/projects?limit=24&offset=" + data.nextOffset);
          data.items = [...new Map([...data.items, ...next.items].map(it => [it.id, it])).values()];
          data.nextOffset = next.nextOffset;
          bag.show();
        }),
      }, node("div", { className: "row-main ws-link" }, "加载更多项目…")));
    }

    const projectsSection = node("section", { className: "block", id: "ws-projects" },
      node("div", { className: "block-head" },
        node("h2", {}, "项目"),
        node("div", { className: "block-tools" },
          bag.allowed("prepare") && node("button", {
            type: "button",
            className: "ws-link",
            click: () => newProject(bag),
          }, "＋ 新建"),
          node("div", { className: "seg", role: "tablist" },
            node("button", {
              type: "button",
              role: "tab",
              "aria-selected": String(isActTab),
              click: () => { wsState.projTab = "active"; bag.show(); },
            }, `进行中 · ${actList.length}`),
            node("button", {
              type: "button",
              role: "tab",
              "aria-selected": String(!isActTab),
              click: () => { wsState.projTab = "done"; bag.show(); },
            }, "已完成"),
          ),
        ),
      ),
      node("div", { className: "ws-group" },
        vm.loading
          ? node("div", { className: "blank-state" }, "正在读取项目记录…")
          : projectRows.length
            ? projectRows
            : node("div", { className: "blank-state" }, isActTab ? "当前没有正在执行的自主项目" : "暂无已结束的项目"),
      ),
    );

    // 6. Today Telemetry Section
    const t = vm.telemetry;
    const tokVal = node("div", { className: "t-val num" }, t.tokensToday != null ? formatTokens(t.tokensToday) : "—");
    const tokSub = t.tokensDeltaPct != null
      ? `${t.tokensDeltaPct >= 0 ? "+" : ""}${t.tokensDeltaPct}% 较昨日`
      : (t.tokensToday === 0 ? "今日尚无记录" : "本机累计上报");

    const apiVal = node("div", { className: "t-val num" }, t.apiUSD != null ? `$${t.apiUSD.toFixed(2)}` : "—");
    const cacheVal = node("div", { className: "t-val num" });
    if (t.cacheHitPct != null) cacheVal.append(String(t.cacheHitPct), node("small", {}, "%"));
    else cacheVal.textContent = "—";

    const speedVal = node("div", { className: "t-val num" });
    if (t.speed != null) speedVal.append(String(t.speed), node("small", {}, "tok/s"));
    else speedVal.textContent = "—";
    const speedSpark = t.speedSeries ? sparkline(t.speedSeries) : null;

    const telemetrySection = node("section", { className: "block", id: "ws-telemetry" },
      node("div", { className: "block-head" },
        node("h2", {}, "今日统计"),
        node("button", {
          type: "button",
          className: "ws-link",
          click: () => openHistorySheet(bag),
        }, "历史"),
      ),
      node("div", { className: "ws-group" },
        node("div", { className: "tele" },
          node("div", {},
            node("div", { className: "t-label" }, "今日 Token"),
            tokVal,
            node("div", { className: "t-sub" }, tokSub),
          ),
          node("div", {},
            node("div", { className: "t-label" }, "API 等效参考"),
            apiVal,
            node("div", { className: "t-sub" }, t.apiSub),
          ),
          node("div", {},
            node("div", { className: "t-label" }, "缓存命中率"),
            cacheVal,
            node("div", { className: "t-sub" }, t.cacheHitPct != null ? "占已配对总输入" : "暂无输入配对样本"),
          ),
          node("div", {},
            node("div", { className: "t-label" }, "生成速度"),
            speedVal,
            speedSpark || node("div", { className: "t-sub" }, t.speedSub),
          ),
        ),
      ),
    );

    const wsRoot = node("div", { className: "ws ws-scroll" + (dv.status === "offline" ? " is-offline" : "") },
      node("div", { className: "ws-main" },
        topbar,
        attentionWrap,
        node("div", { className: "layout" },
          node("div", { className: "col col-main" }, quotaSection, projectsSection),
          node("div", { className: "col col-side" }, agentsSection, telemetrySection),
        ),
      ),
    );

    wsRoot.addEventListener("scroll", () => {
      topbar.classList.toggle("scrolled", wsRoot.scrollTop > 4);
    }, { passive: true });

    animateBars(wsRoot, "main");

    // Keep open sheet live-synced if data updated in background (and no modal dialog is open)
    if (wsState.activeSheet && !document.querySelector("#dialog")?.open) {
      if (wsState.activeSheet.kind === "project") {
        const target = [...vm.projects.active, ...vm.projects.done].find(p => p.id === wsState.activeSheet.id);
        if (target) openSheet(target.name, buildProjectSheetContent(bag, target), wsState.activeSheet, sheetOpen);
      } else if (wsState.activeSheet.kind === "agent" && sheetOpen) {
        const target = vm.agents.find(a => a.id === wsState.activeSheet.id);
        if (target) {
          openSheet(target.name, buildAgentSheetContent(bag, target, vm, wsState.activityMap[target.id]), wsState.activeSheet, true);
        }
      }
    }

    return wsRoot;
  },
};

async function newProject(bag) {
  return bag.handle(async () => {
    const sessions = (await bag.get("/agents/sessions?limit=100")).items.filter(session =>
      session.canDelegate && session.cwd && session.clientId && !session.pendingApprovalCount);
    if (!sessions.length) {
      bag.dialog("新项目", muted("Mac 上没有可用于准备项目的空闲原生桌面会话。"));
      return;
    }
    const target = picker(sessions.map(session => [
      session.id,
      [session.clientId, session.title || session.projectName, statusText(session.status)].join(" · "),
    ]), null, "原生会话");
    const scopeText = muted(sessions[0].cwd);
    target.addEventListener("change", () => {
      scopeText.textContent = sessions.find(item => item.id === target.value)?.cwd || "";
    });
    const goal = node("textarea", { required: true, rows: 3, maxlength: 1600, placeholder: "要完成什么？" });
    const success = node("textarea", { required: true, rows: 2, maxlength: 500, placeholder: "怎样确认完成？" });
    const files = node("textarea", { required: true, rows: 2, placeholder: "例如 README.md，每行一个相对路径" });
    const writes = node("textarea", { rows: 2, placeholder: "默认只读。每行一个已列入核验的路径" });
    const paths = value => [...new Set(value.split("\n").map(line => line.trim()).filter(Boolean))];
    bag.dialog("新项目", bag.form([
      label("原生 Agent 会话", target),
      scopeText,
      label("项目目标", goal),
      label("成功条件", success),
      label("核验文件", files),
      node("details", {}, node("summary", {}, "可写范围"), label("授权写入文件", writes)),
    ], "准备授权卡", async () => {
      const selected = sessions.find(item => item.id === target.value);
      const verify = paths(files.value);
      const writable = paths(writes.value);
      if (!verify.length || verify.length > 8 || writable.some(file => !verify.includes(file))) {
        throw new Error("请提供 1–8 个核验路径，可写文件必须包含在核验范围中。");
      }
      const chatId = await bag.ensureChat();
      await bag.write("POST", "/projects", {
        chatId,
        goal: goal.value.trim(),
        success: success.value.trim(),
        project: selected.cwd,
        client: selected.clientId,
        session_key: selected.id,
        ...(selected.currentModel?.model ? { model: selected.currentModel.model } : {}),
        ...(selected.currentModel?.effort ? { effort: selected.currentModel.effort } : {}),
        verify_paths: verify,
        write_paths: writable,
        capability: writable.length ? "coding" : "review",
        max_delegations: 2,
        max_reworks: 0,
      });
      bag.closeDialog();
      bag.openChat(chatId);
    }));
  });
}

const memoryPage = {
  async load(bag, epoch) {
    const params = new URLSearchParams({ limit: "35", layer: bag.state.memoryLayer });
    if (bag.state.memorySearch) params.set("search", bag.state.memorySearch);
    const data = await bag.get("/memory?" + params);
    if (bag.valid(epoch)) bag.state.memory = data;
  },

  render(bag) {
    if (!bag.allowed("memory")) {
      return [title("记忆"), muted(`请在 Mac 为此客户端批准「${describeScope("memory").name}」权限。`)];
    }
    const search = node("input", { type: "search", value: bag.state.memorySearch, maxlength: 500, "aria-label": "搜索记忆", placeholder: "搜索记忆" });
    const filter = picker([["all", "全部"], ["shallow", "浅层"], ["deep", "深层"]], bag.state.memoryLayer, "记忆层级");
    const results = bag.state.memory;
    return [
      title("记忆"),
      muted("显示允许远程访问的记忆。"),
      node("form", {
        className: "stack",
        submit: event => {
          event.preventDefault();
          bag.state.memorySearch = search.value.trim();
          bag.state.memoryLayer = filter.value;
          void bag.handle(() => bag.refresh());
        },
      }, search, filter, node("button", { className: "button", type: "submit" }, "搜索")),
      results?.items.length
        ? results.items.map(memory => card(
          node("div", { className: "row space" },
            node("span", { className: "pill" }, memory.layer === "deep" ? "深层" : "浅层"),
            memory.pinned && muted("已固定")),
          node("p", {}, memory.content),
          button("查看和编辑", () => bag.handle(async () => {
            const detail = await bag.get("/memory/" + encodeURIComponent(memory.id));
            editMemory(bag, detail);
          })),
        ))
        : muted("没有匹配的记忆。"),
      results?.nextOffset != null && button("更多记忆", () => bag.handle(async () => {
        const params = new URLSearchParams({ limit: "35", layer: bag.state.memoryLayer, offset: String(results.nextOffset) });
        if (bag.state.memorySearch) params.set("search", bag.state.memorySearch);
        const extra = await bag.get("/memory?" + params);
        results.items = [...new Map([...results.items, ...extra.items].map(item => [item.id, item])).values()];
        results.nextOffset = extra.nextOffset;
        bag.show();
      })),
    ];
  },
};

function editMemory(bag, record) {
  const path = "/memory/" + encodeURIComponent(record.id);
  const content = node("textarea", { required: true, maxlength: 8000, rows: 6, value: record.content });
  const layer = picker([["shallow", "浅层"], ["deep", "深层"]], record.layer, "记忆层级");
  const pinned = node("input", { type: "checkbox", checked: record.pinned });
  const privateMemory = node("input", { type: "checkbox" });
  bag.dialog("编辑记忆", node("div", {},
    bag.form([
      label("内容", content),
      label("层级", layer),
      row(pinned, node("label", { click: () => pinned.click() }, "固定记忆")),
      row(privateMemory, node("label", { click: () => privateMemory.click() }, "仅保留在 Mac")),
    ], "保存", async () => {
      await bag.write("PATCH", path, {
        content: content.value.trim(),
        layer: layer.value,
        pinned: pinned.checked,
        ...(privateMemory.checked ? { makePrivate: true } : {}),
      });
      bag.closeDialog();
      await bag.refresh();
    }),
    button("删除记忆", () => bag.dialog("删除记忆", bag.form([muted("确定从 Mac 的共享记忆中删除这条内容？")], "确认删除", async () => {
      await bag.write("DELETE", path, {});
      bag.closeDialog();
      await bag.refresh();
    })), "danger"),
  ));
}

module.exports = { workspace, newProject, memoryPage, closeWorkspaceSheet };
