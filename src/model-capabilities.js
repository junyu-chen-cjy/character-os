"use strict";

// A protocol identifies the wire format, not the set of supported features.
const EFFORTS = new Set(["", "none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"]);
const DEEPSEEK = "https://api.deepseek.com";
const OPENAI = "https://api.openai.com";
const flash = new Set(["deepseek-flash", "deepseek-v4-flash", "deepseek-v4-flash-vision-exp"]);
const features = ["tools", "structuredOutput", "streaming", "vision"];
const deepseekLevels = ["low", "high", "max"];
const openaiLevels = [
  [/^(?:o1|o3|o3-mini|o4-mini)(?:-\d{4}-\d\d-\d\d)?$/, ["low", "medium", "high"], "medium"],
  [/^gpt-5(?:-mini|-nano)?(?:-\d{4}-\d\d-\d\d)?$/, ["minimal", "low", "medium", "high"], "medium"],
  [/^gpt-5\.1(?:-\d{4}-\d\d-\d\d)?$/, ["none", "low", "medium", "high"], "none"],
  [/^gpt-5\.2(?:-\d{4}-\d\d-\d\d)?$/, ["none", "low", "medium", "high", "xhigh"], "none"],
];

function originOf(url) {
  try { return new URL(url).origin; } catch { return ""; }
}

function validLevels(values) {
  return Array.isArray(values) && values.length < EFFORTS.size && new Set(values).size === values.length
    && values.every(v => v && EFFORTS.has(v));
}

function overrides(value) {
  if (value == null) return null;
  if (typeof value !== "object" || Array.isArray(value)
      || Object.keys(value).some(k => !["mapping", "levels", "defaultLevel", "contextWindow", "maxOutputTokens", ...features].includes(k))
      || !["reasoning_effort", "deepseek"].includes(value.mapping) || !validLevels(value.levels)
      || (value.defaultLevel && !value.levels.includes(value.defaultLevel))
      || (value.mapping === "deepseek" && value.levels.some(l => l !== "none" && !deepseekLevels.includes(l)))
      || ("contextWindow" in value && (!Number.isSafeInteger(value.contextWindow) || value.contextWindow < 256))
      || ("maxOutputTokens" in value && (!Number.isSafeInteger(value.maxOutputTokens) || value.maxOutputTokens < 16))
      || features.some(k => k in value && typeof value[k] !== "boolean")) throw new Error("INVALID_MODEL_CAPABILITIES");
  return { mapping: value.mapping, levels: [...value.levels], defaultLevel: value.defaultLevel || null,
    ...("contextWindow" in value ? { contextWindow: value.contextWindow } : {}),
    ...("maxOutputTokens" in value ? { maxOutputTokens: value.maxOutputTokens } : {}),
    ...Object.fromEntries(features.filter(k => k in value).map(k => [k, value[k]])) };
}

// Never persist a vendor response verbatim. In particular, protocol-specific
// system/tool update semantics for Messages do not apply to Chat Completions.
function readMetadata(endpoint, item) {
  if (originOf(endpoint) !== DEEPSEEK || typeof item?.id !== "string") return null;
  const levels = item.effort?.supported_levels;
  const modes = item.input_modalities;
  const out = { model: item.id };
  if (validLevels(levels) && levels.every(l => deepseekLevels.includes(l))) {
    out.levels = [...levels];
    out.defaultLevel = levels.includes(item.effort.default_level) ? item.effort.default_level : null;
  }
  if (Array.isArray(modes) && modes.includes("text")) out.vision = modes.includes("image");
  for (const [field, key] of [["max_output_tokens", "maxOutputTokens"], ["context_window", "contextWindow"]]) {
    if (Number.isSafeInteger(item[field]) && item[field] > 0) out[key] = item[field];
  }
  return Object.keys(out).length > 1 ? out : null;
}

function resolveCapabilities(profile) {
  const model = profile.model?.trim() || "";
  const origin = originOf(profile.endpoint || profile.baseUrl);
  const ds = origin === DEEPSEEK;
  const openai = origin === OPENAI;
  const knownDS = ds && (flash.has(model) || model === "deepseek-v4-pro");
  const openaiRow = openai && openaiLevels.find(([pattern]) => pattern.test(model));
  const manual = !ds && !openai && profile.capabilityOverride ? overrides(profile.capabilityOverride) : null;
  const meta = ds && profile.metadata?.model === model ? profile.metadata : null;
  const declared = meta && validLevels(meta.levels) && meta.levels.every(l => deepseekLevels.includes(l));
  const result = {
    provider: ds ? "deepseek" : openai ? "openai" : "compatible", protocol: "chat-completions",
    mapping: ds ? "deepseek" : "reasoning_effort", levels: [], defaultLevel: null,
    tools: null, structuredOutput: null, streaming: null, vision: null, sources: {},
  };
  function set(key, value, source) {
    result[key] = value;
    result.sources[key] = source;
  }
  if (knownDS || openaiRow) {
    set("levels", knownDS ? ["none", ...deepseekLevels] : [...openaiRow[1]], "official-docs");
    set("defaultLevel", knownDS ? "high" : openaiRow[2], "official-docs");
    for (const key of features) set(key, key !== "vision" || (ds ? flash.has(model) : !model.startsWith("o3-mini")), "official-docs");
  }
  if (declared) {
    set("levels", knownDS && meta.levels.length ? ["none", ...meta.levels] : [...meta.levels], "provider-metadata");
    if (meta.levels.includes(meta.defaultLevel)) set("defaultLevel", meta.defaultLevel, "provider-metadata");
    else if (!meta.levels.includes(result.defaultLevel)) set("defaultLevel", null, "unknown");
  }
  if (typeof meta?.vision === "boolean") set("vision", meta.vision, "provider-metadata");
  for (const k of ["maxOutputTokens", "contextWindow"]) {
    if (Number.isSafeInteger(meta?.[k]) && meta[k] > 0) set(k, meta[k], "provider-metadata");
  }
  if (manual) for (const [k, v] of Object.entries(manual)) set(k, v, "manual");
  // A previously saved custom default is a single explicit opt-in. Never
  // extrapolate a family of settings from the model name or a session choice.
  if (!ds && !openai && !manual && profile.effort && EFFORTS.has(profile.effort)) {
    set("levels", [profile.effort], "configured-default");
  }
  if (result.vision == null && profile.imageInput === true) set("vision", true, "manual");
  if (result.levels.length) {
    set("thinkingToggle", result.levels.includes("none") && result.levels.length > 1,
      knownDS ? "official-docs" : result.sources.levels);
  } else result.thinkingToggle = null;
  result.source = result.sources.levels || "unknown";
  result.verification = result.source === "provider-metadata" ? "declared"
    : result.source === "official-docs" ? "documented" : result.source === "unknown" ? "unknown" : "user-configured";
  return result;
}

function resolveEffort(cap, { request, session, profile } = {}) {
  for (const [source, value] of [["request", request], ["session", session], ["profile", profile]]) {
    if (value == null || value === "") continue;
    if (cap.levels.includes(value)) return { requested: value, source };
    if (source === "request") throw Object.assign(new Error("Unsupported reasoning effort."), { code: "UNSUPPORTED_EFFORT" });
    if (source === "profile" && cap.provider === "deepseek") {
      const normalized = ({ minimal: "low", medium: "high", xhigh: "high", ultra: "max" })[value];
      if (cap.levels.includes(normalized)) return { requested: normalized, source };
    }
  }
  return { requested: null, source: "provider" };
}

function reasoningParameters(cap, requested) {
  if (!requested) return {};
  resolveEffort(cap, { request: requested });
  if (cap.mapping === "deepseek") {
    return requested === "none" ? { thinking: { type: "disabled" } }
      : { thinking: { type: "enabled" }, reasoning_effort: requested };
  }
  return { reasoning_effort: requested };
}

function requestParameters(cap, effort, maxTokens) {
  if (cap.maxOutputTokens && maxTokens > cap.maxOutputTokens) throw new Error("MODEL_OUTPUT_LIMIT");
  return { ...reasoningParameters(cap, effort), ...(Number.isInteger(maxTokens)
    ? { [cap.provider === "openai" ? "max_completion_tokens" : "max_tokens"]: maxTokens } : {}) };
}

module.exports = { EFFORTS, overrides, readMetadata, resolveCapabilities, resolveEffort, reasoningParameters, requestParameters };
