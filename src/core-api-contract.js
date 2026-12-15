"use strict";

const { CAPABILITIES, POLICIES } = require("./decision-context");

const BASE = "/api/v1";
const str = (maxLength = 256, minLength = 1) => ({ type: "string", maxLength, minLength });
const int = (minimum, maximum) => ({ type: "integer", minimum, maximum });
const choice = (...values) => ({ type: "string", enum: values });
const bool = { type: "boolean" };
const id = str(256);
const client = choice("codex", "antigravity");
const paths = { type: "array", maxItems: 8, items: str(240) };
const paging = { offset: int(0, 1_000_000), limit: int(1, 100) };
const reportPage = { ...paging, limit: int(1, 2400) };
const taskList = { ...paging, chatId: id };
const memoryFields = { content: str(8000), layer: choice("shallow", "deep"), category: str(100), pinned: bool };
const usage = {
  ...paging, period: choice("1m", "5m", "15m", "1h", "6h", "1d", "today", "yesterday", "7d", "30d",
    "rolling_7d", "calendar_week", "custom", "quota_window"),
  start: str(64), end: str(64), client: id, model: str(512), effort: str(120), session: id, project: id,
  pool: id, account: id, profile: id, tier: id, turn_id: id, window: choice("short", "weekly"), plan: id, reset_at: str(64),
};

const routes = [];
function route(method, path, operationId, scope, options = {}) {
  routes.push({ method, path, operationId, scope, ...options });
}
function get(path, operationId, scope = "read", query) {
  route("GET", path, operationId, scope, { query });
}
function write(method, path, operationId, scope, properties, required = [], status = 200) {
  route(method, path, operationId, scope, { body: { type: "object", additionalProperties: false, properties, required }, status });
}

get("/", "identity");
get("/openapi.json", "contract");
get("/events", "events");
get("/chats", "listChats", "read", { ...paging, archived: bool });
write("POST", "/chats", "createChat", "chat", { title: str(100), memoryDisabled: bool }, [], 201);
get("/chats/{chatId}", "getChat");
get("/chats/{chatId}/messages", "history", "read", paging);
write("POST", "/chats/{chatId}/messages", "send", "chat", { text: str(32000), effort: str(24, 0) }, ["text"], 202);
write("PATCH", "/chats/{chatId}/messages/{messageId}", "editMessage", "chat", { text: str(32000) }, ["text"], 202);
write("POST", "/chats/{chatId}/messages/{messageId}/regenerate", "regenerateMessage", "chat", {}, [], 202);
write("POST", "/chats/{chatId}/stop", "stop", "chat", { userMessageId: id }, ["userMessageId"]);
write("PATCH", "/chats/{chatId}/model", "setModel", "chat", { profileId: id, effort: str(120, 0) }, ["profileId"]);
get("/chats/{chatId}/plan", "getPlan", ["prepare", "approve"]);
get("/chats/{chatId}/plans/{planId}/decision", "getPlanDecision", ["prepare", "approve"]);
write("POST", "/chats/{chatId}/plans/{planId}/decision", "decidePlan", "approve", {
  version: { type: "string", pattern: "^[a-f0-9]{64}$" }, approved: bool,
}, ["version", "approved"], 202);
get("/projects", "projects", "read", taskList);
write("POST", "/projects", "prepareProject", "prepare", {
  chatId: id, goal: str(1600), project: str(1024), success: str(500), session_key: id, client,
  previousGoalId: id, write_paths: paths, verify_paths: paths, model: str(120), effort: str(120),
  capability: choice(...CAPABILITIES.filter(name => name !== "computer_use")), policy: choice(...POLICIES),
  project_mode: bool, wake_codex: bool, public_network: bool, share_report: bool,
  max_delegations: int(2, 6), max_reworks: int(0, 2), max_minutes: int(1, 120), max_wait_hours: int(0, 168),
  max_planning_requests: int(2, 6), max_planning_tokens: int(4000, 36000),
}, ["chatId", "goal", "project", "success", "client", "session_key"], 201);
get("/projects/{projectId}", "project");
get("/projects/{projectId}/artifacts", "projectArtifacts");
get("/projects/{projectId}/artifact", "projectArtifact", "artifacts", { name: str(240) });
get("/projects/{projectId}/report", "projectReport", "reports", reportPage);
write("POST", "/projects/{projectId}/control", "projectControl", "control", {
  command: choice("pause", "resume", "cancel", "revoke"),
}, ["command"]);
get("/tasks", "tasks", "read", taskList);
get("/tasks/{taskId}", "task");
get("/tasks/{taskId}/artifacts", "taskArtifacts");
get("/tasks/{taskId}/report", "taskReport", "reports", reportPage);
get("/tasks/{taskId}/usage", "taskUsage");
write("POST", "/tasks/{taskId}/control", "prepareTaskControl", "prepare", {
  chatId: id, command: choice("interrupt", "supplement"), message: str(4000),
}, ["chatId", "command"], 201);
write("POST", "/tasks/{taskId}/stop-supervision", "stopSupervision", "control", {});
get("/agents", "agents");
get("/agents/sessions", "agentSessions", "read", { ...paging, client: id });
get("/agents/activity", "activity", "read", { client: id, session: id, turn_id: id,
  scope: choice("current", "latest", "last_finished", "turn") });
get("/agents/{client}/models", "agentModels", "read", { session_key: id });
write("POST", "/agents/delegations", "prepareDelegation", "prepare", {
  chatId: id, client, session_key: id, project: str(1024), message: str(8000), model: str(120), effort: str(120),
  access: choice("read_only", "write"), output_paths: paths,
}, ["chatId", "client", "session_key", "project", "message", "access"], 201);
get("/quota", "quota", "read", { service: id });
get("/quota/intelligence", "quotaIntelligence", "read", {
  pool: id, window: choice("all", "short", "weekly"), view: choice("summary", "models", "history", "compare", "window"),
  account: id, plan: id, reset_at: str(64), days: int(1, 365), compare_days: { type: "integer", enum: [7, 30, 90] },
  baseline_end: str(64), model: id, effort: id, tier: id, task_type: id,
  metric: choice("gross", "uncached", "output", "newWork", "apiReference", "taskSpend"),
  expected_tokens: int(1, 100_000_000), limit: int(1, 4),
});
get("/telemetry/usage", "usage", "read", { ...usage, view: choice("summary", "trend", "groups", "requests"),
  group_by: str(64), sort_by: choice("total", "input", "uncached", "cached", "output", "reasoning", "api_reference", "records"),
  mode: choice("interval", "cumulative"), bucket: choice("5s", "15s", "1m", "5m", "10m", "1h", "1d"),
});
get("/telemetry/generation", "generation", "read", { ...usage, view: choice("summary", "requests"),
  group_by: choice("model", "effort", "model_effort"), metric: choice("any", "model", "decode", "visible", "reasoning"), include_live: bool });
get("/character", "character");
get("/models", "models");
write("PATCH", "/models/default", "setDefaultModel", "preferences", { profileId: id }, ["profileId"]);
get("/memory", "listMemories", "memory", { ...paging, layer: choice("all", "shallow", "deep"),
  status: choice("active", "archived", "superseded"), search: str(500), category: str(100), pinned: bool });
get("/memory/{memoryId}", "getMemory", "memory");
write("POST", "/memory", "createMemory", "memory", memoryFields, ["content"], 201);
write("PATCH", "/memory/{memoryId}", "updateMemory", "memory", { ...memoryFields, status: choice("active", "archived"), makePrivate: bool });
write("DELETE", "/memory/{memoryId}", "deleteMemory", "memory", {});

const ref = name => ({ $ref: "#/components/schemas/" + name });
const object = (properties, required = Object.keys(properties)) => ({ type: "object", properties, required });
const nullableId = { type: ["string", "null"] };
const nullableInt = { type: ["integer", "null"] };
const schemas = {
  Error: object({ error: object({ code: id, message: str(600) }) }),
  Page: object({ items: { type: "array", items: { type: "object" } }, total: int(0, 1_000_000_000),
    offset: int(0, 1_000_000), nextOffset: nullableInt }),
  Chat: object({ id, title: str(256, 0), generating: bool, messageCount: int(0, 1_000_000_000), model: { type: ["object", "null"] } }),
  Message: object({ id, role: choice("user", "assistant"), text: nullableId, replyTo: id, status: id, receipt: { type: "object" } }, ["id", "role", "text"]),
  Plan: object({ id, sessionId: id, version: id, expiresAt: { type: "integer" }, coreDecidable: bool,
    preview: { type: "object" }, scope: { type: ["object", "null"] } }, ["id", "sessionId", "version", "expiresAt", "coreDecidable"]),
  Task: object({ id, kind: choice("delegation", "project"), stage: id, terminal: bool, chatId: nullableId,
    hasReport: bool, scope: { type: ["object", "null"] } }, ["id", "kind", "stage", "terminal", "hasReport"]),
  Report: object({ taskId: id, stage: id, text: nullableId, offset: int(0, 1_000_000), nextOffset: nullableInt }),
  Event: object({ id, sequence: { type: "integer" }, time: { type: "string", format: "date-time" }, type: id,
    object: object({ kind: id, id }), data: { type: "object" } }),
  PlanReceipt: object({ chatId: id, planId: id, version: id }),
  SendReceipt: object({ chatId: id, userMessageId: id }),
  ArtifactContent: object({ name: str(240), size: int(0, 2 * 1024 * 1024), base64: str(2_796_204, 0) }),
};
const responses = {
  listChats: "Page", history: "Page", getChat: "Chat", send: "SendReceipt", editMessage: "SendReceipt",
  regenerateMessage: "SendReceipt", projectArtifact: "ArtifactContent", getPlan: "Plan",
  projects: "Page", project: "Task", projectReport: "Report", tasks: "Page", task: "Task", taskReport: "Report",
  prepareProject: "PlanReceipt", prepareTaskControl: "PlanReceipt", prepareDelegation: "PlanReceipt",
  agentSessions: "Page", listMemories: "Page",
};
const pageTypes = { listChats: "Chat", history: "Message", projects: "Task", tasks: "Task" };

function openapi() {
  const spec = {
    openapi: "3.1.0", info: { title: "Character Core API", version: "1.0.0" }, servers: [{ url: BASE }],
    security: [{ localBearer: [] }],
    components: { securitySchemes: { localBearer: { type: "http", scheme: "bearer" } }, schemas },
    paths: {},
  };
  for (const route of routes) {
    const { method, path, operationId, scope, query, body, status = 200 } = route;
    const parameters = [...path.matchAll(/\{(\w+)\}/g)].map(([, name]) => ({ name, in: "path", required: true, schema: id }));
    for (const [name, schema] of Object.entries(query || {})) parameters.push({ name, in: "query", schema });
    if (body) parameters.push({ name: "Idempotency-Key", in: "header", required: true,
      schema: { type: "string", pattern: "^[A-Za-z0-9_-]{16,96}$" } });
    if (operationId === "events") parameters.push({ name: "Last-Event-ID", in: "header", schema: id });
    const data = pageTypes[operationId]
      ? { allOf: [ref("Page"), { properties: { items: { type: "array", items: ref(pageTypes[operationId]) } } }] }
      : responses[operationId] ? ref(responses[operationId]) : { type: "object" };
    const normal = { description: "Success", content: { "application/json": {
      schema: operationId === "contract" ? { type: "object" } : object({ data, cursor: id }),
    } } };
    const success = operationId === "events" ? { description: "Server-sent events. Event data uses Event. ready/reset carry a cursor.",
      content: { "text/event-stream": { schema: { type: "string" } } } } : normal;
    const target = spec.paths[path] ||= {};
    target[method.toLowerCase()] = {
      operationId, "x-character-scopes-any": [scope].flat(), parameters,
      ...(body ? { requestBody: { required: body.required.length > 0, content: { "application/json": { schema: body } } } } : {}),
      responses: { [status]: success, default: { description: "Request error", content: { "application/json": { schema: ref("Error") } } } },
    };
  }
  return spec;
}

module.exports = { BASE, routes, openapi };
