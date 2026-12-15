"use strict";

const { tokenCounts } = require("./core");

function chatUsage(usage) {
  if (!usage || typeof usage !== "object") return null;
  const tokens = tokenCounts({
    input: usage.prompt_tokens,
    cached: usage.prompt_tokens_details?.cached_tokens ?? usage.prompt_cache_hit_tokens,
    output: usage.completion_tokens,
    reasoning: usage.completion_tokens_details?.reasoning_tokens,
    total: usage.total_tokens,
  });
  return Object.values(tokens).some(value => value !== null) ? tokens : null;
}

module.exports = { chatUsage };
