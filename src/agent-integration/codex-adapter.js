"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFile, spawn } = require("node:child_process");
const { findCodexBinary } = require("../codex-app-server-quota");
const { codexPool } = require("../telemetry/quota-observations");

const { promisify } = require("node:util");
const { isPersistedCodexTranscript } = require("../codex-session-persistence");
const { CODEX_THREAD_ID_RE } = require("../codex-thread-id");
const { comparable, matchesModel, normalizeEffort } = require("./model-selection");
const { foregroundRequired } = require("./execution-preference");
const { createCodexRolloutReader, codexTerminalStatus } = require("./codex-rollout-turns");
const { sameProject } = require("./task-deliverables");
const { isCodexDesktopSession } = require("../../hooks/codex-originator");
const { classifySessionMeta, ROLE_SUBAGENT } = require("../../hooks/codex-subagent-fields");
const execFileAsync = promisify(execFile);

const CODEX_CLIENT_ID = "codex";
const CODEX_BUNDLE_ID = "com.openai.codex";
const CODEX_APP_PATHS = Object.freeze([
  "/Applications/Codex.app",
  "/Applications/ChatGPT.app",
  path.join(os.homedir(), "Applications/Codex.app"),
  path.join(os.homedir(), "Applications/ChatGPT.app"),
]);
const THREAD_LIST_CACHE_MS = 15_000;

function projectNameFromPath(cwd) {
  if (typeof cwd !== "string" || !cwd.trim()) return "";
  return path.basename(cwd.replace(/[\\/]+$/, "")) || cwd;
}

function readCodexLocalProjects(homeDir = os.homedir()) {
  const out = [];
  try {
    const filePath = path.join(homeDir, ".codex", ".codex-global-state.json");
    if (!fs.existsSync(filePath)) return out;
    const raw = JSON.parse(fs.readFileSync(filePath, "utf8"));
    const localProjects = raw && raw["local-projects"];
    if (localProjects && typeof localProjects === "object") {
      for (const proj of Object.values(localProjects)) {
        if (!proj || typeof proj !== "object") continue;
        const cwd = Array.isArray(proj.rootPaths) && proj.rootPaths[0] ? String(proj.rootPaths[0]) : "";
        if (!cwd && !proj.name) continue;
        out.push({
          id: proj.id || cwd || proj.name,
          name: proj.name || projectNameFromPath(cwd),
          cwd,
        });
      }
    }
  } catch {}
  return out;
}

// Queries official `codex app-server` `thread/list` (read-only, zero inference tokens).
function queryCodexMetadata(method, params, {
  binaryPath,
  sharedDaemon = false,
  experimentalApi = false,
  timeoutMs = 7000,
  spawnFn = spawn,
  signal,
} = {}) {
  if (signal?.aborted) return Promise.resolve({ status: "aborted" });
  const bin = binaryPath || findCodexBinary();
  if (!bin) return Promise.resolve({ status: "cli-unavailable", threads: [] });

  return new Promise((resolve) => {
    let settled = false;
    let buf = "";
    let child;
    const finish = (res) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      try { child?.stdin?.end(); } catch {}
      try { if (child && !child.killed) child.kill("SIGTERM"); } catch {}
      resolve(res);
    };
    const timer = setTimeout(() => finish({ status: "timeout", threads: [] }), timeoutMs);
    const abort = () => finish({ status: "aborted" });
    signal?.addEventListener("abort", abort, { once: true });
    if (typeof timer.unref === "function") timer.unref();

    try {
      child = spawnFn(bin, sharedDaemon ? ["app-server", "proxy"] : ["app-server"], {
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
        env: { ...process.env, CI: "true", NO_COLOR: "1" },
      });
    } catch {
      finish({ status: "cli-unavailable", threads: [] });
      return;
    }

    const handleLine = (line) => {
      const trimmed = line.trim();
      if (!trimmed.startsWith("{")) return;
      let msg;
      try { msg = JSON.parse(trimmed); } catch { return; }
      if (msg.id === 1) {
        if (msg.error) { finish({ status: "error", threads: [] }); return; }
        try {
          child.stdin.write(JSON.stringify({ method: "initialized", params: {} }) + "\n");
          child.stdin.write(JSON.stringify({
            method,
            id: 2,
            params,
          }) + "\n");
        } catch {
          finish({ status: "error", threads: [] });
        }
        return;
      }
      if (msg.id === 2) {
        finish(msg.error ? { status: "error" } : { status: "ok", result: msg.result });
      }
    };

    child.stdin?.on("error", () => finish({ status: "error" }));
    child.stderr?.resume();
    child.stdout?.setEncoding?.("utf8");
    child.stdout?.on("data", (chunk) => {
      buf += chunk;
      if (buf.length > 1024 * 1024) { finish({ status: "error", threads: [] }); return; }
      const lines = buf.split(/\r?\n/);
      buf = lines.pop() || "";
      for (const line of lines) handleLine(line);
    });
    child.on("error", () => finish({ status: "cli-unavailable", threads: [] }));
    child.on("exit", () => {
      if (buf.trim()) handleLine(buf);
      finish({ status: "error", threads: [] });
    });

    try {
      child.stdin.write(JSON.stringify({
        method: "initialize",
        id: 1,
        params: { clientInfo: { name: "character-os", version: "1.0.0" }, capabilities: { experimentalApi } },
      }) + "\n");
    } catch {
      finish({ status: "error", threads: [] });
    }
  });
}

async function queryCodexProjects() {
  const { status, result } = await queryCodexMetadata("project/list", { limit: 100 }, { experimentalApi: true });
  if (status !== "ok" || !Array.isArray(result?.data)) return [];
  return result.data.flatMap(project => (project.roots || [])
    .filter(root => typeof root.path === "string" && path.isAbsolute(root.path))
    .map(root => ({ id: project.id, name: project.name, cwd: root.path })));
}

async function queryCodexAppServerThreads({ limit = 20, searchTerm, cwd, includedThreadIds, useStateDbOnly, ...options } = {}) {
  const { status, result } = await queryCodexMetadata("thread/list", {
    limit, sortKey: "updated_at", searchTerm, cwd, includedThreadIds, useStateDbOnly,
  }, options);
  const list = Array.isArray(result?.data) ? result.data : [];
  const threads = list
    .filter((t) => t && typeof t.id === "string"
      && classifySessionMeta({ ...t, parent_thread_id: t.parentThreadId ?? t.parent_thread_id }) !== ROLE_SUBAGENT)
    .map((t) => ({
      id: t.id,
      title: String(t.name || t.preview || "").replace(/\s+/g, " ").trim().slice(0, 120),
      cwd: typeof t.cwd === "string" ? t.cwd : "",
      projectName: projectNameFromPath(t.cwd),
      originator: String(t.originator || ""),
      kind: isCodexDesktopSession(t.originator, t.source)
        ? "desktop"
        : "cli",
      model: typeof t.model === "string" ? t.model : "",
      effort: typeof t.reasoningEffort === "string" ? t.reasoningEffort : "",
      updatedAt: Number(t.updatedAt) > 0 ? (Number(t.updatedAt) < 1e12 ? Number(t.updatedAt) * 1000 : Number(t.updatedAt)) : 0,
      loadedStatus: t.status?.type || "notLoaded",
    }));
  return { status, threads };
}

// Project only text messages from the requested page. Tool calls, command output,
// reasoning, attachments and other threads never leave this adapter.
async function readCodexThreadInfo(threadId, options = {}) {
  if (!CODEX_THREAD_ID_RE.test(threadId)) return null;
  const { status, result } = await queryCodexMetadata("thread/read", { threadId, includeTurns: false }, options);
  const thread = result?.thread;
  if (status !== "ok" || thread?.id !== threadId) return null;
  return {
    id: thread.id,
    name: String(thread.name || "").replace(/\s+/g, " ").trim(),
    title: String(thread.name || thread.preview || "").replace(/\s+/g, " ").trim().slice(0, 120),
    cwd: typeof thread.cwd === "string" ? thread.cwd : "",
    originator: String(thread.originator || ""),
    isDesktop: isCodexDesktopSession(thread.originator, thread.source)
      && classifySessionMeta({ ...thread, parent_thread_id: thread.parentThreadId ?? thread.parent_thread_id }) !== ROLE_SUBAGENT,
    model: typeof thread.model === "string" ? thread.model : "",
    effort: typeof thread.reasoningEffort === "string" ? thread.reasoningEffort : "",
  };
}

async function readCodexSessionModel(threadId) {
  const info = await readCodexThreadInfo(threadId);
  if (!info || !info.isDesktop || !info.model) return null;
  return { model: info.model, effort: info.effort || "", source: "app-server-thread-read" };
}

async function readCodexTurnEnd(threadId, wantedIds) {
  const { result } = await queryCodexMetadata("thread/read", { threadId, includeTurns: false });
  const thread = result?.thread;
  const markers = new Map();
  if (thread?.id !== threadId || !isPersistedCodexTranscript(thread.path, threadId)) return markers;

  let handle;
  try {
    const filename = await fs.promises.realpath(thread.path);
    if (!isPersistedCodexTranscript(filename, threadId)) return markers;
    handle = await fs.promises.open(filename, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
    const info = await handle.stat();
    if (!info.isFile()) return markers;
    const length = Math.min(info.size, 512 * 1024);
    const buffer = Buffer.alloc(length);
    const { bytesRead } = await handle.read(buffer, 0, length, info.size - length);
    const lines = buffer.toString("utf8", 0, bytesRead).split("\n");
    if (info.size > length) lines.shift();
    for (const line of lines) {
      let row;
      try { row = JSON.parse(line); } catch { continue; }
      const event = row?.payload;
      if (!wantedIds.has(event?.turn_id)) continue;
      if (row.type === "turn_context") {
        markers.set(event.turn_id, { ...markers.get(event.turn_id), model: event.model,
          effort: event.reasoning_effort ?? event.effort });
      } else if (row.type === "event_msg" && (event.type === "turn_aborted" || event.type === "task_complete")) {
        markers.set(event.turn_id, { ...markers.get(event.turn_id), ...event });
      }
    }
  } catch {
    // Without the matching terminal event, leave persisted interrupted status provisional.
  } finally {
    await handle?.close();
  }
  return markers;
}

const localRollouts = createCodexRolloutReader();

async function readCodexTurns(threadId, limit = 3, {
  query = queryCodexMetadata,
  readEnd = readCodexTurnEnd,
  readLocal = localRollouts.read,
  observeExecution = false,
  excerptScope,
  turnId,
  signal,
} = {}) {
  if (!CODEX_THREAD_ID_RE.test(threadId)) throw new Error("Invalid Codex thread ID.");
  // The App Server page contains both sides and tool items. A scoped excerpt
  // must use a source that can project the requested text at the read boundary.
  if (excerptScope) return readLocal(threadId, limit, { signal, excerptScope, turnId });
  let reply = await Promise.resolve().then(() => query("thread/turns/list", {
    threadId, limit, sortDirection: "desc", itemsView: "full",
  }, { experimentalApi: true, sharedDaemon: hasSharedCodexDaemon(), timeoutMs: 3200, signal })).catch(() => ({ status: "error" }));
  signal?.throwIfAborted();
  // A busy desktop proxy can time out while the persisted official turn is
  // already available. Re-read metadata only, never replay a submission.
  if (observeExecution && reply.status !== "ok" && hasSharedCodexDaemon() && query === queryCodexMetadata) {
    reply = await query("thread/turns/list", { threadId, limit, sortDirection: "desc", itemsView: "full" },
      { experimentalApi: true, timeoutMs: 4200, signal });
    signal?.throwIfAborted();
  }
  const local = await readLocal(threadId, limit, { signal, fullText: !observeExecution }).catch(error => {
    if (error?.code === "CODEX_INTERNAL_TRANSCRIPT") throw error;
    return [];
  });
  signal?.throwIfAborted();
  if (reply.status !== "ok" || !Array.isArray(reply.result?.data) || !reply.result.data.length) {
    if (local.length) return local;
    throw new Error("Codex App Server and verified local rollout did not provide turn history.");
  }
  // A fresh stdio app-server reports an active, partly persisted turn as interrupted.
  const observed = new Set(reply.result.data.filter(turn => turn.status === "interrupted"
    || (observeExecution && ["completed", "failed"].includes(turn.status))).map(turn => turn.id));
  const missing = new Set([...observed].filter(id => !local.some(turn => turn.turnId === id && turn.completedAt)));
  const markers = missing.size ? await readEnd(threadId, missing) : new Map();
  const combined = new Map(local.map(turn => [turn.turnId, turn]));
  for (const turn of reply.result.data) {
    const items = turn.items || [];
    const user = items.find(i => i.type === "userMessage");
    const answer = items.findLast(i => i.type === "agentMessage" && (!i.phase || i.phase === "final_answer"));
    const marker = markers.get(turn.id);
    const fallback = combined.get(turn.id);
    let status = turn.status;
    if (status === "interrupted") {
      status = fallback?.completedAt ? fallback.status
        : marker ? codexTerminalStatus(marker.type, marker.error) : "unknown";
    }
    if (status === "failed" && turn.error) status = codexTerminalStatus("task_complete", turn.error);
    if (status === "completed" && ["quota_exhausted", "failed"].includes(fallback?.status)) status = fallback.status;
    combined.set(turn.id, {
      ...fallback, source: fallback ? "codex-app-server+rollout" : "codex-app-server",
      turnId: turn.id, status, startedAt: typeof turn.startedAt === "number" ? turn.startedAt * 1000 : fallback?.startedAt ?? null,
      completedAt: typeof turn.completedAt === "number" ? turn.completedAt * 1000
        : fallback?.completedAt ?? (typeof marker?.completed_at === "number" ? marker.completed_at * 1000 : null),
      model: fallback?.model ?? (typeof marker?.model === "string" ? marker.model : null),
      effort: fallback?.effort ?? (typeof marker?.effort === "string" ? marker.effort : null),
      capabilities: [...new Set(items.flatMap(item => {
        if (item.type === "webSearch") return ["web_research"];
        if (item.type === "fileChange" && item.status === "completed") return ["project_files"];
        if (item.type === "mcpToolCall" && item.status === "completed"
            && /^(?:mcp__)?(?:computer[_-]use|cua|cua_repl)(?:__|$)/i.test(item.server || "")) return ["computer_use"];
        return [];
      }))],
      error: fallback?.error || (status === "quota_exhausted" ? "Codex reported a usage limit for this turn." : turn.error?.message || ""),
      prompt: (user?.content || []).filter(c => c.type === "text").map(c => c.text).join("\n") || fallback?.prompt || "",
      answer: fallback?.answer || answer?.text || (typeof marker?.last_agent_message === "string" ? marker.last_agent_message : ""),
    });
  }
  return [...combined.values()].sort((a, b) => (b.startedAt || b.completedAt || b.lastObservedAt || 0)
    - (a.startedAt || a.completedAt || a.lastObservedAt || 0)).slice(0, limit);
}

function hasSharedCodexDaemon() {
  try { return fs.statSync(path.join(process.env.CODEX_HOME || path.join(os.homedir(), ".codex"),
    "app-server-control", "app-server-control.sock")).isSocket(); } catch { return false; }
}

async function controlCodexTurn({ sessionId, turnId, action, message, planId, signal }, {
  query = queryCodexMetadata, shared = hasSharedCodexDaemon,
} = {}) {
  if (!["steer", "interrupt"].includes(action) || !shared() || !CODEX_THREAD_ID_RE.test(sessionId) || !CODEX_THREAD_ID_RE.test(turnId)) {
    return { status: "error", stage: "not_submitted", error: "No live shared Codex server for this turn. Use the controls in the target client." };
  }
  const options = { sharedDaemon: true, signal };
  const turns = await query("thread/turns/list", { threadId: sessionId, limit: 1, itemsView: "summary" }, options);
  const active = turns.result?.data?.[0];
  if (signal?.aborted || turns.status !== "ok" || active?.id !== turnId || active.status !== "inProgress") {
    return { status: "error", stage: "not_submitted", error: "The shared server did not verify the exact turn as active." };
  }
  const steer = action === "steer";
  const reply = await query(steer ? "turn/steer" : "turn/interrupt", steer
    ? { threadId: sessionId, expectedTurnId: turnId, clientUserMessageId: planId, input: [{ type: "text", text: message }] }
    : { threadId: sessionId, turnId }, options);
  if (reply.status !== "ok" || (steer && reply.result?.turnId !== turnId)) {
    return { status: "error", stage: "unconfirmed", error: "The exact control acknowledgement is unavailable. Inspect the client before retrying." };
  }
  return { status: "ok", stage: steer ? "supplement_acknowledged" : "interrupt_requested", turnId };
}

function createCodexAdapter({
  platformAdapter,
  queryThreadsFn = queryCodexAppServerThreads,
  queryMetadataFn = queryCodexMetadata,
  readThreadInfoFn = readCodexThreadInfo,
  readTurnsFn = readCodexTurns,
  executeFile = execFileAsync,
  findQueueBinary = findCodexBinary,
  sharedDaemonAvailable = hasSharedCodexDaemon,
  readLocalProjectsFn = readCodexLocalProjects,
  queryProjectsFn = queryCodexProjects,
  focusHookSessionFn = null,
  now = Date.now,
} = {}) {
  let searchedThreads = [];
  async function searchThreads(searchTerm, cwd) {
    const res = await queryThreadsFn({ limit: 40, searchTerm: searchTerm || undefined, cwd: cwd || undefined });
    if (res.status !== "ok") throw new Error("Codex thread search unavailable.");
    searchedThreads = res.threads;
  }
  let projectCache;
  let projectCacheAt = 0;
  async function getLocalProjects(force) {
    if (force || !projectCache || now() - projectCacheAt >= 30_000) {
      const official = await queryProjectsFn();
      const merged = new Map(readLocalProjectsFn().map(p => [p.cwd, p]));
      for (const p of official) merged.set(p.cwd, p);
      projectCache = [...merged.values()];
      projectCacheAt = now();
    }
    return projectCache;
  }
  let cachedThreads = [];
  let cachedThreadsAt = 0;

  function resolveAppPath() {
    return platformAdapter.findInstalledAppPath(CODEX_APP_PATHS);
  }

  async function getThreads({ force = false } = {}) {
    const current = now();
    if (!force && cachedThreads.length && current - cachedThreadsAt < THREAD_LIST_CACHE_MS) {
      return cachedThreads;
    }
    const res = await queryThreadsFn({ limit: 20 });
    if (res && res.status === "ok" && Array.isArray(res.threads)) {
      cachedThreads = res.threads;
      cachedThreadsAt = current;
    }
    return cachedThreads;
  }

  async function discover({ hookSessions = [], pendingApprovals = [], force = false, project, sessionKeys = [] } = {}) {
    const appPath = resolveAppPath();
    const installed = Boolean(appPath);
    const ids = sessionKeys.filter(key => key.startsWith("codex:")).map(key => key.slice(6))
      .filter(id => CODEX_THREAD_ID_RE.test(id)).slice(0, 40);
    const scoped = ids.length ? { includedThreadIds: ids, limit: ids.length }
      : path.isAbsolute(project || "") ? { cwd: project, limit: 40 } : null;
    const [desktop, threads, knownProjects, scopedThreads] = await Promise.all([
      platformAdapter.inspectDesktopApp({ bundleId: CODEX_BUNDLE_ID, clientType: "codex" }),
      getThreads({ force }),
      getLocalProjects(false),
      scoped && queryThreadsFn({ ...scoped, useStateDbOnly: true }).catch(() => null),
    ]);

    const localProjects = knownProjects;
    const projectByName = new Map();
    for (const p of localProjects) {
      if (p.name) projectByName.set(p.name.toLowerCase(), p);
      if (p.cwd) projectByName.set(projectNameFromPath(p.cwd).toLowerCase(), p);
    }

    const stripCodexPrefix = (id) => String(id || "").replace(/^codex:/i, "");
    const codexHooks = (hookSessions || []).filter((s) => s && !s.headless && s.agentId === "codex");
    const hookById = new Map();
    for (const h of codexHooks) {
      if (h.id) {
        hookById.set(h.id, h);
        hookById.set(stripCodexPrefix(h.id), h);
      }
      if (h.rawSessionId) {
        hookById.set(h.rawSessionId, h);
        hookById.set(stripCodexPrefix(h.rawSessionId), h);
      }
    }

    const approvalsFor = (sessionId, rawId) => {
      const bareA = stripCodexPrefix(sessionId);
      const bareB = stripCodexPrefix(rawId);
      return (pendingApprovals || []).filter((p) => {
        if (!p) return false;
        const pBare = stripCodexPrefix(p.sessionId);
        return p.sessionId === sessionId || (rawId && p.sessionId === rawId) || (bareA && pBare === bareA) || (bareB && pBare === bareB);
      });
    };

    const sessions = [];
    const matchedHookIds = new Set();
    const desktopRunning = Boolean(desktop?.running);

    // 1. Explicit blank draft representation (NEVER forge a formal session ID!)
    if (desktopRunning && desktop.isBlankDraft) {
      const matchedProj = desktop.activeProjectName
        ? projectByName.get(desktop.activeProjectName.toLowerCase())
        : null;
      sessions.push({
        key: "codex:active-draft",
        sessionId: null,
        rawSessionId: null,
        clientId: CODEX_CLIENT_ID,
        clientName: "Codex",
        agentId: "codex",
        kind: "desktop",
        isBlankDraft: true,
        isCurrentVisible: true,
        title: "",
        cwd: matchedProj?.cwd || "",
        projectName: desktop.activeProjectName || matchedProj?.name || "",
        status: "blank_draft",
        badge: "idle",
        lastEvent: "",
        updatedAt: now(),
        canFocus: true,
        canDelegate: Boolean(desktop.hasComposer),
        source: "desktop-ax",
        pendingApprovals: [],
      });
    }

    // 2. Merge official app-server threads with live hook status & desktop sidebar visibility
    const activeTitleLower = String(desktop?.activeConversationTitle || "").trim().toLowerCase();
    const sidebarSet = new Set((desktop?.sidebarSessions || []).map((s) => s.title.toLowerCase()));

    const threadById = new Map(searchedThreads.map(thread => [thread.id, thread]));
    for (const thread of threads) threadById.set(thread.id, thread);
    for (const thread of scopedThreads?.threads || []) {
      if (ids.length ? ids.includes(thread.id) : sameProject(thread.cwd, project)) threadById.set(thread.id, thread);
    }
    for (const thread of threadById.values()) {
      const bareThreadId = stripCodexPrefix(thread.id);
      const hook = hookById.get(bareThreadId) || hookById.get(thread.id) || null;
      if (hook) {
        matchedHookIds.add(hook.id);
        matchedHookIds.add(stripCodexPrefix(hook.id));
        if (hook.rawSessionId) {
          matchedHookIds.add(hook.rawSessionId);
          matchedHookIds.add(stripCodexPrefix(hook.rawSessionId));
        }
      }
      const approvals = hook ? approvalsFor(hook.id, hook.rawSessionId) : [];
      const isVisible = Boolean(
        desktopRunning
        && !desktop.isBlankDraft
        && activeTitleLower
        && thread.title
        && (thread.title.toLowerCase() === activeTitleLower
          || thread.title.toLowerCase().includes(activeTitleLower)
          || activeTitleLower.includes(thread.title.toLowerCase()))
      );
      const inSidebar = Boolean(desktopRunning && thread.title && sidebarSet.has(thread.title.toLowerCase()));

      let status = "resumable";
      if (approvals.length > 0) status = "awaiting_approval";
      else if (hook?.badge === "running" || thread.loadedStatus === "active" || (isVisible && desktop?.isGenerating)) status = "running";
      else if (hook?.badge === "done") status = "done";
      else if (hook?.badge === "interrupted") status = "interrupted";
      else if (isVisible || inSidebar || hook) status = "idle";

      const [project, ambiguous] = localProjects.filter(p => p.cwd && p.cwd === thread.cwd && (!hook?.cwd || hook.cwd === thread.cwd));
      sessions.push({
        ...(project && !ambiguous && CODEX_THREAD_ID_RE.test(project.id) ? { nativeProjectId: project.id } : {}),
        nativeCwd: thread.cwd,
        key: `codex:${thread.id}`,
        sessionId: hook?.id || thread.id,
        rawSessionId: thread.id,
        clientId: CODEX_CLIENT_ID,
        clientName: "Codex",
        agentId: "codex",
        kind: thread.kind,
        isBlankDraft: false,
        isCurrentVisible: isVisible,
        inSidebar,
        title: hook?.displayTitle || thread.title || thread.projectName || thread.id,
        desktopTitle: thread.title,
        currentModel: thread.model ? { model: thread.model, effort: thread.effort } : null,
        cwd: hook?.cwd || thread.cwd,
        projectName: projectNameFromPath(hook?.cwd || thread.cwd) || thread.projectName,
        status,
        badge: hook?.badge || (status === "running" ? "running" : status === "done" ? "done" : "idle"),
        lastEvent: hook?.lastEvent || "",
        updatedAt: Math.max(Number(hook?.lastEventAt || 0), Number(thread.updatedAt || 0)),
        canFocus: Boolean(hook?.canFocus || desktopRunning || thread.kind === "desktop"),
        canDelegate: Boolean(desktopRunning && thread.kind === "desktop" && (CODEX_THREAD_ID_RE.test(thread.id) || isVisible || inSidebar)),
        source: hook ? "app-server+hook" : "app-server",
        pendingApprovals: approvals.map((p) => ({ toolName: p.toolName || "", summary: p.summary || p.command || "" })),
      });
    }

    // 3. Include any live hook/JSONL sessions not present in thread/list (e.g., fresh CLI sessions)
    for (const hook of codexHooks) {
      const bareHookId = stripCodexPrefix(hook.rawSessionId || hook.id);
      if (matchedHookIds.has(hook.id) || matchedHookIds.has(bareHookId) || (hook.rawSessionId && matchedHookIds.has(hook.rawSessionId))) continue;
      const approvals = approvalsFor(hook.id, hook.rawSessionId);
      const status = approvals.length > 0 ? "awaiting_approval" : (hook.badge || "idle");
      sessions.push({
        key: `codex:${bareHookId}`,
        sessionId: bareHookId,
        rawSessionId: bareHookId,
        clientId: CODEX_CLIENT_ID,
        clientName: "Codex",
        agentId: "codex",
        kind: hook.canFocus ? "cli" : "desktop",
        isBlankDraft: false,
        isCurrentVisible: false,
        inSidebar: false,
        title: hook.displayTitle || hook.sessionTitle || projectNameFromPath(hook.cwd) || hook.id,
        cwd: hook.cwd || "",
        projectName: projectNameFromPath(hook.cwd),
        status,
        badge: hook.badge || "idle",
        lastEvent: hook.lastEvent || "",
        updatedAt: Number(hook.lastEventAt || hook.updatedAt || 0),
        canFocus: Boolean(hook.canFocus || desktopRunning),
        canDelegate: Boolean(desktopRunning),
        source: "hook",
        pendingApprovals: approvals.map((p) => ({ toolName: p.toolName || "", summary: p.summary || p.command || "" })),
      });
    }

    const hasRunningTask = sessions.some((s) => s.status === "running");
    const hasPendingApproval = sessions.some((s) => s.status === "awaiting_approval");
    const clientStatus = !installed
      ? "not_installed"
      : !desktopRunning
        ? (hasRunningTask ? "running_task" : "offline")
        : hasPendingApproval
          ? "awaiting_approval"
          : hasRunningTask
            ? "running_task"
            : "online";

    const mergedProjects = [];
    const seenProj = new Set();
    for (const name of desktop?.sidebarProjects || []) {
      const low = name.toLowerCase();
      if (seenProj.has(low)) continue;
      seenProj.add(low);
      const known = projectByName.get(low);
      mergedProjects.push({ name, cwd: known?.cwd || "" });
    }
    for (const p of localProjects) {
      const low = (p.name || "").toLowerCase();
      if (!low || mergedProjects.some(existing => existing.cwd && existing.cwd === p.cwd)) continue;
      mergedProjects.push({ name: p.name, cwd: p.cwd });
    }

    return {
      client: {
        id: CODEX_CLIENT_ID,
        name: "Codex",
        bundleId: CODEX_BUNDLE_ID,
        appPath,
        installed,
        running: desktopRunning,
        pid: desktop?.pid || null,
        status: clientStatus,
        accessStatus: desktop?.accessStatus || null,
        hasComposer: Boolean(desktop?.hasComposer),
        isBlankDraft: Boolean(desktop?.isBlankDraft),
        activeSessionTitle: desktop?.activeConversationTitle || "",
        activeProjectName: desktop?.activeProjectName || "",
        projects: mergedProjects,
        sessionCount: sessions.length,
      },
      sessions,
    };
  }

  async function launchClient() {
    return platformAdapter.launchApp({ bundleId: CODEX_BUNDLE_ID, appPath: resolveAppPath() });
  }

  async function focusSession(session) {
    if (!session) return launchClient();
    if (session.kind === "cli" && session.sessionId && typeof focusHookSessionFn === "function") {
      try {
        const res = await focusHookSessionFn(session.sessionId, { source: "agent-registry" });
        if (res && res.status === "ok") return res;
      } catch {}
    }
    if (session.kind === "desktop" && CODEX_THREAD_ID_RE.test(session.rawSessionId)) {
      const opened = await platformAdapter.openUrl(`codex://threads/${session.rawSessionId}`);
      return { ...opened, evidence: "desktop-deep-link-requested" };
    }
    return platformAdapter.focusDesktopSession({
      bundleId: CODEX_BUNDLE_ID, clientType: "codex",
      targetTitle: session.title, isBlankDraft: Boolean(session.isBlankDraft),
    });
  }

  async function openProject(cwd) {
    const binary = findCodexBinary();
    if (!resolveAppPath() || !binary) throw new Error("Codex desktop launcher unavailable.");
    await executeFile(binary, ["app", cwd], { timeout: 10000 });
    const realPath = value => { try { return fs.realpathSync(value); } catch { return null; } };
    const registered = (await getLocalProjects(true)).find(project => realPath(project.cwd) === cwd);
    return { status: "ok", cwd, project: registered?.name || null,
      evidence: registered ? "registered-project-and-open-request" : "desktop-open-requested" };
  }

  async function listModels(session) {
    const { status, result } = await queryMetadataFn("model/list", { limit: 100, includeHidden: false });
    const models = (result?.data || []).filter(m => !m.hidden).map(m => ({
      id: m.model, name: m.displayName, available: true, isDefault: m.isDefault,
      defaultEffort: m.defaultReasoningEffort,
      efforts: (m.supportedReasoningEfforts || []).map(e => e.reasoningEffort),
    }));
    let selection = null;
    if (session?.rawSessionId && CODEX_THREAD_ID_RE.test(session.rawSessionId)) {
      const info = await readThreadInfoFn(session.rawSessionId);
      if (info && info.isDesktop && info.model) {
        const matched = models.find(m => [m.id, m.name].some(v => comparable(v) === comparable(info.model)));
        selection = {
          model: matched?.name || info.model,
          modelId: matched?.id || info.model,
          effort: info.effort || "",
          source: "app-server-thread-read",
        };
      }
    } else {
      selection = (await platformAdapter.inspectModels?.(CODEX_BUNDLE_ID, "codex", false, {
        knownModels: models.map(m => m.name),
      }))?.current || null;
    }

    return {
      status,
      current: selection || null,
      source: "app-server-model-list",
      willActivateDuringPrepare: false,
      models,
    };
  }

  async function willRequireForeground({ session, selection, createNewSession = false, catalog = null } = {}) {
    if (createNewSession || session?.isBlankDraft) return true;
    const hasThreadUuid = Boolean(session?.rawSessionId && CODEX_THREAD_ID_RE.test(session.rawSessionId));
    const canQueue = session?.kind === "desktop" && hasThreadUuid && (session.source?.startsWith("app-server") || session.source === "hook");
    if (!canQueue || !findQueueBinary()) return true;
    const explicit = Boolean(selection?.model || selection?.effort);
    try {
      const info = await readThreadInfoFn(session.rawSessionId);
      if (!matchesNativeSession(info, session)) return true;
      if (!explicit) return false;
      if (!info.model) return true;
      const modelCatalog = catalog || await listModels(session);
      const matched = (modelCatalog?.models || []).find(m => [m.id, m.name].some(v => comparable(v) === comparable(info.model)));
      const savedSelection = { model: matched?.name || info.model, effort: info.effort || "" };
      const wanted = { model: selection.model || "", effort: normalizeEffort(selection.effort) };
      if (selection.model) {
        const wantedChoice = (modelCatalog?.models || []).find(m => [m.id, m.name].some(v => comparable(v) === comparable(selection.model)));
        if (wantedChoice) wanted.model = wantedChoice.name;
      }
      if (!matchesModel(wanted, savedSelection)) return true;
      if (!session.isCurrentVisible) return false;
      const live = await platformAdapter.inspectDesktopApp({ bundleId: CODEX_BUNDLE_ID, clientType: "codex" });
      return live?.activeSessionId !== session.rawSessionId || !matchesModel(wanted, live.currentModel);
    } catch {
      return true;
    }
  }

  function matchesNativeSession(info, session) {
    return info?.isDesktop && info.id === session.rawSessionId
      && (!session.cwd || sameProject(info.cwd, session.cwd));
  }

  async function deliverMessage({ session, message, selection, verifyOnly = false, restoreApp, createNewSession = false, projectCwd = "", wakeCodex = false, allowForeground = false, onStage, signal }) {
    const hasThreadUuid = !createNewSession && Boolean(session?.rawSessionId && CODEX_THREAD_ID_RE.test(session.rawSessionId));
    const canQueue = !createNewSession && session?.kind === "desktop" && hasThreadUuid && (session.source?.startsWith("app-server") || session.source === "hook");
    const explicit = Boolean(selection?.model || selection?.effort);
    let catalogModels = [];
    let modelChoice;
    let effort = "";
    let threadInfo = null;

    if (explicit) {
      effort = normalizeEffort(selection.effort);
      if (selection.effort && !effort) return { status: "error", deliveryStatus: "model_not_verified", error: "Unsupported reasoning effort label." };
      const catalog = await listModels(hasThreadUuid ? session : null);
      catalogModels = Array.isArray(catalog?.models) ? catalog.models : [];
      if (selection.model) {
        modelChoice = catalogModels.find(m => [m.id, m.name].some(value => comparable(value) === comparable(selection.model)));
        if (!modelChoice || (effort && !modelChoice.efforts.includes(effort))) {
          return {
            status: "error",
            deliveryStatus: "model_unavailable",
            availableModels: catalogModels.map(m => ({ id: m.id, name: m.name, efforts: m.efforts })),
            error: "The official Codex catalog did not advertise this model and effort.",
          };
        }
      } else if (effort) {
        const currentModelName = catalog?.current?.model || session?.currentModel?.model || "";
        if (currentModelName) {
          modelChoice = catalogModels.find(m => [m.id, m.name].some(value => comparable(value) === comparable(currentModelName)));
          if (modelChoice && !modelChoice.efforts.includes(effort)) {
            return {
              status: "error",
              deliveryStatus: "model_unavailable",
              availableModels: catalogModels.map(m => ({ id: m.id, name: m.name, efforts: m.efforts })),
              error: `Model ${modelChoice.name} does not advertise reasoning effort "${effort}".`,
            };
          }
        }
      }
    }
    if (verifyOnly && !explicit) return { status: "error", error: "Specify a model or effort to verify." };

    if (hasThreadUuid && !session?.isBlankDraft && (canQueue || explicit || !session?.desktopTitle)) {
      try { threadInfo = await readThreadInfoFn(session.rawSessionId); } catch {}
    }

    // Priority 1 (True background): `codex queue` works without stealing foreground focus
    // whenever no model/effort change is requested OR the thread's verified saved (and visible, if open)
    // model + effort ALREADY match the requested selection.
    if (canQueue && !verifyOnly && matchesNativeSession(threadInfo, session)) {
      let alreadyMatches = !explicit;
      if (explicit && threadInfo?.isDesktop && threadInfo.model) {
        const savedMatched = catalogModels.find(m => [m.id, m.name].some(v => comparable(v) === comparable(threadInfo.model)));
        const savedSelection = {
          model: savedMatched?.name || threadInfo.model,
          effort: threadInfo.effort || "",
        };
        const wantedNorm = { model: modelChoice?.name || selection.model || "", effort };
        if (matchesModel(wantedNorm, savedSelection)) {
          if (session.isCurrentVisible) {
            const liveSnap = await platformAdapter.inspectDesktopApp({ bundleId: CODEX_BUNDLE_ID, clientType: "codex" });
            alreadyMatches = Boolean(liveSnap?.activeSessionId === session.rawSessionId
              && liveSnap.currentModel && matchesModel(wantedNorm, liveSnap.currentModel));
          } else {
            alreadyMatches = true;
          }
        }
      }
      const queueBinary = alreadyMatches && findQueueBinary();
      if (queueBinary) {
        if (typeof onStage === "function") onStage({ stage: "locating" });
        const resume = wakeCodex && sharedDaemonAvailable();
        let result;
        try {
          signal?.throwIfAborted();
          result = await executeFile(queueBinary, ["queue", `--thread=${session.rawSessionId}`, `--message=${message}`, ...(resume ? ["--resume"] : [])],
            { timeout: 8000, ...(signal ? { signal } : {}) });
        } catch {
          return { status: "error", deliveryStatus: "queue_unconfirmed", error: "Codex queue acknowledgement unavailable. Inspect the thread before retrying." };
        }
        const resumeWarning = /\b(warn(?:ing)?|fail(?:ed|ure)?|could not|unable)\b/i.test(result?.stderr || "");
        const wake = resume && !resumeWarning ? "daemon_resume_requested"
          : !session.isCurrentVisible || resumeWarning ? "manual_wake_required" : "queue_only";
        return {
          status: "ok", deliveryStatus: "delivered", deliveryMode: "background", foregroundSwitchCount: 0,
          transport: "codex-queue", wake,
          ...(explicit && threadInfo?.model ? { selectedModel: { model: modelChoice?.name || threadInfo.model, effort: threadInfo.effort || effort } } : {}),
        };
      }
    }

    if (!allowForeground) return foregroundRequired();
    if (typeof onStage === "function") onStage({ stage: "locating" });
    let targetId;
    let targetTitle = createNewSession ? "" : (threadInfo?.name || threadInfo?.title || session?.desktopTitle || session?.title || "");
    let expectedSnippet = "";
    if (!createNewSession && !session?.isBlankDraft && hasThreadUuid && (explicit || !session?.inSidebar)) {
      targetId = session.rawSessionId;
      if (targetTitle) {
        const result = await queryThreadsFn({ limit: 40, searchTerm: targetTitle });
        const matches = (result?.threads || []).filter(t => t.kind === "desktop" && comparable(t.title) === comparable(targetTitle));
        if (matches.length > 1 || (matches.length === 1 && matches[0].id !== targetId)) {
          try {
            const turns = await readTurnsFn(targetId, 2);
            const rawSnippet = turns?.map(t => (t.prompt || t.answer || "").replace(/\s+/g, " ").trim()).find(s => s.length >= 6) || "";
            expectedSnippet = rawSnippet.slice(0, 72);
          } catch {}
          if (!expectedSnippet) {
            return { status: "error", deliveryStatus: "session_mismatch", error: "Multiple Codex threads share this title and no unique transcript snippet could be verified." };
          }
        }
      }
    }
    if (explicit && typeof onStage === "function") onStage({ stage: "switching_model" });

    return platformAdapter.deliverDesktopMessage({
      signal,
      bundleId: CODEX_BUNDLE_ID,
      clientType: "codex",
      expectedProject: session?.projectName,
      projectCwd: projectCwd || session?.cwd || "",
      createNewSession: Boolean(createNewSession),
      expectedSnippet,
      knownModels: catalogModels.map(m => m.name),
      selection: explicit ? { model: modelChoice?.name || "", effort, efforts: modelChoice?.efforts } : undefined,
      targetId,
      allowTitleMatch: Boolean(targetId),
      verifyOnly,
      restoreApp,
      targetTitle: (createNewSession || session?.isBlankDraft) ? "" : targetTitle,
      isBlankDraft: Boolean(createNewSession || session?.isBlankDraft),
      message,
    });
  }

  async function verifyReadyAfterRun(session) {
    if (!session?.isCurrentVisible || !CODEX_THREAD_ID_RE.test(session.rawSessionId || "")) return false;
    try {
      const [turns, desktop] = await Promise.all([
        readTurnsFn(session.rawSessionId, 1, { observeExecution: true }),
        platformAdapter.inspectDesktopApp({ bundleId: CODEX_BUNDLE_ID, clientType: "codex" }),
      ]);
      const turn = turns?.[0];
      const title = String(session.desktopTitle || session.title || "").trim();
      return Boolean(turn?.turnId && ["completed", "interrupted", "failed", "quota_exhausted"].includes(turn.status)
        && title && desktop?.activeConversationTitle?.trim() === title && desktop.hasComposer && desktop.isGenerating === false);
    } catch { return false; }
  }

  async function focusExactSession(session) {
    const info = await readThreadInfoFn(session.rawSessionId);
    if (!info?.isDesktop || !sameProject(info.cwd, session.cwd)) return { status: "error" };
    const opened = await platformAdapter.openUrl(`codex://threads/${session.rawSessionId}`);
    if (opened?.status !== "ok") return { status: "error" };
    const live = await platformAdapter.inspectDesktopApp({ bundleId: CODEX_BUNDLE_ID, clientType: "codex" }).catch(() => null);
    return { status: "ok", verified: live?.activeSessionId === session.rawSessionId };
  }

  return {
    id: CODEX_CLIENT_ID,
    name: "Codex",
    bundleId: CODEX_BUNDLE_ID,
    quotaPoolForModel: model => codexPool(model) || "codex",
    searchThreads,
    listModels,
    canControlRunningTurn: hasSharedCodexDaemon,
    controlRunningTurn: controlCodexTurn,
    verifyReadyAfterRun,
    willRequireForeground,
    openProject,
    discover,
    launchClient,
    focusSession,
    focusExactSession,
    deliverMessage,
  };
}

module.exports = {
  CODEX_CLIENT_ID,
  CODEX_BUNDLE_ID,
  CODEX_APP_PATHS,
  hasSharedCodexDaemon,
  controlCodexTurn,
  queryCodexMetadata,
  queryCodexProjects,
  readCodexThreadInfo,
  readCodexTurns,
  queryCodexAppServerThreads,
  readCodexLocalProjects,
  createCodexAdapter,
};
