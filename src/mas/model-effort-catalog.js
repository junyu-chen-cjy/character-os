"use strict";

// Canonical Model + Reasoning Effort separation & mapping.
// Groups provider models whose underlying CLI model IDs encode reasoning effort
// as a trailing suffix (e.g. Antigravity `gemini-4-neon-low` / `gemini-4-neon-high`)
// without ever merging genuinely distinct model versions.

const EFFORT_ORDER = ["minimal", "low", "medium", "high", "xhigh", "max"];
const EFFORT_SUFFIX_RE = /^(.+)-(minimal|low|medium|high|xhigh|max)$/;

function sortEfforts(list) {
  const uniq = [...new Set((Array.isArray(list) ? list : []).filter(v => typeof v === "string" && v))];
  return uniq.sort((a, b) => {
    const ia = EFFORT_ORDER.indexOf(a);
    const ib = EFFORT_ORDER.indexOf(b);
    if (ia === -1 && ib === -1) return a.localeCompare(b);
    if (ia === -1) return 1;
    if (ib === -1) return -1;
    return ia - ib;
  });
}

function parseEffortVariant(provider, modelId, efforts) {
  if (typeof modelId !== "string" || !modelId) return null;
  const m = EFFORT_SUFFIX_RE.exec(modelId);
  if (!m) return null;
  const base = m[1];
  const suffix = m[2];
  const arr = Array.isArray(efforts) ? efforts : [];
  // Only treat as an effort-encoded variant when the provider encodes effort in the ID
  // (e.g. Antigravity CLI returns `{ model: "gemini-4-neon-high", efforts: ["high"] }`).
  if (provider === "antigravity" || (arr.length === 1 && arr[0] === suffix)) {
    return { base, effort: suffix, rawModel: modelId };
  }
  return null;
}

function normalizeProviderModels(provider, rawList) {
  const groups = new Map();
  const order = [];
  for (const entry of Array.isArray(rawList) ? rawList : []) {
    if (!entry || typeof entry.model !== "string" || !entry.model) continue;
    const variant = parseEffortVariant(provider, entry.model, entry.efforts);
    if (variant) {
      let g = groups.get(variant.base);
      if (!g) {
        g = {
          model: variant.base,
          displayName: variant.base,
          efforts: [],
          effortModelMap: {},
          pool: entry.pool,
          remaining: entry.remaining,
          resetAt: entry.resetAt,
          exhausted: Boolean(entry.exhausted),
          disabled: Boolean(entry.disabled),
        };
        groups.set(variant.base, g);
        order.push(g);
      }
      if (!g.efforts.includes(variant.effort)) g.efforts.push(variant.effort);
      g.effortModelMap[variant.effort] = variant.rawModel;
      // If any variant in the group is usable, keep the group usable
      if (!entry.exhausted) g.exhausted = false;
      if (!entry.disabled) g.disabled = false;
      if (entry.remaining != null && (g.remaining == null || entry.remaining > g.remaining)) {
        g.remaining = entry.remaining;
      }
      if (entry.resetAt && !g.resetAt) g.resetAt = entry.resetAt;
      continue;
    }
    const existing = groups.get(entry.model);
    if (existing) {
      existing.efforts = sortEfforts([...existing.efforts, ...(entry.efforts || [])]);
      if (entry.effortModelMap) existing.effortModelMap = { ...(existing.effortModelMap || {}), ...entry.effortModelMap };
      continue;
    }
    const item = {
      ...entry,
      displayName: entry.displayName || entry.model,
      efforts: sortEfforts(entry.efforts || []),
      ...(entry.effortModelMap ? { effortModelMap: { ...entry.effortModelMap } } : {}),
    };
    groups.set(entry.model, item);
    order.push(item);
  }
  for (const item of order) {
    item.efforts = sortEfforts(item.efforts);
  }
  return order;
}

function resolveUnderlyingModel(modelsList, requestedModel, requestedEffort) {
  const usable = (Array.isArray(modelsList) ? modelsList : []).filter(
    m => m && !m.disabled && !m.exhausted && Array.isArray(m.efforts) && m.efforts.length
  );
  let item = null;
  let inferredEffort = null;
  if (!requestedModel) {
    item = usable[0] || null;
  } else {
    item = usable.find(m => m.model === requestedModel) || null;
    if (!item) {
      for (const cand of usable) {
        if (!cand.effortModelMap) continue;
        const match = Object.entries(cand.effortModelMap).find(([, rawId]) => rawId === requestedModel);
        if (match) {
          item = cand;
          inferredEffort = match[0];
          break;
        }
      }
    }
  }
  if (!item) return null;
  const eff = requestedEffort || inferredEffort || item.efforts[0];
  if (!item.efforts.includes(eff)) return null;
  const underlyingModel = item.effortModelMap?.[eff] || item.model;
  return { item, model: underlyingModel, baseModel: item.model, effort: eff };
}

function displayModelAndEffort(provider, rawModel, rawEffort, modelsList = []) {
  if (!rawModel) return { baseModel: "", effort: rawEffort || "" };
  for (const item of Array.isArray(modelsList) ? modelsList : []) {
    if (item.model === rawModel) {
      return { baseModel: item.model, effort: rawEffort || "" };
    }
    if (item.effortModelMap) {
      const hit = Object.entries(item.effortModelMap).find(([, raw]) => raw === rawModel);
      if (hit) return { baseModel: item.model, effort: rawEffort || hit[0] };
    }
  }
  const parsed = parseEffortVariant(provider, rawModel, rawEffort ? [rawEffort] : []);
  if (parsed) return { baseModel: parsed.base, effort: rawEffort || parsed.effort };
  return { baseModel: rawModel, effort: rawEffort || "" };
}

module.exports = {
  EFFORT_ORDER,
  sortEfforts,
  parseEffortVariant,
  normalizeProviderModels,
  resolveUnderlyingModel,
  displayModelAndEffort,
};
