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

function hoverSnapshot(live) {
  const seen = new Set();
  const result = [];
  for (const item of live.items) {
    const total = item.usage?.value.total;
    if (!item.active || seen.has(item.agent) || (!item.rate && total == null)) continue;
    seen.add(item.agent);
    result.push({ agent: item.agent, rate: item.rate?.value ?? null, total: total ?? null });
  }
  return result;
}

module.exports = { liveSnapshot, hoverSnapshot };
