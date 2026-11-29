"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { isCodexDesktopOriginator } = require("../../hooks/codex-originator");
const { HISTORY_DAYS, ACTIVE_MS, RECENT_STEP_ACTIVE_MS, count, estimateVisibleTokens, stamp, fingerprint, label, projectFromPath, sourceMetric, tokenCounts } = require("./core");
const { directories } = require("./jsonl-reader");

const ROLLOUT = /^rollout-.*-([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.jsonl$/i;
const MAX_AGE = HISTORY_DAYS * 86_400_000 + 2 * 86_400_000;
const METRICS = {
  input: "input_tokens", cached: "cached_input_tokens", output: "output_tokens",
  reasoning: "reasoning_output_tokens", total: "total_tokens",
};
const USAGE_SOURCE = "codex-rollout";

function codexTokens(raw, includesReasoning = true) {
  const values = Object.fromEntries(Object.entries(METRICS).map(([key, field]) => [key, count(raw?.[field])]));
  if (!includesReasoning && values.input !== null && values.output !== null && values.reasoning !== null) {
    if (values.total === values.input + values.output) {
      // The provider's total confirms the output already includes reasoning.
    } else if (values.total === values.input + values.output + values.reasoning) {
      values.output += values.reasoning;
    } else {
      values.reasoning = null;
    }
  }
  return tokenCounts(values);
}

function cumulativeDelta(previous, next, last) {
  if (next.total === null) return null;
  if (!previous || next.total < previous.total) return last.total !== null ? last : null;
  if (next.total === previous.total) return null;
  const delta = {};
  for (const key of Object.keys(METRICS)) {
    if (previous[key] === null || next[key] === null || next[key] < previous[key]) {
      return last.total === next.total - previous.total ? last : null;
    }
    delta[key] = next[key] - previous[key];
  }
  return tokenCounts(delta);
}

function attribution(rawId, state) {
  return { sessionId: fingerprint("codex", rawId.toLowerCase()), agent: "codex",
    client: state.client || "codex", model: state.model, effort: state.effort,
    project: state.project, projectId: state.projectId };
}

function ingestCodex(telemetry, rawId, state, event) {
  const at = stamp(event.timestamp);
  const payload = event.payload;
  if (at === null || !payload || state.rejected) return state;
  if (event.type === "session_meta") {
    if (String(payload.id || "").toLowerCase() !== rawId.toLowerCase()) return { rejected: true };
    return { ...state, ...projectFromPath(payload.cwd),
      client: isCodexDesktopOriginator(payload.originator) ? "codex-desktop" : "codex-cli",
      limit: count(payload.context_window) };
  }
  const kind = payload.type;
  if (payload.thread_id && String(payload.thread_id).toLowerCase() !== rawId.toLowerCase()) return state;
  if (event.type === "turn_context" || kind === "thread_settings_applied") {
    const settings = payload.thread_settings || payload;
    return { ...state, ...projectFromPath(settings.cwd),
      model: label(settings.model) || state.model,
      effort: label(settings.reasoning_effort ?? settings.effort) || state.effort };
  }

  const meta = attribution(rawId, state);
  const { sessionId } = meta;
  if (kind === "task_started") {
    telemetry.session(meta, at, { active: true, resetStream: true });
    return { ...state, limit: count(payload.model_context_window) ?? state.limit, active: true,
      latestAt: at, completedAverage: null, ttft: null };
  }
  if (kind === "task_complete" || kind === "turn_aborted") {
    const ttftMs = count(payload.time_to_first_token_ms);
    const ttft = sourceMetric(ttftMs, "codex-turn-event", at, "turn");
    telemetry.session(meta, at, { active: false, recentActiveUntil: 0, ttft });
    if (payload.turn_id && ttftMs !== null) {
      telemetry.record({ ...meta, id: fingerprint(sessionId, "turn", payload.turn_id), at, scope: "turn",
        source: "codex-turn-event", ttftMs, endedAt: at });
    }
    return { ...state, active: false, latestAt: at, ttft };
  }
  if (kind === "item_completed" && payload.item?.type === "AgentMessage") {
    const startedAt = count(payload.started_at_ms);
    const endedAt = count(payload.completed_at_ms);
    const text = payload.item.content;
    if (startedAt === null || endedAt === null || endedAt <= startedAt || Math.abs(endedAt - at) > 60_000
      || typeof text !== "string" || !text) return state;
    const rate = estimateVisibleTokens(text) * 1000 / (endedAt - startedAt);
    const completedAverage = sourceMetric(rate, "codex-message-timing", endedAt, "completed-message");
    telemetry.session(meta, at, { completedAverage });
    return { ...state, latestAt: at, completedAverage };
  }
  if (event.type === "token_usage_record" && payload.response_id && payload.usage) {
    const tokens = codexTokens(payload.usage);
    const total = codexTokens(payload.thread_token_usage);
    if (tokens.total !== null) telemetry.record({ ...meta,
      id: fingerprint(sessionId, "response", payload.response_id), at, tokens, source: USAGE_SOURCE, scope: "request" });
    const usage = sourceMetric(tokens, USAGE_SOURCE, at, "request");
    telemetry.session(meta, at, {
      active: state.active,
      recentActiveUntil: state.active === false ? 0 : at + RECENT_STEP_ACTIVE_MS,
      usage,
    });
    return { ...state, latestAt: at, usage, cumulative: total.total === null ? state.cumulative : total,
      nativeTotal: total.total };
  }
  if (kind !== "token_count" || !payload.info) return state;
  const info = payload.info;
  const includesReasoning = info.last_usage_includes_reasoning === true;
  const total = codexTokens(info.total_token_usage);
  const last = codexTokens(info.last_token_usage, includesReasoning);
  const matchesNative = total.total !== null && total.total === state.nativeTotal;
  const delta = matchesNative ? null : cumulativeDelta(state.cumulative, total, last);
  if (delta) {
    telemetry.record({ ...meta, id: fingerprint(sessionId, "cumulative", at, total), at,
      tokens: delta, source: USAGE_SOURCE, scope: "counter-delta" });
  }
  const window = count(info.model_context_window) ?? state.limit ?? null;
  const contextTokens = last.total;
  const context = contextTokens !== null || window !== null
    ? { used: contextTokens, window, fraction: window > 0 && contextTokens !== null ? contextTokens / window : null }
    : null;
  const usage = delta ? sourceMetric(delta, USAGE_SOURCE, at, "counter-delta") : state.usage;
  const sampledContext = sourceMetric(context, USAGE_SOURCE, at, "last-request-context");
  telemetry.session(meta, at, {
    active: state.active,
    ...(delta ? { recentActiveUntil: state.active === false ? 0 : at + RECENT_STEP_ACTIVE_MS } : {}),
    usage,
    context: sampledContext,
  });
  return { ...state, limit: window, latestAt: at, usage, context: sampledContext,
    cumulative: total.total === null ? state.cumulative : total };
}

function codexSources(profiles, telemetry, now = Date.now) {
  return profiles.flatMap(profile => ["sessions", "archived_sessions"].map(directory => {
    const root = path.join(profile.home, directory);
    const seenDirectories = new Map();
    let scannedOnce = false;
    async function discover(dir = root, depth = 0, bootstrap = true) {
      const stat = await fs.promises.stat(dir).catch(() => null);
      if (!stat?.isDirectory()) return [];
      const known = seenDirectories.get(dir);
      let entries = known?.entries;
      if (!entries || seenDirectories.get(dir).mtime !== stat.mtimeMs) {
        entries = await directories(dir);
        if (seenDirectories.size >= 256) seenDirectories.delete(seenDirectories.keys().next().value);
        seenDirectories.set(dir, { mtime: stat.mtimeMs, entries });
      }
      const result = [];
      for (const entry of entries) {
        if (entry.isDirectory() && depth < 3 && /^\d{2,4}$/.test(entry.name)) {
          const digits = path.relative(root, path.join(dir, entry.name)).split(path.sep);
          const year = Number(digits[0]);
          const month = Number(digits[1] || "12");
          const day = Number(digits[2] || "31");
          if (Date.UTC(year, month - 1, day + 1) >= now() - MAX_AGE
              || (depth === 1 && Date.UTC(year, month, 1) >= now() - MAX_AGE)) {
            result.push(...await discover(path.join(dir, entry.name), depth + 1, bootstrap));
          }
        } else if (entry.isFile() && ROLLOUT.test(entry.name)) {
          const date = Date.parse(entry.name.slice(8, 18));
          if (!bootstrap && known?.mtime === stat.mtimeMs && (directory === "archived_sessions"
            || (Number.isFinite(date) && date < now() - 3 * 86_400_000))) continue;
          if (Number.isFinite(date) && date < now() - MAX_AGE) {
            // Old long-lived sessions can still be writing today. The watcher
            // covers appends, and periodic mtime checks recover missed writes.
            const changed = await fs.promises.stat(path.join(dir, entry.name)).catch(() => null);
            if (!changed || changed.mtimeMs < now() - ACTIVE_MS) continue;
          }
          result.push(path.join(dir, entry.name));
        }
      }
      return result;
    }
    return {
      root,
      async discover() {
        const found = await discover(root, 0, !scannedOnce);
        if (found.length) scannedOnce = true;
        return found;
      },
      restore(file, state) {
        if (!state.latestAt) return;
        const { usage, context, active, ttft, completedAverage } = state;
        telemetry.session(attribution(ROLLOUT.exec(path.basename(file))[1], state), state.latestAt,
          { usage, context, active, ttft, completedAverage });
      },
      key: file => fingerprint("codex-file", file),
      matches: relative => ROLLOUT.test(path.basename(relative)),
      onLine(file, state, line) {
        // Skip large prompts, tool results, reasoning and response text before parsing.
        const type = /^\s*\{[^]*?"type"\s*:\s*"([^"]+)"/.exec(line.slice(0, 256))?.[1];
        if (!["session_meta", "turn_context", "token_usage_record", "event_msg"].includes(type)) return state;
        if (type === "event_msg" && !/"type"\s*:\s*"(token_count|thread_settings_applied|task_started|task_complete|turn_aborted|item_completed)"/.test(line.slice(0, 512))) return state;
        if (type === "event_msg" && /"type"\s*:\s*"item_completed"/.test(line.slice(0, 256))
          && !/"type"\s*:\s*"AgentMessage"/.test(line.slice(0, 512))) return state;
        let event;
        try { event = JSON.parse(line); } catch { return state; }
        return ingestCodex(telemetry, ROLLOUT.exec(path.basename(file))[1], state, event);
      },
    };
  }));
}

module.exports = { codexSources, codexTokens, cumulativeDelta, ingestCodex };
