"use strict";

const { createHash } = require("node:crypto");
const path = require("node:path");

const HISTORY_DAYS = 30;
const MAX_RECORDS = 100_000;
const MAX_SESSIONS = 512;
const ACTIVE_MS = 15 * 60_000;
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
    at,
    tokens,
    startedAt: stamp(data.startedAt),
    endedAt: stamp(data.endedAt),
    firstOutputAt: stamp(data.firstOutputAt),
    ttftMs: count(data.ttftMs),
    outcome: ["completed", "failed", "cancelled"].includes(data.outcome) ? data.outcome : null,
    retry: data.retry === true,
  };
}

function summarize(records) {
  const tokens = Object.fromEntries(INPUTS.map(key => [key, null]));
  let matchedInput = 0;
  let matchedCached = 0;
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
    }
    if (row.outcome && row.scope === "request") {
      for (const key of ["completed", "failed", "cancelled"]) requests[key] ??= 0;
      requests.retries ??= 0;
      requests[row.outcome]++;
      if (row.retry) requests.retries++;
    }
  }
  return { tokens, cacheRate: matchedInput > 0 ? matchedCached / matchedInput : null, sampledAt: latest,
    sources: [...sources], requests };
}

function createTelemetry({ now = Date.now, onRecord = () => {} } = {}) {
  const records = new Map();
  const sessions = new Map();
  const latest = new Map();
  const historyCache = new Map();

  function setRecord(data, { restore = false } = {}) {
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
      if (JSON.stringify(existing) === JSON.stringify(row)) return false;
    }
    records.set(row.id, row);
    if (INPUTS.some(key => row.tokens[key] !== null) && row.at >= (latest.get(row.agent)?.at ?? 0)) {
      latest.set(row.agent, row);
    }
    historyCache.clear();
    if (!restore) onRecord(row);
    if (records.size > MAX_RECORDS + 1_000) prune();
    return true;
  }

  function prune() {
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
    if (changed) historyCache.clear();
  }

  function session(meta, at, fields = {}) {
    if (!meta?.sessionId || !Number.isFinite(at) || at < now() - ACTIVE_MS || at > now() + 60_000) return null;
    let current = sessions.get(meta.sessionId);
    if (!current) {
      current = { ...meta, at, active: false, buckets: new Map(), firstOutputAt: null,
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
      for (const key of ["usage", "context", "ttft", "completedAverage"]) {
        if (fields[key] !== undefined) current[key] = fields[key];
      }
      current.at = at;
    }
    return current;
  }

  function visible(meta, at, estimatedTokens, source) {
    if (!(estimatedTokens > 0)) return;
    const current = session(meta, at);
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
  }

  function live() {
    const at = now();
    const end = Math.floor(at / 1000);
    const series = Array.from({ length: 60 }, (_, index) => ({ at: (end - 60 + index) * 1000, value: null }));
    const items = [];
    for (const [id, item] of sessions) {
      if (item.at < at - ACTIVE_MS) {
        sessions.delete(id);
        continue;
      }
      let recent = 0;
      for (const [second, value] of item.buckets) {
        const point = series[second - (end - 60)];
        if (point) point.value = (point.value ?? 0) + value;
        if (second >= end - 3 && second < end) recent += value;
      }
      const duration = (item.lastOutputAt - item.firstOutputAt) / 1000;
      items.push({
        sessionId: item.sessionId, agent: item.agent, client: item.client, project: item.project ?? null,
        model: item.model ?? null, effort: item.effort ?? null, at: item.at, active: item.active,
        usage: item.usage ?? null, context: item.context ?? null, ttft: item.ttft ?? null,
        rate: sourceMetric(item.active && recent > 0 ? recent / 3 : null, item.streamSource, item.lastOutputAt, "visible-3s"),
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
    return {
      at, series, items: items.sort((a, b) => Number(b.active) - Number(a.active) || b.at - a.at),
      active: items.filter(item => item.active).length,
      rate: rates.length ? rates.reduce((a, b) => a + b, 0) : null,
    };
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
    for (const row of records.values()) {
      if (row.at < starts[0] || row.at >= starts[days]) continue;
      for (const key of Object.keys(options)) {
        if (row[key]) options[key].set(row[key], key === "projectId" ? row.project : row[key]);
      }
      if (!dimensions.every((key, i) => !selected[i] || row[key] === selected[i])) continue;
      rows.push(row);
      if (hours && row.tokens.total !== null) {
        const point = hours[Math.floor((row.at - starts[0]) / 3_600_000)];
        if (point) point.value = (point.value ?? 0) + row.tokens.total;
      }
      buckets[starts.findLastIndex(start => row.at >= start)].push(row);
    }
    const result = { ...summarize(rows), hours,
      options: Object.fromEntries(Object.entries(options).map(([key, values]) => [key, [...values]])),
      daily: buckets.map((entries, index) => ({ at: starts[index], ...summarize(entries) })) };
    if (historyCache.size >= 12) historyCache.delete(historyCache.keys().next().value);
    historyCache.set(cacheKey, result);
    return result;
  }

  return { record: setRecord, session, visible, live, history, prune };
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
  HISTORY_DAYS, MAX_RECORDS, ACTIVE_MS, INPUTS, SOURCES, createTelemetry, tokenCounts,
  count, stamp, fingerprint, label, localDay, projectFromPath, sourceMetric, estimateVisibleTokens,
};
