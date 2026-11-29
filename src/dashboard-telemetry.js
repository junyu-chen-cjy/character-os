"use strict";

(() => {
  const panel = document.getElementById("wsTelemetryPanel");
  if (!panel) return;
  const targets = Object.fromEntries([...panel.querySelectorAll("[data-telemetry]")]
    .map(element => [element.dataset.telemetry, element]));
  const agents = { codex: "Codex", antigravity: "Antigravity", character: "Character OS" };
  const labels = {
    en: {
      live: "Live overview", details: "Agents", history: "History", rate: "Visible output", daily: "Tokens today",
      hit: "Cache hit rate", active: "Active sessions", trace: "Visible output · last 60 seconds", estimated: "Est.",
      waiting: "Waiting for telemetry…", missing: "Unavailable", noHistory: "No token counts in this range",
      noStream: "No visible streaming samples", input: "Input", uncached: "Uncached", cached: "Cached",
      output: "Output", reasoning: "Thinking", total: "Total", context: "Context", average: "Avg. output",
      ttft: "First output", model: "Model", effort: "Effort", client: "Client", projectId: "Project",
      any: "All", day: "Today", week: "7 days", month: "30 days", usage: "Latest usage", run: "Running",
      measured: "Measured", official: "Native count", composition: "Token breakdown", trend: "Token trend",
      subset: "Cached tokens are part of input. Thinking tokens are part of output.",
      unavailable: "Telemetry is currently unavailable.", calls: "Requests", failed: "Failed", retries: "Retries",
      cancelled: "Cancelled",
      "codex-rollout": "Codex rollout", "codex-turn-event": "Codex turn", "codex-app-server": "Codex App Server", "codex-message-timing": "Codex message timing",
      "character-api": "Model API", "character-stream": "Model stream",
      "antigravity-transcript": "Antigravity transcript", "character-visible-stream": "Visible stream",
      "codex-desktop": "Codex Desktop", "codex-cli": "Codex CLI", "character-os": "Character OS",
      "antigravity-desktop": "Antigravity Desktop", "antigravity-ide": "Antigravity IDE", "antigravity-cli": "Antigravity CLI",
    },
    zh: {
      live: "实时概览", details: "Agent 明细", history: "历史统计", rate: "可见输出", daily: "今日 Token",
      hit: "缓存命中率", active: "活跃会话", trace: "可见输出 · 最近 60 秒", estimated: "估算",
      waiting: "正在读取遥测…", missing: "不可用", noHistory: "此范围内暂无 Token 计数",
      noStream: "暂无可见流式输出样本", input: "输入", uncached: "未缓存输入", cached: "缓存输入",
      output: "输出", reasoning: "推理", total: "总量", context: "上下文", average: "平均输出",
      ttft: "首个输出", model: "模型", effort: "推理档位", client: "客户端", projectId: "项目",
      any: "全部", day: "今日", week: "最近 7 天", month: "最近 30 天", usage: "最新消耗", run: "运行中",
      measured: "本地测量", official: "原生计数", composition: "Token 构成", trend: "Token 趋势",
      subset: "缓存计入输入，推理计入输出。",
      unavailable: "遥测暂不可用。", calls: "请求", failed: "失败", retries: "重试", cancelled: "取消",
      "codex-rollout": "Codex 会话日志", "codex-turn-event": "Codex 回合事件", "codex-app-server": "Codex App Server", "codex-message-timing": "Codex 消息时间",
      "character-api": "模型 API", "character-stream": "模型流", "antigravity-transcript": "Antigravity 会话日志",
      "character-visible-stream": "可见输出流",
    },
  };
  let lang = "en";
  let days = 1;
  let enabled = false;
  let timer;
  let generation = 0;
  let last;
  const filters = {};
  const t = key => labels[lang.startsWith("zh") ? "zh" : "en"][key] ?? labels.en[key] ?? key;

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

  function metricBlock(label, value, metric) {
    const node = element("div", "telemetry-metric");
    node.append(element("dt", "", t(label)), element("dd", "", value));
    if (metric) node.title = provenance(metric);
    return node;
  }

  function drawLiveCurve(target, points) {
    const numbers = points.flatMap(point => point.value == null ? [] : [point.value]);
    if (!numbers.length) {
      target.replaceChildren(element("p", "telemetry-no-chart", t("noStream")));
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
      if (point.value == null) { previous = null; continue; }
      const x = 4 + index * (canvas.width - 8) / (points.length - 1);
      const y = 165 - point.value / max * 160;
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
    const peak = `${number(Math.max(...numbers), 1)} tok/s · ${t("estimated")}`;
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", `${t("trace")} · ${peak}`);
    const axis = element("div", "telemetry-axis");
    const clock = at => time(at, { hour: "numeric", minute: "2-digit", second: "2-digit" });
    axis.append(element("span", "", clock(points[0].at)), element("span", "", clock(points.at(-1).at)));
    target.replaceChildren(element("div", "telemetry-peak", peak), canvas, axis);
  }

  function drawChart(target, points, title, empty, axis) {
    const values = points.map(point => point.value).filter(value => value != null);
    if (!values.length) {
      target.replaceChildren(element("p", "telemetry-no-chart", t(empty)));
      return;
    }
    const max = Math.max(...values);
    const grid = element("div", "telemetry-chart-grid");
    grid.setAttribute("role", "img");
    grid.setAttribute("aria-label", `${t(title)} · ${number(max)}`);
    for (const point of points) {
      const column = element("div", "telemetry-chart-column");
      const fill = element("i", point.value == null ? "telemetry-chart-missing" : "telemetry-chart-fill");
      if (point.value != null) fill.style.height = `${Math.max(2, max ? point.value * 100 / max : 0)}%`;
      column.title = `${axis(point.at)} · ${number(point.value)}`;
      column.append(fill);
      grid.append(column);
    }
    const axes = element("div", "telemetry-axis");
    axes.append(element("span", "", axis(points[0].at)), element("span", "", axis(points.at(-1).at)));
    const peak = element("div", "telemetry-peak", `${number(max)}`);
    target.replaceChildren(peak, grid, axes);
  }

  function renderAgents(items) {
    const sections = Object.entries(agents).map(([agent, name]) => {
      const section = element("section", "telemetry-card telemetry-agent");
      section.append(element("h3", "", name));
      const related = items.filter(item => item.agent === agent);
      if (!related.length) section.append(element("p", "note", t("missing")));
      for (const item of related.length && !related[0].active ? related.slice(0, 1)
        : related.filter(row => row.active || row.usage).slice(0, 12)) {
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
        for (const key of ["input", "output", "reasoning", "cached"]) {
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

  const timeControl = targets.days;
  for (const dayCount of [1, 7, 30]) {
    const button = element("button", "ui-btn quiet");
    button.type = "button";
    button.dataset.days = dayCount;
    button.addEventListener("click", () => {
      if (days === dayCount) return;
      days = dayCount;
      updateControls();
      schedule(0);
    });
    timeControl.append(button);
  }
  const dimensions = ["client", "model", "effort", "projectId"];
  const selects = new Map(dimensions.map(key => {
    const label = element("label", "telemetry-filter");
    const caption = element("span");
    const select = element("select", "ui-btn quiet");
    select.addEventListener("change", () => {
      filters[key] = select.value;
      schedule(0);
    });
    label.append(caption, select);
    targets.filters.append(label);
    return [key, { caption, select }];
  }));

  function updateControls() {
    for (const label of panel.querySelectorAll("[data-telemetry-label]")) label.textContent = t(label.dataset.telemetryLabel);
    for (const button of timeControl.children) {
      const value = Number(button.dataset.days);
      button.textContent = t(({ 1: "day", 7: "week", 30: "month" })[value]);
      button.setAttribute("aria-pressed", String(value === days));
    }
  }

  function updateFilterOptions(history) {
    for (const [key, { caption, select }] of selects) {
      caption.textContent = t(key);
      const values = new Map(history.options[key]);
      if (filters[key] && !values.has(filters[key])) {
        values.set(filters[key], select.selectedOptions[0]?.textContent || filters[key]);
      }
      const choices = [...values.entries()].sort((a, b) => String(a[1]).localeCompare(String(b[1]), lang));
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

  function render(result) {
    const { live, today, history } = result;
    targets.status.hidden = true;
    targets.summary.replaceChildren(metricBlock("rate", speed(live.rate)),
      metricBlock("daily", number(today.tokens.total)), metricBlock("hit", percent(today.cacheRate)),
      metricBlock("active", number(live.active)));
    drawLiveCurve(targets.liveChart, live.series);
    renderAgents(live.items);
    updateFilterOptions(history);
    const summary = ["input", "uncached", "cached", "output", "reasoning", "total"].map(key => metricBlock(key, number(history.tokens[key])));
    if (history.requests.completed != null) {
      summary.push(metricBlock("calls", number(history.requests.completed + history.requests.failed + history.requests.cancelled)),
        metricBlock("failed", number(history.requests.failed)), metricBlock("cancelled", number(history.requests.cancelled)),
        metricBlock("retries", number(history.requests.retries)));
    }
    targets.composition.replaceChildren(...summary);
    targets.historySources.textContent = history.sources.map(t).join(" · ");
    const axis = history.hours ? at => time(at, { hour: "numeric" }) : at => time(at, { month: "short", day: "numeric" });
    drawChart(targets.historyChart, history.hours ?? history.daily.map(day => ({ at: day.at, value: day.tokens.total })),
      "trend", "noHistory", axis);
  }

  function schedule(delay) {
    clearTimeout(timer);
    const request = ++generation;
    if (!enabled || document.hidden) return;
    timer = setTimeout(async () => {
      const result = await window.dashboardAPI.workspaceAction({ type: "get-telemetry", days, filters }).catch(() => null);
      if (request !== generation) return;
      if (!result?.live || document.hidden) {
        targets.status.hidden = false;
        targets.status.textContent = t("unavailable");
        schedule(9000);
        return;
      }
      last = result;
      render(result);
      schedule(result.live.active > 0 ? 1000 : 5000);
    }, delay);
  }

  document.addEventListener("visibilitychange", () => schedule(0));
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
      schedule(0);
    },
  };
})();
