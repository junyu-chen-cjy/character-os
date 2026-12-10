"use strict";

const { resolveCodexModelQuotaProvider, CODEX_SPARK_QUOTA_PROVIDER } = require("../../hooks/codex-rate-limits");

function codexPool(model) {
  const provider = resolveCodexModelQuotaProvider(model);
  return provider === CODEX_SPARK_QUOTA_PROVIDER ? "codex-spark" : provider ? "codex" : null;
}

function antigravityPool(model) {
  if (/^Gemini\b/i.test(model)) return "antigravity-gemini";
  if (/^(Claude|GPT)\b/i.test(model)) return "antigravity-claude-gpt";
  return null;
}

function usagePool(row) {
  if (row.quotaNonSubscription) return null;
  if (row.agent === "codex" && row.quotaAccount && row.quotaProfile) return codexPool(row.model);
  if (row.agent === "antigravity" && row.client === "antigravity-cli") return antigravityPool(row.model);
  return null;
}

function reconcileTokens(rows) {
  let records = 0;
  let pairedDifference = 0;
  for (const { tokens: { total, input, output } } of rows) {
    if (![total, input, output].every(Number.isFinite)) continue;
    records++;
    pairedDifference += total - input - output;
  }
  return { records, reportedTotalMinusInputAndOutput: records ? pairedDifference : null };
}

module.exports = { codexPool, antigravityPool, usagePool, reconcileTokens };
