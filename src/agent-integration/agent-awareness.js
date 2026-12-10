"use strict";

const { createCodexRolloutReader } = require("./codex-rollout-turns");
const { readCodexTurns } = require("./codex-adapter");
const { readAntigravityTurns } = require("./antigravity-turns");
const { nativeSessionId, sessionRef, turnIdentity, requestedClient } = require("./agent-identity");
const { timeContext } = require("../chat-clock");

const ACTIVE = new Set(["running", "awaiting_approval"]);
const ENDED = new Set(["completed", "interrupted", "failed", "quota_exhausted"]);
const RECENT = 3 * 60_000;
const currentOrder = row => row.turn.startedAt || row.turn.lastObservedAt || row.turn.answerAt || row.turn.completedAt || 0;

function createAgentAwareness({ registry, taskStore, profiles, getLive = () => null, now = Date.now,
  rollout = createCodexRolloutReader({ profiles, now }), readCodex = readCodexTurns, readAntigravity = readAntigravityTurns } = {}) {
  async function locate(args = {}, context = {}, { excerptScope } = {}) {
    const signal = context.signal;
    signal?.throwIfAborted();
    const at = now();
    const requested = args.scope || "latest";
    const supplied = args.session_key || args.session;
    const requestedTurn = args.turn_id || (requested === "turn" && !supplied ? context.agentReference?.nativeTurnId : null);
    const task = args.task_id ? taskStore?.get?.(args.task_id) : null;
    const selected = supplied || task?.sessionId || (requested === "turn" ? context.agentReference?.nativeSessionId : null);
    const client = requestedClient(args.client, context.originalRequest)
      || task?.client || (requested === "turn" ? context.agentReference?.client : "") || "";
    const family = client.toLowerCase().split("-")[0];
    const clientKind = client === "codex-cli" ? "cli" : client === "codex-desktop" ? "desktop" : null;
    const clients = ["codex", "antigravity"].filter(client => !family || family === client);
    if (!clients.length) return { status: "unknown", reason: "This client has no external native turn reader." };
    const discoveryScope = excerptScope ? "metadata" : undefined;
    const readTurns = (source, id, limit, scope, turnId) => source === "codex"
      ? readCodex(id, limit, { signal, excerptScope: scope, turnId })
      : readAntigravity(id, limit, undefined, { excerptScope: scope, turnId });
    const [snapshot, recentCodex] = await Promise.all([
      Promise.resolve().then(() => registry?.refresh()).catch(() => null),
      clients.includes("codex") && !nativeSessionId(selected) ? rollout.recent({ signal, excerptScope: discoveryScope }).catch(() => []) : [],
    ]);
    signal?.throwIfAborted();
    const nativeKey = nativeSessionId(selected);
    const exactSession = session => !selected || nativeSessionId(session.rawSessionId) === nativeKey && Boolean(nativeKey)
      || session.key === selected || sessionRef(session.clientId, session.rawSessionId) === selected;
    const known = (snapshot?.sessions || []).filter(s => clients.includes(s.clientId) && !s.isBlankDraft
      && nativeSessionId(s.rawSessionId) && !s.host && !s.wslDistro && exactSession(s))
      .sort((a, b) => Number(ACTIVE.has(b.status)) - Number(ACTIVE.has(a.status)) || (b.updatedAt || 0) - (a.updatedAt || 0));
    const local = recentCodex.filter(row => exactSession({ ...row, clientId: "codex" }))
      .filter(row => !clientKind || row.kind === clientKind);
    const bySession = new Map();
    const keyOf = (client, id) => client + ":" + id;
    for (const row of local) bySession.set(keyOf("codex", row.rawSessionId), { ...row, clientId: "codex" });
    for (const session of known) {
      const id = nativeSessionId(session.rawSessionId);
      const key = keyOf(session.clientId, id);
      const stored = bySession.get(key);
      bySession.set(key, { ...session, ...stored, registryStatus: session.status, updatedAt: session.updatedAt, rawSessionId: id });
    }
    if (selected && nativeKey && !bySession.size && clients.length === 1) {
      bySession.set(keyOf(clients[0], nativeKey), { clientId: clients[0], rawSessionId: nativeKey });
    }
    const reads = [...bySession.values()].filter(s => !s.turns
      && (selected || s.clientId === "antigravity" || ACTIVE.has(s.registryStatus))).slice(0, 4);
    if (!reads.length && !local.length && !selected) {
      const last = known.find(s => s.clientId === "codex");
      if (last) reads.push(bySession.get(keyOf("codex", nativeSessionId(last.rawSessionId))));
    }
    await Promise.all(reads.map(async session => {
      try {
        session.turns = await readTurns(session.clientId, session.rawSessionId,
          session.clientId === "codex" ? 8 : 5, discoveryScope);
      } catch {}
    }));
    signal?.throwIfAborted();
    const liveSessions = new Set((getLive()?.items || []).filter(row => row.active && at - row.at <= RECENT).map(row => row.sessionId));
    const all = [...bySession.values()].flatMap(session => (session.turns || []).map((turn, index) => ({
      session, turn, identity: turnIdentity(session.clientId, session.rawSessionId, turn.turnId),
      latestInSession: index === 0,
    })));
    const matches = all.filter(row => (!clientKind || (row.turn.clientKind ?? row.session.kind) === clientKind)
      && (!requestedTurn || row.identity.nativeTurnId === requestedTurn || row.identity.turnRef === requestedTurn));
    const current = matches.filter(({ identity, session, turn, latestInSession }) => latestInSession
      && !ENDED.has(turn.status) && turn.status !== "reply_observed"
      && (turn.status === "inProgress" || ACTIVE.has(session.registryStatus) || liveSessions.has(identity.sessionId))
      && at - Math.max(session.updatedAt || 0, turn.lastObservedAt || 0, turn.startedAt || 0) <= RECENT);
    const unclosed = matches.filter(({ session, turn, latestInSession }) => latestInSession && !ENDED.has(turn.status)
      && turn.status !== "reply_observed" && turn.startedAt && at - (turn.lastObservedAt || turn.startedAt) < 90_000
      && !(session.registryStatus === "idle" && session.updatedAt >= (turn.lastObservedAt || turn.startedAt)));
    let eligible;
    let fallbackFrom;
    switch (requested) {
      case "current":
        eligible = current.length ? current : unclosed;
        if (!eligible.length) { fallbackFrom = "current"; eligible = matches.filter(row => ENDED.has(row.turn.status) && row.turn.completedAt); }
        break;
      case "last_finished": eligible = matches.filter(row => ENDED.has(row.turn.status) && row.turn.completedAt); break;
      default: eligible = matches; break;
    }
    eligible.sort((a, b) => requested === "last_finished" || fallbackFrom
      ? b.turn.completedAt - a.turn.completedAt : currentOrder(b) - currentOrder(a));
    if (!eligible.length) return { status: "unknown", reason: requested === "last_finished"
      ? "No native terminal event was available in the inspected sessions."
      : "No matching native turn was available from Codex rollout/App Server or Antigravity local transcript.",
    checked: { clients, registry: Boolean(snapshot), sessions: bySession.size }, asOf: timeContext(at).now };
    if (requested === "current" && eligible.length > 1 && !fallbackFrom && !selected) return {
      status: "ambiguous", reason: "More than one active session has native evidence.",
      candidates: eligible.slice(0, 5).map(row => ({ identity: row.identity, startedAt: timeContext(at).format(row.turn.startedAt) })),
    };
    const best = eligible[0];
    const recentReply = !excerptScope && matches.filter(row => row.identity.nativeSessionId === best.identity.nativeSessionId && row.turn.answer)
      .sort((a, b) => currentOrder(b) - currentOrder(a))[0];
    const { turn, identity, session } = best;
    const excerpt = excerptScope ? (await readTurns(identity.client, identity.nativeSessionId, 1, excerptScope, identity.nativeTurnId)
      .catch(() => [])).find(row => row.turnId === identity.nativeTurnId) : turn;
    signal?.throwIfAborted();
    const clock = timeContext(at);
    const endedAt = turn.completedAt || (current.includes(best) ? at : null);
    const related = task || (taskStore?.list?.() || []).find(row => row.client === identity.client
      && nativeSessionId(row.sessionId) === identity.nativeSessionId && row.turnId === identity.nativeTurnId);
    return {
      status: "ok", identity, clientKind: turn.clientKind ?? session.kind ?? null, sessionKey: session.key || null,
      title: session.title || null, cwd: turn.cwd || session.cwd || null, currentEvidence: current.includes(best),
      nativeStatus: current.includes(best) ? "inProgress" : unclosed.includes(best) ? "observed_unclosed" : turn.status,
      sessionStatus: session.registryStatus || null,
      model: turn.model || null, effort: turn.effort || null, source: turn.source || (session.clientId === "antigravity" ? "antigravity-transcript" : null),
      time: { asOf: clock.now, started: clock.format(turn.startedAt), completed: clock.format(turn.completedAt),
        lastObserved: clock.format(turn.lastObservedAt || turn.answerAt || turn.completedAt || turn.startedAt),
        elapsedMs: Number.isFinite(turn.startedAt) && Number.isFinite(endedAt) ? endedAt - turn.startedAt : null },
      ...(fallbackFrom ? { fallbackFrom, note: "No current native run was confirmed. This is the most recently finished observed turn." } : {}),
      ...(!current.includes(best) && unclosed.includes(best)
        ? { note: "A recent native turn has no terminal marker. Live execution has not been confirmed." } : {}),
      task: related ? { taskId: related.taskId, stage: related.stage, files: related.artifacts?.filter(file => file.status === "verified_file")
        .map(file => file.name) || [] } : null,
      promptAvailable: Boolean(excerpt?.prompt), answerAvailable: Boolean(excerpt?.answer),
      latestAnswerTurn: recentReply ? recentReply.identity : null,
      nativeStartedAt: turn.startedAt ?? null, nativeCompletedAt: turn.completedAt ?? null,
      nativeObservedThrough: turn.lastObservedAt ?? turn.answerAt ?? null,
      nativeUsage: turn.usage || null,
      ...(excerptScope !== "prompt" ? { answer: excerpt?.answer } : {}),
      ...(excerptScope !== "answer" ? { prompt: excerpt?.prompt } : {}),
      ...(recentReply ? { latestAnswer: recentReply.turn.answer } : {}),
    };
  }
  return { locate };
}

function publicActivity({ answer, prompt, latestAnswer, nativeStartedAt, nativeCompletedAt, nativeObservedThrough, nativeUsage, ...data }) {
  return data;
}

module.exports = { createAgentAwareness, publicActivity };
