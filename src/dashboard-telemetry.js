"use strict";

(() => {
  const panel = document.getElementById("wsTelemetryPanel");
  if (!panel) return;
  const targets = Object.fromEntries([...panel.querySelectorAll("[data-telemetry]")]
    .map(element => [element.dataset.telemetry, element]));
  const agents = { codex: "Codex", antigravity: "Antigravity", character: "Character OS" };
  const SVG_NS = "http://www.w3.org/2000/svg";
  const VALID_RANGES = new Set(["1m", "1h", "1d", "7d", "30d"]);
  const VALID_MODES = new Set(["interval", "cumulative"]);

  const labels = {
    en: {
      live: "Overview", details: "Agents", consumptionSection: "Token consumption trend",
      liveStreamSection: "Generation throughput",
      daily: "Tokens today", latestSpend: "Latest request", avgSpendRate: "Range avg spend rate", active: "Active sessions",
      rate: "Live visible speed", average: "Avg. generation output",
      estimated: "Est.", tokenizer: "Local tokenizer", native: "Native counts & timing",
      speed60: "Last 60 seconds", speedHour: "Last hour",
      modelWindow: "Model output · active item windows",
      visibleWindow: "Visible text · message windows", reasoningWindow: "Reasoning · item windows",
      decodeWindow: "Model output · native streaming phase",
      visibleStream: "Visible output · SSE text", visibleRequest: "Visible text · first to last chunk",
      speedBasis: "Throughput measurement", lastMeasured: "Latest measured request", sessionAvg: "Session average",
      requestAverage: "Completed request average", inferredSpeed: "In-flight estimate", sseObserved: "Observed SSE text",
      requestWindowTime: "Generation interval", speedReferences: "Matching recent samples",
      endToEndAverage: "Latest request average incl. TTFT", speedLegend: "Generation throughput legend",
      sessionPeak: "Session peak", sampleCount: "Output tokens", sampleDuration: "Measured window",
      speedNoSample: "No measurable samples in this window", speedIdle: "Idle", speedUnknown: "Generation state unavailable",
      speedWaiting: "Waiting for first output", speedGenerating: "Generating", speedTools: "Tool execution",
      liveSpeedEmpty: "No visible SSE text in the last 60 seconds",
      liveSpeedSource: "Streaming text observed locally · estimated tokens",
      codexSpeedSource: "Completed rollout items · tool execution excluded · total model output includes reasoning",
      antigravitySpeedSource: "Completed SQLite requests · streaming phase excludes TTFT · output includes reasoning and generated tool arguments",
      estimatedRequestSource: "Completed SSE requests · estimated text tokens",
      responseTokens: "Non-thinking output", generationReasoning: "Thinking output",
      "visible-3s": "last 3 seconds", "turn-ttft": "turn", "request-ttft": "request",
      "codex-item-timing": "Codex rollout timings", "antigravity-native-timing": "Antigravity SQLite timings",
      waiting: "Waiting for telemetry…", missing: "Unavailable", noHistory: "No recorded token usage in this range",
      zeroHistory: "Recorded 0 tokens in this range",
      input: "Input", uncached: "Uncached input", cached: "Cached input",
      output: "Output", reasoning: "Reasoning", total: "Total tokens", cumulativeTotal: "Cumulative total",
      context: "Context", ttft: "First output",
      model: "Model", effort: "Effort", client: "Client", projectId: "Project", sessionId: "Session", any: "All",
      range1m: "1 min", range1h: "1 hour", range1d: "Today", range7d: "7 days", range30d: "30 days",
      modeInterval: "Per bucket", modeCumulative: "Cumulative",
      perMinuteLabel: "Per-minute token consumption", perFiveSecLabel: "Per-5s token consumption",
      perHourLabel: "Per-hour token consumption", perDayLabel: "Daily token consumption",
      cumulativeLabel: "Cumulative token consumption",
      yUnit1m: "Tokens / 5s (bucket sum)", yUnit1h: "Tokens / min (bucket sum)",
      yUnit1d: "Tokens / hour (bucket sum)", yUnitDay: "Tokens / day (bucket sum)",
      yUnitCum: "Cumulative tokens (from range start)",
      metaYUnit: "Y-axis", metaPeakBucket: "Peak bucket", metaRangeCum: "Range cumulative",
      metaYMax: "Y-axis ceiling",
      partialCoverageTag: "Partial coverage (records start {since})",
      aggRate: "Range avg spend rate: {rate} tok/min",
      aggRateSub: "Range: {range}",
      rateInfoTitle: "Range average consumption rate (tok/min)",
      rateFormulaLine: "Formula: {total} tok ÷ {minutes} min = {rate} tok/min",
      rateFormulaEmpty: "Formula: recorded tokens in selected range ÷ actual elapsed minutes",
      rateIncludesLine: "Includes total input (uncached + cached) and total output (including reasoning when reported). Subset fields are never double-counted.",
      rateDenomLine: "Denominator: actual elapsed minutes from the range start to now (not full future hours/days).",
      rateOpenBucketLine: "Current in-progress bucket is included using recorded requests and elapsed time up to now.",
      rateCoverageFull: "Coverage: local history spans the selected range start.",
      rateCoveragePartial: "Incomplete coverage: local telemetry records begin at {since}, after the start of this range.",
      rateDistinction: "Per-bucket mode shows the sum of recorded tokens inside each time bucket (not an average). Cumulative mode sums from the range start.",
      latestRequestText: "Latest request: {client} · {model} · {total} tok (in {input} / cached {cached} / out {output}) · {time} · {source}",
      latestRequestNone: "Latest request: no matching token records in this range",
      tooltipRequests: "Requests", tooltipCurrentBucket: "In progress",
      tooltipNoBucketData: "No recorded token usage in this bucket",
      tooltipCumulativePrefix: "Cumulative through {time}",
      tooltipSubsetNote: "Cached is part of input; reasoning is part of output.",
      hit: "Cache hit rate", usage: "Latest usage", run: "Active",
      measured: "Measured", official: "Native count", composition: "Token breakdown",
      subset: "Cached tokens are part of input. Reasoning tokens are part of output.",
      unavailable: "Telemetry is currently unavailable.", calls: "Requests", failed: "Failed", retries: "Retries", cancelled: "Cancelled",
      refreshLive: "Live updates", refreshIdle: "Auto-refresh (idle)", updatedAt: "Updated {time}",
      sourcesPrefix: "Sources",
      "codex-rollout": "Codex rollout", "codex-turn-event": "Codex turn", "codex-app-server": "Codex App Server", "codex-message-timing": "Codex message timing",
      "character-api": "Model API", "character-stream": "Model stream",
      "antigravity-transcript": "Antigravity transcript", "character-visible-stream": "Visible stream",
      "codex-desktop": "Codex Desktop", "codex-cli": "Codex CLI", "character-os": "Character OS",
      "antigravity-desktop": "Antigravity Desktop", "antigravity-ide": "Antigravity IDE", "antigravity-cli": "Antigravity CLI",
    },
    zh: {
      live: "遥测概览", details: "Agent 明细", consumptionSection: "Token 消耗趋势",
      liveStreamSection: "生成吞吐",
      daily: "今日累计 Token", latestSpend: "最近一次请求", avgSpendRate: "区间平均消耗速率", active: "活跃会话",
      rate: "实时可见输出速度", average: "单次生成平均输出速度",
      estimated: "估算", tokenizer: "本地分词器", native: "原生计数与计时",
      speed60: "最近 60 秒", speedHour: "最近一小时",
      modelWindow: "模型总输出 · 模型活动窗口",
      visibleWindow: "可见正文 · 消息时间窗", reasoningWindow: "推理输出 · 推理时间窗",
      decodeWindow: "模型总输出 · 原生流式阶段",
      visibleStream: "可见输出 · SSE 文本", visibleRequest: "可见正文 · 首末文本增量",
      speedBasis: "吞吐采样口径", lastMeasured: "最近一次可测请求", sessionAvg: "会话均速",
      requestAverage: "已完成请求均速", inferredSpeed: "生成中估算", sseObserved: "SSE 流式观测",
      requestWindowTime: "生成区间", speedReferences: "同模型、同档位近期样本",
      endToEndAverage: "最近请求均速（含 TTFT）", speedLegend: "生成吞吐图例",
      sessionPeak: "会话峰值", sampleCount: "输出 Token", sampleDuration: "实测时间窗",
      speedNoSample: "当前时段没有可测样本", speedIdle: "空闲", speedUnknown: "生成状态不可用",
      speedWaiting: "等待首个输出", speedGenerating: "正在生成", speedTools: "工具执行",
      liveSpeedEmpty: "最近 60 秒没有可见 SSE 文本",
      liveSpeedSource: "本机观测流式文本 · Token 数为估算",
      codexSpeedSource: "请求完成后的会话日志采样 · 排除工具执行 · 模型总输出包含推理",
      antigravitySpeedSource: "请求完成后的 SQLite 采样 · 流式阶段排除首字等待 · 输出包含推理及生成的工具参数",
      estimatedRequestSource: "SSE 请求完成后采样 · 正文 Token 数为估算",
      responseTokens: "非推理输出", generationReasoning: "推理输出",
      "visible-3s": "最近 3 秒", "turn-ttft": "回合", "request-ttft": "请求",
      "codex-item-timing": "Codex 会话计时", "antigravity-native-timing": "Antigravity SQLite 计时",
      waiting: "正在读取遥测…", missing: "不可用", noHistory: "此时间范围内暂无真实消耗记录",
      zeroHistory: "此时间范围内记录为 0 Token",
      input: "输入", uncached: "非缓存输入", cached: "缓存输入",
      output: "输出", reasoning: "推理 Token", total: "总 Token", cumulativeTotal: "累计总 Token",
      context: "上下文", ttft: "首个输出",
      model: "模型", effort: "推理档位", client: "客户端", projectId: "项目", sessionId: "会话", any: "全部",
      range1m: "最近 1 分钟", range1h: "最近 1 小时", range1d: "今日", range7d: "最近 7 天", range30d: "最近 30 天",
      modeInterval: "分时段消耗", modeCumulative: "累计消耗",
      perMinuteLabel: "每分钟 Token 消耗", perFiveSecLabel: "每 5 秒 Token 消耗",
      perHourLabel: "每小时 Token 消耗", perDayLabel: "每日 Token 消耗",
      cumulativeLabel: "累计 Token 消耗",
      yUnit1m: "Token / 5 秒（桶内总和）", yUnit1h: "Token / 分钟（桶内总和）",
      yUnit1d: "Token / 小时（桶内总和）", yUnitDay: "Token / 日（桶内总和）",
      yUnitCum: "累计 Token（自区间起点累加）",
      metaYUnit: "纵轴单位", metaPeakBucket: "峰值单桶", metaRangeCum: "区间累计",
      metaYMax: "纵轴上界",
      partialCoverageTag: "数据覆盖不完整（本机记录始于 {since}）",
      aggRate: "区间平均消耗速率：{rate} tok/min",
      aggRateSub: "当前区间：{range}",
      rateInfoTitle: "区间平均消耗速率（tok/min）口径说明",
      rateFormulaLine: "计算公式：{total} tok ÷ {minutes} 分钟 = {rate} tok/min",
      rateFormulaEmpty: "计算公式：选定区间已记录总 Token ÷ 实际统计时长（分钟）",
      rateIncludesLine: "包含字段：总输入（非缓存输入 + 缓存输入）与总输出（含可用推理 Token）；缓存与推理为子集，绝不重复累加。",
      rateDenomLine: "时间分母：自选定区间起点至当前时刻的实际已流逝分钟数（不计入尚未到来的未来时段）。",
      rateOpenBucketLine: "当前未结束时段：按截至当前时刻的已记录请求量与实际已流逝时长计入。",
      rateCoverageFull: "数据覆盖：本机历史记录早于当前所选区间起点。",
      rateCoveragePartial: "数据覆盖不完整：本机记录始于 {since}，晚于当前所选区间起点，请结合实际采样范围解读。",
      rateDistinction: "分时段模式表示每个时间桶内的 Token 用量总和（非平均值）；累计模式表示自选定区间起点起的累计用量。",
      latestRequestText: "最近一次请求：{client} · {model} · {total} tok（输入 {input} / 缓存 {cached} / 输出 {output}）· {time} · {source}",
      latestRequestNone: "最近一次请求：当前筛选范围内暂无记录",
      tooltipRequests: "请求数", tooltipCurrentBucket: "当前时段",
      tooltipNoBucketData: "该时间桶内暂无消耗记录",
      tooltipCumulativePrefix: "截至 {time} 累计",
      tooltipSubsetNote: "缓存输入计入输入，推理 Token 计入输出，不重复计算。",
      hit: "缓存命中率", usage: "最新消耗", run: "活跃",
      measured: "本地测量", official: "原生计数", composition: "Token 构成",
      subset: "缓存输入计入输入，推理 Token 计入输出。",
      unavailable: "遥测暂不可用。", calls: "请求", failed: "失败", retries: "重试", cancelled: "取消",
      refreshLive: "实时推送监听中", refreshIdle: "自动刷新（空闲低频）", updatedAt: "更新于 {time}",
      sourcesPrefix: "数据来源",
      "codex-rollout": "Codex 会话日志", "codex-turn-event": "Codex 回合事件", "codex-app-server": "Codex App Server", "codex-message-timing": "Codex 消息时间",
      "character-api": "模型 API", "character-stream": "模型流", "antigravity-transcript": "Antigravity 会话日志",
      "character-visible-stream": "可见输出流",
      "codex-desktop": "Codex Desktop", "codex-cli": "Codex CLI", "character-os": "Character OS",
      "antigravity-desktop": "Antigravity Desktop", "antigravity-ide": "Antigravity IDE", "antigravity-cli": "Antigravity CLI",
    },
  };

  let lang = "en";
  let range = "1h";
  let chartMode = "interval"; // "interval" | "cumulative"
  let speedRange = "1m";
  let speedAgent = "";
  const speedCards = new Map();
  const chartPointers = new WeakMap();
  const speedChoices = {
    codex: { model: "modelWindow", visible: "visibleWindow", reasoning: "reasoningWindow" },
  };
  let enabled = false;
  let timer;
  let generation = 0;
  let last;
  let lastUpdatedAt = 0;
  let firstRendered = false;
  let persistenceHooks = null;
  const filters = { client: "", model: "", effort: "", sessionId: "", projectId: "" };

  const t = (key, vars) => {
    let out = labels[lang.startsWith("zh") ? "zh" : "en"][key] ?? labels.en[key] ?? key;
    if (vars) for (const [k, v] of Object.entries(vars)) out = out.replaceAll(`{${k}}`, v);
    return out;
  };

  function currentUiState() {
    return {
      range,
      chartMode,
      filters: { ...filters },
    };
  }

  function emitUiStateChange() {
    if (persistenceHooks && typeof persistenceHooks.onStateChange === "function") {
      try { persistenceHooks.onStateChange(currentUiState()); } catch {}
    }
  }

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function svgEl(tag, attrs = {}, text = null) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v != null) node.setAttribute(k, String(v));
    }
    if (text != null) node.textContent = text;
    return node;
  }

  function number(value, digits = 0) {
    return value == null ? t("missing") : new Intl.NumberFormat(lang, { maximumFractionDigits: digits }).format(value);
  }

  function compactUnit(value) {
    if (value == null || !Number.isFinite(value)) return "";
    const abs = Math.abs(value);
    if (abs === 0) return "0";
    if (abs >= 1e9) return `${trimZeros((value / 1e9).toFixed(abs >= 1e10 ? 1 : 2))}B`;
    if (abs >= 1e6) return `${trimZeros((value / 1e6).toFixed(abs >= 1e7 ? 1 : 2))}M`;
    if (abs >= 1e3) return `${trimZeros((value / 1e3).toFixed(abs >= 1e4 ? 0 : 1))}K`;
    return abs >= 10 || Number.isInteger(value) ? String(Math.round(value)) : trimZeros(value.toFixed(1));
  }

  function trimZeros(str) {
    return str.replace(/\.0+$/, "").replace(/(\.\d*[1-9])0+$/, "$1");
  }

  function time(at, options = { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) {
    return new Intl.DateTimeFormat(lang, options).format(at);
  }

  function clockTime(at) {
    return time(at, { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
  }

  function preciseClockTime(at) {
    return time(at, { hour: "2-digit", minute: "2-digit", second: "2-digit", fractionalSecondDigits: 3, hour12: false });
  }

  function shortHourMin(at) {
    return time(at, { hour: "2-digit", minute: "2-digit", hour12: false });
  }

  function shortDate(at) {
    return time(at, { month: "numeric", day: "numeric" });
  }

  function speed(metric) {
    if (metric?.value == null) return t("missing");
    const unit = `${number(metric.value, 1)} tok/s`;
    return ["estimated", "tokenizer"].includes(metric.accuracy) ? `${unit} · ${t(metric.accuracy)}` : unit;
  }

  function percent(value) {
    return value == null ? t("missing") : new Intl.NumberFormat(lang, { style: "percent", maximumFractionDigits: 1 }).format(value);
  }

  function provenance(metric) {
    return [t(metric.source), t(metric.accuracy === "estimated" ? "estimated" : metric.accuracy),
      time(metric.sampledAt), metric.scope && t(metric.scope)].filter(Boolean).join(" · ");
  }

  function computeNiceYAxis(maxValue, targetTicks = 5) {
    if (!Number.isFinite(maxValue) || maxValue <= 0) {
      return { max: 4, ticks: [0, 1, 2, 3, 4] };
    }
    const rawStep = maxValue / Math.max(2, targetTicks - 1);
    const pow10 = Math.pow(10, Math.floor(Math.log10(rawStep)));
    const frac = rawStep / pow10;
    let niceFrac = 1;
    if (frac <= 1) niceFrac = 1;
    else if (frac <= 2) niceFrac = 2;
    else if (frac <= 2.5) niceFrac = 2.5;
    else if (frac <= 5) niceFrac = 5;
    else niceFrac = 10;
    const step = niceFrac * pow10;
    const niceMax = Math.max(step, Math.ceil(maxValue / step) * step);
    const ticks = [];
    const count = Math.round(niceMax / step);
    for (let i = 0; i <= count; i++) {
      ticks.push(Number((i * step).toPrecision(12)));
    }
    return { max: niceMax, ticks };
  }

  function formatXTick(at, activeRange) {
    if (activeRange === "live" || activeRange === "1m") return clockTime(at);
    if (activeRange === "1h" || activeRange === "1d") return shortHourMin(at);
    return shortDate(at);
  }

  function selectXTicks(points, activeRange, plotWidth) {
    const n = points.length;
    if (!n) return [];
    const minSpacing = (activeRange === "live" || activeRange === "1m") ? 86 : 68;
    const maxLabels = Math.max(2, Math.floor(plotWidth / minSpacing));
    let candidateIndices = [];
    if (activeRange === "7d" && n <= maxLabels) {
      candidateIndices = points.map((_, i) => i);
    } else if (activeRange === "1d" && n === 24) {
      const step = [1, 2, 3, 4, 6, 8, 12].find(s => Math.ceil(n / s) <= maxLabels) || 6;
      for (let i = 0; i < n; i += step) candidateIndices.push(i);
      if (candidateIndices.at(-1) !== n - 1 && (n - 1 - candidateIndices.at(-1)) >= Math.ceil(step / 2)) {
        candidateIndices.push(n - 1);
      }
    } else if (activeRange === "1h" && n === 60) {
      const step = [5, 10, 15, 20, 30].find(s => Math.ceil(n / s) <= maxLabels) || 15;
      for (let i = 0; i < n; i += step) candidateIndices.push(i);
      if (candidateIndices.at(-1) !== n - 1) candidateIndices.push(n - 1);
    } else {
      const step = Math.max(1, Math.ceil((n - 1) / Math.max(1, maxLabels - 1)));
      for (let i = 0; i < n; i += step) candidateIndices.push(i);
      if (candidateIndices.at(-1) !== n - 1) candidateIndices.push(n - 1);
    }
    // Deduplicate and enforce minimum pixel gap so labels NEVER overlap.
    const chosen = [];
    let lastPx = -Infinity;
    for (const idx of candidateIndices) {
      const ratio = n > 1 ? idx / (n - 1) : 0.5;
      const px = ratio * plotWidth;
      if (idx === n - 1 && chosen.length && px - lastPx < minSpacing * 0.72) {
        chosen[chosen.length - 1] = idx;
        lastPx = px;
      } else if (px - lastPx >= minSpacing * 0.72 || chosen.length === 0) {
        chosen.push(idx);
        lastPx = px;
      }
    }
    return chosen;
  }

  function formatBucketInterval(point, activeRange) {
    if (activeRange === "1m") return `${clockTime(point.at)} – ${clockTime(point.endAt)}`;
    if (activeRange === "1h") return `${shortHourMin(point.at)} – ${shortHourMin(point.endAt)}`;
    if (activeRange === "1d") return `${shortDate(point.at)} ${shortHourMin(point.at)} – ${shortHourMin(point.endAt)}`;
    return time(point.at, { month: "short", day: "numeric", weekday: "short" });
  }

  function buildRateInfoPopover(consumption, { alignLeft = false } = {}) {
    const wrap = element("span", `telemetry-info-wrap${alignLeft ? " align-left" : ""}`);
    const btn = element("button", "telemetry-info-btn", "i");
    btn.type = "button";
    btn.setAttribute("aria-label", t("rateInfoTitle"));
    const pop = element("div", "telemetry-info-popover");
    const lines = [];
    lines.push(element("strong", "", t("rateInfoTitle")));
    if (consumption?.perMinuteRate != null && consumption?.tokens?.total != null && consumption?.elapsedMinutes > 0) {
      lines.push(element("div", "", t("rateFormulaLine", {
        total: number(consumption.tokens.total),
        minutes: number(consumption.elapsedMinutes, consumption.elapsedMinutes < 10 ? 2 : 1),
        rate: number(consumption.perMinuteRate, 1),
      })));
    } else {
      lines.push(element("div", "", t("rateFormulaEmpty")));
    }
    lines.push(element("div", "", t("rateIncludesLine")));
    lines.push(element("div", "", t("rateDenomLine")));
    lines.push(element("div", "", t("rateOpenBucketLine")));
    if (consumption?.partialCoverage && consumption?.globalEarliestAt) {
      lines.push(element("div", "", t("rateCoveragePartial", { since: time(consumption.globalEarliestAt) })));
    } else {
      lines.push(element("div", "", t("rateCoverageFull")));
    }
    pop.append(...lines);
    wrap.append(btn, pop);
    return wrap;
  }

  function metricBlock(label, value, metric, subtext, extraDtNode = null) {
    const node = element("div", "telemetry-metric");
    const dt = element("dt", "");
    dt.append(document.createTextNode(t(label)));
    if (extraDtNode) dt.append(extraDtNode);
    const dd = element("dd", "", value);
    if (subtext) dd.append(element("span", "telemetry-metric-sub", subtext));
    node.append(dt, dd);
    if (metric) node.title = provenance(metric);
    return node;
  }

  function buildTooltipNode() {
    const tip = element("div", "telemetry-tooltip");
    tip.hidden = true;
    return tip;
  }

  function populateConsumptionTooltip(tip, point, activeRange, mode) {
    const header = element("div", "telemetry-tooltip-title");
    const titleText = mode === "cumulative"
      ? t("tooltipCumulativePrefix", { time: activeRange === "7d" || activeRange === "30d" ? shortDate(point.at) : shortHourMin(point.isCurrent ? Math.min(Date.now(), point.endAt) : point.endAt) })
      : formatBucketInterval(point, activeRange);
    header.append(element("span", "", titleText));
    if (point.isCurrent) {
      header.append(element("span", "telemetry-tooltip-tag", t("tooltipCurrentBucket")));
    }
    const tokens = mode === "cumulative" ? point.cumulativeTokens : point.tokens;
    const total = mode === "cumulative" ? point.cumulative : point.value;
    const reqs = mode === "cumulative" ? point.cumulativeRequests : point.requests;
    if (total == null || !tokens) {
      tip.replaceChildren(header, element("div", "telemetry-tooltip-k", t("tooltipNoBucketData")));
      return;
    }
    const grid = element("div", "telemetry-tooltip-grid");
    const addRow = (keyLabel, valText, isTotal = false) => {
      grid.append(
        element("span", "telemetry-tooltip-k", keyLabel),
        element("span", `telemetry-tooltip-v${isTotal ? " is-total" : ""}`, valText),
      );
    };
    addRow(t(mode === "cumulative" ? "cumulativeTotal" : "total"), `${number(total)} tok`, true);
    if (tokens.uncached != null) addRow(t("uncached"), `${number(tokens.uncached)} tok`);
    if (tokens.cached != null) addRow(t("cached"), `${number(tokens.cached)} tok`);
    if (tokens.output != null) addRow(t("output"), `${number(tokens.output)} tok`);
    if (tokens.reasoning != null) addRow(t("reasoning"), `${number(tokens.reasoning)} tok`);
    addRow(t("tooltipRequests"), number(reqs));
    const note = element("div", "telemetry-tooltip-note", t("tooltipSubsetNote"));
    tip.replaceChildren(header, grid, note);
  }

  function populateLiveTooltip(tip, point) {
    const header = element("div", "telemetry-tooltip-title");
    header.append(element("span", "", [clockTime(point.at), point.model, point.sessionId && `#${point.sessionId.slice(0, 6)}`]
      .filter(Boolean).join(" · ")));
    const grid = element("div", "telemetry-tooltip-grid");
    grid.append(
      element("span", "telemetry-tooltip-k", t(point.inFlight ? "inferredSpeed" : point.type ? "requestAverage" : "sseObserved")),
      element("span", "telemetry-tooltip-v is-total", point.value == null ? t("missing") : `${number(point.value, 1)} tok/s · ${t(point.accuracy || "estimated")}`),
    );
    const rows = [
      ["requestWindowTime", point.windowEnd == null ? null : `${preciseClockTime(point.windowStart)} – ${preciseClockTime(point.windowEnd)}`],
      ["speedReferences", point.referenceCount == null ? null : number(point.referenceCount)],
      ["sampleCount", point.outputTokens == null ? null : number(point.outputTokens)],
      ["sampleDuration", point.durationMs == null ? null : `${number(point.durationMs / 1000, 2)} s`],
      ["ttft", point.ttftMs == null ? null : `${number(point.ttftMs)} ms`],
      ["generationReasoning", point.breakdown?.reasoning == null ? null : number(point.breakdown.reasoning)],
      ["responseTokens", point.breakdown?.response == null ? null : number(point.breakdown.response)],
    ];
    for (const [key, value] of rows) {
      if (value == null) continue;
      grid.append(element("span", "telemetry-tooltip-k", t(key)), element("span", "telemetry-tooltip-v", value));
    }
    tip.replaceChildren(header, grid);
  }

  function positionTooltip(tip, hostWidth, anchorX) {
    tip.hidden = false;
    const flipLeft = anchorX > hostWidth * 0.58;
    const tipW = tip.offsetWidth || 210;
    const left = flipLeft
      ? Math.max(8, Math.round(anchorX - tipW - 14))
      : Math.min(Math.max(8, hostWidth - tipW - 8), Math.round(anchorX + 14));
    tip.style.left = `${left}px`;
  }

  function renderSvgChart(host, { points, activeRange, mode, emptyText, ariaLabel, liveMode = false, timeWindow = null }) {
    const getVal = p => (mode === "cumulative" ? p.cumulative : p.value);
    const values = points.map(getVal).filter(v => v != null && Number.isFinite(v));
    if (!values.length) {
      host.replaceChildren(element("p", "telemetry-no-chart", emptyText));
      return { yMax: null, peak: null };
    }

    const rawMax = Math.max(...values);
    const yAxis = computeNiceYAxis(rawMax, 5);
    const width = Math.max(360, Math.round(host.clientWidth || 720));
    const height = 204;
    const pad = { left: 56, right: 16, top: 14, bottom: 26 };
    const plotW = Math.max(120, width - pad.left - pad.right);
    const plotH = height - pad.top - pad.bottom;

    const svg = svgEl("svg", {
      class: "telemetry-svg",
      viewBox: `0 0 ${width} ${height}`,
      role: "img",
      "aria-label": ariaLabel,
    });

    const gradId = liveMode ? "telemetryLiveAreaGrad" : "telemetryConsumptionAreaGrad";
    const defs = svgEl("defs");
    const grad = svgEl("linearGradient", { id: gradId, x1: "0", y1: "0", x2: "0", y2: "1" });
    grad.append(
      svgEl("stop", { offset: "0%", "stop-color": "var(--throughput, var(--accent))", "stop-opacity": "0.28" }),
      svgEl("stop", { offset: "100%", "stop-color": "var(--throughput, var(--accent))", "stop-opacity": "0.02" }),
    );
    defs.append(grad);
    svg.append(defs);

    // Y-axis ticks & horizontal gridlines
    for (const tickVal of yAxis.ticks) {
      const y = pad.top + plotH - (tickVal / yAxis.max) * plotH;
      svg.append(svgEl("line", {
        class: tickVal === 0 ? "telemetry-axis-line" : "telemetry-grid-line",
        x1: pad.left, y1: y, x2: pad.left + plotW, y2: y,
      }));
      svg.append(svgEl("text", {
        class: "telemetry-tick-text",
        x: pad.left - 8, y: y + 3.5, "text-anchor": "end",
      }, compactUnit(tickVal)));
    }

    const n = points.length;
    const xAtTime = at => pad.left + (at - timeWindow.startAt) / (timeWindow.endAt - timeWindow.startAt) * plotW;
    const xAtIndex = (index) => {
      if (timeWindow) return xAtTime((points[index].start + points[index].end) / 2);
      if (mode === "interval" && !liveMode) {
        return pad.left + (index + 0.5) * (plotW / n);
      }
      return n > 1 ? pad.left + (index / (n - 1)) * plotW : pad.left + plotW / 2;
    };
    const yAtValue = (val) => pad.top + plotH - Math.max(0, Math.min(1, val / yAxis.max)) * plotH;

    // X-axis ticks (dynamic density, zero overlap)
    const tickCount = plotW >= 460 ? 5 : 3;
    const xTicks = timeWindow
      ? Array.from({ length: tickCount }, (_, i) => {
        const at = timeWindow.startAt + (timeWindow.endAt - timeWindow.startAt) * i / (tickCount - 1);
        return { at, x: xAtTime(at), edge: i === 0 ? "start" : i === tickCount - 1 ? "end" : "middle" };
      })
      : selectXTicks(points, activeRange, plotW).map(idx => ({ at: points[idx].at, x: xAtIndex(idx),
        edge: idx === 0 ? "start" : idx === n - 1 ? "end" : "middle" }));
    for (const { at, x: cx, edge } of xTicks) {
      const labelX = edge === "start" ? Math.max(pad.left, cx - 2)
        : edge === "end" ? Math.min(pad.left + plotW, cx + 2) : cx;
      svg.append(svgEl("line", {
        class: "telemetry-axis-line",
        x1: cx, y1: pad.top + plotH, x2: cx, y2: pad.top + plotH + 4,
      }));
      svg.append(svgEl("text", {
        class: "telemetry-tick-text",
        x: labelX, y: height - 6, "text-anchor": edge,
      }, formatXTick(at, activeRange)));
    }

    const barRefs = [];
    const bgRefs = [];
    let crosshair = null;
    let activeDot = null;

    if (mode === "interval" && !liveMode) {
      const stepW = plotW / n;
      const gap = Math.max(1, Math.min(6, stepW * 0.22));
      const barW = Math.max(2, stepW - gap);
      for (let i = 0; i < n; i++) {
        const p = points[i];
        const colX = pad.left + i * stepW;
        const bg = svgEl("rect", { class: "telemetry-bar-bg", x: colX, y: pad.top, width: stepW, height: plotH });
        svg.append(bg);
        bgRefs.push(bg);
        if (p.value != null) {
          const h = p.value > 0 ? Math.max(2, (p.value / yAxis.max) * plotH) : 2;
          const bar = svgEl("rect", {
            class: "telemetry-bar",
            x: colX + gap / 2,
            y: pad.top + plotH - h,
            width: barW,
            height: h,
            rx: Math.min(2.5, barW / 2),
          });
          svg.append(bar);
          barRefs.push(bar);
        } else {
          barRefs.push(null);
        }
      }
    } else if (timeWindow) {
      for (const point of points) {
        const x = xAtTime(point.start);
        const end = xAtTime(point.end);
        const y = yAtValue(point.value);
        if (!point.inFlight) {
          svg.append(svgEl("rect", { class: "telemetry-window-area", x, y, width: end - x, height: pad.top + plotH - y }));
        }
        svg.append(svgEl("line", { class: `telemetry-window-line${point.inFlight ? " is-estimate" : ""}`,
          x1: x, x2: end, y1: y, y2: y }));
      }
    } else {
      // Cumulative or Live: area + crisp polyline + subtle dots + hover crosshair
      const segments = [];
      let seg = [];
      for (let i = 0; i < n; i++) {
        const val = getVal(points[i]);
        if (val == null) {
          if (seg.length) { segments.push(seg); seg = []; }
          continue;
        }
        seg.push({ i, x: xAtIndex(i), y: yAtValue(val), val });
      }
      if (seg.length) segments.push(seg);

      for (const s of segments) {
        if (s.length >= 2) {
          const linePath = s.map((pt, idx) => `${idx === 0 ? "M" : "L"}${pt.x.toFixed(1)},${pt.y.toFixed(1)}`).join(" ");
          const areaPath = `${linePath} L${s.at(-1).x.toFixed(1)},${(pad.top + plotH).toFixed(1)} L${s[0].x.toFixed(1)},${(pad.top + plotH).toFixed(1)} Z`;
          svg.append(svgEl("path", { class: "telemetry-area", d: areaPath, fill: `url(#${gradId})` }));
          svg.append(svgEl("path", { class: "telemetry-line", d: linePath }));
        }
        const showDots = s.length <= 32;
        for (const pt of s) {
          if (showDots || s.length === 1) {
            svg.append(svgEl("circle", { class: "telemetry-dot", cx: pt.x.toFixed(1), cy: pt.y.toFixed(1), r: s.length <= 12 ? 3 : 2.2 }));
          }
        }
      }

      crosshair = svgEl("line", { class: "telemetry-crosshair", x1: 0, y1: pad.top, x2: 0, y2: pad.top + plotH, visibility: "hidden" });
      activeDot = svgEl("circle", { class: "telemetry-dot-active", cx: 0, cy: 0, r: 4.5, visibility: "hidden" });
      svg.append(crosshair, activeDot);
    }

    const tooltip = buildTooltipNode();
    let activeIdx = -1;

    const hitRect = svgEl("rect", {
      x: pad.left, y: pad.top, width: plotW, height: plotH,
      fill: "transparent", style: "cursor: crosshair;",
    });
    svg.append(hitRect);

    function setHoverIndex(idx) {
      if (idx === activeIdx) return;
      if (activeIdx >= 0) {
        if (bgRefs[activeIdx]) bgRefs[activeIdx].classList.remove("is-active");
        if (barRefs[activeIdx]) barRefs[activeIdx].classList.remove("is-active");
      }
      activeIdx = idx;
      if (idx < 0 || idx >= n) {
        tooltip.hidden = true;
        if (crosshair) crosshair.setAttribute("visibility", "hidden");
        if (activeDot) activeDot.setAttribute("visibility", "hidden");
        return;
      }
      const pt = points[idx];
      const cx = xAtIndex(idx);
      if (mode === "interval" && !liveMode) {
        if (bgRefs[idx]) bgRefs[idx].classList.add("is-active");
        if (barRefs[idx]) barRefs[idx].classList.add("is-active");
      } else {
        const val = getVal(pt);
        if (crosshair) {
          crosshair.setAttribute("x1", cx.toFixed(1));
          crosshair.setAttribute("x2", cx.toFixed(1));
          crosshair.setAttribute("visibility", "visible");
        }
        if (activeDot) {
          if (val != null) {
            activeDot.setAttribute("cx", cx.toFixed(1));
            activeDot.setAttribute("cy", yAtValue(val).toFixed(1));
            activeDot.setAttribute("visibility", "visible");
          } else {
            activeDot.setAttribute("visibility", "hidden");
          }
        }
      }
      if (liveMode) populateLiveTooltip(tooltip, pt);
      else populateConsumptionTooltip(tooltip, pt, activeRange, mode);
      positionTooltip(tooltip, width, cx);
    }

    function hoverAt({ clientX, clientY }) {
      const rect = svg.getBoundingClientRect();
      if (!rect.width) return;
      const svgX = ((clientX - rect.left) / rect.width) * width;
      const svgY = ((clientY - rect.top) / rect.height) * height;
      if (svgX < pad.left || svgX > pad.left + plotW || svgY < pad.top || svgY > pad.top + plotH) {
        setHoverIndex(-1);
        return;
      }
      if (timeWindow) {
        let nearest = -1;
        let distance = Infinity;
        for (let i = 0; i < n; i++) {
          const point = points[i];
          if (svgX < xAtTime(point.start) || svgX > xAtTime(point.end)) continue;
          const delta = Math.abs(svgY - yAtValue(point.value));
          if (point.inFlight && delta > 12) continue;
          if (delta < distance) {
            distance = delta;
            nearest = i;
          }
        }
        setHoverIndex(nearest);
        return;
      }
      const rel = Math.max(0, Math.min(1, (svgX - pad.left) / plotW));
      const idx = (mode === "interval" && !liveMode)
        ? Math.min(n - 1, Math.floor(rel * n))
        : Math.round(rel * (n - 1));
      setHoverIndex(idx);
    }
    hitRect.addEventListener("pointermove", ({ clientX, clientY }) => {
      if (liveMode) chartPointers.set(host, { clientX, clientY });
      hoverAt({ clientX, clientY });
    });
    hitRect.addEventListener("pointerleave", () => {
      if (liveMode && hitRect.isConnected) chartPointers.delete(host);
      setHoverIndex(-1);
    });

    host.replaceChildren(svg, tooltip);
    const pointer = chartPointers.get(host);
    if (liveMode && pointer) hoverAt(pointer);
    return { yMax: yAxis.max, peak: rawMax };
  }

  function chartHeadingFor(activeRange, mode) {
    if (mode === "cumulative") return t("cumulativeLabel");
    if (activeRange === "1m") return t("perFiveSecLabel");
    if (activeRange === "1h") return t("perMinuteLabel");
    if (activeRange === "1d") return t("perHourLabel");
    return t("perDayLabel");
  }

  function yUnitLabelFor(activeRange, mode) {
    if (mode === "cumulative") return t("yUnitCum");
    if (activeRange === "1m") return t("yUnit1m");
    if (activeRange === "1h") return t("yUnit1h");
    if (activeRange === "1d") return t("yUnit1d");
    return t("yUnitDay");
  }

  function renderConsumption(data) {
    if (!data) return;
    const title = chartHeadingFor(data.range, chartMode);
    targets.consumptionTitle.textContent = title;

    if (data.perMinuteRate != null) {
      targets.consumptionRate.replaceChildren(
        element("span", "", t("aggRate", { rate: number(data.perMinuteRate, 1) })),
        buildRateInfoPopover(data),
      );
    } else {
      targets.consumptionRate.replaceChildren(buildRateInfoPopover(data));
    }

    const emptyText = data.hasData && data.tokens.total === 0 ? t("zeroHistory") : t("noHistory");
    const stats = renderSvgChart(targets.consumptionChart, {
      points: data.points || [],
      activeRange: data.range,
      mode: chartMode,
      emptyText,
      ariaLabel: `${title} · ${yUnitLabelFor(data.range, chartMode)}`,
    });

    const metaNodes = [];
    const addMeta = (labelKey, valText, warn = false) => {
      const span = element("span", warn ? "is-warn" : "");
      if (labelKey) {
        span.append(document.createTextNode(`${t(labelKey)}：`), element("strong", "", valText));
      } else {
        span.textContent = valText;
      }
      metaNodes.push(span);
    };
    addMeta("metaYUnit", yUnitLabelFor(data.range, chartMode));
    if (stats.peak != null) {
      addMeta(chartMode === "cumulative" ? "metaRangeCum" : "metaPeakBucket", `${number(stats.peak)} tok`);
      addMeta("metaYMax", `${compactUnit(stats.yMax)} tok`);
    }
    if (data.partialCoverage && data.globalEarliestAt) {
      addMeta("", t("partialCoverageTag", { since: time(data.globalEarliestAt) }), true);
    }
    targets.consumptionMeta.replaceChildren(...metaNodes);

    if (data.latestRequest) {
      const lr = data.latestRequest;
      targets.latestRequest.textContent = t("latestRequestText", {
        client: t(lr.client || lr.agent),
        model: lr.model || t("missing"),
        total: number(lr.tokens?.total),
        input: number(lr.tokens?.input),
        cached: number(lr.tokens?.cached),
        output: number(lr.tokens?.output),
        time: clockTime(lr.at),
        source: t(lr.source),
      });
    } else {
      targets.latestRequest.textContent = t("latestRequestNone");
    }

    updateFilterOptions(data);
    const summary = ["input", "uncached", "cached", "output", "reasoning", "total"]
      .map(key => metricBlock(key, number(data.tokens[key])));
    if (data.requests.completed != null) {
      summary.push(
        metricBlock("calls", number(data.requests.completed + data.requests.failed + data.requests.cancelled)),
        metricBlock("failed", number(data.requests.failed)),
        metricBlock("cancelled", number(data.requests.cancelled)),
        metricBlock("retries", number(data.requests.retries)),
      );
    }
    targets.composition.replaceChildren(...summary);
    const srcText = data.sources.map(t).join(" · ");
    targets.historySources.textContent = srcText ? `${t("sourcesPrefix")}: ${srcText}` : "";
  }

  function generationCard(agent, name) {
    if (speedCards.has(agent)) return speedCards.get(agent);
    const card = element("section", "telemetry-card");
    card.dataset.speedAgent = agent;
    const head = element("div", "telemetry-card-head telemetry-head-wrap");
    const badge = element("span", "telemetry-live-rate-badge");
    const controls = element("div", "telemetry-controls");
    const choices = speedChoices[agent];
    let select = null;
    if (choices) {
      select = element("select", "ui-btn");
      for (const key of Object.keys(choices)) {
        const option = element("option");
        option.value = key;
        select.append(option);
      }
      select.addEventListener("change", () => { if (last) renderLiveSection(last.live); });
      controls.append(select);
    }
    controls.append(badge);
    head.append(element("h3", "", name), controls);
    const details = element("dl", "telemetry-metrics telemetry-small-metrics");
    const basis = element("p", "note");
    const chart = element("div", "telemetry-chart-host");
    card.append(head, details, chart, basis);
    targets.generationCharts.append(card);
    const result = { card, select, badge, details, basis, chart };
    speedCards.set(agent, result);
    return result;
  }

  const speedLegend = targets.speedLegend;
  const speedButtons = new Map();
  const seriesKeys = element("div", "telemetry-speed-series-keys");
  const choices = element("div", "telemetry-period");
  for (const [agent, name] of Object.entries({ "": "", ...agents })) {
    const button = element("button", "ui-btn telemetry-speed-filter", name);
    button.type = "button";
    if (agent) button.dataset.speedAgent = agent;
    button.addEventListener("click", () => {
      speedAgent = agent;
      if (last) renderLiveSection(last.live);
    });
    choices.append(button);
    speedButtons.set(agent, button);
  }
  const speedKeyLabels = ["requestAverage", "inferredSpeed", "sseObserved"];
  const speedKeys = speedKeyLabels.map(key => element("span", `telemetry-speed-key is-${key}`));
  seriesKeys.append(...speedKeys);
  speedLegend.append(choices, seriesKeys);

  function renderLiveSection(live) {
    const at = live.at;
    const startAt = at - (speedRange === "1m" ? 60_000 : 3_600_000);
    speedLegend.setAttribute("aria-label", t("speedLegend"));
    speedButtons.get("").textContent = t("any");
    for (const [agent, button] of speedButtons) button.setAttribute("aria-pressed", String(agent === speedAgent));
    for (const [index, key] of speedKeyLabels.entries()) speedKeys[index].textContent = t(key);
    for (const button of targets.speedRanges.querySelectorAll("[data-speed-range]")) {
      button.setAttribute("aria-pressed", String(button.dataset.speedRange === speedRange));
    }
    for (const [agent, name] of Object.entries(agents)) {
      const { card, select, badge, details, basis, chart } = generationCard(agent, name);
      card.hidden = Boolean(speedAgent && speedAgent !== agent);
      if (card.hidden) continue;
      const sse = agent === "character" && speedRange === "1m";
      const type = select?.value || (agent === "antigravity" ? "decode" : "visible");
      const sourceLabel = agent === "codex" ? "codexSpeedSource"
        : agent === "antigravity" ? "antigravitySpeedSource" : sse ? "liveSpeedSource" : "estimatedRequestSource";
      const methodLabel = select ? speedChoices[agent][type]
        : agent === "antigravity" ? "decodeWindow" : sse ? "visibleStream" : "visibleRequest";
      if (select) {
        select.setAttribute("aria-label", `${name} · ${t("speedBasis")}`);
        for (const option of select.options) option.textContent = t(speedChoices[agent][option.value]);
      }
      const items = live.items.filter(item => item.agent === agent);
      const active = items.find(item => item.generationPhase && item.generationPhase !== "idle") || items.find(item => item.active);
      const measured = items.filter(item => item.generation?.[type]).sort((a, b) =>
        b.generation[type].latest.sampledAt - a.generation[type].latest.sampledAt)[0];
      const item = active?.generation?.[type] ? active : measured || active || items[0];
      const summary = item?.generation?.[type];
      const ttft = item?.ttft;
      const states = { idle: "speedIdle", waiting: "speedWaiting", generating: "speedGenerating", tools: "speedTools" };
      const phase = active?.generationPhase ?? (!active && items.length ? "idle" : null);
      const rate = agent === "character" ? live.rate : null;
      badge.classList.toggle("is-live", rate != null || phase === "generating");
      badge.textContent = rate != null ? `${number(rate, 1)} tok/s · ${t("estimated")}`
        : t(states[phase] || "speedUnknown");
      const stat = (key, metric) => metricBlock(key, speed(metric), metric);
      details.replaceChildren(
        stat("lastMeasured", summary?.latest),
        stat("sessionAvg", summary?.average),
        stat("sessionPeak", summary?.peak),
        metricBlock("ttft", ttft ? `${number(ttft.value)} ms` : t("missing"), ttft),
      );
      if (agent === "antigravity") {
        const endToEnd = items.map(item => item.generation?.model?.latest).filter(Boolean)
          .sort((a, b) => b.sampledAt - a.sampledAt)[0];
        details.append(stat("endToEndAverage", endToEnd));
      }
      const requests = (live.generationPoints?.[agent] || [])
        .filter(point => point.type === type)
        .flatMap(point => (point.windows || []).flatMap(([windowStart, windowEnd]) => {
          const start = Math.max(windowStart, startAt);
          const end = Math.min(windowEnd, at);
          return end > start ? [{ ...point, start, end, windowStart, windowEnd }] : [];
        }));
      const estimate = requests.find(point => point.inFlight && point.sessionId === active?.sessionId);
      if (estimate) badge.textContent = `${speed(estimate)} · ${t("speedGenerating")}`;
      renderSvgChart(chart, {
        points: sse ? live.series : requests,
        activeRange: sse ? "live" : speedRange,
        mode: sse ? "cumulative" : "interval",
        emptyText: t(sse ? "liveSpeedEmpty" : "speedNoSample"),
        ariaLabel: `${name} · ${t(methodLabel)} · tok/s`,
        liveMode: true,
        timeWindow: sse ? null : { startAt, endAt: at },
      });
      basis.textContent = `${t(methodLabel)} (tok/s) · ${t(sourceLabel)}`;
    }
  }

  targets.speedRanges.addEventListener("click", event => {
    const range = event.target.closest("[data-speed-range]")?.dataset.speedRange;
    if (!range || range === speedRange) return;
    speedRange = range;
    if (last) renderLiveSection(last.live);
  });

  function renderAgents(items) {
    const sections = Object.entries(agents).map(([agent, name]) => {
      const section = element("section", "telemetry-card telemetry-agent");
      section.append(element("h3", "", name));
      const related = items.filter(item => item.agent === agent);
      if (!related.length) section.append(element("p", "note", t("missing")));
      const visibleRows = related.filter(row => row.active || row.usage).slice(0, 12);
      for (const item of visibleRows.length ? visibleRows : related.slice(0, 1)) {
        const row = element("div", "telemetry-session");
        const heading = element("div", "telemetry-session-title");
        heading.append(element("strong", "", item.model || t("missing")),
          element("span", "note", `#${item.sessionId.slice(0, 6)}`),
          element("span", "note", [item.effort, t(item.client), item.project, item.active ? t("run") : null].filter(Boolean).join(" · ")));
        const usage = item.usage;
        const context = item.context?.value;
        const contextText = context ? [
          context.used == null ? t("missing") : number(context.used),
          context.window == null ? t("missing") : number(context.window),
        ].join(" / ") + (context.fraction == null ? "" : ` · ${percent(context.fraction)}`) : t("missing");
        const metrics = element("dl", "telemetry-metrics telemetry-small-metrics");
        const average = item.generation?.model?.latest ?? item.averageRate;
        metrics.append(
          metricBlock("rate", speed(item.rate), item.rate),
          metricBlock("average", speed(average), average),
          metricBlock("ttft", item.ttft ? `${number(item.ttft.value)} ms` : t("missing"), item.ttft),
          metricBlock("context", contextText, item.context),
        );
        for (const key of ["input", "uncached", "cached", "output", "reasoning", "total"]) {
          metrics.append(metricBlock(key, number(usage?.value[key]), usage));
        }
        row.append(heading, metrics, element("p", "note", usage
          ? `${t("usage")} · ${provenance(usage)}` : time(item.at)));
        section.append(row);
      }
      return section;
    });
    targets.agents.replaceChildren(...sections);
  }

  const rangeControl = targets.ranges;
  const rangeLabelKey = { "1m": "range1m", "1h": "range1h", "1d": "range1d", "7d": "range7d", "30d": "range30d" };
  for (const [id, key] of Object.entries(rangeLabelKey)) {
    const button = element("button", "ui-btn quiet");
    button.type = "button";
    button.dataset.range = id;
    button.dataset.labelKey = key;
    button.addEventListener("click", () => {
      if (range === id) return;
      range = id;
      updateControls();
      emitUiStateChange();
      schedule(0, { nudge: true });
    });
    rangeControl.append(button);
  }

  const modeControl = targets.chartModes;
  for (const [id, key] of [["interval", "modeInterval"], ["cumulative", "modeCumulative"]]) {
    const button = element("button", "ui-btn quiet");
    button.type = "button";
    button.dataset.mode = id;
    button.dataset.labelKey = key;
    button.addEventListener("click", () => {
      if (chartMode === id) return;
      chartMode = id;
      updateControls();
      emitUiStateChange();
      if (last?.consumption) renderConsumption(last.consumption);
    });
    modeControl.append(button);
  }

  const dimensions = ["client", "model", "effort", "sessionId", "projectId"];
  const selects = new Map(dimensions.map(key => {
    const label = element("label", "telemetry-filter");
    const caption = element("span");
    const select = element("select", "ui-btn quiet");
    select.addEventListener("change", () => {
      filters[key] = select.value;
      emitUiStateChange();
      schedule(0, { nudge: false });
    });
    label.append(caption, select);
    targets.filters.append(label);
    return [key, { caption, select }];
  }));

  function updateControls() {
    for (const label of panel.querySelectorAll("[data-telemetry-label]")) label.textContent = t(label.dataset.telemetryLabel);
    for (const button of rangeControl.children) {
      button.textContent = t(button.dataset.labelKey);
      button.setAttribute("aria-pressed", String(button.dataset.range === range));
    }
    for (const button of modeControl.children) {
      button.textContent = t(button.dataset.labelKey);
      button.setAttribute("aria-pressed", String(button.dataset.mode === chartMode));
    }
  }

  function updateFilterOptions(data) {
    for (const [key, { caption, select }] of selects) {
      caption.textContent = t(key);
      const values = new Map(data.options?.[key] || []);
      if (filters[key] && !values.has(filters[key])) {
        values.set(filters[key], select.selectedOptions[0]?.textContent || filters[key]);
      }
      const choices = key === "sessionId"
        ? [...values.entries()]
        : [...values.entries()].sort((a, b) => String(a[1]).localeCompare(String(b[1]), lang));
      const signature = JSON.stringify([lang, choices, filters[key] || ""]);
      if (select.dataset.options !== signature && document.activeElement !== select) {
        select.dataset.options = signature;
        select.replaceChildren(new Option(t("any"), ""), ...choices.map(([value, text]) => new Option(
          key === "client" ? t(value) : (text || t("missing")), value,
        )));
        select.value = filters[key] || "";
      }
    }
  }

  function renderMeta(live, updatedAt) {
    const isLive = live.active > 0 || live.rate != null;
    const pill = element("span", `telemetry-pill${isLive ? " is-live" : ""}`);
    pill.append(document.createElement("i"), document.createTextNode(t(isLive ? "refreshLive" : "refreshIdle")));
    const stampNode = element("span", "", t("updatedAt", { time: clockTime(updatedAt || live.at) }));
    targets.liveMeta.replaceChildren(pill, stampNode);
  }

  function render(result) {
    const { live, today, consumption, updatedAt } = result;
    lastUpdatedAt = updatedAt || Date.now();
    targets.status.hidden = true;
    renderMeta(live, lastUpdatedAt);

    const latestItem = live.items.find(item => item.usage?.value?.total != null);
    const latestTotal = latestItem ? number(latestItem.usage.value.total) : t("missing");
    const latestSub = latestItem
      ? [t(latestItem.client || latestItem.agent), latestItem.model, clockTime(latestItem.usage.sampledAt || latestItem.at)].filter(Boolean).join(" · ")
      : "";
    const todaySub = today.cacheRate != null ? `${t("hit")} ${percent(today.cacheRate)}` : "";
    const avgRateText = consumption?.perMinuteRate != null ? `${number(consumption.perMinuteRate, 1)} tok/min` : t("missing");
    const avgRateSub = t("aggRateSub", { range: t(rangeLabelKey[consumption?.range || range] || "range1h") });
    const activeClients = [...new Set((live.items || []).filter(i => i.active).map(i => t(i.client || i.agent)))];
    const activeSub = activeClients.length ? activeClients.join(" · ") : "";

    targets.summary.replaceChildren(
      metricBlock("daily", number(today.tokens.total), null, todaySub),
      metricBlock("latestSpend", latestTotal, latestItem?.usage, latestSub),
      metricBlock("avgSpendRate", avgRateText, null, avgRateSub, buildRateInfoPopover(consumption, { alignLeft: true })),
      metricBlock("active", number(live.active), null, activeSub),
    );
    renderConsumption(consumption);
    renderLiveSection(live);
    renderAgents(live.items);
    if (!firstRendered) {
      firstRendered = true;
      if (persistenceHooks && typeof persistenceHooks.onFirstRender === "function") {
        try { persistenceHooks.onFirstRender(); } catch {}
      }
    }
  }

  // Re-adapt X-axis tick density whenever the chart width changes.
  if (typeof ResizeObserver === "function" && targets.consumptionChart) {
    let lastObservedW = 0;
    const ro = new ResizeObserver(() => {
      if (!enabled || !last) return;
      const w = Math.round(targets.consumptionChart.clientWidth || 0);
      if (w > 0 && Math.abs(w - lastObservedW) >= 24) {
        lastObservedW = w;
        renderConsumption(last.consumption);
        renderLiveSection(last.live);
      }
    });
    ro.observe(targets.consumptionChart);
  }

  function schedule(delay, { nudge = false } = {}) {
    clearTimeout(timer);
    const request = ++generation;
    if (!enabled || document.hidden) return;
    timer = setTimeout(async () => {
      const result = await window.dashboardAPI.workspaceAction({
        type: "get-telemetry",
        range,
        filters,
        nudge,
      }).catch(() => null);
      if (request !== generation) return;
      if (document.hidden) return;
      if (!result?.live) {
        targets.status.hidden = false;
        targets.status.textContent = t("unavailable");
        schedule(9000, { nudge: false });
        return;
      }
      last = result;
      render(result);
      schedule(result.live.active > 0 || result.live.rate != null ? 1000 : 10000, { nudge: true });
    }, delay);
  }

  if (typeof window.dashboardAPI?.onTelemetryUpdated === "function") {
    window.dashboardAPI.onTelemetryUpdated(() => {
      if (!enabled || document.hidden) return;
      schedule(80, { nudge: false });
    });
  }

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && enabled) schedule(0, { nudge: true });
  });

  window.workspaceTelemetry = {
    hydrate(saved) {
      if (!saved || typeof saved !== "object") return;
      if (typeof saved.range === "string" && VALID_RANGES.has(saved.range)) range = saved.range;
      if (typeof saved.chartMode === "string" && VALID_MODES.has(saved.chartMode)) chartMode = saved.chartMode;
      if (saved.filters && typeof saved.filters === "object") {
        for (const key of dimensions) {
          filters[key] = typeof saved.filters[key] === "string" ? saved.filters[key].trim() : "";
        }
      }
      updateControls();
    },
    setPersistenceHooks(hooks) {
      persistenceHooks = hooks && typeof hooks === "object" ? hooks : null;
    },
    getUiState: currentUiState,
    show(visible, locale = "en") {
      if (lang !== locale || !last) {
        lang = locale;
        updateControls();
        if (last && visible) render(last);
      }
      if (enabled === visible) return;
      enabled = visible;
      panel.hidden = !visible;
      if (visible && !last) targets.status.textContent = t("waiting");
      schedule(0, { nudge: true });
    },
  };
})();
