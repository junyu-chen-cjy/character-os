"use strict";

// Fixed short-context, standard text rates in USD per million tokens, checked 2026-12-09.
// This is a stable reference for comparing observed work. Native quota debit and bills are independent.
const openai = "https://developers.openai.com/api/docs/pricing";
const google = "https://aistudio.google.com/docs/pricing";
const rates = new Map([
  ["gpt-6.2-astra", [8, 0.40, 40, openai]],
  ["gpt-6.2-sol", [2, 0.10, 10, openai]],
  ["gpt-6-astra", [10, 0.50, 50, openai]],
  ["gpt-6.1-sol", [2, 0.10, 10, openai]],
  ["gemini-4-carbon", [4, 0.20, 20, google + "#gemini-4-carbon"]],
  ["gemini-4-neon", [3, 0.15, 15, google + "#gemini-4-neon"]],
]);

function referenceValue(model, tokens, difference) {
  const id = String(model || "").toLowerCase().replace(/-(minimal|low|medium|high|xhigh|max|ultra)$/, "");
  const rate = rates.get(id);
  if (!rate || ![tokens.uncached, tokens.cached, tokens.output].every(Number.isFinite)) return null;
  const [uncached, cached, output, source] = rate;
  return {
    usd: (tokens.uncached * uncached + tokens.cached * cached + tokens.output * output) / 1e6,
    source, tariff: "standard-text-short-context-2026-12-09", unpricedNativeDifference: difference,
  };
}

function usageReference(rows) {
  const eligible = rows.filter(row => Object.values(row.tokens).some(Number.isFinite));
  if (!eligible.length) return null;
  let subtotal = 0;
  let priced = 0;
  let unpricedReportedTokens = null;
  const unpricedModels = new Set();
  const sources = new Set();
  let tariff = null;
  for (const row of eligible) {
    const price = referenceValue(row.model, row.tokens, null);
    if (price) {
      subtotal += price.usd;
      priced++;
      sources.add(price.source);
      tariff = price.tariff;
    } else {
      unpricedModels.add(row.model || "unknown");
      if (Number.isFinite(row.tokens.total)) unpricedReportedTokens = (unpricedReportedTokens ?? 0) + row.tokens.total;
    }
  }
  return { usd: priced === eligible.length ? subtotal : null, pricedSubtotalUSD: priced ? subtotal : null,
    pricedRecords: priced, unpricedRecords: eligible.length - priced, totalRecords: eligible.length,
    unpricedReportedTokens, unpricedModels: [...unpricedModels].slice(0, 12), tariff,
    sources: [...sources], basis: "Fixed public standard text API reference, not a bill. Prices only classified uncached input, cached input and output. Reported total differences are not priced." };
}

module.exports = { referenceValue, usageReference };
