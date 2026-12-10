"use strict";

const { sessionRef, turnRef, requestedClient } = require("../agent-integration/agent-identity");
const { projectFromPath, INPUTS, HISTORY_DAYS } = require("./core");
const { usageReference } = require("./quota-api-reference");
const { matches, queryFilters } = require("./query");
const { timeContext } = require("../chat-clock");

const MINUTE = 60_000;
const IDLE_GAP = 10 * MINUTE;
const RECENT_ACTIVITY = 20 * MINUTE;
const liveStatuses = new Set(["running", "awaiting_approval"]);
const iso = value => Number.isFinite(value) ? new Date(value).toISOString() : null;

function latestBurst(rows, at, active) {
  if (rows.length < 2 || (active && at - rows.at(-1).at > RECENT_ACTIVITY)) return null;
  let i = rows.length - 1;
  while (i > 0 && rows[i].at - rows[i - 1].at < IDLE_GAP) i--;
  if (i === 0) return null;
  return { from: rows[i].at, rows: rows.slice(i), quietGapMs: rows[i].at - rows[i - 1].at };
}

function createTaskUsageQuery({ telemetry, getRegistrySnapshot, getLive, taskStore, getTurnDebit, locateTurn, now = Date.now }) {
  return async function queryTaskUsage(args = {}, context = {}) {
    const at = now();
    const hasWindow = args.period !== undefined || args.start !== undefined || args.end !== undefined;
    let scope = args.scope || (args.turn_id || args.task_id ? "turn" : args.project ? "project"
      : args.session ? "session" : hasWindow ? "interval" : context.agentReference ? "turn" : "current");
    const client = requestedClient(args.client, context.originalRequest);
    const family = typeof client === "string" ? client.toLowerCase().split("-")[0] : "";
    const task = args.task_id ? taskStore?.get?.(args.task_id) : null;
    const queryWindow = hasWindow
      ? telemetry.query.usage({ period: args.period, start: args.start, end: args.end }) : null;
    if (queryWindow?.status === "error") return queryWindow;
    const earliest = queryWindow ? Date.parse(queryWindow.coverage.from) : -Infinity;
    const upper = Math.min(at, queryWindow ? Date.parse(queryWindow.coverage.toExclusive) - 1 : at);
    const clock = timeContext(at);
    const queryMeta = { filters: queryFilters({ ...args, client }), ...(queryWindow ? { coverage: queryWindow.coverage } : {}) };
    const unknown = (reason, extra) => ({ status: "ok", attribution: "unknown", scope, asOf: iso(at), localAsOf: clock.now, ...queryMeta,
      ...(queryWindow ? { coverage: { ...queryWindow.coverage, state: "no_attributed_records", earliestMatching: null, latestMatching: null,
        local: { ...queryWindow.coverage.local, earliestMatching: null, latestMatching: null } } } : {}),
      reason, ...extra });
    if (args.task_id && (!task || (task.kind && scope !== "project"))) return unknown("No matching delegation record.");
    if (task && !task.kind && !task.turnId && !task.nativeEvidence?.accepted && !args.turn_id && !["interval", "session", "project"].includes(scope)) {
      return unknown("The delegation has no acknowledged execution boundary yet.", { taskId: task.taskId, taskStage: task.stage });
    }
    const raw = [...telemetry.quotaUsage()].filter(row => row.at <= at);
    const dimensions = { model: args.model, effort: args.effort, tier: args.tier, pool: args.pool, account: args.account, profile: args.profile };
    const usage = raw.filter(row => row.scope !== "turn" && INPUTS.some(key => row.tokens[key] != null) && matches(row, dimensions)
      && (!args.quotaWindow || !["reset", "last"].includes(row.quotaCounter))).sort((a, b) => a.at - b.at);
    const clientMatch = row => client ? matches(row, { client }) : row.agent !== "character";
    const externalTurn = !["project", "interval", "session"].includes(scope) && family !== "character";
    const located = externalTurn ? (context.nativeTarget || (locateTurn ? await locateTurn({ ...args, client, scope }, context) : null)) : null;
    if (located?.status === "ambiguous") return unknown(located.reason, { candidates: located.candidates });
    const target = located?.status === "ok" ? located : null;
    if (target?.fallbackFrom === "current") scope = "last_finished";
    const explicitSession = target?.identity.sessionId || args.session || (task?.sessionId && !task.kind ? task.sessionId : null);
    const selectedSession = ["character", "codex", "antigravity"].includes(family) ? sessionRef(family, explicitSession)
      : task?.client && explicitSession ? sessionRef(task.client, explicitSession) : null;
    const sessionCandidates = new Set(explicitSession && !selectedSession
      ? ["codex", "antigravity", "character"].map(client => sessionRef(client, explicitSession)).filter(Boolean) : []);

    function summarize(rows, extra) {
      const { tokens, sampledAt, sources, cacheRate, cacheCoverage } = telemetry.summarizeUsage(rows);
      const earliestMatching = rows.reduce((min, row) => Math.min(min, row.at), Infinity);
      const completeTotals = rows.every(row => [row.tokens.total, row.tokens.input, row.tokens.output].every(Number.isFinite));
      const completeCache = rows.every(row => [row.tokens.total, row.tokens.cached].every(Number.isFinite));
      const groups = new Map();
      for (const row of rows) {
        const key = JSON.stringify([row.agent, row.model, row.effort]);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(row);
      }
      return {
        status: "ok", scope, asOf: iso(at), localAsOf: clock.now, ...queryMeta,
        ...(queryWindow ? { coverage: { ...queryWindow.coverage, earliestMatching: iso(earliestMatching), latestMatching: iso(sampledAt),
          local: { ...queryWindow.coverage.local, earliestMatching: clock.format(earliestMatching)?.local ?? null,
            latestMatching: clock.format(sampledAt)?.local ?? null } } } : {}),
        ...extra, lastUsageAt: iso(sampledAt), localLastUsageAt: clock.format(sampledAt)?.local ?? null,
        usageRecords: rows.length, tokens, sources, cacheHitRate: cacheRate, cacheCoverage, apiEquivalent: usageReference(rows),
        totalExcludingCachedInput: completeCache && tokens.total >= tokens.cached ? tokens.total - tokens.cached : null,
        reportedTotalMinusInputAndOutput: completeTotals ? tokens.total - tokens.input - tokens.output : null,
        missingTokenFields: Object.fromEntries(INPUTS.map(key => [key, rows.filter(row => row.tokens[key] == null).length])),
        byExecutor: [...groups.values()].slice(0, 10).map(group => ({
          agent: group[0].agent, model: group[0].model, effort: group[0].effort, usageRecords: group.length,
          tokens: telemetry.summarizeUsage(group).tokens, apiEquivalent: usageReference(group),
        })),
      };
    }

    if (scope === "project" || scope === "interval" || scope === "session") {
      const project = args.project || (task?.cwd && projectFromPath(task.cwd).projectId);
      if (scope === "project" && !project) return unknown("An identifiable project is needed for project totals.");
      if (scope === "interval" && !queryWindow) return unknown("An interval or calendar period is needed.");
      if (scope === "session" && !explicitSession) return unknown("A specific Agent session is needed for a whole-session total.");
      const eligible = usage.filter(row => row.at >= earliest && row.at <= upper
        && (!args.client || clientMatch(row)) && (!explicitSession || row.sessionId === selectedSession || sessionCandidates.has(row.sessionId)));
      if (explicitSession && new Set(eligible.map(row => row.sessionId)).size > 1) return unknown("The session reference matches several clients. Choose the client.");
      const projectKey = typeof project === "string" && /[\\/]/.test(project) ? projectFromPath(project).projectId : project;
      const rows = projectKey ? eligible.filter(row => matches(row, { project: projectKey })) : eligible;
      if (projectKey && new Set(rows.map(row => row.projectId).filter(Boolean)).size > 1) {
        return unknown("Several directories share this project name. Choose the project path or reference.");
      }
      if (!rows.length) return unknown("No recorded usage matches the requested scope.");
      return summarize(rows, { attribution: "recorded_scope", from: iso(earliest), through: iso(upper), retentionDays: HISTORY_DAYS,
        ...(projectKey ? { projectRef: rows[0].projectId, note: "Only requests carrying this project identity are included. Unlinked center-model requests cannot be attributed." } : {}),
        ...(explicitSession ? { sessionId: rows[0].sessionId } : {}) });
    }

    const sessionMap = new Map();
    for (const row of raw) {
      if (!clientMatch(row)) continue;
      if (!sessionMap.has(row.sessionId)) sessionMap.set(row.sessionId, { sessionId: row.sessionId, client: row.agent, marks: new Map(), at: 0 });
      const info = sessionMap.get(row.sessionId);
      info.at = Math.max(info.at, row.at);
      if (!row.quotaTurn) continue;
      const turn = info.marks.get(row.quotaTurn) || { ref: row.quotaTurn, at: 0 };
      turn.at = Math.max(turn.at, row.at);
      if (row.turnBoundary === "start") turn.from = row.startedAt;
      if (row.endedAt && row.scope === "turn") { turn.to = row.endedAt; turn.status = row.turnBoundary; }
      info.marks.set(row.quotaTurn, turn);
    }
    const active = new Set();
    const registry = await Promise.resolve().then(() => getRegistrySnapshot?.()).catch(() => null);
    const live = getLive?.();
    for (const item of live?.items || []) {
      if (clientMatch(item) && item.active && at - item.at <= RECENT_ACTIVITY) active.add(item.sessionId);
    }
    for (const item of registry?.sessions || []) {
      if (!liveStatuses.has(item.status) || at - item.updatedAt > RECENT_ACTIVITY
          || !clientMatch({ agent: item.clientId, client: item.clientId })) continue;
      const id = sessionRef(item.clientId, item.rawSessionId);
      if (id) active.add(id);
    }
    const linked = new Set((context.collaborationTargets || []).map(row => {
      const record = taskStore?.get?.(row.taskId);
      return sessionRef(record?.client, record?.sessionId);
    }).filter(Boolean));

    const requestedTurn = target?.identity.nativeTurnId || args.turn_id || task?.turnId;
    if (target && !sessionMap.has(target.identity.sessionId)) {
      sessionMap.set(target.identity.sessionId, { sessionId: target.identity.sessionId, client: target.identity.client, marks: new Map(), at: 0 });
    }
    const currentEvidence = info => {
      const latest = [...info.marks.values()].sort((a, b) => b.at - a.at)[0];
      return active.has(info.sessionId) && (!latest?.to || info.at > latest.to + MINUTE);
    };
    let candidates = [...sessionMap.values()].filter(info => {
      if (explicitSession && !(info.sessionId === selectedSession || sessionCandidates.has(info.sessionId))) return false;
      return !requestedTurn || info.marks.has(turnRef(info.sessionId, requestedTurn))
        || (task && !task.kind && info.sessionId === sessionRef(task.client, task.sessionId))
        || (target && info.sessionId === target.identity.sessionId);
    });
    const chronology = info => Math.max(0, ...[...info.marks.values()].map(row => scope === "last_finished"
      ? row.to || 0 : row.from || row.to || row.at));
    if (scope === "last_finished" && !target) candidates = candidates.filter(info => chronology(info));
    if (located?.status === "unknown" && ["latest", "last_finished"].includes(scope) && !explicitSession && !requestedTurn) {
      return unknown(located.reason);
    }
    candidates.sort((a, b) => chronology(b) - chronology(a) || b.at - a.at);
    if (scope === "current" && !explicitSession && !requestedTurn) {
      candidates = candidates.filter(currentEvidence);
      const here = candidates.filter(info => linked.has(info.sessionId));
      if (here.length === 1) candidates = here;
      if (!candidates.length) {
        scope = "last_finished";
        if (located?.status === "unknown") return unknown(located.reason);
        candidates = [...sessionMap.values()].filter(info => chronology(info)).sort((a, b) => chronology(b) - chronology(a));
      }
    }
    if (!candidates.length) return unknown(scope === "current"
      ? "No active Agent session with matching local records."
      : located?.reason || "No matching local turn records.");
    if ((scope === "current" || explicitSession || requestedTurn) && candidates.length > 1) return unknown(
      "Several Agent runs match this request.", { candidates: candidates.slice(0, 6).map(info =>
        ({ sessionId: info.sessionId, client: info.client, lastObserved: iso(info.at) })) });

    const selected = candidates[0];
    const marks = [...selected.marks.values()].filter(row => scope !== "last_finished" || target || row.to)
      .sort((a, b) => scope === "last_finished" ? (b.to || 0) - (a.to || 0) : (b.from || b.to || b.at) - (a.from || a.to || a.at));
    const execution = task?.observedExecution;
    const lastMark = marks[0];
    const mark = requestedTurn ? selected.marks.get(turnRef(selected.sessionId, requestedTurn))
      : scope === "current" && lastMark?.to ? null : lastMark;
    const from = target?.nativeStartedAt ?? execution?.startedAt ?? mark?.from ?? (task && task.nativeEvidence?.accepted ? task.sentAt : null);
    const end = target?.nativeCompletedAt ?? execution?.completedAt ?? mark?.to ?? null;
    const ref = requestedTurn ? turnRef(selected.sessionId, requestedTurn) : mark?.ref;
    const sessionRows = usage.filter(row => row.sessionId === selected.sessionId && row.at >= earliest && row.at <= upper);
    const transcriptLimit = selected.client === "antigravity" && target ? (target.nativeObservedThrough ?? from) : null;
    const last = Math.min(end ?? transcriptLimit ?? upper, upper);
    const exact = ref ? sessionRows.filter(row => row.quotaTurn === ref
      && row.at <= Math.min(upper, end == null ? upper : end + MINUTE) && (!Number.isFinite(from) || row.at >= from)) : [];
    let estimated = Number.isFinite(from) ? sessionRows.filter(row => !row.quotaTurn && row.at >= from && row.at <= last) : [];
    const otherTurns = marks.some(other => other.ref !== ref && other.at >= from && (other.from ?? other.at) <= last);
    if (otherTurns) estimated = [];
    let burst = null;
    if (!requestedTurn && !exact.length && !estimated.length && !Number.isFinite(from) && !end && candidates.length === 1
        && (explicitSession || active.size <= 1)) {
      burst = latestBurst(sessionRows, at, scope === "current");
      if (scope === "current" && lastMark?.to && burst?.from <= lastMark.to) burst = null;
      estimated = burst?.rows.filter(row => !row.quotaTurn) || [];
    }
    const rows = [...exact, ...estimated];
    const native = target?.nativeUsage;
    const recordedTotal = rows.reduce((sum, row) => sum + (row.tokens.total || 0), 0);
    const nativeDimensionsVerified = (!args.model && !args.effort || target && matches(target, { model: args.model, effort: args.effort }))
      && !args.tier && !args.pool && !args.account && !args.profile;
    const useNative = !queryWindow && nativeDimensionsVerified && ((native?.scope === "native_turn_counter" && native.tokens.total >= recordedTotal)
      || (native?.scope === "observed_model_steps" && !rows.length && native.tokens));
    const measured = useNative ? [{ agent: selected.client, model: target.model, effort: target.effort,
      at: native.at, tokens: native.tokens, source: native.source }] : rows;
    if (!measured.length) return unknown("The exact run has no attributable token observations yet.", {
      identity: target?.identity || { sessionId: selected.sessionId, client: selected.client, turnRef: ref },
      nativeStatus: target?.nativeStatus, startedAt: iso(from), completedAt: iso(end),
      localTimes: { started: clock.format(from), completed: clock.format(end) },
    });
    const weakCounters = rows.filter(row => ["reset", "last"].includes(row.quotaCounter)).length;
    const quota = getTurnDebit?.({ sessionId: selected.sessionId, turnRef: ref, from, to: last }) || [];
    return summarize(measured, {
      attribution: useNative ? native.scope : estimated.length || weakCounters ? "estimated_interval" : "exact_turn_records",
      identity: { taskId: task?.taskId ?? null, sessionId: selected.sessionId, turnRef: ref ?? null, client: selected.client, ...target?.identity },
      ...(target?.fallbackFrom ? { fallbackFrom: target.fallbackFrom, note: target.note } : {}),
      nativeStatus: target?.nativeStatus,
      localTimes: { started: clock.format(from), completed: clock.format(end), lastUsage: clock.format(measured.at(-1)?.at) },
      startedAt: iso(from), completedAt: iso(end), measuredFrom: iso(measured.reduce((min, row) => Math.min(min, row.at), Infinity)),
      through: iso(last), running: Number.isFinite(end) ? false : target?.currentEvidence || active.has(selected.sessionId) ? true : null,
      attributionEvidence: {
        taggedRecords: exact.length, timeAssignedRecords: estimated.length, counterResetOrUnbasedRecords: weakCounters,
        precedingIdleGapMs: burst?.quietGapMs ?? null, concurrentObservedSessions: Math.max(0, active.size - Number(active.has(selected.sessionId))),
        coverage: "Recorded data only. Late, missing or unclassified usage can change the total.",
      },
      quota: quota.length ? { attribution: "matched_local_intervals", windows: quota } : { attribution: "unknown", windows: [] },
    });
  };
}

module.exports = { createTaskUsageQuery };
