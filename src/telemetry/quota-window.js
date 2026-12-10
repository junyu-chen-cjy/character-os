"use strict";

const { usagePool, reconcileTokens } = require("./usage-dimensions");
const { usageReference } = require("./quota-api-reference");
const { timeContext } = require("../chat-clock");

const MINUTE = 60_000;
const RESET_JITTER = 2000;
const iso = milliseconds => new Date(milliseconds).toISOString();
const failure = (code, error) => ({ status: "error", code, error });

function selectQuotaWindow(points, { at, minutes, pool, resetAt, account, plan, defaultProfile }) {
  const duration = minutes * MINUTE;
  const codex = pool === "codex" || pool === "codex-spark";
  const candidates = points.filter(row => row.reset && row.at <= at
    && (resetAt != null ? Math.abs(row.reset - resetAt) <= RESET_JITTER : row.reset > at && at >= row.reset - duration)
    && (!account || row.account === account) && (!plan || row.plan === plan));
  const native = candidates.filter(row => row.source === "codex-rollout" && row.account && row.scope
    && (account || row.scope === defaultProfile));
  if (codex && new Set(native.map(row => row.account)).size > 1) {
    return failure("ambiguous_quota_account", "Multiple verified accounts have this window. Use an opaque account reference to select one.");
  }
  const latest = codex ? native[0] || (!account && !plan ? candidates[0] : null) : candidates[0];
  if (!latest) return failure("quota_window_unavailable", "No observed window matches the pool, reset, or verified subscription selector. Use quota summary for the current meter.");
  const verified = codex && native.includes(latest);
  const from = latest.reset - duration;
  const clock = timeContext(at);
  const sameWindow = candidates.filter(row => row.stream === latest.stream && row.at >= from && row.at < latest.reset
    && Math.abs(row.reset - latest.reset) <= RESET_JITTER).reverse();
  const earlier = [];
  for (const row of points) {
    if (!row.reset || row.stream !== latest.stream || row.reset > from + RESET_JITTER
      || earlier.some(reset => Math.abs(reset - row.reset) <= RESET_JITTER)) continue;
    earlier.push(row.reset);
    if (earlier.length === 4) break;
  }
  return { status: "ok", latest, points: sameWindow, from, to: Math.min(latest.reset, at + 1), verified,
    window: { pool, minutes, account: verified ? latest.account : null, plan: verified ? latest.plan : null,
      accountVerified: verified, from: iso(from), resetAt: iso(latest.reset), state: latest.reset > at ? "open" : "closed",
      localFrom: clock.format(from).local, localResetAt: clock.format(latest.reset).local,
      startBasis: "native_reset_minus_reported_window_duration", source: latest.source, previousNonOverlappingResets: earlier.map(iso),
      meter: { at: iso(latest.at), localAt: clock.format(latest.at).local, usedPercent: latest.used, remainingPercent: 100 - latest.used,
        stale: latest.reset > at && at - latest.at > 25 * MINUTE } } };
}

function accountWindowUsage(selection, telemetry, at) {
  const { latest, points, verified, window } = selection;
  const clock = timeContext(at);
  const common = { status: "ok", asOf: iso(at), window, timeZone: clock.now.timeZone, utcOffset: clock.now.offset,
    confidence: "insufficient", projection: null };
  if (!verified) return { ...common, reason: "This meter has no verified subscription account link to local usage." };
  const settled = points.filter(row => row.at <= at - 3 * MINUTE);
  const first = settled[0];
  const last = settled.at(-1);
  if (!first || first === last || last.at <= first.at) return { ...common, reason: "Two settled observations in the same window are required." };

  const observed = { fromExclusive: iso(first.at), throughInclusive: iso(last.at), observations: settled.length,
    localFromExclusive: clock.format(first.at).local, localThroughInclusive: clock.format(last.at).local,
    startUsedPercent: first.used, endUsedPercent: last.used, debitPoints: last.used - first.used,
    resolutionPoints: first.quantum + last.quantum, maxObservationGapMinutes: 0, counterReversals: 0 };
  let high = first.used;
  for (const [index, row] of settled.entries()) {
    if (index) observed.maxObservationGapMinutes = Math.max(observed.maxObservationGapMinutes, (row.at - settled[index - 1].at) / MINUTE);
    if (high - row.used > row.quantum + first.quantum) observed.counterReversals++;
    high = Math.max(high, row.used);
  }
  observed.maxObservationGapMinutes = Math.round(observed.maxObservationGapMinutes);
  const rows = [];
  const excluded = {};
  let recordedBeforeBaseline = 0;
  for (const row of telemetry.quotaUsage()) {
    if (row.at < selection.from || row.at > last.at || row.scope === "turn" || row.agent !== "codex"
      || row.quotaNonSubscription || !Object.values(row.tokens).some(Number.isFinite)) continue;
    const pool = usagePool(row);
    if (pool && pool !== window.pool) continue;
    if (row.quotaAccount && row.quotaAccount !== latest.account || row.quotaProfile && row.quotaProfile !== latest.scope) continue;
    if (row.at <= first.at) {
      recordedBeforeBaseline++;
      continue;
    }
    const reason = !row.quotaAccount || !row.quotaProfile ? "unverifiedAccount" : !pool ? "unknownPool"
      : row.quotaCounter === "reset" || row.quotaCounter === "last" ? "unresolvedCounterBoundary" : null;
    if (reason) excluded[reason] = (excluded[reason] ?? 0) + 1;
    else rows.push(row);
  }
  const { tokens, sampledAt, sources, cacheCoverage, cacheRate } = telemetry.summarizeUsage(rows);
  const apiEquivalent = usageReference(rows);
  const difference = [tokens.total, tokens.input, tokens.output].every(Number.isFinite)
    ? tokens.total - tokens.input - tokens.output : null;
  const result = { ...common, observed, coverage: { usageRecords: rows.length, excluded, recordedBeforeBaseline,
    latestUsage: sampledAt ? iso(sampledAt) : null, sources, externalUsageUnobserved: true },
    usage: { tokens, reportedTotalMinusInputAndOutput: difference, pairedTokenReconciliation: reconcileTokens(rows),
      cacheCoverage, cacheHitRate: cacheRate, apiEquivalent } };
  const pointsUsed = observed.debitPoints;
  const low = pointsUsed - observed.resolutionPoints;
  const highBound = Math.min(100, pointsUsed + observed.resolutionPoints);
  if (!rows.length || pointsUsed < 5 || low <= 0 || last.used >= 100 || observed.counterReversals) {
    return { ...result, reason: "The aligned observations do not support extrapolation. Need at least five rising, unsaturated percentage points and verified local usage." };
  }
  const scale = (value, points) => Number.isFinite(value) ? {
    estimate: significant(value / pointsUsed * points), low: significant(value / highBound * points), high: significant(value / low * points),
  } : null;
  const monthlyWindows = window.minutes === 10080 ? 30 / 7 : null;
  const priced = apiEquivalent?.pricedSubtotalUSD;
  const remaining = 100 - latest.used;
  return { ...result, confidence: "limited", projection: {
    basis: "Local observed workload scaled by measured debit. Bounds reflect percent quantization only. Missing or external usage can change the result; price projections only cover priced rows. Independent short cycles constrain the actual usable amount.",
    coverage: Object.keys(excluded).length || apiEquivalent?.unpricedRecords ? "verified_subset" : "verified_local_usage",
    tokensPerPoint: scale(tokens.total, 1), fullWindowTokens: scale(tokens.total, 100), remainingTokens: scale(tokens.total, remaining),
    pricedUSDPerPoint: scale(priced, 1), fullWindowPricedUSD: scale(priced, 100), remainingPricedUSD: scale(priced, remaining),
    fourWeekTokens: window.minutes === 10080 ? scale(tokens.total, 400) : null,
    fourWeekPricedUSD: window.minutes === 10080 ? scale(priced, 400) : null,
    monthlyWindows, monthlyTokens: monthlyWindows ? scale(tokens.total, 100 * monthlyWindows) : null,
    monthlyPricedUSD: monthlyWindows ? scale(priced, 100 * monthlyWindows) : null,
  } };
}

function significant(value) {
  return Number(value.toPrecision(4));
}

module.exports = { selectQuotaWindow, accountWindowUsage };
