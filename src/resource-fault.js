"use strict";

// Only retain classifications and timestamps. Never persist response bodies or headers.
function resourceFault(error) {
  const code = String(error?.resourceCode || error?.code || "").toUpperCase();
  const status = error?.httpStatus || Number(/^HTTP_(\d+)$/.exec(error?.apiRun?.error)?.[1]);
  if (status === 401 || status === 403 || ["AUTH_FAILED", "MODEL_CREDENTIAL_REQUIRED", "SUBSCRIPTION_REQUIRED"].includes(code)) return "AUTH_FAILED";
  if (["MODEL_BUDGET", "NATIVE_BUDGET", "LOCAL_ALLOCATION", "PROVIDER_BUDGET_OVERRUN", "PROJECT_BUDGET"].includes(code)) return "PROJECT_BUDGET";
  if (status >= 500 || code === "MODEL_PROVIDER_FAULT") return "MODEL_PROVIDER_FAULT";
  if (status === 402 || ["QUOTA_EXHAUSTED", "INSUFFICIENT_QUOTA", "USAGE_LIMIT_REACHED", "RESOURCE_EXHAUSTED_QUOTA"].includes(code)) return "QUOTA_EXHAUSTED";
  if (status === 429 || ["RATE_LIMITED", "RATE_LIMIT_EXCEEDED"].includes(code)) return "RATE_LIMITED";
  if (status === 408 || error?.apiRun?.error === "REQUEST_FAILED" || ["NETWORK_ERROR", "ENOTFOUND", "ECONNRESET", "ETIMEDOUT"].includes(code)) return "NETWORK_ERROR";
  return null;
}

function retryTime(header, now = Date.now()) {
  if (!header) return null;
  const at = /^\d+$/.test(header) ? now + Number(header) * 1000 : Date.parse(header);
  return Number.isSafeInteger(at) && at > now && at <= 8640000000000000 ? at : null;
}

function quotaRejection(detail) {
  return ["insufficient_quota", "quota_exhausted", "usage_limit_reached", "billing_hard_limit_reached", "insufficient_balance"]
    .includes(String(detail?.code || detail?.type).toLowerCase())
    || /\b(?:quota (?:exhausted|exceeded)|insufficient (?:quota|balance)|usage limit reached)\b|额度已耗尽|余额不足/i.test(detail?.message || "");
}

module.exports = { resourceFault, retryTime, quotaRejection };
