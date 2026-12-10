"use strict";

const { sampleFor, summarize: summarizeGeneration } = require("./generation-trend");
const { usagePool, reconcileTokens } = require("./usage-dimensions");
const { usageReference } = require("./quota-api-reference");
const { timeContext } = require("../chat-clock");

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const PERIODS = { "1m": MINUTE, "5m": 5 * MINUTE, "15m": 15 * MINUTE, "1h": HOUR, "6h": 6 * HOUR, "1d": DAY };
const BUCKETS = { "5s": 5000, "15s": 15000, "1m": MINUTE, "5m": 5 * MINUTE, "10m": 10 * MINUTE, "1h": HOUR };
const DEFAULT_BUCKETS = [
  ["5s", MINUTE], ["15s", 5 * MINUTE], ["1m", 15 * MINUTE], ["5m", HOUR], ["10m", 6 * HOUR], ["1h", DAY],
];
const GROUPS = { agent: "agent", client: "client", model: "model", effort: "effort", project: "projectId", session: "sessionId",
  account: "quotaAccount", tier: "quotaTier", turn: "quotaTurn", pool: usagePool };
const FILTERS = ["client", "model", "effort", "project", "session", "account", "profile", "pool", "tier", "turn_id"];
const SORT_METRICS = ["total", "input", "uncached", "cached", "output", "reasoning", "api_reference", "records"];
const windowFormat = "Supply both start and end as local YYYY-MM-DD or ISO 8601 with Z or a UTC offset. Start is inclusive and end is exclusive.";

const BASES = {
  "codex-item-timing": {
    model: "all model output including reasoning / union of attributable active item windows",
    reasoning: "reasoning tokens / reasoning item windows",
    visible: "visible text / message windows",
  },
  "antigravity-native-timing": {
    model: "all model output including reasoning and tool arguments / elapsed request time including TTFT",
    decode: "all model output including reasoning and tool arguments / native streaming phase excluding TTFT",
  },
  "character-visible-stream": { visible: "estimated visible SSE text / time between its first and last visible increments" },
};
const USAGE_BASIS = "Reported total is summed independently of recorded input and output. Cached input is part of input and reasoning is part of output. Cache hit rate uses paired cached and input counters. API reference is priced classified usage only, independent of subscription debit.";
const HISTORY_NOTE = "Null means unavailable. Zero means an observed zero. Empty buckets have no recorded usage. Cumulative totals only include recorded data.";
const SPEED_BASIS = "Only compare rates with the same source, metric and accuracy. Mean = sum of attributable output / sum of the corresponding effective durations; concurrent requests retain their individual durations. Latest and maximum are request averages, not instantaneous rates.";
const iso = value => value == null ? null : new Date(value).toISOString();
const identity = value => typeof value === "string" ? value.trim().toLowerCase() : "";
const sum = (a, b) => b == null ? a : (a ?? 0) + b;
const invalid = error => ({ status: "error", error });

function parseAt(value) {
  if (typeof value !== "string") return NaN;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [year, month, day] = value.split("-").map(Number);
    const date = new Date(year, month - 1, day);
    if (date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day) return date.getTime();
  } else if (/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) {
    if (Number.isFinite(parseAt(value.slice(0, 10)))) return Date.parse(value);
  }
  return NaN;
}

function createWindow(args, now, localDay, retentionDays) {
  const custom = args.start !== undefined || args.end !== undefined;
  const period = custom ? "custom" : args.period ?? "today";
  const weekDay = (new Date(now).getDay() + 6) % 7;
  const start = period === "today" ? localDay(now)
    : period === "yesterday" ? localDay(now, -1)
      : period === "calendar_week" ? localDay(now, -weekDay)
        : period === "rolling_7d" ? now + 1 - 7 * DAY
          : period === "7d" || period === "30d" ? localDay(now, 1 - parseInt(period, 10))
            : Object.hasOwn(PERIODS, period) ? now + 1 - PERIODS[period]
              : period === "custom" ? parseAt(args.start) : NaN;
  const end = period === "yesterday" ? localDay(now)
    : period === "custom" && typeof args.end === "string" ? parseAt(args.end) : now + 1;
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || start > now || (period === "custom" && (!args.start || !args.end))) {
    return { ...invalid("Invalid query range. " + windowFormat), code: "invalid_time_range", requested: {
      period: args.period ?? null, start: args.start ?? null, end: args.end ?? null,
    }, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone };
  }
  const cutoff = localDay(now, 1 - retentionDays);
  const from = Math.max(start, cutoff);
  const to = Math.min(now + 1, end);
  if (to <= from) return invalid("This interval falls outside retained local telemetry.");
  return { from, to, period, cutoff, clipped: from !== start || to !== end,
    requestedFrom: start, requestedTo: end, now, localDay };
}

function matches(row, args) {
  const client = identity(args.client);
  const project = identity(args.project);
  return (!client || client === "all" || client === identity(row.agent) || client === identity(row.client))
    && (!identity(args.model) || identity(args.model) === identity(row.model))
    && (!identity(args.effort) || identity(args.effort) === identity(row.effort))
    && (!identity(args.session) || identity(args.session) === identity(row.sessionId))
    && (!identity(args.turn_id) || identity(args.turn_id) === identity(row.quotaTurn))
    && (!identity(args.account) || identity(args.account) === identity(row.quotaAccount))
    && (!identity(args.profile) || identity(args.profile) === identity(row.quotaProfile))
    && (!identity(args.pool) || identity(args.pool) === identity(usagePool(row)))
    && (!identity(args.tier) || identity(args.tier) === identity(row.quotaTier))
    && (!project || project === identity(row.projectId) || project === identity(row.project));
}

function inWindow(row, { from, to }) {
  return row.at >= from && row.at < to;
}

function coverage(window, first, last, firstMatch, matched) {
  const clock = timeContext(window.now);
  const local = at => clock.format(at)?.local ?? null;
  return {
    period: window.period, from: iso(window.from), toExclusive: iso(window.to),
    timeZone: clock.now.timeZone, utcOffset: clock.now.offset,
    local: { from: local(window.from), toExclusive: local(window.to), requestedFrom: local(window.requestedFrom),
      requestedToExclusive: local(window.requestedTo), earliestMatching: local(firstMatch), latestMatching: local(matched) },
    retentionStarts: iso(window.cutoff), earliestObserved: iso(first), latestObserved: iso(last),
    earliestMatching: iso(firstMatch), latestMatching: iso(matched),
    state: matched == null ? "no_matching_records" : first > window.from ? "starts_after_range_begin" : "records_present",
    requestedFrom: iso(window.requestedFrom), requestedToExclusive: iso(window.requestedTo), clipped: window.clipped,
    coverageDoesNotEstablishContinuity: true,
  };
}

function scan(rows, window, args) {
  let first = null;
  let last = null;
  let latest = null;
  let earliest = null;
  const selected = [];
  for (const row of rows) {
    if (row.at < window.cutoff || row.at > window.now) continue;
    first = Math.min(first ?? row.at, row.at);
    last = Math.max(last ?? row.at, row.at);
    if (!inWindow(row, window) || !matches(row, args)) continue;
    selected.push(row);
    earliest = Math.min(earliest ?? row.at, row.at);
    latest = Math.max(latest ?? row.at, row.at);
  }
  return { selected, coverage: coverage(window, first, last, earliest, latest) };
}

function queryFilters(args) {
  return Object.fromEntries(FILTERS.flatMap(name => !identity(args[name]) ? [] : [[name,
    name === "project" && !/^[a-f0-9]{32}$/i.test(args[name]) ? "user_supplied_label" : args[name]]]));
}

function paginate(rows, args, maximum = 16) {
  const limit = Number.isSafeInteger(args.limit) ? Math.max(1, Math.min(maximum, args.limit)) : Math.min(8, maximum);
  const offset = Number.isSafeInteger(args.offset) ? Math.max(0, args.offset) : 0;
  return { items: rows.slice(offset, offset + limit), total: rows.length,
    nextOffset: offset + limit < rows.length ? offset + limit : null };
}

function buckets(window, requested) {
  const { from, to, localDay } = window;
  let bucket = requested ?? DEFAULT_BUCKETS.find(([, max]) => to - from <= max + 1)?.[0] ?? "1d";
  if (!Object.hasOwn(BUCKETS, bucket) && bucket !== "1d") return null;
  while (bucket !== "1d" && Math.ceil((to - from) / BUCKETS[bucket]) > 32) {
    bucket = Object.keys(BUCKETS)[Object.keys(BUCKETS).indexOf(bucket) + 1] ?? "1d";
  }
  const points = [];
  let cursor = from;
  while (cursor < to) {
    const next = Math.min(to, bucket === "1d" ? localDay(cursor, 1) : cursor + BUCKETS[bucket]);
    points.push({ start: cursor, end: next, total: null, count: 0 });
    cursor = next;
  }
  return { bucket, points };
}

function summarizeUsage(summarize, rows, accuracy) {
  const { tokens, cacheRate, cacheCoverage, sources, requests } = summarize(rows);
  const usageRecordsByScope = {};
  let latest = null;
  for (const row of rows) {
    if (Object.values(row.tokens).every(value => value == null)) continue;
    usageRecordsByScope[row.scope] = (usageRecordsByScope[row.scope] ?? 0) + 1;
    if (!latest || row.at >= latest.at) latest = row;
  }
  const reportedTotalMinusInputAndOutput = [tokens.total, tokens.input, tokens.output].every(value => value != null)
    ? tokens.total - tokens.input - tokens.output : null;
  return { tokens, reportedTotalMinusInputAndOutput, pairedTokenReconciliation: reconcileTokens(rows),
    cacheHitRate: cacheRate, cacheCoverage, usageRecordsByScope,
    requestOutcomesWhereInstrumented: requests,
    sources: sources.map(source => ({ source, accuracy: accuracy[source] ?? null })),
    latestUsage: latest ? usageRow(latest, accuracy) : null };
}

function usageRow(row, accuracy) {
  return { at: iso(row.at), agent: row.agent, client: row.client, model: row.model, effort: row.effort,
    projectId: row.projectId, sessionId: row.sessionId, source: row.source, scope: row.scope,
    accuracy: accuracy[row.source] ?? null, tokens: row.tokens, outcome: row.outcome ?? null };
}

function projectAttribution(usage) {
  const projects = new Map();
  for (const row of usage) {
    if (!row.projectId) continue;
    const old = projects.get(row.sessionId);
    if (old === undefined) projects.set(row.sessionId, { projectId: row.projectId, project: row.project });
    else if (old && old.projectId !== row.projectId) projects.set(row.sessionId, null);
  }
  return projects;
}

function describeSpeed(sample) {
  return sample ? { at: iso(sample.at), tokPerSecond: sample.value, outputTokens: sample.outputTokens,
    durationMs: sample.durationMs, model: sample.model } : null;
}

function createTelemetryQueries({ usage, generation, summarize, live, now, localDay, retentionDays, accuracy }) {
  function windowFor(args) {
    return createWindow(args, now(), localDay, retentionDays);
  }

  function usageQuery(args = {}) {
    const window = windowFor(args);
    if (window.error) return window;
    const { selected: rows, coverage: observed } = scan(usage(), window, args);
    const result = { status: "ok", asOf: iso(window.now), filters: queryFilters(args), coverage: observed, basis: USAGE_BASIS,
      ...summarizeUsage(summarize, rows, accuracy), apiEquivalent: usageReference(rows) };
    if (!args.view || args.view === "summary") return result;
    if (args.view === "requests") {
      const records = rows.slice().sort((a, b) => b.at - a.at || a.id.localeCompare(b.id));
      const page = paginate(records, args, 10);
      return { ...result, ...page, items: page.items.map(row => usageRow(row, accuracy)),
        note: "Rows are provider requests, transcript steps or counter deltas as marked by scope." };
    }
    if (args.view === "groups") {
      const dimensions = Array.isArray(args.group_by) ? [...new Set(args.group_by)] : [args.group_by];
      if (!dimensions.length || dimensions.length > 3 || dimensions.some(dim => !Object.hasOwn(GROUPS, dim))) {
        return invalid("Choose one to three group_by dimensions: " + Object.keys(GROUPS).join(", ") + ".");
      }
      const sortBy = args.sort_by ?? "total";
      if (!SORT_METRICS.includes(sortBy)) return invalid("Unsupported sort_by metric. Use " + SORT_METRICS.join(", ") + ".");
      const groups = new Map();
      for (const row of rows) {
        const by = Object.fromEntries(dimensions.map(dim => [dim, typeof GROUPS[dim] === "function" ? GROUPS[dim](row) : row[GROUPS[dim]] ?? null]));
        const key = JSON.stringify(by);
        if (!groups.has(key)) groups.set(key, { by, rows: [] });
        groups.get(key).rows.push(row);
      }
      const items = [...groups.values()].map(({ by, rows }) => {
        const { tokens, cacheRate } = summarize(rows);
        return { key: dimensions.length === 1 ? by[dimensions[0]] : by, totalTokens: tokens.total, tokens, cacheHitRate: cacheRate,
          usageRecords: rows.filter(row => Object.values(row.tokens).some(Number.isFinite)).length, apiEquivalent: usageReference(rows) };
      });
      const orderValue = row => sortBy === "records" ? row.usageRecords : sortBy === "api_reference"
        ? row.apiEquivalent?.usd : row.tokens[sortBy];
      items.sort((a, b) => (orderValue(b) ?? -1) - (orderValue(a) ?? -1)
        || JSON.stringify(a.key).localeCompare(JSON.stringify(b.key)));
      return { ...result, groupBy: args.group_by, sortBy, ...paginate(items, args) };
    }
    if (args.view !== "trend" || (args.mode && args.mode !== "interval" && args.mode !== "cumulative")) {
      return invalid("Choose trend, groups or requests, and interval or cumulative mode for a trend.");
    }
    const series = buckets(window, args.bucket);
    if (!series) return invalid("Unsupported bucket size.");
    for (const row of rows) {
      if (row.tokens.total == null) continue;
      const point = series.points.find(point => point.end > row.at);
      if (point) {
        point.total = sum(point.total, row.tokens.total);
        point.count++;
      }
    }
    let cumulative = null;
    return { ...result, bucket: series.bucket, mode: args.mode ?? "interval", note: HISTORY_NOTE,
      points: series.points.map(({ start, end, total, count }) => {
        cumulative = sum(cumulative, total);
        return { from: iso(start), toExclusive: iso(end), tokens: args.mode === "cumulative" ? cumulative : total, observedRecords: count };
      }) };
  }

  function generationQuery(args = {}, snapshot = live()) {
    const window = windowFor(args);
    if (window.error) return window;
    const metric = args.metric ?? "any";
    if (!["any", "model", "decode", "visible", "reasoning"].includes(metric)
        || (args.group_by && !["model", "effort", "model_effort"].includes(args.group_by))
        || (args.view && args.view !== "requests")) return invalid("Unsupported generation metric, grouping or view.");
    const projects = args.project ? projectAttribution(usage()) : null;
    const rows = projects ? Array.from(generation(), row => row.projectId ? row : { ...row, ...projects.get(row.sessionId) }) : generation();
    const { selected, coverage: observed } = scan(rows, window, args);
    const timing = new Map();
    const groups = new Map();
    const requests = [];
    const dimensionsFor = row => ({
      ...(args.group_by === "model" || args.group_by === "model_effort" ? { model: row.model ?? null } : {}),
      ...(args.group_by === "effort" || args.group_by === "model_effort" ? { effort: row.effort ?? null } : {}),
    });
    for (const row of selected) {
      const dimensions = { agent: row.agent, source: row.source, ...dimensionsFor(row) };
      if (row.ttftMs != null && args.view !== "requests") {
        const scope = row.agent === "codex" ? "turn" : "request";
        const key = JSON.stringify([dimensions, scope]);
        if (!timing.has(key)) timing.set(key, { ...dimensions, scope, count: 0, sum: 0, latestAt: 0, latestMs: null });
        const stats = timing.get(key);
        stats.count++;
        stats.sum += row.ttftMs;
        if (row.at >= stats.latestAt) {
          stats.latestAt = row.at;
          stats.latestMs = row.ttftMs;
        }
      }
      for (const type of Object.keys(row.metrics)) {
        if (metric !== "any" && type !== metric) continue;
        const sample = sampleFor(row, type);
        const identity = { ...dimensions, metric: type, accuracy: sample.accuracy };
        const basis = BASES[row.source]?.[type] ?? null;
        if (args.view === "requests") {
          requests.push({ ...identity, ...describeSpeed(sample), atMs: row.at, id: row.id, client: row.client,
            effort: row.effort ?? null, sessionId: row.sessionId, basis,
            ttftMs: row.agent === "codex" ? null : row.ttftMs });
          continue;
        }
        const key = JSON.stringify(identity);
        if (!groups.has(key)) groups.set(key, { identity: { ...identity, basis }, samples: [] });
        groups.get(key).samples.push(sample);
      }
    }
    const result = { status: "ok", asOf: iso(window.now), filters: queryFilters(args), coverage: observed, basis: SPEED_BASIS };
    if (args.view === "requests") {
      const page = paginate(requests.sort((a, b) => b.atMs - a.atMs || a.id.localeCompare(b.id) || a.metric.localeCompare(b.metric)), args, 10);
      return { ...result, ...page, items: page.items.map(({ atMs, ...row }) => row) };
    }
    const speeds = [...groups.values()].map(({ identity, samples }) => {
      const stats = summarizeGeneration(samples.sort((a, b) => a.at - b.at));
      return { ...identity, count: stats.count, averageTokPerSecond: stats.value, outputTokens: stats.tokens,
        durationMs: stats.durationMs, latest: describeSpeed(stats.latest), highest: describeSpeed(stats.highest) };
    }).sort((a, b) => b.count - a.count || b.latest.at.localeCompare(a.latest.at));
    const ttft = [...timing.values()].sort((a, b) => b.count - a.count || b.latestAt - a.latestAt)
      .map(({ sum, count, latestAt, ...row }) => ({ ...row, count, averageMs: sum / count, latestAt: iso(latestAt), accuracy: "measured" }));
    return { ...result, completed: paginate(speeds, args, 10), ttft: paginate(ttft, args, 10),
      ...(args.include_live !== false ? { live: liveMetrics(args, snapshot, projects) } : {}) };
  }

  function liveMetrics(args, snapshot, projects = null) {
    const matchingItems = snapshot.items.filter(item => matches({ ...item, projectId: item.projectId ?? projects?.get(item.sessionId)?.projectId,
      project: item.project ?? projects?.get(item.sessionId)?.project }, args));
    const active = matchingItems.filter(item => item.active || item.generationPhase === "generating");
    const rates = active.filter(item => item.rate && item.active)
      .map(item => ({ client: item.client, model: item.model, at: iso(item.rate.sampledAt),
        tokPerSecond: item.rate.value, scope: item.rate.scope, source: item.rate.source, accuracy: "estimated_tokens" }))
      .slice(0, 6);
    const estimated = Object.entries(snapshot.generationPoints).flatMap(([agent, values]) =>
      values.filter(point => point.inFlight && (args.metric == null || args.metric === "any" || args.metric === point.type)
        && matches({ ...projects?.get(point.sessionId), ...matchingItems.find(item => item.sessionId === point.sessionId),
          ...point, agent }, args)).map(point => ({
        agent, model: point.model, effort: point.effort, metric: point.type, at: iso(point.at), tokPerSecond: point.value,
        accuracy: "in_flight_estimate", source: "recent matched generation samples", referenceCount: point.referenceCount,
      }))).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 6);
    return { at: iso(snapshot.at), currentActiveSessions: active.length,
      observedSse: args.metric == null || ["any", "visible"].includes(args.metric) ? rates : [],
      generatingEstimates: estimated,
      activity: active.slice(0, 10)
        .map(item => ({ sessionId: item.sessionId, agent: item.agent, client: item.client, model: item.model, phase: item.generationPhase ?? null })) };
  }

  function summary(args = {}, snapshot = live()) {
    const usage = usageQuery(args);
    if (usage.error) return usage;
    const metrics = generationQuery({ ...args, view: undefined, limit: 6 }, snapshot);
    return { ...usage, generation: metrics.error ? metrics : {
      coverage: metrics.coverage, basis: metrics.basis, completed: metrics.completed, ttft: metrics.ttft, live: metrics.live,
    } };
  }

  function projectNames(ids) {
    const accepted = new Set(ids.filter(Boolean));
    const projects = new Map();
    for (const row of usage()) {
      if (row.project && accepted.has(row.projectId)) projects.set(row.projectId, row.project);
    }
    return Object.fromEntries(projects);
  }

  return { usage: usageQuery, generation: generationQuery, summary, projectNames };
}

module.exports = { createTelemetryQueries, matches, createWindow, parseAt, queryFilters, GROUPS, SORT_METRICS };
