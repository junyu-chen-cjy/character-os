"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { readCodexTurns, hasSharedCodexDaemon, interruptCodexTurn } = require("./agent-integration/codex-adapter");
const { readAntigravityTurns } = require("./agent-integration/antigravity-turns");

const client = { type: "string", enum: ["codex", "antigravity"] };
const string = { type: "string" };
const failure = error => ({ status: "error", error });
function tool(name, description, properties, required, execute, prepareConfirmation) {
  return { name, description, parameters: { type: "object", properties, required, additionalProperties: false },
    execute, prepareConfirmation };
}
function summary(s) {
  return { session_key: s.key, title: s.title, client: s.clientId, project: s.projectName, cwd: s.cwd,
    status: s.status, updatedAt: s.updatedAt, canDelegate: s.canDelegate, kind: s.kind };
}

function createOrchestratorTools({ registry, platform, adapters, taskStore, refreshTasks,
  projectRoot = path.join(os.homedir(), "Projects") }) {
  const snapshot = () => registry.refresh();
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
  const operations = [
    tool("list_agents", "List installed desktop clients, online state and supported controls. Filter by client for its capabilities.",
      { client }, [], async a => ({ clients: (await snapshot()).clients.filter(c => !a.client || c.id === a.client).map(c => ({
        id: c.id, name: c.name, installed: c.installed, running: c.running, status: c.status,
        controls: c.installed && platform.isMac ? ["launch", "search_sessions", "focus", "new_draft_in_registered_project",
          "confirmed_send", "scoped_turn_history", ...(c.id === "codex" ? ["open_local_folder", "queue_by_thread_uuid"] : [])] : [],
        cancellation: c.id === "codex" && hasSharedCodexDaemon() ? "confirmed, exact turn on shared daemon" : "Use the client's native Stop control",
      })) })),
    tool("list_agent_models", "Background-only model inspection (NEVER activates Antigravity during Prepare). For Codex, returns official app-server model/list and thread selection. For Antigravity, reads live current model via background AX plus any previously observed available/unavailable models (setting requiresExecutionVerification=true when live menu verification will happen post-confirmation).",
      { client, session_key: string }, ["client"], async a => {
        if (!Object.hasOwn(adapters, a.client) || !adapters[a.client].listModels) return failure("Unknown client or no model discovery support.");
        const session = a.session_key ? await sessionFor(a.session_key) : null;
        if (a.session_key && (session?.clientId !== a.client || session.kind !== "desktop")) return failure("Session and client do not match.");
        return adapters[a.client].listModels(session);
      }),
    tool("launch_agent", "Open the named desktop client.", { client }, ["client"], a => registry.launchClient(a.client)),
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
    tool("open_project", "Open an existing project. Codex accepts a local folder. Antigravity opens a draft in a registered project.",
      { client, path: string }, ["client","path"], a => openOrDraft(a, false)),
    tool("create_agent_session", "Open an empty desktop draft in an already registered project ONLY when the user explicitly asks to open a blank chat without sending a task. To delegate a task to a new chat, call send_agent_message with create_new_session=true and project instead so Prepare stays in the background.",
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
    tool("focus_agent_session", "Resume or focus an exact registry session in its client; deep links return open-request acknowledgement.",
      { session_key: string }, ["session_key"], a => a.session_key ? registry.focusTarget({ sessionKey: a.session_key }) : failure("Session key required.")),
    tool("read_session_history", "Preview up to two recent prompt/reply excerpts from the specified conversation for user approval before sharing them with the model.",
      { session_key: string }, ["session_key"], (_a, ctx) => ({ excerpt: ctx.confirmation.message }), async a => {
        const s = await sessionFor(a.session_key);
        if (!s?.rawSessionId || s.kind !== "desktop") return failure("No verified desktop transcript ID.");
        const read = s.clientId === "codex" ? readCodexTurns : readAntigravityTurns;
        const turns = await read(s.rawSessionId, 2);
        const message = turns.reverse().map(t => [t.prompt.slice(0, 400), t.answer.slice(0, 800)].filter(Boolean).join("\n")).join("\n\n");
        if (!message) return failure("No readable conversation text.");
        return { confirm: { action: "share_excerpt", client: s.clientId, sessionTitle: s.title, message } };
      }),
    tool("cancel_agent_task", "Request interruption of an exact active delegated Codex turn on an available shared daemon, after confirmation.",
      { task_id: string }, ["task_id"], async (a, ctx) => {
        const task = taskStore.get(a.task_id);
        if (task?.stage !== "started" || task.turnId !== ctx.confirmation?.turnId
            || task.sessionId !== ctx.confirmation?.sessionId) return failure("The selected turn changed.");
        return interruptCodexTurn(task.sessionId, task.turnId);
      }, async a => {
        await refreshTasks();
        const task = taskStore.get(a.task_id);
        if (task?.client !== "codex" || task.stage !== "started" || !task.turnId || !hasSharedCodexDaemon()) {
          return failure("Exact active turn control unavailable. Use Stop in the target client.");
        }
        return { confirm: { action: "interrupt", client: task.client, sessionTitle: task.title, project: task.project,
          sessionId: task.sessionId, turnId: task.turnId, message: task.taskId } };
      }),
    tool("list_delegated_tasks", "List locally recorded delegations and their observed status; no task prompt or reply text.",
      { client }, [], async a => { await refreshTasks(); return { tasks: taskStore.list().filter(t => !a.client || t.client === a.client).slice(0, 30) }; }),
    tool("get_task_result", "Get the exact recorded task outcome. A reply excerpt is previewed locally before sharing it with the model.",
      { task_id: string }, ["task_id"], (a, ctx) => ({ taskId: a.task_id, stage: ctx.confirmation.stage, result: ctx.confirmation.message }),
      async a => {
        await refreshTasks();
        const task = taskStore.get(a.task_id);
        if (!task) return failure("Unknown task ID.");
        if (!task.result) return { status: "observed", taskId: task.taskId, stage: task.stage, error: task.error, result: null };
        return { confirm: { action: "share_excerpt", client: task.client, sessionTitle: task.title,
          stage: task.stage, message: task.result.slice(0, 2400) } };
      }),
  ];
  return Object.fromEntries(operations.map(t => [t.name, t]));
}

module.exports = { createOrchestratorTools };
