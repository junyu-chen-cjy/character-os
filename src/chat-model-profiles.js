"use strict";

const { randomUUID } = require("node:crypto");
const { ChatError, parseEndpoint } = require("./chat-provider");

const DEFAULT_PROFILE = Object.freeze({ id: "", name: "", baseUrl: "", model: "", systemPrompt: "", encryptedKey: "", effort: "" });
const EFFORTS = new Set(["", "none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"]);

function getSupportedReasoningEfforts(profile) {
  const modelId = typeof profile?.model === "string" ? profile.model.trim().toLowerCase() : "";
  const configuredEffort = typeof profile?.effort === "string" && EFFORTS.has(profile.effort) ? profile.effort : "";
  if (!modelId) return configuredEffort ? [configuredEffort] : [];

  let supported = [];
  if (/^o1-(preview|mini)($|[-_])/.test(modelId)) {
    supported = [];
  } else if (/^(o1|o3|o4)($|[-_])/.test(modelId)) {
    supported = ["low", "medium", "high"];
  } else if (/^(gpt-5|gpt-6)/.test(modelId) || /codex/.test(modelId)) {
    supported = ["minimal", "low", "medium", "high", "xhigh"];
  } else if (/^grok-(3-mini|4)/.test(modelId)) {
    supported = ["low", "high"];
  } else if (/^gemini-(2\.5|3|4)/.test(modelId)) {
    supported = ["none", "low", "medium", "high"];
  } else if (/^claude-(3[-.]7|(sonnet|opus)[-.]4)/.test(modelId)) {
    supported = ["low", "medium", "high"];
  } else if (/^(qwq|qwen3)/.test(modelId)) {
    supported = ["low", "medium", "high"];
  }

  if (configuredEffort && !supported.includes(configuredEffort)) {
    return [...supported, configuredEffort];
  }
  return supported;
}

function loadProfiles(saved) {
  if (saved?.version === 2 && Array.isArray(saved.profiles) && saved.profiles.length <= 30
      && saved.profiles.every(p => p && Object.keys(DEFAULT_PROFILE).every(k => typeof p[k] === "string"))
      && new Set(saved.profiles.map(p => p.id)).size === saved.profiles.length) {
    const selected = saved.profiles.find(p => p.id === saved.selectedId)?.id || saved.profiles[0]?.id || null;
    const defaultId = saved.profiles.find(p => p.id === saved.defaultId)?.id || selected;
    return { ...saved, selectedId: selected, defaultId };
  }
  if (saved && ["baseUrl", "model", "systemPrompt", "encryptedKey"].every(k => typeof saved[k] === "string")) {
    const profile = { ...DEFAULT_PROFILE, id: randomUUID(), name: saved.model, baseUrl: saved.baseUrl,
      model: saved.model, systemPrompt: saved.systemPrompt, encryptedKey: saved.encryptedKey };
    return saved.baseUrl && saved.model
      ? { version: 2, selectedId: profile.id, defaultId: profile.id, profiles: [profile] }
      : { version: 2, selectedId: null, defaultId: null, profiles: [] };
  }
  throw new ChatError("The model settings file is invalid.");
}

function publicProfile({ id, name, baseUrl, model, systemPrompt, effort, encryptedKey, imageInput }) {
  return {
    id,
    name,
    baseUrl,
    model,
    systemPrompt,
    effort,
    hasKey: Boolean(encryptedKey),
    imageInput: imageInput === true,
    supportedEfforts: getSupportedReasoningEfforts({ baseUrl, model, effort }),
  };
}

function validateModelProfile(input, existing, encryptKey) {
  const { systemPrompt, apiKey, clearKey, imageInput } = input;
  const baseUrl = typeof input.baseUrl === "string" ? input.baseUrl.trim() : "";
  const model = typeof input.model === "string" ? input.model.trim() : "";
  const name = typeof input.name === "string" ? (input.name.trim() || model).slice(0, 100) : model.slice(0, 100);
  const effort = typeof input.effort === "string" ? input.effort : "";
  if (!baseUrl || baseUrl.length > 2048 || !model || model.length > 512 || !EFFORTS.has(effort)
      || typeof systemPrompt !== "string" || systemPrompt.length > 16000
      || typeof apiKey !== "string" || apiKey.length > 4096 || /[^\x21-\x7e]/.test(apiKey)
      || typeof clearKey !== "boolean" || (imageInput !== undefined && typeof imageInput !== "boolean")) {
    throw new ChatError("Enter a Base URL and Model ID and check the other fields.");
  }
  const endpoint = parseEndpoint(baseUrl);
  const sameEndpoint = existing?.baseUrl && parseEndpoint(existing.baseUrl) === endpoint;
  const encryptedKey = apiKey ? encryptKey(apiKey) : (sameEndpoint && !clearKey ? existing.encryptedKey : "");
  return {
    id: existing?.id || randomUUID(), name, baseUrl, model, systemPrompt, effort, encryptedKey,
    imageInput: imageInput === undefined ? Boolean(sameEndpoint && existing.model === model && existing.imageInput === true) : imageInput,
  };
}

async function discoverCompatibleModels({ baseUrl, apiKey, fetchFn = fetch }) {
  const endpoint = new URL(parseEndpoint(baseUrl));
  endpoint.pathname = endpoint.pathname.replace(/\/chat\/completions$/, "/models");
  const response = await fetchFn(endpoint, { redirect: "error", signal: AbortSignal.timeout(10_000),
    headers: { Accept: "application/json", ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) } });
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw new ChatError(`Model discovery unavailable (HTTP ${response.status}). Enter a Model ID manually.`);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let raw = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      raw += decoder.decode(value, { stream: true });
      if (raw.length > 512_000) throw new ChatError("Model list is too large. Enter a Model ID manually.");
    }
    raw += decoder.decode();
    const listed = JSON.parse(raw).data;
    if (!Array.isArray(listed)) throw new ChatError("This endpoint does not expose a compatible model list.");
    return [...new Set(listed.map(item => item?.id).filter(id => typeof id === "string" && id && id.length <= 512))].slice(0, 300);
  } finally {
    await reader.cancel().catch(() => {});
  }
}

async function testCompatibleConnection({ baseUrl, apiKey, model, effort, fetchFn = fetch }) {
  const endpoint = parseEndpoint(baseUrl);
  if (typeof model !== "string" || !model.trim() || model.length > 512) throw new ChatError("Enter a Model ID to test.");
  const response = await fetchFn(endpoint, { method: "POST", redirect: "error", signal: AbortSignal.timeout(15_000),
    headers: { "Content-Type": "application/json", ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) },
    body: JSON.stringify({
      model: model.trim(),
      messages: [{ role: "user", content: "Reply OK." }],
      ...(new URL(endpoint).hostname === "api.openai.com" ? { max_completion_tokens: 16 } : { max_tokens: 16 }),
      ...(EFFORTS.has(effort) && effort ? { reasoning_effort: effort } : {}),
      stream: false,
    }),
  });
  const reader = response.body?.getReader();
  if (!response.ok || !reader) {
    await reader?.cancel();
    throw new ChatError(`Connection test failed (HTTP ${response.status}).`);
  }
  const decoder = new TextDecoder();
  let raw = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      raw += decoder.decode(value, { stream: true });
      if (raw.length > 48_000) throw new ChatError("Connection test response was too large.");
    }
    const reply = JSON.parse(raw + decoder.decode());
    if (!Array.isArray(reply.choices) || !reply.choices.length || !reply.choices[0]?.message) {
      throw new ChatError("The endpoint did not return a compatible model response.");
    }
    return typeof reply.model === "string" && /^[\w.\-:/ ]{1,160}$/.test(reply.model) ? reply.model : model.trim();
  } finally {
    await reader.cancel().catch(() => {});
  }
}

module.exports = { DEFAULT_PROFILE, EFFORTS, getSupportedReasoningEfforts, loadProfiles, publicProfile, validateModelProfile, discoverCompatibleModels, testCompatibleConnection };
