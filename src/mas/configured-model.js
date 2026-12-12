"use strict";

const fs = require("node:fs");
const { parseEndpoint } = require("../chat-provider");
const { loadProfiles } = require("../chat-model-profiles");
const { digest } = require("../agent-integration/dispatch-authorization");
const { runCharacterModelRequest } = require("../telemetry/character-api");
const { fail } = require("./domain");

function bindConfiguredModel({ settingsFile, profileId, credentials, telemetry }) {
  function readConfig(id) {
    const settings = loadProfiles(JSON.parse(fs.readFileSync(settingsFile, "utf8")));
    const profile = settings.profiles.find(item => item.id === (id || settings.defaultId));
    if (!profile) fail("PROFILE_CHANGED");
    const endpoint = parseEndpoint(profile.baseUrl);
    const selection = { profileId: profile.id, model: profile.model, effort: profile.effort || "",
      identity: digest([profile.id, endpoint, profile.model, profile.effort || ""]) };
    return { endpoint, selection, requiresKey: Boolean(profile.encryptedKey) };
  }

  const { selection } = readConfig(profileId);
  async function model({ selection: approved, messages, signal, maxOutputTokens, projectId, agentId }) {
    const current = readConfig(selection.profileId);
    if (approved.identity !== selection.identity || Object.keys(current.selection).some(key => approved[key] !== current.selection[key])) {
      fail("PROFILE_CHANGED");
    }
    const apiKey = credentials(new URL(current.endpoint));
    if (current.requiresKey && !apiKey) fail("MODEL_CREDENTIAL_REQUIRED");
    signal.throwIfAborted();
    return runCharacterModelRequest({ telemetry, sessionId: `mas:${agentId}`, project: projectId,
      endpoint: current.endpoint, apiKey, model: approved.model, reasoningEffort: approved.effort,
      messages, signal, maxOutputTokens });
  }
  return { selection, model };
}

module.exports = { bindConfiguredModel };
