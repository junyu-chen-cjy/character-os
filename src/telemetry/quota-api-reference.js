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
  const id = model.toLowerCase().replace(/-(minimal|low|medium|high|xhigh|max|ultra)$/, "");
  const rate = rates.get(id);
  if (!rate || [tokens.uncached, tokens.cached, tokens.output].some(value => value === null)) return null;
  const [uncached, cached, output, source] = rate;
  return {
    usd: (tokens.uncached * uncached + tokens.cached * cached + tokens.output * output) / 1e6,
    source, tariff: "standard-text-short-context-2026-12-09", unpricedNativeDifference: difference,
  };
}

module.exports = { referenceValue };
