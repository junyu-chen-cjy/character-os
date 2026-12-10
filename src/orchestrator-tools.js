"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { readCodexTurns, hasSharedCodexDaemon } = require("./agent-integration/codex-adapter");
const { readAntigravityTurns } = require("./agent-integration/antigravity-turns");
const { turnIdentity } = require("./agent-integration/agent-identity");
const { transcriptExcerptScope } = require("./agent-integration/agent-excerpt-scope");
const { digest } = require("./agent-integration/dispatch-authorization");
const { readCheckpoint } = require("./agent-integration/delegation-handoff");
const { verifyOutputs } = require("./agent-integration/task-deliverables");

const client = { type: "string", enum: ["codex", "antigravity"] };
const string = { type: "string" };
const failure = error => ({ status: "error", error });
const transcriptApprovalKey = ({ identity, excerptScope, message }) => digest([identity, excerptScope, message]);
function tool(name, description, properties, required, execute, prepareConfirmation) {
  return { name, description, parameters: { type: "object", properties, required, additionalProperties: false },
    execute, prepareConfirmation };
}
function summary(s) {
  return { session_key: s.key, title: s.title, client: s.clientId, project: s.projectName, cwd: s.cwd,
    identity: turnIdentity(s.clientId, s.rawSessionId),
    status: s.status, currentModel: s.currentModel || null, updatedAt: s.updatedAt, canDelegate: s.canDelegate, kind: s.kind };
}

const { STRICT, permitsForeground, foregroundRequired } = require("./agent-integration/execution-preference");
function createOrchestratorTools({ registry, platform, adapters, taskStore, refreshTasks, stopTaskSupervision, getQuota,
  awareness, projectRoot = path.join(os.homedir(), "Projects"), getLang = () => "en" }) {
  const snapshot = () => registry.refresh();
  const approvedExcerpts = new Map();
  function rememberExcerpt(confirmation, sessionId) {
    if (!sessionId || !confirmation?.approvalKey) return;
    approvedExcerpts.set(sessionId + ":" + confirmation.approvalKey, Date.now());
    if (approvedExcerpts.size > 128) approvedExcerpts.delete(approvedExcerpts.keys().next().value);
  }
  function excerptAlreadyApproved(key, sessionId) {
    const at = approvedExcerpts.get(sessionId + ":" + key);
    return Number.isFinite(at) && Date.now() - at < 60 * 60_000;
  }
  function transcriptResult({ excerptScope, message, identity, source, time }) {
    return { status: "ok", excerptApproval: "granted", excerptScope, excerpt: message, identity, source, time };
  }
  function foregroundAction(name, description, properties, required, execute) {
    const operation = tool(name, description, properties, required, (_a, ctx) => {
      const approval = ctx.confirmation;
      if (approval?.operation !== name || !permitsForeground(registry.getExecutionMode?.(), approval.foregroundGrant)) {
        return foregroundRequired();
      }
      return execute(approval.target);
    }, async args => {
      const mode = registry.getExecutionMode?.() || STRICT;
      if (mode === STRICT) return foregroundRequired();
      return { confirm: { action: "agent_foreground", operation: name, client: args.client,
        target: args, requestForegroundConsent: true,
        message: [description, args.path || args.session_key].filter(Boolean).join("\n") } };
    });
    return { ...operation, persistedConfirmation: true };
  }
  const canonical = async dir => {
    if (!dir || !path.isAbsolute(dir)) return null;
    try { return (await fs.stat(dir)).isDirectory() ? await fs.realpath(dir) : null; } catch { return null; }
  };
  async function projects() {
    const { projects: registered } = await snapshot();
    let entries = [];
    try { entries = await fs.readdir(projectRoot, { withFileTypes: true }); } catch (e) { if (e.code !== "ENOENT") throw e; }
    const byPath = new Map();
    for (const p of [...registered, ...entries.filter(e => e.isDirectory() && !e.name.startsWith("."))
      .map(e => ({ name: e.name, cwd: path.join(projectRoot, e.name), clients: [] }))]) {
      const cwd = await canonical(p.cwd);
      if (cwd && byPath.has(cwd)) continue;
      byPath.set(cwd || p.name, { name: p.name, cwd, clients: p.clients, local: Boolean(cwd) });
    }
    return [...byPath.values()];
  }
  async function chooseProject(args) {
    const resolved = await canonical(args.path);
    if (!resolved) throw new Error("Select an existing absolute project directory.");
    const p = (await projects()).find(item => item.cwd === resolved);
    if (!p) throw new Error("Select a directory listed by list_projects.");
    return p;
  }
  function newPath(name) {
    if (typeof name !== "string" || !/^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,95}$/u.test(name) || name !== name.trim()) {
      throw new Error("Use a single project folder name (up to 96 characters).");
    }
    return path.join(projectRoot, name);
  }
  async function openOrDraft(args, create) {
    const byName = !path.isAbsolute(args.path || "");
    const p = byName ? { name: args.path, cwd: null } : await chooseProject(args);
    const adapter = adapters[args.client];
    if (!adapter || !platform.isMac) return failure("Desktop client unavailable.");
    if (!create && !byName && adapter.openProject) return adapter.openProject(p.cwd);
    const { clients, projects: known } = await registry.refresh({ force: true });
    const registered = known.filter(x => x.clients.includes(args.client));
    const selected = byName ? registered.filter(x => x.name === p.name)
      : (await Promise.all(registered.map(async project => ({ project, cwd: await canonical(project.cwd) }))))
        .filter(x => x.cwd === p.cwd).map(x => x.project);
    const sameName = selected.length === 1 ? registered.filter(x => x.name === selected[0].name) : [];
    if (!clients.find(c => c.id === args.client)?.running || sameName.length !== 1
        || (!byName && await canonical(sameName[0].cwd) !== p.cwd)) {
      return failure("The exact local folder must first be opened or registered in this desktop client.");
    }
    return platform.createProjectDraft(adapter.bundleId, args.client, sameName[0].name, await canonical(sameName[0].cwd));
  }
  const sessionFor = async key => (await snapshot()).sessions.find(s => s.key === key);
  const zh = () => /^zh/i.test(getLang());
  function referencedTask(taskId, ctx) {
    if (taskId) {
      const task = taskStore.get(taskId);
      return !task?.kind && (task?.chatOrigin?.sessionId === ctx.sessionId
        || ctx.originalRequest?.includes(taskId)) ? task : null;
    }
    return ctx.collaborationTargets?.length === 1 ? taskStore.get(ctx.collaborationTargets[0].taskId) : null;
  }
  function controlTool(name, action) {
    const steer = action === "steer";
    return { ...tool(name, steer
      ? "Supplement an exact currently running Codex turn through the shared native server, after approval. Never queues a new task as a fallback."
      : "Request interruption of an exact native active turn after confirmation. This is distinct from stopping supervision.",
    { task_id: string, ...(steer ? { message: string } : {}) }, steer ? ["message"] : [], async (_a, ctx) => {
      const c = ctx.confirmation;
      if (c?.action !== action || ctx.signal?.aborted || !taskStore.claimControl(c, ctx.chatOrigin)) {
        return failure("No unused approval matches the exact active turn.");
      }
      let result;
      try {
        result = await adapters.codex.controlRunningTurn({ ...c, planId: ctx.chatOrigin.planId, signal: ctx.signal });
      } catch {
        result = { status: "error", stage: "unconfirmed", error: "Native acknowledgement is unavailable." };
      }
      taskStore.finishControl(c.taskId, ctx.chatOrigin.planId, result.stage);
      return { ...result, ...(result.status === "ok" ? { message: steer
        ? (zh() ? "Codex 已确认接收补充内容。执行结果将继续回到原任务。" : "Codex acknowledged the supplement. Results remain attached to the original task.")
        : (zh() ? "Codex 已确认收到中止请求。实际停止需等待原生回合证据。" : "Codex acknowledged the interruption request. A native event must confirm the stop.") } : {}) };
    }, async (a, ctx) => {
      await refreshTasks();
      const task = referencedTask(a.task_id, ctx);
      const message = steer ? a.message?.trim() : "";
      if (!task || task.client !== "codex" || task.stage !== "started" || !task.turnId
          || !adapters.codex.canControlRunningTurn?.() || (steer && (!message || message.length > 4000))) {
        return failure("Exact active turn control is unavailable. Use the target client or approve a separate message when the session is ready.");
      }
      return { confirm: { action, taskId: task.taskId, client: task.client, sessionTitle: task.title, project: task.project,
        cwd: task.cwd, sessionId: task.sessionId, turnId: task.turnId, message: steer ? message : task.taskId } };
    }), persistedConfirmation: true };
  }
  async function capabilities(clientId) {
    const [snap, quota] = await Promise.all([snapshot(), getQuota?.({ service: clientId })]);
    return snap.clients.filter(c => !clientId || c.id === clientId).map(c => {
      const adapter = adapters[c.id];
      const sessions = snap.sessions.filter(s => s.clientId === c.id);
      return {
        id: c.id, name: c.name, installed: c.installed, running: c.running, status: c.status,
        workStatus: sessions.some(s => s.status === "awaiting_approval") ? "awaiting_approval"
          : sessions.some(s => s.status === "running") ? "running" : "unknown",
        modelDiscovery: Boolean(adapter?.listModels),
        quotaPools: (quota?.services || []).filter(pool => pool.id === c.id || pool.id.startsWith(c.id + "-")),
        controls: c.installed && platform.isMac && adapter ? [
          "launch", "search_sessions", "focus", "new_draft_in_registered_project", "confirmed_send",
          ...(adapter.openProject ? ["open_local_folder"] : []),
          ...(["codex", "antigravity"].includes(c.id) ? ["scoped_turn_history"] : []),
        ] : [],
        taskTypes: adapter ? ["coding", "project_status"] : [],
        collaboration: adapter ? {
          sameSession: "verified", create: "conditional_registered_project",
          activeSupplement: c.id === "codex" ? "conditional_shared_native_server" : "unsupported",
          interrupt: c.id === "codex" ? "conditional_shared_native_server" : "unsupported",
          delivery: c.id === "codex" ? "background_queue_existing_exact_thread" : "approved_foreground_only",
          start: c.id === "codex" ? "conditional_native_resume_or_existing_client" : "native_completion_unknown",
          sessionCreation: "approved_foreground_only",
          modelChange: "approved_foreground_only",
          sharedServerAvailable: c.id === "codex" && hasSharedCodexDaemon(),
          completion: c.id === "codex" ? "verified_native_turn" : "unknown_reply_is_observable",
          computerUse: "unverified_per_session", webResearch: "unverified_per_session",
          projectDeliverables: "conditional_verified_declared_path",
        } : null,
        cancellation: c.id === "codex" && hasSharedCodexDaemon() ? "request to an exact turn on shared daemon" : "native client control",
      };
    });
  }
  const operations = [
    tool("list_agents", "List installed client capabilities and observed quota pools. Use list_agent_models for available model and reasoning options.",
      { client }, [], async a => ({ clients: await capabilities(a.client) })),
    tool("recommend_agent", "Recommend a connected client from native status and fresh quota evidence. Accepts an explicit user preference. Does not dispatch.",
      { client }, [], async a => {
        const clients = (await capabilities()).filter(c => c.running && c.controls.includes("confirmed_send"));
        const ranked = clients.map(c => {
          const available = c.quotaPools.some(p => {
            const windows = [p.shortWindow, p.weeklyWindow].filter(w => w?.status === "ok");
            return windows.length && windows.every(w => w.remainingPercent > 0);
          });
          const busy = ["running", "awaiting_approval"].includes(c.workStatus);
          return { ...c, busy, hasObservedQuota: available };
        }).sort((x, y) => Number(y.id === a.client) - Number(x.id === a.client)
          || Number(x.busy) - Number(y.busy) || Number(y.hasObservedQuota) - Number(x.hasObservedQuota));
        return { recommended: ranked.find(c => !a.client || c.id === a.client) || null, alternatives: ranked.map(({ id }) => id) };
      }),
    tool("list_agent_models", "Background-only model inspection (NEVER activates Antigravity during Prepare). For Codex, returns official app-server model/list and thread selection. For Antigravity, reads live current model via background AX plus any previously observed available/unavailable models (setting requiresExecutionVerification=true when live menu verification will happen post-confirmation).",
      { client, session_key: string }, ["client"], async a => {
        if (!Object.hasOwn(adapters, a.client) || !adapters[a.client].listModels) return failure("Unknown client or no model discovery support.");
        const session = a.session_key ? await sessionFor(a.session_key) : null;
        if (a.session_key && (session?.clientId !== a.client || session.kind !== "desktop")) return failure("Session and client do not match.");
        return adapters[a.client].listModels(session);
      }),
    tool("get_agent_session_configuration", "Read the verified session's model, reasoning, native approval state and recent observed evidence of Computer Use, web research or file changes. Unknown means there is no matching evidence.",
      { session_key: string }, ["session_key"], async a => {
        const session = await sessionFor(a.session_key);
        if (!session?.rawSessionId || session.kind !== "desktop") return failure("A verified desktop session is required.");
        const adapter = adapters[session.clientId];
        const [catalog, evidence] = await Promise.all([
          Promise.resolve().then(() => adapter?.listModels?.(session)).catch(() => null),
          session.clientId === "codex" ? readCodexTurns(session.rawSessionId, 3).catch(() => []) : [],
        ]);
        return { session: summary(session), model: catalog?.current || session.currentModel || null,
          approvals: session.pendingApprovals?.map(row => row.toolName).filter(Boolean) || [],
          capabilities: Object.fromEntries(["computer_use", "web_research", "project_files"].map(name => [name,
            evidence.some(turn => turn.capabilities?.includes(name)) ? "observed_in_native_history" : "unknown"])),
          liveTurnControl: adapter?.canControlRunningTurn?.() ? "conditional_shared_native_server" : "unavailable" };
      }),
    foregroundAction("launch_agent", "Open the named desktop client.", { client }, ["client"], a => registry.launchClient(a.client)),
    tool("list_projects", "List or search registered client projects and local Projects folders by name or path.",
      { query: string, client }, [], async a => ({ projects: (await projects()).filter(p =>
        (!a.client || p.clients.includes(a.client)) && (p.name + " " + (p.cwd || "")).toLowerCase()
          .includes(String(a.query || "").toLowerCase())).slice(0, 40) })),
    tool("create_project", "Create one new empty folder inside the user's Projects directory. Never overwrites or registers a project.",
      { name: string }, ["name"], async (a, ctx) => {
        const cwd = newPath(a.name);
        if (ctx.confirmation?.cwd !== cwd) return failure("Directory confirmation required.");
        await fs.mkdir(cwd, { mode: 0o700 });
        return { status: "ok", cwd, registered: false };
      }, async a => ({ confirm: { action: "create_project", cwd: newPath(a.name) } })),
    foregroundAction("open_project", "Open an existing project. Codex accepts a local folder. Antigravity opens a draft in a registered project.",
      { client, path: string }, ["client","path"], a => openOrDraft(a, false)),
    foregroundAction("create_agent_session", "Open an empty desktop draft in an already registered project ONLY when the user explicitly asks to open a blank chat without sending a task. To delegate a task to a new chat, call send_agent_message with create_new_session=true and project instead so Prepare stays in the background.",
      { client, path: string }, ["client","path"], a => openOrDraft(a, true)),
    tool("search_agent_sessions", "Search recent client sessions by title, ID, project and time; an explicit Codex title or absolute project path also searches official thread history.",
      { client, query: string, path: string, since: { type: "string", description: "ISO date/time" } }, [], async a => {
        if ((!a.client || a.client === "codex") && (a.query || a.path)) await adapters.codex.searchThreads(a.query, a.path);
        const snap = await registry.refresh({ force: true });
        return { sessions: snap.sessions.filter(s => (!a.client || a.client === s.clientId)
          && (!a.path || s.cwd === a.path) && (!a.since || s.updatedAt >= Date.parse(a.since))
          && [s.title, s.key, s.projectName, s.cwd].join(" ").toLowerCase().includes(String(a.query || "").toLowerCase()))
          .sort((x,y) => y.updatedAt - x.updatedAt).slice(0, 24).map(summary) };
      }),
    foregroundAction("focus_agent_session", "Open an exact registry session when the user explicitly requests it.",
      { session_key: string }, ["session_key"], a => a.session_key ? registry.focusTarget({ sessionKey: a.session_key }) : failure("Session key required.")),
    tool("read_session_history", "Read the actual final answer of a specified or latest Agent turn. The current user request sets the excerpt scope. Request prompt or both only when the user explicitly asks to see instructions or transcript context. The app handles exact excerpt approval. Once excerptApproval=granted, answer directly.",
      { session_key: string, client: { type: "string", enum: ["codex", "codex-cli", "codex-desktop", "antigravity"] }, session: string, turn_id: string,
        scope: { type: "string", enum: ["latest", "last_finished", "turn"] },
        content: { type: "string", enum: ["answer", "prompt", "both"] } }, [], (_a, ctx) => {
        const card = ctx.confirmation;
        if (card?.action !== "share_excerpt" || card.excerptScope !== transcriptExcerptScope(ctx.originalRequest)
          || card.approvalKey !== transcriptApprovalKey(card)) return failure("No approval for this exact transcript excerpt.");
        rememberExcerpt(card, ctx.sessionId);
        return transcriptResult(card);
      }, async (a, ctx) => {
        const excerptScope = transcriptExcerptScope(ctx.originalRequest);
        const { content: _content, ...target } = a;
        let result;
        if (awareness) {
          result = await awareness.locate({ ...target, scope: a.scope || (a.turn_id || ctx.agentReference ? "turn" : "latest") }, ctx, { excerptScope });
          if (result.status !== "ok") return { ...failure(result.reason), checked: result.checked };
        } else {
          const s = await sessionFor(a.session_key);
          if (!s?.rawSessionId || s.kind !== "desktop") return failure("No verified desktop transcript ID.");
          const options = { signal: ctx.signal, excerptScope, turnId: a.turn_id };
          const [turn] = s.clientId === "codex" ? await readCodexTurns(s.rawSessionId, 1, options)
            : s.clientId === "antigravity" ? await readAntigravityTurns(s.rawSessionId, 1, undefined, options) : [];
          if (!turn) return failure("No verified excerpt for this turn.");
          result = { ...turn, identity: turnIdentity(s.clientId, s.rawSessionId, turn.turnId) };
        }
        const { answer, prompt, identity, source, time } = result;
        const message = excerptScope === "prompt" ? prompt?.slice(0, 1800)
          : excerptScope === "both" ? (prompt && answer ? `${prompt.slice(0, 600)}\n\n${answer.slice(0, 1800)}` : "")
            : answer?.slice(0, 2400);
        if (!message) return { ...failure("The exact turn is visible, but the scoped local transcript did not provide the requested text."), identity, source, time };
        const card = { action: "share_excerpt", client: identity.client, message, excerptScope, identity, source, time };
        const approvalKey = transcriptApprovalKey(card);
        if (excerptAlreadyApproved(approvalKey, ctx.sessionId)) return transcriptResult(card);
        return { confirm: { ...card, approvalKey } };
      }),
    controlTool("cancel_agent_task", "interrupt"),
    controlTool("supplement_agent_task", "steer"),
    tool("stop_task_supervision", "Stop observing an exact task and cancel its pending handoff. The native client may continue executing.",
      { task_id: string }, ["task_id"], a => stopTaskSupervision?.(a.task_id)
        ? { status: "ok", taskId: a.task_id, supervision: "stopped" }
        : failure("No active supervision for this task.")),
    tool("list_delegated_tasks", "List locally recorded delegations and their observed status; no task prompt or reply text.",
      { client }, [], async a => { await refreshTasks(); return { tasks: taskStore.list().filter(t => t.kind !== "goal" && (!a.client || t.client === a.client)).slice(0, 30) }; }),
    tool("list_chat_agent_tasks", "Resolve references such as 'ask it' using exact task and conversation IDs from the current chat. Never returns the report text.",
      {}, [], (_a, ctx) => ({ tasks: ctx.collaborationTargets || [] })),
    tool("get_task_evidence", "Inspect an exact task's observed stage, native turn, approved delivery, interventions, and locally verified declared files. Report text requires the existing report-sharing tool.",
      { task_id: string, include_git: { type: "boolean" } }, ["task_id"], async (a, ctx) => {
        await refreshTasks();
        const task = referencedTask(a.task_id, ctx);
        if (!task) return failure("Select the exact task in this chat or include its ID in your request.");
        const files = (await verifyOutputs(task.cwd, task.outputs, task.outputBaseline))
          .map(({ name, path, size, status }) => ({ name, path, size, status }));
        return { status: "ok", taskId: task.taskId, stage: task.stage, client: task.client, session: task.sessionKey,
          turnId: task.turnId, execution: task.observedExecution, native: task.nativeEvidence,
          delivery: task.deliveryStatus, deliveryEvidence: task.execution, wake: task.wake,
          manualSessionViews: task.manualSessionViews, hasReport: Boolean(task.result),
          errors: [task.error, task.handoffError].filter(Boolean), interventions: task.interventions || [], files,
          ...(a.include_git && task.cwd ? { git: await readCheckpoint(task.cwd, true),
            gitEvidence: "Current working tree. Existing changes may come from other work." } : {}) };
      }),
    tool("get_task_result", "Get the exact task outcome and a user-approved page of its work report. For the complete local report, use the Workspace record.",
      { task_id: string, offset: { type: "integer", minimum: 0 } }, ["task_id"], (a, ctx) => ({
        status: "ok", excerptScope: "report", taskId: a.task_id, stage: ctx.confirmation.stage, result: ctx.confirmation.message,
        nextOffset: ctx.confirmation.nextOffset,
      }),
      async a => {
        await refreshTasks();
        const task = taskStore.get(a.task_id);
        if (!task) return failure("Unknown task ID.");
        if (!task.result) return { status: "observed", taskId: task.taskId, stage: task.stage, error: task.error, result: null };
        const offset = a.offset || 0;
        const message = task.result.slice(offset, offset + 2400);
        if (!message) return failure("Offset is outside the report.");
        return { confirm: { action: "share_excerpt", client: task.client, sessionTitle: task.title,
          stage: task.stage, excerptScope: "report", message, nextOffset: offset + message.length < task.result.length ? offset + message.length : null } };
      }),
  ];
  return Object.fromEntries(operations.map(t => [t.name, t]));
}

module.exports = { createOrchestratorTools };
