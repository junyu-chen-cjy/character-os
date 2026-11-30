"use strict";

const RANGES = {
  "1m": { spanMs: 60_000, mode: "live" },
  "5m": { spanMs: 300_000, stepMs: 10_000, averageMs: 60_000, mode: "rolling" },
  "15m": { spanMs: 900_000, stepMs: 30_000, averageMs: 120_000, mode: "rolling" },
  "1h": { spanMs: 3_600_000, stepMs: 300_000, mode: "buckets" },
  "6h": { spanMs: 21_600_000, stepMs: 1_800_000, mode: "buckets" },
};
const TYPES = { codex: "model", antigravity: "decode", character: "visible" };

function generationScope(query, endAt) {
  const range = Object.hasOwn(RANGES, query?.range) ? query.range : "1m";
  const { spanMs, stepMs = null, averageMs = null, mode } = RANGES[range];
  const agent = Object.hasOwn(TYPES, query?.agent) ? query.agent : "";
  const model = typeof query?.model === "string" ? query.model.slice(0, 160) : "";
  const sessionId = /^[a-f0-9]{32}$/.test(query?.sessionId) ? query.sessionId : "";
  const types = { ...TYPES, codex: ["visible", "reasoning"].includes(query?.codexType) ? query.codexType : TYPES.codex };
  return { range, mode, startAt: endAt - spanMs, endAt, stepMs, averageMs, agent, model, sessionId, types };
}

function matchesGenerationScope(row, scope) {
  return (!scope.agent || row.agent === scope.agent) && (!scope.model || row.model === scope.model)
    && (!scope.sessionId || row.sessionId === scope.sessionId);
}

function sampleFor(row, type) {
  const sample = row.metrics[type];
  if (!sample) return null;
  return { at: row.at, sessionId: row.sessionId, client: row.client, model: row.model, type,
    source: row.source, sampledAt: row.at, value: 1000 * sample.tokens / sample.durationMs,
    accuracy: sample.accuracy, durationMs: sample.durationMs, outputTokens: sample.tokens,
    ttftMs: row.ttftMs, breakdown: row.breakdown, windows: sample.windows };
}

function summarize(samples) {
  let tokens = 0;
  let durationMs = 0;
  let accuracy = "native";
  let highest = null;
  for (const sample of samples) {
    tokens += sample.outputTokens;
    durationMs += sample.durationMs;
    if (sample.accuracy === "estimated" || accuracy === "native") accuracy = sample.accuracy;
    if (!highest || sample.value >= highest.value) highest = sample;
  }
  return { value: durationMs > 0 ? 1000 * tokens / durationMs : null, accuracy, tokens, durationMs,
    count: samples.length, highest, latest: samples.at(-1) ?? null };
}

function trendPoints(samples, { startAt, endAt, stepMs, averageMs, mode }) {
  const points = [];
  const gridStart = Math.floor(startAt / stepMs) * stepMs;
  let begin = 0;
  let end = 0;
  for (let grid = gridStart; grid <= endAt; grid += stepMs) {
    const start = Math.max(grid, startAt);
    const endOfStep = Math.min(grid + stepMs, endAt);
    if (endOfStep <= start) continue;
    const lastStepStart = end;
    while (end < samples.length && samples[end].at <= endOfStep) end++;
    const from = mode === "rolling" ? Math.max(startAt, endOfStep - averageMs) : start;
    while (begin < end && samples[begin].at <= from) begin++;
    // A rolling value is displayed only where this step saw a completion.
    const group = end > lastStepStart ? samples.slice(begin, end) : [];
    const { value, tokens, durationMs, count, accuracy } = summarize(group);
    points.push({ at: (start + endOfStep) / 2, start, end: endOfStep, from,
      value, tokens, durationMs, count, accuracy, samples: group.slice(-3).reverse() });
  }
  return points;
}

function buildGenerationTrend(rows, scope, live) {
  const models = new Set();
  const sessions = new Map();
  const collections = {};
  for (const agent of Object.keys(TYPES)) {
    if (!scope.agent || scope.agent === agent) collections[agent] = { samples: [], ttft: null, endToEnd: null };
  }
  function option(row, at) {
    if (scope.agent && row.agent !== scope.agent) return;
    if (row.model) models.add(row.model);
    const existing = sessions.get(row.sessionId);
    if (!existing || at >= existing.at) sessions.set(row.sessionId, { at, model: row.model, agent: row.agent });
  }
  for (const row of rows) {
    if (row.at <= scope.startAt || row.at > scope.endAt || !collections[row.agent]) continue;
    option(row, row.at);
    if (!matchesGenerationScope(row, scope)) continue;
    const collection = collections[row.agent];
    const sample = sampleFor(row, scope.types[row.agent]);
    if (sample && (scope.mode !== "live" || row.agent === "character"
        || sample.windows?.some(([, end]) => end > scope.startAt))) collection.samples.push(sample);
    if (row.ttftMs != null && row.at >= (collection.ttft?.sampledAt ?? 0)) {
      collection.ttft = { value: row.ttftMs, sampledAt: row.at, source: row.source, accuracy: "measured",
        scope: row.agent === "codex" ? "turn-ttft" : "request-ttft" };
    }
    if (row.agent === "antigravity" && row.at >= (collection.endToEnd?.sampledAt ?? 0)) {
      collection.endToEnd = sampleFor(row, "model") ?? collection.endToEnd;
    }
  }
  for (const item of live.items) if (item.active || item.generationPhase === "generating") option(item, item.at);
  const cards = {};
  for (const [agent, collection] of Object.entries(collections)) {
    const { samples, ttft, endToEnd } = collection;
    samples.sort((a, b) => a.at - b.at);
    const { latest, highest, value, accuracy, count } = summarize(samples);
    let points;
    if (scope.mode === "live") {
      const estimates = (live.generationPoints[agent] || []).filter(point => point.inFlight
        && point.type === scope.types[agent] && matchesGenerationScope({ ...point, agent }, scope));
      points = [...samples, ...estimates].flatMap(point => (point.windows || []).flatMap(([windowStart, windowEnd]) => {
        const start = Math.max(windowStart, scope.startAt);
        const end = Math.min(windowEnd, scope.endAt);
        return end > start ? [{ ...point, start, end, windowStart, windowEnd }] : [];
      }));
    } else {
      points = trendPoints(samples, scope);
    }
    cards[agent] = { count, latest, highest, ttft, endToEnd, points,
      average: latest ? { value, accuracy, source: latest.source, sampledAt: latest.at } : null };
  }
  const byRecent = [...sessions.entries()].sort((a, b) => b[1].at - a[1].at);
  return { ...scope, cards, options: { models: [...models].sort(), sessions: byRecent.slice(0, 80) } };
}

module.exports = { generationScope, matchesGenerationScope, buildGenerationTrend, sampleFor, summarize };
