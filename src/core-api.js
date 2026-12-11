"use strict";

const { randomUUID } = require("node:crypto");
const { ApiError, createLocalAccess, createIdempotency } = require("./core-api-access");
const { BASE, routes, openapi } = require("./core-api-contract");
const { createCoreEvents } = require("./core-api-events");
const { createCoreService, publicData, stepView, taskSummary, isLocalSession } = require("./core-api-service");
const { ChatError } = require("./chat-provider");

const MAX_BODY = 128 * 1024;
const methods = routes.map(route => ({ ...route, segments: route.path.split("/").filter(Boolean) }));
const compiledContract = openapi();

function badInput(message) {
  return new ApiError(400, "INVALID_INPUT", message);
}

function validate(value, schema, label) {
  const valid = schema.type === "string" ? typeof value === "string" &&
    value.length >= (schema.minLength ?? 0) && value.length <= (schema.maxLength ?? 32_000) &&
    (!schema.minLength || value.trim().length > 0) && !value.includes("\0") && (!schema.pattern || new RegExp(schema.pattern).test(value))
    : schema.type === "integer" ? Number.isSafeInteger(value) && value >= (schema.minimum ?? 0) && value <= (schema.maximum ?? Number.MAX_SAFE_INTEGER)
    : schema.type === "boolean" ? typeof value === "boolean"
    : schema.type === "array" && Array.isArray(value) && value.length <= schema.maxItems;
  if (!valid || (schema.enum && !schema.enum.includes(value))) throw badInput("Invalid " + label + ".");
  if (schema.items) value.forEach(item => validate(item, schema.items, label + " item"));
  return value;
}

function queryObject(url, rules = {}) {
  const args = Object.create(null);
  for (const [key, raw] of url.searchParams) {
    if (!Object.hasOwn(rules, key) || Object.hasOwn(args, key)) throw badInput("Unknown or repeated query parameter.");
    const schema = rules[key];
    const value = schema.type === "integer" && /^\d+$/.test(raw) ? Number(raw)
      : schema.type === "boolean" && ["true", "false"].includes(raw) ? raw === "true" : raw;
    args[key] = validate(value, schema, key);
  }
  return args;
}

function readBody(req, schema) {
  if (Number(req.headers["content-length"]) > MAX_BODY) {
    throw new ApiError(413, "BODY_TOO_LARGE", "The JSON body exceeds the local limit.");
  }
  return new Promise((resolve, reject) => {
    let length = 0;
    const chunks = [];
    const timer = setTimeout(() => fail(new ApiError(408, "BODY_TIMEOUT", "The request body did not arrive in time.")), 10_000);
    function cleanup() {
      clearTimeout(timer);
      req.off("data", data);
      req.off("end", end);
      req.off("error", fail);
      req.off("aborted", aborted);
    }
    function fail(error) {
      cleanup();
      req.pause();
      reject(error);
    }
    function aborted() { fail(badInput("Request body was interrupted.")); }
    function data(chunk) {
      length += chunk.length;
      if (length > MAX_BODY) fail(new ApiError(413, "BODY_TOO_LARGE", "The JSON body exceeds the local limit."));
      else chunks.push(chunk);
    }
    function end() {
      cleanup();
      try {
        if (length && !/^application\/json(?:\s*;|$)/i.test(req.headers["content-type"] || "")) {
          throw new ApiError(415, "JSON_REQUIRED", "Use application/json.");
        }
        let value;
        try { value = length ? JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks))) : {}; }
        catch { throw badInput("Malformed JSON body."); }
        resolve(validateBody(value, schema));
      } catch (error) {
        reject(error);
      }
    }
    req.on("data", data);
    req.once("end", end);
    req.once("error", fail);
    req.once("aborted", aborted);
  });
}

function validateBody(value, schema) {
  if (!value || Array.isArray(value) || typeof value !== "object") throw badInput("Use a JSON object.");
  for (const key of Object.keys(value)) {
    if (!Object.hasOwn(schema.properties, key)) throw badInput("Unknown JSON property.");
    validate(value[key], schema.properties[key], key);
  }
  if (schema.required.some(key => !Object.hasOwn(value, key))) throw badInput("A required JSON property is missing.");
  return value;
}

function matchRoute(pathname, method) {
  let segments;
  try { segments = pathname.slice(BASE.length).split("/").filter(Boolean).map(decodeURIComponent); }
  catch { throw badInput("Invalid request path encoding."); }
  let matched = false;
  for (const route of methods) {
    if (route.segments.length !== segments.length) continue;
    const params = {};
    if (!route.segments.every((segment, index) => {
      if (!segment.startsWith("{")) return segment === segments[index];
      const value = segments[index];
      if (!/^[A-Za-z0-9_.:@+~-]{1,256}$/.test(value) || value === "." || value === "..") return false;
      params[segment.slice(1, -1)] = value;
      return true;
    })) continue;
    if (route.method === method) return { route, params };
    matched = true;
  }
  if (matched) throw new ApiError(405, "METHOD_NOT_ALLOWED", "The method is unsupported for this route.");
  throw new ApiError(404, "ROUTE_NOT_FOUND", "The API route was not found.");
}

function resolveRoute(target, method, principal) {
  if (!principal) throw new ApiError(401, "UNAUTHORIZED", "A valid client credential is required.");
  if (typeof target !== "string" || target.length > 8192) throw badInput("Invalid request target.");
  const rawPath = target.split("?")[0];
  if (rawPath.includes("//") || rawPath.includes("\\") || /(?:^|\/)\.{1,2}(?:\/|$)/.test(rawPath)) throw badInput("Invalid request target.");
  if (!(rawPath === BASE || rawPath.startsWith(BASE + "/"))) {
    throw new ApiError(404, "API_VERSION_UNSUPPORTED", "Use the /api/v1 API.");
  }
  const url = new URL(target, "http://127.0.0.1");
  if (url.hash) throw badInput("Invalid request path.");
  const { route, params } = matchRoute(rawPath, method);
  if (![route.scope].flat().some(scope => principal.scopes.includes(scope))) {
    throw new ApiError(403, "SCOPE_REQUIRED", "This credential lacks the required scope.");
  }
  return { route, params, query: queryObject(url, route.query) };
}

function errorResponse(error, requestId) {
  const reply = errorReply(error);
  return { status: reply.status, response: { error: { ...reply.error, requestId } } };
}

function errorReply(error) {
  if (error instanceof ApiError) {
    return { status: error.status, error: { code: error.code, message: publicData(error.message).slice(0, 300) } };
  }
  if (error instanceof ChatError) {
    const code = error.code || "CHAT_REJECTED";
    const status = ["CHAT_BUSY", "PLAN_DECIDED", "PLAN_STALE", "PLAN_REQUIRED"].includes(code) ? 409 : 422;
    return { status, error: { code, message: publicData(error.message).slice(0, 300) } };
  }
  if (error?.name === "TimeoutError") return { status: 504, error: { code: "SERVICE_TIMEOUT", message: "The local service timed out." } };
  return { status: 500, error: { code: "INTERNAL_ERROR", message: "The local service could not complete the request." } };
}

function writeJson(res, status, data, headers = {}) {
  if (res.destroyed || res.writableEnded) return;
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    ...headers,
  });
  res.end(JSON.stringify(data));
}

function createCoreApi({ directory, ...services }) {
  const events = createCoreEvents();
  const access = createLocalAccess(directory);
  const ledger = createIdempotency(directory);
  const api = createCoreService(services);
  const { chat, telemetry, tools } = services;
  let snapshotTimer;
  let lastQuota;
  let lastAgents;
  const publish = (type, kind, id, data, scope) => events.publish(type, { kind, id }, publicData(data), scope);
  const unsubscribe = chat.subscribe(event => {
    const chatId = event.sessionId || event.patch?.sessionId;
    if (!chatId) return;
    const session = chat.coreSession(chatId);
    // This also filters temporary chats and Studio drafts.
    if (!session && event.reason !== "session-deleted") return;
    const active = chat.coreActive();
    if (event.type === "stream" || event.reason === "first-delta") {
      if (active?.sessionId === chatId) publish("chat.stream", "chat", chatId, {
        userMessageId: active.userMessageId, phase: active.phase, text: active.text.slice(0, 64_000),
        truncated: active.text.length > 64_000,
      });
      return;
    }
    if (event.type !== "changed") return;
    const { reason, status } = event;
    if (reason === "step-updated" && active?.sessionId === chatId) {
      publish("chat.tools", "chat", chatId, { userMessageId: active.userMessageId, steps: active.steps.map(stepView) });
    }
    if (["plan-prepared", "plan-approved", "plan-cancelled", "stream-finished"].includes(reason)) {
      const plan = chat.corePlan(session);
      if (plan) publish("approval.requested", "plan", plan.id, { chatId, version: plan.version, expiresAt: plan.expiresAt });
      if (event.planId && ["plan-approved", "plan-cancelled"].includes(reason)) {
        publish("approval.decided", "plan", event.planId, { chatId, reason });
      }
    }
    publish("chat.changed", "chat", chatId, { reason, status, userMessageId: event.userMessageId, messageId: event.messageId });
  });

  function observeSnapshot(snapshot) {
    // Source data is coalesced before projection, keeping hook bursts out of the SSE buffer.
    pendingSnapshot = snapshot;
    if (snapshotTimer) return;
    snapshotTimer = setTimeout(async () => {
      snapshotTimer = null;
      const source = pendingSnapshot;
      pendingSnapshot = null;
      try {
        const agents = JSON.stringify(source.sessions?.filter(isLocalSession)
          .map(row => [row.agentId, row.id, row.state, row.badge, row.updatedAt]));
        if (agents !== lastAgents) {
          lastAgents = agents;
          publish("agents.changed", "registry", "local", {});
        }
        const { services: quota } = await tools.get_quota.execute({});
        const fingerprint = JSON.stringify(quota);
        if (fingerprint !== lastQuota) {
          lastQuota = fingerprint;
          publish("quota.changed", "quota", "local", { services: quota });
        }
      } catch {}
    }, 250);
    snapshotTimer.unref();
  }
  let pendingSnapshot;
  const unsubscribeTelemetry = telemetry.subscribe(event => {
    if (event.kind === "record") {
      // Usage is pulled through its paginated query to avoid replaying telemetry rows.
      latestUsage = event;
      timer ??= setTimeout(() => {
        timer = null;
        publish("telemetry.changed", "telemetry", "local", { version: latestUsage.version });
      }, 1000).unref();
    }
  });
  let timer = null;
  let latestUsage;

  function taskChanged(task, previous) {
    if (task.kind && task.kind !== "goal") return;
    const summary = taskSummary(task);
    const type = task.kind === "goal" ? "project" : "task";
    publish(type + ".changed", type, task.taskId, summary);
    if (task.stage === "awaiting_approval" && previous?.stage !== "awaiting_approval") {
      publish("agent.approval_required", type, task.taskId, summary);
    }
    if (task.stage === "completed" && previous?.stage !== "completed") {
      publish(type + ".completed", type, task.taskId, { ...summary, artifactCount: task.artifacts?.length || 0 });
    }
  }

  async function dispatch({ route, params, query, principal, authenticate, body, key, requestId }) {
    const cursor = events.cursor();
    if (route.operationId === "contract") return { status: 200, response: compiledContract };
    if (route.operationId === "identity") {
      return { status: 200, response: { data: { version: "1.0.0", ...principal }, cursor } };
    }
    if (!route.body) {
      const data = await api[route.operationId]({ params, query, principal });
      return { status: 200, response: { data: publicData(data), cursor } };
    }
    const current = authenticate();
    if (!current || current.id !== principal.id || current.scopes.join(",") !== principal.scopes.join(",")) {
      throw new ApiError(401, "UNAUTHORIZED", "The credential changed during the request.");
    }
    const { reply, replayed } = await ledger.run(principal.id, key, { operation: route.operationId, params, body }, async () => {
      const latest = authenticate();
      if (!latest || latest.id !== principal.id) throw new ApiError(401, "UNAUTHORIZED", "The credential was revoked.");
      try {
        const data = await api[route.operationId]({ params, body, principal });
        return { status: route.status, data: publicData(data) };
      } catch (error) {
        const result = errorReply(error);
        if (result.status >= 500) throw error;
        return result;
      }
    });
    return { status: reply.status, replayed, response: reply.error
      ? { error: { ...reply.error, requestId } } : { data: reply.data, cursor } };
  }

  async function handle(req, res) {
    const requestId = randomUUID();
    try {
      if (req.socket.remoteAddress !== "127.0.0.1" ||
          req.headers.host !== "127.0.0.1:" + req.socket.localPort ||
          req.headers.origin !== undefined || req.headers["sec-fetch-site"] !== undefined ||
          req.headers.forwarded !== undefined || req.headers["x-forwarded-for"] !== undefined ||
          req.headers["x-forwarded-host"] !== undefined || req.headers["x-forwarded-proto"] !== undefined) {
        throw new ApiError(403, "LOCAL_CLIENT_REQUIRED", "Connect directly to the IPv4 loopback address from a native client.");
      }
      const authenticate = () => access.authenticate(req.headers.authorization);
      const principal = authenticate();
      const { route, params, query } = resolveRoute(req.url, req.method, principal);
      if (!route.body && (Number(req.headers["content-length"]) > 0 || req.headers["transfer-encoding"])) {
        throw badInput("This route accepts no request body.");
      }
      if (route.operationId === "events") return events.subscribe(req, res, principal, authenticate);
      const body = route.body ? await readBody(req, route.body) : undefined;
      const result = await dispatch({ route, params, query, body, principal, authenticate, key: req.headers["idempotency-key"], requestId });
      writeJson(res, result.status, result.response, result.replayed ? { "Idempotency-Replayed": "true" } : {});
    } catch (error) {
      const reply = errorReply(error);
      writeJson(res, reply.status, { error: { ...reply.error, requestId } }, {
        ...(reply.status === 401 ? { "WWW-Authenticate": "Bearer" } : {}),
        "Connection": "close",
      });
    }
  }

  async function requestRemote(request, authenticate) {
    const requestId = randomUUID();
    try {
      const principal = authenticate();
      const { route, params, query } = resolveRoute(BASE + request.path, request.method, principal);
      if (route.operationId === "events") throw badInput("Use the event subscription operation.");
      if (!route.body && request.body !== undefined) throw badInput("This route accepts no request body.");
      const body = route.body ? validateBody(request.body === undefined ? {} : request.body, route.body) : undefined;
      return await dispatch({ route, params, query, body, principal, authenticate, key: request.key, requestId });
    } catch (error) {
      return errorResponse(error, requestId);
    }
  }

  function subscribeRemote(last, authenticate, write, onClose) {
    const principal = authenticate();
    resolveRoute(BASE + "/events", "GET", principal);
    return events.connect({ last, principal, reauthenticate: authenticate, write, onClose });
  }

  function close() {
    clearTimeout(snapshotTimer);
    clearTimeout(timer);
    unsubscribe();
    unsubscribeTelemetry();
    events.close();
  }

  return { handle, close, observeSnapshot, taskChanged, requestRemote, subscribeRemote };
}

module.exports = { createCoreApi };
