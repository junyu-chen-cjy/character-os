"use strict";

const EFFORT_ALIASES = new Map(Object.entries({
  "none": "none", "minimal": "minimal", "low": "low", "medium": "medium", "high": "high",
  "extra": "xhigh", "extra high": "xhigh", "xhigh": "xhigh", "max": "max", "ultra": "ultra", "thinking": "thinking",
  "无": "none", "無": "none", "极低": "minimal", "極低": "minimal", "微": "minimal",
  "轻度": "low", "輕度": "low", "低": "low", "低度": "low",
  "中": "medium", "中度": "medium", "中等": "medium", "标准": "medium", "標準": "medium", "standard": "medium",
  "高": "high", "高度": "high", "高強度": "high", "高强度": "high",
  "超高": "xhigh", "极高": "xhigh", "極高": "xhigh", "特高": "xhigh",
  "最高": "max", "最大": "max", "极限": "ultra", "極限": "ultra",
  "思考": "thinking", "深度思考": "thinking",
}));

function comparable(value) {
  return String(value || "").trim().toLowerCase().replace(/[\s_-]+/g, " ");
}

function normalizeEffort(value) {
  return EFFORT_ALIASES.get(comparable(value)) || "";
}

function cleanModelPickerLabel(label) {
  return String(label || "")
    .replace(/^[✓✔•●]\s*/, "")
    .replace(/[。.；;]\s*(?:Applies to|适用于|適用於|将应用于).*$/i, "")
    .replace(/\s+(?:New|Leaving Soon|Notice|Beta|Recommended|Default|新|即将下线|即將下線|提示|推荐|推薦|默认|預設)$/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

function splitModelLabel(label) {
  const text = String(label || "")
    .replace(/^[✓✔•●]\s*/, "")
    .replace(/[。.；;]\s*(?:Applies to|适用于|適用於|将应用于).*$/i, "")
    .replace(/\s+/g, " ")
    .trim();
  const parts = /^(.*?)\s+\(([^()]+)\)$/.exec(text);
  if (parts && normalizeEffort(parts[2])) return { model: parts[1], effort: normalizeEffort(parts[2]) };
  const tokens = text.split(/\s+/);
  for (const count of [2, 1]) {
    if (tokens.length <= count) continue;
    const effort = normalizeEffort(tokens.slice(-count).join(" "));
    if (effort) return { model: tokens.slice(0, -count).join(" "), effort };
  }
  return { model: text, effort: "" };
}

function matchesModel(selection, actual) {
  if (!actual?.model) return false;
  return (!selection.model || comparable(selection.model) === comparable(actual.model))
    && (!selection.effort || Boolean(normalizeEffort(actual.effort) && normalizeEffort(selection.effort) === normalizeEffort(actual.effort)));
}

module.exports = { comparable, normalizeEffort, cleanModelPickerLabel, splitModelLabel, matchesModel };
