"use strict";

const { verifyOutputs, sameProject } = require("./task-deliverables");
const { CODEX_THREAD_ID_RE } = require("../codex-thread-id");

const { comparable, normalizeEffort } = require("./model-selection");
const { STRICT, PREFERRED, ASSIST, permitsForeground, foregroundRequired } = require("./execution-preference");

const DEFAULT_CACHE_TTL_MS = 4_000;

function createSerialQueue() {
  let tail = Promise.resolve();
  return function enqueue(fn) {
    const run = tail.then(fn, fn);
    tail = run.then(() => {}, () => {});
    return run;
  };
}

function normalizeClientId(raw) {
  const s = String(raw || "").trim().toLowerCase();
  if (!s) return "";
  if (s === "codex" || s.includes("codex") || s === "openai") return "codex";
  if (s === "antigravity" || s.includes("antigravity") || s.includes("agy")) return "antigravity";
  return "";
}

// Unified Agent Registry v2:
// Single source of truth for Workspace, Pet Halo, and Personal Agent Core.
// Combines active desktop discovery (Codex + standalone Antigravity), official
// protocol metadata (codex app-server thread/list), hook/log execution states,
// Accessibility permission status, and strict delegation lifecycle tracking.
function createAgentRegistry({
  platformAdapter,
  adapters = [],
  taskStore = null,
  getAntigravityConversationIds,
  onDispatch = () => {},
  getHookSnapshot = () => ({ sessions: [] }),
  getPendingPermissions = () => [],
  getDispatchQuota = null,
  getRestoreApp = null,
  getExecutionMode = () => STRICT,
  cacheTtlMs = DEFAULT_CACHE_TTL_MS,
  now = Date.now,
} = {}) {
  const adapterMap = new Map();
  for (const adapter of adapters) {
    if (adapter && adapter.id) adapterMap.set(adapter.id, adapter);
  }

  let latestSnapshot = {
    updatedAt: 0,
    accessibility: platformAdapter ? platformAdapter.getAccessibilityStatus() : { trusted: false },
    clients: [],
    sessions: [],
    projects: [],
  };
  let inFlightRefresh = null;

  // Delegation lifecycle tracker (10 distinct stages):
  //   preparing -> confirming -> locating -> switching_model -> delivered | unconfirmed -> started -> awaiting_approval -> completed | failed
  const delegations = new Map();
  const clientQueues = new Map();
  const enqueueGuiTransaction = createSerialQueue();

  function enqueueClient(clientId, fn) {
    if (!clientQueues.has(clientId)) clientQueues.set(clientId, createSerialQueue());
    return clientQueues.get(clientId)(fn);
  }

  function observeDelegation(sessionKey, liveSession) {
    if (taskStore) {
      const actual = taskStore.list().find(t => t.sessionKey === sessionKey);
      return actual ? { stage: actual.stage, deliveredAt: new Date(actual.sentAt).toISOString(), error: actual.error } : null;
    }
    const rec = delegations.get(sessionKey);
    if (!rec) return null;
    if (liveSession && (rec.stage === "delivered" || rec.stage === "started" || rec.stage === "awaiting_approval")) {
      if (liveSession.status === "awaiting_approval") {
        rec.stage = "awaiting_approval";
      } else if (liveSession.status === "running" && (!liveSession.updatedAt || liveSession.updatedAt >= rec.deliveredAt - 3000)) {
        rec.stage = "started";
        rec.startedAt = rec.startedAt || now();
      } else if (liveSession.status === "done" && liveSession.updatedAt && liveSession.updatedAt > rec.deliveredAt) {
        rec.stage = "completed";
        rec.completedAt = rec.completedAt || liveSession.updatedAt;

      }
    }
    return {
      stage: rec.stage,
      deliveredAt: rec.deliveredAt ? new Date(rec.deliveredAt).toISOString() : null,
      startedAt: rec.startedAt ? new Date(rec.startedAt).toISOString() : null,
      completedAt: rec.completedAt ? new Date(rec.completedAt).toISOString() : null,
      verifiedInConversation: Boolean(rec.verifiedInConversation),
      messagePreview: rec.messagePreview || "",
      error: rec.error || "",
    };
  }

  // When a blank draft receives a message (e.g., codex:active-draft), the client
  // promotes it into a brand-new real session. Re-bind the active blank-draft
  // delegation record to that newly created/active session so lifecycle tracking
  // continues uninterrupted through started -> completed.
  function rebindBlankDraftDelegations(sessions) {
    for (const [key, rec] of Array.from(delegations.entries())) {
      if (!rec.wasBlankDraft || (rec.stage !== "delivered" && rec.stage !== "started" && rec.stage !== "awaiting_approval")) {
        continue;
      }
      if (sessions.some(s => s.key === key)) continue;
      const candidates = sessions.filter(s => s.clientId === rec.clientId && s.kind === "desktop"
        && !s.isBlankDraft && s.isCurrentVisible && !rec.previousKeys.includes(s.key)
        && (!rec.project || s.projectName === rec.project)
        && s.updatedAt >= rec.deliveredAt - 1000 && s.updatedAt < rec.deliveredAt + 60_000);
      const candidate = candidates.length === 1 ? candidates[0] : null;
      if (candidate && !delegations.has(candidate.key)) {
        delegations.set(candidate.key, { ...rec, wasBlankDraft: false, promotedFromKey: key });
        delegations.delete(key);
      }
    }
  }

  function mergeProjects(clients, sessions) {
    const byKey = new Map();
    const byName = new Map();
    const findOrCreate = (name, cwd, clientId) => {
      const cleanCwd = typeof cwd === "string" ? cwd.trim() : "";
      const cleanName = typeof name === "string" ? name.trim() : "";
      if (!cleanName && !cleanCwd) return null;
      const cwdKey = cleanCwd;
      const nameKey = cleanName ? cleanName.toLowerCase() : "";
      const baseKey = cleanCwd ? cleanCwd.replace(/[\\/]+$/, "").split(/[\\/]/).pop().toLowerCase() : "";

      let entry = (cwdKey && byKey.get(cwdKey))
        || (nameKey && byName.get(nameKey))
        || (baseKey && byName.get(baseKey))
        || null;

      if (entry?.cwd && cleanCwd && entry.cwd !== cleanCwd) entry = null;
      if (!entry) {
        entry = { name: cleanName || baseKey || cleanCwd, cwd: cleanCwd, clients: new Set(), activeCount: 0, sessionCount: 0 };
        if (cwdKey) byKey.set(cwdKey, entry);
        if (nameKey) byName.set(nameKey, entry);
        if (baseKey) byName.set(baseKey, entry);
      } else {
        if (!entry.cwd && cleanCwd) {
          entry.cwd = cleanCwd;
          byKey.set(cwdKey, entry);
        }
        if (!entry.name && cleanName) entry.name = cleanName;
        if (nameKey && !byName.has(nameKey)) byName.set(nameKey, entry);
        if (baseKey && !byName.has(baseKey)) byName.set(baseKey, entry);
      }
      if (clientId) entry.clients.add(clientId);
      return entry;
    };

    for (const c of clients) {
      for (const p of c.projects || []) findOrCreate(p.name, p.cwd, c.id);
    }
    for (const s of sessions) {
      if (!s.projectName && !s.cwd) continue;
      const entry = findOrCreate(s.projectName, s.cwd, s.clientId);
      if (entry) {
        entry.sessionCount += 1;
        if (s.status === "running" || s.status === "awaiting_approval" || s.isCurrentVisible) {
          entry.activeCount += 1;
        }
      }
    }
    const unique = Array.from(new Set([...byKey.values(), ...byName.values()]));
    return unique.map((e) => ({
      name: e.name,
      cwd: e.cwd,
      clients: Array.from(e.clients),
      activeCount: e.activeCount,
      sessionCount: e.sessionCount,
    }));
  }

  async function refresh({ force = false, project, sessionKeys } = {}) {
    const scoped = Boolean(project || sessionKeys?.length);
    if (scoped && inFlightRefresh) {
      await inFlightRefresh;
      return refresh({ force, project, sessionKeys });
    }
    const current = now();
    if (!scoped && !force && latestSnapshot.updatedAt > 0 && current - latestSnapshot.updatedAt < cacheTtlMs) {
      return latestSnapshot;
    }
    if (inFlightRefresh) return inFlightRefresh;

    inFlightRefresh = (async () => {
      const hookSnap = getHookSnapshot() || { sessions: [] };
      const hookSessions = Array.isArray(hookSnap.sessions) ? hookSnap.sessions : [];
      const pendingApprovals = Array.isArray(getPendingPermissions()) ? getPendingPermissions() : [];
      const accessibility = platformAdapter ? platformAdapter.getAccessibilityStatus() : { trusted: false };

      const results = await Promise.all(
        Array.from(adapterMap.values()).map(async (adapter) => {
          try {
            return await adapter.discover({ hookSessions, pendingApprovals, force, project, sessionKeys });
          } catch (err) {
            return {
              client: {
                id: adapter.id,
                name: adapter.name,
                bundleId: adapter.bundleId,
                installed: false,
                running: false,
                status: "error",
                error: err?.message || "Discovery failed",
                projects: [],
                sessionCount: 0,
              },
              sessions: [],
            };
          }
        })
      );

      const clients = results.map((r) => r.client);
      const rawSessions = results.flatMap((r) => r.sessions);
      rebindBlankDraftDelegations(rawSessions);
      const sessions = rawSessions.map((s) => ({
        ...s,
        lastDelegation: observeDelegation(s.key, s),
      }));
      const projects = mergeProjects(clients, sessions);

      latestSnapshot = {
        updatedAt: now(),
        accessibility,
        clients,
        sessions,
        projects,
      };
      return latestSnapshot;
    })().finally(() => {
      inFlightRefresh = null;
    });

    return inFlightRefresh;
  }

  function getSnapshot() {
    return {
      ...latestSnapshot,
      accessibility: platformAdapter ? platformAdapter.getAccessibilityStatus() : latestSnapshot.accessibility,
      sessions: latestSnapshot.sessions.map((s) => ({
        ...s,
        lastDelegation: observeDelegation(s.key, s),
      })),
    };
  }

  async function launchClient(clientId) {
    const id = normalizeClientId(clientId);
    const adapter = adapterMap.get(id);
    if (!adapter) return { status: "error", error: `Unknown client: ${clientId}` };
    return adapter.launchClient();
  }

  async function focusTarget({ clientId, sessionKey, sessionId } = {}) {
    const snap = await refresh();
    let session = null;
    if (sessionKey) session = snap.sessions.find((s) => s.key === sessionKey) || null;
    if (!session && sessionId) {
      session = snap.sessions.find((s) => s.sessionId === sessionId || s.rawSessionId === sessionId) || null;
    }
    if ((sessionKey || sessionId) && (!session || (clientId && session.clientId !== clientId))) {
      return { status: "error", error: "Session no longer matches the selected client." };
    }
    const targetClientId = session?.clientId || normalizeClientId(clientId);
    const adapter = adapterMap.get(targetClientId);
    if (!adapter) return { status: "error", error: `Unknown target client: ${clientId || sessionKey}` };
    return adapter.focusSession(session);
  }

  async function openTaskSession(taskId) {
    const root = taskStore?.get(taskId);
    const task = root?.kind === "goal" ? taskStore.get(root.action?.taskId || root.reviewTaskId || root.workTaskId) : root;
    const unavailable = { status: "error", error: "An exact native conversation and project could not be verified." };
    if (!CODEX_THREAD_ID_RE.test(task?.sessionId || "") || !task.cwd) return unavailable;
    try {
      const snap = await refresh({ force: true });
      const matches = snap.sessions.filter(s => s.clientId === task.client && s.kind === "desktop" &&
        s.rawSessionId === task.sessionId && sameProject(s.cwd, task.cwd));
      const session = matches.length === 1 ? matches[0] : matches.length === 0 && task.client === "codex"
        ? { rawSessionId: task.sessionId, cwd: task.cwd } : null;
      const adapter = adapterMap.get(task.client);
      if (!session || !adapter?.focusExactSession) return unavailable;
      const result = await enqueueGuiTransaction(() => adapter.focusExactSession(session));
      if (result?.status !== "ok") return unavailable;
      const stage = result.verified ? "verified" : "open_requested";
      const current = taskStore.get(task.taskId);
      taskStore.update(task.taskId, { manualSessionViews: {
        count: (current.manualSessionViews?.count || 0) + 1, lastAt: now(), stage,
      } });
      if (task.goalId) {
        const goal = taskStore.get(task.goalId);
        if (goal?.kind === "goal") taskStore.update(goal.taskId, { userInterventions: (goal.userInterventions || 0) + 1 });
      }
      return { status: "ok", stage };
    } catch { return unavailable; }
  }

  function resolveRegisteredProject(snap, clientInfo, projectInput) {
    const needle = typeof projectInput === "string" ? projectInput.trim().toLowerCase() : "";
    const registered = (snap.projects || []).filter(p => Array.isArray(p.clients) && p.clients.includes(clientInfo.id));
    const clientOwned = Array.isArray(clientInfo.projects) ? clientInfo.projects : [];
    const pool = registered.length ? registered : clientOwned.map(p => ({ name: p.name, cwd: p.cwd || "", clients: [clientInfo.id] }));
    if (!needle) return { matches: pool, pool };
    const exact = pool.filter(p =>
      (p.name && p.name.toLowerCase() === needle)
      || (p.cwd && p.cwd.toLowerCase() === needle)
    );
    if (exact.length) return { matches: exact, pool };
    const fuzzy = pool.filter(p => `${p.name || ""} ${p.cwd || ""}`.toLowerCase().includes(needle));
    return { matches: fuzzy, pool };
  }

  function resolveSessionTarget(snap, { client, sessionId, sessionKey, project, message, createNewSession = false }, { projectReview = false } = {}) {
    const cleanMsg = typeof message === "string" ? message : "";
    if (!cleanMsg.trim()) return { error: "Message content cannot be empty." };
    if (cleanMsg.length > 8000) return { error: "Message exceeds the 8,000 character safety limit." };

    const clientId = normalizeClientId(client);
    const projectNeedle = typeof project === "string" ? project.trim().toLowerCase() : "";

    if (client && client !== clientId) return { error: "Unknown desktop client." };

    // 0. Deferred new blank session in a registered project (100% background during Prepare;
    //    actual draft creation + model switch + send execute in ONE transaction after confirmation).
    const isSyntheticKey = Boolean(typeof sessionKey === "string" && /^[^:]+:new-session:/.test(sessionKey));
    const wantNewSession = Boolean(createNewSession || isSyntheticKey);
    if (wantNewSession) {
      const effectiveClientId = clientId || normalizeClientId((sessionKey || "").split(":")[0]);
      if (!effectiveClientId) return { error: "Specify client ('codex' or 'antigravity') when creating a new session." };
      const clientInfo = snap.clients.find((c) => c.id === effectiveClientId);
      if (!clientInfo?.installed) return { error: `${effectiveClientId} desktop app is not installed on this machine.` };
      if (!clientInfo.running) return { error: `${clientInfo.name} desktop app is currently offline. Please launch it before sending a task.` };
      const projectHint = (typeof project === "string" && project.trim())
        || (isSyntheticKey ? sessionKey.slice(`${effectiveClientId}:new-session:`.length) : "");
      if (!projectHint) {
        return {
          error: `Specify a registered ${clientInfo.name} project when creating a new session.`,
        };
      }
      const { matches, pool } = resolveRegisteredProject(snap, clientInfo, projectHint);
      if (matches.length === 0) {
        return {
          error: `Project "${projectHint}" is not registered in ${clientInfo.name}. Open it in ${clientInfo.name} first or choose a registered project (${pool.map(p => p.name).filter(Boolean).join(", ") || "none"}).`,
        };
      }
      if (matches.length > 1) {
        return {
          needsDisambiguation: true,
          status: "ambiguous",
          reason: `Multiple ${clientInfo.name} projects matched "${projectHint}". Choose the exact project:`,
          candidates: matches.slice(0, 8).map((p) => ({
            sessionKey: `${effectiveClientId}:new-session:${p.name}`,
            sessionId: null,
            client: effectiveClientId,
            title: `(New chat in ${p.name})`,
            isBlankDraft: true,
            isNewSession: true,
            isCurrentVisible: false,
            project: p.name,
            cwd: p.cwd || "",
            status: "new_session",
          })),
        };
      }
      const proj = matches[0];
      const projectId = clientInfo.projects?.find(p => p.name === proj.name && p.cwd === proj.cwd)?.nativeProjectId;
      return {
        client: clientInfo,
        createNewSession: true,
        session: {
          key: `${effectiveClientId}:new-session:${proj.name}`,
          sessionId: null,
          rawSessionId: null,
          clientId: effectiveClientId,
          clientName: clientInfo.name,
          agentId: effectiveClientId === "codex" ? "codex" : "antigravity-cli",
          kind: "desktop",
          isBlankDraft: true,
          isNewSession: true,
          isCurrentVisible: false,
          title: "",
          cwd: proj.cwd || "",
          projectName: proj.name,
          status: "new_session",
          canDelegate: true,
          source: "new-session",
          ...(projectId ? { nativeProjectId: projectId } : {}),
        },
        message: cleanMsg,
      };
    }

    // 1. Exact session key or sessionId match
    if (sessionKey || sessionId) {
      const exact = snap.sessions.find((s) =>
        (sessionKey && s.key === sessionKey)
        || (sessionId && (s.sessionId === sessionId || s.rawSessionId === sessionId || s.key === sessionId))
      );
      if (!exact) {
        return { error: `Target session "${sessionKey || sessionId}" was not found. Call list_agent_sessions first.` };
      }
      if ((clientId && exact.clientId !== clientId)
          || (sessionKey && exact.key !== sessionKey)
          || (sessionId && ![exact.sessionId, exact.rawSessionId, exact.key].includes(sessionId))
          || (projectNeedle && ![exact.projectName, exact.cwd].some(v => v?.toLowerCase() === projectNeedle))) {
        return { error: "Client, project and session must identify the same target." };
      }
      if ((exact.kind !== "desktop" && !(projectReview && exact.projectReviewOnly))
          || !exact.canDelegate || ["running","awaiting_approval"].includes(exact.status)) {
        return { error: "Target is busy or unavailable for desktop delivery." };
      }
      const clientInfo = snap.clients.find((c) => c.id === exact.clientId);
      if (!clientInfo?.running) {
        return { error: `${exact.clientName} desktop app is not running. Open it first before delegating.` };
      }
      return { client: clientInfo, session: exact, message: cleanMsg };
    }

    // 2. Filter discoverable desktop sessions (including current visible blank draft!)
    const candidates = snap.sessions.filter((s) => {
      if (s.kind !== "desktop") return false;
      if (clientId && s.clientId !== clientId) return false;
      if (projectNeedle) {
        const hay = `${s.projectName} ${s.cwd} ${s.title}`.toLowerCase();
        if (!hay.includes(projectNeedle)) return false;
      }
      return true;
    });

    if (candidates.length === 1) {
      const only = candidates[0];
      const clientInfo = snap.clients.find((c) => c.id === only.clientId);
      if (!clientInfo?.running) {
        return { error: `${only.clientName} desktop app is not running. Open it first.` };
      }
      return { client: clientInfo, session: only, message: cleanMsg };
    }

    // If a single client was specified and one candidate is the currently visible active session
    // matching the project (or no project filter and it's the only active visible session in a client with 1 visible session),
    // still ask user to disambiguate when multiple distinct sessions match so we NEVER guess!
    if (candidates.length > 1) {
      return {
        needsDisambiguation: true,
        status: "ambiguous",
        reason: "Multiple desktop sessions match. Ask the user to choose the exact target session (or specify session_id / session_key).",
        candidates: candidates.slice(0, 8).map((s) => ({
          sessionKey: s.key,
          sessionId: s.sessionId,
          client: s.clientId,
          title: s.isBlankDraft ? "(Current blank chat)" : s.title,
          isBlankDraft: s.isBlankDraft,
          isCurrentVisible: s.isCurrentVisible,
          project: s.projectName,
          cwd: s.cwd,
          status: s.status,
        })),
      };
    }

    // 3. No matching session: check whether the specified client is online or offline
    if (clientId) {
      const clientInfo = snap.clients.find((c) => c.id === clientId);
      if (!clientInfo?.installed) {
        return { error: `${clientId} desktop app is not installed on this machine.` };
      }
      if (!clientInfo.running) {
        return { error: `${clientInfo.name} desktop app is currently offline. Please launch it before sending a task.` };
      }
      // Client is running, no project match — list all available sessions of that client so user can choose.
      const allForClient = snap.sessions.filter((s) => s.clientId === clientId && s.kind === "desktop");
      if (allForClient.length > 0) {
        return {
          needsDisambiguation: true,
          status: "ambiguous",
          reason: `No ${clientInfo.name} session matched project "${project}". Choose from available sessions:`,
          candidates: allForClient.slice(0, 8).map((s) => ({
            sessionKey: s.key,
            sessionId: s.sessionId,
            client: s.clientId,
            title: s.isBlankDraft ? "(Current blank chat)" : s.title,
            isBlankDraft: s.isBlankDraft,
            isCurrentVisible: s.isCurrentVisible,
            project: s.projectName,
            cwd: s.cwd,
            status: s.status,
          })),
        };
      }
    }

    return {
      needsDisambiguation: true,
      status: "ambiguous",
      reason: "Could not identify a unique target desktop session. Specify client ('codex' or 'antigravity') and session.",
      candidates: snap.sessions.filter((s) => s.kind === "desktop").slice(0, 8).map((s) => ({
        sessionKey: s.key,
        sessionId: s.sessionId,
        client: s.clientId,
        title: s.isBlankDraft ? "(Current blank chat)" : s.title,
        isBlankDraft: s.isBlankDraft,
        isCurrentVisible: s.isCurrentVisible,
        project: s.projectName,
        cwd: s.cwd,
        status: s.status,
      })),
    };
  }

  async function checkExactReadiness(snap, args, { future = false } = {}) {
    const session = snap.sessions.find(row => row.key === args.sessionKey
      || (args.sessionId && [row.rawSessionId, row.sessionId].includes(args.sessionId)));
    if (session?.status !== "running" || session.kind !== "desktop") return snap;
    const adapter = adapterMap.get(session.clientId);
    if (!future && !await adapter?.verifyReadyAfterRun?.(session)) return snap;
    return { ...snap, sessions: snap.sessions.map(row => row === session ? { ...row, status: "idle" } : row) };
  }

  async function inspectDeliveryMode({ session, selection, createNewSession, foregroundGrant, catalog, projectReview }) {
    const adapter = adapterMap.get(session?.clientId);
    let needsForeground = true;
    try {
      if (adapter?.willRequireForeground) {
        needsForeground = await adapter.willRequireForeground({ session, selection, createNewSession, catalog, projectReview }) !== false;
      }
    } catch { /* A failed native check cannot authorize a foreground fallback. */ }
    const mode = getExecutionMode();
    return { needsForeground, mode, allowed: !needsForeground || permitsForeground(mode, foregroundGrant) };
  }

  async function prepareDelegation(args = {}, { future = false, projectReview = false } = {}) {
    const snap = await checkExactReadiness(await refreshForTarget(args), args, { future });
    const resolved = resolveSessionTarget(snap, args, { projectReview });
    if (resolved.error) return { status: "error", error: resolved.error };
    if (resolved.needsDisambiguation) return resolved;

    const cleanModel = typeof args.model === "string" ? args.model.trim().slice(0, 120) : "";
    const cleanEffort = typeof args.effort === "string" ? args.effort.trim().slice(0, 120) : "";
    const explicitModel = Boolean(cleanModel || cleanEffort);
    const selection = explicitModel ? { model: cleanModel, effort: cleanEffort } : null;
    const adapter = adapterMap.get(resolved.client.id);

    let modelVerification = explicitModel ? "pending-execution-verification" : "keep-current";
    let catalog = null;
    if (explicitModel) {
      const normEffort = normalizeEffort(cleanEffort);
      if (cleanEffort && !normEffort) {
        return {
          status: "error",
          deliveryStatus: "model_not_verified",
          error: `Unsupported reasoning effort "${cleanEffort}".`,
        };
      }
      if (adapter && typeof adapter.listModels === "function") {
        try {
          catalog = await adapter.listModels(resolved.createNewSession ? null : resolved.session);
        } catch {
          catalog = null;
        }
        if (resolved.client.id === "codex" && catalog?.status === "ok" && Array.isArray(catalog.models)) {
          const available = catalog.models.filter(m => m && m.available !== false);
          if (cleanModel) {
            const matched = available.find(m => [m.id, m.name].some(v => comparable(v) === comparable(cleanModel)));
            if (!matched) {
              return {
                status: "error",
                deliveryStatus: "model_unavailable",
                availableModels: available.map(m => ({ id: m.id, name: m.name, efforts: m.efforts })),
                error: `Codex does not currently advertise model "${cleanModel}".`,
              };
            }
            if (normEffort && Array.isArray(matched.efforts) && matched.efforts.length && !matched.efforts.includes(normEffort)) {
              return {
                status: "error",
                deliveryStatus: "model_unavailable",
                availableModels: available.map(m => ({ id: m.id, name: m.name, efforts: m.efforts })),
                error: `Codex model "${matched.name}" does not support reasoning effort "${normEffort}".`,
              };
            }
            modelVerification = "catalog-verified";
          } else if (normEffort) {
            const curName = catalog.current?.model || resolved.session.currentModel?.model || "";
            const matched = curName ? available.find(m => [m.id, m.name].some(v => comparable(v) === comparable(curName))) : null;
            if (matched && Array.isArray(matched.efforts) && matched.efforts.length && !matched.efforts.includes(normEffort)) {
              return {
                status: "error",
                deliveryStatus: "model_unavailable",
                availableModels: available.map(m => ({ id: m.id, name: m.name, efforts: m.efforts })),
                error: `Codex model "${matched.name}" does not support reasoning effort "${normEffort}".`,
              };
            }
            modelVerification = "catalog-verified";
          }
        } else if (resolved.client.id === "antigravity" && catalog) {
          const unavailable = Array.isArray(catalog.unavailableModels) ? catalog.unavailableModels : [];
          const available = Array.isArray(catalog.models) ? catalog.models : [];
          if (cleanModel) {
            const hitUnavailable = unavailable.find(m => comparable(m.name || m.id) === comparable(cleanModel));
            if (hitUnavailable) {
              return {
                status: "error",
                deliveryStatus: "model_unavailable",
                availableModels: available,
                unavailableModels: unavailable,
                error: `Antigravity model "${hitUnavailable.name || cleanModel}" is currently marked unavailable/disabled.`,
              };
            }
            const hitAvailable = available.find(m => comparable(m.name || m.id) === comparable(cleanModel));
            if (hitAvailable) {
              if (normEffort && Array.isArray(hitAvailable.efforts) && hitAvailable.efforts.length && !hitAvailable.efforts.includes(normEffort)) {
                return {
                  status: "error",
                  deliveryStatus: "model_unavailable",
                  availableModels: available,
                  error: `Antigravity model "${hitAvailable.name}" was not observed to support reasoning effort "${normEffort}".`,
                };
              }
              modelVerification = "cached-verified";
            } else {
              modelVerification = "pending-execution-verification";
            }
          } else {
            modelVerification = "pending-execution-verification";
          }
        }
      }
    }

    const { needsForeground: willSwitchForeground, mode } = await inspectDeliveryMode({
      session: resolved.session, selection, createNewSession: Boolean(resolved.createNewSession), catalog, projectReview,
    });
    if (!future && willSwitchForeground && mode === STRICT) return foregroundRequired();

    const option = session => ({
      client: session.clientId,
      clientLabel: session.clientName,
      sessionKey: session.key,
      sessionId: session.sessionId,
      sessionTitle: session.isBlankDraft ? "" : session.title,
      isBlankDraft: Boolean(session.isBlankDraft),
      isNewSession: Boolean(session.isNewSession),
      project: session.projectName || "",
      cwd: session.cwd || "",
      currentModel: session.currentModel || null,
    });
    const target = option(resolved.session);
    const choices = [target, ...(mode === STRICT || args.sessionKey || args.sessionId || resolved.createNewSession ? [] : snap.sessions.filter(session => session.key !== target.sessionKey
      && session.kind === "desktop" && session.canDelegate
      && !["running", "awaiting_approval"].includes(session.status)
      && snap.clients.some(client => client.id === session.clientId && client.running)).slice(0, 11).map(option))];
    return { confirm: {
      ...target,
      action: "send_agent_message",
      ...(resolved.session.nativeProjectId ? { nativeProjectId: resolved.session.nativeProjectId } : {}),
      bundleId: resolved.client.bundleId,
      model: cleanModel,
      effort: cleanEffort,
      modelVerification,
      willSwitchForeground,
      ...(willSwitchForeground && mode === ASSIST ? { foregroundGrant: "assist" } : {}),
      ...(willSwitchForeground && mode === PREFERRED ? { requestForegroundConsent: true } : {}),
      choices,
      message: resolved.message,
      deliveryMethod: !platformAdapter?.isMac
        ? "unsupported"
        : willSwitchForeground
          ? (mode === STRICT ? "Foreground required; unavailable in strict background mode" : "Foreground assistance required")
          : projectReview ? "Antigravity CLI sandboxed review" : "Codex background queue (no foreground switch)",
    } };
  }

  async function delegateMessage(args = {}) {
    args.signal?.throwIfAborted();
    const projectReview = Boolean(args.projectReviewOnly && args.taskDetails?.goalId
      && args.taskDetails.access === "read_only" && taskStore);
    const isNewSessionHint = Boolean(args.createNewSession || (typeof args.sessionKey === "string" && /^[^:]+:new-session:/.test(args.sessionKey)));
    const snap = await checkExactReadiness(await refreshForTarget(args), args);
    const resolved = resolveSessionTarget(snap, { ...args, createNewSession: isNewSessionHint }, { projectReview });
    if (resolved.error) return { status: "error", stage: "failed", error: resolved.error };
    if (resolved.needsDisambiguation) return resolved;

    if (args.expectedTarget) {
      const targetChecks = resolved.createNewSession
        ? ["key", "projectName"]
        : ["key", "cwd", "projectName", "isBlankDraft", "title"];
      if (args.expectedTarget.nativeProjectId) targetChecks.push("nativeProjectId");
      if (targetChecks.some(k => resolved.session[k] !== args.expectedTarget[k])) {
        return { status: "error", stage: "failed", error: "Session or project changed since confirmation." };
      }
    }
    if (!resolved.session.canDelegate || (resolved.session.kind !== "desktop" && !(projectReview && resolved.session.projectReviewOnly))
        || ["running", "awaiting_approval"].includes(resolved.session.status)) {
      return { status: "error", stage: "failed", error: "Target is busy or unavailable for desktop delivery." };
    }

    const adapter = adapterMap.get(resolved.client.id);
    if (!adapter) return { status: "error", stage: "failed", error: `No adapter registered for ${resolved.client.id}` };

    const initialMode = await inspectDeliveryMode({ session: resolved.session, selection: args.selection,
      createNewSession: Boolean(resolved.createNewSession), foregroundGrant: args.foregroundGrant, projectReview });
    if (!initialMode.allowed || (args.backgroundOnly && initialMode.needsForeground)) return foregroundRequired();
    const needsForeground = initialMode.needsForeground;

    const ax = platformAdapter ? platformAdapter.getAccessibilityStatus({ refresh: true }) : { trusted: false };
    if (needsForeground && !ax.trusted) {
      const denied = ax.status === "denied" || ax.status === undefined;
      return {
        status: "error",
        stage: "failed",
        deliveryStatus: denied ? "needs_accessibility" : "accessibility_unavailable",
        executionStatus: "not_started",
        accessibility: ax,
        error: denied
          ? `macOS Accessibility permission is required for ${ax.appDisplayName || "Character OS"} (${ax.appBundlePath}). Open Workspace → Connections to grant access.`
          : "macOS Accessibility trust currently could not be verified. Recheck Accessibility in Workspace.",
      };
    }

    return enqueueClient(resolved.client.id, async () => {
      const executeTransaction = async () => {
        args.signal?.throwIfAborted();
        const fresh = await checkExactReadiness(await refreshForTarget(args), args);
        const checked = resolveSessionTarget(fresh, { ...args, createNewSession: isNewSessionHint }, { projectReview });
        const failedPreflight = (deliveryStatus, error) => ({ status: "error", stage: "failed", deliveryStatus, error });
        if (checked.error || !checked.session?.canDelegate || (checked.session.kind !== "desktop" && !(projectReview && checked.session.projectReviewOnly))
            || checked.session.key !== resolved.session.key || checked.session.cwd !== resolved.session.cwd
            || checked.session.nativeProjectId !== resolved.session.nativeProjectId
            || checked.session.projectName !== resolved.session.projectName
            || ["running", "awaiting_approval"].includes(checked.session.status)) {
          return failedPreflight("session_unavailable", "The approved project or conversation is busy or no longer verified. Review a new plan.");
        }
        if (args.taskDetails?.access === "write" && checked.session.cwd && fresh.sessions.some(session =>
          session.key !== checked.session.key && ["running", "awaiting_approval"].includes(session.status)
          && sameProject(session.cwd, checked.session.cwd))) {
          return failedPreflight("project_in_use", "Another client is active in this project. Verify that the working tree is free before dispatching a write.");
        }
        const pool = adapter.quotaPoolForModel?.(args.selection?.model || checked.session.currentModel?.model);
        if (args.pool && args.pool !== pool) {
          return failedPreflight("quota_pool_unverified", "The selected model could not be matched to the approved quota pool. Review a new plan.");
        }
        const quota = pool && getDispatchQuota ? await Promise.resolve().then(() => getDispatchQuota({ service: pool }))
          .then(data => data?.services?.find(row => row.id === pool)).catch(() => null) : null;
        const windows = [quota?.shortWindow, quota?.weeklyWindow].filter(window => window?.status === "ok"
          && Number.isFinite(window.remainingPercent) && Date.parse(window.resetAt) > now());
        if (windows.some(window => window.remainingPercent <= 0)) {
          return failedPreflight("quota_exhausted", `The verified quota pool ${pool} is exhausted. Review an alternative rather than changing the approved model.`);
        }
        const finalMode = await inspectDeliveryMode({ session: checked.session, selection: args.selection,
          createNewSession: Boolean(checked.createNewSession), foregroundGrant: args.foregroundGrant, projectReview });
        if (!finalMode.allowed || (finalMode.needsForeground && (!needsForeground || args.backgroundOnly))) return foregroundRequired();
        const mayAssist = finalMode.needsForeground && permitsForeground(getExecutionMode(), args.foregroundGrant);
        args.signal?.throwIfAborted();
        const ts = now();
        let task;
        let outcome;
        const restoreApp = mayAssist && (args.restoreApp || (typeof getRestoreApp === "function" ? getRestoreApp() : null));

        const reportStage = (info) => {
          const nextStage = typeof info === "string" ? info : info?.stage;
          if (!nextStage) return;
          const prev = delegations.get(resolved.session.key);
          if (prev) prev.stage = nextStage;
          if (task) {
            try { taskStore.update(task.taskId, { stage: nextStage }); } catch {}
          }
          if (typeof args.onStage === "function") {
            try { args.onStage({ stage: nextStage, ...(typeof info === "object" ? info : {}) }); } catch {}
          }
        };

        delegations.set(resolved.session.key, {
          stage: "locating",
          locatedAt: ts,
          deliveredAt: 0,
          startedAt: 0,
          completedAt: 0,
          verifiedInConversation: false,
          messagePreview: resolved.message.slice(0, 120),
          error: "",
        });

        try {
          const priorTurnIds = await taskStore?.captureBaseline?.(resolved.session);
          const outputBaseline = args.taskDetails?.outputs?.length
            ? Object.fromEntries((await verifyOutputs(resolved.session.cwd, args.taskDetails.outputs)).map(file => [file.name, file.identity || null]))
            : undefined;
          args.signal?.throwIfAborted();
          const knownIds = snap.sessions.filter(s => s.clientId === resolved.client.id).map(s => s.rawSessionId).filter(Boolean);
          if (resolved.client.id === "antigravity" && !resolved.session.rawSessionId) {
            knownIds.push(...(getAntigravityConversationIds?.() || []).map(row => row.id));
          }
          if (mayAssist && !permitsForeground(getExecutionMode(), args.foregroundGrant)) return foregroundRequired();
          task = taskStore?.begin(checked.session, resolved.message, args.originalRequest || resolved.message, knownIds, {
            priorTurnIds,
            ...(outputBaseline ? { outputBaseline } : {}),
            authorization: { client: resolved.client.id, sessionKey: resolved.session.key,
              cwd: resolved.session.cwd, model: args.selection?.model, effort: args.selection?.effort },
            preflight: { at: ts, quotaPool: pool || null, quotaState: windows.length ? "available" : "unknown" },
            ...(args.taskDetails || {}),
          }, { ...args, checkpoint: args.handoffCheckpoint });
          outcome = await adapter.deliverMessage({
            session: checked.session,
            message: resolved.message,
            selection: args.selection,
            restoreApp,
            createNewSession: Boolean(resolved.createNewSession),
            projectCwd: args.cwd || resolved.session.cwd || "",
            wakeCodex: args.wakeCodex === true,
            projectReview,
            allowForeground: mayAssist,
            onStage: reportStage,
            signal: args.signal,
          });
        } catch (err) {
          outcome = { status: "error", error: task ? "Delivery unconfirmed. Inspect the client before retrying." : err.message };
        }

        let deliveryUncertain = false;
        if (task) {
          const uncertain = ["submit_not_verified", "queue_unconfirmed", "timeout"].includes(outcome?.deliveryStatus) || !outcome?.deliveryStatus;
          deliveryUncertain = uncertain;
          const stage = outcome?.deliveryStatus === "delivered" ? (outcome.transport === "codex-queue" ? "queued" : "delivered") : outcome?.deliveryStatus === "cancelled" ? "cancelled"
            : outcome?.deliveryStatus === "foreground_required" ? "blocked" : uncertain ? "unconfirmed" : "failed";
          taskStore.update(task.taskId, { stage, error: outcome?.error || "",
            deliveryStatus: outcome?.deliveryStatus || "unknown", deliveryTransport: outcome?.transport || null,
            ...(outcome?.deliveryStatus === "delivered" ? { submissionAcknowledgedAt: now() } : {}),
            ...(outcome.wake ? { wake: outcome.wake } : {}),
            execution: { mode: finalMode.mode, transport: outcome?.transport || null,
              foregroundApproved: mayAssist, foregroundSwitches: outcome?.foregroundSwitchCount ?? null,
              spaceSwitches: null, mouseMoves: null, focusRestored: outcome?.focusRestored ?? null,
              deliveryMode: outcome?.deliveryMode ?? null },
            ...(outcome?.selectedModel?.model ? { observedExecution: {
              model: outcome.selectedModel.model, effort: outcome.selectedModel.effort || null, modelSource: "native_selection",
            } } : {}),
          });
          onDispatch();
        }
        if (outcome && outcome.status === "ok" && outcome.deliveryStatus === "delivered") {
          const deliveryMode = outcome.deliveryMode || (outcome.transport === "codex-queue" ? "background" : "foreground");
          const foregroundSwitchCount = Number.isFinite(outcome.foregroundSwitchCount)
            ? outcome.foregroundSwitchCount
            : null;
          delegations.set(resolved.session.key, {
            stage: "delivered",
            clientId: resolved.client.id,
            project: resolved.session.projectName,
            previousKeys: snap.sessions.map(s => s.key),
            wasBlankDraft: Boolean(resolved.session.isBlankDraft || resolved.createNewSession),
            deliveredAt: ts,
            startedAt: 0,
            completedAt: 0,
            deliveryMode,
            foregroundSwitchCount,
            verifiedInConversation: Boolean(outcome.verifiedInConversation),
            messagePreview: resolved.message.slice(0, 120),
            error: "",
          });
          return {
            status: "ok",
            stage: "delivered",
            deliveryStatus: "delivered",
            deliveryMode,
            foregroundSwitchCount,
            executionStatus: "pending_observation",
            taskId: task?.taskId,
            transport: outcome.transport || "desktop",
            focusRestored: Boolean(outcome.focusRestored),
            ...(outcome.focusRestoreReason ? { focusRestoreReason: outcome.focusRestoreReason } : {}),
            ...(outcome.restoredAppBundleId ? { restoredAppBundleId: outcome.restoredAppBundleId } : {}),
            ...(Number.isFinite(outcome.foregroundDurationMs) ? { foregroundDurationMs: outcome.foregroundDurationMs } : {}),
            ...(outcome.selectedModel ? { selectedModel: outcome.selectedModel } : {}),
            ...(outcome.previousSelection ? { previousSelection: outcome.previousSelection } : {}),
            verifiedInConversation: Boolean(outcome.verifiedInConversation),
            composerCleared: Boolean(outcome.composerCleared),
            deliveredAt: new Date(ts).toISOString(),
            client: resolved.client.id,
            clientLabel: resolved.client.name,
            sessionKey: resolved.session.key,
            sessionId: resolved.session.sessionId,
            sessionTitle: resolved.createNewSession
              ? `(New chat in ${resolved.session.projectName})`
              : resolved.session.isBlankDraft ? "(Current blank chat)" : resolved.session.title,
            isBlankDraft: Boolean(resolved.session.isBlankDraft),
            isNewSession: Boolean(resolved.createNewSession),
            project: resolved.session.projectName || "",
            note: outcome.transport === "codex-queue"
              ? (outcome.wake === "manual_wake_required"
                ? "Codex queued the message. Exact native start is pending; opening the existing session may be required."
                : "Codex queued the message in the background. Exact native start is pending.")
              : deliveryMode === "brief_foreground_restored"
                ? "Prompt observed in the desktop conversation. The previous application was restored."
                : "Prompt observed in the desktop conversation. Check the task record for execution evidence.",
          };
        }

        const finalStage = outcome?.deliveryStatus === "cancelled" ? "cancelled" : outcome?.deliveryStatus === "foreground_required"
          ? "blocked" : deliveryUncertain ? "unconfirmed" : "failed";
        const modelError = outcome?.deliveryStatus === "model_not_verified" && outcome.selectedModel?.model
          ? `${outcome.error} The observed selection was ${outcome.selectedModel.model}${outcome.selectedModel.effort ? " / " + outcome.selectedModel.effort : ""}. It can be considered in a new approval.`
          : outcome?.error || "Failed to deliver message to desktop session.";
        delegations.set(resolved.session.key, {
          stage: finalStage,
          deliveredAt: 0,
          startedAt: 0,
          completedAt: 0,
          verifiedInConversation: false,
          messagePreview: resolved.message.slice(0, 120),
          error: outcome?.error || outcome?.deliveryStatus || "Delivery failed",
        });

        return {
          status: "error",
          stage: finalStage,
          taskId: task?.taskId,
          deliveryStatus: outcome?.deliveryStatus || "failed",
          executionStatus: deliveryUncertain ? "pending_observation" : "not_started",
          ...(Number.isFinite(outcome?.foregroundSwitchCount) ? { foregroundSwitchCount: outcome.foregroundSwitchCount } : {}),
          ...(outcome?.focusRestored !== undefined ? { focusRestored: Boolean(outcome.focusRestored) } : {}),
          ...(Array.isArray(outcome?.availableModels) ? { availableModels: outcome.availableModels } : {}),
          ...(Array.isArray(outcome?.unavailableModels) ? { unavailableModels: outcome.unavailableModels } : {}),
          client: resolved.client.id,
          clientLabel: resolved.client.name,
          sessionKey: resolved.session.key,
          error: modelError,
        };
      };

      return needsForeground ? enqueueGuiTransaction(executeTransaction) : executeTransaction();
    });
  }

  function refreshForTarget({ project, cwd, sessionKey }) {
    return refresh({ force: true, project: cwd || project, sessionKeys: sessionKey ? [sessionKey] : undefined });
  }

  return {
    refresh,
    getSnapshot,
    launchClient,
    focusTarget,
    prepareDelegation,
    inspectDeliveryMode,
    openTaskSession,
    getExecutionMode,
    delegateMessage,
    getAccessibilityStatus: (opts) => platformAdapter?.getAccessibilityStatus(opts),
    openAccessibilitySettings: () => platformAdapter?.openAccessibilitySettings(),
    revealAuthorizedAppInFinder: () => platformAdapter?.revealAuthorizedAppInFinder(),
  };
}

module.exports = {
  normalizeClientId,
  createAgentRegistry,
};
