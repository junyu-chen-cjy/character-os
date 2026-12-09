"use strict";

const { fingerprint } = require("./core");
const { resolveCodexRateLimitProvider, resolveCodexModelQuotaProvider,
  CODEX_SPARK_QUOTA_PROVIDER } = require("../../hooks/codex-rate-limits");
const { antigravityPoolForGroup } = require("../quota-view-model");

const DAY = 86_400_000;
const MINUTE = 60_000;
const WINDOWS = [300, 10080];
const POOLS = ["codex", "codex-spark", "antigravity-gemini", "antigravity-claude-gpt", "gemini-chat"];

function codexPool(model) {
  const provider = resolveCodexModelQuotaProvider(model);
  return provider === CODEX_SPARK_QUOTA_PROVIDER ? "codex-spark" : provider ? "codex" : null;
}

function antigravityPool(model) {
  if (/^Gemini\b/i.test(model)) return "antigravity-gemini";
  if (/^(Claude|GPT)\b/i.test(model)) return "antigravity-claude-gpt";
  return null;
}

function codexObservations(limits, { at, model, quotaAccount, quotaProfile, sessionId }) {
  const provider = resolveCodexRateLimitProvider(limits, { model });
  if (!provider || !quotaAccount || (provider !== CODEX_SPARK_QUOTA_PROVIDER && !model)) return [];
  if (limits.spend_control_reached || limits.credits?.unlimited
      || ["free", "unknown"].includes(limits.plan_type)) return [];
  return [limits.primary, limits.secondary].flatMap(bucket => {
    if (!bucket) return [];
    return [{
      pool: provider === CODEX_SPARK_QUOTA_PROVIDER ? "codex-spark" : "codex",
      source: "codex-rollout", scope: quotaProfile, account: quotaAccount, sessionId,
      plan: typeof limits.plan_type === "string" && /^[a-z_]{1,32}$/.test(limits.plan_type) ? limits.plan_type : null,
      at, minutes: bucket.window_minutes, reset: Number.isSafeInteger(bucket.resets_at) ? bucket.resets_at * 1000 : null,
      used: bucket.used_percent, quantum: 1,
    }];
  });
}

function groupObservations(group, source) {
  const fields = {
    "codex-app-server": { codexFiveHour: "codex", codexWeekly: "codex" },
    "gemini-browser": { geminiChatFiveHour: "gemini-chat", geminiChatWeekly: "gemini-chat" },
    "antigravity-panel": { geminiFiveHour: "antigravity-gemini", geminiWeekly: "antigravity-gemini",
      thirdPartyFiveHour: "antigravity-claude-gpt", thirdPartyWeekly: "antigravity-claude-gpt" },
  };
  return Object.entries(group || {}).flatMap(([key, bucket]) => {
    const pool = source === "agy-cli" ? antigravityPoolForGroup(bucket.groupLabel) : fields[source]?.[key];
    if (!pool || bucket.disabled) return [];
    return [{ pool, source, at: bucket.capturedAt, minutes: bucket.windowMinutes, reset: bucket.resetAt,
      used: bucket.usedPercent, quantum: bucket.quotaQuantum ?? 1 }];
  });
}

function normalizeObservation(row, now) {
  const { at, used, minutes, reset, pool, source, scope = null, account = null, plan = null, sessionId = null, quantum } = row;
  if (!POOLS.includes(pool) || !WINDOWS.includes(minutes) || !Number.isFinite(used) || used < 0 || used > 100
      || !Number.isSafeInteger(at) || at < now - 32 * DAY || at > now + MINUTE) return null;
  const boundary = Number.isSafeInteger(reset) && reset > at && reset <= at + minutes * MINUTE + MINUTE ? reset : null;
  const stream = fingerprint(pool, source, scope, account, plan, minutes);
  // Keep simultaneous conflicting observations so selection can detect them.
  const id = fingerprint(stream, at, used, boundary);
  return { id, stream, pool, source, scope, account, plan, sessionId, minutes, at, used, reset: boundary,
    quantum: Number.isFinite(quantum) && quantum > 0 && quantum <= 1 ? quantum : 1 };
}

module.exports = { DAY, MINUTE, WINDOWS, POOLS, codexPool, antigravityPool, codexObservations, groupObservations, normalizeObservation };
