"use strict";

const { projectFromPath } = require("./telemetry/core");
const { sessionRef, turnRef, requestedClient } = require("./agent-integration/agent-identity");
const { publicActivity } = require("./agent-integration/agent-awareness");
const { matches, GROUPS, SORT_METRICS } = require("./telemetry/query");
const { createTaskUsageQuery } = require("./telemetry/task-usage");
const { explicitUsageRange, requestedQuotaWindow, explicitCalendarOrRollingPeriod } = require("./telemetry/query-request");

const text = description => ({ type: "string", description });
const enumText = (description, values) => ({ ...text(description), enum: values });
const quotaSelector = {
  pool: enumText("Exact shared quota pool. For quota_window this is required.", ["codex", "codex-spark", "antigravity-gemini", "antigravity-claude-gpt", "gemini-chat"]),
  window: enumText("Native quota cycle for period=quota_window.", ["short", "weekly"]),
  reset_at: text("Optional exact reset timestamp from an observed past quota window, or omit for current."),
  account: text("Optional opaque verified subscription account reference from a prior quota result."),
  plan: text("Native plan label such as plus, only with quota_window. Independent API is not a plan."),
};
const windowArgs = {
  period: enumText("Default today. 7d is seven local calendar dates including today; rolling_7d is trailing 168 hours; calendar_week starts Monday locally. quota_window uses a real provider reset. Explicit start and end take precedence over calendar periods.",
    ["today", "yesterday", "1m", "5m", "15m", "1h", "6h", "1d", "7d", "30d", "rolling_7d", "calendar_week", "custom", "quota_window"]),
  start: text("Custom inclusive start, local YYYY-MM-DD or timezone-qualified ISO timestamp."),
  end: text("Custom exclusive end, local YYYY-MM-DD or timezone-qualified ISO timestamp."),
  client: text("Exact client ID (e.g. codex-desktop) or family (codex, antigravity, character). Omit for all."),
  model: text("Exact recorded model ID."),
  effort: text("Exact recorded reasoning effort."),
  project: text("Exact project ID from a grouping or a project basename explicitly provided by the user. Never pass a file path."),
  session: text("Exact opaque Telemetry sessionId, or a native session ID with a specific client."),
  turn_id: text("Exact opaque turn reference, or a native turn ID together with its session."),
  tier: enumText("Recorded native service tier.", ["standard", "fast", "other"]),
  ...quotaSelector,
};
const pageArgs = {
  limit: { type: "integer", minimum: 1, maximum: 16, description: "Maximum items per page (default 8; request pages capped at 10)." },
  offset: { type: "integer", minimum: 0, description: "Use a prior nextOffset for the same window and filters." },
};
const shareProjectNames = {
  type: "boolean",
  description: "Only when a user asks for project names. The app previews names and asks before sending them to the configured model.",
};
const currentStages = new Set(["dispatching", "locating", "switching_model", "queued", "delivered", "unconfirmed", "started", "awaiting_approval"]);
const status = (error) => ({ status: "error", error });

function tool(name, description, properties, execute, prepareConfirmation) {
  return { name, description, parameters: { type: "object", properties, additionalProperties: false },
    timeoutMs: 10_000, retryRead: true, execute, ...(prepareConfirmation ? { prepareConfirmation } : {}) };
}

function telemetrySessionId(session) {
  return sessionRef(session.clientId, session.rawSessionId);
}

function taskMetadata(task) {
  return {
    taskId: task.taskId,
    client: task.client,
    stage: task.stage,
    sentAt: new Date(task.sentAt).toISOString(),
    projectId: projectFromPath(task.cwd).projectId ?? null,
    sessionId: telemetrySessionId({ clientId: task.client, rawSessionId: task.sessionId }),
    resultAccess: task.hasResult ? "available_after_user_approval_via_get_task_result" : "unknown",
  };
}

function withProjectNames(run, namesFor) {
  return async (args, ctx) => {
    const result = await run(args, ctx);
    if (result.status === "error" || args.include_project_names !== true) return result;
    const projectNames = namesFor(result);
    const names = Object.entries(projectNames);
    if (!names.length) return result;
    return { confirm: {
      action: "share_telemetry_project_names",
      message: names.map(([id, name]) => `${id.slice(0, 8)} · ${name}`).join("\n"),
      telemetryResult: { ...result, projectNames },
    } };
  };
}

function approvedResult(_args, { confirmation } = {}) {
  return confirmation?.telemetryResult ?? status("Project names require user approval.");
}

function createTelemetryTools({ telemetry, getLive, getRegistrySnapshot, taskStore, getQuota, getQuotaAnalysis, getQuotaWindow, getTurnDebit, awareness }) {
  const { query } = telemetry;
  function bindUsage(run, { nativeScope = false } = {}) {
    return (input = {}, ctx) => {
      const { quotaWindow: _ignored, requestRange: _ignoredRange, ...args } = input;
      const request = ctx?.originalRequest;
      const namedClients = [...new Set(String(request || "").toLowerCase().match(/\b(?:codex|antigravity)\b/g) || [])];
      const requested = requestedClient(args.client || (namedClients.length === 1 && namedClients[0]), request);
      if (requested) args.client = requested;
      const quota = requestedQuotaWindow(request);
      const explicit = args.start !== undefined || args.end !== undefined;
      if (args.period === "quota_window") {
        if (explicit) return status("Choose quota_window or explicit start/end. A native quota window uses the observed provider reset.");
        const selection = getQuotaWindow?.({ ...quota, ...args });
        if (!selection) return status("Real quota window resolution is unavailable.");
        if (selection.status !== "ok") return selection;
        if (!selection.verified) return { status: "error", code: "quota_account_unverified", window: selection.window,
          error: "A window is visible but its subscription account is not linked to local usage. Use an unscoped client query only for separate client totals." };
        const { from, to, latest, window } = selection;
        Object.assign(args, { period: "custom", start: new Date(from).toISOString(), end: new Date(to).toISOString(),
          account: latest.account, profile: latest.scope, pool: window.pool, quotaWindow: window });
      } else {
        if (args.plan || args.window || args.reset_at) return status("Use period=quota_window with a plan or native reset selector.");
        if (quota && ["7d", "rolling_7d", "30d", "calendar_week"].includes(args.period) && !explicit && !explicitCalendarOrRollingPeriod(request)) {
          return { status: "error", code: "quota_window_required", error: "Calendar periods do not match observed provider quota windows.",
            retryWith: { period: "quota_window", ...quota }, alternative: { tool: "query_quota_intelligence", view: "window", ...quota } };
        }
        const range = !quota && !explicit && explicitUsageRange(request);
        if (range && (!nativeScope || !args.scope || ["session", "project", "interval"].includes(args.scope))) {
          Object.assign(args, range, { period: "custom", requestRange: "explicit_user_text" });
        }
      }
      if (!nativeScope) {
        const opaque = /^[a-f0-9]{32}$/i;
        if (args.session && !opaque.test(args.session)) {
          args.session = sessionRef(args.client?.split("-")[0], args.session);
          if (!args.session) return status("Use an opaque session reference or supply the native session ID with its client.");
        }
        if (args.turn_id && !opaque.test(args.turn_id)) {
          args.turn_id = turnRef(args.session, args.turn_id);
          if (!args.turn_id) return status("Use an opaque turn reference or supply a session with the native turn ID.");
        }
      }
      const decorate = result => !result.coverage && !args.quotaWindow ? result : ({ ...result,
        ...(args.quotaWindow ? { quotaWindow: args.quotaWindow } : {}),
        ...(args.requestRange ? { requestRange: args.requestRange } : {}) });
      const result = run(args, ctx);
      return result?.then ? result.then(decorate) : decorate(result);
    };
  }
  const summarize = bindUsage(args => query.summary(args, getLive()));
  const history = bindUsage(args => query.usage({ ...args, view: args.view ?? "trend" }));
  const historyNames = result => [result.groupBy].flat().includes("project")
    ? query.projectNames(result.items.map(item => typeof item.key === "object" ? item.key?.project : item.key)) : {};

  async function work(args) {
    const options = Object.fromEntries([...Object.keys(windowArgs), "profile"].filter(key => args[key] !== undefined).map(key => [key, args[key]]));
    const usage = query.usage({ ...options, view: "groups", group_by: "agent", limit: 4 });
    if (usage.status === "error") return usage;
    const projects = query.usage({ ...options, view: "groups", group_by: "project", limit: 6 });
    const [registryResult, quotaResult] = await Promise.allSettled([getRegistrySnapshot(), getQuota({ service: "all" })]);
    const registry = registryResult.status === "fulfilled" ? registryResult.value : null;
    const quota = quotaResult.status === "fulfilled" ? quotaResult.value : null;
    const { from, toExclusive } = usage.coverage;
    const start = Date.parse(from);
    const end = Date.parse(toExclusive);
    const inInterval = at => at >= start && at < end;
    const occurred = new Set(usage.items.filter(item => item.usageRecords > 0).map(item => item.key));
    const live = getLive();
    const working = live.items.filter(item => inInterval(item.at) && matches(item, options)
      && (item.active || ["waiting", "generating", "tools"].includes(item.generationPhase)));
    for (const item of working) occurred.add(item.agent);
    const sessions = (registry?.sessions ?? []).filter(session => !session.isBlankDraft
      && matches({ client: session.clientId, agent: session.clientId, ...projectFromPath(session.cwd),
        project: session.projectName || projectFromPath(session.cwd).project, sessionId: telemetrySessionId(session),
        model: session.model, effort: session.effort }, options));
    const relevant = sessions.filter(session => inInterval(session.updatedAt)
      || session.status === "running" || session.status === "awaiting_approval");
    for (const session of relevant) {
      if (inInterval(session.updatedAt) && !["idle", "resumable", "unknown", "ready"].includes(session.status)) {
        occurred.add(session.clientId);
      }
    }
    let tasks;
    try {
      tasks = taskStore.list().filter(task => matches({
        client: task.client, agent: task.client, ...projectFromPath(task.cwd), project: task.project,
        sessionId: telemetrySessionId({ clientId: task.client, rawSessionId: task.sessionId }),
        model: task.model, effort: task.effort,
      }, options));
    } catch {
      tasks = null;
    }
    const cohort = tasks?.filter(task => inInterval(task.sentAt)) ?? [];
    for (const task of cohort) {
      if (["started", "awaiting_approval", "completed", "reply_observed", "interrupted"].includes(task.stage)) occurred.add(task.client);
    }
    const byStage = tasks && Object.fromEntries(["completed", "failed", "awaiting_approval", "started", "reply_observed", "interrupted"]
      .map(stage => [stage, cohort.filter(task => task.stage === stage).length]));
    const current = tasks?.filter(task => currentStages.has(task.stage)) ?? [];
    const { tokens, reportedTotalMinusInputAndOutput, cacheHitRate, cacheCoverage, items: byAgent, sources, basis } = usage;
    const requestedClient = typeof options.client === "string" ? options.client.trim().toLowerCase() : "";
    return {
      status: "ok", coverage: usage.coverage,
      activity: { agentsObserved: [...occurred],
        basis: "Recorded usage, recent live session events and observed delegation stages. Registry and quota state describe the current snapshot.",
        currentRegistryAt: registry?.updatedAt ? new Date(registry.updatedAt).toISOString() : null,
        clientStates: (registry?.clients ?? []).filter(client => !requestedClient || requestedClient === "all"
          || client.id === requestedClient || requestedClient.startsWith(client.id + "-"))
          .map(client => ({ id: client.id, status: client.status, running: Boolean(client.running) })),
        projectsByRecordedTokens: projects.items.filter(item => item.key),
        sessions: relevant.sort((a, b) => Number(b.status === "running" || b.status === "awaiting_approval")
            - Number(a.status === "running" || a.status === "awaiting_approval") || b.updatedAt - a.updatedAt).slice(0, 8)
          .map(session => ({
            client: session.clientId, sessionId: telemetrySessionId(session), projectId: projectFromPath(session.cwd).projectId ?? null,
            status: session.status, updatedAt: session.updatedAt ? new Date(session.updatedAt).toISOString() : null,
            ...(args.include_session_refs === true && session.kind === "desktop" && session.rawSessionId
              ? { historyAccess: "requires_user_approval_via_read_session_history", sessionKey: session.key } : {}),
          })),
      },
      tasks: {
        source: tasks ? "delegation_ledger" : "unavailable",
        timeBasis: "Filtered by dispatch time. Current unsettled tasks can have been dispatched before the selected interval. Only observed task status establishes completion. A reply observed is not completion.",
        inPeriodCount: tasks ? cohort.length : null, byStage, currentCount: tasks ? current.length : null,
        current: current.slice(0, 6).map(taskMetadata),
        recentOutcomes: cohort.filter(task => !currentStages.has(task.stage)).slice(0, 6).map(taskMetadata),
      },
      usage: { tokens, reportedTotalMinusInputAndOutput, cacheHitRate, cacheCoverage, byAgent, sources, basis },
      quota: { asOf: quota?.timestamp ?? null, services: quota?.services ?? null,
        basis: "Current service quota snapshots, independent of history and token totals. Use reset time and stale/unknown labels. Verify model availability via list_agent_models when needed." },
    };
  }

  function workNames(result) {
    const ids = [
      ...result.activity.projectsByRecordedTokens.map(project => project.key),
      ...result.activity.sessions.map(session => session.projectId),
      ...result.tasks.current.map(task => task.projectId),
      ...result.tasks.recentOutcomes.map(task => task.projectId),
    ];
    return query.projectNames([...new Set(ids.filter(Boolean))].slice(0, 12));
  }

  const taskUsage = createTaskUsageQuery({ telemetry, getRegistrySnapshot, getLive, taskStore, getTurnDebit, locateTurn: awareness?.locate });
  const tools = [
    tool("get_task_usage",
      "Find and calculate actual token usage for an active Agent run, latest turn, exact task or native turn, entire session, interval or project. Use scope=turn for a follow-up about a previously identified turn. Use scope=current only for work now running, or last_finished for the latest completed turn. Use codex-cli or codex-desktop when the user names that client. Cache hit rate uses total input as its denominator. totalExcludingCachedInput subtracts cached input from the reported total. Unknown or estimated attribution must be disclosed.",
      {
        ...windowArgs,
        scope: enumText("Current run, latest native turn, last finished even when idle, exact turn/task, entire session, project or interval.",
          ["current", "latest", "last_finished", "turn", "session", "project", "interval"]),
        client: windowArgs.client,
        session: text("Exact native or opaque session reference, if known."),
        task_id: text("An exact Character OS delegation or project goal ID, if known."),
        turn_id: text("An exact native or returned opaque turn reference, if known."),
        project: text("Explicit project path, project label or opaque project ID. The tool returns only opaque project references."),
      }, bindUsage(taskUsage, { nativeScope: true })),
    tool("get_telemetry_summary",
      "Read recorded local token usage, cache hit rate, request/step counts, latest usage, measured generation and TTFT, and current activity. Call only for a relevant user request. Null means unknown.",
      windowArgs, summarize),
    tool("query_telemetry_history",
      "Use for filtered historical totals, API-equivalent reference values, and grouped model, effort, or session comparisons. Reference price is not a bill. Give exact start and end for explicit dates, or quota_window with pool/window for a native allowance cycle. Inspect returned coverage and filters before using totals. Use the quota tool's window view for capacity, not a rolling usage extrapolation.",
      { ...windowArgs, ...pageArgs,
        view: enumText("Use summary for one interval total; default trend. Requests can include counter deltas or transcript steps.", ["summary", "trend", "groups", "requests"]),
        group_by: { anyOf: [enumText("Single grouping dimension.", Object.keys(GROUPS)),
          { type: "array", items: { type: "string", enum: Object.keys(GROUPS) }, minItems: 1, maxItems: 3 }] },
        sort_by: enumText("Sort metric when view=groups; defaults to reported total.", SORT_METRICS),
        mode: enumText("Trend display, default interval.", ["interval", "cumulative"]),
        bucket: enumText("Optional trend granularity, enlarged automatically to bound result size.", ["5s", "15s", "1m", "5m", "10m", "1h", "1d"]),
        include_project_names: shareProjectNames },
      approvedResult, withProjectNames(history, historyNames)),
    tool("query_generation_metrics",
      "Read real completed generation timing, model/effort comparisons, highest request average and TTFT. View=requests returns timed request-level samples. Rates with different bases are not directly comparable. Live SSE observations and in-flight estimates are current and separate from completed averages.",
      { ...windowArgs, ...pageArgs,
        metric: enumText("Isolate a rate definition. Default any; rates are kept in separate groups.", ["any", "model", "decode", "visible", "reasoning"]),
        group_by: enumText("Split averages for a performance comparison within compatible bases.", ["model", "effort", "model_effort"]),
        view: enumText("Default summary. Requests show output counts and measured duration for each sample.", ["summary", "requests"]),
        include_live: { type: "boolean", description: "Include separate current observations (default true); not part of historical aggregates." } },
      bindUsage(args => query.generation({ ...args, view: args.view === "summary" ? undefined : args.view }, getLive()))),
    tool("get_work_summary",
      "Combine observed Agent/session activity, persisted task states, recent outcomes, recorded token usage and current service quotas. Query for a user-requested work report. Use get_task_result or read_session_history with confirmation to inspect actual content. Do not infer completion from usage or a reply. Useful when advising which model/agent to use next, with model availability checked separately.",
      { ...windowArgs, include_project_names: shareProjectNames,
        include_session_refs: { type: "boolean", description: "Include verified desktop session keys only when the user asked to inspect a transcript using the approval-gated read_session_history." } },
      approvedResult, withProjectNames(bindUsage(work), workNames)),
  ];
  if (awareness) {
    tools.unshift(tool("get_agent_activity",
      "Read a real current, latest or last finished Codex or Antigravity turn, even if the user initiated it directly and the app is idle. Returns linked native and telemetry IDs, progress, local times, model, recorded usage and whether an answer exists. Read actual answer text via read_session_history with its existing permission. Use scope=last_finished for 刚刚结束, or scope=turn to reuse this chat's exact reference. Do not use the latest telemetry record as a proxy for the latest turn.",
      { client: enumText("Choose codex-cli or codex-desktop when the user specifies the surface, or codex for both.",
          ["codex", "codex-cli", "codex-desktop", "antigravity"]),
        session: text("Native or telemetry session reference, if the user specified one."),
        turn_id: text("Native or telemetry turn reference, if known."),
        scope: enumText("Default latest. Ask for last_finished when the user means the last completed turn.", ["current", "latest", "last_finished", "turn"]) },
      async (args, ctx) => {
        const result = await awareness.locate(args, ctx);
        if (result.status !== "ok") return result;
        const usage = await taskUsage({ client: result.identity.client, scope: "turn" }, { ...ctx, nativeTarget: result });
        return { ...publicActivity(result), usage: { attribution: usage.attribution, tokens: usage.tokens, scope: usage.scope,
          cacheHitRate: usage.cacheHitRate, cacheCoverage: usage.cacheCoverage,
          totalExcludingCachedInput: usage.totalExcludingCachedInput,
          usageRecords: usage.usageRecords, reason: usage.reason, lastUsageAt: usage.lastUsageAt, quota: usage.quota } };
      }));
  }
  if (getQuotaAnalysis) {
    tools.push(tool("query_quota_intelligence",
      "Use view=window for the actual current or specified subscription reset cycle, aligned observed debit and usage, full and remaining capacity, and a workload-based 30-day weekly equivalent. Use history or compare for historical comparable cohorts. Unknown fields must stay unknown. Never combine short and weekly limits, or extrapolate monthly capacity from daily spend.",
      {
        pool: enumText("Select exact pool or provider family.", ["all", "codex", "codex-spark", "antigravity",
          "antigravity-gemini", "antigravity-claude-gpt", "gemini-chat"]),
        window: enumText("Quota reset period.", ["all", "short", "weekly"]),
        view: enumText("Window uses a single exact pool and short/weekly duration. Other views analyze cohorts.", ["summary", "models", "history", "compare", "window"]),
        account: quotaSelector.account, plan: quotaSelector.plan, reset_at: quotaSelector.reset_at,
        metric: enumText("Historical metric, default newWork. taskSpend uses exactly attributed completed task debits.",
          ["gross", "uncached", "output", "newWork", "apiReference", "taskSpend"]),
        model: { type: "string", description: "Exact model identifier observed in telemetry." },
        effort: { type: "string", description: "Exact recorded reasoning effort." },
        tier: enumText("Native Codex service tier.", ["standard", "fast", "other"]),
        task_type: { type: "string", description: "Declared goal capability or review step, when available." },
        days: { type: "integer", minimum: 1, maximum: 365, description: "Observation interval in days, default 30." },
        compare_days: { type: "integer", enum: [7, 30, 90], description: "Length of each comparison cohort." },
        baseline_end: { type: "string", description: "Optional end date of a fixed historical comparison window, ISO 8601." },
        expected_tokens: { type: "integer", minimum: 1, description: "Gross token budget for a similar workload." },
        limit: { type: "integer", minimum: 1, maximum: 4, description: "Maximum cohorts per window." },
      }, (args, ctx) => {
        const selection = requestedQuotaWindow(ctx?.originalRequest);
        if (selection && [undefined, "summary", "window"].includes(args.view) && !args.model && !args.effort && !args.tier) {
          return getQuotaAnalysis({ ...args, ...selection, view: "window" });
        }
        return getQuotaAnalysis(args);
      }));
  }
  return Object.fromEntries(tools.map(item => [item.name, item]));
}

function isTaskUsageRequest(text, { hasTurnReference = false } = {}) {
  if (/\bget_task_usage\b/i.test(text)) return true;
  if (/\bquery_quota_intelligence\b/i.test(text)) return false;
  const usage = /tokens?|用量|消耗|花了|耗了|耗费|耗費|资源成本|資源成本|用[了掉]|(?:占|用了).{0,10}多少|spent|consum(?:e|ption)|burn/i.test(text);
  const scope = /任务|任務|回合|会话|會話|项目|專案|执行|執行|(?:一|这|這|上|那|每|单|單)一?[轮輪]|剛才|刚才|task|turn|session|project|run\b|running|delegat/i.test(text);
  const breakdown = hasTurnReference && /缓存|緩存|快取|\bcach(?:e|ed|ing)\b/i.test(text)
    && (usage || /多少|比例|占比|比率|percent|how (?:many|much)|ratio|remaining/i.test(text));
  return ((usage && scope) || breakdown)
    && !/容量|缩[水减]|縮[水減]|等效容量|长期变化|長期變化|per percentage point|shrink|capacity/i.test(text);
}

function isQuotaAnalysisRequest(text) {
  if (/\bquery_quota_intelligence\b/i.test(text)) return true;
  const quota = /quota|allowance|subscription|配额|配額|额度|額度|订阅|訂閱/i.test(text);
  return quota && /capacity|shrink|shrunk|reduc|cut\b|efficien|equiv|samples?|tokens?|remaining work|spend|trend|value|compare|容量|缩水|縮水|效率|等效|样本|樣本|消耗|置信|可信|趋势|趨勢|还能|還能|价值|價值|性价比|性價比|比较|比較/i.test(text);
}

function isUsageHistoryRequest(text) {
  return /\bquery_telemetry_history\b/i.test(text) ||
    (/\btokens?\b|用量|消耗|非缓存输入|非快取輸入|\b(?:cost|usage|spend|uncached input|output tokens)\b|费用|費用|API\s*等效/i.test(text)
      && /历史|歷史|统计|統計|比较|比較|最近|过去|過去|昨天|今天|区间|區間|分别|分別|趋势|趨勢|\b(?:between|from|today|yesterday|compare|history|last|breakdown)\b/i.test(text));
}

module.exports = { createTelemetryTools, isQuotaAnalysisRequest, isTaskUsageRequest, isUsageHistoryRequest };
