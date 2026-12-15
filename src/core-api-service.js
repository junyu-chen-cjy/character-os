"use strict";

const { ApiError } = require("./core-api-access");
const { redactTokenStrings } = require("./chat-service");
const { readVerifiedArtifact } = require("./core-api-artifact");

const TERMINAL_GOALS = new Set(["completed", "blocked", "cancelled", "revoked"]);
const TERMINAL_TASKS = new Set(["completed", "interrupted", "failed", "quota_exhausted", "cancelled", "blocked"]);
const PRIVATE_EVENT = /^(?:reply:|goal:review-blocked:|runtime:)/;
const CORE_TEXT = /\bcos_v1_[A-Za-z0-9_-]{43}\b/g;
const isLocalSession = row => !row.headless && (!row.profileId || row.profileId === "local") && !row.host && !row.wslDistro;
function publicText(value) {
  return redactTokenStrings(value).replace(CORE_TEXT, "[REDACTED]")
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, "[REDACTED]");
}

function publicData(value) {
  if (Array.isArray(value)) return value.map(publicData);
  if (typeof value === "string") return publicText(value);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value)
    .filter(([key]) => !/^(?:api_?key|token|secret|encryptedKey|systemPrompt|credential|password|authorization|cookie|raw|transcript|prompt|answer|originalRequest|nonce|env)$/i.test(key))
    .map(([key, field]) => [key, publicData(field)]));
}

function pick(record, names) {
  if (!record) return null;
  return Object.fromEntries(names.filter(key => Object.hasOwn(record, key)).map(key => [key, record[key]]));
}

function page(rows, { offset = 0, limit = 30 } = {}) {
  return { items: rows.slice(offset, offset + limit), total: rows.length, offset,
    nextOffset: offset + limit < rows.length ? offset + limit : null };
}

const modelView = model => pick(model, ["id", "name", "model", "effort", "sessionEffort", "profileEffort", "effortSource", "capabilities", "supportedEfforts", "imageInput", "hasKey", "keyNeedsReentry"]);
const plannerView = model => pick(model, ["profileId", "model", "effort", "host"]);
const fileView = file => pick(file, ["name", "path", "status", "size", "taskId"]);
const stepView = step => ({
  ...pick(step, ["id", "tool", "status", "stage", "taskId", "taskProgress", "handoffProgress"]),
  ...(step.files?.length ? { files: step.files.map(fileView) } : {}),
});
const scopeView = scope => !scope ? null : {
  ...pick(scope, ["cwd", "goal", "success", "writePaths", "verifyPaths", "capability", "policy",
    "shareReport", "budget", "waitHours", "wakeCodex", "publicNetwork", "backgroundOnly", "previousGoalId", "projectRef"]),
  planner: plannerView(scope.planner),
  targets: (scope.targets || []).map(target => ({
    ...pick(target, ["client", "sessionKey", "selection", "verifiedModel", "pool", "projectReviewOnly", "requestForegroundConsent"]),
    title: target.expectedTarget?.title || null,
  })),
};
function planView(plan, allowPreview) {
  if (!plan) return null;
  const { confirmation } = plan;
  const coreDecidable = confirmation.coreBackgroundOnly === true;
  return {
    ...pick(plan, ["id", "sessionId", "stepId", "toolName", "version", "createdAt", "expiresAt"]),
    coreDecidable,
    ...(allowPreview && (coreDecidable || confirmation.goalScope) ? {
      preview: pick(confirmation, ["action", "cwd", "client", "sessionKey", "sessionTitle", "taskId", "model",
        "effort", "message", "deliveryMethod", "access", "outputs", "turnId", "willSwitchForeground"]),
      scope: scopeView(confirmation.goalScope),
    } : {}),
  };
}

function taskSummary(task) {
  const goal = task.kind === "goal";
  return {
    id: task.taskId, kind: goal ? "project" : "delegation",
    ...pick(task, ["title", "stage", "sentAt", "startedAt", "endedAt", "client", "sessionKey", "turnId", "goalId",
      "purpose", "currentClient", "currentModel", "deadline", "retryAt", "wake", "deliveryStatus", "executionStatus", "supervisionStoppedAt"]),
    chatId: task.chatOrigin?.sessionId || null,
    hasReport: Boolean(task.result),
    terminal: (goal ? TERMINAL_GOALS : TERMINAL_TASKS).has(task.stage),
  };
}

function statusChecked(result) {
  if (!result) throw new ApiError(503, "SERVICE_UNAVAILABLE", "The requested service is unavailable.");
  if (result.status === "not_found") throw new ApiError(404, "NOT_FOUND", "The requested record was not found.");
  if (result.status === "error") {
    throw new ApiError(422, /^[a-z0-9_]+$/i.test(result.code) ? result.code.toUpperCase() : "REQUEST_REJECTED",
      publicText(result.error || "The requested operation could not be completed.").slice(0, 300));
  }
  return result;
}

function createCoreService({ chat, tasks, goals, registry, tools, quota, memory, getHookSessions, getInstalledAgents }) {
  function existingChat(id) {
    const session = chat.coreSession(id);
    if (!session) throw new ApiError(404, "CHAT_NOT_FOUND", "The persistent chat was not found.");
    return session;
  }

  function taskRecord(id, goal) {
    const row = tasks.get(id);
    if (!row || (goal ? row.kind !== "goal" : row.kind)) throw new ApiError(404, "TASK_NOT_FOUND", "The requested task was not found.");
    return row;
  }

  function taskDetail(row) {
    const child = row.action?.taskId ? tasks.get(row.action.taskId) : null;
    const approval = tasks.getApproval(row.chatOrigin?.planId);
    return {
      ...taskSummary(row),
      error: row.error || null, waitingReason: row.waitingReason || null,
      ...pick(row, ["dispatchCount", "reworks", "reroutes", "planning", "projectEvidence", "nativeEvidence", "observedExecution"]),
      ...(row.kind === "goal" ? {
        scope: scopeView(row.scope),
        steps: (row.steps || []).map(step => pick(step, [
          "number", "purpose", "taskId", "client", "sessionKey", "model", "effort", "stage",
          "turnId", "startedAt", "endedAt", "evidence", "usage",
        ])),
        current: child ? taskSummary(child) : null,
        quotaWait: pick(row.quotaWait, ["pool", "resetAt", "remainingMs"]),
        approval: pick(approval, ["planId", "planVersion", "decision", "source", "at", "expiresAt"]),
      } : {}),
      artifacts: (row.artifacts || []).map(fileView),
    };
  }

  function chatSummary(session) {
    return {
      ...pick(session, ["id", "title", "createdAt", "updatedAt", "archived", "pinned", "memoryDisabled"]),
      messageCount: session.messages.length, model: modelView(chat.activeProfile(session)),
      generating: chat.getGeneratingSessionId() === session.id,
    };
  }

  function visibleMessage(message, session, reports) {
    const event = message.agentEvent;
    const linked = message.replyTo && session.messages.find(row => row.id === message.replyTo);
    const hidden = message.computerUse || message.computerTask || message.executionIntent === "desktop" ||
      linked?.executionIntent === "desktop" || message.steps?.some(step => step.computerUse)
      || (event ? (!reports && PRIVATE_EVENT.test(event.key))
        : (message.localOnly && !message.coreApi) || (linked?.localOnly && !linked?.coreApi));
    return {
      id: chat.coreMessageId(message), ...pick(message, ["role", "createdAt", "editedAt", "replyTo", "status", "model", "effort"]),
      text: hidden ? null : message.text,
      ...(event ? { receipt: pick(event, ["taskId", "key", "client"]) } : {}),
      ...(message.planId ? { planId: message.planId } : {}),
      ...(message.steps && !hidden ? { steps: message.steps.map(stepView) } : {}),
    };
  }

  function listTasks(kind, query) {
    const rows = kind === "project" ? [...tasks.listGoals()].reverse()
      : tasks.list().filter(row => !row.kind).map(row => tasks.get(row.taskId));
    const scoped = rows.filter(row => !query.chatId || row.chatOrigin?.sessionId === query.chatId);
    const result = page(scoped, query);
    return { ...result, items: result.items.map(taskSummary) };
  }

  function reviseChat({ params, body }, edit) {
    const session = existingChat(params.chatId);
    const lastReply = session.messages.at(-1);
    const lastUser = lastReply?.role === "assistant" ? session.messages.at(-2) : lastReply;
    const pair = lastReply === lastUser ? [lastUser] : [lastUser, lastReply];
    const target = edit ? lastUser : lastReply;
    if (session.archived || chat.corePlan(session) || lastUser?.role !== "user" || !target ||
        (!edit && target.role !== "assistant") || chat.coreMessageId(target) !== params.messageId ||
        pair.some(message => !visibleMessage(message, session, false).text || message.planId || message.planDecision ||
          message.agentEvent || message.localOnly || message.steps?.length)) {
      throw new ApiError(409, "TURN_NOT_EDITABLE", "Only the latest ordinary chat turn can be changed from this client.");
    }
    const options = { sessionId: session.id, messageId: params.messageId, surface: "core-api" };
    const next = edit ? chat.editUserMessage({ ...options, text: body.text }) : chat.regenerate(options);
    return { chatId: next.id, userMessageId: chat.coreMessageId(next.messages.findLast(message => message.role === "user")) };
  }

  const memoryview = { isRemoteEndpoint: true };
  const writableMemory = body => pick(body, ["content", "layer", "category", "pinned", "status"]);
  function existingMemory(id) {
    const record = memory.getMemory(id, { ...memoryview, includeRevisions: false });
    if (record.status !== "ok") throw new ApiError(404, "MEMORY_NOT_FOUND", "The requested shareable memory was not found.");
    return record.memory;
  }

  return {
    createChat: ({ body }) => ({ chatId: chat.createCoreChat(body).id }),
    listChats: ({ query }) => {
      const result = page(chat.listCoreChats().filter(row => query.archived === true || !row.archived), query);
      return { ...result, items: result.items.map(chatSummary) };
    },
    getChat: ({ params, principal }) => {
      const session = existingChat(params.chatId);
      const active = chat.coreActive();
      return { ...chatSummary(session),
        plan: planView(chat.corePlan(session), principal.scopes.includes("prepare") || principal.scopes.includes("approve")),
        active: active?.sessionId === session.id ? { ...active, steps: active.steps.map(stepView) } : null };
    },
    history: ({ params, query, principal }) => {
      const session = existingChat(params.chatId);
      const result = page([...session.messages].reverse(), query);
      return { ...result, items: result.items.map(message => visibleMessage(message, session, principal.scopes.includes("reports"))) };
    },
    send: ({ params, body }) => {
      const session = existingChat(params.chatId);
      const next = chat.send(body.text, { sessionId: session.id, surface: "core-api", effort: body.effort });
      return { chatId: next.id, userMessageId: chat.coreMessageId(next.messages.findLast(message => message.role === "user")) };
    },
    editMessage: request => reviseChat(request, true),
    regenerateMessage: request => reviseChat(request, false),
    stop: ({ params, body }) => {
      existingChat(params.chatId);
      if (!chat.stopCore(params.chatId, body.userMessageId)) throw new ApiError(409, "TURN_NOT_ACTIVE", "The exact chat turn is no longer generating.");
      return { chatId: params.chatId, userMessageId: body.userMessageId, status: "stopped" };
    },
    models: () => {
      const models = chat.coreModels();
      return { defaultId: models.defaultId, profiles: models.profiles.map(modelView) };
    },
    setDefaultModel: ({ body }) => {
      chat.setDefaultModel(body.profileId);
      return { defaultId: body.profileId };
    },
    setModel: ({ params, body }) => {
      existingChat(params.chatId);
      chat.setCoreModel(params.chatId, body.profileId, body.effort);
      return { chatId: params.chatId, profileId: body.profileId };
    },
    getPlan: ({ params }) => {
      const plan = chat.corePlan(existingChat(params.chatId));
      if (!plan) throw new ApiError(404, "PLAN_NOT_FOUND", "No current confirmation was found.");
      return planView(plan, true);
    },
    getPlanDecision: ({ params }) => {
      existingChat(params.chatId);
      const approval = tasks.getApproval(params.planId);
      if (approval?.sessionId !== params.chatId) throw new ApiError(404, "DECISION_NOT_FOUND", "No decision was recorded for this plan.");
      return { ...pick(approval, ["planId", "planVersion", "decision", "source", "at", "expiresAt"]),
        ...(approval.toolName === "prepare_autonomous_goal" && approval.decision === "approved"
          ? { projectId: "goal:" + approval.planId, projectCreated: Boolean(tasks.get("goal:" + approval.planId)) } : {}),
      };
    },
    decidePlan: ({ params, body, principal }) => {
      existingChat(params.chatId);
      const approval = chat.decideCorePlan(params.chatId, { ...body, planId: params.planId }, principal.id);
      return {
        planId: approval.planId, chatId: params.chatId, decision: approval.decision, decidedAt: approval.at,
        ...(approval.toolName === "prepare_autonomous_goal" && body.approved ? { projectId: "goal:" + approval.planId } : {}),
      };
    },
    prepareProject: async ({ body }) => {
      const { chatId, goal, previousGoalId, ...args } = body;
      existingChat(chatId);
      if (previousGoalId) taskRecord(previousGoalId, true);
      const plan = await chat.prepareCorePlan({ sessionId: chatId, toolName: "prepare_autonomous_goal",
        args: { ...args, local_checks: false }, text: goal, previousGoalId, signal: AbortSignal.timeout(45_000) });
      return { chatId, planId: plan.id, version: plan.version };
    },
    prepareDelegation: async ({ body }) => {
      const { chatId, ...args } = body;
      existingChat(chatId);
      if (args.access === "write" && !args.output_paths?.length) throw new ApiError(422, "OUTPUT_SCOPE_REQUIRED", "Name the exact output files for a write delegation.");
      const plan = await chat.prepareCorePlan({ sessionId: chatId, toolName: "send_agent_message", args,
        text: args.message, signal: AbortSignal.timeout(45_000) });
      return { chatId, planId: plan.id, version: plan.version };
    },
    prepareTaskControl: async ({ params, body }) => {
      const row = taskRecord(params.taskId, false);
      if (row.chatOrigin?.sessionId !== body.chatId) throw new ApiError(409, "TASK_CHAT_MISMATCH", "Use the exact chat linked to this task.");
      existingChat(body.chatId);
      const supplement = body.command === "supplement";
      if (supplement !== Boolean(body.message?.trim())) throw new ApiError(400, "INVALID_INPUT", "Supply a message only for supplement.");
      const plan = await chat.prepareCorePlan({ sessionId: body.chatId, toolName: supplement ? "supplement_agent_task" : "cancel_agent_task",
        args: { task_id: row.taskId, message: body.message }, text: supplement ? body.message : "Interrupt task " + row.taskId,
        signal: AbortSignal.timeout(45_000) });
      return { chatId: body.chatId, planId: plan.id, version: plan.version };
    },
    projects: ({ query }) => listTasks("project", query),
    tasks: ({ query }) => listTasks("delegation", query),
    project: ({ params }) => taskDetail(taskRecord(params.projectId, true)),
    task: ({ params }) => taskDetail(taskRecord(params.taskId, false)),
    projectControl: ({ params, body }) => {
      const row = taskRecord(params.projectId, true);
      if (!goals.control(row.taskId, body.command)) throw new ApiError(409, "CONTROL_UNAVAILABLE", "The project state or authorization does not allow this control.");
      return { projectId: row.taskId, stage: tasks.get(row.taskId).stage };
    },
    stopSupervision: ({ params }) => {
      const row = taskRecord(params.taskId, false);
      if (!tasks.stop(row.taskId)) throw new ApiError(409, "CONTROL_UNAVAILABLE", "There is no active task supervision to stop.");
      return { taskId: row.taskId, status: "supervision_stopped" };
    },
    projectArtifacts: ({ params }) => ({ items: (taskRecord(params.projectId, true).artifacts || []).map(fileView) }),
    projectArtifact: ({ params, query }) => readVerifiedArtifact(taskRecord(params.projectId, true), query.name),
    taskArtifacts: ({ params }) => ({ items: (taskRecord(params.taskId, false).artifacts || []).map(fileView) }),
    projectReport: ({ params, query }) => report(taskRecord(params.projectId, true), query),
    taskReport: ({ params, query }) => report(taskRecord(params.taskId, false), query),
    agents: async () => {
      const result = await tools.list_agents.execute({});
      return { ...result, integrations: getInstalledAgents() };
    },
    agentSessions: async ({ query }) => {
      const snapshot = await registry.refresh();
      const desktop = snapshot.sessions.map(row => ({
        id: row.key, ...pick(row, ["clientId", "title", "projectName", "cwd", "status", "currentModel", "updatedAt", "kind", "canDelegate"]),
        pendingApprovalCount: row.pendingApprovals?.length || 0,
      }));
      const hooks = getHookSessions().filter(isLocalSession)
        .map(row => ({
          ...pick(row, ["id", "agentId", "badge", "state", "updatedAt"]),
          title: row.displayTitle || row.sessionTitle || "",
          kind: "hook",
        }));
      return page([...desktop, ...hooks].filter(row => !query.client || (row.clientId || row.agentId) === query.client), query);
    },
    activity: async ({ query }) => statusChecked(await tools.get_agent_activity.execute(query)),
    agentModels: async ({ params, query }) => statusChecked(await tools.list_agent_models.execute({ client: params.client, ...query })),
    quota: ({ query }) => tools.get_quota.execute(query),
    quotaIntelligence: ({ query }) => statusChecked(quota.report(query)),
    usage: async ({ query }) => statusChecked(await tools.query_telemetry_history.prepareConfirmation({
      ...query, view: query.view || "trend", ...(query.group_by ? { group_by: query.group_by.split(",") } : {}),
    })),
    generation: async ({ query }) => statusChecked(await tools.query_generation_metrics.execute({
      ...query, ...(query.view === "summary" ? { view: undefined } : {}),
    })),
    taskUsage: async ({ params }) => statusChecked(await tools.get_task_usage.execute({
      task_id: taskRecord(params.taskId, false).taskId, scope: "turn",
    })),
    character: () => pick(memory.getIdentity(), ["id", "name", "persona", "speakingStyle", "userRelationship"]),
    listMemories: ({ query }) => statusChecked(memory.listMemories({ ...query, ...memoryview })),
    getMemory: ({ params }) => existingMemory(params.memoryId),
    createMemory: ({ body }) => {
      const result = statusChecked(memory.remember({ ...writableMemory(body), ...memoryview, allowRemote: true, userExplicit: true, sourceType: "user_explicit" }));
      if (result.memory?.allowRemote === false) throw new ApiError(409, "MEMORY_PRIVATE", "A matching memory is private.");
      return { memoryId: result.memory.id, action: result.action };
    },
    updateMemory: ({ params, body }) => {
      existingMemory(params.memoryId);
      const result = statusChecked(memory.updateMemory(params.memoryId, { ...writableMemory(body),
        ...(body.makePrivate === true ? { allowRemote: false } : {}) },
        { reason: "core_api_edit", sourceType: "user_explicit", userExplicit: true }));
      return { memoryId: result.memory.id, action: result.action };
    },
    deleteMemory: ({ params }) => {
      existingMemory(params.memoryId);
      statusChecked(memory.forgetMemory({ id: params.memoryId, reason: "core_api_forget" }));
      return { memoryId: params.memoryId, action: "deleted" };
    },
  };
}

function report(row, { offset = 0, limit = 2400 }) {
  const text = publicText(row.result);
  return { taskId: row.taskId, stage: row.stage, text: row.result ? text.slice(offset, offset + limit) : null,
    offset, nextOffset: offset + limit < text.length ? offset + limit : null };
}

module.exports = { createCoreService, publicData, stepView, taskSummary, isLocalSession };
