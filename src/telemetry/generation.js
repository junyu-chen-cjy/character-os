"use strict";

const { generationScope, buildGenerationTrend } = require("./generation-trend");

const LIMIT = 20_000;
const HOUR_MS = 3_600_000;
const TYPES = ["model", "decode", "visible", "reasoning"];
const REFERENCE_AGE_MS = 15 * 60_000;
const OBSERVED_START_LEASE_MS = 12_000;

function mergeWindows(windows) {
  const merged = [];
  for (const [start, end] of [...windows].sort((a, b) => a[0] - b[0])) {
    const last = merged.at(-1);
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else merged.push([start, end]);
  }
  return merged;
}

function normalizeGeneration(row) {
  const { id, sessionId, agent, client, model, effort = null, project = null, projectId = null, source, at } = row;
  if (!/^[a-f0-9]{32}$/.test(id) || !/^[a-f0-9]{32}$/.test(sessionId)
      || !["codex", "antigravity", "character"].includes(agent) || !Number.isSafeInteger(at)
      || !["codex-item-timing", "antigravity-native-timing", "character-visible-stream"].includes(source)) return null;
  const metrics = {};
  for (const key of TYPES) {
    const metric = row.metrics?.[key];
    if (!metric || !Number.isFinite(metric.tokens) || metric.tokens <= 0
        || !Number.isFinite(metric.durationMs) || metric.durationMs <= 0 || metric.durationMs > HOUR_MS) continue;
    if (!["native", "estimated", "tokenizer"].includes(metric.accuracy)) continue;
    metrics[key] = { tokens: metric.tokens, durationMs: metric.durationMs, accuracy: metric.accuracy };
    if (Array.isArray(metric.windows) && metric.windows.length <= 64 && metric.windows.every(window =>
      Array.isArray(window) && window.length === 2 && window.every(Number.isFinite)
        && window[0] >= at - HOUR_MS && window[1] > window[0] && window[1] <= at)) {
      const windows = mergeWindows(metric.windows);
      if (windows.length) metrics[key].windows = windows;
    }
  }
  const ttftMs = Number.isFinite(row.ttftMs) && row.ttftMs > 0 && row.ttftMs <= HOUR_MS ? row.ttftMs : null;
  if (!Object.keys(metrics).length && ttftMs === null) return null;
  let breakdown = null;
  if (Number.isSafeInteger(row.breakdown?.output) && row.breakdown.output > 0) {
    const { output, response, reasoning } = row.breakdown;
    const part = value => Number.isSafeInteger(value) && value >= 0 && value <= output ? value : null;
    breakdown = { output, response: part(response), reasoning: part(reasoning) };
  }
  return { kind: "generation", id, sessionId, agent, client, model, effort,
    project: typeof project === "string" ? project.slice(0, 100) : null,
    projectId: /^[a-f0-9]{32}$/.test(projectId) ? projectId : null, source, at, metrics, ttftMs, breakdown };
}

function metric(value, row, scope, accuracy = "measured") {
  return { value, source: row.source, sampledAt: row.at, scope, accuracy };
}

function createGenerationHistory({ now, cutoff, onRecord, onChange }) {
  const rows = new Map();
  const sessions = new Map();
  const summaries = new Map();
  const recent = new Map();

  function remove(id, row) {
    rows.delete(id);
    recent.delete(id);
    const session = sessions.get(row.sessionId);
    session?.delete(id);
    if (!session?.size) sessions.delete(row.sessionId);
    summaries.delete(row.sessionId);
  }

  function prune() {
    const oldest = cutoff();
    for (const [id, row] of rows) if (row.at < oldest) remove(id, row);
    if (rows.size <= LIMIT) return;
    const sorted = [...rows.values()].sort((a, b) => a.at - b.at);
    for (const row of sorted.slice(0, rows.size - LIMIT)) remove(row.id, row);
  }

  function record(raw, restore) {
    const row = normalizeGeneration(raw);
    if (!row || row.at < cutoff() || row.at > now() + 60_000) return false;
    const old = rows.get(row.id);
    if (old) {
      // A mirrored or retried read may fill an absent metric.
      row.sessionId = old.sessionId;
      row.model ??= old.model;
      row.effort ??= old.effort;
      row.project ??= old.project;
      row.projectId ??= old.projectId;
      if (row.agent === "antigravity") {
        const order = ["antigravity-cli", "antigravity-ide", "antigravity-desktop"];
        if (order.indexOf(old.client) > order.indexOf(row.client)) row.client = old.client;
      }
      for (const [type, previous] of Object.entries(old.metrics)) {
        const sample = row.metrics[type];
        if (!sample) row.metrics[type] = previous;
        else if (!sample.windows && previous.tokens === sample.tokens && previous.durationMs === sample.durationMs) {
          if (previous.windows) sample.windows = previous.windows;
        }
      }
      row.ttftMs ??= old.ttftMs;
      row.breakdown ??= old.breakdown;
      if (JSON.stringify(old) === JSON.stringify(row)) return false;
    }
    rows.set(row.id, row);
    if (row.at >= now() - HOUR_MS) recent.set(row.id, row);
    let entries = sessions.get(row.sessionId);
    if (!entries) sessions.set(row.sessionId, entries = new Map());
    entries.set(row.id, row);
    summaries.delete(row.sessionId);
    if (rows.size > LIMIT + 500) prune();
    if (!restore) {
      onRecord(row);
      onChange("generation");
    }
    return true;
  }

  function summary(sessionId) {
    if (summaries.has(sessionId)) return summaries.get(sessionId);
    const entries = sessions.get(sessionId);
    if (!entries) return null;
    const result = {};
    let ttft = null;
    let breakdown = null;
    for (const row of entries.values()) {
      if (row.ttftMs != null && (!ttft || row.at >= ttft.sampledAt)) {
        ttft = metric(row.ttftMs, row, row.agent === "codex" ? "turn-ttft" : "request-ttft");
      }
      if (row.breakdown && (!breakdown || row.at >= breakdown.sampledAt)) breakdown = metric(row.breakdown, row, "request");
    }
    for (const type of TYPES) {
      let tokens = 0;
      let duration = 0;
      let latest = null;
      let peak = null;
      let accuracy = "native";
      for (const row of entries.values()) {
        const sample = row.metrics[type];
        if (!sample) continue;
        const rate = metric(1000 * sample.tokens / sample.durationMs, row, type, sample.accuracy);
        tokens += sample.tokens;
        duration += sample.durationMs;
        if (sample.accuracy === "estimated" || accuracy === "native") accuracy = sample.accuracy;
        if (!latest || rate.sampledAt >= latest.sampledAt) latest = rate;
        if (!peak || rate.value > peak.value) peak = rate;
      }
      if (latest) result[type] = { latest, peak, average: { ...latest, value: 1000 * tokens / duration, accuracy } };
    }
    const value = { ...result, ttft, breakdown };
    summaries.set(sessionId, value);
    return value;
  }

  function snapshot(at, activities = []) {
    const result = { codex: [], antigravity: [], character: [] };
    for (const [id, row] of recent) {
      if (row.at < at - HOUR_MS) { recent.delete(id); continue; }
      if (row.at > at) continue;
      for (const [type, sample] of Object.entries(row.metrics)) {
        result[row.agent].push({ at: row.at, sessionId: row.sessionId, client: row.client, model: row.model, effort: row.effort, type,
          value: 1000 * sample.tokens / sample.durationMs, accuracy: sample.accuracy,
          durationMs: sample.durationMs, outputTokens: sample.tokens, ttftMs: row.ttftMs,
          breakdown: row.breakdown, windows: sample.windows });
      }
    }
    for (const agent of Object.keys(result)) {
      result[agent].sort((a, b) => a.at - b.at);
      for (const { sessionId, startAt, model, effort, types } of activities.filter(activity => activity.agent === agent)) {
        if (!model || !effort || startAt >= at || at - startAt > OBSERVED_START_LEASE_MS) continue;
        for (const type of types) {
          const samples = result[agent].filter(point => point.type === type && point.model === model && point.effort === effort
            && point.accuracy !== "estimated" && point.windows?.length
            && point.at <= startAt && point.at >= startAt - REFERENCE_AGE_MS).slice(-8);
          if (samples.length < 2) continue;
          const tokens = samples.reduce((sum, point) => sum + point.outputTokens, 0);
          const duration = samples.reduce((sum, point) => sum + point.durationMs, 0);
          result[agent].push({ at, sessionId, model, effort, type, windows: [[startAt, at]],
            value: 1000 * tokens / duration, accuracy: "estimated", inFlight: true, referenceCount: samples.length });
        }
      }
      // Bound the IPC payload independently for each series.
      result[agent] = TYPES.flatMap(type => result[agent].filter(point => point.type === type).slice(-180));
    }
    return result;
  }

  return { record, summary, snapshot, prune, records: () => rows.values(),
    trend: (query, live) => buildGenerationTrend(rows.values(), generationScope(query, live.at), live) };
}

module.exports = { GENERATION_LIMIT: LIMIT, createGenerationHistory, mergeWindows };
