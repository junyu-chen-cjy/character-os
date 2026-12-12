"use strict";

const CANONICAL_POOLS = Object.freeze([
  { id: "codex", name: "Codex", short: "Codex", sub: "Codex 订阅额度池", clients: ["Codex"] },
  { id: "gemini-chat", name: "Gemini Chat", short: "Gemini Chat", sub: "Gemini 应用与网页额度池", clients: ["Gemini Chat"] },
  { id: "antigravity-gemini", name: "Antigravity · Gemini", short: "Gemini", sub: "Antigravity 内 Gemini 模型组", clients: ["Antigravity"] },
  { id: "antigravity-claude-gpt", name: "Antigravity · Claude/GPT", short: "Claude/GPT", sub: "Antigravity 内第三方模型组", clients: ["Antigravity"] },
]);

const EXTRA_POOL_META = Object.freeze({
  "codex-spark": { name: "Codex · Spark", short: "Spark", sub: "Codex Spark 独立额度池", clients: ["Codex"] },
});

const WORKING_HOOK_STATES = new Set([
  "working", "thinking", "coding", "building", "juggling", "searching", "running", "executing",
]);
const WAITING_HOOK_STATES = new Set(["permission", "waiting", "approval", "awaiting_approval"]);

const LEVEL_SEVERITY = Object.freeze({
  empty: 5,
  critical: 4,
  expired: 3,
  stale: 3,
  unknown: 3,
  low: 2,
  ok: 0,
});

const POOL_FLAGS = Object.freeze({
  low: ["偏低", "warn"],
  critical: ["即将耗尽", "danger"],
  empty: ["已耗尽", "danger"],
  expired: ["待刷新", ""],
  stale: ["数据陈旧", ""],
  unknown: ["未知", ""],
});

function parseMs(value) {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) return value;
  if (typeof value === "string" && value) {
    const ms = Date.parse(value);
    if (Number.isFinite(ms)) return ms;
  }
  return null;
}

function formatDurationMin(minutes) {
  if (!Number.isFinite(minutes) || minutes <= 0) return "即将";
  if (minutes < 60) return `${Math.max(1, Math.round(minutes))}m`;
  if (minutes < 1440) {
    const h = Math.floor(minutes / 60);
    const m = Math.round(minutes % 60);
    return m ? `${h}h ${String(m).padStart(2, "0")}m` : `${h}h`;
  }
  const d = Math.floor(minutes / 1440);
  const h = Math.floor((minutes % 1440) / 60);
  return h ? `${d}d ${h}h` : `${d}d`;
}

function formatAgoSec(sec) {
  if (!Number.isFinite(sec) || sec < 0) return "未知";
  if (sec < 5) return "刚刚";
  if (sec < 60) return `${Math.floor(sec)}s 前`;
  const min = sec / 60;
  if (min < 60) return `${Math.round(min)}m 前`;
  const hr = min / 60;
  if (hr < 48) return `${Math.round(hr)}h 前`;
  return `${Math.round(hr / 24)}d 前`;
}

function formatAgoMs(timestampMs, now = Date.now()) {
  const ms = parseMs(timestampMs);
  if (ms == null) return "暂无记录";
  return formatAgoSec(Math.max(0, (now - ms) / 1000));
}

function formatTokens(n) {
  if (!Number.isFinite(n)) return "—";
  if (n >= 1e8) return (n / 1e8).toFixed(2).replace(/\.00$/, "") + "亿";
  if (n >= 1e6) return (n / 1e6).toFixed(2).replace(/\.00$/, "") + "M";
  if (n >= 1e3) return (n / 1e3).toFixed(1).replace(/\.0$/, "") + "K";
  return String(Math.round(n));
}

function formatTokensCompactEn(n) {
  if (!Number.isFinite(n)) return "—";
  if (n >= 1e9) return (n / 1e9).toFixed(2) + "B";
  if (n >= 1e6) return (n / 1e6).toFixed(2) + "M";
  if (n >= 1e3) return (n / 1e3).toFixed(1).replace(/\.0$/, "") + "K";
  return String(Math.round(n));
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return "";
  if (bytes >= 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(2) + " MB";
  if (bytes >= 1024) return Math.max(1, Math.round(bytes / 1024)) + " KB";
  return bytes + " B";
}

function formatLocalClock(resetAtMs, now = Date.now()) {
  if (!Number.isFinite(resetAtMs)) return "未知";
  const target = new Date(resetAtMs);
  const current = new Date(now);
  const hm = target.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });
  if (target.toDateString() === current.toDateString()) return `今日 ${hm}`;
  const tomorrow = new Date(current);
  tomorrow.setDate(current.getDate() + 1);
  if (target.toDateString() === tomorrow.toDateString()) return `明日 ${hm}`;
  const md = target.toLocaleDateString("zh-CN", { month: "numeric", day: "numeric", weekday: "short" });
  return `${md} ${hm}`;
}

function describeWindowSpec(windowMinutes, slotKind) {
  const mins = Number.isFinite(windowMinutes) && windowMinutes > 0 ? windowMinutes : null;
  if (mins === 300) return { shortLabel: "5h", name: "5 小时窗口", ticks: 5, minutes: 300, apiWindow: "short" };
  if (mins === 1440) return { shortLabel: "24h", name: "24 小时窗口", ticks: 4, minutes: 1440, apiWindow: "short" };
  if (mins === 10080) return { shortLabel: "Wk", name: "周额度窗口", ticks: 7, minutes: 10080, apiWindow: "weekly" };
  if (mins != null) {
    if (mins < 1440) {
      const h = Math.max(1, Math.round(mins / 60));
      return { shortLabel: `${h}h`, name: `${h} 小时窗口`, ticks: Math.min(8, Math.max(2, h)), minutes: mins, apiWindow: "short" };
    }
    const d = Math.max(1, Math.round(mins / 1440));
    return { shortLabel: d === 7 ? "Wk" : `${d}d`, name: `${d} 天窗口`, ticks: Math.min(10, Math.max(2, d)), minutes: mins, apiWindow: "weekly" };
  }
  return slotKind === "weekly"
    ? { shortLabel: "Wk", name: "周额度窗口", ticks: 7, minutes: 10080, apiWindow: "weekly" }
    : { shortLabel: "5h", name: "短周期窗口", ticks: 5, minutes: 300, apiWindow: "short" };
}

function quotaWindowLevel(win) {
  if (!win || win.remaining == null || !Number.isFinite(win.remaining)) return "unknown";
  if (win.backendStatus === "expired") return "expired";
  if (win.backendStatus === "stale") return "stale";
  if (win.remaining <= 0) return "empty";
  if (win.remaining <= 5) return "critical";
  if (win.remaining <= 20) return "low";
  return "ok";
}

function worstPoolLevel(pool) {
  if (!pool?.windows?.length) return "unknown";
  return pool.windows
    .map(quotaWindowLevel)
    .sort((a, b) => (LEVEL_SEVERITY[b] ?? 0) - (LEVEL_SEVERITY[a] ?? 0))[0];
}

function adaptWindowIntel(summaryWin, detailWin, trendResp) {
  const est = summaryWin?.estimate || null;
  const proj = detailWin?.projection || null;
  const usage = detailWin?.usage || null;
  const observed = detailWin?.observed || null;
  const coverage = summaryWin?.coverage || null;

  const fullTokens = est?.fullCapacity?.gross?.median ?? proj?.fullWindowTokens?.estimate ?? null;
  const fullRange = est?.fullCapacity?.gross
    ? [est.fullCapacity.gross.low, est.fullCapacity.gross.high]
    : proj?.fullWindowTokens
      ? [proj.fullWindowTokens.low, proj.fullWindowTokens.high]
      : null;
  const remainingTokens = est?.remaining?.gross?.median ?? proj?.remainingTokens?.estimate ?? null;
  const tokensPerPoint = est?.tokensPerPercent?.gross?.median ?? proj?.tokensPerPoint?.estimate ?? null;
  const newWorkPerPoint = est?.tokensPerPercent?.newWork?.median ?? null;
  const observedWindowTokens = Number.isFinite(usage?.tokens?.total) ? usage.tokens.total : null;
  const debitPoints = Number.isFinite(observed?.debitPoints) ? observed.debitPoints : null;

  const apiEq = usage?.apiEquivalent || null;
  const observedApiUSD = apiEq ? (apiEq.usd ?? apiEq.pricedSubtotalUSD ?? null) : null;
  const unpricedRecords = Number.isFinite(apiEq?.unpricedRecords) ? apiEq.unpricedRecords : 0;
  const pricedRecords = Number.isFinite(apiEq?.pricedRecords) ? apiEq.pricedRecords : 0;
  const estFullUSD = est?.apiReference?.fullUSD?.median ?? proj?.fullWindowPricedUSD?.estimate ?? null;
  const estRemUSD = est?.apiReference?.remainingUSD?.median ?? proj?.remainingPricedUSD?.estimate ?? null;

  const similarTasks = est?.remainingSimilarTasks && Number.isFinite(est.remainingSimilarTasks.low) && Number.isFinite(est.remainingSimilarTasks.high)
    ? est.remainingSimilarTasks
    : null;

  const changeStatus = summaryWin?.change || null;
  const changePercent = Number.isFinite(summaryWin?.changePercent) ? summaryWin.changePercent : null;

  // Real observed token trend inside the verified native quota window (only if >= 3 buckets have real records)
  let tokenTrend = null;
  if (Array.isArray(trendResp?.points)) {
    const recorded = trendResp.points.filter(p => p.observedRecords > 0).length;
    if (trendResp.points.length >= 3 && recorded >= 2) {
      tokenTrend = trendResp.points.map(p => Number.isFinite(p.tokens) ? p.tokens : 0);
    }
  }

  const confidence = est?.confidence || detailWin?.confidence || "insufficient";
  const validSamples = coverage?.validSamples ?? 0;

  return {
    hasEstimate: Number.isFinite(fullTokens) || Number.isFinite(tokensPerPoint),
    fullTokens,
    fullRange,
    remainingTokens,
    tokensPerPoint,
    newWorkPerPoint,
    similarTasks,
    observedWindowTokens,
    debitPoints,
    observedApiUSD,
    pricedRecords,
    unpricedRecords,
    estFullUSD,
    estRemUSD,
    changeStatus,
    changePercent,
    confidence,
    cohortModel: est?.model || null,
    cohortEffort: est?.effort || null,
    cohortSamples: est?.samples ?? null,
    cohortWindows: est?.windows ?? null,
    validSamples,
    requiredData: coverage?.requiredData || null,
    detailReason: detailWin?.reason || null,
    tokenTrend,
  };
}

function localizeIntelReason(poolId, intel) {
  if (poolId === "gemini-chat") return "Gemini Chat 无本机原生 Token 遥测，仅展示额度读数。";
  if (intel?.cohortModel && intel?.hasEstimate) {
    const conf = intel.confidence === "moderate" ? "中等可信度" : "可信度有限";
    const parts = [intel.cohortModel, intel.cohortEffort, conf].filter(Boolean).join(" · ");
    const sampleNote = intel.cohortSamples ? `（${intel.cohortSamples} 条区间 / ${intel.cohortWindows} 个周期）` : "";
    return `容量按本机观测样本折算：${parts}${sampleNote}，其他设备消耗未计入。`;
  }
  if (poolId.startsWith("antigravity-")) {
    return "待积累同账号 CLI 用量与额度扣减样本后可折算 Token 容量。";
  }
  if (intel?.validSamples > 0) {
    return `已记录 ${intel.validSamples} 条样本，待同一周期累积足够跳变后生成容量区间。`;
  }
  return "待同一重置周期内积累至少两次稳定额度变化与本机用量后可折算容量。";
}

function adaptQuotaPools({ quotaResp, intelSummary, windowIntelMap = {}, windowTrendMap = {}, deviceOffline = false, now = Date.now() }) {
  const services = Array.isArray(quotaResp?.services) ? quotaResp.services : [];
  const byId = new Map(services.map(s => [s.id, s]));
  const summaryByKey = new Map(
    (intelSummary?.windows || []).map(w => [`${w.pool}:${w.minutes}`, w])
  );

  const orderedDefs = [...CANONICAL_POOLS];
  for (const s of services) {
    if (!orderedDefs.some(d => d.id === s.id)) {
      const extra = EXTRA_POOL_META[s.id] || { name: s.name || s.id, short: s.name || s.id, sub: "额度池", clients: [] };
      orderedDefs.push({ id: s.id, ...extra });
    }
  }

  return orderedDefs.map(def => {
    const svc = byId.get(def.id) || null;
    const rawSlots = [
      ["short", svc?.shortWindow],
      ["weekly", svc?.weeklyWindow],
    ];
    const activeWindows = [];
    let allDisabled = false;
    let disabledCount = 0;

    for (const [slotKind, slot] of rawSlots) {
      if (!slot) continue;
      if (slot.status === "disabled") {
        disabledCount++;
        continue;
      }
      const spec = describeWindowSpec(slot.windowMinutes, slotKind);
      // STRICT REMAINING SEMANTICS: read remainingPercent directly, NEVER apply 100 - value!
      const remaining = Number.isFinite(slot.remainingPercent)
        ? Math.max(0, Math.min(100, Math.round(slot.remainingPercent)))
        : null;
      const resetAtMs = parseMs(slot.resetAt);
      const lastSeenMs = parseMs(slot.lastSeenAt) ?? parseMs(svc?.lastSeenAt);
      let backendStatus = slot.status || svc?.status || "unknown";
      if (remaining == null) {
        backendStatus = "unknown";
      } else if (resetAtMs != null && resetAtMs <= now) {
        backendStatus = "expired";
      } else if (backendStatus === "ok" && deviceOffline && lastSeenMs != null && now - lastSeenMs > 30 * 60_000) {
        backendStatus = "stale";
      }
      const resetsInMin = resetAtMs != null && resetAtMs > now ? (resetAtMs - now) / 60_000 : null;
      const intelKey = `${def.id}:${spec.apiWindow}`;
      const summaryWin = summaryByKey.get(`${def.id}:${spec.minutes}`)
        || summaryByKey.get(`${def.id}:${slotKind === "weekly" ? 10080 : 300}`)
        || null;
      const intel = adaptWindowIntel(summaryWin, windowIntelMap[intelKey], windowTrendMap[intelKey]);

      activeWindows.push({
        key: spec.apiWindow,
        shortLabel: spec.shortLabel,
        name: spec.name,
        ticks: spec.ticks,
        minutes: spec.minutes,
        remaining,
        resetAtMs,
        resetsInMin,
        lastSeenMs,
        backendStatus,
        intel,
      });
    }

    if (!activeWindows.length) {
      allDisabled = disabledCount > 0;
      const fallbackSummary = summaryByKey.get(`${def.id}:300`) || summaryByKey.get(`${def.id}:10080`) || null;
      activeWindows.push({
        key: "unknown",
        shortLabel: "—",
        name: allDisabled ? "未启用该周期" : "额度窗口",
        ticks: 1,
        minutes: null,
        remaining: null,
        resetAtMs: null,
        resetsInMin: null,
        lastSeenMs: parseMs(svc?.lastSeenAt),
        backendStatus: "unknown",
        disabled: allDisabled,
        intel: adaptWindowIntel(fallbackSummary, null, null),
      });
    }

    const pool = {
      id: def.id,
      name: def.name,
      short: def.short,
      sub: def.sub,
      clients: def.clients,
      lastSeenMs: parseMs(svc?.lastSeenAt),
      source: svc?.source || null,
      allDisabled,
      windows: activeWindows,
      compareDays: intelSummary?.compareDays || 30,
    };
    pool.level = worstPoolLevel(pool);
    pool.flag = allDisabled ? ["未启用", ""] : (POOL_FLAGS[pool.level] || null);
    return pool;
  });
}

function glyphForAgent(id, name) {
  if (id === "codex") return "Cx";
  if (id === "antigravity") return "Ag";
  const clean = String(name || id || "A").trim();
  const parts = clean.split(/[\s_-]+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return clean.slice(0, 2);
}

function inferActivePoolId(clientId, model, linkedPoolIds) {
  if (!linkedPoolIds.length) return null;
  if (linkedPoolIds.length === 1) return linkedPoolIds[0];
  const m = String(model || "").toLowerCase();
  if (clientId === "codex") {
    if (m.includes("spark") && linkedPoolIds.includes("codex-spark")) return "codex-spark";
    return linkedPoolIds.includes("codex") ? "codex" : linkedPoolIds[0];
  }
  if (clientId === "antigravity" && m) {
    if (/(?:claude|sonnet|opus|haiku|gpt|o1|o3|o4)/i.test(m) && linkedPoolIds.includes("antigravity-claude-gpt")) {
      return "antigravity-claude-gpt";
    }
    if (/gemini/i.test(m) && linkedPoolIds.includes("antigravity-gemini")) {
      return "antigravity-gemini";
    }
  }
  return null;
}

function clientMatchesHook(clientId, agentId) {
  const id = String(agentId || "").toLowerCase();
  if (clientId === "codex") return id === "codex";
  if (clientId === "antigravity") return id === "antigravity" || id === "antigravity-cli" || id === "gemini-cli";
  return id === clientId;
}

function adaptAgents({ agentsResp, sessionsResp, tasksResp, quotaPools, activityMap = {}, deviceOffline = false, hasLoaded = true, now = Date.now() }) {
  const rawClients = Array.isArray(agentsResp?.clients) ? agentsResp.clients : [];
  const allSessions = Array.isArray(sessionsResp?.items) ? sessionsResp.items : [];
  const allTasks = Array.isArray(tasksResp?.items) ? tasksResp.items : [];
  const poolIds = quotaPools.map(p => p.id);

  // When Workspace has never fetched data yet (e.g. initial offline load), do not fabricate agents
  const clients = rawClients.length ? rawClients : (!hasLoaded ? [
    { id: "codex", name: "Codex", running: false, status: "unknown", workStatus: "unknown", controls: [] },
    { id: "antigravity", name: "Antigravity", running: false, status: "unknown", workStatus: "unknown", controls: [] },
  ] : []);

  return clients.map(client => {
    const desktopSessions = allSessions
      .filter(s => s.kind !== "hook" && s.clientId === client.id)
      .sort((a, b) => (parseMs(b.updatedAt) || 0) - (parseMs(a.updatedAt) || 0));
    const hookSessions = allSessions
      .filter(s => s.kind === "hook" && clientMatchesHook(client.id, s.agentId))
      .sort((a, b) => (parseMs(b.updatedAt) || 0) - (parseMs(a.updatedAt) || 0));
    const activeTasks = allTasks.filter(t => t.client === client.id && !t.terminal);
    const recentTasks = allTasks.filter(t => t.client === client.id);
    const cachedActivity = activityMap[client.id] || null;

    const waitingSession = desktopSessions.find(s => s.pendingApprovalCount > 0 || s.status === "awaiting_approval")
      || hookSessions.find(s => WAITING_HOOK_STATES.has(s.state) || WAITING_HOOK_STATES.has(s.badge));
    const waitingTask = activeTasks.find(t => t.stage === "awaiting_approval");

    const workingDesktop = desktopSessions.find(s => s.status === "running");
    const workingHook = hookSessions.find(s => WORKING_HOOK_STATES.has(s.state) || s.badge === "working");
    const workingTask = activeTasks.find(t => ["started", "running", "locating", "queued", "delivered"].includes(t.stage));

    const verifiedIdle = desktopSessions.some(s => s.status === "idle" || s.status === "available")
      || hookSessions.some(s => s.state === "idle" || s.badge === "idle");

    let state = "unknown";
    let waitingReason = null;
    if (!hasLoaded) {
      state = deviceOffline ? "offline" : "unknown";
    } else if (deviceOffline) {
      state = "offline";
    } else if (!client.running && client.status === "offline" && !hookSessions.length) {
      state = "offline";
    } else if (waitingSession || waitingTask) {
      state = "waiting";
      waitingReason = waitingSession?.pendingApprovalCount
        ? `等待本机权限确认（${waitingSession.pendingApprovalCount} 项）`
        : "等待操作确认";
    } else if (client.workStatus === "running" || workingDesktop || workingHook || workingTask) {
      state = "working";
    } else if (verifiedIdle) {
      state = "idle";
    } else if (!client.running) {
      state = "offline";
    } else {
      // Online != working: running process without verified session state stays explicitly "unknown"
      state = "unknown";
    }

    const focusSession = waitingSession || workingDesktop || desktopSessions[0] || hookSessions[0] || null;
    const rawModel = focusSession?.currentModel?.model
      || activeTasks[0]?.currentModel?.model
      || (typeof activeTasks[0]?.currentModel === "string" ? activeTasks[0].currentModel : null)
      || (cachedActivity?.status === "ok" ? cachedActivity.model : null)
      || null;
    const rawEffort = focusSession?.currentModel?.effort
      || activeTasks[0]?.currentModel?.effort
      || (cachedActivity?.status === "ok" ? cachedActivity.effort : null)
      || null;

    let taskText = "";
    let projectLabel = focusSession?.projectName || "";
    if (!hasLoaded) {
      taskText = deviceOffline ? "Mac 离线，无法读取实时状态" : "正在读取智能体状态…";
    } else if (state === "working") {
      taskText = workingTask?.title
        || workingDesktop?.title
        || workingHook?.title
        || (projectLabel ? `正在 ${projectLabel} 中执行` : "正在执行原生回合");
    } else if (state === "waiting") {
      taskText = waitingTask?.title || focusSession?.title || focusSession?.projectName || "会话正在等待人工确认";
    } else if (state === "idle") {
      taskText = focusSession?.title
        ? `最近会话：${focusSession.title}`
        : (projectLabel ? `空闲会话 · ${projectLabel}` : "客户端已就绪，当前空闲");
    } else if (state === "offline") {
      taskText = focusSession?.title ? `上次会话：${focusSession.title}` : "客户端未在 Mac 上启动";
    } else {
      taskText = client.running
        ? "客户端在线，暂未观测到明确会话状态"
        : "状态未知";
    }

    const linkedIds = poolIds.filter(pid => pid === client.id || pid.startsWith(client.id + "-"));
    const activePoolId = inferActivePoolId(client.id, rawModel, linkedIds);
    const pools = linkedIds.map(pid => ({
      id: pid,
      active: pid === activePoolId,
    }));
    // Chips shown on the Agent card: active pool if model identifies one; otherwise all linked pools (max 2) without claiming active model
    const chipPoolIds = activePoolId ? [activePoolId] : linkedIds.slice(0, 2);

    const delegatableCount = desktopSessions.filter(s => s.canDelegate).length;
    return {
      id: client.id,
      name: client.name || client.id,
      glyph: glyphForAgent(client.id, client.name),
      state,
      running: Boolean(client.running),
      canSend: Boolean(client.controls?.includes("confirmed_send")),
      delegatableCount,
      model: rawModel || "模型未知",
      hasVerifiedModel: Boolean(rawModel),
      effort: rawEffort || null,
      task: taskText,
      project: projectLabel || null,
      waitingReason,
      pools,
      chipPoolIds,
      sessions: [...desktopSessions, ...hookSessions].slice(0, 6).map(s => ({
        id: s.id,
        title: s.title || s.projectName || "未命名会话",
        projectName: s.projectName || null,
        status: s.status || s.state || s.badge || "unknown",
        model: s.currentModel?.model || null,
        effort: s.currentModel?.effort || null,
        updatedAtMs: parseMs(s.updatedAt),
        canDelegate: Boolean(s.canDelegate),
        kind: s.kind || "desktop",
        pendingApprovalCount: s.pendingApprovalCount || 0,
      })),
      recentReportTask: recentTasks.find(t => t.hasReport) || null,
      updatedAtMs: parseMs(focusSession?.updatedAt) || parseMs(activeTasks[0]?.startedAt) || null,
    };
  });
}

function computeDispatchSummary({ device, agents, quotaPools }) {
  if (device.status === "offline") {
    return { label: "调度状态", text: "Mac 离线 — 连接恢复后可派发任务", right: null };
  }
  if (!agents.length) {
    return { label: "调度状态", text: "正在读取客户端与额度信息…", right: null };
  }
  const poolById = new Map(quotaPools.map(p => [p.id, p]));
  const onlineAgents = agents.filter(a => a.state !== "offline");
  if (!onlineAgents.length) {
    return { label: "客户端状态", text: "各执行客户端当前均未在 Mac 上启动", right: null };
  }

  const summaries = [];
  const exhaustedResets = [];
  let anyFreshPool = false;

  let totalFreshPools = 0;
  for (const agent of onlineAgents) {
    const linkedPools = agent.pools.map(p => poolById.get(p.id)).filter(Boolean);
    if (!linkedPools.length) continue;

    const freshAvailable = linkedPools.filter(p => {
      const realWins = p.windows.filter(w => w.remaining != null);
      if (!realWins.length) return false;
      const levels = realWins.map(quotaWindowLevel);
      if (levels.some(l => ["unknown", "stale", "expired"].includes(l))) return false;
      anyFreshPool = true;
      return realWins.every(w => w.remaining > 0);
    });

    for (const p of linkedPools) {
      const emptyWins = p.windows.filter(w => w.remaining === 0 && Number.isFinite(w.resetsInMin));
      if (emptyWins.length) {
        const blockMin = Math.max(...emptyWins.map(w => w.resetsInMin));
        exhaustedResets.push({ poolName: p.short, agentName: agent.name, resetsInMin: blockMin });
      }
    }

    if (freshAvailable.length) {
      totalFreshPools += freshAvailable.length;
      const statusPart = agent.state === "working" ? "执行中"
        : agent.state === "waiting" ? "等待确认"
          : agent.delegatableCount > 0 ? "空闲就绪"
            : "在线";
      summaries.push({ name: agent.name, statusPart, pools: freshAvailable });
    }
  }

  if (summaries.length) {
    const text = summaries.map(s => `${s.name} ${s.statusPart}`).join(" · ");
    const right = summaries.length === 1 && summaries[0].pools.length === 1
      ? summaries[0].pools[0].windows.filter(w => w.remaining != null).map(w => w.remaining).join(" · ") + "%"
      : `${totalFreshPools} 池可用`;
    return { label: "可用客户端", text, right };
  }

  if (exhaustedResets.length) {
    exhaustedResets.sort((a, b) => a.resetsInMin - b.resetsInMin);
    const first = exhaustedResets[0];
    return {
      label: "额度受限",
      text: `在线客户端关联额度已耗尽 — ${first.poolName} 预计 ${formatDurationMin(first.resetsInMin)} 后重置`,
      right: null,
    };
  }

  if (!anyFreshPool) {
    return { label: "额度状态", text: "暂无新鲜额度读数，实际派发前将在 Mac 本机核对", right: null };
  }

  return { label: "调度概览", text: "在线客户端额度待核实", right: null };
}

const PROJECT_STAGE_MAP = Object.freeze({
  running: { status: "running", label: "执行中", tone: "accent" },
  started: { status: "running", label: "执行中", tone: "accent" },
  locating: { status: "running", label: "定位会话", tone: "accent" },
  queued: { status: "queued", label: "已入队", tone: "" },
  awaiting_approval: { status: "waiting_approval", label: "等待批准", tone: "warn" },
  waiting: { status: "waiting", label: "等待中", tone: "warn" },
  paused: { status: "paused", label: "已暂停", tone: "" },
  completed: { status: "completed", label: "已完成", tone: "ok" },
  blocked: { status: "blocked", label: "受阻", tone: "danger" },
  cancelled: { status: "cancelled", label: "已取消", tone: "" },
  revoked: { status: "revoked", label: "已撤销", tone: "" },
});

function stepVisualState(stage) {
  if (stage === "completed") return "done";
  if (["running", "started", "locating", "queued", "delivered"].includes(stage)) return "now";
  if (["waiting", "awaiting_approval", "paused", "quota_exhausted", "blocked", "failed", "interrupted"].includes(stage)) return "hold";
  return "todo";
}

function adaptProjectSteps(project, detail) {
  const rawSteps = Array.isArray(detail?.steps) ? [...detail.steps] : [];
  if (detail?.current && !rawSteps.some(s => s.taskId && s.taskId === detail.current.id)) {
    rawSteps.push({
      number: rawSteps.length + 1,
      purpose: detail.current.purpose || "execute",
      taskId: detail.current.id,
      client: detail.current.client,
      model: detail.current.currentModel?.model || detail.current.currentModel || null,
      effort: detail.current.currentModel?.effort || null,
      stage: detail.current.stage,
      hasReport: detail.current.hasReport,
    });
  }
  if (!rawSteps.length) {
    const st = project.stage;
    return [{
      name: st === "queued" ? "排队等待投递" : st === "locating" ? "定位原生会话" : st === "paused" ? "已暂停" : "准备与执行",
      state: stepVisualState(st),
      note: [project.currentClient || project.client, detail?.waitingReason || detail?.error].filter(Boolean).join(" · "),
      taskId: null,
      canReadReport: false,
    }];
  }
  return rawSteps.map((s, idx) => {
    const purpose = s.purpose === "review" ? "只读复核" : "执行回合";
    const num = s.number ? `#${s.number} ` : `#${idx + 1} `;
    const noteParts = [
      s.client,
      s.model,
      s.effort,
      s.stage && (PROJECT_STAGE_MAP[s.stage]?.label || s.stage),
    ].filter(Boolean);
    return {
      name: `${num}${purpose}`,
      state: stepVisualState(s.stage),
      note: noteParts.join(" · "),
      taskId: s.taskId || null,
      stage: s.stage || null,
      canReadReport: Boolean(s.taskId && s.stage === "completed"),
    };
  });
}

function fileKindBadge(filename) {
  const ext = String(filename || "").split(".").pop().toUpperCase();
  if (ext && ext !== String(filename || "").toUpperCase() && ext.length <= 5) return ext;
  return "FILE";
}

function adaptProjects({ projectsResp, projectDetailsMap = {}, deviceOffline = false, now = Date.now() }) {
  const items = Array.isArray(projectsResp?.items) ? projectsResp.items : [];
  const active = [];
  const done = [];

  for (const item of items) {
    const detail = projectDetailsMap[item.id] || null;
    const rawStage = detail?.stage || item.stage || "unknown";
    const terminal = detail ? Boolean(detail.terminal) : Boolean(item.terminal);
    const quotaResetMs = parseMs(detail?.quotaWait?.resetAt);
    // Only display resume countdown when an actual scheduled quotaWait.resetAt exists in the future!
    const hasValidQuotaSchedule = quotaResetMs != null && quotaResetMs > now && !terminal;
    const resumeInMin = hasValidQuotaSchedule ? (quotaResetMs - now) / 60_000 : null;

    let stageMeta = PROJECT_STAGE_MAP[rawStage] || { status: rawStage, label: rawStage, tone: "" };
    if (rawStage === "waiting" && detail?.quotaWait) {
      stageMeta = { status: "waiting_quota", label: "等待额度恢复", tone: "warn" };
    } else if (deviceOffline && !terminal && ["running", "started"].includes(rawStage)) {
      stageMeta = { status: "running", label: "Mac 端执行中（离线未同步）", tone: "" };
    }

    const steps = adaptProjectSteps(item, detail);
    const activeStepIdx = Math.max(0, steps.findIndex(s => s.state === "now" || s.state === "hold"));
    const updatedMs = parseMs(detail?.endedAt || item.endedAt || detail?.startedAt || item.startedAt || detail?.sentAt || item.sentAt);
    const artifacts = Array.isArray(detail?.artifacts) ? detail.artifacts.map(a => ({
      name: a.name || a.path || "artifact",
      kind: fileKindBadge(a.name || a.path),
      sizeBytes: Number.isFinite(a.size) ? a.size : null,
      sizeLabel: Number.isFinite(a.size) ? formatBytes(a.size) : (a.status || ""),
      status: a.status || "unknown",
      downloadable: a.status === "verified_file" && rawStage === "completed",
    })) : [];

    const summary = detail?.error
      || detail?.waitingReason
      || detail?.scope?.goal
      || (item.currentModel?.model ? `${item.currentClient || item.client || ""} · ${item.currentModel.model}` : "")
      || "";

    const adapted = {
      id: item.id,
      name: detail?.title || item.title || "未命名项目",
      rawStage,
      status: stageMeta.status,
      statusLabel: stageMeta.label,
      statusTone: stageMeta.tone,
      terminal,
      agent: detail?.currentClient || item.currentClient || detail?.client || item.client || "Character OS",
      steps,
      phaseIndex: activeStepIdx,
      currentStageLabel: steps[activeStepIdx]?.name || stageMeta.label,
      summary,
      goal: detail?.scope?.goal || null,
      waitingReason: detail?.waitingReason || null,
      error: detail?.error || null,
      dispatchCount: Number.isFinite(detail?.dispatchCount) ? detail.dispatchCount : null,
      quotaResetMs: hasValidQuotaSchedule ? quotaResetMs : null,
      resumeInMin,
      updatedMs,
      chatId: detail?.chatId || item.chatId || null,
      hasReport: Boolean(detail?.hasReport ?? item.hasReport),
      artifacts,
      detailLoaded: Boolean(detail),
      canPause: ["waiting", "running"].includes(rawStage),
      canResume: rawStage === "paused",
      canCancel: ["waiting", "running", "paused"].includes(rawStage),
    };

    if (terminal) done.push(adapted);
    else active.push(adapted);
  }

  return {
    active,
    done,
    nextOffset: projectsResp?.nextOffset ?? null,
    total: projectsResp?.total ?? items.length,
  };
}

function adaptTelemetry({ usageToday, usageYesterday, genToday, genRequestsToday }) {
  const totalToday = usageToday?.tokens?.total;
  const totalYesterday = usageYesterday?.tokens?.total;
  let deltaPct = null;
  if (Number.isFinite(totalToday) && Number.isFinite(totalYesterday) && totalYesterday > 0) {
    deltaPct = Math.round(((totalToday - totalYesterday) / totalYesterday) * 100);
  }

  // cacheHitRate from Core API is a 0..1 ratio (matchedCached / matchedInput)
  const rawCache = usageToday?.cacheHitRate;
  const cacheHitPct = Number.isFinite(rawCache)
    ? Math.round(rawCache <= 1 ? rawCache * 100 : rawCache)
    : null;

  const apiEq = usageToday?.apiEquivalent || null;
  const apiUSD = apiEq ? (apiEq.usd ?? apiEq.pricedSubtotalUSD ?? null) : null;
  const pricedRecords = Number.isFinite(apiEq?.pricedRecords) ? apiEq.pricedRecords : 0;
  const unpricedRecords = Number.isFinite(apiEq?.unpricedRecords) ? apiEq.unpricedRecords : 0;

  let apiSub = "公开费率参考 · 非实付";
  if (apiUSD == null) {
    apiSub = unpricedRecords > 0 ? `${unpricedRecords} 条记录未设参考单价` : "暂无已定价记录";
  } else if (unpricedRecords > 0) {
    apiSub = `已定价小计 · 另 ${unpricedRecords} 条未计价`;
  }

  // Generation speed: keep strict basis compatibility (never mix incompatible sources/metrics)
  const topCompleted = genToday?.completed?.items?.[0] || null;
  const liveEstimate = genToday?.live?.observedSse?.[0] || genToday?.live?.generatingEstimates?.[0] || null;
  let speedVal = null;
  let speedSub = "今日暂无测速样本";
  let speedSeries = null;

  if (topCompleted && Number.isFinite(topCompleted.averageTokPerSecond)) {
    speedVal = Math.round(topCompleted.averageTokPerSecond);
    speedSub = `${topCompleted.agent || "本机"} · ${topCompleted.count} 次采样均值`;
    const reqItems = Array.isArray(genRequestsToday?.items) ? genRequestsToday.items : [];
    const compatible = reqItems
      .filter(r => r.source === topCompleted.source && r.metric === topCompleted.metric && Number.isFinite(r.tokPerSecond))
      .reverse();
    if (compatible.length >= 3) {
      speedSeries = compatible.map(r => r.tokPerSecond);
    }
  } else if (liveEstimate && Number.isFinite(liveEstimate.tokPerSecond)) {
    speedVal = Math.round(liveEstimate.tokPerSecond);
    speedSub = `${liveEstimate.model || liveEstimate.agent || "实时"} · 当前流式观测`;
  }

  return {
    loaded: Boolean(usageToday || genToday),
    tokensToday: Number.isFinite(totalToday) ? totalToday : null,
    tokensDeltaPct: deltaPct,
    hasRecordsToday: usageToday?.coverage?.state === "records_present",
    apiUSD,
    apiSub,
    pricedRecords,
    unpricedRecords,
    cacheHitPct,
    cachePairedRecords: usageToday?.cacheCoverage?.pairedUsageRecords ?? 0,
    speed: speedVal,
    speedSub,
    speedSeries,
  };
}

function adaptUsageHistory({ trend7d, agentGroupsToday, now = Date.now() }) {
  const points = Array.isArray(trend7d?.points) ? trend7d.points : [];
  const bars = points.slice(-7).map(pt => {
    const startMs = parseMs(pt.from);
    let dayLabel = "—";
    if (startMs != null) {
      const d = new Date(startMs);
      dayLabel = d.toDateString() === new Date(now).toDateString()
        ? "今日"
        : d.toLocaleDateString("zh-CN", { weekday: "short" }).replace("周", "周");
    }
    return {
      label: dayLabel,
      tokens: Number.isFinite(pt.tokens) ? pt.tokens : 0,
      hasData: pt.tokens != null && pt.observedRecords > 0,
    };
  });

  const rawGroups = Array.isArray(agentGroupsToday?.items) ? agentGroupsToday.items : [];
  const total = rawGroups.reduce((acc, g) => acc + (Number.isFinite(g.totalTokens) ? g.totalTokens : 0), 0);
  const byAgent = total > 0
    ? rawGroups
      .filter(g => Number.isFinite(g.totalTokens) && g.totalTokens > 0)
      .map(g => {
        const rawKey = typeof g.key === "string" ? g.key : "unknown";
        const name = rawKey === "codex" ? "Codex"
          : rawKey === "antigravity" ? "Antigravity"
            : rawKey === "character" ? "Character OS"
              : rawKey;
        return {
          name,
          tokens: g.totalTokens,
          pct: Math.max(1, Math.round((g.totalTokens / total) * 100)),
        };
      })
    : [];

  return { bars, byAgent };
}

function buildBlockers({ connection, pendingPlans = [], agents = [], quotaPools = [], activeProjects = [] }) {
  const blockers = [];
  const phase = connection?.phase || "unpaired";

  if (phase === "offline") {
    blockers.push({
      id: "conn:offline",
      kind: "auth",
      title: "Mac 当前离线",
      detail: connection?.lastSeen
        ? `上次在线 ${formatAgoMs(connection.lastSeen)} · 请确认 Mac 已唤醒且开启远程访问`
        : "请确认 Mac 上的 Character OS 正在运行并已连接网络",
      actionLabel: "重试",
    });
  } else if (phase === "network") {
    blockers.push({
      id: "conn:network",
      kind: "auth",
      title: "网络连接中断",
      detail: "正在尝试恢复与 Relay 的加密连接，Mac 上的后台项目不受影响",
      actionLabel: "重连",
    });
  } else if (phase === "untrusted") {
    blockers.push({
      id: "conn:untrusted",
      kind: "auth",
      title: "设备身份校验失败",
      detail: "安全握手未能核实设备证明，请在设置中检查或重新配对",
      actionLabel: "查看",
    });
  }

  for (const plan of pendingPlans) {
    if (!plan?.id) continue;
    blockers.push({
      id: `plan:${plan.id}`,
      kind: "approval",
      title: "待确认项目或委托授权卡",
      detail: plan.scope?.goal || plan.preview?.message || "核对范围后可批准后台执行",
      plan,
      actionLabel: "审阅",
    });
  }

  for (const agent of agents) {
    if (agent.state === "waiting" && agent.waitingReason) {
      blockers.push({
        id: `agent:${agent.id}`,
        kind: "native_approval",
        title: `${agent.name} 等待确认`,
        detail: `${agent.waitingReason} · ${agent.task}`,
        agentId: agent.id,
        actionLabel: "详情",
      });
    }
  }

  for (const pool of quotaPools) {
    if (pool.level === "empty") {
      const emptyWin = pool.windows.find(w => w.remaining === 0);
      const resetNote = emptyWin?.resetsInMin != null
        ? `预计 ${formatDurationMin(emptyWin.resetsInMin)} 后重置`
        : "等待额度重置";
      const pausedCount = activeProjects.filter(p => p.status === "waiting_quota").length;
      blockers.push({
        id: `quota:${pool.id}`,
        kind: "quota",
        title: `${pool.name} 额度已耗尽`,
        detail: pausedCount ? `${resetNote} · ${pausedCount} 个项目等待恢复` : resetNote,
        poolId: pool.id,
        actionLabel: "查看",
      });
    }
  }

  return blockers;
}

function adaptWorkspaceViewModel({
  connection,
  lastDataAt,
  raw,
  projectDetailsMap = {},
  windowIntelMap = {},
  windowTrendMap = {},
  activityMap = {},
  pendingPlans = [],
  now = Date.now(),
}) {
  const phase = connection?.phase || "unpaired";
  const deviceOffline = phase === "offline" || phase === "network" || phase === "untrusted";
  const link = phase === "online" ? "connected" : phase === "connecting" ? "reconnecting" : "disconnected";
  const deviceStatus = phase === "online" ? "online" : phase === "connecting" ? "degraded" : "offline";
  const hasLoaded = Boolean(raw);
  const syncBasisMs = lastDataAt || connection?.lastSeen || null;
  const syncedAgoSec = syncBasisMs ? Math.max(0, Math.floor((now - syncBasisMs) / 1000)) : null;

  const quotaPools = adaptQuotaPools({
    quotaResp: raw?.quota,
    intelSummary: raw?.intelSummary,
    windowIntelMap,
    windowTrendMap,
    deviceOffline,
    now,
  });

  const agents = adaptAgents({
    agentsResp: raw?.agents,
    sessionsResp: raw?.sessions,
    tasksResp: raw?.tasks,
    quotaPools,
    activityMap,
    deviceOffline,
    hasLoaded,
    now,
  });

  const projects = adaptProjects({
    projectsResp: raw?.projects,
    projectDetailsMap,
    deviceOffline,
    now,
  });

  const telemetry = adaptTelemetry({
    usageToday: raw?.usageToday,
    usageYesterday: raw?.usageYesterday,
    genToday: raw?.genToday,
    genRequestsToday: raw?.genRequestsToday,
  });

  const device = {
    name: connection?.identity?.deviceName || "Mac",
    status: deviceStatus,
    link,
    phase,
    syncedAgoSec,
    lastSeenMs: connection?.lastSeen || null,
  };

  device.blockers = buildBlockers({
    connection,
    pendingPlans,
    agents,
    quotaPools,
    activeProjects: projects.active,
  });

  const dispatch = computeDispatchSummary({ device, agents, quotaPools });

  return {
    loading: !hasLoaded && phase === "online",
    hasLoaded,
    device,
    quota: quotaPools,
    dispatch,
    agents,
    projects,
    telemetry,
  };
}

module.exports = {
  CANONICAL_POOLS,
  LEVEL_SEVERITY,
  POOL_FLAGS,
  parseMs,
  formatDurationMin,
  formatAgoSec,
  formatAgoMs,
  formatTokens,
  formatTokensCompactEn,
  formatBytes,
  formatLocalClock,
  describeWindowSpec,
  quotaWindowLevel,
  worstPoolLevel,
  localizeIntelReason,
  adaptQuotaPools,
  adaptAgents,
  computeDispatchSummary,
  adaptProjects,
  adaptTelemetry,
  adaptUsageHistory,
  adaptWorkspaceViewModel,
};
