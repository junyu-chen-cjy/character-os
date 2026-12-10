"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { isCodexDesktopSession } = require("../../hooks/codex-originator");
const { HISTORY_DAYS, ACTIVE_MS, RECENT_STEP_ACTIVE_MS, count, estimateVisibleTokens, stamp, fingerprint, label, projectFromPath, sourceMetric, tokenCounts } = require("./core");
const { directories } = require("./jsonl-reader");
const { mergeWindows } = require("./generation");
const { codexObservations } = require("./quota-observations");

const ROLLOUT = /^rollout-.*-([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.jsonl$/i;
const MAX_AGE = HISTORY_DAYS * 86_400_000 + 2 * 86_400_000;
const METRICS = {
  input: "input_tokens", cached: "cached_input_tokens", output: "output_tokens",
  reasoning: "reasoning_output_tokens", total: "total_tokens",
};
const USAGE_SOURCE = "codex-rollout";
const GENERATION_SOURCE = "codex-item-timing";
const TOOL_ITEMS = new Set(["function_call", "custom_tool_call", "web_search_call", "local_shell_call",
  "image_generation_call", "computer_call", "mcp_call", "mcp_approval_request"]);

function timedMetric(items, tokens, accuracy) {
  const windows = mergeWindows(items.map(item => [item.start, item.end]));
  return { tokens, durationMs: windows.reduce((sum, [start, end]) => sum + end - start, 0),
    accuracy, windows };
}

function codexGeneration(telemetry, meta, state, event, at, replay) {
  const payload = event.payload;
  const kind = payload.type;
  const previous = state.generation;
  const turn = payload.turn_id ? fingerprint(meta.sessionId, payload.turn_id) : null;
  const phase = (value, generationActivity = null) => {
    if (!replay) telemetry.session(meta, at, { generationPhase: value, generationActivity });
  };
  if (event.type === "event_msg" && kind === "task_started") {
    phase("waiting");
    return { turn, boundary: at, items: [], tool: false };
  }
  if (!previous || (turn && previous.turn && turn !== previous.turn)) return previous;
  if (event.type === "event_msg" && (kind === "task_complete" || kind === "turn_aborted")) {
    if (turn && count(payload.time_to_first_token_ms) > 0) telemetry.record({ ...meta, kind: "generation",
      id: fingerprint(turn, "generation-ttft"), at, source: GENERATION_SOURCE, ttftMs: payload.time_to_first_token_ms });
    phase("idle");
    return null;
  }
  if (event.type === "response_item" && TOOL_ITEMS.has(kind)) {
    phase("tools");
    return { ...previous, tool: true };
  }
  const itemKind = payload.item?.type;
  if (event.type === "event_msg" && ["Reasoning", "AgentMessage"].includes(itemKind)) {
    if (kind === "item_started") {
      const key = payload.item.id ? fingerprint(payload.item.id) : null;
      if (!key || previous.startedItem === key || previous.items.some(item => item.key === key)) return previous;
      const start = count(payload.started_at_ms);
      const startAt = start !== null && start >= previous.boundary && start <= at ? start : at;
      phase("generating", { startAt, types: ["model", itemKind === "Reasoning" ? "reasoning" : "visible"] });
      return { ...previous, startedItem: key };
    }
    if (kind !== "item_completed") return previous;
    phase(null);
    const start = count(payload.started_at_ms);
    const end = count(payload.completed_at_ms);
    if (start === null || end === null || end - start < 100 || start < previous.boundary
        || end - start > 600_000 || Math.abs(end - at) > 5_000) {
      return { ...previous, missingVisible: previous.missingVisible || itemKind === "AgentMessage",
        missingReasoning: previous.missingReasoning || itemKind === "Reasoning" };
    }
    if (previous.items.length >= 64) return { ...previous, incomplete: true };
    const key = payload.item.id ? fingerprint(payload.item.id) : null;
    if (key && previous.items.some(item => item.key === key)) return previous;
    const native = count(payload.content_token_count);
    const tokens = itemKind !== "AgentMessage" ? null : native
      ?? (typeof payload.item.content === "string" ? estimateVisibleTokens(payload.item.content) : null);
    return { ...previous, items: [...previous.items, { key, type: itemKind, start, end, tokens, native: native !== null }] };
  }
  if (event.type !== "token_usage_record" || !payload.response_id || at <= previous.boundary) return previous;
  const { items, tool, incomplete } = previous;
  if (!incomplete && items.length && items.every(item => item.end <= at)) {
    const reasoning = items.filter(item => item.type === "Reasoning");
    const visible = items.filter(item => item.type === "AgentMessage");
    const metrics = {};
    if (!previous.missingVisible && visible.length && visible.every(item => item.tokens !== null)) {
      metrics.visible = timedMetric(visible, visible.reduce((sum, item) => sum + item.tokens, 0),
        visible.every(item => item.native) ? "tokenizer" : "estimated");
    }
    const output = count(payload.usage?.output_tokens);
    const thinking = count(payload.usage?.reasoning_output_tokens);
    // A tool-call payload may be generated outside the timed items. Native
    // total output belongs on the union only when we have the output windows.
    if (!tool && !previous.missingVisible && !previous.missingReasoning
        && visible.length && thinking !== null && (thinking === 0 || reasoning.length)) {
      metrics.model = timedMetric(items, output, "native");
    }
    if (!previous.missingReasoning && reasoning.length && thinking !== null && output !== null && thinking <= output) {
      metrics.reasoning = timedMetric(reasoning, thinking, "native");
    }
    telemetry.record({ ...meta, kind: "generation", id: fingerprint(meta.sessionId, "generation", payload.response_id),
      source: GENERATION_SOURCE, at, metrics });
  }
  phase(tool ? "tools" : null);
  return { turn: previous.turn, boundary: at, items: [], tool: false };
}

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

function sameUsageCounts(a, b) {
  return Boolean(a && b && a.total !== null && a.total === b.total
    && a.input === b.input && a.cached === b.cached && a.output === b.output);
}

function isPhantomCompactionCounts(tokens) {
  return Boolean(tokens && tokens.input === 0 && tokens.output === 0 && tokens.total > 0);
}

function attribution(rawId, state) {
  return { sessionId: fingerprint("codex", rawId.toLowerCase()), agent: "codex",
    client: state.client || "codex", model: state.model, effort: state.effort,
    project: state.project, projectId: state.projectId };
}

function ingestCodex(telemetry, rawId, state, event, {
  replay = false, quotaOnly = false, quotaProfile, observeQuota,
} = {}) {
  const at = stamp(event.timestamp);
  const payload = event.payload;
  if (at === null || !payload || state.rejected) return state;
  if (event.type === "compacted") return { ...state, afterCompacted: true };
  if (event.type === "session_meta") {
    if (String(payload.id || "").toLowerCase() !== rawId.toLowerCase()) return { rejected: true };
    return { ...state, ...projectFromPath(payload.cwd),
      client: isCodexDesktopSession(payload.originator, payload.source) ? "codex-desktop" : "codex-cli",
      limit: count(payload.context_window),
      quotaAccount: payload.account_scoped === true && payload.model_provider === "openai"
        && typeof payload.creator_account_id === "string" && payload.creator_account_id.length > 0
        ? fingerprint("codex-account", payload.creator_account_id) : null,
      quotaNonSubscription: Boolean(payload.model_provider && payload.model_provider !== "openai") };
  }
  const kind = payload.type;
  if (payload.thread_id && String(payload.thread_id).toLowerCase() !== rawId.toLowerCase()) return state;
  if (event.type === "turn_context" || kind === "thread_settings_applied") {
    const settings = payload.thread_settings || payload;
    const serviceTier = settings.service_tier;
    const quotaTier = serviceTier === "fast" || serviceTier === "priority" ? "fast"
      : serviceTier === "default" || serviceTier === "standard" || (Object.hasOwn(settings, "service_tier") && serviceTier === null)
        ? "standard" : serviceTier ? "other" : state.quotaTier;
    return { ...state, ...projectFromPath(settings.cwd),
      model: label(settings.model) || state.model,
      effort: label(settings.reasoning_effort ?? settings.effort) || state.effort,
      quotaTier, quotaTurnId: label(payload.turn_id) || state.quotaTurnId };
  }

  const meta = attribution(rawId, state);
  const { sessionId } = meta;
  const usageMeta = {
    quotaProfile, quotaAccount: state.quotaAccount, quotaTier: state.quotaTier,
    quotaNonSubscription: state.quotaNonSubscription,
    quotaTurn: (payload.turn_id || state.quotaTurnId)
      ? fingerprint(sessionId, "turn", payload.turn_id || state.quotaTurnId) : null,
  };
  if (kind === "token_count" && payload.rate_limits && observeQuota) {
    for (const row of codexObservations(payload.rate_limits, { ...meta, ...usageMeta, at })) observeQuota(row);
  }
  if (payload.turn_id && ["task_started", "task_complete", "turn_aborted"].includes(kind)) {
    const start = kind === "task_started";
    const ttftMs = start ? null : count(payload.time_to_first_token_ms);
    telemetry.record({ ...meta, ...usageMeta, id: fingerprint(sessionId, start ? "turn-start" : "turn", payload.turn_id),
      at, source: "codex-turn-event", scope: "turn",
      turnBoundary: start ? "start" : kind === "task_complete" ? "completed" : "interrupted",
      ...(start ? { startedAt: at } : { endedAt: at, ttftMs }) });
  }
  if (replay && event.type === "token_usage_record" && payload.response_id) {
    telemetry.annotateQuotaUsage?.(fingerprint(sessionId, "response", payload.response_id), usageMeta);
  }
  if (replay && kind === "token_count" && payload.info) {
    const total = codexTokens(payload.info.total_token_usage);
    const quotaCounter = !state.cumulative ? "last" : total.total < state.cumulative.total ? "reset" : "delta";
    telemetry.annotateQuotaUsage?.(fingerprint(sessionId, "cumulative", at, total), { ...usageMeta, quotaCounter });
    if (total.total !== null) state = { ...state, cumulative: total };
  }
  const generation = quotaOnly ? state.generation : codexGeneration(telemetry, meta, state, event, at, replay);
  if (generation !== state.generation) state = { ...state, generation };
  if (replay || event.type === "response_item") return state;
  if (kind === "task_started") {
    telemetry.session(meta, at, { active: true, resetStream: true });
    return { ...state, limit: count(payload.model_context_window) ?? state.limit, active: true,
      quotaTurnId: label(payload.turn_id) || state.quotaTurnId,
      latestAt: at, completedAverage: null, ttft: null };
  }
  if (kind === "task_complete" || kind === "turn_aborted") {
    const ttftMs = count(payload.time_to_first_token_ms);
    const ttft = sourceMetric(ttftMs, "codex-turn-event", at, "turn");
    telemetry.session(meta, at, { active: false, recentActiveUntil: 0, ttft });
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
      ...usageMeta, id: fingerprint(sessionId, "response", payload.response_id), at, tokens, source: USAGE_SOURCE, scope: "request" });
    const usage = sourceMetric(tokens, USAGE_SOURCE, at, "request");
    telemetry.session(meta, at, {
      active: state.active,
      recentActiveUntil: state.active === false ? 0 : at + RECENT_STEP_ACTIVE_MS,
      usage,
    });
    const keepCumulative = state.tcDiverged || state.afterCompacted || total.total === null;
    return { ...state, latestAt: at, usage,
      cumulative: keepCumulative ? state.cumulative : total,
      nativeTotal: total.total,
      lastNativeUsage: tokens.total !== null ? { at, ...tokens } : state.lastNativeUsage };
  }
  if (kind !== "token_count" || !payload.info) return state;
  const info = payload.info;
  const includesReasoning = info.last_usage_includes_reasoning === true;
  const total = codexTokens(info.total_token_usage);
  const last = codexTokens(info.last_token_usage, includesReasoning);
  const matchesNativeUsage = Boolean(state.lastNativeUsage && at >= state.lastNativeUsage.at - 5_000
    && at <= state.lastNativeUsage.at + 300_000 && sameUsageCounts(last, state.lastNativeUsage));
  const matchesNative = (total.total !== null && total.total === state.nativeTotal) || matchesNativeUsage;
  const skipDelta = matchesNative || state.afterCompacted || isPhantomCompactionCounts(last);
  const rawDelta = skipDelta ? null : cumulativeDelta(state.cumulative, total, last);
  const delta = isPhantomCompactionCounts(rawDelta) ? null : rawDelta;
  if (delta) {
    const quotaCounter = !state.cumulative ? "last" : total.total < state.cumulative.total ? "reset" : "delta";
    telemetry.record({ ...meta, ...usageMeta, quotaCounter, id: fingerprint(sessionId, "cumulative", at, total), at,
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
  const tcDiverged = Boolean(state.tcDiverged
    || (matchesNativeUsage && total.total !== null && state.nativeTotal !== null && total.total !== state.nativeTotal));
  return { ...state, limit: window, latestAt: at, usage, context: sampledContext,
    cumulative: total.total === null ? state.cumulative : total,
    afterCompacted: false,
    tcDiverged,
    lastNativeUsage: matchesNative ? null : state.lastNativeUsage };
}

function codexSources(profiles, telemetry, now = Date.now, observeQuota) {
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
      replayTail: 8 * 1024 * 1024,
      replayVersion: 4,
      replayFromStart: Boolean(observeQuota),
      replayMaxAge: observeQuota ? MAX_AGE : undefined,
      replaySeed: ({ client, model, effort, project, projectId }) => observeQuota ? {} : ({ client, model, effort, project, projectId }),
      finishReplay: (state, replayState) => ({ ...state, generation: replayState.generation,
        ...(observeQuota ? { quotaAccount: replayState.quotaAccount, quotaTier: replayState.quotaTier,
          quotaTurnId: replayState.quotaTurnId, quotaNonSubscription: replayState.quotaNonSubscription } : {}) }),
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
      onLine(file, state, line, options) {
        // Skip large prompts, tool results, reasoning and response text before parsing.
        const type = /^\s*\{[^]*?"type"\s*:\s*"([^"]+)"/.exec(line.slice(0, 256))?.[1];
        if (!["session_meta", "turn_context", "token_usage_record", "event_msg", "response_item"].includes(type)) return state;
        const header = line.slice(0, 512);
        if (type === "event_msg" && !/"type"\s*:\s*"(token_count|thread_settings_applied|task_started|task_complete|turn_aborted|item_started|item_completed)"/.test(header)) return state;
        if (type === "event_msg" && /"type"\s*:\s*"item_(started|completed)"/.test(header)
          && !/"type"\s*:\s*"(AgentMessage|Reasoning)"/.test(header)) return state;
        if (type === "response_item") {
          const responseKind = /"payload"\s*:\s*\{\s*"type"\s*:\s*"([^"]+)"/.exec(header)?.[1];
          if (!TOOL_ITEMS.has(responseKind)) return state;
          // Do not parse or retain tool arguments.
          const timestamp = /"timestamp"\s*:\s*"([^"]+)"/.exec(header)?.[1];
          return ingestCodex(telemetry, ROLLOUT.exec(path.basename(file))[1], state,
            { timestamp, type, payload: { type: responseKind } }, options);
        }
        let event;
        try { event = JSON.parse(line); } catch { return state; }
        return ingestCodex(telemetry, ROLLOUT.exec(path.basename(file))[1], state, event,
          { ...options, quotaProfile: fingerprint("codex-profile", profile.id), observeQuota });
      },
    };
  }));
}

module.exports = { codexSources, codexTokens, cumulativeDelta, ingestCodex };
