"use strict";

const { randomUUID } = require("node:crypto");
const { CODEX_THREAD_ID_RE } = require("./codex-thread-id");

const str = { type: "string" };
const integer = { type: "integer" };
const choice = (...values) => ({ type: "string", enum: values });
const schedule = {
  action: choice("notification", "report"),
  trigger: choice("at", "delay", "daily", "interval", "quota_reset", "after_task"),
  message: str,
  at: { ...str, description: "ISO date/time with explicit offset" },
  delay_seconds: integer,
  local_time: { ...str, description: "HH:MM in IANA timezone" },
  timezone: str,
  interval_minutes: integer,
  pool: choice("codex", "antigravity-gemini", "antigravity-claude-gpt", "gemini-chat"),
  window: choice("short", "weekly"),
  lead_minutes: integer,
  dependency: str,
  valid_days: integer,
  max_runs: integer,
};

function createRuntimeTools({ runtime, store, registry, getLang, now = Date.now }) {
  const zh = () => /^zh/i.test(getLang?.() || "");
  const failure = error => ({ status: "error", error });
  const tools = {};
  function add(name, description, properties, required, execute, prepareConfirmation) {
    tools[name] = {
      name, description, parameters: { type: "object", properties, required, additionalProperties: false },
      execute, ...(prepareConfirmation ? { prepareConfirmation, persistedConfirmation: true } : {}),
    };
  }
  function change(name, description, properties, required, prepare, exec) {
    add(name, description, properties, required, async (_args, ctx) => {
      ctx.signal?.throwIfAborted();
      const payload = ctx.confirmation?.runtimeChange;
      if (ctx.confirmation?.action !== "runtime_task_change" || payload?.operation !== name) return failure("Approval is required.");
      const result = await exec(payload, ctx);
      return result || { status: "ok", message: zh() ? "任务设置已保存。" : "Task settings saved." };
    }, async (args, ctx) => {
      try {
        const { preview, ...payload } = await prepare(args, ctx);
        return { confirm: { action: "runtime_task_change", message: preview, runtimeChange: { ...payload, operation: name } } };
      } catch (err) { return failure(err.message); }
    });
  }

  const compile = (args, context, existing) => {
    const spec = runtime.prepare(args);
    const expiry = new Date(spec.authorization.expiresAt).toLocaleString();
    const c = spec.condition;
    const reference = c.at ? new Date(c.at).toLocaleString() : c.time ? [c.time, c.zone].join(" · ")
      : c.pool ? [c.pool, c.window, c.lead / 60000 + " min"].join(" · ") : c.taskId;
    return {
      spec, taskId: existing?.taskId, revision: existing?.revision, goal: context.originalRequest,
      preview: [
        existing?.title, spec.action.message || (zh() ? "本地 Agent 工作报告" : "Local agent work report"),
        [c.type, reference, c.every && c.every / 60000 + " min"].filter(Boolean).join(" · "),
        zh() ? `本地执行 · 0 次后台模型请求 · 最多 ${spec.budget.maxRuns} 次 · 授权至 ${expiry} · 可暂停或取消`
          : `Local execution · zero background model requests · up to ${spec.budget.maxRuns} runs · authorized until ${expiry} · can pause or cancel`,
      ].filter(Boolean).join("\n"),
    };
  };
  function save(payload, ctx) {
    const task = runtime.saveTask(payload.spec, { taskId: payload.taskId, revision: payload.revision,
      goal: payload.goal, origin: ctx.chatOrigin });
    return { status: "ok", taskId: task.taskId, stage: task.stage,
      message: zh() ? `任务已保存（${task.taskId}）。` : `Task saved (${task.taskId}).` };
  }

  change("create_runtime_task", "Create a durable local alert or agent work report after approval. Use delay for relative time, daily for a local daily schedule, quota_reset for a quota window reminder, and after_task for verified completion. For cross-agent delegation use send_agent_message and its handoff field.",
    schedule, ["action", "trigger"], (args, ctx) => compile(args, ctx), save);
  change("modify_runtime_task", "Replace the trigger and action of an exact local schedule. Requires a new authorization.",
    { ...schedule, task_id: str }, ["task_id", "action", "trigger"], (args, ctx) => {
      const task = store.get(args.task_id);
      if (task?.kind !== "runtime") throw new Error("Schedule not found.");
      return compile(args, ctx, task);
    }, save);
  change("control_runtime", "Pause, resume or cancel an exact task. Omit task_id to pause or resume Runtime globally. Global pause suspends background actions and observations.",
    { command: choice("pause", "resume", "cancel"), task_id: str }, ["command"], args => {
      if (!["pause", "resume", "cancel"].includes(args.command) || (args.task_id ? !store.get(args.task_id) : args.command === "cancel")) {
        throw new Error("Select an exact task or pause/resume Runtime.");
      }
      return { command: args.command, taskId: args.task_id, preview: `${args.command} · ${args.task_id || "Character Runtime"}` };
    }, payload => {
      if (!payload.taskId) runtime.setPaused(payload.command === "pause");
      else if (!runtime.control(payload.taskId, payload.command)) return failure("This task cannot transition to that state.");
    });
  change("set_runtime_quiet_hours", "Set Runtime's local macOS notification quiet hours. Equal start and end clears quiet hours. Chat records are still written.",
    { start: str, end: str }, ["start", "end"], args => {
      function minutes(text) {
        if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(text || "")) throw new Error("Use local time HH:MM.");
        return Number(text.slice(0, 2)) * 60 + Number(text.slice(3));
      }
      const start = minutes(args.start);
      const end = minutes(args.end);
      return { quiet: start === end ? null : { start, end }, preview: `Runtime quiet hours · ${args.start}–${args.end}` };
    }, payload => { store.runtimeSettings({ quiet: payload.quiet }); });
  change("watch_agent_session", "Read-only supervision of the current verifiable or next turn in an exact desktop session. Reports its real response without sending any Agent message.",
    { session_key: str }, ["session_key"], async args => {
      const { sessions } = await registry.refresh();
      const target = sessions.find(s => s.key === args.session_key && s.kind === "desktop" && CODEX_THREAD_ID_RE.test(s.rawSessionId || ""));
      if (!target) throw new Error("Select a verified desktop session by exact key.");
      const expiresAt = now() + 24 * 60 * 60000;
      return { sessionKey: target.key, sessionId: target.rawSessionId, client: target.clientId, expiresAt,
        preview: [target.clientName, target.title, target.projectName, target.key, zh()
          ? "只读监督当前可核实或下一回合 · 24 小时 · 0 次模型请求"
          : "Read-only observation of current verified or next turn · 24 hours · zero model requests"].filter(Boolean).join("\n") };
    }, async (payload, ctx) => {
      const { sessions } = await registry.refresh({ force: true });
      const target = sessions.find(s => s.key === payload.sessionKey && s.rawSessionId === payload.sessionId
        && s.clientId === payload.client && s.kind === "desktop");
      if (!target || payload.expiresAt <= now()) return failure("The exact session or authorization is unavailable.");
      if (store.list().filter(t => t.watchOnly && t.supervisionActive).length >= 16) return failure("Watch limit reached.");
      const baseline = await store.captureWatch(target);
      ctx.signal?.throwIfAborted();
      const row = store.append({ ...baseline, taskId: randomUUID(), client: target.clientId, sessionKey: target.key,
        sessionId: target.rawSessionId, cwd: target.cwd, project: target.projectName, title: target.title,
        chatOrigin: ctx.chatOrigin, request: ctx.originalRequest, watchOnly: true, sentAt: now(), stage: "waiting",
        authorization: { operation: "observe native turn", expiresAt: payload.expiresAt, data: "local only" },
        budget: { modelRequests: 0, modelTokens: 0, maxRuns: 1 }, result: "", error: "" });
      runtime.nudge({ delegation: true });
      return { status: "ok", taskId: row.taskId, stage: row.stage,
        message: zh() ? "会话监督已保存。" : "Session watch saved." };
    });

  add("list_runtime_tasks", "Show durable schedules and observed Agent task statuses. No report text is shared.",
    {}, [], () => ({ paused: store.runtimeSettings().globalPaused === true,
      tasks: store.list().slice(0, 30).map(({ taskId, kind, stage, title, client, sessionKey, condition, nextAt,
        runCount, budget, supervisionActive, watchPaused }) => ({
        taskId, kind, stage, title, client, sessionKey, condition,
        nextAt: Number.isFinite(nextAt) ? new Date(nextAt).toISOString() : null,
        runCount, budget, supervisionActive, watchPaused,
      })) }));
  return tools;
}

module.exports = { createRuntimeTools };
