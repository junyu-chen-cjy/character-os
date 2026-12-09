"use strict";

const { fingerprint } = require("./core");
const { DAY, MINUTE, codexPool, antigravityPool } = require("./quota-observations");
const { referenceValue } = require("./quota-api-reference");

const minimumDelta = 5;
const SETTLE = 3 * MINUTE;
const tokenFields = ["reportedTotal", "gross", "input", "uncached", "cached", "output", "reasoning", "newWork"];

function quantile(values, p) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const position = (sorted.length - 1) * p;
  const index = Math.floor(position);
  return sorted[index] + (sorted[Math.ceil(position)] - sorted[index]) * (position - index);
}

const median = values => quantile(values, 0.5);
const round = value => Number(value.toPrecision(3));

function after(rows, at) {
  let left = 0;
  let right = rows.length;
  while (left < right) {
    const middle = (left + right) >>> 1;
    if (rows[middle].at <= at) left = middle + 1;
    else right = middle;
  }
  return left;
}

function usageFor(point, rows, start, end) {
  if (point.source !== "codex-rollout" && point.source !== "agy-cli") return [];
  const possible = rows.slice(after(rows, start), after(rows, end));
  if (point.source === "codex-rollout") {
    return possible.filter(row => row.agent === "codex" && !row.quotaNonSubscription
      && (!row.quotaProfile || row.quotaProfile === point.scope)
      && (!row.quotaAccount || row.quotaAccount === point.account)
      && [point.pool, null].includes(codexPool(row.model)));
  }
  return possible.filter(row => row.agent === "antigravity"
    && [point.pool, null].includes(antigravityPool(row.model)));
}

function tokenMetrics(row) {
  const { input, cached, uncached, output, reasoning, total } = row.tokens;
  const classified = input !== null && output !== null ? input + output : null;
  const reportedTotal = row.agent === "codex" ? total : null;
  return { reportedTotal, gross: row.agent === "codex" ? total : classified,
    input, uncached, cached, output, reasoning,
    newWork: uncached === null || output === null ? null : uncached + output,
    discrepancy: reportedTotal !== null && classified !== null ? reportedTotal - classified : null };
}

function evidence(a, b, rows, tasks) {
  const points = b.used - a.used;
  const usage = usageFor(b, rows, a.at, b.at);
  if (!usage.length) return { issue: "debit_without_local_usage" };
  if (b.source === "agy-cli" && usage.some(row => row.client !== "antigravity-cli")) {
    return { issue: "desktop_ide_account_link_unverified" };
  }
  if (b.source === "codex-rollout" && usage.some(row => !row.quotaAccount || !row.quotaProfile)) {
    return { issue: "usage_account_unverified" };
  }
  if (usage.some(row => row.quotaCounter === "reset" || row.quotaCounter === "last")) {
    return { issue: "counter_baseline_or_reset" };
  }
  if (usage.some(row => !row.model || (row.agent === "antigravity" && !antigravityPool(row.model)))) {
    return { issue: "unknown_model_or_pool" };
  }
  const models = new Set(usage.map(row => row.model));
  const efforts = new Set(usage.map(row => row.effort));
  const tiers = new Set(usage.map(row => row.quotaTier ?? null));
  if (models.size !== 1 || efforts.size !== 1 || tiers.size !== 1) return { issue: "mixed_model_effort_or_tier" };

  const values = usage.map(tokenMetrics);
  const sum = field => values.some(row => row[field] === null) ? null
    : values.reduce((total, row) => total + row[field], 0);
  const tokens = Object.fromEntries(tokenFields.map(field => [field, sum(field)]));
  if (!(tokens.gross > 0) || tokens.newWork === null) return { issue: "incomplete_token_breakdown" };
  const cacheRatio = tokens.input > 0 ? tokens.cached / tokens.input : null;
  const outputRatio = tokens.output / tokens.gross;
  const context = median(values.flatMap(row => row.input === null ? [] : [row.input]));
  const model = models.values().next().value;
  const effort = efforts.values().next().value;
  const tier = tiers.values().next().value;
  const sessions = [...new Set(usage.map(row => row.sessionId))];
  const turns = [...new Set(usage.map(row => row.quotaTurn).filter(Boolean))];
  const task = turns.length === 1 && usage.every(row => row.quotaTurn === turns[0]) ? tasks.get(turns[0]) : null;
  const taskType = task && task.startedAt >= a.at && task.completedAt <= b.at ? task.type : null;
  const matchedTask = taskType ? turns[0] : null;
  const taskOutcome = taskType ? { elapsedMs: task.completedAt - task.startedAt, quality: task.quality, rework: task.rework } : null;
  const lagMs = b.at - usage.at(-1).at;
  const measuredCounterDeltas = usage.filter(row => row.scope === "counter-delta").length;
  return { sample: {
    from: a.at, at: b.at, startUsed: a.used, endUsed: b.used, points, uncertainty: Math.max(a.quantum, b.quantum),
    tokens, reportedTotalDifference: sum("discrepancy"), apiReference: referenceValue(model, tokens, sum("discrepancy")),
    model, effort, tier, cacheRatio, context, outputRatio, taskType, matchedTask, taskOutcome,
    usageRecords: usage.length, sessionCount: sessions.length, sessions: sessions.slice(0, 24), turns: turns.slice(0, 24),
    allUsageTagged: usage.every(row => Boolean(row.quotaTurn)),
    lagMs, measuredCounterDeltas, externalUsagePossible: true,
    quality: effort && (tier || b.source === "agy-cli") && cacheRatio !== null && sessions.length === 1
      ? "comparable" : "limited",
  } };
}

function buildCycles(observations, usage, tasks, now) {
  const rows = usage.filter(row => row.scope !== "turn" && row.agent !== "character").sort((a, b) => a.at - b.at);
  const streams = new Map();
  for (const row of observations) {
    const stream = streams.get(row.stream) || [];
    stream.push(row);
    streams.set(row.stream, stream);
  }
  const cycles = [];
  for (const points of streams.values()) {
    const ordered = points.sort((a, b) => a.at - b.at);
    const byReset = new Map();
    let cycle;
    let anchor;
    let prior;
    let usedLocally = false;
    for (const point of ordered) {
      if (point.at > now - SETTLE) break;
      if (!point.reset || point.reset !== cycle?.reset) {
        anchor = null;
        cycle = byReset.get(point.reset) || {
          id: fingerprint(point.stream, point.reset, point.reset ? null : point.at), at: point.at,
          pool: point.pool, stream: point.stream, source: point.source, account: point.account, scope: point.scope,
          plan: point.plan, minutes: point.minutes, reset: point.reset, observations: 0, samples: [], issues: {}, rejectedPoints: {},
        };
        if (!byReset.has(point.reset)) cycles.push(cycle);
        if (point.reset) byReset.set(point.reset, cycle);
      }
      cycle.at = point.at;
      cycle.observations++;
      const issue = name => { cycle.issues[name] = (cycle.issues[name] ?? 0) + 1; };
      const conflict = prior?.at === point.at && (prior.used !== point.used || prior.reset !== point.reset);
      if (!point.reset || conflict || (prior?.reset === point.reset && point.used < prior.used - 1e-8)) {
        issue(!point.reset ? "missing_reset" : conflict ? "conflicting_observation" : "debit_reversed");
        if (conflict && cycle.samples.at(-1)?.at === point.at) cycle.samples.pop();
        anchor = null;
      } else if (!anchor || point.at - prior.at > (point.minutes === 300 ? 30 : 120) * MINUTE) {
        if (anchor) issue("observation_gap");
        anchor = point;
        usedLocally = false;
      } else if (point.used >= 100) {
        if (anchor.used < 100) issue("meter_saturation");
        anchor = point;
        usedLocally = false;
      } else if (point.used - anchor.used >= minimumDelta - 1e-8 && point.at - anchor.at >= MINUTE) {
        const { sample, issue: problem } = evidence(anchor, point, rows, tasks);
        if (sample) cycle.samples.push(sample);
        else {
          issue(problem);
          cycle.rejectedPoints[problem] = (cycle.rejectedPoints[problem] ?? 0) + point.used - anchor.used;
        }
        anchor = point;
        usedLocally = false;
      } else if (point.used === anchor.used) {
        usedLocally ||= usageFor(point, rows, prior.at, point.at).length > 0;
        // Keep the last confirmed quiet point just before work begins.
        if (!usedLocally) anchor = point;
      }
      prior = point;
    }
  }
  return cycles;
}

function workloadBands(sample) {
  const { cacheRatio, context, outputRatio, model, effort, tier, taskType } = sample;
  return { model, effort, tier, taskType, cacheBand: cacheRatio === null ? null : Math.min(9, Math.floor(cacheRatio * 10)),
    inputLog2Band: context > 0 ? Math.floor(Math.log2(context)) : null, outputBand: Math.floor(outputRatio * 10) };
}

function groupedCycles(cycles) {
  const groups = new Map();
  for (const cycle of cycles) {
    const byWorkload = new Map();
    for (const sample of cycle.samples) {
      const key = JSON.stringify(workloadBands(sample));
      const samples = byWorkload.get(key) || [];
      samples.push(sample);
      byWorkload.set(key, samples);
    }
    for (const [key, samples] of byWorkload) {
      const metrics = {};
      const points = samples.reduce((sum, sample) => sum + sample.points, 0);
      const uncertainty = samples.reduce((sum, sample) => sum + sample.uncertainty, 0);
      for (const field of tokenFields) {
        if (samples.some(sample => sample.tokens[field] === null)) continue;
        const tokens = samples.reduce((sum, sample) => sum + sample.tokens[field], 0);
        metrics[field] = { value: tokens / points, low: tokens / (points + uncertainty), high: tokens / (points - uncertainty) };
      }
      if (samples.every(sample => sample.apiReference)) {
        const usd = samples.reduce((sum, sample) => sum + sample.apiReference.usd, 0);
        metrics.apiUSD = { value: usd / points, low: usd / (points + uncertainty), high: usd / (points - uncertainty) };
      }
      const taskDebits = new Map();
      for (const [index, sample] of samples.entries()) {
        if (sample.matchedTask || sample.taskOutcome) {
          const key = sample.matchedTask || index;
          const bound = taskDebits.get(key) || { value: 0, low: 0, high: 0 };
          bound.value += sample.points;
          bound.low += sample.points - sample.uncertainty;
          bound.high += sample.points + sample.uncertainty;
          taskDebits.set(key, bound);
        }
      }
      if (taskDebits.size) {
        metrics.taskSpend = Object.fromEntries(["value", "low", "high"].map(field =>
          [field, median([...taskDebits.values()].map(bound => bound[field]))]));
      }
      const bucket = groups.get(key) || [];
      bucket.push({ ...cycle, metrics, points, samples, workload: samples[0] });
      groups.set(key, bucket);
    }
  }
  return [...groups.values()];
}

function interval(metrics) {
  if (!metrics.length) return null;
  const values = metrics.map(m => m.value);
  return {
    median: median(values),
    low: Math.min(quantile(values, 0.2), median(metrics.map(m => m.low))),
    high: Math.max(quantile(values, 0.8), median(metrics.map(m => m.high))),
  };
}

function estimate(cycles, now) {
  const { model, effort, tier, taskType } = cycles[0].workload;
  const samples = cycles.flatMap(c => c.samples);
  const effective = independent(cycles);
  const metrics = Object.fromEntries(tokenFields.map(field => [
    field, interval(effective.flatMap(c => c.metrics[field] ? [c.metrics[field]] : [])),
  ]));
  const points = effective.reduce((sum, c) => sum + c.points, 0);
  const range = metrics.gross;
  const supported = effective.length >= 3 && points >= 15;
  const confidence = !supported ? "insufficient" : effective.length >= 5 && cycles[0].account && effort && tier
    && (range.high - range.low) / range.median <= 0.5 ? "moderate" : "limited";
  const tasks = new Map();
  const outcomes = new Map();
  for (const sample of samples) {
    if (sample.matchedTask) {
      tasks.set(sample.matchedTask, (tasks.get(sample.matchedTask) || 0) + sample.points);
      if (sample.taskOutcome) outcomes.set(sample.matchedTask, sample.taskOutcome);
    }
  }
  return {
    model, effort, tier, taskType, samples: samples.length, windows: effective.length, percentagePoints: round(points),
    from: Math.min(...samples.map(s => s.from)), through: Math.max(...samples.map(s => s.at)),
    confidence, tokensPerPercent: mapMetrics(metrics),
    fullCapacity: supported ? mapMetrics(metrics, 100) : null,
    apiReference: effective.every(c => c.metrics.apiUSD) ? {
      source: cycles[0].workload.apiReference.source, tariff: cycles[0].workload.apiReference.tariff,
      unpricedNativeDifference: samples.some(s => s.reportedTotalDifference === null) ? null
        : samples.reduce((sum, s) => sum + s.reportedTotalDifference, 0),
      perPercentUSD: interval(effective.map(c => c.metrics.apiUSD)),
    } : null,
    percentPerMillionGrossTokens: { median: round(1e6 / range.median), low: round(1e6 / range.high), high: round(1e6 / range.low) },
    cacheRatio: median(samples.flatMap(sample => sample.cacheRatio === null ? [] : [sample.cacheRatio])),
    medianContextInput: median(samples.flatMap(sample => sample.context === null ? [] : [sample.context])),
    maxObservedDebitLagMs: Math.max(...samples.map(sample => sample.lagMs)),
    totalCounterDifference: samples.some(sample => sample.reportedTotalDifference === null) ? null
      : samples.reduce((sum, sample) => sum + sample.reportedTotalDifference, 0),
    similarTaskSpend: tasks.size >= 3 ? {
      count: tasks.size, percent: { low: quantile([...tasks.values()], 0.2), high: quantile([...tasks.values()], 0.8) },
      basis: "matched completed task debits",
      elapsedMedianMs: median([...outcomes.values()].map(item => item.elapsedMs)),
      userAccepted: [...outcomes.values()].filter(item => item.quality === "accepted").length,
      userQualityRejected: [...outcomes.values()].filter(item => item.quality === "rejected").length,
      reportedReworks: [...outcomes.values()].filter(item => item.rework === true).length,
    } : null,
    workload: workloadBands(cycles[0].workload),
    currentWindowIncluded: cycles.some(cycle => cycle.reset > now),
  };
}

function mapMetrics(metrics, factor = 1) {
  return Object.fromEntries(Object.entries(metrics).map(([field, bounds]) => [field, bounds
    ? Object.fromEntries(Object.entries(bounds).map(([key, v]) => [key, round(v * factor)])) : null]));
}

function independent(cycles) {
  const out = [];
  let end = -Infinity;
  for (const cycle of [...cycles].sort((a, b) => a.reset - b.reset)) {
    if (cycle.reset - cycle.minutes * MINUTE < end) continue;
    out.push(cycle);
    end = cycle.reset;
  }
  return out;
}

// Two-sided Mann–Whitney rank test, normal approximation with tie and continuity corrections.
function mannWhitney(before, recent) {
  const ranks = [...before.map(value => ({ value, before: true })), ...recent.map(value => ({ value, before: false }))]
    .sort((a, b) => a.value - b.value);
  const n = ranks.length;
  const product = before.length * recent.length;
  if (!product) return null;
  let rankSum = 0;
  let ties = 0;
  for (let i = 0; i < n;) {
    let j = i + 1;
    while (j < n && ranks[j].value === ranks[i].value) j++;
    const count = j - i;
    ties += count ** 3 - count;
    rankSum += ranks.slice(i, j).filter(item => item.before).length * (i + j + 1) / 2;
    i = j;
  }
  const u = rankSum - before.length * (before.length + 1) / 2;
  const sigma = Math.sqrt(product / 12 * (n + 1 - ties / (n * (n - 1))));
  if (!sigma) return 1;
  const z = Math.max(0, Math.abs(u - product / 2) - 0.5) / sigma;
  const t = 1 / (1 + 0.2316419 * z);
  return Math.min(1, 2 * Math.exp(-(z ** 2) / 2) / Math.sqrt(2 * Math.PI)
    * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429)))));
}

function trend(cycles, now, days, baselineEnd, metric = "newWork") {
  const recentStart = now - days * DAY;
  const priorEnd = baselineEnd ?? recentStart;
  const priorStart = priorEnd - days * DAY;
  const bounds = { baseline: { from: priorStart, through: priorEnd }, recent: { from: recentStart, through: now } };
  const eligible = independent(cycles.filter(c => c.account && c.reset && c.points >= 10 && c.metrics[metric]
    && c.samples.every(s => s.quality === "comparable")
    && !["debit_without_local_usage", "conflicting_observation", "usage_account_unverified",
      "incomplete_token_breakdown", "unknown_model_or_pool", "counter_baseline_or_reset", "debit_reversed"]
      .some(issue => c.issues[issue])));
  const inCohort = (from, to) => eligible.filter(c => c.reset - c.minutes * MINUTE >= from && c.reset <= to);
  const baseline = inCohort(priorStart, priorEnd);
  const recent = inCohort(recentStart, now);
  const counts = { baseline: baseline.length, recent: recent.length };
  const comparable = { model: cycles[0].workload.model, effort: cycles[0].workload.effort, tier: cycles[0].workload.tier,
    cacheAndOutputBand: "10 percentage points", contextBand: "same power-of-two input bin", taskType: cycles[0].workload.taskType };
  const result = { ...bounds, counts, comparable, metric, status: "insufficient", changePercent: null };
  if (baseline.length < 3 || recent.length < 3) return result;
  const a = baseline.map(c => c.metrics[metric]);
  const b = recent.map(c => c.metrics[metric]);
  const base = interval(a);
  const current = interval(b);
  if (!base.median) return result;
  const change = current.median / base.median - 1;
  return { ...result, status: "observed", changePercent: round(change * 100), baselineEstimate: base,
    recentEstimate: current, p: mannWhitney(a.map(m => m.value), b.map(m => m.value)),
    separates: change < 0 ? current.high < base.low : current.low > base.high };
}

function taskUsageEvidence(rows, tasks) {
  const turns = new Map();
  for (const row of rows) {
    if (!tasks.has(row.quotaTurn) || row.scope === "turn") continue;
    const usage = turns.get(row.quotaTurn) || [];
    usage.push(row);
    turns.set(row.quotaTurn, usage);
  }
  const evidence = new Map();
  for (const [turn, usage] of turns) {
    const task = tasks.get(turn);
    const row = usage[0];
    if (usage.some(item => item.at < task.startedAt || item.at > task.completedAt + 1000
        || item.quotaAccount !== row.quotaAccount || item.quotaTier !== row.quotaTier
        || item.model !== row.model || item.effort !== row.effort)) continue;
    const tokens = usage.map(tokenMetrics);
    if (tokens.some(item => item.gross === null || item.newWork === null)) continue;
    const sum = key => tokens.reduce((total, item) => total + item[key], 0);
    const gross = sum("gross");
    if (gross <= 0) continue;
    const input = sum("input");
    const bands = workloadBands({ ...row, tier: row.quotaTier ?? null, taskType: task.type,
      cacheRatio: input > 0 ? sum("cached") / input : null, outputRatio: sum("output") / gross,
      context: median(tokens.map(item => item.input)) });
    const key = JSON.stringify([row.quotaAccount, row.quotaProfile, bands]);
    const known = evidence.get(key) || [];
    known.push(gross);
    evidence.set(key, known);
  }
  return evidence;
}

function taskUsageRange(group, evidence) {
  // A declared task type keeps completed turns of unrelated purposes apart.
  const { account, scope, workload } = group[0];
  if (!workload.taskType || !account) return null;
  const values = evidence.get(JSON.stringify([account, scope, workloadBands(workload)])) || [];
  if (values.length < 3) return null;
  return { count: values.length, tokens: { low: quantile(values, 0.2), high: quantile(values, 0.8) } };
}

module.exports = { buildCycles, groupedCycles, estimate, trend, mannWhitney, mapMetrics, tokenMetrics, taskUsageRange, taskUsageEvidence };
