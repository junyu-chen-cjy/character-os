"use strict";

const { parseAt } = require("./query");

const CALENDAR_DATE = /\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2}))?|(?:\d{4}年)?\d{1,2}月\d{1,2}[日号號]?|\d{1,2}[./]\d{1,2}/i.source;
const SPAN = new RegExp(`(?:从|自|between\\s+|from\\s+|since\\s+)?\\s*(${CALENDAR_DATE})\\s*(?:(?:开始|開始|统计|統計|计算|計算|计算用量|算|查询|查詢|一直)[、，, ]*)?(?:到|至|截至|直到|\\b(?:to|through|until|and)\\b|[—–])\\s*(${CALENDAR_DATE}|现在|現在|目前|今天|now\\b|today\\b)`, "gi");

function dateArgument(text, now) {
  if (/^(?:现在|現在|目前|今天|now|today)$/i.test(text)) return new Date(now + 1).toISOString();
  if (/^\d{4}-/.test(text)) return text;
  const [, year, month, day] = /^(?:(\d{4})年)?(\d{1,2})[./月](\d{1,2})[日号號]?$/.exec(text) || [];
  if (!month) return null;
  return [year || new Date(now).getFullYear(), month.padStart(2, "0"), day.padStart(2, "0")].join("-");
}

function explicitUsageRange(request, now = Date.now()) {
  const matches = [...String(request || "").normalize("NFKC").matchAll(SPAN)];
  if (matches.length !== 1) return null;
  const start = dateArgument(matches[0][1], now);
  const end = dateArgument(matches[0][2], now);
  return Number.isFinite(parseAt(start)) && Number.isFinite(parseAt(end)) ? { start, end } : null;
}

function requestedQuotaWindow(request) {
  const text = String(request || "");
  const weekly = /周|週|七天|7\s*(?:天|d\b|days?\b)|weekly/i.test(text);
  const short = /五小时|五小時|5\s*(?:小时|小時|h\b|hours?\b)/i.test(text);
  if (!/额度|額度|配额|配額|\bquota\b/i.test(text) || weekly === short) return null;
  const plan = /(?:ChatGPT\s+)?\bPlus\b/i.test(text) ? "plus" : undefined;
  const pool = /\bCodex\s+Spark\b/i.test(text) ? "codex-spark" : /\bCodex\b/i.test(text) || plan ? "codex" : null;
  if (!pool || /\bantigravity\b/i.test(text)) return null;
  return { pool, window: weekly ? "weekly" : "short", ...(plan ? { plan } : {}) };
}

function explicitCalendarOrRollingPeriod(request) {
  const text = String(request || "");
  return /滚动|滾動|\brolling(?:[_\s-]*7d|[_\s-]+(?:7|seven)\s*days?)?\b|自然周|自然週|日历|日曆|\bcalendar[_\s-]*week\b|(?:最近|过去|過去|近)\s*(?:7|七|30|三十)\s*天|\b(?:last|past)\s+(?:7|30)\s+days?\b/i.test(text);
}

module.exports = { explicitUsageRange, requestedQuotaWindow, explicitCalendarOrRollingPeriod };
