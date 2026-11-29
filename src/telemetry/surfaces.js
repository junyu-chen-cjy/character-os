"use strict";

const { ACTIVE_MS, fingerprint, projectFromPath } = require("./core");
const { CODEX_THREAD_ID_RE } = require("../codex-thread-id");
const { isCodexDesktopOriginator } = require("../../hooks/codex-originator");

function liveSnapshot(telemetry, hookSessions) {
  const snapshot = telemetry.live();
  const sessions = new Map(snapshot.items.map(item => [item.sessionId, item]));
  for (const hook of hookSessions || []) {
    const agent = hook.agentId === "antigravity-cli" ? "antigravity" : hook.agentId;
    if (!["codex", "antigravity"].includes(agent) || hook.host || hook.wslDistro || hook.headless
      || !CODEX_THREAD_ID_RE.test(hook.rawSessionId) || !Number.isFinite(hook.lastEventAt)
      || hook.lastEventAt < snapshot.at - ACTIVE_MS) continue;
    const id = fingerprint(agent, hook.rawSessionId.toLowerCase());
    const existing = sessions.get(id);
    if (existing?.at > hook.lastEventAt) continue;
    if (!existing && hook.badge !== "running") continue;
    const client = agent === "codex"
      ? (isCodexDesktopOriginator(hook.codexOriginator) ? "codex-desktop" : "codex-cli")
      : "antigravity-cli";
    sessions.set(id, { ...existing, sessionId: id, agent, client: existing?.client || client,
      project: existing?.project || projectFromPath(hook.cwd).project || null,
      model: existing?.model || hook.model || null, at: hook.lastEventAt,
      active: hook.badge === "running", activitySource: "agent-hook" });
  }
  const items = [...sessions.values()].sort((a, b) => Number(b.active) - Number(a.active) || b.at - a.at);
  const displayedRate = items.filter(item => item.active && item.rate).map(item => item.rate.value);
  return { ...snapshot, items, active: items.filter(item => item.active).length,
    rate: displayedRate.length ? displayedRate.reduce((a, b) => a + b, 0) : null };
}

function hoverSnapshot(live, today = null) {
  if (!live || !Array.isArray(live.items)) return null;
  const activeAgents = [];
  const seenActive = new Set();
  for (const item of live.items) {
    if (!item || !item.active || seenActive.has(item.agent)) continue;
    seenActive.add(item.agent);
    activeAgents.push({
      agent: item.agent,
      client: item.client || item.agent,
      model: item.model || null,
      active: true,
      rate: item.rate?.value ?? null,
      lastTotal: item.usage?.value?.total ?? null,
      at: item.at ?? null,
    });
  }

  // Prefer active agent with live visible rate, then active agent with usage/model,
  // then most recent agent with native usage even when idle (so token stats stay
  // visible without requiring live TPS).
  const pickPrimary = () => {
    const streaming = activeAgents.find(a => a.rate != null);
    if (streaming) return streaming;
    const activeWithUsage = activeAgents.find(a => a.lastTotal != null || a.model);
    if (activeWithUsage) return activeWithUsage;
    if (activeAgents.length) return activeAgents[0];
    const recent = live.items.find(item => item && (item.usage?.value?.total != null || item.model));
    if (!recent) return null;
    return {
      agent: recent.agent,
      client: recent.client || recent.agent,
      model: recent.model || null,
      active: Boolean(recent.active),
      rate: recent.rate?.value ?? null,
      lastTotal: recent.usage?.value?.total ?? null,
      at: recent.at ?? null,
    };
  };

  const todayTotal = today?.tokens?.total ?? null;
  const byAgentToday = today?.byAgent || {};

  // Build dedicated per-client summaries for Codex and Antigravity, preserving
  // last known model, request tokens, own today cumulative tokens, and timestamp even when idle.
  const summarizeClient = (agentId) => {
    const matching = live.items.filter(item => item && item.agent === agentId);
    const activeItem = matching.find(item => item.active) || null;
    const usageItem = matching.find(item => item.usage?.value?.total != null) || null;
    const best = activeItem || usageItem || matching[0] || null;
    const completedRate = matching.flatMap(item => {
      const { model, visible, reasoning } = item.generation || {};
      return [model?.latest, visible?.latest, reasoning?.latest].filter(Boolean);
    }).sort((a, b) => b.sampledAt - a.sampledAt)[0] ?? null;
    const ownTodayRaw = byAgentToday[agentId]?.total;
    const ownTodayTotal = ownTodayRaw != null
      ? ownTodayRaw
      : (todayTotal != null ? 0 : null);
    if (!best && ownTodayRaw == null) return null;
    return {
      agent: agentId,
      client: best?.client || agentId,
      active: Boolean(activeItem),
      model: activeItem?.model || usageItem?.model || best?.model || null,
      lastTotal: usageItem?.usage?.value?.total ?? best?.usage?.value?.total ?? null,
      todayTotal: ownTodayTotal,
      completedRate,
      updatedAt: usageItem?.usage?.sampledAt ?? activeItem?.at ?? best?.at ?? null,
    };
  };

  const clients = ["codex", "antigravity"].map(summarizeClient).filter(Boolean);

  // Surface live visible tok/s ONLY when Character OS API is genuinely streaming right now.
  const charStreaming = live.items.find(item => item && item.agent === "character" && item.active && item.rate?.value != null);
  const characterLive = charStreaming ? {
    agent: "character",
    model: charStreaming.model || null,
    rate: charStreaming.rate.value,
    lastTotal: charStreaming.usage?.value?.total ?? null,
    at: charStreaming.at ?? null,
  } : null;

  const primary = pickPrimary();
  if (!primary && !clients.length && !characterLive && todayTotal == null) return null;

  return {
    primary,
    activeAgents: activeAgents.slice(0, 3),
    clients,
    characterLive,
    todayTotal,
    updatedAt: live.at ?? Date.now(),
  };
}

module.exports = { liveSnapshot, hoverSnapshot };
