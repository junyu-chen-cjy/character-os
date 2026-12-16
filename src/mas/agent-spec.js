"use strict";

const { fail, boundedString: text, subset, MESSAGE_TYPES, MAX } = require("./domain");
const { SIDE_EFFECT_CLASSES, normalizeToolSchema } = require("./tool-governance");

const layers = ["L1", "L2", "L3"];
const drivers = ["api", "native", "programmable"];
const toolKinds = ["character", "local", "mcp", "native-tool", "native-skill", "provider-capability"];
const features = [
  "independentInstance", "createSession", "bindSession", "roleInstructions", "selectModel", "selectEffort",
  "configureTools", "steer", "structuredOutput", "background", "readOnly", "nativeSubagents", "limitNativeSubagents", "disableNativeSubagents",
  "discoverNativeSubagents", "peerMessages", "lifecycle", "cancel", "pause", "resume", "usage", "subscriptionQuota", "artifacts",
];
const secrets = /(?:\b(?:sk-|ghp_|github_pat_)[\w-]{12,}|-----BEGIN [A-Z ]*PRIVATE KEY|\bBearer\s+\S+|\b(?:api[_-]?key|password|access[_-]?token|secret)\s*[:=]\s*\S+)/i;

function safe(value, max = 120) {
  if (secrets.test(text(value, max))) fail("SECRET_IN_CONFIGURATION");
  return value;
}

function fields(input, allowed) {
  if (!input || Object.getPrototypeOf(input) !== Object.prototype
    || Object.keys(input).some(key => !allowed.includes(key))) fail("INVALID_CONTRACT");
  return input;
}

function key(value) {
  if (!/^[\w][\w.:-]{0,99}$/.test(safe(value, 100)) || ["__proto__", "prototype", "constructor"].includes(value)) fail("INVALID_KEY");
  return value;
}

function list(items, fn = key, max = 32) {
  if (!Array.isArray(items) || items.length > max) fail("INVALID_LIST");
  return [...new Set(items.map(item => fn(item)))];
}

function one(value, options) {
  if (!options.includes(value)) fail("INVALID_CONTRACT");
  return value;
}

function flag(value, fallback = false) {
  if (value === undefined) return fallback;
  return one(value, [true, false]);
}

function integer(value, max, min = 0) {
  if (!Number.isSafeInteger(value) || value < min || value > max) fail("INVALID_LIMIT");
  return value;
}

function programSpec(input, provider) {
  fields(input, ["version", "sandbox", "shell", "maxConcurrent", "specialist", "agent", "timeoutMs"]);
  one(provider, ["codex", "antigravity"]);
  const codex = provider === "codex";
  const child = input.specialist;
  if (child) {
    fields(child, ["name", "description", "instructions", "model", "effort"]);
    if (!codex || !/^[a-z][a-z0-9_]{0,39}$/.test(child.name)) fail("SPECIALIST_UNAVAILABLE");
  }
  return {
    version: one(input.version, [1]),
    sandbox: one(input.sandbox, codex ? ["read-only","workspace-write"] : ["terminal-restricted","accept-edits"]),
    shell: one(input.shell ?? (codex ? "sandboxed" : "deny"), codex ? ["sandboxed", "disabled"] : ["deny"]),
    maxConcurrent: input.maxConcurrent == null ? null : integer(input.maxConcurrent, 4, 1),
    agent: input.agent == null ? null : key(input.agent),
    timeoutMs: integer(input.timeoutMs ?? 120000, 300000, 1000),
    specialist: child ? { name: key(child.name), description: safe(child.description, 200),
      instructions: safe(child.instructions, 800), model: key(child.model), effort: key(child.effort) } : null,
  };
}

function driverSpec(input = {}) {
  fields(input, ["kind", "provider", "harness", "access", "auth", "resource", "billing", "model", "profileId", "effort",
    "workspace", "session", "program", "required", "observability", "controls"]);
  const kind = one(input.kind ?? "api", drivers);
  const api = kind === "api";
  const provider = key(input.provider ?? (api ? "configured-api" : "unbound"));
  const program = input.program && kind === "programmable" ? programSpec(input.program, provider) : null;
  if (input.program !== undefined && !program) fail("INVALID_CONTRACT");
  return {
    ...(program ? { program } : {}),
    kind, provider, harness: key(input.harness ?? (api ? "character-mas" : provider)),
    access: key(input.access ?? (api ? "model-service" : kind === "native" ? "character-bridge" : "unspecified")),
    auth: one(input.auth ?? (api ? "profile" : "unknown"), ["profile", "subscription", "api-key", "local", "unknown"]),
    resource: key(input.resource ?? (api ? "configured-profile" : "unknown")),
    billing: one(input.billing ?? "unknown", ["subscription", "metered", "local", "unknown"]),
    model: input.model == null ? null : safe(input.model), profileId: input.profileId == null ? null : safe(input.profileId),
    effort: input.effort == null ? null : input.effort === "" ? "" : safe(input.effort, 24),
    workspace: one(input.workspace ?? (api ? "project" : "exact-root"), ["project", "exact-root"]),
    session: one(input.session ?? (api ? "instance" : "bind"), ["instance", "bind", "create"]),
    required: subset(input.required ?? [], features),
    observability: subset(input.observability ?? [], features), controls: subset(input.controls ?? [], features),
  };
}

// A declaration never promotes itself to a verified capability. These are adapter
// boundaries observed in this repository, not vendor-wide claims about a product.
function capabilities(input, observation = {}) {
  const driver = driverSpec(input);
  const { kind, provider } = driver;
  const matrix = Object.fromEntries(features.map(name => [name, { status: "unknown", control: "unobservable", source: "none" }]));
  function mark(names, status, control, source) {
    for (const name of names) matrix[name] = { status, control, source };
  }
  for (const name of [...driver.controls, ...driver.observability]) mark([name], "declared", "unobservable", "spec");
  const api = kind === "api" && provider === "configured-api" && driver.harness === "character-mas" && driver.access === "model-service";
  const bridge = kind === "native" && ["codex", "antigravity"].includes(provider)
    && driver.harness === provider && driver.access === "character-bridge";
  if (api) {
    mark(["independentInstance", "roleInstructions", "configureTools", "readOnly", "disableNativeSubagents",
      "peerMessages", "lifecycle", "cancel", "pause", "resume", "artifacts"], "verified", "runtime", "mas-runtime");
    mark(["nativeSubagents", "createSession", "bindSession", "subscriptionQuota", "discoverNativeSubagents",
      "limitNativeSubagents"], "unsupported", "unobservable", "model-service");
    mark(["selectModel", "usage"], "declared", "provider", "configured-profile");
    const bound = observation.modelCapabilities;
    if (bound?.levels?.length) {
      mark(["selectEffort"], "declared", "provider", bound.source);
    } else if (bound && bound.source !== "unknown") {
      mark(["selectEffort"], "unsupported", "unobservable", bound.source);
    }
  }
  if (bridge) {
    const verified = provider === "codex" ? "verified" : "declared";
    mark(["lifecycle", "artifacts", "subscriptionQuota"], verified, "provider",
      provider === "codex" ? "mas-phase-3-hybrid" : "adapter-only");
    mark(["bindSession", "usage"], "verified", "provider", "mas-phase-5");
    mark(["createSession"], "verified", "provider", provider === "codex" ? "desktop-host" : "confirmed-foreground");
    mark(["peerMessages", "independentInstance"], "verified", "runtime", "mas-native-protocol");
    mark(["roleInstructions"], "verified", "advisory", "mas-phase-5");
    mark(["readOnly"], "declared", "advisory", "bridge-instruction");
    if (provider === "codex") {
      mark(["nativeSubagents"], "verified", "advisory", "mas-phase-5");
      mark(["discoverNativeSubagents"], "verified", "provider", "thread/items/list");
      mark(["cancel"], "declared", "provider", "turn/interrupt");
    }
    mark(["pause", "resume", "configureTools", "disableNativeSubagents", "limitNativeSubagents"],
      "unsupported", "unobservable", "bridge");
  }
  const emptyThread = kind === "native" && provider === "codex" && driver.harness === provider && driver.access === "codex-empty-thread";
  if (emptyThread) {
    mark(["createSession","readOnly","selectModel","selectEffort","background","structuredOutput","usage","subscriptionQuota"],
      "verified","provider","thread/start");
    mark(["independentInstance","lifecycle","peerMessages","artifacts"],"verified","runtime","mas.v1");
    mark(["bindSession","pause","resume","configureTools","cancel","steer"],"unsupported","unobservable","new-thread-only");
  }
  const program = kind === "programmable" && driver.program?.version === 1 && driver.harness === provider
    && driver.access === (provider === "codex" ? "app-server-v2" : "agy-stream-json");
  if (program) {
    mark(["independentInstance", "peerMessages", "artifacts"], "verified", "runtime", "mas.v1");
    mark(["createSession", "lifecycle", "selectModel", "usage", "subscriptionQuota", "structuredOutput", "background"], "verified", "provider", driver.access);
    mark(["roleInstructions"], "verified", provider === "codex" ? "provider" : "advisory", driver.access);
    mark(["pause", "bindSession", "limitNativeSubagents"], "unsupported", "unobservable", driver.access);
    mark(["resume"], "declared", "provider", "owned-session-only");
    if (provider === "codex") {
      mark(["selectEffort", "readOnly", "steer", "cancel", "discoverNativeSubagents"], "verified", "provider", "app-server-v2");
      mark(["nativeSubagents"], "verified", "advisory", "project-agent");
      mark(["disableNativeSubagents"], "declared", "provider", "agents.enabled");
    } else {
      mark(["readOnly", "steer", "cancel", "disableNativeSubagents"], "unsupported", "unobservable", "agy-stream-json");
    }
  }
  const discovered = {};
  for (const name of features) {
    if (typeof observation[name] !== "boolean") continue;
    discovered[name] = observation[name];
    if (!observation[name]) mark([name], "unsupported", "unobservable", "discovery");
    else if (matrix[name].status === "unknown") mark([name], "declared", "unobservable", "discovery");
  }
  return { schemaVersion: 1, provider, kind, adapter: Boolean(api || bridge || program || emptyThread), discovered, features: matrix,
    ...(api && observation.modelCapabilities ? { modelCapabilities: observation.modelCapabilities } : {}) };
}

function driverIssues(spec, observation) {
  const d = spec.driver;
  const cap = capabilities(d, observation);
  const issues = [];
  if (!cap.adapter) issues.push("ADAPTER_UNAVAILABLE");
  const required = new Set(d.required);
  const policy = spec.delegationPolicy;
  if (policy.allowNativeSubagents === false) required.add("disableNativeSubagents");
  if (policy.maxNative != null && policy.allowNativeSubagents !== false) required.add("limitNativeSubagents");
  if (spec.toolBindings.length && d.kind === "api") required.add("configureTools");
  if (d.kind === "native" && cap.discovered.bindSession === false) issues.push("SESSION_UNAVAILABLE");
  if (d.kind === "native" && d.session === "create" && cap.discovered.createSession === false) issues.push("CREATION_UNAVAILABLE");
  if (spec.permissionPolicy.readOnly) required.add("readOnly");
  if (d.kind === "api" && (d.auth !== "profile" || d.resource !== "configured-profile" || d.billing !== "unknown")) {
    issues.push("UNVERIFIED_RESOURCE");
  }
  if (d.kind === "native" && (d.auth !== "unknown" || d.resource !== "unknown" || d.billing !== "unknown")) {
    issues.push("UNVERIFIED_RESOURCE");
  }
  if (d.kind === "native" && (!["create", "bind"].includes(d.session) || d.workspace !== "exact-root")) issues.push("SESSION_MODE_UNAVAILABLE");
  if (d.kind === "api" && (d.session !== "instance" || d.workspace !== "project")) issues.push("SESSION_MODE_UNAVAILABLE");
  if (d.kind === "native" && d.access === "codex-empty-thread") {
    if (d.session !== "create" || !d.model || !/^[a-zA-Z0-9_.-]{1,100}$/.test(d.model) || !d.effort || d.profileId || !spec.permissionPolicy.readOnly ||
        policy.allowNativeSubagents === true) issues.push("NATIVE_TARGET_UNVERIFIED");
  } else if (d.kind === "native" && (d.model || d.profileId || d.effort != null)) issues.push("UNVERIFIED_NATIVE_SELECTION");
  if (d.kind === "programmable" && cap.adapter) {
    const codex = d.provider === "codex";
    if (d.session !== "create" || d.workspace !== "exact-root") issues.push("SESSION_MODE_UNAVAILABLE");
    if (d.auth !== "subscription" || d.resource !== (codex ? "chatgpt" : "google-ai")
        || d.billing !== "subscription" || d.profileId) issues.push("UNVERIFIED_RESOURCE");
    if (!d.model || !/^[a-zA-Z0-9_.-]{1,100}$/.test(d.model) || !d.effort) issues.push("MODEL_REQUIRED");
    if (["workspace-write","accept-edits"].includes(d.program.sandbox) &&
        (spec.permissionPolicy.readOnly || d.program.agent || policy.allowNativeSubagents || d.program.specialist)) issues.push("WRITE_SCOPE");
    if (d.program.agent && codex) issues.push("UNSUPPORTED_AGENT");
    if (d.program.maxConcurrent && (!codex || policy.allowNativeSubagents !== true)) issues.push("SUBAGENT_CONCURRENCY");
    if (d.program.specialist && policy.allowNativeSubagents !== true) issues.push("SPECIALIST_UNAVAILABLE");
  }
  for (const name of required) {
    const row = cap.features[name];
    if (row.status !== "verified" || !["runtime", "provider"].includes(row.control)) issues.push("HARD_REQUIREMENT:" + name);
  }
  return issues;
}

function limits(input = {}) {
  fields(input, ["calls", "cost", "concurrency"]);
  return Object.fromEntries(["calls", "cost", "concurrency"].map(k => [k, integer(input[k] ?? MAX[k], MAX[k], k === "concurrency" ? 1 : 0)]));
}

function agentSpec(input) {
  fields(input, ["id", "version", "schemaVersion", "layer", "identity", "responsibilities", "systemInstructions",
    "driver", "toolBindings", "delegationPolicy", "permissionPolicy", "contextPolicy", "memoryPolicy",
    "communicationPolicy", "resourceBudget", "verificationPolicy"]);
  const driver = driverSpec(input.driver);
  const p = fields(input.permissionPolicy ?? {}, ["grants", "readOnly"]);
  const grants = list(p.grants ?? []);
  const d = fields(input.delegationPolicy ?? {}, ["allowManagedSubagents", "allowNativeSubagents", "maxNative", "maxDirect",
    "maxDepth", "maxConcurrent", "roles", "drivers", "inheritTools", "permissionCeiling", "childBudget",
    "allowRedelegation", "acceptance", "reclaim"]);
  const c = fields(input.communicationPolicy ?? {}, ["send", "receive", "broadcast", "layers"]);
  const ctx = fields(input.contextPolicy ?? {}, ["privateState", "inbox", "blackboard", "maxContextTokens", "compaction"]);
  const memory = fields(input.memoryPolicy ?? {}, ["working", "longTerm"]);
  const verification = fields(input.verificationPolicy ?? {}, ["criteria", "independent"]);
  const managed = flag(d.allowManagedSubagents);
  const tools = list(input.toolBindings ?? []);
  const ceiling = subset(d.permissionCeiling ?? grants, grants);
  return {
    schemaVersion: one(input.schemaVersion ?? 1, [1]), id: key(input.id), version: integer(input.version ?? 1, 1e9, 1),
    layer: one(input.layer, layers), identity: safe(input.identity, 100),
    responsibilities: list(input.responsibilities ?? [], v => safe(v, 300), 8),
    systemInstructions: input.systemInstructions === "" || input.systemInstructions === undefined ? "" : safe(input.systemInstructions, 1200),
    driver, toolBindings: tools, permissionPolicy: { grants, readOnly: flag(p.readOnly) },
    delegationPolicy: {
      allowManagedSubagents: managed, allowNativeSubagents: d.allowNativeSubagents === undefined
        ? driver.kind === "api" ? false : null : one(d.allowNativeSubagents, [true, false, null]),
      maxNative: d.maxNative == null ? null : integer(d.maxNative, 1000),
      maxDirect: integer(d.maxDirect ?? (managed ? 1 : 0), MAX.agents),
      maxDepth: integer(d.maxDepth ?? (managed ? 1 : 0), MAX.depth),
      maxConcurrent: integer(d.maxConcurrent ?? 1, MAX.concurrency, 1),
      roles: list(d.roles ?? []), drivers: subset(d.drivers ?? ["api"], drivers),
      inheritTools: subset(d.inheritTools ?? [], tools), permissionCeiling: ceiling, childBudget: limits(d.childBudget),
      allowRedelegation: flag(d.allowRedelegation), acceptance: list(d.acceptance ?? [], v => safe(v, 240), 8),
      reclaim: one(d.reclaim ?? "run-end", ["run-end", "explicit", "on-settlement"]),
    },
    contextPolicy: {
      privateState: flag(ctx.privateState, true),
      inbox: flag(ctx.inbox, true),
      blackboard: flag(ctx.blackboard, true),
      ...(ctx.maxContextTokens !== undefined ? { maxContextTokens: integer(ctx.maxContextTokens, 2_000_000, 256) } : {}),
      ...(ctx.compaction !== undefined ? { compaction: one(ctx.compaction, ["deterministic", "model-assisted"]) } : {}),
    },
    memoryPolicy: { working: flag(memory.working, true), longTerm: one(memory.longTerm ?? "disabled", ["disabled", "read"]) },
    communicationPolicy: { send: subset(c.send ?? [], MESSAGE_TYPES), receive: subset(c.receive ?? [], MESSAGE_TYPES),
      broadcast: flag(c.broadcast), layers: subset(c.layers ?? layers, layers) },
    resourceBudget: limits(input.resourceBudget),
    verificationPolicy: { criteria: list(verification.criteria ?? [], v => safe(v, 240), 8), independent: flag(verification.independent) },
  };
}

function projectPolicy(input = {}) {
  fields(input, ["allowManagedSubagents", "allowNativeSubagents", "drivers"]);
  return { allowManagedSubagents: flag(input.allowManagedSubagents, true),
    allowNativeSubagents: flag(input.allowNativeSubagents, true), drivers: subset(input.drivers ?? drivers, drivers) };
}

function projectIssues(spec, policy, observation) {
  if (!policy.drivers.includes(spec.driver.kind)) return ["DRIVER_SCOPE"];
  if (!policy.allowManagedSubagents && spec.delegationPolicy.allowManagedSubagents) return ["MANAGED_DENIED"];
  const d = spec.delegationPolicy;
  return driverIssues(policy.allowNativeSubagents ? spec : {
    ...spec, delegationPolicy: { ...d, allowNativeSubagents: false },
  }, observation);
}

function toolSpec(input) {
  fields(input, ["id", "kind", "description", "configurable", "provider", "parameters", "sideEffect", "timeoutMs"]);
  return {
    id: key(input.id),
    kind: one(input.kind, toolKinds),
    description: safe(input.description, 280),
    configurable: flag(input.configurable, !["native-tool", "native-skill", "provider-capability"].includes(input.kind)),
    provider: key(input.provider ?? "character"),
    ...(input.parameters !== undefined ? { parameters: normalizeToolSchema(input.parameters) } : {}),
    ...(input.sideEffect !== undefined ? { sideEffect: one(input.sideEffect, SIDE_EFFECT_CLASSES) } : {}),
    ...(input.timeoutMs !== undefined ? { timeoutMs: integer(input.timeoutMs, 120_000, 50) } : {}),
  };
}

function toolRegistry(tools, declarations = []) {
  const rows = declarations.map(toolSpec);
  for (const id of Object.keys(tools)) {
    if (!rows.some(t => t.id === id)) rows.push(toolSpec({ id, kind: "local", description: id }));
  }
  if (new Set(rows.map(t => t.id)).size !== rows.length) fail("DUPLICATE_TOOL");
  return rows.map(t => ({ ...t, implemented: Object.hasOwn(tools, t.id) && typeof tools[t.id] === "function" }));
}

function resolveTools(spec, registry, grants, inherited) {
  const desired = spec.toolBindings;
  const parentAllowed = desired.filter(id => !inherited || inherited.includes(id));
  const readOnly = Boolean(spec.permissionPolicy?.readOnly);
  const supported = registry.filter(t => t.implemented && spec.driver.kind === "api"
    && ["character", "local", "mcp"].includes(t.kind) && t.configurable
    && (!readOnly || (t.sideEffect ?? "read-only") === "read-only")).map(t => t.id);
  const effective = parentAllowed.filter(id => supported.includes(id) && grants.includes("tool:" + id));
  const uncontrolled = registry.filter(t => !t.configurable && t.provider === spec.driver.provider).map(t => t.id);
  return { desired, supported, parentAllowed, effective, unavailable: desired.filter(id => !effective.includes(id)), uncontrolled };
}

module.exports = { layers, drivers, features, fields, key, flag, one, integer, safe, list, agentSpec, driverSpec,
  capabilities, driverIssues, projectPolicy, projectIssues, toolSpec, toolRegistry, resolveTools };
