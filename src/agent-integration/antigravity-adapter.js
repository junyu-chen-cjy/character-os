"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { fileURLToPath, pathToFileURL } = require("node:url");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { CODEX_THREAD_ID_RE } = require("../codex-thread-id");
const { atomicWriteJson } = require("../quota-credential-store");
const { comparable, normalizeEffort } = require("./model-selection");
const { foregroundRequired } = require("./execution-preference");
const { findAntigravityBinary } = require("../antigravity-cli-quota");
const { readAntigravityCliTurns } = require("./antigravity-turns");

const ANTIGRAVITY_CLIENT_ID = "antigravity";
// Standalone Antigravity desktop app — NEVER Google Gemini App (com.google.GeminiMacOS).
const ANTIGRAVITY_BUNDLE_ID = "com.google.antigravity";
const ANTIGRAVITY_APP_PATHS = Object.freeze([
  "/Applications/Antigravity.app",
  path.join(os.homedir(), "Applications/Antigravity.app"),
]);
const MODEL_CACHE_TTL_MS = 6 * 60 * 60_000;

// A CLI project can authorize plan-mode review of an existing local conversation.
// Never treat a Desktop conversation or a subagent as a resumable CLI target.
function readCliReviewSessions(project, homeDir = os.homedir()) {
  if (!path.isAbsolute(project || "")) return [];
  const file = path.join(homeDir, ".gemini", "antigravity-cli", "conversation_summaries.db");
  if (!fs.existsSync(file) || (fs.existsSync(file + "-wal") && !fs.existsSync(file + "-shm"))) return [];
  const uri = pathToFileURL(file);
  if (!fs.existsSync(file + "-wal")) uri.searchParams.set("immutable", "1");
  let db;
  try {
    const cwd = fs.realpathSync(project);
    if (cwd !== project || cwd === path.parse(cwd).root || !fs.statSync(cwd).isDirectory()) return [];
    const { DatabaseSync } = require("node:sqlite");
    db = new DatabaseSync(uri, { readOnly: true, timeout: 0 });
    const rows = db.prepare(`SELECT conversation_id, not_fully_idle, status, last_modified_time FROM conversation_summaries
      WHERE app_data_dir = 'antigravity-cli' AND project_id = 'default-cli-project' AND nesting_depth = 0 AND killed = 0
        AND coalesce(parent_conversation_id, '') = '' AND workspace_uris = ?
      ORDER BY last_modified_time DESC LIMIT 4`).all(JSON.stringify([pathToFileURL(cwd).href]));
    return rows.filter(row => CODEX_THREAD_ID_RE.test(row.conversation_id)).map(row => ({
      id: row.conversation_id, cwd, idle: !row.not_fully_idle && row.status === "CASCADE_RUN_STATUS_IDLE",
      updatedAt: Date.parse(row.last_modified_time) || 0,
    }));
  } catch { return []; }
  finally { db?.close(); }
}

// Standalone desktop metadata only. Never accept the CLI index, a remote
// workspace, a subagent, or a project label as proof of directory ownership.
function desktopSessions(project, homeDir = os.homedir()) {
  if (!path.isAbsolute(project || "")) return [];
  let db;
  try {
    if (fs.realpathSync(project) !== project || project === path.parse(project).root) return [];
    const file = path.join(homeDir, ".gemini", "antigravity", "conversation_summaries.db");
    if (!fs.existsSync(file) || (fs.existsSync(file + "-wal") && !fs.existsSync(file + "-shm"))) return [];
    const uri = pathToFileURL(file);
    if (!fs.existsSync(file + "-wal")) uri.searchParams.set("immutable", "1");
    db = new (require("node:sqlite").DatabaseSync)(uri, { readOnly: true, timeout: 0 });
    return db.prepare(`SELECT conversation_id, project_id, not_fully_idle, status, last_modified_time
      FROM conversation_summaries WHERE workspace_uris = ? AND nesting_depth = 0 AND killed = 0
      AND coalesce(parent_conversation_id, '') = '' ORDER BY last_modified_time DESC LIMIT 100`)
      .all(JSON.stringify([pathToFileURL(project).href]))
      .filter(r => CODEX_THREAD_ID_RE.test(r.conversation_id) && CODEX_THREAD_ID_RE.test(r.project_id))
      .map(r => ({ id: r.conversation_id, projectId: r.project_id, cwd: project,
        idle: r.not_fully_idle === 0 && r.status === "CASCADE_RUN_STATUS_IDLE", updatedAt: Date.parse(r.last_modified_time) || 0 }));
  } catch { return []; }
  finally { db?.close(); }
}

function readAntigravityWorkspaces(ids, homeDir = os.homedir()) {
  const result = new Map();
  const dbPath = path.join(homeDir, ".gemini", "antigravity", "conversation_summaries.db");
  const knownIds = [...new Set(ids)].filter(id => CODEX_THREAD_ID_RE.test(id || "")).slice(0, 60);
  if (!knownIds.length || !fs.existsSync(dbPath)) return result;
  const wal = fs.existsSync(dbPath + "-wal");
  if (wal && !fs.existsSync(dbPath + "-shm")) return result;
  const uri = pathToFileURL(dbPath);
  if (!wal) uri.searchParams.set("immutable", "1");
  let db;
  try {
    const { DatabaseSync } = require("node:sqlite");
    db = new DatabaseSync(uri, { readOnly: true, timeout: 0 });
    const find = db.prepare("SELECT workspace_uris, project_id FROM conversation_summaries WHERE conversation_id = ? AND length(workspace_uris) <= 8192");
    for (const id of knownIds) {
      const row = find.get(id);
      if (!row) continue;
      try {
        const uris = JSON.parse(row.workspace_uris);
        if (!Array.isArray(uris) || uris.length !== 1) continue;
        const cwd = fs.realpathSync(fileURLToPath(uris[0]));
        if (!fs.statSync(cwd).isDirectory() || cwd === path.parse(cwd).root) continue;
        result.set(id, { cwd, projectId: row.project_id });
      } catch { /* Missing, ambiguous, remote and malformed workspace entries stay unknown. */ }
    }
  } catch { /* A locked or incompatible native index cannot establish a workspace. */ }
  finally { db?.close(); }
  return result;
}

const { antigravityPool: inferQuotaGroup } = require("../telemetry/quota-observations");

function normalizeObservedChoices(choices = []) {
  const seen = new Set();
  const out = [];
  for (const c of choices) {
    const name = String(c?.model || c?.name || "").trim();
    if (!name) continue;
    const key = comparable(name);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      id: name,
      name,
      available: c.available !== false,
      ...(c.unavailableReason ? { unavailableReason: c.unavailableReason } : {}),
      efforts: Array.isArray(c.efforts) && c.efforts.length ? c.efforts : (c.effort ? [c.effort] : []),
      quotaGroup: inferQuotaGroup(name),
    });
  }
  return out;
}

function projectNameFromPath(cwd) {
  if (typeof cwd !== "string" || !cwd.trim()) return "";
  return path.basename(cwd.replace(/[\\/]+$/, "")) || cwd;
}

// Read-only scan of ~/.gemini/antigravity/conversations/*.db mtime for resumable metadata.
// Does NOT open locked SQLite databases or probe undocumented local servers.
function readAntigravityLocalConversationIds(homeDir = os.homedir(), limit = 12) {
  const dir = path.join(homeDir, ".gemini", "antigravity", "conversations");
  const out = [];
  try {
    if (!fs.existsSync(dir)) return out;
    for (const name of fs.readdirSync(dir)) {
      if (!name.endsWith(".db")) continue;
      const id = name.slice(0, -3);
      if (!id) continue;
      try {
        const stat = fs.statSync(path.join(dir, name));
        out.push({ id, updatedAt: stat.mtimeMs });
      } catch {}
    }
    out.sort((a, b) => b.updatedAt - a.updatedAt);
  } catch {}
  return out.slice(0, limit);
}

function createAntigravityAdapter({
  platformAdapter,
  readLocalConversationsFn = readAntigravityLocalConversationIds,
  readWorkspaces = readAntigravityWorkspaces,
  desktopIndex = desktopSessions,
  readCliSessions = readCliReviewSessions,
  readCliTurns = readAntigravityCliTurns,
  runCli = promisify(execFile),
  findCliBinary = findAntigravityBinary,
  focusHookSessionFn = null,
  modelCachePath = null,
  now = Date.now,
} = {}) {
  let memoryModelCache = null;

  function loadModelCache() {
    if (memoryModelCache) return memoryModelCache;
    if (!modelCachePath) return null;
    try {
      const raw = JSON.parse(fs.readFileSync(modelCachePath, "utf8"));
      if (raw && Array.isArray(raw.models) && Number.isFinite(raw.observedAt)) {
        memoryModelCache = raw;
        return raw;
      }
    } catch {}
    return null;
  }

  function saveModelCache(choices) {
    const models = normalizeObservedChoices(choices);
    if (!models.length) return;
    const payload = { observedAt: now(), models };
    memoryModelCache = payload;
    if (modelCachePath) {
      try { atomicWriteJson(modelCachePath, payload); } catch {}
    }
  }
  function resolveAppPath() {
    return platformAdapter.findInstalledAppPath(ANTIGRAVITY_APP_PATHS);
  }

  async function discover({ hookSessions = [], pendingApprovals = [], project } = {}) {
    const appPath = resolveAppPath();
    const installed = Boolean(appPath);
    const desktop = await platformAdapter.inspectDesktopApp({
      bundleId: ANTIGRAVITY_BUNDLE_ID,
      clientType: "antigravity",
    });

    const agyHooks = (hookSessions || []).filter(
      (s) => s && !s.headless && (s.agentId === "antigravity-cli" || s.agentId === "antigravity")
    );
    const approvalsFor = (sessionId, rawId) => (pendingApprovals || []).filter(
      (p) => p && (p.sessionId === sessionId || (rawId && p.sessionId === rawId))
    );

    const desktopRunning = Boolean(desktop?.running);
    const sessions = [];
    const matchedHookIds = new Set();

    const findMatchingHook = (title, projectName, id) => {
      if (id) return agyHooks.find(h => [h.rawSessionId, h.id?.replace(/^antigravity:/, "")].includes(id));
      const tLow = String(title || "").toLowerCase();
      const pLow = String(projectName || "").toLowerCase();
      const matches = agyHooks.filter(h => !matchedHookIds.has(h.id)
        && tLow && String(h.displayTitle || h.sessionTitle || "").toLowerCase() === tLow
        && (!pLow || !h.cwd || projectNameFromPath(h.cwd).toLowerCase() === pLow));
      return matches.length === 1 ? matches[0] : null;
    };

    // 1. Blank new conversation in standalone Antigravity App
    if (desktopRunning && desktop.isBlankDraft) {
      sessions.push({
        key: "antigravity:active-draft",
        sessionId: null,
        rawSessionId: null,
        clientId: ANTIGRAVITY_CLIENT_ID,
        clientName: "Antigravity",
        agentId: "antigravity-cli",
        kind: "desktop",
        isBlankDraft: true,
        isCurrentVisible: true,
        currentModel: desktop.currentModel || null,
        title: "",
        cwd: "",
        projectName: desktop.activeProjectName || "",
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

    // 2. Discoverable conversations inside running standalone Antigravity App
    const desktopConvs = [];
    const seenTitles = new Set();
    if (desktopRunning && desktop.activeConversationTitle && !desktop.isBlankDraft) {
      seenTitles.add(desktop.activeConversationTitle.toLowerCase());
      desktopConvs.push({
        title: desktop.activeConversationTitle,
        id: desktop.activeSessionId,
        projectId: desktop.activeProjectId,
        projectName: desktop.activeProjectName || "",
        isCurrentVisible: true,
      });
    }
    for (const s of desktop?.sidebarSessions || []) {
      const low = s.title.toLowerCase();
      if (s.id ? desktopConvs.some(c => c.id === s.id) : seenTitles.has(low)) continue;
      seenTitles.add(low);
      desktopConvs.push({
        title: s.title, id: s.id,
        projectId: s.projectId,
        projectName: s.projectName || "",
        isCurrentVisible: false,
      });
    }

    const indexed = desktopIndex(project);
    const workspaces = readWorkspaces(desktopConvs.map(conv => conv.id));
    for (const conv of desktopConvs) {
      const hook = findMatchingHook(conv.title, conv.projectName, conv.id);
      const record = indexed.find(r => r.id === conv.id && (!conv.projectId || conv.projectId === r.projectId));
      const workspace = workspaces.get(conv.id);
      const workspaceCwd = workspace && (!conv.projectId || workspace.projectId === conv.projectId) ? workspace.cwd : "";
      if (hook) matchedHookIds.add(hook.id);
      const approvals = hook ? approvalsFor(hook.id, hook.rawSessionId) : [];

      let status = "idle";
      if (approvals.length > 0) status = "awaiting_approval";
      else if ((record && !record.idle) || hook?.badge === "running" || (conv.isCurrentVisible && desktop?.isGenerating)) status = "running";
      else if (hook?.badge === "done") status = "done";
      else if (hook?.badge === "interrupted") status = "interrupted";

      sessions.push({
        key: conv.id ? `antigravity:${conv.id}` : hook?.id ? `antigravity:${hook.id}` : `antigravity:ui:${conv.title}`,
        sessionId: conv.id || hook?.id || null,
        rawSessionId: conv.id || hook?.rawSessionId || null,
        clientId: ANTIGRAVITY_CLIENT_ID,
        clientName: "Antigravity",
        agentId: "antigravity-cli",
        kind: "desktop",
        isBlankDraft: false,
        isCurrentVisible: conv.isCurrentVisible,
        currentModel: conv.isCurrentVisible ? desktop.currentModel || null : null,
        inSidebar: true,
        axSessionId: conv.id || null,
        ...(record && workspaceCwd === record.cwd ? { nativeProjectId: record.projectId } : {}),
        title: conv.title,
        cwd: hook?.cwd || workspaceCwd,
        projectName: conv.projectName || projectNameFromPath(hook?.cwd || workspaceCwd),
        status,
        badge: hook?.badge || "idle",
        lastEvent: hook?.lastEvent || "",
        updatedAt: Number(hook?.lastEventAt || hook?.updatedAt || now()),
        canFocus: true,
        canDelegate: Boolean(desktop.hasComposer || conv.isCurrentVisible),
        source: hook ? "desktop-ax+hook" : "desktop-ax",
        pendingApprovals: approvals.map((p) => ({ toolName: p.toolName || "", summary: p.summary || p.command || "" })),
      });
    }

    // 3. Remaining hook-reported sessions (CLI or sessions whose title isn't currently visible in sidebar)
    for (const hook of agyHooks) {
      if (matchedHookIds.has(hook.id)) continue;
      const approvals = approvalsFor(hook.id, hook.rawSessionId);
      const status = approvals.length > 0 ? "awaiting_approval" : (hook.badge || "idle");
      const isCli = Boolean(hook.canFocus);
      sessions.push({
        key: `antigravity:${hook.id}`,
        sessionId: hook.id,
        rawSessionId: hook.rawSessionId || hook.id,
        clientId: ANTIGRAVITY_CLIENT_ID,
        clientName: "Antigravity",
        agentId: "antigravity-cli",
        kind: isCli ? "cli" : "desktop",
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
        canDelegate: false,
        source: "hook",
        pendingApprovals: approvals.map((p) => ({ toolName: p.toolName || "", summary: p.summary || p.command || "" })),
      });
    }

    const localConvFiles = readLocalConversationsFn();
    const cliSessions = await Promise.all(readCliSessions(project).map(async row => {
      const turns = await readCliTurns(row.id, 1).catch(() => []);
      const model = turns[0]?.model;
      if (!model || !inferQuotaGroup(model)) return null;
      return { key: `antigravity:cli:${row.id}`, sessionId: row.id, rawSessionId: row.id, clientId: ANTIGRAVITY_CLIENT_ID,
        clientName: "Antigravity CLI", agentId: "antigravity-cli", kind: "cli", projectReviewOnly: true,
        isBlankDraft: false,
        title: `Antigravity CLI · ${row.id.slice(0, 8)}`, cwd: row.cwd, projectName: projectNameFromPath(row.cwd),
        status: row.idle ? "idle" : "running", updatedAt: row.updatedAt, canDelegate: true,
        currentModel: { model }, source: "antigravity-cli-index" };
    }));
    sessions.push(...cliSessions.filter(Boolean));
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

    const projects = [];
    const seenProj = new Set();
    for (const name of desktop?.sidebarProjects || []) {
      const low = name.toLowerCase();
      if (seenProj.has(low)) continue;
      seenProj.add(low);
      const hookMatch = sessions.find((s) => s.projectName.toLowerCase() === low && s.cwd);
      const links = desktop?.projectLinks?.filter(p => p.name === name);
      const match = links?.length === 1 && indexed.find(r => r.projectId === links[0].id);
      projects.push({ name, cwd: match?.cwd || hookMatch?.cwd || "", ...(match ? { nativeProjectId: match.projectId } : {}) });
    }
    for (const s of sessions) {
      const low = (s.projectName || "").toLowerCase();
      if (!low || seenProj.has(low)) continue;
      seenProj.add(low);
      projects.push({ name: s.projectName, cwd: s.cwd || "" });
    }

    return {
      client: {
        id: ANTIGRAVITY_CLIENT_ID,
        name: "Antigravity",
        bundleId: ANTIGRAVITY_BUNDLE_ID,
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
        projects,
        sessionCount: sessions.length,
        localConversationCount: localConvFiles.length,
      },
      sessions,
    };
  }

  async function launchClient() {
    // Always launches standalone /Applications/Antigravity.app, NEVER Google Gemini App!
    return platformAdapter.launchApp({ bundleId: ANTIGRAVITY_BUNDLE_ID, appPath: resolveAppPath() });
  }

  async function focusSession(session) {
    if (!session) return launchClient();
    if (session.kind === "cli" && session.sessionId && typeof focusHookSessionFn === "function") {
      try {
        const res = await focusHookSessionFn(session.sessionId, { source: "agent-registry" });
        if (res && res.status === "ok") return res;
      } catch {}
    }
    const axRes = await platformAdapter.focusDesktopSession({
      bundleId: ANTIGRAVITY_BUNDLE_ID,
      clientType: "antigravity",
      targetId: session?.axSessionId,
      targetTitle: session.isBlankDraft ? "" : session.title,
      isBlankDraft: Boolean(session.isBlankDraft),
    });
    return axRes;
  }

  async function canReviewInBackground(session, selection) {
    if (!session?.projectReviewOnly || session.kind !== "cli" || session.source !== "antigravity-cli-index"
        || !CODEX_THREAD_ID_RE.test(session.rawSessionId || "") || !fs.existsSync(findCliBinary())
        || !readCliSessions(session.cwd).some(row => row.id === session.rawSessionId && row.idle)) return false;
    const [turn] = await readCliTurns(session.rawSessionId, 1).catch(() => []);
    return Boolean(turn?.model && selection?.model === turn.model && !selection.effort && inferQuotaGroup(turn.model));
  }

  async function deliverMessage({ session, message, selection, restoreApp, createNewSession = false, projectCwd = "", allowForeground = false, onStage, signal, projectReview }) {
    if (session?.projectReviewOnly) {
      if (!projectReview || createNewSession || session.cwd !== projectCwd || !await canReviewInBackground(session, selection)) {
        return foregroundRequired();
      }
      try {
        signal?.throwIfAborted();
        const { stdout } = await runCli(findCliBinary(), ["--conversation", session.rawSessionId, "--model", selection.model,
          "--mode", "plan", "--sandbox", "--output-format", "json", "--print-timeout", "60s", "--print=" + message],
        { cwd: session.cwd, timeout: 64_000, maxBuffer: 256 * 1024, signal });
        const reply = JSON.parse(stdout);
        if (reply.conversation_id === session.rawSessionId && reply.status === "SUCCESS" && typeof reply.response === "string") {
          return { status: "ok", deliveryStatus: "delivered", deliveryMode: "background", foregroundSwitchCount: 0,
            transport: "antigravity-cli-review", selectedModel: { model: selection.model } };
        }
      } catch { /* A process timeout or invalid response cannot authorize replay. */ }
      return { status: "error", deliveryStatus: "submit_not_verified", error: "Antigravity CLI review acknowledgement unavailable." };
    }
    if (!allowForeground) return foregroundRequired();
    if (selection?.effort && !normalizeEffort(selection.effort)) {
      return { status: "error", deliveryStatus: "model_not_verified", error: "Unsupported reasoning effort label." };
    }
    if (typeof onStage === "function") onStage({ stage: "locating" });
    if ((selection?.model || selection?.effort) && typeof onStage === "function") {
      onStage({ stage: "switching_model" });
    }
    const outcome = await platformAdapter.deliverDesktopMessage({
      signal,
      bundleId: ANTIGRAVITY_BUNDLE_ID,
      clientType: "antigravity",
      targetId: createNewSession ? undefined : session?.axSessionId,
      targetTitle: (createNewSession || session?.isBlankDraft) ? "" : (session?.title || ""),
      isBlankDraft: Boolean(createNewSession || session?.isBlankDraft),
      createNewSession: Boolean(createNewSession),
      projectCwd,
      expectedProject: session?.projectName,
      expectedProjectId: session?.nativeProjectId,
      selection,
      restoreApp,
      message,
    });
    if (Array.isArray(outcome?.observedModels) && outcome.observedModels.length) {
      saveModelCache(outcome.observedModels);
    }
    return outcome;
  }

  return {
    id: ANTIGRAVITY_CLIENT_ID,
    name: "Antigravity",
    bundleId: ANTIGRAVITY_BUNDLE_ID,
    quotaPoolForModel: inferQuotaGroup,
    // Strictly background-only during Prepare: NEVER activates Antigravity or opens
    // its model menu before user confirmation. Reads live currentModel via background AX
    // and pairs it with real previously-observed available models (if cached).
    async listModels(session) {
      if (session?.projectReviewOnly && session.currentModel) {
        const model = session.currentModel.model;
        return { status: "ok", current: session.currentModel, source: "antigravity-cli-transcript",
          models: [{ id: model, name: model, efforts: [] }] };
      }
      const desktop = await platformAdapter.inspectDesktopApp({
        bundleId: ANTIGRAVITY_BUNDLE_ID,
        clientType: ANTIGRAVITY_CLIENT_ID,
      });
      const currentVisible = Boolean(desktop?.running && desktop.currentModel);
      const sessionMatchesVisible = !session
        || (session.axSessionId ? desktop?.activeSessionId === session.axSessionId
          : (session.isBlankDraft ? Boolean(desktop?.isBlankDraft) : Boolean(session.isCurrentVisible)));
      const current = (currentVisible && sessionMatchesVisible) ? desktop.currentModel : null;

      const cache = loadModelCache();
      const cacheFresh = Boolean(cache && (now() - cache.observedAt) < MODEL_CACHE_TTL_MS);
      const cachedAll = Array.isArray(cache?.models) ? cache.models : [];
      const availableModels = cachedAll.filter(m => m && m.available !== false);
      const unavailableModels = cachedAll.filter(m => m && m.available === false);

      return {
        status: desktop?.running ? "ok" : "unavailable",
        current,
        currentSource: current ? "live-background-ax" : null,
        source: "desktop-accessibility-background",
        catalogSource: cache ? "cached-live-observation" : "pending-execution-verification",
        catalogObservedAt: cache?.observedAt ? new Date(cache.observedAt).toISOString() : null,
        requiresExecutionVerification: !cacheFresh || availableModels.length === 0,
        willActivateDuringPrepare: false,
        models: availableModels,
        ...(unavailableModels.length ? { unavailableModels } : {}),
        note: availableModels.length
          ? "Background-only check (Antigravity was not activated). Cached models come from prior real menu observations and will be re-verified live during Execute after confirmation."
          : "Background-only check (Antigravity was not activated). Live model menu will be verified and switched in a single foreground transaction after user confirmation.",
      };
    },
    async willRequireForeground({ session, selection, projectReview } = {}) {
      return !(projectReview && await canReviewInBackground(session, selection));
    },
    discover,
    launchClient,
    focusSession,
    async focusExactSession(session) {
      if (!session.axSessionId || session.axSessionId !== session.rawSessionId) return { status: "error" };
      const result = await platformAdapter.focusDesktopSession({ bundleId: ANTIGRAVITY_BUNDLE_ID,
        clientType: ANTIGRAVITY_CLIENT_ID, targetId: session.axSessionId, targetTitle: session.title });
      return { status: result?.status || "error", verified: result?.status === "ok" };
    },
    deliverMessage,
  };
}

module.exports = {
  ANTIGRAVITY_CLIENT_ID,
  ANTIGRAVITY_BUNDLE_ID,
  ANTIGRAVITY_APP_PATHS,
  readAntigravityLocalConversationIds, desktopSessions,
  createAntigravityAdapter,
};
