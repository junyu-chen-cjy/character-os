"use strict";

(function (root) {
  const pools = ["codex", "antigravity-gemini", "antigravity-claude-gpt", "gemini-chat"];
  const periods = [300, 10080];

  function render(container, report, locale, selected, onSelect) {
    const focusedKey = container.querySelector(":focus")?.dataset.key;
    const expanded = Boolean(container.querySelector(".qa-more[open]"));
    const zh = /^zh/i.test(locale);
    const say = (chinese, english) => zh ? chinese : english;
    const exact = new Intl.NumberFormat(locale, { maximumFractionDigits: 3 });
    const compactUS = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });
    const usd = new Intl.NumberFormat(locale, { style: "currency", currency: "USD", maximumFractionDigits: 3 });
    const asOf = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" });
    const number = value => Number.isFinite(value) ? compactUS.format(value) : "—";
    const currency = value => Number.isFinite(value) ? usd.format(value) : "—";
    const create = (tag, css, content) => {
      const node = document.createElement(tag);
      if (css) node.className = css;
      if (content !== undefined) node.textContent = content;
      return node;
    };
    const periodLabel = minutes => minutes === 300 ? say("5 小时", "5 hours") : say("周额度", "Weekly");
    const keyFor = (pool, duration) => pool + "/" + duration;
    const available = new Map(report.windows.map(window => [keyFor(window.pool, window.minutes), window]));
    const table = create("table", "qa-table");
    table.setAttribute("aria-label", say("各额度池的预计完整容量", "Equivalent full capacity by quota pool"));
    const columns = create("tr");
    for (const label of [say("额度池", "Quota pool"), ...periods.map(periodLabel)]) {
      const header = create("th", null, label);
      header.scope = "col";
      columns.append(header);
    }
    table.createTHead().append(columns);
    const body = table.createTBody();
    const details = create("section", "qa-detail");
    details.id = "quota-analysis-window";
    details.setAttribute("aria-live", "polite");
    const buttons = new Map();

    function metricGroup(items, formatter = number) {
      const list = create("dl", "qa-metrics");
      for (const [label, value] of items) {
        const pair = create("div", "qa-metric");
        const display = value && typeof value === "object" ? value.median : value;
        pair.append(create("dt", null, label), create("dd", null, formatter(display)));
        if (value && typeof value === "object") {
          const term = pair.lastElementChild;
          term.title = say("精确估计与区间 ", "Estimate and range ")
            + (formatter === currency ? currency(display) : exact.format(display))
            + " · " + (formatter === currency ? currency(value.low) : exact.format(value.low))
            + "–" + (formatter === currency ? currency(value.high) : exact.format(value.high));
        }
        list.append(pair);
      }
      return list;
    }

    function select(key) {
      selected = key;
      onSelect(key);
      for (const [id, button] of buttons) button.setAttribute("aria-expanded", String(id === key));
      const item = available.get(key);
      details.hidden = !item;
      details.replaceChildren();
      if (!item) return;
      const estimate = item.estimate;
      const title = create("h3", "qa-detail-title", [item.name, periodLabel(item.minutes)].join(" · "));
      details.append(title);
      if (!estimate) {
        const reason = item.pool === "gemini-chat" ? say("缺少对应的原生 Token 记录。", "Matching native token records are unavailable.")
          : item.pool.startsWith("antigravity") ? say("待积累同客户端 Token 与额度变化。", "Waiting for matched same-client token and quota observations.")
            : say("待积累同一额度窗口的可比用量。", "Waiting for comparable usage in matching quota windows.");
        details.append(create("p", "qa-note", reason));
        return;
      }
      const { fullCapacity: full, remaining, used, tokensPerPercent: rate, apiReference: api } = estimate;
      const confidence = estimate.confidence === "moderate" ? say("中等可信度", "Moderate confidence")
        : estimate.confidence === "limited" ? say("可信度有限", "Limited confidence") : say("样本不足", "Limited evidence");
      details.append(create("p", "qa-note", [estimate.model, estimate.effort, estimate.tier, confidence].filter(Boolean).join(" · ")));
      details.append(metricGroup([
        [say("完整等效 Token", "Full equivalent tokens"), full?.gross],
        [say("剩余等效 Token", "Remaining equivalent tokens"), remaining?.gross],
        [say("已用等效 Token", "Used equivalent tokens"), used?.gross],
        [say("原始 Token / 百分点", "Gross tokens / pt"), rate.gross],
        [say("新增工作 Token / 百分点", "New-work tokens / pt"), rate.newWork],
      ]));
      if (full?.gross) {
        details.append(create("p", "qa-note", say("完整容量估计区间 ", "Full capacity range ")
          + number(full.gross.low) + "–" + number(full.gross.high) + " Token"));
      }
      details.append(create("p", "qa-note", say(
        `额度池 ${item.coverage.validSamples} 个样本 · 当前模型组 ${estimate.samples} 条区间 / ${estimate.windows} 个独立窗口`,
        `${item.coverage.validSamples} pool samples · This cohort: ${estimate.samples} intervals / ${estimate.windows} independent windows`)));
      const more = create("details", "qa-more");
      more.open = expanded;
      more.append(create("summary", null, say("分类用量与估计依据", "Token breakdown and estimate basis")));
      more.append(metricGroup([
        [say("非缓存输入 / 百分点", "Uncached input / pt"), rate.uncached],
        [say("缓存输入 / 百分点", "Cached input / pt"), rate.cached],
        [say("输出 / 百分点", "Output / pt"), rate.output],
      ]));
      if (api) {
        more.append(metricGroup([
          [say("API 等效价值 / 百分点", "API equivalent / pt"), api.perPercentUSD],
          [say("完整 API 等效价值", "Full API equivalent"), api.fullUSD],
          [say("剩余 API 等效价值", "Remaining API equivalent"), api.remainingUSD],
        ], currency));
        more.append(create("p", "qa-note", say("固定公开费率 ", "Fixed public tariff ") + api.tariff));
      }
      const last = Math.max(item.current?.at || 0, item.coverage.observedThrough || 0);
      if (last) more.append(create("p", "qa-note", say("最后观测 ", "Last observation ") + asOf.format(last)));
      details.append(more);
    }

    for (const pool of pools) {
      const row = create("tr");
      const title = create("th", null, available.get(keyFor(pool, 300))?.name || pool);
      title.scope = "row";
      row.append(title);
      for (const minutes of periods) {
        const key = keyFor(pool, minutes);
        const item = available.get(key);
        const cell = create("td");
        if (item) {
          const button = create("button", "qa-window");
          button.type = "button";
          button.dataset.key = key;
          button.setAttribute("aria-controls", details.id);
          button.setAttribute("aria-label", [item.name, periodLabel(minutes), item.current
            ? exact.format(item.current.remainingPercent) + "%" : say("额度未知", "quota unknown")].join(" · "));
          button.append(create("strong", null, number(item.estimate?.fullCapacity?.gross?.median)));
          if (item.current) button.append(create("small", null, say("剩 ", "") + exact.format(Math.round(item.current.remainingPercent)) + "%" + say("", " left")));
          button.addEventListener("click", () => select(selected === key ? null : key));
          cell.append(button);
          buttons.set(key, button);
        } else cell.textContent = "—";
        row.append(cell);
      }
      body.append(row);
    }
    select(available.has(selected) ? selected : null);
    container.replaceChildren(table, details);
    if (focusedKey && buttons.has(focusedKey)) buttons.get(focusedKey).focus();
  }

  root.workspaceQuotaAnalysis = { render };
})(globalThis);
