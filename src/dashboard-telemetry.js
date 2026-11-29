"use strict";

(() => {
  const panel = document.getElementById("wsTelemetryPanel");
  if (!panel) return;
  const targets = Object.fromEntries([...panel.querySelectorAll("[data-telemetry]")]
    .map(element => [element.dataset.telemetry, element]));
  const agents = { codex: "Codex", antigravity: "Antigravity", character: "Character OS" };
  const labels = {
    en: {
      live: "Live overview", details: "Agents", consumptionSection: "Token consumption trend",
      liveStreamSection: "Real-time visible output", rate: "Visible output", daily: "Tokens today",
      hit: "Cache hit rate", active: "Active sessions", latestSpend: "Latest request",
      trace: "Visible output · last 60 seconds (Character OS SSE)", estimated: "Est.",
      waiting: "Waiting for telemetry…", missing: "Unavailable", noHistory: "No recorded token usage in this range",
      zeroHistory: "Recorded 0 tokens in this range",
      noStream: "Live visible tok/s is currently available only during Character OS API streaming. Codex and Antigravity do not expose a live visible token stream — see real token consumption above.",
      input: "Input", uncached: "Uncached", cached: "Cached",
      output: "Output", reasoning: "Thinking", total: "Total", context: "Context", average: "Avg. output",
      ttft: "First output", model: "Model", effort: "Effort", client: "Client", projectId: "Project",
      sessionId: "Session", any: "All",
      range1m: "1 min", range1h: "1 hour", range1d: "Today", range7d: "7 days", range30d: "30 days",
      modeInterval: "Per bucket", modeCumulative: "Cumulative",
      perMinuteLabel: "Per-minute spend", perFiveSecLabel: "Per 5s spend", perHourLabel: "Per-hour spend", perDayLabel: "Daily spend",
      cumulativeLabel: "Cumulative tokens",
      aggRate: "Completed spend rate: {rate} tok/min",
      rateDistinction: "Consumption trend aggregates native counts from completed requests (tok/min). Live visible tok/s is measured separately from active streaming text only.",
      latestRequestText: "Latest request: {client} · {model} · {total} tok (in {input} / cached {cached} / out {output}) · {time} · {source}",
      latestRequestNone: "Latest request: no matching token records in this range",
      usage: "Latest usage", run: "Active",
      measured: "Measured", official: "Native count", composition: "Token breakdown", trend: "Token trend",
      subset: "Cached tokens are part of input. Thinking tokens are part of output.",
      unavailable: "Telemetry is currently unavailable.", calls: "Requests", failed: "Failed", retries: "Retries",
      cancelled: "Cancelled",
      refreshLive: "Live updates", refreshIdle: "Auto-refresh (idle)", updatedAt: "Updated {time}",
      sourcesPrefix: "Sources",
      "codex-rollout": "Codex rollout", "codex-turn-event": "Codex turn", "codex-app-server": "Codex App Server", "codex-message-timing": "Codex message timing",
      "character-api": "Model API", "character-stream": "Model stream",
      "antigravity-transcript": "Antigravity transcript", "character-visible-stream": "Visible stream",
      "codex-desktop": "Codex Desktop", "codex-cli": "Codex CLI", "character-os": "Character OS",
      "antigravity-desktop": "Antigravity Desktop", "antigravity-ide": "Antigravity IDE", "antigravity-cli": "Antigravity CLI",
    },
    zh: {
      live: "实时概览", details: "Agent 明细", consumptionSection: "Token 消耗趋势",
      liveStreamSection: "实时可见输出吞吐", rate: "可见输出速度", daily: "今日累计 Token",
      hit: "缓存命中率", active: "活跃会话", latestSpend: "最近一次请求",
      trace: "可见输出 · 最近 60 秒（Character OS 模型流）", estimated: "估算",
      waiting: "正在读取遥测…", missing: "不可用", noHistory: "此时间范围内暂无真实消耗记录",
      zeroHistory: "此时间范围内记录为 0 Token",
      noStream: "当前仅 Character OS 模型 API 请求进行时提供实时可见输出 tok/s；Codex 与 Antigravity 暂不可获取实时可见输出流，请在上方查看真实 Token 消耗趋势。",
      input: "输入", uncached: "未缓存输入", cached: "缓存输入",
      output: "输出", reasoning: "推理", total: "总量", context: "上下文", average: "平均输出",
      ttft: "首个输出", model: "模型", effort: "推理档位", client: "客户端", projectId: "项目",
      sessionId: "会话", any: "全部",
      range1m: "最近 1 分钟", range1h: "最近 1 小时", range1d: "今日", range7d: "最近 7 天", range30d: "最近 30 天",
      modeInterval: "分时段消耗", modeCumulative: "累计消耗",
      perMinuteLabel: "每分钟 Token 消耗", perFiveSecLabel: "每 5 秒 Token 消耗", perHourLabel: "每小时 Token 消耗", perDayLabel: "每日 Token 消耗",
      cumulativeLabel: "累计 Token 消耗",
      aggRate: "已完成请求聚合消耗速率：{rate} tok/min",
      rateDistinction: "消耗趋势基于已完成请求的真实原生计数聚合（tok/min），与下方瞬时可见输出速度（tok/s）严格区分。",
      latestRequestText: "最近一次请求：{client} · {model} · {total} tok（输入 {input} / 缓存 {cached} / 输出 {output}）· {time} · {source}",
      latestRequestNone: "最近一次请求：当前筛选范围内暂无记录",
      usage: "最新消耗", run: "活跃",
      measured: "本地测量", official: "原生计数", composition: "Token 构成", trend: "Token 趋势",
      subset: "缓存计入输入，推理计入输出。",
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
  let enabled = false;
  let timer;
  let generation = 0;
  let last;
  let lastUpdatedAt = 0;
  const filters = {};
  const t = (key, vars) => {
    let out = labels[lang.startsWith("zh") ? "zh" : "en"][key] ?? labels.en[key] ?? key;
    if (vars) for (const [k, v] of Object.entries(vars)) out = out.replace(`{${k}}`, v);
    return out;
  };

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function number(value, digits = 0) {
    return value == null ? t("missing") : new Intl.NumberFormat(lang, { maximumFractionDigits: digits }).format(value);
  }

  function time(at, options = { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) {
    return new Intl.DateTimeFormat(lang, options).format(at);
  }

  function clockTime(at) {
    return time(at, { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  }

  function speed(value) {
    return value == null ? t("missing") : `${number(value, 1)} tok/s · ${t("estimated")}`;
  }

  function percent(value) {
    return value == null ? t("missing") : new Intl.NumberFormat(lang, { style: "percent", maximumFractionDigits: 1 }).format(value);
  }

  function provenance(metric) {
    return [t(metric.source), t(metric.accuracy === "estimated" ? "estimated" : metric.accuracy),
      time(metric.sampledAt), metric.scope].join(" · ");
  }

  function metricBlock(label, value, metric, subtext) {
    const node = element("div", "telemetry-metric");
    const dd = element("dd", "", value);
    if (subtext) dd.append(element("span", "telemetry-metric-sub", subtext));
    node.append(element("dt", "", t(label)), dd);
    if (metric) node.title = provenance(metric);
    return node;
  }

  function drawLineCanvas(target, points, { peakText, emptyText, axisFormatter, ariaPrefix, getValue = p => p.value }) {
    const numbers = points.flatMap(point => {
      const v = getValue(point);
      return v == null ? [] : [v];
    });
    if (!numbers.length) {
      target.replaceChildren(element("p", "telemetry-no-chart", emptyText));
      return;
    }
    const canvas = element("canvas", "telemetry-curve");
    canvas.width = 1200;
    canvas.height = 168;
    const max = Math.max(...numbers, 1);
    const ctx = canvas.getContext("2d");
    const style = getComputedStyle(panel);
    ctx.strokeStyle = style.getPropertyValue("--line-2");
    for (const y of [3, 84, 165]) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(canvas.width, y);
      ctx.stroke();
    }
    ctx.strokeStyle = ctx.fillStyle = style.getPropertyValue("--accent");
    ctx.lineWidth = 3;
    let previous;
    for (const [index, point] of points.entries()) {
      const value = getValue(point);
      if (value == null) { previous = null; continue; }
      const x = points.length > 1 ? 4 + index * (canvas.width - 8) / (points.length - 1) : canvas.width / 2;
      const y = 165 - value / max * 160;
      if (previous) {
        ctx.beginPath();
        ctx.moveTo(...previous);
        ctx.lineTo(x, y);
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.arc(x, y, 3, 0, Math.PI * 2);
      ctx.fill();
      previous = [x, y];
    }
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", `${ariaPrefix} · ${peakText}`);
    const axis = element("div", "telemetry-axis");
    axis.append(element("span", "", axisFormatter(points[0].at)), element("span", "", axisFormatter(points.at(-1).at)));
    target.replaceChildren(element("div", "telemetry-peak", peakText), canvas, axis);
  }

  function drawLiveCurve(target, points) {
    const numbers = points.flatMap(point => point.value == null ? [] : [point.value]);
    const peak = numbers.length ? `${number(Math.max(...numbers), 1)} tok/s · ${t("estimated")}` : "";
    drawLineCanvas(target, points, {
      peakText: peak,
      emptyText: t("noStream"),
      axisFormatter: clockTime,
      ariaPrefix: t("trace"),
    });
  }

  function drawBarChart(target, points, titleText, emptyText, axis) {
    const values = points.map(point => point.value).filter(value => value != null);
    if (!values.length) {
      target.replaceChildren(element("p", "telemetry-no-chart", emptyText));
      return;
    }
    const max = Math.max(...values);
    const grid = element("div", "telemetry-chart-grid");
    grid.setAttribute("role", "img");
    grid.setAttribute("aria-label", `${titleText} · ${number(max)}`);
    for (const point of points) {
      const column = element("div", "telemetry-chart-column");
      const fill = element("i", point.value == null ? "telemetry-chart-missing" : "telemetry-chart-fill");
      if (point.value != null) {
        fill.style.height = max > 0 ? `${Math.max(3, point.value * 100 / max)}%` : "3%";
      }
      const reqInfo = point.requests ? ` (${point.requests})` : "";
      column.title = `${axis(point.at)} · ${point.value == null ? t("missing") : `${number(point.value)} tok`}${reqInfo}`;
      column.append(fill);
      grid.append(column);
    }
    const axes = element("div", "telemetry-axis");
    axes.append(element("span", "", axis(points[0].at)), element("span", "", axis(points.at(-1).at)));
    const peak = element("div", "telemetry-peak", `${number(max)} tok`);
    target.replaceChildren(peak, grid, axes);
  }

  function axisFormatterForRange(activeRange) {
    if (activeRange === "1m") return clockTime;
    if (activeRange === "1h") return at => time(at, { hour: "2-digit", minute: "2-digit" });
    if (activeRange === "1d") return at => time(at, { hour: "numeric" });
    return at => time(at, { month: "short", day: "numeric" });
  }

  function chartHeadingFor(activeRange, mode) {
    if (mode === "cumulative") return t("cumulativeLabel");
    if (activeRange === "1m") return t("perFiveSecLabel");
    if (activeRange === "1h") return t("perMinuteLabel");
    if (activeRange === "1d") return t("perHourLabel");
    return t("perDayLabel");
  }

  function renderConsumption(data) {
    if (!data) return;
    const title = chartHeadingFor(data.range, chartMode);
    targets.consumptionTitle.textContent = title;
    targets.consumptionRate.textContent = data.perMinuteRate != null
      ? t("aggRate", { rate: number(data.perMinuteRate, 1) })
      : "";
    const axis = axisFormatterForRange(data.range);
    const emptyText = data.hasData && data.tokens.total === 0 ? t("zeroHistory") : t("noHistory");

    if (chartMode === "cumulative") {
      const cumValues = data.points.map(p => p.cumulative).filter(v => v != null);
      const peak = cumValues.length ? `${number(Math.max(...cumValues))} tok` : "";
      drawLineCanvas(targets.consumptionChart, data.points, {
        peakText: peak,
        emptyText,
        axisFormatter: axis,
        ariaPrefix: title,
        getValue: p => p.cumulative,
      });
    } else {
      drawBarChart(targets.consumptionChart, data.points, title, emptyText, axis);
    }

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
        metrics.append(metricBlock("rate", speed(item.rate?.value), item.rate),
          metricBlock("average", speed(item.averageRate?.value), item.averageRate),
          metricBlock("ttft", item.ttft ? `${number(item.ttft.value)} ms` : t("missing"), item.ttft),
          metricBlock("context", contextText, item.context));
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
  for (const [id, key] of [["1m", "range1m"], ["1h", "range1h"], ["1d", "range1d"], ["7d", "range7d"], ["30d", "range30d"]]) {
    const button = element("button", "ui-btn quiet");
    button.type = "button";
    button.dataset.range = id;
    button.dataset.labelKey = key;
    button.addEventListener("click", () => {
      if (range === id) return;
      range = id;
      updateControls();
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
      const signature = JSON.stringify([lang, choices]);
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

    targets.summary.replaceChildren(
      metricBlock("rate", speed(live.rate)),
      metricBlock("latestSpend", latestTotal, latestItem?.usage, latestSub),
      metricBlock("daily", number(today.tokens.total), null, todaySub),
      metricBlock("active", number(live.active)),
    );
    renderConsumption(consumption);
    drawLiveCurve(targets.liveChart, live.series);
    renderAgents(live.items);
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
