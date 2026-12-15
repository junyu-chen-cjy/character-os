"use strict";

const fs = require("node:fs");
const { parseEndpoint } = require("../chat-provider");
const { loadProfiles, sessionProfile, bindingFields } = require("../chat-model-profiles");
const { digest } = require("../agent-integration/dispatch-authorization");
const { runCharacterModelRequest } = require("../telemetry/character-api");
const { fail } = require("./domain");

function bindConfiguredModel({ settingsFile, profileId, credentials, telemetry, effort }) {
  function readConfig(id) {
    const settings = loadProfiles(JSON.parse(fs.readFileSync(settingsFile, "utf8")));
    const profile = settings.profiles.find(item => item.id === (id || settings.defaultId));
    if (!profile) fail("PROFILE_CHANGED");
    const endpoint = parseEndpoint(profile.baseUrl);
    const resolved = sessionProfile(profile, "", effort);
    const selection = { profileId: profile.id, model: profile.model, effort: resolved.effort,
      identity: digest(bindingFields(resolved, endpoint)) };
    return { endpoint, selection, capabilities: resolved.capabilities, effortSource: resolved.effortSource,
      requiresKey: Boolean(profile.encryptedKey) };
  }

  const { selection, capabilities } = readConfig(profileId);
  async function model({ selection: approved, messages, signal, maxOutputTokens, projectId, agentId }) {
    const current = readConfig(selection.profileId);
    if (approved.identity !== selection.identity || Object.keys(current.selection).some(key => approved[key] !== current.selection[key])) {
      fail("PROFILE_CHANGED");
    }
    if (digest(current.capabilities) !== digest(capabilities)) fail("PROFILE_CHANGED");
    const apiKey = credentials(new URL(current.endpoint));
    if (current.requiresKey && !apiKey) fail("MODEL_CREDENTIAL_REQUIRED");
    signal.throwIfAborted();
    let apiRun;
    try {
      return await runCharacterModelRequest({ telemetry, sessionId: `mas:${agentId}`, project: projectId,
        endpoint: current.endpoint, apiKey, model: approved.model, reasoningEffort: approved.effort,
        capabilities, effortSource: current.effortSource, onRun: row => { apiRun = row; },
        messages, signal, maxOutputTokens });
    } catch (error) {
      if (apiRun) throw Object.assign(new Error("MODEL_ERROR"), { code: "MODEL_ERROR", apiRun });
      throw error;
    }
  }
  // Capability queries are side-effect free and reflect this exact binding.
  // Dispatch still re-checks the persisted profile before obtaining credentials.
  model.capabilitiesFor = driver => driver.kind === "api" && driver.provider === "configured-api"
    && driver.profileId === selection.profileId && (!driver.model || driver.model === selection.model)
    ? structuredClone(capabilities) : null;
  return { selection: { ...selection }, model, capabilities: structuredClone(capabilities) };
}

module.exports = { bindConfiguredModel, createChatGPTPlanProvider: require("./chatgpt-plan").createChatGPTPlanProvider };
