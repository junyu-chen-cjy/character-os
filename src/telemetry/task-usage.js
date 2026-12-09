"use strict";

const { CODEX_THREAD_ID_RE } = require("../codex-thread-id");
const { fingerprint, projectFromPath, INPUTS, HISTORY_DAYS } = require("./core");
const { referenceValue } = require("./quota-api-reference");
const { matches } = require("./query");

const MINUTE = 60_000;
const IDLE_GAP = 10 * MINUTE;
const RECENT_ACTIVITY = 20 * MINUTE;
const OPAQUE = /^[a-f0-9]{32}$/;
const liveStatuses = new Set(["running", "awaiting_approval"]);
const iso = value => Number.isFinite(value) ? new Date(value).toISOString() : null;

function sessionRef(client, value) {
  if (typeof value !== "string" || !value.trim()) return null;
  const id = value.trim().toLowerCase().replace(/^(?:codex|antigravity)(?::(?:cli|desktop))?:/, "");
  if (OPAQUE.test(id)) return id;
  if (client === "character") return fingerprint("character", id);
  return CODEX_THREAD_ID_RE.test(id) && ["codex", "antigravity"].includes(client) ? fingerprint(client, id) : null;
}

function turnRef(session, turn) {
  return session && turn ? (OPAQUE.test(turn) ? turn : fingerprint(session, "turn", turn)) : null;
}

function latestBurst(rows, at, active) {
  if (rows.length < 2 || (active && at - rows.at(-1).at > RECENT_ACTIVITY)) return null;
  let i = rows.length - 1;
  while (i > 0 && rows[i].at - rows[i - 1].at < IDLE_GAP) i--;
  if (i === 0) return null;
  return { from: rows[i].at, rows: rows.slice(i), quietGapMs: rows[i].at - rows[i - 1].at };
}

function apiEquivalent(rows) {
  const priced = rows.map(row => row.model && referenceValue(row.model, row.tokens, null)).filter(Boolean);
  if (!priced.length) return null;
  return {
    usd: priced.length === rows.length ? priced.reduce((sum, item) => sum + item.usd, 0) : null,
    pricedRecords: priced.length, totalRecords: rows.length, tariff: priced[0].tariff,
    sources: [...new Set(priced.map(item => item.source))],
    basis: "Fixed public standard text rates for recorded uncached input, cached input and output. Reasoning is part of output when reported.",
  };
}

function createTaskUsageQuery({ telemetry, getRegistrySnapshot, getLive, taskStore, getTurnDebit, now = Date.now }) {
  return async function queryTaskUsage(args = {}, context = {}) {
    const at = now();
    const scope = args.scope || (args.turn_id || args.task_id ? "turn" : args.project ? "project"
      : args.start || args.end || args.period ? "interval" : "current");
    const family = typeof args.client === "string" ? args.client.toLowerCase().split("-")[0] : "";
    const task = args.task_id ? taskStore?.get?.(args.task_id) : null;
    const queryWindow = args.period || args.start || args.end
      ? telemetry.query.usage({ period: args.period, start: args.start, end: args.end }) : null;
    if (queryWindow?.status === "error") return queryWindow;
    const earliest = queryWindow ? Date.parse(queryWindow.coverage.from) : -Infinity;
    const upper = Math.min(at, queryWindow ? Date.parse(queryWindow.coverage.toExclusive) - 1 : at);
    const unknown = (reason, extra) => ({ status: "ok", attribution: "unknown", scope, asOf: iso(at), reason, ...extra });
    if (args.task_id && (!task || (task.kind && scope !== "project"))) return unknown("No matching delegation record.");
    if (task && !task.kind && !task.turnId && !task.nativeEvidence?.accepted && !args.turn_id && !["interval", "session", "project"].includes(scope)) {
      return unknown("The delegation has no acknowledged execution boundary yet.", { taskId: task.taskId, taskStage: task.stage });
    }
    const raw = [...telemetry.quotaUsage()].filter(row => row.at <= at);
    const usage = raw.filter(row => row.scope !== "turn" && INPUTS.some(key => row.tokens[key] != null)).sort((a, b) => a.at - b.at);
    const clientMatch = row => args.client ? matches(row, { client: args.client }) : row.agent !== "character";
    const explicitSession = args.session || (task?.sessionId && !task.kind ? task.sessionId : null);
    const selectedSession = ["character", "codex", "antigravity"].includes(family) ? sessionRef(family, explicitSession)
      : task?.client && explicitSession ? sessionRef(task.client, explicitSession) : null;
    const sessionCandidates = new Set(explicitSession && !selectedSession
      ? ["codex", "antigravity", "character"].map(client => sessionRef(client, explicitSession)).filter(Boolean) : []);

    function summarize(rows, extra) {
      const { tokens, sampledAt, sources } = telemetry.summarizeUsage(rows);
      const completeTotals = rows.every(row => [row.tokens.total, row.tokens.input, row.tokens.output].every(Number.isFinite));
      const groups = new Map();
      for (const row of rows) {
        const key = JSON.stringify([row.agent, row.model, row.effort]);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(row);
      }
      return {
        status: "ok", scope, asOf: iso(at), ...extra, lastUsageAt: iso(sampledAt),
        usageRecords: rows.length, tokens, sources, apiEquivalent: apiEquivalent(rows),
        reportedTotalMinusInputAndOutput: completeTotals ? tokens.total - tokens.input - tokens.output : null,
        missingTokenFields: Object.fromEntries(INPUTS.map(key => [key, rows.filter(row => row.tokens[key] == null).length])),
        byExecutor: [...groups.values()].slice(0, 10).map(group => ({
          agent: group[0].agent, model: group[0].model, effort: group[0].effort, usageRecords: group.length,
          tokens: telemetry.summarizeUsage(group).tokens, apiEquivalent: apiEquivalent(group),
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

    const requestedTurn = args.turn_id || task?.turnId;
    const currentEvidence = info => {
      const latest = [...info.marks.values()].sort((a, b) => b.at - a.at)[0];
      return active.has(info.sessionId) && (!latest?.to || info.at > latest.to + MINUTE);
    };
    let candidates = [...sessionMap.values()].filter(info => {
      if (explicitSession && !(info.sessionId === selectedSession || sessionCandidates.has(info.sessionId))) return false;
      return !requestedTurn || info.marks.has(turnRef(info.sessionId, requestedTurn))
        || (task && !task.kind && info.sessionId === sessionRef(task.client, task.sessionId));
    }).sort((a, b) => b.at - a.at);
    if (scope === "current" && !explicitSession && !requestedTurn) {
      candidates = candidates.filter(currentEvidence);
      const here = candidates.filter(info => linked.has(info.sessionId));
      if (here.length === 1) candidates = here;
    }
    if (!candidates.length) return unknown(scope === "current"
      ? "No active Agent session with matching local records. Use latest for the most recent recorded work."
      : "No matching local turn records.");
    if ((scope === "current" || explicitSession || requestedTurn) && candidates.length > 1) return unknown(
      "Several Agent runs match this request.", { candidates: candidates.slice(0, 6).map(info =>
        ({ sessionId: info.sessionId, client: info.client, lastObserved: iso(info.at) })) });

    const selected = candidates[0];
    const marks = [...selected.marks.values()].sort((a, b) => b.at - a.at);
    const execution = task?.observedExecution;
    const lastMark = marks[0];
    const mark = requestedTurn ? selected.marks.get(turnRef(selected.sessionId, requestedTurn))
      : scope === "current" && lastMark?.to ? null : lastMark;
    const from = execution?.startedAt ?? mark?.from ?? (task && task.nativeEvidence?.accepted ? task.sentAt : null);
    const end = execution?.completedAt ?? mark?.to ?? null;
    const ref = requestedTurn ? turnRef(selected.sessionId, requestedTurn) : mark?.ref;
    const sessionRows = usage.filter(row => row.sessionId === selected.sessionId && row.at >= earliest && row.at <= upper);
    const last = Math.min(end ?? upper, upper);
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
    if (!rows.length) return unknown("No token observations can be assigned to this run yet.", {
      sessionId: selected.sessionId, client: selected.client, turnRef: ref, startedAt: iso(from), completedAt: iso(end),
    });
    const weakCounters = rows.filter(row => ["reset", "last"].includes(row.quotaCounter)).length;
    const quota = getTurnDebit?.({ sessionId: selected.sessionId, turnRef: ref, from, to: last }) || [];
    return summarize(rows, {
      attribution: estimated.length || weakCounters ? "estimated_interval" : "exact_turn_records",
      identity: { taskId: task?.taskId ?? null, sessionId: selected.sessionId, turnRef: ref ?? null, client: selected.client },
      startedAt: iso(from), completedAt: iso(end), measuredFrom: iso(rows.reduce((min, row) => Math.min(min, row.at), Infinity)),
      through: iso(last), running: Number.isFinite(end) ? false : active.has(selected.sessionId) ? true : null,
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
