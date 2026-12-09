"use strict";

const { fingerprint, HISTORY_DAYS, localDay } = require("./core");
const { buildUnifiedQuotaRows, buildSparkQuotaRow } = require("../quota-view-model");
const { SOURCE: agySource } = require("../antigravity-cli-quota");
const { GEMINI_CHAT_SOURCE } = require("../gemini-chat-quota");
const { GEMINI_ANTIGRAVITY_QUOTA_SOURCE } = require("../antigravity-usage-reader");
const { DAY, MINUTE, POOLS, WINDOWS, codexPool, antigravityPool, normalizeObservation } = require("./quota-observations");
const { buildCycles, groupedCycles, estimate, trend, mapMetrics, taskUsageRange, taskUsageEvidence } = require("./quota-statistics");

const OBSERVATIONS = "quota_observations";
const HISTORY = "quota_cycles";
const freshness = 25 * MINUTE;
const defaultProfile = fingerprint("codex-profile", "default");
const localSources = new Set([agySource, GEMINI_CHAT_SOURCE, GEMINI_ANTIGRAVITY_QUOTA_SOURCE]);
const basis = "Local observed subscription debit per comparable workload. Counter resolution and local coverage limit the range. Other devices or provider billing rules may contribute. New work is uncached input plus output. API equivalents use a fixed public text tariff; empirical subscription weights are unavailable.";
const poolNames = {
  codex: "Codex", "codex-spark": "Codex Spark", "antigravity-gemini": "Antigravity Gemini",
  "antigravity-claude-gpt": "Antigravity Claude/GPT", "gemini-chat": "Gemini Chat",
};
const equal = (a, b) => String(a ?? "").toLowerCase() === String(b ?? "").toLowerCase();

function createQuotaIntelligence({ store, telemetry, getQuotas, getCompletedTurns = () => [], now = Date.now }) {
  const seen = new Set();
  const archived = new Set();
  let revision = 0;
  let cache;

  function observe(input) {
    const row = normalizeObservation(input, now());
    if (!row || seen.has(row.id)) return;
    seen.add(row.id);
    if (seen.size > 20_000) seen.delete(seen.values().next().value);
    store.saveQuota(OBSERVATIONS, row);
    revision++;
  }

  function read(nowMs) {
    const key = [revision, telemetry.usageVersion(), Math.floor(nowMs / MINUTE)].join(":");
    if (cache?.key === key) return cache;
    const cutoff = localDay(nowMs, -HISTORY_DAYS + 1);
    const observations = store.readQuota(OBSERVATIONS, cutoff);
    const usage = [...telemetry.quotaUsage()];
    const tasks = new Map(getCompletedTurns(cutoff).map(task => {
      const session = fingerprint("codex", task.sessionId.toLowerCase());
      return [fingerprint(session, "turn", task.turnId), task];
    }));
    const live = buildCycles(observations, usage, tasks, nowMs);
    const history = store.readQuota(HISTORY, nowMs - 400 * DAY);
    // Once early observations age out, the last complete archived cycle wins.
    const merged = new Map(history.map(cycle => [cycle.id, cycle]));
    for (const cycle of live) {
      if (!merged.has(cycle.id) || cycle.reset - cycle.minutes * MINUTE >= cutoff) merged.set(cycle.id, cycle);
    }
    const cycles = [...merged.values()];
    const byPool = new Map();
    for (const row of observations) {
      const key = row.pool + ":" + row.minutes;
      const list = byPool.get(key) || [];
      list.push(row);
      byPool.set(key, list);
    }
    for (const list of byPool.values()) list.sort((a, b) => b.at - a.at);
    cache = { key, cycles, live, byPool, cutoff, taskEvidence: taskUsageEvidence(usage, tasks) };
    return cache;
  }

  function maintain() {
    const at = now();
    const { cutoff, live } = read(at);
    for (const cycle of live) {
      if (!cycle.reset || cycle.reset > at - 2 * DAY || cycle.reset - cycle.minutes * MINUTE < cutoff
          || !cycle.samples.length || archived.has(cycle.id)) continue;
      const samples = cycle.samples.map(({ sessions, turns, matchedTask, ...sample }) => sample);
      store.saveQuota(HISTORY, { ...cycle, samples });
      archived.add(cycle.id);
    }
    if (archived.size > 24_000) archived.clear();
  }

  function report(args = {}, { internal = false } = {}) {
    const at = now();
    const days = args.days ?? 30;
    const compareDays = args.compare_days ?? (days === 7 ? 7 : 30);
    const baselineEnd = args.baseline_end == null ? null : Date.parse(args.baseline_end);
    const modes = ["summary", "models", "history"];
    const view = args.view ?? "summary";
    const minutes = args.window === "weekly" ? 10080 : args.window === "short" ? 300 : null;
    const pool = args.pool ?? "all";
    if (!Number.isInteger(days) || days < 1 || days > 365 || ![7, 30, 90].includes(compareDays)
        || (baselineEnd !== null && (!Number.isFinite(baselineEnd) || baselineEnd > at - compareDays * DAY))
        || !modes.includes(view) || (pool !== "all" && pool !== "antigravity" && !POOLS.includes(pool))
        || (args.window && !minutes && args.window !== "all")) {
      return { status: "error", error: "Use a named pool, short or weekly, 1–365 history days, and an optional baseline ending before the comparison period." };
    }
    const data = read(at);
    const sourceQuotas = getQuotas();
    const localQuotas = sourceQuotas.filter(row => !row.sourceKey || localSources.has(row.sourceKey));
    const unified = new Map([...buildUnifiedQuotaRows(localQuotas, at), buildSparkQuotaRow(localQuotas, at)].map(row => [row.id, row]));
    const windows = [];
    const comparisonFamily = [];
    for (const id of POOLS) {
      if (id === "codex-spark" && pool !== id && !data.byPool.has(id + ":300") && !data.byPool.has(id + ":10080")) continue;
      for (const duration of WINDOWS) {
        const points = data.byPool.get(id + ":" + duration) || [];
        const isNative = row => (row.source === "codex-rollout" && row.scope === defaultProfile)
          || row.source === "agy-cli";
        const native = points.find(isNative);
        const stream = native?.stream ?? data.cycles.filter(c => c.pool === id && c.minutes === duration && isNative(c))
          .sort((a, b) => b.at - a.at)[0]?.stream;
        const display = unified.get(id);
        const slot = duration === 300 ? display?.shortWindow : display?.weeklyWindow;
        const displayed = slot?.kind === "value" && !slot.stale && !slot.expired && slot.windowMinutes === duration;
        const live = displayed ? points.find(row => row.reset === slot.resetAt && Math.round(row.used) === Math.round(slot.usedPercent)
          && at - row.at <= freshness && (row.source !== "agy-cli" || display.providerKey === "antigravityCliQuota")) : null;
        const current = displayed ? {
          usedPercent: live?.used ?? slot.usedPercent, remainingPercent: live ? 100 - live.used : slot.remaining,
          resetAt: slot.resetAt ?? null, at: live?.at ?? slot.lastSeenAt, source: live?.source || display.source || null,
        } : null;
        const period = data.cycles.filter(cycle => cycle.pool === id && cycle.minutes === duration && cycle.stream === stream);
        const coverage = period.filter(cycle => cycle.at >= at - days * DAY);
        const totals = coverage.reduce((out, cycle) => {
          for (const [issue, count] of Object.entries(cycle.issues)) out[issue] = (out[issue] ?? 0) + count;
          return out;
        }, {});
        const eligible = coverage.map(cycle => ({ ...cycle, samples: cycle.samples.filter(s => s.from >= at - days * DAY) }));
        const groups = groupedCycles(eligible)
          .filter(group => matches(group[0].workload, args))
          .map(group => {
            const value = estimate(group, at);
            // A Codex RPC reading can refresh an estimate only if a fresh native
            // reading identifies the same account and corroborates percentage and boundary.
            const agrees = native && current && Number.isFinite(current.resetAt) && native.reset === current.resetAt
              && at - native.at <= freshness && Math.abs(native.used - current.usedPercent) <= native.quantum;
            const paired = value.fullCapacity && agrees && native.reset > at;
            const taskRange = taskUsageRange(group, data.taskEvidence);
            const similarTask = value.similarTaskSpend || (taskRange && value.fullCapacity ? {
              ...taskRange, percent: {
                low: taskRange.tokens.low / value.tokensPerPercent.gross.high,
                high: taskRange.tokens.high / value.tokensPerPercent.gross.low,
              }, basis: "native completed turn usage and calibrated gross tokens",
            } : null);
            const remaining = paired ? mapMetrics(value.fullCapacity, current.remainingPercent / 100) : null;
            return { ...value, remaining, similarTask,
              remainingSimilarTasks: paired && similarTask && similarTask.percent.low > 0 ? {
                low: Math.floor(current.remainingPercent / similarTask.percent.high),
                high: Math.floor(current.remainingPercent / similarTask.percent.low),
              } : null };
          })
          .sort((a, b) => Number(Boolean(b.fullCapacity)) - Number(Boolean(a.fullCapacity)) || b.windows - a.windows || b.samples - a.samples);
        const comparisons = groupedCycles(period).map(group => trend(group, at, compareDays, baselineEnd));
        comparisonFamily.push(...comparisons);
        const applicable = !args.model && !args.effort && !args.tier && !args.task_type ? comparisons
          : comparisons.filter(value => matches(value.comparable, args) && (!args.task_type || equal(value.comparable.taskType, args.task_type)));
        const observations = points.filter(row => row.at >= at - days * DAY
          && (row.source !== "codex-rollout" || row.stream === stream));
        const rejectedPoints = coverage.reduce((sum, cycle) => sum + (cycle.rejectedPoints?.debit_without_local_usage ?? 0), 0);
        const valid = eligible.reduce((n, c) => n + c.samples.filter(s => matches(s, args)).length, 0);
        const requiredData = id === "gemini-chat" ? "No matching native Gemini Chat token telemetry."
          : id.startsWith("antigravity-") ? "Needs same-client CLI usage and quota. Desktop and IDE account linkage remains unverified."
            : "Needs repeated same-account, same-reset quota movement with comparable local usage.";
        if ((pool === "all" || pool === id || (pool === "antigravity" && id.startsWith("antigravity-")))
            && (!minutes || minutes === duration)) {
          windows.push({ pool: id, name: poolNames[id], minutes: duration, current, groups, comparisons: applicable,
            coverage: { observations: observations.length, validSamples: valid, sources: [...new Set(observations.map(row => row.source))],
              observedFrom: observations.length ? observations.at(-1).at : null,
              observedThrough: observations[0]?.at ?? null, unexplainedDebitPoints: Number(rejectedPoints.toFixed(2)),
              issues: totals, requiredData } });
        }
      }
    }
    const threshold = 0.05 / Math.max(1, comparisonFamily.filter(item => item.p !== undefined).length);
    for (const window of windows) {
      for (const comparison of window.comparisons) {
        if (comparison.p <= threshold && comparison.separates && Math.abs(comparison.changePercent) >= 25
            && comparison.counts.baseline >= 5 && comparison.counts.recent >= 5) {
          comparison.status = comparison.changePercent < 0 ? "possible_decrease" : "possible_increase";
        }
        comparison.confidence = comparison.status.startsWith("possible") ? "moderate" : "limited";
        comparison.adjustedThreshold = threshold;
        comparison.coverageIssues = window.coverage.issues;
      }
      window.comparisons.sort((a, b) => Number(b.status.startsWith("possible")) - Number(a.status.startsWith("possible"))
        || Math.min(b.counts.baseline, b.counts.recent) - Math.min(a.counts.baseline, a.counts.recent));
    }
    if (internal) return { windows };
    const onePool = pool !== "all" && pool !== "antigravity";
    const limit = Math.max(1, Math.min(onePool ? 4 : 2, Number.isInteger(args.limit) ? args.limit : 2));
    return { status: "ok", asOf: at, basis, days, compareDays, windows: windows.map(({ groups, comparisons, ...window }) => {
      const best = groups[0];
      return { ...window, estimate: best ? (view === "summary" ? concise(best) : undefined) : null,
        ...(view === "models" ? { groups: groups.slice(0, limit) } : {}),
        ...(view === "history" ? { comparisons: comparisons.slice(0, limit) } : {}),
        ...(args.expected_tokens > 0 && best?.remaining?.gross ? { expectedWork: {
          grossTokens: args.expected_tokens, pressure: args.expected_tokens > best.remaining.gross.high ? "above_range"
            : args.expected_tokens > best.remaining.gross.low ? "within_uncertainty" : "below_range",
        } } : {}),
        ...(view === "summary" ? { change: comparisons[0]?.status ?? "insufficient",
          changePercent: comparisons[0]?.changePercent ?? null } : {}),
      };
    }) };
  }

  function advisory({ client, model, effort, capability, pool }) {
    const id = pool || (client === "codex" ? codexPool(model) : antigravityPool(model));
    if (!id || !model || !effort) return [];
    const { windows } = report({ pool: id, model, effort }, { internal: true });
    return windows.flatMap(({ minutes, current, groups }) => {
      if (!current) return [];
      const supported = groups.filter(item => item.remaining && item.confidence !== "insufficient");
      const exact = supported.filter(item => item.taskType === capability);
      const cohort = exact.length === 1 ? exact[0] : !exact.length && supported.length === 1 ? supported[0] : null;
      return [{
        minutes, remainingPercent: current.remainingPercent, resetAt: current.resetAt,
        ...(cohort ? {
          confidence: cohort.confidence, windows: cohort.windows,
          grossTokensPerPercent: cohort.tokensPerPercent.gross, remainingGrossTokens: cohort.remaining.gross,
          similarTaskPercent: cohort.taskType === capability ? cohort.similarTask?.percent ?? null : null,
          possibleOverrun: cohort.taskType === capability && cohort.similarTask
            ? cohort.similarTask.percent.high > current.remainingPercent : null,
        } : { confidence: "insufficient" }),
      }];
    });
  }

  return { observe, maintain, report, advisory };
}

function matches(work, args) {
  return (!args.model || equal(args.model, work.model)) && (!args.effort || equal(args.effort, work.effort))
    && (!args.tier || equal(args.tier, work.tier)) && (!args.task_type || equal(args.task_type, work.taskType));
}

function concise(value) {
  return {
    model: value.model, effort: value.effort, tier: value.tier, workload: value.workload,
    samples: value.samples, windows: value.windows, from: value.from, through: value.through, confidence: value.confidence,
    tokensPerPercent: value.tokensPerPercent, fullCapacity: value.fullCapacity && {
      gross: value.fullCapacity.gross, newWork: value.fullCapacity.newWork,
    }, remaining: value.remaining && { gross: value.remaining.gross, newWork: value.remaining.newWork },
    apiReference: value.apiReference, similarTask: value.similarTask, remainingSimilarTasks: value.remainingSimilarTasks,
  };
}

module.exports = { createQuotaIntelligence, poolNames };
