"use strict";

const { randomUUID } = require("node:crypto");
const { ChatError, parseEndpoint } = require("./chat-provider");

const DEFAULT_PROFILE = Object.freeze({ id: "", name: "", baseUrl: "", model: "", systemPrompt: "", encryptedKey: "", effort: "" });
const { EFFORTS, resolveCapabilities, resolveEffort, overrides, readMetadata, requestParameters } = require("./model-capabilities");

function getSupportedReasoningEfforts(profile) {
  return resolveCapabilities(profile).levels;
}

function bindingFields(profile, endpoint) {
  const result = [profile.id, endpoint, profile.model, profile.effort || ""];
  if (profile.capabilityOverride) result.push(overrides(profile.capabilityOverride));
  return result;
}

function sessionProfile(profile, sessionEffort, requestEffort) {
  const capabilities = resolveCapabilities(profile);
  const usableSession = capabilities.levels.includes(sessionEffort) ? sessionEffort : "";
  let resolved;
  try {
    resolved = resolveEffort(capabilities, { request: requestEffort, session: usableSession, profile: profile.effort });
  } catch {
    throw new ChatError("This model does not support the requested reasoning effort.", { code: "UNSUPPORTED_EFFORT" });
  }
  return { ...profile, capabilities, supportedEfforts: capabilities.levels,
    imageInput: profile.imageInput === true && capabilities.vision !== false, sessionEffort: usableSession,
    profileEffort: resolveEffort(capabilities, { profile: profile.effort }).requested || "",
    effort: resolved.requested || "", effortSource: resolved.source };
}

function loadProfiles(saved) {
  if (saved?.version === 2 && Array.isArray(saved.profiles) && saved.profiles.length <= 30
      && saved.profiles.every(p => p && Object.keys(DEFAULT_PROFILE).every(k => typeof p[k] === "string"))
      && new Set(saved.profiles.map(p => p.id)).size === saved.profiles.length) {
    const selected = saved.profiles.find(p => p.id === saved.selectedId)?.id || saved.profiles[0]?.id || null;
    const defaultId = saved.profiles.find(p => p.id === saved.defaultId)?.id || selected;
    // v2 profiles remain the unit referenced by chat history and MAS pins.
    // Resolve only one hop and only at an identical endpoint. No decryption.
    const profiles=saved.profiles.map(p=>{
      if(p.credentialRef===undefined)return p;
      const owner=saved.profiles.find(x=>x.id===p.credentialRef);
      if(!owner||owner===p||owner.credentialRef!==undefined||p.encryptedKey||
         parseEndpoint(owner.baseUrl)!==parseEndpoint(p.baseUrl))
        throw new ChatError("Invalid model account reference.");
      return {...p,encryptedKey:owner.encryptedKey};
    });
    return { ...saved, profiles, selectedId: selected, defaultId };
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

function publicProfile(input) {
  const { id, name, baseUrl, model, systemPrompt, effort, encryptedKey, imageInput, capabilities,
    sessionEffort, profileEffort, effortSource } = input.capabilities ? input : sessionProfile(input);
  return {
    id,
    name,
    baseUrl,
    model,
    systemPrompt,
    effort,
    hasKey: Boolean(encryptedKey),
    ...(input.credentialRef?{credentialRef:input.credentialRef}:{}),
    imageInput: imageInput === true && capabilities.vision !== false,
    supportedEfforts: capabilities.levels, sessionEffort, profileEffort, effortSource, capabilities,
    ...(input.capabilityOverride ? { capabilityOverride: overrides(input.capabilityOverride) } : {}),
  };
}

function validateModelProfile(input, existing, encryptKey, metadata) {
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
  const unchanged = sameEndpoint && existing.model === model;
  let capabilityOverride;
  try {
    capabilityOverride = overrides(input.capabilityOverride === undefined && unchanged ? existing.capabilityOverride : input.capabilityOverride);
  } catch { throw new ChatError("Invalid model capability override."); }
  const fields = { model, baseUrl, effort, capabilityOverride, metadata: metadata ?? (unchanged ? existing.metadata : undefined) };
  const cap = resolveCapabilities(fields);
  if (capabilityOverride && cap.provider !== "compatible") throw new ChatError("Overrides require a custom endpoint.");
  if (effort && !cap.levels.includes(effort)) throw new ChatError("This model does not support the requested reasoning effort.");
  const encryptedKey = apiKey ? encryptKey(apiKey) : (sameEndpoint && !clearKey ? existing.encryptedKey : "");
  return {
    id: existing?.id || randomUUID(), name, baseUrl, model, systemPrompt, effort, encryptedKey,
    ...(capabilityOverride ? { capabilityOverride } : {}), ...(fields.metadata ? { metadata: fields.metadata } : {}),
    imageInput: imageInput === undefined ? Boolean(sameEndpoint && existing.model === model && existing.imageInput === true) : imageInput,
  };
}

async function discoverCompatibleModels({ baseUrl, apiKey, fetchFn = fetch, onMetadata }) {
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
    const safe = listed.filter(row => typeof row?.id === "string" && row.id && row.id.length <= 512
      && !(apiKey && row.id.includes(apiKey)) && !/^(?:Bearer |sk-|ghp_)/i.test(row.id)).slice(0, 300);
    if (onMetadata) {
      for (const item of safe) {
        const metadata = readMetadata(endpoint, item);
        if (metadata) onMetadata(metadata);
      }
    }
    return [...new Set(safe.map(item => item.id))];
  } finally {
    await reader.cancel().catch(() => {});
  }
}

async function testCompatibleConnection({ baseUrl, apiKey, model, effort, metadata, capabilityOverride, capabilities, fetchFn = fetch }) {
  const endpoint = parseEndpoint(baseUrl);
  if (typeof model !== "string" || !model.trim() || model.length > 512) throw new ChatError("Enter a Model ID to test.");
  const cap = capabilities ?? resolveCapabilities({ baseUrl, model, effort, metadata, capabilityOverride });
  const response = await fetchFn(endpoint, { method: "POST", redirect: "error", signal: AbortSignal.timeout(15_000),
    headers: { "Content-Type": "application/json", ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) },
    body: JSON.stringify({
      model: model.trim(),
      messages: [{ role: "user", content: "Reply OK." }],
      ...requestParameters(cap, effort, 16),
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
    return typeof reply.model === "string" && !(apiKey && reply.model.includes(apiKey))
      && !/^(?:Bearer |sk-|ghp_)/i.test(reply.model) && /^[\w.\-:/ ]{1,160}$/.test(reply.model) ? reply.model : model.trim();
  } finally {
    await reader.cancel().catch(() => {});
  }
}

module.exports = { bindingFields, sessionProfile, DEFAULT_PROFILE, EFFORTS, getSupportedReasoningEfforts, loadProfiles, publicProfile, validateModelProfile, discoverCompatibleModels, testCompatibleConnection };
