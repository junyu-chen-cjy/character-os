"use strict";

const { sessionRef } = require("./agent-integration/agent-identity");

const path = require("node:path");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { buildUnifiedQuotaRows, buildSparkQuotaRow } = require("./quota-view-model");
const { exactTarget, digest, quoteReport } = require("./agent-integration/dispatch-authorization");
const { declaredOutputs, sameProject } = require("./agent-integration/task-deliverables");

const execFileAsync = promisify(execFile);
const handoffProperties = {
  client: { type: "string", enum: ["codex", "antigravity"] },
  session_key: { type: "string" },
  project: { type: "string" },
  create_new_session: { type: "boolean" },
  include_reply: { type: "boolean", description: "Share only the immediately preceding actual report when authorized." },
  include_checkpoint: { type: "boolean", description: "Share the same project's Git branch and commit only." },
  reply_contains: { type: "string", description: "Optional literal condition on the previous report." },
  model: { type: "string" },
  effort: { type: "string" },
  message: { type: "string" },
  output_paths: { type: "array", maxItems: 5, items: { type: "string" }, description: "Exact project-relative deliverable paths requested by the user." },
  access: { type: "string", enum: ["read_only", "write"], description: "Requested project access for task coordination. Native Agent approval remains separate." },
};
const handoffSchema = { type: "object", additionalProperties: false, required: ["client", "message"], properties: handoffProperties };

const CLIENT_CONFIG = Object.freeze({
  codex: {
    id: "codex",
    label: "Codex",
    agentIds: new Set(["codex"]),
    bundleId: "com.openai.codex",
    processNames: ["Codex", "ChatGPT"],
  },
  antigravity: {
    id: "antigravity",
    label: "Antigravity",
    agentIds: new Set(["antigravity-cli", "antigravity", "gemini-cli"]),
    bundleId: "com.google.antigravity",
    processNames: ["Antigravity"],
  },
});

const SERVICE_NAMES = Object.freeze({
  codex: "Codex Agent",
  "antigravity-gemini": "Antigravity · Gemini",
  "antigravity-claude-gpt": "Antigravity · Claude / GPT",
  "gemini-chat": "Gemini Chat",
});

function normalizeClientKey(raw) {
  const s = String(raw || "").trim().toLowerCase();
  if (!s) return "";
  if (s === "codex" || s.includes("codex") || s === "openai") return "codex";
  if (s === "antigravity" || s.includes("antigravity") || s.includes("agy") || s === "gemini") return "antigravity";
  return "";
}

function clientForAgentId(agentId) {
  const id = String(agentId || "").toLowerCase();
  if (CLIENT_CONFIG.codex.agentIds.has(id)) return "codex";
  if (CLIENT_CONFIG.antigravity.agentIds.has(id)) return "antigravity";
  return id || "unknown";
}

function projectNameFromCwd(cwd) {
  if (typeof cwd !== "string" || !cwd.trim()) return "";
  return path.basename(cwd.replace(/[\\/]+$/, "")) || cwd;
}

function mapLiveSession(session, pendingApprovals = []) {
  const approvalsForSession = pendingApprovals.filter(
    (p) => p && (p.sessionId === session.id || (session.rawSessionId && p.sessionId === session.rawSessionId))
  );
  const status = approvalsForSession.length > 0
    ? "awaiting_approval"
    : (session.badge || "idle");
  return {
    id: session.id,
    rawSessionId: session.rawSessionId || session.id,
    agentId: session.agentId || "",
    client: clientForAgentId(session.agentId),
    agentName: session.agentName || session.agentId || "",
    title: session.displayTitle || session.sessionTitle || projectNameFromCwd(session.cwd) || session.id,
    cwd: session.cwd || "",
    projectName: projectNameFromCwd(session.cwd),
    status,
    badge: session.badge || "idle",
    lastEvent: session.lastEvent || "",
    lastEventAt: Number(session.lastEventAt || session.updatedAt || 0) || null,
    canFocus: Boolean(session.canFocus),
    isLive: true,
    pendingApprovals: approvalsForSession.map((p) => ({
      toolName: p.toolName || "",
      summary: p.summary || p.command || "",
    })),
  };
}

function mapRecentSession(item) {
  return {
    id: item.historyKey || item.sessionId || "",
    rawSessionId: item.sessionId || "",
    agentId: item.agentId || "",
    client: clientForAgentId(item.agentId),
    agentName: item.agentName || item.agentId || "",
    title: item.title || projectNameFromCwd(item.cwd) || item.sessionId || "",
    cwd: item.cwd || "",
    projectName: projectNameFromCwd(item.cwd),
    status: "recent",
    badge: "recent",
    lastEvent: "",
    lastEventAt: Number(item.updatedAt || item.mtimeMs || 0) || null,
    canFocus: false,
    isLive: false,
    pendingApprovals: [],
  };
}

function formatSlotForAgent(slot) {
  if (!slot) return null;
  if (slot.kind === "disabled") {
    return {
      status: "disabled",
      note: "This window is currently disabled / not applicable.",
      windowMinutes: slot.windowMinutes || null,
    };
  }
  return {
    status: slot.expired ? "expired" : slot.stale ? "stale" : "ok",
    remainingPercent: slot.remaining,
    usedPercent: Math.round(slot.usedPercent),
    windowMinutes: slot.windowMinutes || null,
    resetAt: Number.isFinite(slot.resetAt) ? new Date(slot.resetAt).toISOString() : null,
    lastSeenAt: slot.lastSeenAt ? new Date(slot.lastSeenAt).toISOString() : null,
  };
}

// Controlled macOS Accessibility delivery into an already-open desktop app.
// Never spawns a fake CLI session and never sends Return unless an editable
// text field/area is verified focused inside the target application.
async function deliverMessageViaMacAccessibility({
  bundleId,
  processNames,
  message,
  execFileFn = execFileAsync,
  signal,
}) {
  // 1. Activate the target app cleanly via LaunchServices.
  await execFileFn("/usr/bin/open", ["-b", bundleId], { timeout: 5000, signal });

  // Wait briefly for window activation before inspecting focused element.
  const processListExpr = processNames.map((n) => `"${n.replace(/"/g, '\\"')}"`).join(", ");
  const script = [
    "on run argv",
    "  set msgText to item 1 of argv",
    "  set prevClip to missing value",
    "  try",
    "    set prevClip to the clipboard",
    "  end try",
    "  delay 0.35",
    '  tell application "System Events"',
    "    set targetProc to missing value",
    `    repeat with pname in {${processListExpr}}`,
    "      if exists process pname then",
    "        set targetProc to process pname",
    "        exit repeat",
    "      end if",
    "    end repeat",
    "    if targetProc is missing value then",
    '      return "APP_NOT_RUNNING"',
    "    end if",
    "    set frontmost of targetProc to true",
    "    delay 0.15",
    "    set focusedRole to \"\"",
    "    try",
    "      set focusedEl to value of attribute \"AXFocusedUIElement\" of targetProc",
    "      set focusedRole to value of attribute \"AXRole\" of focusedEl",
    "    end try",
    '    if focusedRole is not "AXTextArea" and focusedRole is not "AXTextField" and focusedRole is not "AXWebArea" then',
    "      set the clipboard to msgText",
    '      return "COMPOSER_NOT_FOCUSED:" & focusedRole',
    "    end if",
    "    set the clipboard to msgText",
    "    delay 0.08",
    '    keystroke "v" using command down',
    "    delay 0.12",
    "    key code 36",
    "  end tell",
    "  delay 0.2",
    "  if prevClip is not missing value then",
    "    try",
    "      set the clipboard to prevClip",
    "    end try",
    "  end if",
    '  return "SENT"',
    "end run",
  ].join("\n");

  const { stdout } = await execFileFn("/usr/bin/osascript", ["-e", script, "--", message], {
    timeout: 10_000,
    signal,
  });
  const token = String(stdout || "").trim();
  if (token === "SENT") {
    return { deliveryStatus: "sent", detail: "Message pasted and submitted to the focused composer." };
  }
  if (token.startsWith("COMPOSER_NOT_FOCUSED")) {
    return {
      deliveryStatus: "composer_not_focused",
      detail: "Activated the desktop app and copied your message to the clipboard, but the chat input box was not focused so Return was not pressed.",
    };
  }
  return {
    deliveryStatus: "app_not_running",
    detail: `Target desktop app process was not found (${token || "unknown"}).`,
  };
}

function createAgentTools({
  agentRegistry = null,
  taskStore,
  getSessionSnapshot,
  getPendingPermissions,
  listResumableSessions,
  focusSession,
  isAccessibilityTrusted,
  platform = process.platform,
  execFileFn = execFileAsync,
  deliverViaAccessibilityFn = deliverMessageViaMacAccessibility,
  now = Date.now,
} = {}) {
  // Tracks dispatched messages so get_agent_status can distinguish:
  //   sent (delivered to UI) -> started (observed running) -> completed (observed done)
  const delegations = new Map();

  function mapRegistrySessionForTool(s) {
    return {
      sessionKey: s.key,
      id: s.sessionId || s.key,
      sessionId: s.sessionId,
      rawSessionId: s.rawSessionId,
      telemetrySessionId: sessionRef(s.clientId, s.rawSessionId),
      agentId: s.agentId,
      client: s.clientId,
      clientName: s.clientName,
      kind: s.kind,
      isBlankDraft: Boolean(s.isBlankDraft),
      isCurrentVisible: Boolean(s.isCurrentVisible),
      title: s.isBlankDraft ? "(Current blank chat)" : s.title,
      cwd: s.cwd || "",
      projectName: s.projectName || "",
      status: s.status,
      badge: s.badge || "idle",
      lastEvent: s.lastEvent || "",
      lastEventAt: s.updatedAt || null,
      canFocus: Boolean(s.canFocus),
      canDelegate: Boolean(s.canDelegate),
      isLive: s.status !== "resumable",
      source: s.source || "",
      pendingApprovals: Array.isArray(s.pendingApprovals) ? s.pendingApprovals : [],
      lastDelegation: s.lastDelegation || null,
    };
  }

  function getLiveSessions() {
    const snap = typeof getSessionSnapshot === "function" ? getSessionSnapshot() : { sessions: [] };
    const pending = typeof getPendingPermissions === "function" ? getPendingPermissions() : [];
    const list = Array.isArray(snap?.sessions) ? snap.sessions : [];
    return list
      .filter((s) => s && !s.headless)
      .map((s) => mapLiveSession(s, Array.isArray(pending) ? pending : []));
  }

  function observeDelegationState(sessionId, liveSession) {
    const rec = delegations.get(sessionId);
    if (!rec) return null;
    if (liveSession) {
      if (liveSession.status === "awaiting_approval") {
        rec.executionStatus = "awaiting_approval";
      } else if (liveSession.badge === "running" && (!liveSession.lastEventAt || liveSession.lastEventAt >= rec.dispatchedAt - 2000)) {
        rec.executionStatus = "started";
        rec.startedAt = rec.startedAt || now();
      } else if (liveSession.badge === "done" && liveSession.lastEventAt && liveSession.lastEventAt > rec.dispatchedAt) {
        rec.executionStatus = "completed";
        rec.completedAt = rec.completedAt || liveSession.lastEventAt;
      }
    }
    return {
      dispatchedAt: new Date(rec.dispatchedAt).toISOString(),
      deliveryStatus: rec.deliveryStatus,
      executionStatus: rec.executionStatus,
      messagePreview: rec.messagePreview,
    };
  }

  async function listAgentSessions(args = {}) {
    const agentFilter = normalizeClientKey(args.agent);
    const projectFilter = typeof args.project === "string" ? args.project.trim().toLowerCase() : "";
    const includeRecent = args.include_recent !== false;

    if (agentRegistry && typeof agentRegistry.refresh === "function") {
      const snap = await agentRegistry.refresh({ force: args.force === true });
      const clients = (snap.clients || [])
        .filter((c) => !agentFilter || c.id === agentFilter)
        .map((c) => ({
          id: c.id,
          name: c.name,
          bundleId: c.bundleId,
          installed: Boolean(c.installed),
          running: Boolean(c.running),
          status: c.status,
          hasComposer: Boolean(c.hasComposer),
          isBlankDraft: Boolean(c.isBlankDraft),
          activeSessionTitle: c.activeSessionTitle || "",
          activeProjectName: c.activeProjectName || "",
          sessionCount: Number(c.sessionCount) || 0,
        }));

      const matches = (s) => {
        if (agentFilter && s.clientId !== agentFilter) return false;
        if (projectFilter) {
          const hay = `${s.projectName || ""} ${s.cwd || ""} ${s.title || ""}`.toLowerCase();
          if (!hay.includes(projectFilter)) return false;
        }
        return true;
      };

      const matched = (snap.sessions || []).filter(matches).map(mapRegistrySessionForTool);
      const liveSessions = matched.filter((s) => s.isLive);
      const recentSessions = includeRecent ? matched.filter((s) => !s.isLive).slice(0, 12) : [];

      return {
        status: "ok",
        accessibility: snap.accessibility
          ? {
            trusted: Boolean(snap.accessibility.trusted),
            appDisplayName: snap.accessibility.appDisplayName || "",
            appBundlePath: snap.accessibility.appBundlePath || "",
          }
          : null,
        clients,
        liveCount: liveSessions.length,
        recentCount: recentSessions.length,
        liveSessions,
        recentSessions,
      };
    }

    const live = getLiveSessions();
    let recent = [];
    if (includeRecent && typeof listResumableSessions === "function") {
      try {
        const res = await listResumableSessions();
        const items = Array.isArray(res?.sessions) ? res.sessions : (Array.isArray(res) ? res : []);
        const liveIds = new Set(live.map((s) => s.rawSessionId));
        recent = items
          .map(mapRecentSession)
          .filter((item) => item.id && !liveIds.has(item.rawSessionId))
          .slice(0, 12);
      } catch {}
    }

    const matches = (s) => {
      if (agentFilter && s.client !== agentFilter) return false;
      if (projectFilter) {
        const hay = `${s.projectName} ${s.cwd} ${s.title}`.toLowerCase();
        if (!hay.includes(projectFilter)) return false;
      }
      return true;
    };

    const filteredLive = live.filter(matches).map((s) => ({
      ...s,
      lastDelegation: observeDelegationState(s.id, s),
    }));
    const filteredRecent = recent.filter(matches);

    return {
      status: "ok",
      liveCount: filteredLive.length,
      recentCount: filteredRecent.length,
      liveSessions: filteredLive,
      recentSessions: filteredRecent,
    };
  }

  async function getAgentStatus(args = {}) {
    const sessionId = typeof args.session_id === "string" ? args.session_id.trim() : "";
    const sessionKey = typeof args.session_key === "string" ? args.session_key.trim() : "";
    const agentFilter = normalizeClientKey(args.agent);
    const projectFilter = typeof args.project === "string" ? args.project.trim().toLowerCase() : "";

    if (agentRegistry && typeof agentRegistry.refresh === "function") {
      const snap = await agentRegistry.refresh({ force: args.force === true });
      const pending = typeof getPendingPermissions === "function" ? getPendingPermissions() : [];
      const clients = (snap.clients || [])
        .filter((c) => !agentFilter || c.id === agentFilter)
        .map((c) => ({
          id: c.id,
          name: c.name,
          bundleId: c.bundleId,
          installed: Boolean(c.installed),
          running: Boolean(c.running),
          status: c.status,
          hasComposer: Boolean(c.hasComposer),
          isBlankDraft: Boolean(c.isBlankDraft),
          activeSessionTitle: c.activeSessionTitle || "",
          activeProjectName: c.activeProjectName || "",
        }));

      const matched = (snap.sessions || [])
        .filter((s) => {
          if (sessionKey && s.key !== sessionKey) return false;
          if (sessionId && s.sessionId !== sessionId && s.rawSessionId !== sessionId && s.key !== sessionId
              && sessionRef(s.clientId, s.rawSessionId) !== sessionId) return false;
          if (agentFilter && s.clientId !== agentFilter) return false;
          if (projectFilter) {
            const hay = `${s.projectName || ""} ${s.cwd || ""} ${s.title || ""}`.toLowerCase();
            if (!hay.includes(projectFilter)) return false;
          }
          return true;
        })
        .map(mapRegistrySessionForTool);

      return {
        status: "ok",
        timestamp: new Date(now()).toISOString(),
        accessibility: snap.accessibility
          ? {
            trusted: Boolean(snap.accessibility.trusted),
            appDisplayName: snap.accessibility.appDisplayName || "",
          }
          : null,
        clients,
        totalLiveSessions: (snap.sessions || []).filter((s) => s.status !== "resumable").length,
        pendingApprovalsTotal: Array.isArray(pending) ? pending.length : 0,
        sessions: matched,
      };
    }

    const live = getLiveSessions();
    const matched = live.filter((s) => {
      if (sessionId && s.id !== sessionId && s.rawSessionId !== sessionId) return false;
      if (agentFilter && s.client !== agentFilter) return false;
      if (projectFilter) {
        const hay = `${s.projectName} ${s.cwd} ${s.title}`.toLowerCase();
        if (!hay.includes(projectFilter)) return false;
      }
      return true;
    });

    const pending = typeof getPendingPermissions === "function" ? getPendingPermissions() : [];
    return {
      status: "ok",
      timestamp: new Date(now()).toISOString(),
      totalLiveSessions: live.length,
      pendingApprovalsTotal: Array.isArray(pending) ? pending.length : 0,
      sessions: matched.map((s) => ({
        ...s,
        lastDelegation: observeDelegationState(s.id, s),
      })),
    };
  }

  async function getQuota(args = {}) {
    const snap = typeof getSessionSnapshot === "function" ? getSessionSnapshot() : { accountQuota: [] };
    const ts = now();
    const rows = buildUnifiedQuotaRows(snap?.accountQuota || [], ts);
    const spark = buildSparkQuotaRow(snap?.accountQuota || [], ts);
    if (!spark.unknown) rows.push(spark);
    const filter = typeof args.service === "string" ? args.service.trim().toLowerCase() : "";

    const filtered = !filter || filter === "all"
      ? rows
      : rows.filter((row) => {
        if (filter === "codex") return row.id === "codex";
        if (filter === "antigravity" || filter === "agy") return row.id.startsWith("antigravity-");
        if (filter === "claude" || filter === "gpt" || filter === "thirdparty") return row.id === "antigravity-claude-gpt";
        if (filter === "gemini") return row.id === "antigravity-gemini" || row.id === "gemini-chat";
        return row.id.includes(filter);
      });

    return {
      status: "ok",
      timestamp: new Date(ts).toISOString(),
      services: filtered.map((row) => ({
        id: row.id,
        name: SERVICE_NAMES[row.id] || row.id,
        status: row.unknown ? "unknown" : row.expired ? "expired" : row.stale ? "stale" : "ok",
        shortWindow: formatSlotForAgent(row.shortWindow),
        weeklyWindow: formatSlotForAgent(row.weeklyWindow),
        lastSeenAt: row.lastSeenAt ? new Date(row.lastSeenAt).toISOString() : null,
        source: row.source || null,
      })),
    };
  }

  function resolveMessageTarget(args = {}) {
    const message = typeof args.message === "string" ? args.message.trim() : "";
    if (!message) {
      return { error: "Message content cannot be empty." };
    }
    if (message.length > 8000) {
      return { error: "Message exceeds the 8,000 character safety limit." };
    }

    const explicitClient = normalizeClientKey(args.client);
    const sessionId = typeof args.session_id === "string" ? args.session_id.trim() : "";
    const projectFilter = typeof args.project === "string" ? args.project.trim().toLowerCase() : "";
    const live = getLiveSessions();

    // 1. Exact session ID match wins immediately.
    if (sessionId) {
      const exact = live.find((s) => s.id === sessionId || s.rawSessionId === sessionId);
      if (!exact) {
        return {
          error: `Live session "${sessionId}" was not found. Call list_agent_sessions to inspect active sessions.`,
        };
      }
      const clientKey = explicitClient || (CLIENT_CONFIG[exact.client] ? exact.client : "");
      if (!clientKey || !CLIENT_CONFIG[clientKey]) {
        return { error: `Direct desktop delegation is currently supported for Codex and Antigravity, not "${exact.agentId}".` };
      }
      return { client: CLIENT_CONFIG[clientKey], session: exact, message };
    }

    // 2. Filter live sessions by client + optional project.
    const candidates = live.filter((s) => {
      if (explicitClient && s.client !== explicitClient) return false;
      if (!explicitClient && !CLIENT_CONFIG[s.client]) return false;
      if (projectFilter) {
        const hay = `${s.projectName} ${s.cwd} ${s.title}`.toLowerCase();
        if (!hay.includes(projectFilter)) return false;
      }
      return true;
    });

    if (candidates.length === 1) {
      const only = candidates[0];
      return { client: CLIENT_CONFIG[only.client], session: only, message };
    }

    if (candidates.length > 1) {
      return {
        needsDisambiguation: true,
        status: "ambiguous",
        reason: "Multiple live sessions match. Ask the user which session to send the message to.",
        candidates: candidates.map((s) => ({
          sessionId: s.id,
          client: s.client,
          title: s.title,
          project: s.projectName,
          cwd: s.cwd,
          status: s.status,
        })),
      };
    }

    // 3. No matching live session: only allow targeting an explicitly named client
    // when the user explicitly confirms sending to the currently open desktop conversation.
    if (!explicitClient || !CLIENT_CONFIG[explicitClient]) {
      return {
        needsDisambiguation: true,
        status: "ambiguous",
        reason: "No active Codex or Antigravity session matched. Specify client ('codex' or 'antigravity') or open the target session first.",
        candidates: live.map((s) => ({
          sessionId: s.id,
          client: s.client,
          title: s.title,
          project: s.projectName,
          cwd: s.cwd,
          status: s.status,
        })),
      };
    }

    return {
      client: CLIENT_CONFIG[explicitClient],
      session: null,
      projectHint: args.project || "",
      message,
    };
  }

  async function prepareSendConfirmation(args = {}, { originalRequest, sessionId, collaborationIntent, collaborationTargets = [] } = {}) {
    if (agentRegistry && typeof agentRegistry.prepareDelegation === "function") {
      const requestedSteps = args.steps ?? (args.handoff ? [args.handoff] : []);
      if (!Array.isArray(requestedSteps) || requestedSteps.length > 3 || (args.steps && args.handoff)) {
        return { status: "error", error: "Choose one serial plan with at most four total deliveries." };
      }
      let continuesTaskId;
      if (args.continue_task_id || args.continue_current === true || collaborationIntent === "send_agent_message") {
        const goal = originalRequest || "";
        const explicitlyNamed = collaborationTargets.filter(t => [t.taskId, t.sessionKey, t.title].some(value => value && goal.includes(value)));
        const namedClients = ["codex", "antigravity"].filter(name => new RegExp(`\\b${name}\\b`, "i").test(goal));
        const matching = explicitlyNamed.length ? explicitlyNamed
          : collaborationTargets.filter(t => namedClients.length !== 1 || t.client === namedClients[0]);
        const prior = matching.length === 1 ? taskStore?.get(matching[0].taskId) : null;
        if (!prior?.sessionId || !prior.cwd || prior.chatOrigin?.sessionId !== sessionId || args.create_new_session
            || (args.continue_task_id && args.continue_task_id !== prior.taskId)
            || (args.client && args.client !== prior.client) || (args.session_key && args.session_key !== prior.sessionKey)
            || (args.project && args.project !== prior.cwd && args.project !== prior.project)) {
          return { status: "error", error: "Choose one exact task from the current chat before continuing." };
        }
        continuesTaskId = prior.taskId;
        args = { ...args, client: prior.client, session_key: prior.sessionKey, session_id: prior.sessionId, project: prior.cwd };
      }
      let sourceReport;
      if (args.share_report_task_id) {
        const source = taskStore?.get(args.share_report_task_id);
        if (!source?.turnId || source.chatOrigin?.sessionId !== sessionId || source.chatOrigin?.branchId !== sessionId
            || !quoteReport(args.message || "", source.result)) {
          return { status: "error", error: "The exact report is unavailable or cannot be shared in this chat." };
        }
        sourceReport = { taskId: source.taskId, hash: digest(source.result) };
      }
      let outputs;
      try { outputs = declaredOutputs(args.output_paths); } catch (e) { return { status: "error", error: e.message }; }
      if (args.access && !["read_only", "write"].includes(args.access)) return { status: "error", error: "Invalid project access." };
      let handoff;
      if (!requestedSteps.length && !sourceReport && /codex/i.test(originalRequest || "") && /antigravity/i.test(originalRequest || "")
          && /接续|交给|交給|然后|然後|润色|潤色|handoff|then/i.test(originalRequest || "")) {
        return { status: "error", error: "Prepare every requested destination together in one plan." };
      }
      const steps = [];
      for (const [index, next] of requestedSteps.entries()) {
        if (!args.client || !next?.client || typeof next.message !== "string" || !next.message.trim()
            || (next.access && !["read_only", "write"].includes(next.access))
            || (!next.session_key && !next.create_new_session)) {
          return { status: "error", error: "Specify an exact target and instruction at every step." };
        }
        const preparedNext = await agentRegistry.prepareDelegation({
          client: next.client, project: next.project, sessionKey: next.session_key,
          createNewSession: Boolean(next.create_new_session), message: next.message,
          model: next.model, effort: next.effort,
        }, { future: true });
        if (!preparedNext?.confirm?.sessionKey) return { status: "error",
          error: `Step ${index + 2}: ${preparedNext?.error || "The exact handoff target must first be verified."}` };
        const target = preparedNext.confirm;
        let childOutputs;
        try { childOutputs = declaredOutputs(next.output_paths); } catch (e) { return { status: "error", error: e.message }; }
        steps.push({ step: index + 1, target: exactTarget(target), instruction: target.message,
          sessionTitle: target.sessionTitle, shareReply: next.include_reply === true,
          ...(args.steps || next.include_checkpoint !== undefined ? { shareCheckpoint: next.include_checkpoint === true } : {}),
          ...(next.reply_contains ? { replyContains: String(next.reply_contains).slice(0, 120) } : {}),
          ...(childOutputs.length ? { outputs: childOutputs } : {}), ...(next.access ? { access: next.access } : {}) });
      }
      const prepared = await agentRegistry.prepareDelegation({
        client: args.client,
        sessionId: args.session_id,
        sessionKey: args.session_key,
        project: args.project,
        message: args.message,
        model: args.model,
        effort: args.effort,
        createNewSession: Boolean(args.create_new_session),
      });
      if (steps.length) {
        if (!prepared?.confirm?.sessionKey || (!args.session_key && !args.session_id && !args.create_new_session)) {
          return { status: "error", error: "Choose exact targets for all steps." };
        }
        let upstream = exactTarget(prepared.confirm);
        for (const next of steps) {
          if ((next.shareCheckpoint || (!next.shareReply && next.shareCheckpoint !== false))
              && !sameProject(upstream.cwd, next.target.cwd)) {
            return { status: "error", error: "Git metadata sharing requires the same verified project on both sides." };
          }
          upstream = next.target;
        }
        for (const step of steps.reverse()) handoff = { ...step, ...(handoff ? { next: handoff } : {}) };
        prepared.confirm.handoff = handoff;
      }
      if (sourceReport || continuesTaskId || outputs.length || args.access) {
        if (!prepared?.confirm?.sessionKey || (outputs.length && !prepared.confirm.cwd)) {
          return { status: "error", error: prepared?.error || "Choose a verified conversation and project for this request." };
        }
        Object.assign(prepared.confirm, {
          ...(sourceReport ? { sourceReport } : {}), ...(continuesTaskId ? { continuesTaskId } : {}),
          ...(outputs.length ? { outputs } : {}), ...(args.access ? { access: args.access } : {}),
        });
      }
      if (prepared?.needsDisambiguation) {
        const choices = prepared.candidates.filter(c => (!args.client || c.client === args.client)
          && (!args.project || [c.project, c.cwd].some(v => v?.toLowerCase() === args.project.toLowerCase()))
          && !["running", "awaiting_approval"].includes(c.status)).map(c => ({ ...c, sessionTitle: c.title }));
        if (choices.length) {
          return {
            confirm: {
              action: "send_agent_message",
              choices,
              message: args.message,
              model: args.model || "",
              effort: args.effort || "",
              isNewSession: Boolean(args.create_new_session),
            },
          };
        }
      }
      if (prepared?.confirm) {
        if (args.model && !prepared.confirm.model) prepared.confirm.model = args.model;
        if (args.effort && !prepared.confirm.effort) prepared.confirm.effort = args.effort;
      }
      return prepared;
    }
    const resolved = resolveMessageTarget(args);
    if (resolved.error) {
      // Let execute() return the structured error cleanly.
      return null;
    }
    if (resolved.needsDisambiguation) {
      return resolved;
    }
    return {
      confirm: {
        action: "send_agent_message",
        client: resolved.client.id,
        clientLabel: resolved.client.label,
        sessionId: resolved.session?.id || null,
        sessionTitle: resolved.session?.title || null,
        project: resolved.session?.projectName || resolved.projectHint || "",
        cwd: resolved.session?.cwd || "",
        message: resolved.message,
        deliveryMethod: platform === "darwin" ? "macOS Accessibility (desktop app)" : "unsupported",
      },
    };
  }

  async function sendAgentMessage(args = {}, { signal, confirmation, originalRequest, onStage, chatOrigin, decisionId } = {}) {
    if (agentRegistry && typeof agentRegistry.delegateMessage === "function") {
      if (confirmation?.action !== "send_agent_message" || !confirmation.sessionKey) {
        return { status: "error", error: "A confirmed desktop session is required." };
      }
      let message = confirmation.message;
      if (confirmation.sourceReport) {
        const source = taskStore?.get(confirmation.sourceReport.taskId);
        if (!source?.result || digest(source.result) !== confirmation.sourceReport.hash || !(message = quoteReport(message, source.result))) {
          return { status: "error", error: "The approved report changed or cannot be shared. Review a new card." };
        }
      }
      return agentRegistry.delegateMessage({
        client: confirmation.client,
        sessionKey: confirmation.sessionKey,
        project: confirmation.project || "",
        cwd: confirmation.cwd || "",
        pool: confirmation.quotaPool || "",
        createNewSession: Boolean(confirmation.isNewSession),
        message,
        approvedInstruction: confirmation.message,
        originalRequest,
        signal,
        foregroundGrant: confirmation.foregroundGrant,
        backgroundOnly: confirmation.coreBackgroundOnly === true,
        wakeCodex: confirmation.client === "codex",
        taskDetails: {
          ...(chatOrigin ? { chatOrigin } : {}),
          ...(decisionId ? { decisionId } : {}),
          ...(confirmation.handoff ? { handoff: confirmation.handoff } : {}),
          ...(confirmation.continuesTaskId ? { continuesTaskId: confirmation.continuesTaskId } : {}),
          ...(confirmation.outputs ? { outputs: confirmation.outputs } : {}),
          ...(confirmation.access ? { access: confirmation.access } : {}),
        },
        onStage,
        selection: { model: confirmation.model, effort: confirmation.effort },
        expectedTarget: {
          key: confirmation.sessionKey,
          cwd: confirmation.cwd || "",
          projectName: confirmation.project || "",
          isBlankDraft: Boolean(confirmation.isBlankDraft),
          title: confirmation.isBlankDraft ? "" : confirmation.sessionTitle,
        },
      });
    }
    const resolved = resolveMessageTarget(args);
    if (resolved.error) return { status: "error", error: resolved.error };
    if (resolved.needsDisambiguation) return resolved;

    if (platform !== "darwin") {
      return {
        status: "error",
        deliveryStatus: "unsupported_platform",
        executionStatus: "not_started",
        error: "Desktop Agent message delegation currently requires macOS.",
      };
    }

    const trusted = typeof isAccessibilityTrusted === "function" ? isAccessibilityTrusted() : false;
    if (!trusted) {
      try { await execFileFn("/usr/bin/open", ["-b", resolved.client.bundleId], { timeout: 5000, signal }); } catch {}
      return {
        status: "error",
        deliveryStatus: "needs_accessibility",
        executionStatus: "not_started",
        permissionRequired: "macOS Privacy & Security → Accessibility",
        client: resolved.client.id,
        sessionId: resolved.session?.id || null,
        error: "Grant Character OS Accessibility permission in macOS System Settings → Privacy & Security → Accessibility to send messages to desktop Agent apps.",
      };
    }

    // Try focusing the exact session if focusable.
    if (resolved.session && resolved.session.canFocus && typeof focusSession === "function") {
      try { await focusSession(resolved.session.id, { source: "personal-agent" }); } catch {}
    }

    const delivery = await deliverViaAccessibilityFn({
      bundleId: resolved.client.bundleId,
      processNames: resolved.client.processNames,
      message: resolved.message,
      execFileFn,
      signal,
    });

    const dispatchedAt = now();
    if (delivery.deliveryStatus === "sent") {
      const trackKey = resolved.session?.id || `client:${resolved.client.id}`;
      delegations.set(trackKey, {
        dispatchedAt,
        deliveryStatus: "sent",
        executionStatus: "pending_observation",
        messagePreview: resolved.message.slice(0, 120),
      });
      return {
        status: "ok",
        deliveryStatus: "sent",
        executionStatus: "pending_observation",
        dispatchedAt: new Date(dispatchedAt).toISOString(),
        client: resolved.client.id,
        clientLabel: resolved.client.label,
        sessionId: resolved.session?.id || null,
        sessionTitle: resolved.session?.title || null,
        project: resolved.session?.projectName || resolved.projectHint || "",
        note: "Message was submitted to the desktop composer. Task start and completion will be observed separately via live hooks/logs; call get_agent_status to check progress.",
      };
    }

    return {
      status: "error",
      deliveryStatus: delivery.deliveryStatus,
      executionStatus: "not_started",
      client: resolved.client.id,
      clientLabel: resolved.client.label,
      sessionId: resolved.session?.id || null,
      error: delivery.detail,
    };
  }

  return {
    list_agent_sessions: {
      name: "list_agent_sessions",
      description: "List active and recent local Coding Agent sessions (Codex, Antigravity, etc.) with session IDs, project folders, titles, and current status.",
      parameters: {
        type: "object",
        properties: {
          agent: { type: "string", description: "Optional client filter: 'codex', 'antigravity', or 'all'." },
          project: { type: "string", description: "Optional project name or path substring filter." },
          include_recent: { type: "boolean", description: "Include recent resumable sessions (default true)." },
        },
      },
      timeoutMs: 8_000,
      execute: listAgentSessions,
    },
    get_agent_status: {
      name: "get_agent_status",
      description: "Inspect online desktop clients (Codex, standalone Antigravity), live execution status, pending approval requests, and delegated task lifecycle (located -> confirmed -> delivered -> started -> awaiting_approval -> completed).",
      parameters: {
        type: "object",
        properties: {
          session_id: { type: "string", description: "Optional specific session ID." },
          session_key: { type: "string", description: "Optional registry sessionKey (e.g., 'codex:active-draft' or 'antigravity:ui:...')." },
          agent: { type: "string", description: "Optional client filter: 'codex' or 'antigravity'." },
          project: { type: "string", description: "Optional project name filter." },
        },
      },
      timeoutMs: 10_000,
      execute: getAgentStatus,
    },
    send_agent_message: {
      name: "send_agent_message",
      description: "Deliver a task prompt to a verified session (or create a fresh blank session via create_new_session=true + project) in Codex Desktop or standalone Antigravity App (com.google.antigravity) after explicit user confirmation. Prepare stays strictly in the background; any required draft creation, model switch, verification, and submission execute inside a single post-confirmation transaction. Never launches Google Gemini App, never spawns hidden fake CLI sessions, and never bypasses Agent approval prompts.",
      parameters: {
        type: "object",
        required: ["message"],
        properties: {
          client: { type: "string", enum: ["codex", "antigravity"], description: "Target desktop client ('codex' or 'antigravity')." },
          session_key: { type: "string", description: "Exact sessionKey from list_agent_sessions (preferred for existing sessions or an open blank draft like 'codex:active-draft')." },
          session_id: { type: "string", description: "Target live session ID from list_agent_sessions when known." },
          project: { type: "string", description: "Target registered project name or directory path (required with create_new_session=true, or used to narrow down sessions)." },
          create_new_session: { type: "boolean", description: "Set true with `client` and registered `project` to create a fresh blank chat and send the task inside ONE post-confirmation transaction (NEVER call create_agent_session before confirmation)." },
          message: { type: "string", description: "Exact instruction text to send to the Agent." },
          handoff: { ...handoffSchema, description: "One explicitly requested step after verified completion." },
          steps: { type: "array", minItems: 1, maxItems: 3, items: handoffSchema,
            description: "The remaining explicitly requested steps in order, excluding the initial message. Each requires previous native completion." },
          continue_current: { type: "boolean", description: "Resolve the unique relevant conversation from the current Character OS chat." },
          continue_task_id: { type: "string", description: "Continue in the exact prior task's conversation with a fresh turn, after approval." },
          share_report_task_id: { type: "string", description: "Only on explicit request, transfer the exact report for this current-chat task ID with the approved instruction." },
          output_paths: handoffProperties.output_paths,
          access: handoffProperties.access,
          model: { type: "string", description: "Exact model ID or name requested. Omit to retain the target's selection." },
          effort: { type: "string", description: "Requested reasoning effort, e.g. low, medium, high, xhigh, thinking. Omit to retain current or use the selected model's client setting." },
        },
      },
      timeoutMs: 42_000,
      prepareConfirmation: prepareSendConfirmation,
      execute: sendAgentMessage,
    },
    get_quota: {
      name: "get_quota",
      description: "Read real AI service quota data across Codex Agent, Antigravity Gemini, Antigravity Claude/GPT, and Gemini Chat (honestly reporting disabled or missing windows without fabricating percentages).",
      parameters: {
        type: "object",
        properties: {
          service: {
            type: "string",
            description: "Optional filter: 'all', 'codex', 'antigravity', 'claude', or 'gemini'.",
          },
        },
      },
      timeoutMs: 5_000,
      execute: getQuota,
    },
  };
}

module.exports = {
  createAgentTools,
  normalizeClientKey,
  deliverMessageViaMacAccessibility,
};
