"use strict";

const fs = require("node:fs");
const { parseEndpoint } = require("../chat-provider");
const { loadProfiles, sessionProfile, bindingFields } = require("../chat-model-profiles");
const { digest } = require("../agent-integration/dispatch-authorization");
const { runCharacterModelRequest } = require("../telemetry/character-api");
const { fail, boundedString } = require("./domain");
const { safe } = require("./agent-spec");

function normalizeSelectionInput(selection) {
  if (!selection || typeof selection !== "object") fail("INVALID_CONTRACT");
  return {
    profileId: safe(selection.profileId, 120),
    model: safe(selection.model, 120),
    effort: boundedString(selection.effort ?? "", 24, true),
    identity: boundedString(selection.identity, 128),
    ...(selection.effortSource ? { effortSource: boundedString(selection.effortSource, 32) } : {}),
    ...(selection.provider ? { provider: boundedString(selection.provider, 40) } : {}),
  };
}

function readSettingsProfiles(settingsFile) {
  return loadProfiles(JSON.parse(fs.readFileSync(settingsFile, "utf8")));
}

function snapshotProfileSelection(profile, requestedEffort, explicitRoleEffort = false) {
  const endpoint = parseEndpoint(profile.baseUrl);
  let resolved;
  try {
    resolved = sessionProfile(profile, "", requestedEffort);
  } catch (err) {
    if (err?.code === "UNSUPPORTED_EFFORT") fail("UNSUPPORTED_EFFORT");
    throw err;
  }
  const effortSource = explicitRoleEffort && requestedEffort ? "role" : resolved.effortSource;
  const capabilitiesDigest = digest(resolved.capabilities);
  const identity = digest([bindingFields(resolved, endpoint), resolved.effort, capabilitiesDigest]);
  return {
    endpoint,
    selection: {
      profileId: profile.id,
      model: profile.model,
      effort: resolved.effort,
      effortSource,
      provider: resolved.capabilities.provider,
      identity,
    },
    capabilities: structuredClone(resolved.capabilities),
    capabilitiesDigest,
    effortSource,
    requiresKey: Boolean(profile.encryptedKey),
  };
}

function bindConfiguredModel({ settingsFile, profileId, credentials, telemetry, effort }) {
  function readConfig(id) {
    const settings = readSettingsProfiles(settingsFile);
    const profile = settings.profiles.find((item) => item.id === (id || settings.defaultId));
    if (!profile) fail("PROFILE_CHANGED");
    const endpoint = parseEndpoint(profile.baseUrl);
    const resolved = sessionProfile(profile, "", effort);
    const selection = {
      profileId: profile.id,
      model: profile.model,
      effort: resolved.effort,
      identity: digest(bindingFields(resolved, endpoint)),
    };
    return {
      endpoint,
      selection,
      capabilities: resolved.capabilities,
      effortSource: resolved.effortSource,
      requiresKey: Boolean(profile.encryptedKey),
    };
  }

  const { selection, capabilities } = readConfig(profileId);
  async function model({
    selection: approved,
    messages,
    tools,
    toolChoice,
    signal,
    maxOutputTokens,
    projectId,
    agentId,
    onDelta,
    onReasoning,
    onToolCallDelta,
    onRequest,
  }) {
    const current = readConfig(selection.profileId);
    if (
      !approved
      || approved.identity !== selection.identity
      || Object.keys(current.selection).some((key) => approved[key] !== current.selection[key])
    ) {
      fail("PROFILE_CHANGED");
    }
    if (digest(current.capabilities) !== digest(capabilities)) fail("PROFILE_CHANGED");
    const apiKey = credentials(new URL(current.endpoint), current.selection.profileId);
    if (current.requiresKey && !apiKey) fail("MODEL_CREDENTIAL_REQUIRED");
    signal?.throwIfAborted();
    let apiRun;
    try {
      return await runCharacterModelRequest({
        telemetry,
        sessionId: `mas:${agentId}`,
        project: projectId,
        endpoint: current.endpoint,
        apiKey,
        model: approved.model,
        reasoningEffort: approved.effort,
        capabilities,
        effortSource: current.effortSource,
        onRun: (row) => { apiRun = row; },
        messages,
        tools,
        toolChoice,
        onDelta,
        onReasoning,
        onToolCallDelta,
        onRequest,
        signal,
        maxOutputTokens,
      });
    } catch (error) {
      if (apiRun) throw Object.assign(new Error(error?.message || "MODEL_ERROR"), { code: "MODEL_ERROR", httpStatus: error?.httpStatus,
        resourceCode: error?.resourceCode, retryAt: error?.retryAt, rejectedBeforeStream: error?.rejectedBeforeStream, apiRun });
      throw error;
    }
  }
  // Capability queries are side-effect free and reflect this exact binding.
  // Dispatch still re-checks the persisted profile before obtaining credentials.
  model.capabilitiesFor = (driver) => driver.kind === "api"
    && driver.provider === "configured-api"
    && (driver.profileId == null || driver.profileId === selection.profileId)
    && (!driver.model || driver.model === selection.model)
    ? structuredClone(capabilities)
    : null;
  return { selection: { ...selection }, model, capabilities: structuredClone(capabilities) };
}

// Multi-profile catalog binder for role-level model bindings across one or more
// configured profiles/providers. Never performs hidden fallback or automatic model switching.
function createConfiguredModelCatalog({
  settingsFile,
  defaultProfileId,
  defaultEffort,
  credentials,
  telemetry,
  allowedProfileIds = null,
}) {
  const allowedSet = Array.isArray(allowedProfileIds) ? new Set(allowedProfileIds) : null;

  function findAuthorizedProfile(settings, { profileId, model } = {}) {
    let profile = null;
    if (profileId) {
      profile = settings.profiles.find((item) => item.id === profileId) ?? null;
    } else if (model) {
      const matches = settings.profiles.filter(
        (item) => item.model === model && (!allowedSet || allowedSet.has(item.id))
      );
      if (matches.length === 1) profile = matches[0];
    } else {
      const targetId = defaultProfileId || settings.defaultId;
      profile = settings.profiles.find((item) => item.id === targetId) ?? null;
    }
    if (!profile) fail("PROFILE_CHANGED");
    if (allowedSet && !allowedSet.has(profile.id)) fail("PROFILE_CHANGED");
    if (model && profile.model !== model) fail("PROFILE_CHANGED");
    return profile;
  }

  function listProfiles() {
    const settings = readSettingsProfiles(settingsFile);
    return settings.profiles
      .filter((p) => !allowedSet || allowedSet.has(p.id))
      .map((profile) => {
        const endpoint = parseEndpoint(profile.baseUrl);
        const resolved = sessionProfile(profile, "");
        return {
          profileId: profile.id,
          name: profile.name,
          model: profile.model,
          provider: resolved.capabilities.provider,
          endpointOrigin: new URL(endpoint).origin,
          // Main-process revision guard only. Never pass ciphertext to a renderer.
          credentialRevision: digest([profile.id, endpoint, profile.encryptedKey || ""]),
          defaultEffort: resolved.effort,
          supportedEfforts: [...resolved.capabilities.levels],
          capabilities: structuredClone(resolved.capabilities),
          hasKey: Boolean(profile.encryptedKey),
          isDefault: profile.id === (defaultProfileId || settings.defaultId),
        };
      });
  }

  const initialSettings = readSettingsProfiles(settingsFile);
  const initialDefaultProfile = findAuthorizedProfile(initialSettings, { profileId: defaultProfileId || initialSettings.defaultId });
  const defaultBound = snapshotProfileSelection(initialDefaultProfile, defaultEffort, Boolean(defaultEffort));

  function resolveRoleBinding(driver = {}, fallbackSelection = defaultBound.selection) {
    if ((driver.kind ?? "api") !== "api") return null;
    const settings = readSettingsProfiles(settingsFile);
    const inheritsProfile = driver.profileId == null && driver.model == null;
    const inheritsEffort = driver.effort == null;
    const targetProfileId = driver.profileId ?? (inheritsProfile ? fallbackSelection?.profileId : null);
    const profile = findAuthorizedProfile(settings, {
      profileId: targetProfileId,
      model: driver.model ?? (inheritsProfile ? fallbackSelection?.model : null),
    });
    const requestedEffort = !inheritsEffort
      ? (driver.effort === "" ? undefined : driver.effort)
      : (inheritsProfile && fallbackSelection?.effort ? fallbackSelection.effort : undefined);
    const snap = snapshotProfileSelection(profile, requestedEffort, !inheritsEffort && Boolean(driver.effort));
    if (!inheritsEffort && driver.effort === "") {
      // Explicit empty string opts into profile/provider default rather than project override
      snap.selection.effortSource = snap.effortSource;
    }
    return {
      ...snap.selection,
      inherited: inheritsProfile && inheritsEffort,
      capabilitiesDigest: snap.capabilitiesDigest,
      capabilities: snap.capabilities,
    };
  }

  function capabilitiesFor(driver = {}) {
    if (driver.kind !== "api" || (driver.provider && driver.provider !== "configured-api")) return null;
    try {
      const settings = readSettingsProfiles(settingsFile);
      const profile = findAuthorizedProfile(settings, {
        profileId: driver.profileId,
        model: driver.model,
      });
      const resolved = sessionProfile(profile, "");
      return structuredClone(resolved.capabilities);
    } catch {
      return null;
    }
  }

  async function model({
    selection: approved,
    messages,
    tools,
    toolChoice,
    signal,
    maxOutputTokens,
    projectId,
    agentId,
    onDelta,
    onReasoning,
    onToolCallDelta,
    onRequest,
  }) {
    if (!approved?.profileId || !approved?.model || !approved?.identity) fail("PROFILE_CHANGED");
    const settings = readSettingsProfiles(settingsFile);
    const profile = findAuthorizedProfile(settings, { profileId: approved.profileId, model: approved.model });
    const explicitRole = approved.effortSource === "role";
    const snap = snapshotProfileSelection(
      profile,
      approved.effort || undefined,
      explicitRole
    );
    // Recompute expected identity both with catalog format and legacy single-binding format
    const legacyEndpoint = snap.endpoint;
    const legacyResolved = sessionProfile(profile, "", approved.effort || undefined);
    const legacyIdentity = digest(bindingFields(legacyResolved, legacyEndpoint));
    if (
      approved.profileId !== snap.selection.profileId
      || approved.model !== snap.selection.model
      || (approved.effort ?? "") !== snap.selection.effort
      || (approved.identity !== snap.selection.identity && approved.identity !== legacyIdentity)
    ) {
      fail("PROFILE_CHANGED");
    }
    if (approved.capabilitiesDigest && approved.capabilitiesDigest !== snap.capabilitiesDigest) {
      fail("PROFILE_CHANGED");
    }
    const apiKey = credentials(new URL(snap.endpoint), profile.id);
    if (snap.requiresKey && !apiKey) fail("MODEL_CREDENTIAL_REQUIRED");
    signal?.throwIfAborted();
    let apiRun;
    try {
      return await runCharacterModelRequest({
        telemetry,
        sessionId: `mas:${agentId}`,
        project: projectId,
        endpoint: snap.endpoint,
        apiKey,
        model: approved.model,
        reasoningEffort: approved.effort,
        capabilities: snap.capabilities,
        effortSource: approved.effortSource || snap.effortSource,
        onRun: (row) => { apiRun = row; },
        messages,
        tools,
        toolChoice,
        onDelta,
        onReasoning,
        onToolCallDelta,
        onRequest,
        signal,
        maxOutputTokens,
      });
    } catch (error) {
      if (apiRun) throw Object.assign(new Error(error?.message || "MODEL_ERROR"), { code: "MODEL_ERROR", httpStatus: error?.httpStatus,
        resourceCode: error?.resourceCode, retryAt: error?.retryAt, rejectedBeforeStream: error?.rejectedBeforeStream, apiRun });
      throw error;
    }
  }

  model.capabilitiesFor = capabilitiesFor;
  model.resolveRoleBinding = resolveRoleBinding;
  model.listProfiles = listProfiles;

  return {
    defaultSelection: { ...defaultBound.selection },
    defaultCapabilities: structuredClone(defaultBound.capabilities),
    listProfiles,
    resolveRoleBinding,
    capabilitiesFor,
    model,
  };
}

// Resolve a role's pinned API model selection for a run or validation check.
// Supports:
//   1. Catalog model services exposing model.resolveRoleBinding(driver, defaultSelection)
//   2. Explicit approved modelBindings map/list passed to runtime.create / architecture.validate
//   3. Strict inheritance of defaultSelection (failing closed with PROFILE_CHANGED on unapproved overrides)
function resolveRoleModelSelection({
  bindingKey = null,
  driver = {},
  defaultSelection,
  modelBindings = null,
  modelService = null,
  discoveredCapabilities = null,
}) {
  if ((driver.kind ?? "api") !== "api") return null;
  const inheritsAll = driver.profileId == null && driver.model == null && driver.effort == null;

  // 1. Explicit per-run modelBindings map/array takes precedence when supplied
  if (modelBindings && typeof modelBindings === "object") {
    const entries = Array.isArray(modelBindings)
      ? modelBindings
      : Object.entries(modelBindings).map(([k, v]) => ({ key: k, ...v }));
    const direct = (bindingKey && entries.find((e) => e.key === bindingKey))
      || (driver.profileId && entries.find((e) => e.profileId === driver.profileId && (!driver.model || e.model === driver.model)))
      || (driver.model && !driver.profileId && entries.find((e) => e.model === driver.model));
    if (direct) {
      const normalized = normalizeSelectionInput({
        ...direct,
        effort: driver.effort != null ? driver.effort : (direct.effort ?? ""),
      });
      if (driver.profileId != null && driver.profileId !== normalized.profileId) fail("PROFILE_CHANGED");
      if (driver.model != null && driver.model !== normalized.model) fail("PROFILE_CHANGED");
      const cap = direct.capabilities ?? discoveredCapabilities ?? modelService?.capabilitiesFor?.({ ...driver, ...normalized }) ?? null;
      if (cap && normalized.effort && Array.isArray(cap.levels) && cap.levels.length && !cap.levels.includes(normalized.effort)) {
        fail("UNSUPPORTED_EFFORT");
      }
      return {
        ...normalized,
        effortSource: driver.effort != null && driver.effort !== "" ? "role" : (normalized.effortSource ?? "profile"),
        inherited: inheritsAll,
        ...(cap ? { capabilities: structuredClone(cap), capabilitiesDigest: digest(cap) } : {}),
      };
    }
  }

  // 2. Configured catalog resolver
  if (typeof modelService?.resolveRoleBinding === "function") {
    return modelService.resolveRoleBinding(driver, defaultSelection);
  }

  // 3. Fallback to project defaultSelection only when all explicit driver fields match it
  if (!defaultSelection) fail("PROFILE_CHANGED");
  for (const k of ["profileId", "model", "effort"]) {
    if (driver[k] != null && driver[k] !== (defaultSelection[k] ?? "")) {
      fail("PROFILE_CHANGED");
    }
  }
  const cap = discoveredCapabilities ?? modelService?.capabilitiesFor?.({ ...driver, ...defaultSelection }) ?? null;
  return {
    profileId: defaultSelection.profileId,
    model: defaultSelection.model,
    effort: defaultSelection.effort ?? "",
    identity: defaultSelection.identity,
    effortSource: defaultSelection.effortSource ?? (defaultSelection.effort ? "profile" : "provider"),
    inherited: inheritsAll,
    ...(cap ? { capabilities: structuredClone(cap), capabilitiesDigest: digest(cap) } : {}),
  };
}

module.exports = {
  bindConfiguredModel,
  createConfiguredModelCatalog,
  resolveRoleModelSelection,
  createChatGPTPlanProvider: require("./chatgpt-plan").createChatGPTPlanProvider,
};
