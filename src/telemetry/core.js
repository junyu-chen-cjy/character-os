"use strict";

const { createHash } = require("node:crypto");
const path = require("node:path");
const { createGenerationHistory } = require("./generation");
const { matchesGenerationScope } = require("./generation-trend");
const { createTelemetryQueries } = require("./query");

const HISTORY_DAYS = 30;
const MAX_RECORDS = 100_000;
const MAX_SESSIONS = 512;
const ACTIVE_MS = 15 * 60_000;
const RECENT_STEP_ACTIVE_MS = 2 * 60_000;
const INPUTS = ["input", "cached", "uncached", "output", "reasoning", "total"];
const SOURCES = Object.freeze({
  "codex-rollout": "official",
  "codex-turn-event": "measured",
  "antigravity-transcript": "official",
  "character-api": "official",
  "character-stream": "measured",
  "codex-message-timing": "estimated",
  "character-visible-stream": "estimated",
});

function count(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function tokenCounts({ input, cached, output, reasoning, total } = {}) {
  input = count(input);
  cached = count(cached);
  output = count(output);
  reasoning = count(reasoning);
  total = count(total);
  if (input !== null && cached !== null && cached > input) cached = null;
  if (output !== null && reasoning !== null && reasoning > output) reasoning = null;
  return { input, cached, uncached: input !== null && cached !== null ? input - cached : null, output, reasoning, total };
}

function stamp(value) {
  return typeof value === "string" ? count(Date.parse(value)) : count(value);
}

function fingerprint(...parts) {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 32);
}

function label(value) {
  return typeof value === "string" ? value.replace(/[\p{C}]/gu, "").trim().slice(0, 100) || null : null;
}

function projectFromPath(cwd) {
  if (typeof cwd !== "string" || !cwd.trim()) return {};
  const canonical = cwd.replaceAll("\\", "/").replace(/\/+$/, "") || "/";
  return { project: label(path.posix.basename(canonical)) || "/", projectId: fingerprint(canonical) };
}

function localDay(now, offset = 0) {
  const date = new Date(now);
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() + offset);
  return date.getTime();
}

function sourceMetric(value, source, sampledAt, scope, accuracy = SOURCES[source]) {
  return value == null ? null : { value, source, sampledAt, scope, accuracy };
}

function normalizeRecord(data) {
  if (!data || !/^[a-f0-9]{32}$/.test(data.id) || !/^[a-f0-9]{32}$/.test(data.sessionId)
      || !SOURCES[data.source] || !["codex", "antigravity", "character"].includes(data.agent)) return null;
  const at = stamp(data.at);
  if (at === null) return null;
  const tokens = tokenCounts(data.tokens);
  tokens.uncached ??= count(data.tokens?.uncached);
  return {
    id: data.id,
    sessionId: data.sessionId,
    agent: data.agent,
    client: label(data.client) || data.agent,
    model: label(data.model),
    effort: label(data.effort),
    project: label(data.project),
    projectId: /^[a-f0-9]{32}$/.test(data.projectId) ? data.projectId : null,
    source: data.source,
    scope: ["request", "counter-delta", "step", "turn"].includes(data.scope) ? data.scope : "request",
    ...(["start", "completed", "interrupted"].includes(data.turnBoundary) ? { turnBoundary: data.turnBoundary } : {}),
    at,
    tokens,
    startedAt: stamp(data.startedAt),
    endedAt: stamp(data.endedAt),
    firstOutputAt: stamp(data.firstOutputAt),
    ttftMs: count(data.ttftMs),
    outcome: ["completed", "failed", "cancelled"].includes(data.outcome) ? data.outcome : null,
    retry: data.retry === true,
    ...quotaDimensions(data),
  };
}

function quotaDimensions(row) {
  const dimensions = {};
  for (const key of ["quotaAccount", "quotaProfile", "quotaTurn"]) {
    if (typeof row[key] === "string" && /^[a-f0-9]{32}$/.test(row[key])) dimensions[key] = row[key];
  }
  if (["standard", "fast", "other"].includes(row.quotaTier)) dimensions.quotaTier = row.quotaTier;
  if (["delta", "last", "reset"].includes(row.quotaCounter)) dimensions.quotaCounter = row.quotaCounter;
  if (row.quotaNonSubscription === true) dimensions.quotaNonSubscription = true;
  return dimensions;
}

function summarize(records) {
  const tokens = Object.fromEntries(INPUTS.map(key => [key, null]));
  let matchedInput = 0;
  let matchedCached = 0;
  let matchedRequests = 0;
  let latest = null;
  const sources = new Set();
  const requests = { completed: null, failed: null, cancelled: null, retries: null };
  for (const row of records) {
    latest = Math.max(latest ?? 0, row.at);
    if (INPUTS.some(key => row.tokens[key] !== null)) sources.add(row.source);
    for (const key of INPUTS) {
      if (row.tokens[key] !== null) tokens[key] = (tokens[key] ?? 0) + row.tokens[key];
    }
    if (row.tokens.input !== null && row.tokens.cached !== null) {
      matchedInput += row.tokens.input;
      matchedCached += row.tokens.cached;
      matchedRequests++;
    }
    if (row.outcome && row.scope === "request") {
      for (const key of ["completed", "failed", "cancelled"]) requests[key] ??= 0;
      requests.retries ??= 0;
      requests[row.outcome]++;
      if (row.retry) requests.retries++;
    }
  }
  return { tokens, cacheRate: matchedInput > 0 ? matchedCached / matchedInput : null,
    cacheCoverage: { pairedInputTokens: matchedRequests ? matchedInput : null,
      pairedCachedInputTokens: matchedRequests ? matchedCached : null, pairedUsageRecords: matchedRequests },
    sampledAt: latest,
    sources: [...sources], requests };
}

function createTelemetry({ now = Date.now, onRecord = () => {}, onChange = null } = {}) {
  const records = new Map();
  const sessions = new Map();
  const latest = new Map();
  const historyCache = new Map();
  const listeners = new Set();
  const generation = createGenerationHistory({ now, cutoff: () => localDay(now(), -HISTORY_DAYS + 1),
    onRecord, onChange: notifyChange });
  if (typeof onChange === "function") listeners.add(onChange);
  let version = 0;
  let usageVersion = 0;
  let dedupedCache = { version: -1, rows: [] };

  function sameCodexTokens(a, b) {
    return Boolean(a && b && a.total !== null && a.total === b.total
      && a.input === b.input && a.cached === b.cached && a.output === b.output);
  }

  function activeRecords() {
    if (dedupedCache.version === usageVersion) return dedupedCache.rows;
    const ordered = [...records.values()].sort((a, b) => a.at - b.at
      || Number(a.scope === "counter-delta") - Number(b.scope === "counter-delta"));
    const lastReqBySession = new Map();
    const kept = [];
    for (const row of ordered) {
      if (row.agent === "codex" && row.source === "codex-rollout") {
        if (row.scope === "request") {
          lastReqBySession.set(row.sessionId, { row, matched: false });
        } else if (row.scope === "counter-delta") {
          const tokens = row.tokens;
          if (tokens.input === 0 && tokens.output === 0 && tokens.total > 0) continue;
          const previous = lastReqBySession.get(row.sessionId);
          if (previous && !previous.matched && row.at >= previous.row.at
              && row.at <= previous.row.at + 300_000 && sameCodexTokens(tokens, previous.row.tokens)) {
            previous.matched = true;
            continue;
          }
        }
      }
      kept.push(row);
    }
    dedupedCache = { version: usageVersion, rows: kept };
    return kept;
  }

  function notifyChange(kind) {
    version += 1;
    const event = { version, kind, at: now() };
    for (const listener of listeners) {
      try { listener(event); } catch {}
    }
  }

  function subscribe(listener) {
    if (typeof listener !== "function") return () => {};
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  function setRecord(data, { restore = false } = {}) {
    if (data?.kind === "generation") return generation.record(data, restore);
    const row = normalizeRecord(data);
    if (!row || row.at < localDay(now(), -HISTORY_DAYS + 1) || row.at > now() + 60_000) return false;
    const existing = records.get(row.id);
    if (existing) {
      // The same native record may be present in two clients' mirrored files.
      // Enrich its dimensions and counters without adding a second spend row.
      for (const field of ["model", "effort", "project", "projectId"]) row[field] ??= existing[field];
      if (row.agent === "antigravity") {
        const precedence = ["antigravity-cli", "antigravity-ide", "antigravity-desktop"];
        if (precedence.indexOf(existing.client) > precedence.indexOf(row.client)) row.client = existing.client;
      }
      for (const field of INPUTS) row.tokens[field] ??= existing.tokens[field];
      Object.assign(row, { ...quotaDimensions(existing), ...quotaDimensions(row) });
      if (JSON.stringify(existing) === JSON.stringify(row)) return false;
    }
    records.set(row.id, row);
    usageVersion++;
    if (INPUTS.some(key => row.tokens[key] !== null) && row.at >= (latest.get(row.agent)?.at ?? 0)) {
      latest.set(row.agent, row);
    }
    historyCache.clear();
    if (!restore) {
      onRecord(row);
      notifyChange("record");
    }
    if (records.size > MAX_RECORDS + 1_000) prune();
    return true;
  }

  function annotateQuotaUsage(id, dimensions) {
    const row = records.get(id);
    if (!row) return;
    const update = { ...row, ...quotaDimensions(dimensions) };
    if (JSON.stringify(update) === JSON.stringify(row)) return;
    records.set(id, update);
    usageVersion++;
    onRecord(update);
  }

  function prune() {
    generation.prune();
    const cutoff = localDay(now(), -HISTORY_DAYS + 1);
    let changed = false;
    for (const [id, row] of records) {
      if (row.at >= cutoff) continue;
      records.delete(id);
      changed = true;
    }
    if (records.size > MAX_RECORDS) {
      const oldest = [...records.values()].sort((a, b) => a.at - b.at).slice(0, records.size - MAX_RECORDS);
      for (const row of oldest) records.delete(row.id);
      changed = true;
    }
    if (changed) {
      usageVersion++;
      historyCache.clear();
    }
  }

  function session(meta, at, fields = {}) {
    if (!meta?.sessionId || !Number.isFinite(at) || at < now() - ACTIVE_MS || at > now() + 60_000) return null;
    let current = sessions.get(meta.sessionId);
    if (!current) {
      current = { ...meta, at, active: false, recentActiveUntil: 0, buckets: new Map(), firstOutputAt: null,
        lastOutputAt: null, estimatedTokens: 0, streamSource: null };
      sessions.set(meta.sessionId, current);
      if (sessions.size > MAX_SESSIONS) sessions.delete(sessions.keys().next().value);
    }
    if (at >= current.at) {
      for (const key of ["client", "model", "effort", "project", "projectId"]) {
        if (meta[key] != null) current[key] = meta[key];
      }
      if (fields.resetStream) {
        current.firstOutputAt = null;
        current.lastOutputAt = null;
        current.estimatedTokens = 0;
        current.ttft = null;
        current.completedAverage = null;
      }
      if (fields.active !== undefined) current.active = fields.active;
      if (Number.isFinite(fields.recentActiveUntil)) current.recentActiveUntil = fields.recentActiveUntil;
      if (fields.generationPhase !== undefined) {
        current.generationPhaseAt = at;
        current.generationActivity = fields.generationActivity && {
          ...fields.generationActivity, agent: meta.agent, sessionId: meta.sessionId, model: meta.model, effort: meta.effort,
        };
      }
      for (const key of ["usage", "context", "ttft", "completedAverage", "generationPhase"]) {
        if (fields[key] !== undefined) current[key] = fields[key];
      }
      current.at = at;
      if (!fields.silent) notifyChange("session");
    }
    return current;
  }

  function visible(meta, at, estimatedTokens, source) {
    if (!(estimatedTokens > 0)) return;
    const current = session(meta, at, { silent: true });
    if (!current) return;
    current.streamSource = source;
    current.firstOutputAt ??= at;
    current.lastOutputAt = at;
    current.estimatedTokens += estimatedTokens;
    const second = Math.floor(at / 1000);
    current.buckets.set(second, (current.buckets.get(second) ?? 0) + estimatedTokens);
    for (const key of current.buckets.keys()) {
      if (key < second - 64) current.buckets.delete(key);
    }
    notifyChange("visible");
  }

  function live() {
    const at = now();
    const end = Math.floor(at / 1000);
    // Cover [end - 59, end] so the active streaming second appears immediately
    // on the live curve instead of waiting a full second after completion.
    const series = Array.from({ length: 60 }, (_, index) => ({ at: (end - 59 + index) * 1000, value: null }));
    const items = [];
    const activities = [];
    for (const [id, item] of sessions) {
      if (item.at < at - ACTIVE_MS) {
        sessions.delete(id);
        continue;
      }
      const isActive = Boolean(item.active || (item.recentActiveUntil > at));
      if (item.generationActivity) activities.push(item.generationActivity);
      let recentCompleted = 0;
      let currentSecTokens = 0;
      for (const [second, value] of item.buckets) {
        const point = series[second - (end - 59)];
        if (point) point.value = (point.value ?? 0) + value;
        if (second >= end - 3 && second < end) recentCompleted += value;
        else if (second === end) currentSecTokens += value;
      }
      let liveRate = null;
      if (item.active) {
        if (recentCompleted > 0) {
          liveRate = recentCompleted / 3;
        } else if (currentSecTokens > 0 && item.firstOutputAt != null) {
          const elapsedSec = Math.max(0.25, Math.min(1, (at - item.firstOutputAt) / 1000));
          liveRate = currentSecTokens / elapsedSec;
        }
      }
      const duration = item.firstOutputAt != null && item.lastOutputAt != null
        ? (item.lastOutputAt - item.firstOutputAt) / 1000 : 0;
      items.push({
        sessionId: item.sessionId, agent: item.agent, client: item.client, project: item.project ?? null, projectId: item.projectId ?? null,
        model: item.model ?? null, effort: item.effort ?? null, at: item.at, active: isActive,
        usage: item.usage ?? null, context: item.context ?? null, ttft: item.ttft ?? null,
        generationPhase: item.generationPhase && (item.generationPhase === "idle" || at - item.generationPhaseAt < 30_000)
          ? item.generationPhase : null,
        rate: sourceMetric(liveRate, item.streamSource, item.lastOutputAt, "visible-3s"),
        averageRate: sourceMetric(duration > 0 ? item.estimatedTokens / duration : null,
          item.streamSource, item.lastOutputAt, "visible-first-to-last") ?? item.completedAverage ?? null,
      });
    }
    for (const row of latest.values()) {
      if (row.at < localDay(at, -HISTORY_DAYS + 1) || items.some(item => item.agent === row.agent && item.usage)) continue;
      const usage = sourceMetric(row.tokens, row.source, row.at, row.scope);
      const match = items.find(item => item.sessionId === row.sessionId);
      if (match) match.usage = usage;
      else items.push({ sessionId: row.sessionId, agent: row.agent, client: row.client, project: row.project,
        model: row.model, effort: row.effort, at: row.at, active: false, usage });
    }
    const rates = items.flatMap(item => item.rate ? [item.rate.value] : []);
    const generationPoints = generation.snapshot(at, activities);
    for (const agent of Object.keys(generationPoints)) {
      const lastPoint = generationPoints[agent].reduce((latest, point) => !latest || point.at > latest.at ? point : latest, null);
      if (lastPoint && !items.some(item => item.sessionId === lastPoint.sessionId)) {
        items.push({ sessionId: lastPoint.sessionId, agent, client: lastPoint.client, model: lastPoint.model, at: lastPoint.at, active: false });
      }
    }
    for (const item of items) {
      item.generation = generation.summary(item.sessionId);
      item.ttft ??= item.generation?.ttft ?? null;
    }
    return {
      at, version, series, generationPoints, items: items.sort((a, b) => Number(b.active) - Number(a.active) || b.at - a.at),
      active: items.filter(item => item.active).length,
      rate: rates.length ? rates.reduce((a, b) => a + b, 0) : null,
    };
  }

  function throughput(query, snapshot = live()) {
    const report = generation.trend(query, snapshot);
    if (report.mode !== "live" || !report.cards.character) return report;
    const series = snapshot.series.map(point => ({ at: point.at, value: null }));
    const firstSecond = series[0].at / 1000;
    const rates = [];
    for (const item of snapshot.items) {
      if (item.agent !== "character" || !matchesGenerationScope(item, report)) continue;
      if (item.active && item.rate) rates.push(item.rate.value);
      for (const [second, value] of sessions.get(item.sessionId)?.buckets || []) {
        const point = series[second - firstSecond];
        if (point) point.value = (point.value ?? 0) + value;
      }
    }
    report.cards.character.stream = { series, rate: rates.length ? rates.reduce((sum, value) => sum + value, 0) : null };
    return report;
  }

  function history(days = 1, filters = {}) {
    if (![1, 7, 30].includes(days)) days = 1;
    const dimensions = ["client", "model", "effort", "projectId", "sessionId", "id"];
    const selected = dimensions.map(key => label(filters?.[key]));
    const cacheKey = JSON.stringify([localDay(now()), days, selected]);
    if (historyCache.has(cacheKey)) return historyCache.get(cacheKey);
    const starts = Array.from({ length: days + 1 }, (_, i) => localDay(now(), i - days + 1));
    const buckets = starts.slice(0, -1).map(() => []);
    const rows = [];
    const hours = days === 1 ? Array.from(
      { length: (starts[1] - starts[0]) / 3_600_000 },
      (_, i) => ({ at: starts[0] + i * 3_600_000, value: null }),
    ) : null;
    const options = { client: new Map(), model: new Map(), effort: new Map(), projectId: new Map() };
    const byAgentRows = new Map();
    for (const row of activeRecords()) {
      if (row.at < starts[0] || row.at >= starts[days]) continue;
      for (const key of Object.keys(options)) {
        if (row[key]) options[key].set(row[key], key === "projectId" ? row.project : row[key]);
      }
      if (!dimensions.every((key, i) => !selected[i] || row[key] === selected[i])) continue;
      rows.push(row);
      if (row.agent) {
        let bucket = byAgentRows.get(row.agent);
        if (!bucket) { bucket = []; byAgentRows.set(row.agent, bucket); }
        bucket.push(row);
      }
      if (hours && row.tokens.total !== null) {
        const point = hours[Math.floor((row.at - starts[0]) / 3_600_000)];
        if (point) point.value = (point.value ?? 0) + row.tokens.total;
      }
      buckets[starts.findLastIndex(start => row.at >= start)].push(row);
    }
    const byAgent = {};
    for (const [agentKey, agentEntries] of byAgentRows.entries()) {
      const agentSummary = summarize(agentEntries);
      byAgent[agentKey] = {
        total: agentSummary.tokens.total,
        tokens: agentSummary.tokens,
        requests: agentEntries.filter(r => INPUTS.some(k => r.tokens[k] !== null)).length,
      };
    }
    const result = { ...summarize(rows), hours, byAgent,
      options: Object.fromEntries(Object.entries(options).map(([key, values]) => [key, [...values]])),
      daily: buckets.map((entries, index) => ({ at: starts[index], ...summarize(entries) })) };
    if (historyCache.size >= 12) historyCache.delete(historyCache.keys().next().value);
    historyCache.set(cacheKey, result);
    return result;
  }

  function consumption(range = "1h", filters = {}) {
    const rolling = {
      "1m": [5_000, 12], "5m": [15_000, 20], "1h": [60_000, 60],
      "6h": [600_000, 36], "1d": [3_600_000, 24],
    };
    const activeRange = Object.hasOwn(rolling, range) || range === "7d" || range === "30d" ? range : "1h";
    const currentNow = now();
    const dimensions = ["client", "model", "effort", "projectId", "sessionId", "id"];
    const selected = dimensions.map(key => label(filters?.[key]));

    let starts;
    let bucketMs = 86_400_000;
    if (Object.hasOwn(rolling, activeRange)) {
      const [size, count] = rolling[activeRange];
      bucketMs = size;
      const endBucket = Math.floor(currentNow / bucketMs) * bucketMs + bucketMs;
      starts = Array.from({ length: count + 1 }, (_, i) => endBucket - (count - i) * bucketMs);
    } else {
      const days = activeRange === "30d" ? 30 : 7;
      starts = Array.from({ length: days + 1 }, (_, i) => localDay(currentNow, i - days + 1));
    }

    const startAt = starts[0];
    const endAt = starts[starts.length - 1];
    const effectiveEndAt = Math.max(startAt, Math.min(currentNow, endAt));
    // Actual elapsed statistical duration in minutes: total tokens in range / elapsed minutes.
    const elapsedMinutes = Math.max(1 / 60, (effectiveEndAt - startAt) / 60_000);
    const hasOpenBucket = currentNow < endAt;
    const bucketRows = Array.from({ length: starts.length - 1 }, () => []);
    const options = { client: new Map(), model: new Map(), effort: new Map(), projectId: new Map(), sessionId: new Map() };
    const matchedRows = [];
    let latestRequest = null;
    let globalEarliestAt = null;
    let earliestMatchedAt = null;

    for (const row of activeRecords()) {
      if (INPUTS.some(k => row.tokens[k] !== null)) {
        if (globalEarliestAt === null || row.at < globalEarliestAt) globalEarliestAt = row.at;
      }
      if (row.at < startAt || row.at >= endAt) continue;
      for (const key of ["client", "model", "effort", "projectId"]) {
        if (row[key]) options[key].set(row[key], key === "projectId" ? row.project : row[key]);
      }
      if (row.sessionId) {
        const prev = options.sessionId.get(row.sessionId);
        const sessionLabel = [row.client, row.model, row.project, `#${row.sessionId.slice(0, 6)}`].filter(Boolean).join(" · ");
        if (!prev || row.at > prev.at) options.sessionId.set(row.sessionId, { at: row.at, label: sessionLabel });
      }
      if (!dimensions.every((key, i) => !selected[i] || row[key] === selected[i])) continue;
      matchedRows.push(row);
      if (INPUTS.some(k => row.tokens[k] !== null)) {
        if (earliestMatchedAt === null || row.at < earliestMatchedAt) earliestMatchedAt = row.at;
        if (!latestRequest || row.at >= latestRequest.at) latestRequest = row;
      }
      const idx = starts.findLastIndex(start => row.at >= start);
      if (idx >= 0 && idx < bucketRows.length) bucketRows[idx].push(row);
    }

    const summary = summarize(matchedRows);
    let runningTotal = 0;
    let runningRequests = 0;
    let hasSeenTokenValue = false;
    const runningClients = new Map();
    const runningParts = { input: null, uncached: null, cached: null, output: null, reasoning: null };
    const addPart = (key, val) => {
      if (val == null) return;
      runningParts[key] = (runningParts[key] ?? 0) + val;
    };
    const points = bucketRows.map((entries, index) => {
      const bucketStart = starts[index];
      const bucketEnd = starts[index + 1];
      const isFuture = bucketStart > currentNow;
      const isCurrent = bucketStart <= currentNow && currentNow < bucketEnd;
      const stats = summarize(entries);
      const tokenRecords = entries.filter(r => INPUTS.some(k => r.tokens[k] !== null));
      const clients = new Map();
      for (const row of tokenRecords) {
        if (row.tokens.total === null) continue;
        clients.set(row.client, (clients.get(row.client) ?? 0) + row.tokens.total);
        runningClients.set(row.client, (runningClients.get(row.client) ?? 0) + row.tokens.total);
      }
      const hasData = tokenRecords.length > 0 && stats.tokens.total !== null;
      if (hasData) {
        runningTotal += stats.tokens.total;
        runningRequests += tokenRecords.length;
        hasSeenTokenValue = true;
        for (const key of Object.keys(runningParts)) addPart(key, stats.tokens[key]);
      }
      const cumulativeReady = !isFuture && hasSeenTokenValue;
      return {
        at: bucketStart,
        endAt: bucketEnd,
        isFuture,
        isCurrent,
        hasData,
        requests: tokenRecords.length,
        value: hasData ? stats.tokens.total : null,
        cumulative: cumulativeReady ? runningTotal : null,
        cumulativeRequests: isFuture ? 0 : runningRequests,
        cumulativeTokens: cumulativeReady ? { ...runningParts, total: runningTotal } : null,
        clients: [...clients],
        cumulativeClients: cumulativeReady ? [...runningClients] : [],
        tokens: stats.tokens,
      };
    });

    const tokenRecordCount = matchedRows.filter(r => INPUTS.some(k => r.tokens[k] !== null)).length;
    // Range average token consumption rate (tok/min) = total recorded tokens in range / actual elapsed minutes.
    // Explicitly distinct from live visible streaming tok/s and single-generation average output tok/s.
    const perMinuteRate = summary.tokens.total !== null && elapsedMinutes > 0
      ? summary.tokens.total / elapsedMinutes
      : null;
    const partialCoverage = Boolean(globalEarliestAt !== null && globalEarliestAt > startAt + bucketMs);

    const sessionOptions = [...options.sessionId.entries()]
      .sort((a, b) => b[1].at - a[1].at)
      .slice(0, 40)
      .map(([id, meta]) => [id, meta.label]);

    return {
      range: activeRange,
      startAt,
      endAt,
      effectiveEndAt,
      bucketMs,
      elapsedMinutes,
      hasOpenBucket,
      partialCoverage,
      globalEarliestAt,
      earliestMatchedAt,
      ...summary,
      hasData: tokenRecordCount > 0,
      recordCount: tokenRecordCount,
      perMinuteRate,
      latestRequest: latestRequest ? {
        id: latestRequest.id,
        sessionId: latestRequest.sessionId,
        agent: latestRequest.agent,
        client: latestRequest.client,
        model: latestRequest.model,
        effort: latestRequest.effort,
        project: latestRequest.project,
        at: latestRequest.at,
        source: latestRequest.source,
        scope: latestRequest.scope,
        tokens: latestRequest.tokens,
      } : null,
      points,
      options: {
        client: [...options.client],
        model: [...options.model],
        effort: [...options.effort],
        projectId: [...options.projectId],
        sessionId: sessionOptions,
      },
    };
  }

  const query = createTelemetryQueries({
    usage: activeRecords, generation: generation.records, summarize, live, now, localDay, retentionDays: HISTORY_DAYS, accuracy: SOURCES,
  });
  return { record: setRecord, annotateQuotaUsage, quotaUsage: activeRecords, summarizeUsage: summarize, usageVersion: () => usageVersion,
    session, visible, live, throughput, history, consumption, query, prune, subscribe, version: () => version };
}

// A lightweight text-size estimate, applied only to observable streaming text.
function estimateVisibleTokens(text) {
  let latin = 0;
  let wide = 0;
  for (const char of text) {
    if (char.codePointAt(0) < 0x2e80) latin++;
    else wide++;
  }
  return latin / 4 + wide;
}

module.exports = {
  HISTORY_DAYS, MAX_RECORDS, ACTIVE_MS, RECENT_STEP_ACTIVE_MS, INPUTS, SOURCES, createTelemetry, tokenCounts,
  count, stamp, fingerprint, label, localDay, projectFromPath, sourceMetric, estimateVisibleTokens,
};
