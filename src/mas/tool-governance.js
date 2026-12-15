"use strict";

const { randomUUID } = require("node:crypto");
const { digest } = require("../agent-integration/dispatch-authorization");
const { fail, boundedString } = require("./domain");

const SIDE_EFFECT_CLASSES = ["read-only", "idempotent", "side-effecting", "approval-required"];
const DEFAULT_TOOL_TIMEOUT_MS = 15_000;
const MAX_TOOL_RESULT_CHARS = 12_000;
const SCHEMA_TYPES = ["object", "array", "string", "integer", "number", "boolean", "null"];

function canonicalize(value) {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(canonicalize);
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .filter((k) => value[k] !== undefined)
      .map((k) => [k, canonicalize(value[k])])
  );
}

function normalizeToolSchema(schema, depth = 0) {
  if (schema == null) {
    return { type: "object", properties: {}, additionalProperties: true };
  }
  if (depth > 8 || typeof schema !== "object" || Array.isArray(schema)) {
    fail("INVALID_TOOL_SCHEMA");
  }
  const allowedKeys = [
    "type", "description", "properties", "required", "additionalProperties",
    "enum", "const", "minLength", "maxLength", "pattern",
    "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum",
    "items", "minItems", "maxItems", "uniqueItems", "anyOf", "oneOf",
  ];
  if (Object.keys(schema).some((k) => !allowedKeys.includes(k))) {
    fail("INVALID_TOOL_SCHEMA");
  }
  const out = {};
  if (schema.type !== undefined) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!types.length || types.some((t) => !SCHEMA_TYPES.includes(t))) fail("INVALID_TOOL_SCHEMA");
    out.type = Array.isArray(schema.type) ? [...new Set(types)] : schema.type;
  }
  if (schema.description !== undefined) out.description = boundedString(schema.description, 400, true);
  if (schema.properties !== undefined) {
    if (!schema.properties || typeof schema.properties !== "object" || Array.isArray(schema.properties)) {
      fail("INVALID_TOOL_SCHEMA");
    }
    const entries = Object.entries(schema.properties);
    if (entries.length > 64) fail("INVALID_TOOL_SCHEMA");
    out.properties = Object.fromEntries(entries.map(([k, v]) => {
      if (!/^[a-zA-Z_][\w.-]{0,63}$/.test(k) || ["__proto__", "prototype", "constructor"].includes(k)) {
        fail("INVALID_TOOL_SCHEMA");
      }
      return [k, normalizeToolSchema(v, depth + 1)];
    }));
  }
  if (schema.required !== undefined) {
    if (!Array.isArray(schema.required) || schema.required.length > 64
        || schema.required.some((k) => typeof k !== "string" || !k)) fail("INVALID_TOOL_SCHEMA");
    out.required = [...new Set(schema.required)];
  }
  if (schema.additionalProperties !== undefined) {
    out.additionalProperties = typeof schema.additionalProperties === "boolean"
      ? schema.additionalProperties
      : normalizeToolSchema(schema.additionalProperties, depth + 1);
  }
  if (schema.enum !== undefined) {
    if (!Array.isArray(schema.enum) || !schema.enum.length || schema.enum.length > 64) fail("INVALID_TOOL_SCHEMA");
    out.enum = structuredClone(schema.enum);
  }
  if (Object.hasOwn(schema, "const")) out.const = structuredClone(schema.const);
  for (const k of ["minLength", "maxLength", "minItems", "maxItems"]) {
    if (schema[k] !== undefined) {
      if (!Number.isSafeInteger(schema[k]) || schema[k] < 0 || schema[k] > 200_000) fail("INVALID_TOOL_SCHEMA");
      out[k] = schema[k];
    }
  }
  if (schema.pattern !== undefined) {
    if (typeof schema.pattern !== "string" || !schema.pattern || schema.pattern.length > 240) fail("INVALID_TOOL_SCHEMA");
    try { new RegExp(schema.pattern); } catch { fail("INVALID_TOOL_SCHEMA"); }
    out.pattern = schema.pattern;
  }
  for (const k of ["minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum"]) {
    if (schema[k] !== undefined) {
      if (typeof schema[k] !== "number" || !Number.isFinite(schema[k])) fail("INVALID_TOOL_SCHEMA");
      out[k] = schema[k];
    }
  }
  if (schema.items !== undefined) out.items = normalizeToolSchema(schema.items, depth + 1);
  if (schema.uniqueItems !== undefined) {
    if (typeof schema.uniqueItems !== "boolean") fail("INVALID_TOOL_SCHEMA");
    out.uniqueItems = schema.uniqueItems;
  }
  for (const k of ["anyOf", "oneOf"]) {
    if (schema[k] !== undefined) {
      if (!Array.isArray(schema[k]) || !schema[k].length || schema[k].length > 16) fail("INVALID_TOOL_SCHEMA");
      out[k] = schema[k].map((item) => normalizeToolSchema(item, depth + 1));
    }
  }
  return out;
}

function matchesType(value, type) {
  if (type === "null") return value === null;
  if (type === "array") return Array.isArray(value);
  if (type === "object") return Boolean(value) && typeof value === "object" && !Array.isArray(value)
    && Object.getPrototypeOf(value) === Object.prototype;
  if (type === "integer") return Number.isSafeInteger(value);
  if (type === "number") return typeof value === "number" && Number.isFinite(value);
  return typeof value === type;
}

function checkSchema(schema, value, path = "$") {
  if (schema.anyOf) {
    const anyMatch = schema.anyOf.some((branch) => checkSchema(branch, value, path) === null);
    if (!anyMatch) return `${path} did not match any allowed schema variant`;
  }
  if (schema.oneOf) {
    const matches = schema.oneOf.filter((branch) => checkSchema(branch, value, path) === null).length;
    if (matches !== 1) return `${path} must match exactly one schema variant`;
  }
  if (schema.type !== undefined) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!types.some((t) => matchesType(value, t))) {
      return `${path} must be of type ${types.join("|")}`;
    }
  }
  if (Object.hasOwn(schema, "const") && JSON.stringify(canonicalize(value)) !== JSON.stringify(canonicalize(schema.const))) {
    return `${path} did not match required constant`;
  }
  if (schema.enum && !schema.enum.some((opt) => JSON.stringify(canonicalize(opt)) === JSON.stringify(canonicalize(value)))) {
    return `${path} must be one of ${JSON.stringify(schema.enum)}`;
  }
  if (typeof value === "string") {
    if (schema.minLength !== undefined && value.length < schema.minLength) return `${path} shorter than ${schema.minLength}`;
    if (schema.maxLength !== undefined && value.length > schema.maxLength) return `${path} longer than ${schema.maxLength}`;
    if (schema.pattern !== undefined && value.length <= 16_384 && !(new RegExp(schema.pattern).test(value))) {
      return `${path} did not match pattern`;
    }
  }
  if (typeof value === "number") {
    if (schema.minimum !== undefined && value < schema.minimum) return `${path} < ${schema.minimum}`;
    if (schema.maximum !== undefined && value > schema.maximum) return `${path} > ${schema.maximum}`;
    if (schema.exclusiveMinimum !== undefined && value <= schema.exclusiveMinimum) return `${path} <= ${schema.exclusiveMinimum}`;
    if (schema.exclusiveMaximum !== undefined && value >= schema.exclusiveMaximum) return `${path} >= ${schema.exclusiveMaximum}`;
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) return `${path} has fewer than ${schema.minItems} items`;
    if (schema.maxItems !== undefined && value.length > schema.maxItems) return `${path} has more than ${schema.maxItems} items`;
    if (schema.uniqueItems) {
      const serialized = value.map((item) => JSON.stringify(canonicalize(item)));
      if (new Set(serialized).size !== serialized.length) return `${path} items must be unique`;
    }
    if (schema.items) {
      for (let i = 0; i < value.length; i++) {
        const err = checkSchema(schema.items, value[i], `${path}[${i}]`);
        if (err) return err;
      }
    }
  }
  if (matchesType(value, "object")) {
    for (const key of Object.keys(value)) {
      if (["__proto__", "prototype", "constructor"].includes(key)) return `${path}.${key} is forbidden`;
    }
    for (const req of schema.required ?? []) {
      if (!Object.hasOwn(value, req) || value[req] === undefined) return `${path}.${req} is required`;
    }
    const props = schema.properties ?? {};
    for (const [k, v] of Object.entries(value)) {
      if (Object.hasOwn(props, k)) {
        const err = checkSchema(props[k], v, `${path}.${k}`);
        if (err) return err;
      } else if (schema.additionalProperties === false) {
        return `${path}.${k} is not allowed`;
      } else if (schema.additionalProperties && typeof schema.additionalProperties === "object") {
        const err = checkSchema(schema.additionalProperties, v, `${path}.${k}`);
        if (err) return err;
      }
    }
  }
  return null;
}

function parseAndValidateToolArguments(rawArgs, schema) {
  let parsed = rawArgs;
  if (typeof rawArgs === "string") {
    const trimmed = rawArgs.trim();
    if (!trimmed) parsed = {};
    else {
      try { parsed = JSON.parse(trimmed); } catch {
        return { ok: false, code: "TOOL_ARGS_MALFORMED", error: "Tool arguments must be valid JSON." };
      }
    }
  } else if (rawArgs === undefined) {
    parsed = {};
  }
  if (!matchesType(parsed, "object")) {
    return { ok: false, code: "TOOL_ARGS_MALFORMED", error: "Tool arguments must be a plain JSON object." };
  }
  const normalizedSchema = schema ? normalizeToolSchema(schema) : { type: "object", properties: {} };
  const err = checkSchema(normalizedSchema, parsed);
  if (err) {
    return { ok: false, code: "TOOL_SCHEMA_INVALID", error: err };
  }
  return { ok: true, value: canonicalize(parsed) };
}

function serializeGovernedToolResult(value) {
  let serialized;
  try {
    serialized = JSON.stringify(value ?? { ok: true });
  } catch {
    serialized = JSON.stringify({ ok: false, code: "UNSERIALIZABLE_TOOL_RESULT" });
  }
  if (serialized.length <= MAX_TOOL_RESULT_CHARS) {
    return { text: serialized, truncated: false, digest: digest(serialized) };
  }
  const preview = serialized.slice(0, MAX_TOOL_RESULT_CHARS - 240);
  const compact = JSON.stringify({
    truncated: true,
    originalBytes: Buffer.byteLength(serialized, "utf8"),
    digest: digest(serialized),
    preview,
  });
  return { text: compact, truncated: true, digest: digest(serialized) };
}

function isParallelSafe(sideEffect) {
  return sideEffect === "read-only" || sideEffect === "idempotent";
}

function buildOpenAiToolDefinition(toolMeta) {
  return {
    type: "function",
    function: {
      name: toolMeta.id,
      description: toolMeta.description || toolMeta.id,
      parameters: toolMeta.parameters || { type: "object", properties: {}, additionalProperties: true },
    },
  };
}

function toolDedupeKey(taskId, toolId, canonicalArgs) {
  return digest([taskId, toolId, canonicalArgs]);
}

function canExecuteToolInRole({ toolMeta, effectiveTools, taskPermissions, readOnly }) {
  if (!toolMeta || !toolMeta.implemented) return { ok: false, code: "TOOL_UNAVAILABLE" };
  if (!effectiveTools.includes(toolMeta.id) || !taskPermissions.includes(`tool:${toolMeta.id}`)) {
    return { ok: false, code: "PERMISSION_SCOPE" };
  }
  if (readOnly && toolMeta.sideEffect !== "read-only") {
    return { ok: false, code: "READ_ONLY_VIOLATION" };
  }
  return { ok: true };
}

async function runWithTimeout(fn, parentSignal, timeoutMs) {
  const timeoutSignal = AbortSignal.timeout(Math.max(10, timeoutMs));
  const combined = parentSignal ? AbortSignal.any([parentSignal, timeoutSignal]) : timeoutSignal;
  combined.throwIfAborted();
  let onAbort;
  const aborted = new Promise((_, reject) => {
    onAbort = () => reject(combined.reason);
    combined.addEventListener("abort", onAbort, { once: true });
  });
  try {
    return await Promise.race([aborted, fn(combined)]);
  } finally {
    combined.removeEventListener("abort", onAbort);
  }
}

// Reconcile any tool executions left in "dispatched" state after an interruption or app restart.
// Never assumes exact-once without an explicit durable receipt or tool.reconcile verification.
async function reconcileInterruptedTools({ executions, tools, registry, context }) {
  const actions = [];
  let blocked = false;
  for (const record of executions) {
    if (record.status !== "dispatched") continue;
    if (record.receiptCommitted && record.resultText != null) {
      record.status = "completed";
      actions.push({ executionId: record.executionId, toolId: record.toolId, resolution: "promoted-receipt" });
      continue;
    }
    const impl = Object.hasOwn(tools, record.toolId) ? tools[record.toolId] : null;
    const meta = registry.find((t) => t.id === record.toolId);
    const sideEffect = record.sideEffect || meta?.sideEffect || "side-effecting";
    const reconcileFn = typeof impl?.reconcile === "function" ? impl.reconcile : null;
    if (reconcileFn) {
      try {
        const probe = await reconcileFn(structuredClone(record), context);
        if (probe?.status === "completed") {
          const formatted = serializeGovernedToolResult(probe.result);
          record.status = "completed";
          record.receiptCommitted = true;
          record.reconciled = true;
          record.resultText = formatted.text;
          record.resultDigest = formatted.digest;
          record.truncated = formatted.truncated;
          record.endedAt = context.now();
          actions.push({ executionId: record.executionId, toolId: record.toolId, resolution: "reconciled-completed" });
          continue;
        }
        if (probe?.status === "not-executed") {
          record.status = "retryable";
          record.reconciled = true;
          actions.push({ executionId: record.executionId, toolId: record.toolId, resolution: "reconciled-not-executed" });
          continue;
        }
      } catch {
        // Fall through to fail-closed side-effect policy below.
      }
    }
    if (isParallelSafe(sideEffect)) {
      record.status = "retryable";
      actions.push({ executionId: record.executionId, toolId: record.toolId, resolution: "safe-to-rerun" });
    } else {
      record.status = "uncertain";
      record.error = "TOOL_OUTCOME_UNCERTAIN";
      blocked = true;
      actions.push({ executionId: record.executionId, toolId: record.toolId, resolution: "blocked-uncertain" });
    }
  }
  return {
    blocked,
    reason: blocked ? "TOOL_OUTCOME_UNCERTAIN" : null,
    actions,
    uncertainIds: executions.filter((e) => e.status === "uncertain").map((e) => e.executionId),
  };
}

module.exports = {
  SIDE_EFFECT_CLASSES,
  DEFAULT_TOOL_TIMEOUT_MS,
  MAX_TOOL_RESULT_CHARS,
  canonicalize,
  normalizeToolSchema,
  parseAndValidateToolArguments,
  serializeGovernedToolResult,
  isParallelSafe,
  buildOpenAiToolDefinition,
  toolDedupeKey,
  canExecuteToolInRole,
  runWithTimeout,
  reconcileInterruptedTools,
  newExecutionId: () => `texec_${randomUUID()}`,
};
