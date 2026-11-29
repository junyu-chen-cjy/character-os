"use strict";

const LIMIT = 20_000;
const HOUR_MS = 3_600_000;
const TYPES = ["model", "decode", "visible", "reasoning"];

function normalizeGeneration(row) {
  const { id, sessionId, agent, client, model, source, at } = row;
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
  }
  const ttftMs = Number.isFinite(row.ttftMs) && row.ttftMs > 0 && row.ttftMs <= HOUR_MS ? row.ttftMs : null;
  if (!Object.keys(metrics).length && ttftMs === null) return null;
  let breakdown = null;
  if (Number.isSafeInteger(row.breakdown?.output) && row.breakdown.output > 0) {
    const { output, response, reasoning } = row.breakdown;
    const part = value => Number.isSafeInteger(value) && value >= 0 && value <= output ? value : null;
    breakdown = { output, response: part(response), reasoning: part(reasoning) };
  }
  return { kind: "generation", id, sessionId, agent, client, model, source, at, metrics, ttftMs, breakdown };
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
      if (row.agent === "antigravity") {
        const order = ["antigravity-cli", "antigravity-ide", "antigravity-desktop"];
        if (order.indexOf(old.client) > order.indexOf(row.client)) row.client = old.client;
      }
      row.metrics = { ...old.metrics, ...row.metrics };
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

  function snapshot(at) {
    const result = { codex: [], antigravity: [], character: [] };
    for (const [id, row] of recent) {
      if (row.at < at - HOUR_MS) { recent.delete(id); continue; }
      if (row.at > at) continue;
      for (const [type, sample] of Object.entries(row.metrics)) {
        result[row.agent].push({ at: row.at, sessionId: row.sessionId, client: row.client, model: row.model, type,
          value: 1000 * sample.tokens / sample.durationMs, accuracy: sample.accuracy,
          durationMs: sample.durationMs, outputTokens: sample.tokens, ttftMs: row.ttftMs, breakdown: row.breakdown });
      }
    }
    for (const agent of Object.keys(result)) {
      result[agent].sort((a, b) => a.at - b.at);
      // Bound the IPC payload independently for each series.
      result[agent] = TYPES.flatMap(type => result[agent].filter(point => point.type === type).slice(-180));
    }
    return result;
  }

  return { record, summary, snapshot, prune };
}

module.exports = { GENERATION_LIMIT: LIMIT, createGenerationHistory };
