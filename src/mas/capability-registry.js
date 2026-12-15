"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { digest } = require("../agent-integration/dispatch-authorization");
const { key, safe, integer, list, one, drivers, capabilities, toolSpec } = require("./agent-spec");
const { fail } = require("./domain");
const { parseAndValidateToolArguments, normalizeToolSchema } = require("./tool-governance");

const types = ["character", "local", "custom", "mcp", "resource", "prompt", "skill", "native-skill",
  "native-tool", "programmable", "external"];
const functions = new Set(["character", "local", "custom", "mcp", "external"]);
const check = (value, schema) => {
  const parsed = parseAndValidateToolArguments(value, schema);
  if (!parsed.ok) fail(parsed.code);
  return parsed.value;
};

// Only trusted host code registers implementations. Neither the renderer nor a discovery
// response can supply JS, credentials, privilege declarations or executable paths.
function createRegistry() {
  const entries = new Map();
  function register(input, implementation) {
    const id = key(input.id);
    const version = integer(input.version, 1e9, 1);
    const type = one(input.type, types);
    const fn = functions.has(type);
    if (fn && (!input.input || input.input.type !== "object")) fail("INVALID_TOOL_SCHEMA");
    if (implementation && (!fn || typeof implementation !== "function")) fail("NOT_EXECUTABLE");
    const previous = entries.get(id)?.at(-1)?.meta;
    const provider = key(input.provider);
    if (previous && (previous.version >= version || previous.provider !== provider || previous.type !== type)) fail("VERSION_CONFLICT");
    const meta = {
      id, version, type, provider, source: safe(input.source, 240), name: safe(input.name ?? id),
      description: safe(input.description, 280), drivers: list(input.drivers, d => one(d, drivers)),
      input: fn ? normalizeToolSchema(input.input) : input.input ?? null,
      output: input.output ? normalizeToolSchema(input.output) : null,
      permissions: list(input.permissions ?? (fn ? ["tool:" + id] : [])),
      groups: list(input.groups ?? []), resources: input.resources ?? {}, configuration: input.configuration ?? "host",
      execution: input.execution ?? (fn ? "harness" : "metadata"), observation: input.observation ?? "receipt",
      verification: input.verification ?? "unverified", available: input.enabled !== false && (!fn || !!implementation),
      sideEffect: fn ? one(input.sideEffect, ["read-only","idempotent","side-effecting","approval-required"]) : null,
      timeoutMs: integer(input.timeoutMs ?? 15000, 120000, 50),
      ...(type === "skill" ? { content: safe(input.content, 1200), roles: list(input.roles ?? []),
        dependencies: list(input.dependencies ?? []) } : {}),
    };
    if (fn && !meta.permissions.includes("tool:" + id)) fail("PERMISSION_SCOPE");
    if (!entries.has(id)) entries.set(id, []);
    entries.get(id).push({ meta: structuredClone(meta), implementation });
    return structuredClone(meta);
  }
  function read(id, version) {
    const versions = entries.get(id);
    return structuredClone((version ? versions?.find(e => e.meta.version === version) : versions?.at(-1))?.meta);
  }
  const catalog = () => Array.from(entries.keys(), id => read(id));
  function resolve({ driver, role, defaults = [], inherit = true, allow = [], groups = [], skills = [], policies = [] }) {
    const selected = new Set([...(inherit ? defaults : []), ...allow]);
    for (const item of catalog()) if (item.groups.some(g => groups.includes(g))) selected.add(item.id);
    const tools = [...selected].filter(id => {
      const item = read(id);
      return item?.available && functions.has(item.type) && item.drivers.includes(driver) && driver === "api"
        && policies.every(p => (!p.allow || p.allow.includes(id)) && !p.deny?.includes(id)
          && (!p.readOnly || item.sideEffect === "read-only")
          && (!p.effects || p.effects.includes(item.sideEffect)));
    });
    const guidance = skills.map(id => {
      const s = read(id);
      if (s?.type !== "skill" || !s.available || !s.drivers.includes(driver) ||
        (s.roles.length && !s.roles.includes(role)) || s.dependencies.some(dep => !tools.includes(dep))) fail("SKILL_DEPENDENCY");
      return s;
    });
    return { tools, guidance, excluded: [...selected].filter(id => !tools.includes(id)) };
  }

  function harness(authority) {
    const tools = Object.create(null), toolDefinitions = [], fingerprints = {};
    for (const item of catalog().filter(c => functions.has(c.type) && c.available)) {
      const { id, description, provider, sideEffect, timeoutMs } = item;
      const entry = entries.get(id).at(-1);
      fingerprints[id] = digest(item);
      toolDefinitions.push(toolSpec({ id, description, provider, sideEffect, timeoutMs,
        parameters: item.input, kind: ["character","mcp"].includes(item.type) ? item.type : "local" }));
      tools[id] = async (input, ctx) => {
        if (entry !== entries.get(id).at(-1)) fail("CAPABILITY_CHANGED");
        const args = check(ctx.direct ? input.task : input, item.input);
        if (ctx.direct && sideEffect !== 'read-only') fail('HARNESS_REQUIRED');
        ctx.signal?.throwIfAborted();
        // Synchronous reservation by the host, immediately before crossing the effect boundary.
        const { grants, policies, driver, root, approved } = authority(structuredClone(item), ctx);
        if (driver !== "api" || !item.drivers.includes(driver) || item.permissions.some(p => !grants.includes(p))
          || !policies.length || !resolve({ driver, allow: [id], policies }).tools.length
          || (sideEffect === "approval-required" && !approved)) fail("PERMISSION_SCOPE");
        const scope = {};
        if (item.resources.fileParam) {
          const name = args[item.resources.fileParam];
          if (!root || !name || path.isAbsolute(name) || name.split(/[\\/]/).some(p => !p || p === "." || p === "..")
            || !policies.every(p => p.files?.includes(name))) fail("FILE_SCOPE");
          const file = path.resolve(root, name);
          if (fs.realpathSync(file) !== file || !file.startsWith(root + path.sep)) fail("FILE_SCOPE");
          scope.file = file;
        }
        if (item.resources.urlParam) {
          const url = new URL(args[item.resources.urlParam]);
          if (url.protocol !== "https:" || url.username || url.password || !policies.every(p => p.origins?.includes(url.origin))) fail("NETWORK_SCOPE");
          scope.url = url.href;
        }
        const result = await entry.implementation(args, { ...ctx, ...scope });
        if (item.output && (!result || typeof result !== "object" || Array.isArray(result))) fail("TOOL_OUTPUT_INVALID");
        return item.output ? check(result, item.output) : result;
      };
    }
    return { tools, toolDefinitions, fingerprints };
  }
  return { register, catalog, read, resolve, harness };
}

function builtinRegistry() {
  const registry = createRegistry();
  const properties = { sha256: { type: "string" }, bytes: { type: "integer" } };
  const hash = data => ({ bytes: data.length, sha256: createHash("sha256").update(data).digest("hex") });
  for (const [id, param, description, run] of [
    ["text_digest","text","SHA-256 and UTF-8 byte length", a => hash(Buffer.from(a.text))],
    ["file_digest","file","SHA-256 of a permitted project file", (_, { file }) => {
      const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
      try {
        const stat = fs.fstatSync(fd);
        if (!stat.isFile() || stat.nlink !== 1 || stat.size > 1048576) fail("FILE_SCOPE");
        return hash(fs.readFileSync(fd));
      } finally { fs.closeSync(fd); }
    }],
  ]) registry.register({ id, type: "character", version: 1, source: "character-os", provider: "character",
    description, verification: "local", drivers: ["api"], sideEffect: "read-only", groups: ["integrity"],
    resources: param === "file" ? { fileParam: param } : {},
    input: { type: "object", properties: { [param]: { type: "string", maxLength: 12000 } }, required: [param], additionalProperties: false },
    output: { type: "object", properties, required: Object.keys(properties), additionalProperties: false } }, run);
  registry.register({ id: "integrity_review", type: "skill", version: 1, source: "character-os", provider: "character",
    description: "Check text integrity", drivers: ["api"], dependencies: ["text_digest"], execution: "guidance",
    content: "Use text_digest for exact UTF-8 lengths and hashes. Report the byte length and digest together." });
  for (const provider of ["codex","antigravity"]) for (const kind of ["native","programmable"]) {
    const access = provider === "codex" ? "app-server-v2" : "agy-stream-json";
    const matrix = capabilities({ kind, provider, ...(kind === "native" ? {} : { access,
      program: { version: 1, sandbox: provider === "codex" ? "read-only" : "terminal-restricted" } }) });
    for (const [feature, info] of Object.entries(matrix.features)) {
      registry.register({ id: [provider,kind,feature].join("."), type: kind === "native" ? "native-tool" : kind,
        name: feature, description: feature, version: 1, source: info.source, provider, drivers: [kind],
        enabled: info.status === "verified", configuration: info.control, observation: info.control, verification: info.status });
    }
  }
  return registry;
}

module.exports = { createRegistry, builtinRegistry };
