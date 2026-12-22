"use strict";

// Presentation only. Translates real MAS MessageBus records & committed Runtime events
// into modern Team Chat cards, human-readable Activity milestones, and canvas Replay frames.
// Never fabricates member chats from low-level runtime events.
window.createStudioObserver = function ({ sheet, state, current, t, L, ic, b, esc, field, select, check, note, row, details, modal, call, refresh,
  preview, render, readOnly, statusText, date, roleFor, plan, messageRow }) {
  const short = id => id?.slice(0, 8) || "—";
  const unknown = () => t("obsUnknown");
  const line = (label, value) => '<div class="kv"><span>' + esc(t(label)) + '</span><strong>' + esc(value ?? unknown()) + '</strong></div>';
  const fold = (title, body) => '<details class="fold"><summary>' + esc(title) + '</summary><div class="fold-body">' + body + '</div></details>';
  const run = () => current().run;
  const tasks = id => run().tasks.filter(v => v.recipient === id);
  const branch = task => current().hybrid?.branches.find(x => x.id === task.taskId);
  const fmtClock = at => {
    if (!at) return "";
    const d = new Date(at);
    return String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
  };

  const humanFailure = code => ({
    MAX_AGENT_ROUNDS: {
      title: L("成员执行轮次达到上限，任务提前中止", "Member reached maximum reasoning rounds"),
      desc: L("该成员在限定回合内未能完成全部工具或推理步骤。你可以查看诊断详情、拆分任务或调整角色 Prompt 后重新启动。", "The member could not finish within the configured round limit. Inspect diagnostics, split the task, or refine the prompt before re-running."),
    },
    AUTH_FAILED: {
      title: L("AI 凭据鉴权失败，无法继续调用模型", "AI authentication failed"),
      desc: L("请检查「设置 → 模型与 API」中的密钥或本机客户端登录状态后重试。", "Check your API key under Settings → Models & API or local client sign-in."),
    },
    QUOTA_EXHAUSTED: {
      title: L("可用额度不足，任务已中断", "Quota exhausted"),
      desc: L("当前绑定的订阅或 API 额度已耗尽。可切换其他可用 AI 或等待额度重置。", "The bound subscription or API quota is exhausted. Switch AI or wait for reset."),
    },
    NETWORK_ERROR: {
      title: L("网络连接中断，请求未完成", "Network connection interrupted"),
      desc: L("与模型服务端的连接中断。确认网络正常后可查看是否支持安全恢复。", "Connection to the model provider was interrupted. Check connectivity and resume if safe."),
    },
    STREAM_INTERRUPTED: {
      title: L("模型流式输出中途断开", "Model stream interrupted"),
      desc: L("响应流在完成前意外终止，当前状态已安全保存。", "The response stream ended unexpectedly before completion. State is preserved."),
    },
    MODEL_PROVIDER_FAULT: {
      title: L("模型服务端返回异常", "Model provider returned an error"),
      desc: L("上游模型服务暂时不可用或返回错误，可稍后重试或切换其他模型。", "Upstream provider returned an error. Retry later or switch to another model."),
    },
    TOOL_OUTCOME_UNCERTAIN: {
      title: L("工具执行结果未确认，已安全暂停", "Tool outcome uncertain — paused safely"),
      desc: L("为防止重复产生副作用，系统已阻断自动重试，请先核对外部状态后再决定是否继续。", "To avoid duplicate side effects, automatic retry is blocked until you verify external state."),
    },
    BUDGET_EXHAUSTED: {
      title: L("项目或角色调用预算已用尽", "Call budget exhausted"),
      desc: L("已达到设定的调用上限，可在项目设置或角色高级设置中调高预算后重新运行。", "Configured call limit was reached. Increase budget in settings to re-run."),
    },
  })[code] || {
    title: L("运行未能顺利完成", "Run did not complete"),
    desc: L("部分成员在执行过程中遇到阻塞或异常。点击「诊断详情」可查看底层原因。", "One or more members encountered an issue during execution. Open Diagnostics for technical details."),
  };

  const status = task => {
    const br = branch(task);
    if (["completed", "failed", "cancelled", "superseded"].includes(task.state)) return task.state;
    if (br?.reason === "OUTCOME_UNKNOWN") return "external-unknown";
    if (br?.reason === "external-running") return br.reason;
    const scope = current().execution?.scopes.find(s => s.taskId === task.taskId);
    if (scope?.stop) return "stop-requested";
    if (scope?.holds.length) return "user-paused";
    if (task.state === "awaiting-approval") return task.state;
    if (current().execution?.paused || run().state === "paused") return "paused";
    if (current().handoffs?.some(h => h.source.task === task.taskId && !h.target &&
      !["cancelled", "failed", "succeeded"].includes(h.state))) return "obsTransfer";
    return br?.reason || task.failure || task.state;
  };
  const label = s => s === "obsTransfer" ? t(s) : statusText(s) || unknown();
  function primary(id) {
    const list = tasks(id);
    return list.find(x => x.state === "awaiting-approval") || list.find(x => ["running", "awaiting-native"].includes(x.state)) ||
      list.find(x => x.state === "pending") || list.find(x => ["blocked", "failed"].includes(x.state)) || list.at(-1);
  }
  function node(a) {
    const task = primary(a.id);
    const code = task ? status(task) : a.state;
    return {
      title: task ? label(code) : current().hybrid ? t(current().hybrid.branches.some(x => x.role === a.binding.key) ? "hybridMoved" : "hybridStandby") : label(code),
      status: task && !["running", "completed", "failed", "cancelled", "paused"].includes(code) ? "waiting" : code,
    };
  }

  // Snapshot topology comes from evolution history. Project only committed task events
  // up to the selected replay sequence; never infer success from an external session.
  function frame() {
    const r = run(), index = state.replayIndex;
    if (!r || state.dock !== "dock.replay" || index == null || index >= r.events.length - 1) return null;
    const work = new Map();
    for (const e of r.events.slice(0, index + 1)) {
      if (e.type === "task.created") work.set(e.taskId, { agent: e.agentId, state: e.stage || "pending", holds: new Set() });
      for (const id of e.taskIds || []) {
        const task = work.get(id);
        if (!task) continue;
        if (e.type === "execution.pause") task.holds.add(e.scope);
        if (e.type === "execution.resume") task.holds.delete(e.scope);
        if (e.type === "execution.cancel") task.state = "stopping";
      }
      const x = work.get(e.taskId);
      if (!x) continue;
      switch (e.type) {
        case "task.reassigned": x.agent = e.agentId; x.state = "pending"; break;
        case "task.settled": x.state = e.stage; x.holds.clear(); break;
        case "task.blocked": case "branch.interrupted": case "branch.wait": x.state = e.failure || "blocked"; break;
        case "branch.recovered": case "tool.approval-decided": x.state = "pending"; break;
        case "attempt.started": x.state = "running"; break;
        case "tool.approval-requested": x.state = "awaiting-approval"; break;
        case "task.replaced": x.state = "superseded"; break;
      }
    }
    const owners = new Map();
    for (const x of work.values()) {
      const code = x.holds.size ? "paused" : x.state;
      if (!owners.has(x.agent) || code === "running" || owners.get(x.agent).status === "completed")
        owners.set(x.agent, { title: label(code), status: code });
    }
    return id => owners.get(id) || { title: t("obsIdle"), status: "pending" };
  }

  function nameOfActor(id) {
    if (!id) return "";
    if (id === "human" || id === "user") return L("你", "You");
    const roleId = roleFor(id) || id;
    return current().revision?.roles?.find(x => x.id === roleId)?.name
      || current().project?.roles?.find(x => x.id === roleId)?.name
      || short(id);
  }

  const NOISE_EVENTS = new Set([
    "model.request", "model.response", "context.built", "harness.checkpoint",
    "harness.round", "harness.subtasks-consumed", "harness.waiting-subtasks", "message.consumed",
  ]);

  function describeEvent(e) {
    const r = run();
    const who = e.agentId ? nameOfActor(e.agentId) : "";
    const taskObj = e.taskId ? r?.tasks?.find(x => x.taskId === e.taskId) : null;
    const taskName = taskObj?.name || "";
    switch (e.type) {
      case "run.started": return { level: "info", icon: "play", text: L("团队已启动运行", "Team run started") };
      case "run.completed": return { level: "ok", icon: "check", text: L("全部任务已完成", "All tasks completed") };
      case "run.failed": return { level: "error", icon: "alert", text: L("运行因异常中止", "Run stopped due to an error") };
      case "run.cancelled": return { level: "warn", icon: "x", text: L("运行已取消", "Run cancelled") };
      case "task.created": return { level: "info", icon: "target", text: L(`向 ${who || "成员"} 分配了任务${taskName ? `「${taskName}」` : ""}`, `Assigned task${taskName ? ` “${taskName}”` : ""} to ${who || "member"}`) };
      case "attempt.started": return { level: "info", icon: "play", text: L(`${who || "成员"} 开始执行${taskName ? `「${taskName}」` : "任务"}`, `${who || "Member"} started${taskName ? ` “${taskName}”` : " working"}`) };
      case "task.settled": {
        const ok = e.stage === "completed";
        return {
          level: ok ? "ok" : "error",
          icon: ok ? "check" : "alert",
          text: ok
            ? L(`${who || "成员"} 完成了${taskName ? `「${taskName}」` : "任务"}`, `${who || "Member"} completed${taskName ? ` “${taskName}”` : " the task"}`)
            : L(`${who || "成员"} 执行未通过（${humanFailure(e.failure).title}）`, `${who || "Member"} failed (${humanFailure(e.failure).title})`),
        };
      }
      case "task.blocked": case "branch.interrupted": case "branch.wait":
        return { level: "warn", icon: "alert", text: L(`${who || "成员"} 暂时阻塞或等待资源`, `${who || "Member"} paused or waiting for resources`) };
      case "branch.recovered":
        return { level: "ok", icon: "refresh", text: L(`${who || "成员"} 已恢复继续执行`, `${who || "Member"} resumed execution`) };
      case "tool.approval-requested":
        return { level: "warn", icon: "lock", text: L(`${who || "成员"} 请求工具操作审批`, `${who || "Member"} requested tool approval`) };
      case "tool.approval-decided":
        return { level: "info", icon: "check", text: L(`工具审批已处理`, `Tool approval decided`) };
      case "execution.pause":
        return { level: "warn", icon: "pause", text: L("运行已暂停", "Run paused") };
      case "execution.resume":
        return { level: "ok", icon: "play", text: L("运行已恢复", "Run resumed") };
      case "execution.cancel":
        return { level: "warn", icon: "x", text: L("已请求停止运行", "Stop requested") };
      case "human.guidance":
        return { level: "info", icon: "user", text: L(`已向 ${who || "团队"} 发送人工指导`, `Sent guidance to ${who || "team"}`) };
      case "result.published":
        return { level: "ok", icon: "box", text: L(`${who || "成员"} 提交了阶段成果`, `${who || "Member"} published a result`) };
      case "evolution.applied":
        return { level: "info", icon: "layers", text: L(`运行期组织结构已更新至 v${e.liveVersion || ""}`, `Live team structure updated to v${e.liveVersion || ""}`) };
      case "message.sent":
        return null; // Real member messages belong in the Team Chat tab, not duplicated as raw events
      default:
        if (NOISE_EVENTS.has(e.type)) return null;
        if (e.type?.startsWith("handoff.")) return { level: "info", icon: "refresh", text: L("任务交接状态已更新", "Task handoff updated") };
        return e.activity ? { level: "info", icon: "activity", text: `${who ? who + " · " : ""}${e.activity}` } : null;
    }
  }

  function classifyMessage(m) {
    const type = String(m.type || "");
    if (type === "human-guidance") return { kind: "guide", label: L("人工指导", "Your guidance"), icon: "user" };
    if (type === "task-request") return { kind: "assign", label: L("任务指派", "Assignment"), icon: "target" };
    if (type === "information-request") return { kind: "discuss", label: L("讨论", "Discussion"), icon: "chat" };
    if (type === "rework") return { kind: "rework", label: L("返工要求", "Rework"), icon: "refresh" };
    if (type === "audit") return { kind: "audit", label: L("审计意见", "Audit"), icon: "shield" };
    return { kind: "report", label: L("汇报", "Report"), icon: "check" };
  }

  function collectComms(replay) {
    const r = run();
    if (!r) return [];
    const limitAt = replay && state.replayIndex != null ? (r.events[state.replayIndex]?.at ?? Infinity) : Infinity;
    const msgList = [];

    // 1. Real MessageBus messages only
    for (const m of r.messages || []) {
      if (m.at && m.at > limitAt) continue;
      const body = typeof m.body === "string" ? m.body : (m.body ? JSON.stringify(m.body) : "");
      if (!body.trim()) continue;
      const recipients = (m.recipients || []).map(x => nameOfActor(x.id)).filter(Boolean);
      const taskObj = m.taskId ? r.tasks?.find(x => x.taskId === m.taskId) : null;
      const art = m.taskId ? r.artifacts?.find(a => a.taskId === m.taskId) : null;
      msgList.push({
        id: m.id,
        at: m.at || 0,
        sender: nameOfActor(m.sender),
        senderId: m.sender,
        to: recipients.length ? recipients.join("、") : L("团队", "Team"),
        type: m.type || "task-response",
        body,
        task: taskObj?.name || "",
        artifact: art?.name || art?.path || "",
      });
    }

    // 2. Real human guidance records (advice / native program guidance)
    for (const task of r.tasks || []) {
      const toName = nameOfActor(task.recipient);
      for (const a of task.advice || []) {
        if (a.at && a.at > limitAt) continue;
        if (!a.message) continue;
        msgList.push({
          id: "adv-" + (a.id || task.taskId),
          at: a.at || 0,
          sender: L("你", "You"),
          senderId: "human",
          to: toName,
          type: "human-guidance",
          body: a.message,
          task: task.name || "",
          artifact: "",
        });
      }
      const g = task.program?.guidance;
      if (g?.message && (!g.at || g.at <= limitAt)) {
        msgList.push({
          id: "pg-" + task.taskId,
          at: g.at || task.program.submittedAt || 0,
          sender: L("你", "You"),
          senderId: "human",
          to: toName,
          type: "human-guidance",
          body: g.message,
          task: task.name || "",
          artifact: "",
        });
      }
    }

    return msgList.sort((a, b) => a.at - b.at);
  }

  function renderTeamChat(replay) {
    const all = collectComms(replay);
    const filter = state.commFilter || "all";
    const filterPills = [
      ["all", L("全部", "All")],
      ["assign", L("指派", "Assign")],
      ["discuss", L("讨论", "Discuss")],
      ["report", L("汇报", "Report")],
      ["guide", L("指导", "Guidance")],
    ];
    const bar = `<div class="cm-filters">${filterPills.map(([k, lbl]) =>
      `<button type="button" class="pill sm ${filter === k ? "on" : ""}" data-action="commFilter" data-arg="${k}">${lbl}</button>`
    ).join("")}</div>`;

    const shown = all.filter(m => {
      if (filter === "all") return true;
      const cls = classifyMessage(m).kind;
      return cls === filter || (filter === "report" && (cls === "audit" || cls === "rework"));
    });
    if (!shown.length) {
      return bar + `<p class="note">${all.length
        ? L("当前筛选条件下没有通信消息。", "No messages match this filter.")
        : L("本次运行暂无成员之间的通信消息。任务分配与状态进展请切换到「运行动态」查看。", "No direct member-to-member messages recorded for this run yet. Switch to Activity for task progress.")}</p>`;
    }
    const expanded = state.expandedMsgs || {};
    return bar + `<div class="cm-list">${shown.map(m => {
      const meta = classifyMessage(m);
      const isLong = m.body.length > 160;
      const open = !!expanded[m.id];
      const text = isLong && !open ? m.body.slice(0, 158) + "…" : m.body;
      const avHtml = m.senderId === "human"
        ? `<span class="av av-user" style="width:24px;height:24px;font-size:11px">${L("你", "U")}</span>`
        : window.OrgCatalog.avatarHtml({ name: m.sender }, 24);
      return `<article class="cm-card cm-${meta.kind}" data-msg-id="${esc(m.id)}">
        <div class="cm-head">${avHtml}
          <div class="cm-who"><b>${esc(m.sender)}</b><span class="cm-arrow">→</span><span class="cm-to">${esc(m.to)}</span></div>
          <span class="cm-tm">${esc(fmtClock(m.at))}</span>
        </div>
        <div class="cm-meta"><span class="cm-kind ${meta.kind}">${ic(meta.icon, 11)}${meta.label}</span>
          ${m.task ? `<span class="cm-tag" title="${esc(m.task)}">${esc(m.task)}</span>` : ""}</div>
        <div class="cm-body">${esc(text)}</div>
        ${m.artifact || isLong ? `<div class="cm-foot">
          ${m.artifact ? `<span class="cm-art">${ic("file", 11)}${esc(m.artifact)}</span>` : "<span></span>"}
          ${isLong ? `<button type="button" class="lnk" data-action="toggleMsg" data-arg="${esc(m.id)}">${open ? L("收起", "Collapse") : L("展开完整消息", "Show full message")}</button>` : ""}
        </div>` : ""}
      </article>`;
    }).join("")}</div>`;
  }

  function renderActivity(replay) {
    const r = run();
    if (!r?.events?.length) return note(L("暂无运行动态。", "No runtime activity yet."));
    const slice = replay && state.replayIndex != null ? r.events.slice(0, state.replayIndex + 1) : r.events;
    const rows = [];
    for (const e of slice) {
      const desc = describeEvent(e);
      if (desc) rows.push({ e, ...desc });
    }
    if (!rows.length) return note(L("暂无面向用户的运行动态。", "No user-facing milestones recorded yet."));
    return `<div class="act-list">${rows.slice().reverse().map((item, idx) =>
      `<div class="act-row act-${item.level} ${replay && idx === 0 ? "act-active" : ""}">
        <span class="act-ic">${ic(item.icon, 12)}</span>
        <div class="grow"><div class="act-tx">${esc(item.text)}</div><small>${esc(fmtClock(item.e.at))}</small></div>
      </div>`
    ).join("")}</div>`;
  }

  function workflow(r) {
    const p = current().project, j = p.design?.jobs.find(x => x.role === r.id);
    const others = p.roles.filter(x => x.id !== r.id);
    const peers = (name, key, on) => note(t(key)) + others.map(x => check(name, x.layer + " · " + x.name, on(x.id), x.id)).join("");
    modal(r.name + " · " + t("obsWorkflow"), note(t("obsRelations")) +
      field("work", "libTask", j?.work || r.responsibility, "required maxlength=300") +
      ((p.design?.criteria?.length || 0) > 1 ? note(p.design.criteria.join(" · ")) : field("criteria", "criteriaH", p.design?.criteria?.[0], "required maxlength=240")) +
      select("parent", "libOwner", [["", "—"], ...others.filter(x => x.driver === "api" && x.layer < r.layer)
        .map(x => [x.id, x.name + " · " + (x.card?.managed ?? t("default"))])], j?.parent) +
      peers("after", "libAfter", id => j?.after.includes(id)) +
      peers("delegates", "libDelegate", id => p.design?.delegations.some(e => e.from === r.id && e.to === id)) +
      peers("communicates", "libLinks", id => p.edges.some(e => e.from === r.id && e.to === id)),
      f => preview({
        action: "workflow", role: r.id, work: f.get("work"), criteria: f.get("criteria"),
        parent: f.get("parent"), after: f.getAll("after"), delegates: f.getAll("delegates"), communicates: f.getAll("communicates"),
      }), "preview");
  }
  function planned(r) {
    const p = plan(), job = p.design?.jobs.find(j => j.role === r.id);
    const names = ids => ids?.map(id => p.roles.find(x => x.id === id)?.name || id).join(", ");
    const links = p.design?.delegations.filter(e => e.from === r.id).map(e => e.to);
    return (job?.work ? note(job.work) : "") + (job?.parent ? line("libOwner", names([job.parent])) : "") +
      (job?.after.length ? line("libAfter", names(job.after)) : "") + (links?.length ? line("libDelegate", names(links)) : "") +
      (!readOnly() && p.mode === "manual" && !p.production ? row(b("obsWorkflow", t("obsWorkflow"), r.id, "btn sm"),
        b("obsCopy", t("libCopy"), r.id, "btn sm ghost")) : "");
  }
  function usage(bucket, external = false) {
    if (!bucket) return note(unknown());
    const missing = bucket.unknownUsageCalls ?? bucket.unknownCalls;
    const reported = !external && (bucket.providerReportedTokens || (!missing && (bucket.modelCalls ?? bucket.calls)));
    return line("obsTokens", reported ? bucket.providerReportedTokens : null) +
      (missing ? line("obsMissing", missing) : "") +
      line("obsCalls", external ? null : bucket.modelCalls ?? bucket.calls) + line("obsReserve", external ? null : bucket.estimatedReservation) +
      line("obsTime", external ? null : bucket.elapsedMs ?? bucket.activeRuntimeMs) + line("obsBilled", bucket.billedAmount) + line("obsEstimate", null);
  }
  const model = (m, e) => [m ?? unknown(), e ?? unknown()].join(" / ");
  function history(task) {
    const r = run(), d = task.dispatch, program = task.program;
    const records = task.harness?.rounds || [];
    const receipts = records.length ? records.map(x => x.apiRun) : [d?.apiRun];
    const evidence = r.results.filter(v => v.taskId === task.taskId || task.outputs.includes(v.id));
    const artifacts = r.artifacts.filter(a => a.taskId === task.taskId);
    const sessions = r.nativeSessions.filter(s => s.taskId === task.taskId && s.agentId === task.recipient);
    return fold(short(task.taskId) + " · " + task.name + " · " + label(status(task)),
      line("obsTask", task.taskId) + line("libAfter", task.dependsOn.join(", ") || "—") + line("obsAssignment", task.assignment?.version) + line("state", label(status(task))) +
      receipts.map((v, i) => note((i + 1) + " · " + t("obsRound")) +
        line("obsRequested", model(v?.requestedModel ?? d?.model ?? task.assignment?.driver?.model, v?.requestedEffort ?? d?.effort ?? task.assignment?.driver?.effort)) +
        line("obsSent", model(v?.sentModel, v?.sentEffort)) +
        line("obsConfirmed", model(v?.reportedModel ?? (!records.length ? d?.reportedModel ?? task.native?.model : null), v?.confirmedEffort)) +
        (records[i] ? details(t("obsRound"), records[i]) : "")).join("") +
      sessions.map(s => line("session", s.sessionId) + line("obsSessionState", s.state) + details(t("receipt"), s) +
        (s.releasedAt && !readOnly() && s.provider === "codex" && s.sessionId ? b("location", t("sessionH"), s.sessionId) : "")).join("") +
      (task.nativeStage ? note(t("obsNative")) + details(t("obsChildren"), task.nativeChildren || []) : "") +
      (program?.preview ? note(program.preview) : "") +
      details(t("obsInstruction"), { assignment: task.assignment, advice: task.advice, dispatch: d, program, observed: task.native, tools: task.nativeTools }) +
      (task.harness ? details(t("obsContext"), { context: task.harness.context, memory: task.harness.workingMemory }) + details(t("tb.tools"), task.harness.toolExecutions) : "") +
      details(t("obsEvidence"), { evidence, artifacts, files: current().writes.filter(w => w.taskId === task.taskId), branch: branch(task) }));
  }
  function inspect(actor) {
    const d = current(), r = run(), rev = plan(), binding = actor.binding;
    const spec = r.specs.find(s => s.id === binding.specId && s.version === binding.version);
    const own = tasks(actor.id), prior = r.tasks.filter(x => x.prior?.agentId === actor.id);
    const children = r.instances.filter(x => x.binding.ownerId === actor.id).map(x => ({ agentId: x.id, role: x.binding.key, state: x.state }));
    const ledger = r.resourceLedger, measurements = ledger.providerMeasurements.filter(m => m.agentId === actor.id);
    const bucket = ledger.byAgent[actor.id];
    const pool = own.map(x => branch(x)?.pool).find(Boolean) || measurements.at(-1)?.resource;
    const quota = !readOnly() && pool && d.scheduling.pools?.find(x => x.pool === pool);
    return (readOnly() ? note(t("obsSnapshot")) : "") + line("project", rev.name + " · v" + rev.version) + line("obsGroup", r.groupId) +
      line("obsRoleState", statusText(actor.state)) + line("obsRoot", rev.root || t("local")) +
      fold(t("resources"), usage(bucket?.own, spec?.driver.kind !== "api") + line("obsPool", pool) +
        line("obsQuota", quota && quota.remaining != null ? quota.remaining + "% · " + statusText(quota.source) : null) +
        details(t("budget"), { role: spec?.resourceBudget, allocated: bucket?.allocatedBudget, spent: actor.spent, measurements })) +
      details(t("obsChildren"), children) + details(t("obsContext"), actor.workingMemory) +
      own.map(history).join("") + prior.map(x => details(t("transfer") + " · " + short(x.taskId), x.prior)).join("");
  }
  function controls(actor) {
    if (readOnly()) return "";
    let html = "";
    for (const x of tasks(actor.id)) {
      if (x.canAdvise) html += b("obsAdvise", t("obsAdvise") + " · " + short(x.taskId), x.taskId, "btn sm");
      for (const e of x.harness?.toolExecutions || []) if (e.status === "pending-approval" && e.decision == null) {
        const d = current(), scope = d.execution?.scopes.find(v => v.taskId === x.taskId);
        const blocked = d.execution?.paused || d.execution?.cancelled || scope?.stop || !!scope?.holds.length || d.busy && !d.hybrid;
        const cap = (d.capabilities || []).find(c => c.id === e.toolId);
        const toolLabel = window.OrgCatalog ? window.OrgCatalog.humanToolName(e.toolId, cap) : e.toolId;
        html += '<div class="appr inl"><div class="appr-h"><b>' + esc(toolLabel) + '</b><small style="margin-left:auto;color:var(--ink-3)">' + esc(short(x.taskId)) + '</small></div>' +
          details(t("details"), e.args) +
          '<div class="appr-f">' + b("reject", t("reject"), x.taskId + "|" + e.executionId, "btn sm", "", blocked ? "disabled" : "") +
          b("approve", t("approve"), x.taskId + "|" + e.executionId, "btn sm pri", "", blocked ? "disabled" : "") + '</div></div>';
      }
    }
    return html;
  }

  function renderResult() {
    const sum = current().runSummary;
    const r = run();
    if (!r || !sum) return note(L("本次运行尚未产生交付成果。", "No deliverable recorded for this run yet."));
    const md = typeof window.OrgRenderMarkdown === "function" ? window.OrgRenderMarkdown : (s => `<div class="md-view"><p class="md-p">${esc(s)}</p></div>`);
    const hasText = !!(sum.finalAnswer && sum.finalAnswer.trim());
    if (hasText) {
      const preview = sum.finalAnswer.length > 4800 ? sum.finalAnswer.slice(0, 4800) + "\n\n…" : sum.finalAnswer;
      const writes = sum.writes || [];
      const arts = sum.artifacts || [];
      return `<div class="res-drawer-card">
        <div class="res-drawer-hd">
          <b class="grow truncate">${sum.singleAgent ? L("最终回答", "Final answer") : L("最终成果", "Final deliverable")}</b>
          <span class="badge ok">${esc(sum.summarizerName || L("已交付", "Delivered"))}</span>
        </div>
        <div class="res-drawer-body">${md(preview)}</div>
        ${(writes.length || arts.length) ? `<div class="res-drawer-body" style="border-top:1px solid var(--line);padding-top:8px">
          ${writes.map(w => `<div class="res-file"><span class="badge ok">${esc(w.kind || w.state)}</span><code>${esc(w.file)}</code></div>`).join("")}
          ${arts.map(a => `<div class="res-file"><span class="badge">${L("产物", "Artifact")}</span><code>${esc(a.locator || a.id)}</code></div>`).join("")}
        </div>` : ""}
        <div class="res-drawer-ft">
          <button type="button" class="btn sm pri grow" data-action="results">${ic("box", 13)}${L("展开完整成果", "Open full deliverable")}</button>
          <button type="button" class="btn sm" data-action="copyFinalResult">${ic("copy", 13)}${L("复制", "Copy")}</button>
        </div>
      </div>`;
    }
    if (sum.deliveryStatus === "intentionally-empty") {
      return `<div class="res-empty ok"><b>${ic("check", 14)}${L("按要求正常完成（无正文输出）", "Completed as requested (no text output)")}</b>
        <p>${sum.deliveryNote === "explicit-no-answer"
          ? L("目标中明确要求无需输出内容，任务已完成且无错误。", "Your goal requested no output. The run finished cleanly.")
          : L("智能体已正常结束且未输出正文，未发生异常。", "The agent finished cleanly with an empty response.")}</p></div>`;
    }
    if (sum.deliveryStatus === "in-progress") {
      return `<div class="res-empty"><b>${L("任务执行中…", "Executing…")}</b>
        <p>${L("完成后将自动在此展示最终交付成果。", "The final deliverable will appear here automatically upon completion.")}</p></div>`;
    }
    if (sum.deliveryStatus === "missing") {
      return `<div class="res-empty err"><b>${ic("alert", 14)}${L("成果交付异常", "Delivery anomaly")}</b>
        <p>${L("运行已结束但未捕获到最终输出，请点击下方「诊断详情」核查。", "Run finished without a captured output. Inspect Diagnostics below.")}</p></div>`;
    }
    const partialItems = (sum.contributions || []).filter(c => c.state === "completed" && c.output?.trim());
    return `<div class="res-empty err"><b>${ic("alert", 14)}${sum.partial ? L("部分完成（可查看已产出内容）", "Partially completed") : L("运行未顺利完成", "Run did not complete")}</b>
      <p>${sum.openIssues?.length ? esc(sum.openIssues.map(x => `${x.memberName}: ${x.failure || L("执行异常", "Failed")}`).join("；")) : L("请查看诊断详情。", "See Diagnostics for details.")}</p>
      ${partialItems.length ? `<div style="margin-top:8px">${b("results", L("查看已保留成果", "View preserved outputs"), "", "btn sm")}</div>` : ""}
    </div>`;
  }

  function feed(replay) {
    const tab = state.drawerTab || "comms";
    if (tab === "result") return renderResult();
    return tab === "activity" ? renderActivity(replay) : renderTeamChat(replay);
  }

  function canContinueMaxRounds(r = run(), d = current()) {
    if (!r || readOnly() || d.busy) return false;
    if (r.state !== "failed") return false;
    const failed = (r.tasks || []).filter(x => x.state === "failed");
    if (!failed.length || !failed.every(x => x.failure === "MAX_AGENT_ROUNDS" && x.harness)) return false;
    return failed.every(x => !(x.harness.toolExecutions || []).some(e =>
      e.status === "dispatched" || e.status === "pending-approval" ||
      (e.sideEffect && e.sideEffect !== "read-only" && e.sideEffect !== "idempotent")
    ));
  }

  function buildDiagnosisFacts(r, d) {
    const failCode = d.error || r.failure || (r.tasks || []).find(x => x.failure)?.failure || (r.state === "budget-exhausted" ? "BUDGET_EXHAUSTED" : "RUN_ERROR");
    const info = humanFailure(failCode);
    const allTasks = r.tasks || [];
    const completed = allTasks.filter(x => x.state === "completed");
    const failed = allTasks.filter(x => x.state === "failed");
    const blocked = allTasks.filter(x => x.state === "blocked");
    const pending = allTasks.filter(x => ["pending", "running", "awaiting-approval", "awaiting-native"].includes(x.state));

    const reasons = [];
    for (const ft of failed) {
      const who = nameOfActor(ft.recipient);
      const h = ft.harness;
      if (ft.failure === "MAX_AGENT_ROUNDS" && h) {
        const tools = h.toolExecutions || [];
        const toolCounts = new Map();
        for (const te of tools) toolCounts.set(te.toolId, (toolCounts.get(te.toolId) || 0) + 1);
        const toolList = [...toolCounts.entries()].map(([k, n]) => `${k}${n > 1 ? ` × ${n}` : ""}`).join("、");
        const roundUsed = h.round ?? h.usage?.modelCalls ?? 0;
        const maxR = h.config?.maxRounds;
        reasons.push(toolList
          ? L(`「${who}」在第 ${roundUsed} 轮调用了工具（${toolList}），达到任务轮次上限（${maxR ?? roundUsed} 轮），未能进入下一轮整理最终结果。`,
              `“${who}” invoked tools (${toolList}) on round ${roundUsed} and reached the round limit (${maxR ?? roundUsed}) before synthesizing a final answer.`)
          : L(`「${who}」已执行 ${roundUsed} 轮推理，达到当前任务的轮次上限（${maxR ?? roundUsed} 轮）。`,
              `“${who}” completed ${roundUsed} round(s) and reached the configured limit (${maxR ?? roundUsed}).`));
      } else if (ft.failure) {
        const fi = humanFailure(ft.failure);
        reasons.push(L(`「${who}」在执行「${ft.name || "任务"}」时中止：${fi.title}。`,
          `“${who}” stopped during “${ft.name || "task"}”: ${fi.title}.`));
      } else {
        reasons.push(L(`「${who}」未能完成任务（底层未上报更细原因）。`, `“${who}” did not complete the task (no further cause reported).`));
      }
    }
    if (blocked.length) {
      const depBlocked = blocked.filter(x => x.failure === "DEPENDENCY_FAILED");
      if (depBlocked.length) {
        const names = depBlocked.map(x => nameOfActor(x.recipient)).join("、");
        reasons.push(L(`因前置成员未完成，依赖其结果的 ${depBlocked.length} 项后续任务（${names}）被自动阻断，尚未开始执行。`,
          `${depBlocked.length} downstream task(s) (${names}) were blocked waiting on the failed predecessor and did not execute.`));
      }
    }
    if (!reasons.length) {
      reasons.push(L("当前只能确认运行已中止，未记录更具体的任务级错误详情；可展开下方技术详情查看原始事件。",
        "Only run termination is recorded without a specific task-level error; expand Technical details below for raw events."));
    }

    const preserved = completed.length > 0 || (r.results || []).length > 0 || (r.artifacts || []).length > 0;
    const progressText = preserved
      ? L(`已完成 ${completed.length} / ${allTasks.length} 项任务，已有阶段成果与检查点均已安全保留在本地，不会丢失。`,
          `${completed.length} / ${allTasks.length} tasks completed. All committed results and checkpoints are preserved locally.`)
      : L(`尚无任务完成（0 / ${allTasks.length}），此次运行记录与检查点已保留供排查。`,
          `0 / ${allTasks.length} tasks completed. Run records and checkpoints are preserved for inspection.`);

    return { failCode, info, allTasks, completed, failed, blocked, pending, reasons, progressText };
  }

  function diagnosticsModal() {
    const r = run(), d = current();
    if (!r) return;
    const diag = buildDiagnosisFacts(r, d);
    const canCont = canContinueMaxRounds(r, d);
    const e = d.execution;
    const canResume = !canCont && !readOnly() && e && !e.cancelled && !d.busy &&
      (d.hybrid ? (e.paused || e.state === "network-interrupted") : (e.paused || e.retryable || e.exit || ["network-interrupted", "external-stopped"].includes(e.state)));
    const firstFailed = diag.failed[0];
    const whoRoleId = firstFailed ? (r.instances?.find(a => a.id === firstFailed.recipient)?.binding?.key || "") : "";

    const renderTaskItem = (tk, badge, cls) => `<li class="diag-task ${cls}">
      <span class="dt-dot"></span>
      <div class="grow"><b>${esc(nameOfActor(tk.recipient))}</b><small>${esc(tk.name || short(tk.taskId))}</small></div>
      <span class="dt-st">${esc(badge)}</span>
    </li>`;

    const taskListHtml = [
      ...diag.completed.map(tk => renderTaskItem(tk, L("已完成", "Completed"), "ok")),
      ...diag.failed.map(tk => renderTaskItem(tk, tk.failure ? humanFailure(tk.failure).title : L("失败", "Failed"), "err")),
      ...diag.blocked.map(tk => renderTaskItem(tk, tk.failure === "DEPENDENCY_FAILED" ? L("前置未完成", "Waiting on failed task") : L("已阻断", "Blocked"), "warn")),
      ...diag.pending.map(tk => renderTaskItem(tk, statusText(tk.state) || tk.state, "idle")),
    ].join("");

    const nextSteps = [];
    if (canCont) nextSteps.push(L("点击下方「继续执行 (+2 轮)」，从已保存的检查点直接续跑受阻成员，不会重复已完成任务。", "Click “Continue (+2 rounds)” below to resume safely from the saved checkpoint without re-running completed tasks."));
    else if (canResume) nextSteps.push(L("点击下方「恢复执行」，从最近安全检查点继续。", "Click “Resume” below to continue from the latest safe checkpoint."));
    nextSteps.push(L("也可进入「调整团队配置」检查成员模型、Prompt 或预算后重新运行。", "Or open “Edit team” to adjust member models, prompts, or budgets before re-running."));

    const payload = {
      runId: r.runId,
      state: r.state,
      error: d.error || r.failure || null,
      failedTasks: diag.failed.map(x => ({
        taskId: x.taskId, name: x.name, member: nameOfActor(x.recipient), state: x.state, failure: x.failure,
        round: x.harness?.round ?? null, maxRounds: x.harness?.config?.maxRounds ?? null,
        tools: (x.harness?.toolExecutions || []).map(te => ({ tool: te.toolId, status: te.status, sideEffect: te.sideEffect })),
        nativeReason: x.nativeReason || null,
      })),
      eventCount: r.events?.length || 0,
      recentEvents: (r.events || []).slice(-12).map(ev => ({ seq: ev.sequence, type: ev.type, at: ev.at, agentId: ev.agentId, taskId: ev.taskId, failure: ev.failure })),
    };

    const bodyHtml = `<div class="diag-view">
      <div class="diag-hero">
        <span class="fail-ic">${ic("alert", 16)}</span>
        <div class="grow"><b>${esc(diag.info.title)}</b><p>${esc(diag.progressText)}</p></div>
      </div>
      <section class="diag-sec">
        <h4>${L("发生了什么与失败原因", "What happened & why it stopped")}</h4>
        <ul class="diag-reasons">${diag.reasons.map(tx => `<li>${esc(tx)}</li>`).join("")}</ul>
      </section>
      ${diag.allTasks.length ? `<section class="diag-sec">
        <h4>${L("各成员任务状态", "Member task status")}</h4>
        <ul class="diag-tasks">${taskListHtml}</ul>
      </section>` : ""}
      <section class="diag-sec">
        <h4>${L("建议操作", "What you can do next")}</h4>
        <ul class="diag-reasons">${nextSteps.map(tx => `<li>${esc(tx)}</li>`).join("")}</ul>
        <div class="diag-actions">
          ${canCont ? b("continueMaxRounds", L("继续执行 (+2 轮)", "Continue (+2 rounds)"), "", "btn sm pri", "refresh") : ""}
          ${canResume ? b("control", L("恢复执行", "Resume"), "resume", "btn sm pri", "refresh") : ""}
          ${b("editFailed", L("调整团队配置", "Edit team"), whoRoleId, "btn sm")}
          ${(r.events || []).length ? b("dock", L("查看过程回放", "View replay"), "dock.replay", "btn sm ghost", "history") : ""}
        </div>
      </section>
      <details class="diag-tech">
        <summary>${ic("chevr", 13)}<span>${L("技术详情（原始错误码、事件与 JSON）", "Technical details (raw error codes, events & JSON)")}</span></summary>
        <div class="diag-tech-b"><pre class="diag-pre">${esc(JSON.stringify(payload, null, 2))}</pre></div>
      </details>
    </div>`;

    modal(L("运行诊断", "Run diagnostics"), bodyHtml, null, "close", { size: "default" });
  }

  function mount() {}

  async function action(name, arg) {
    if (name === "obsDiag") return diagnosticsModal();
    if (name === "obsTrace") {
      state.open = true; state.drawerTab = "activity"; state.inspector = false; render(); return;
    }
    if (name === "obsSeek") {
      state.replayIndex = run().events.findIndex(x => x.sequence === Number(arg));
      render(); return;
    }
    const p = current().project;
    if (name === "obsRevision") {
      const { revision, diff } = await call("project-revision", { revision: Number(arg) || p.version });
      const v = revision.version;
      const jump = n => b("obsRevision", "v" + n, String(n), "btn sm");
      const cat = window.OrgCatalog;
      const topoHtml = cat ? '<div class="tpl-detail-topo" style="height:124px">' + cat.projectTopo(revision, { w: 440, h: 122 }) + '</div>' : "";
      const diffItems = cat ? cat.summarizeDiff(diff, revision) : [];
      const diffSummary = diffItems.length ? '<div class="diff-list">' + diffItems.map(it => '<div class="diff-item"><b>' + esc(it.title) + '</b><span>' + esc(it.detail) + '</span></div>').join("") + '</div>' : note(t("empty"));
      return modal(p.name + " · v" + v, topoHtml +
        '<div class="frow"><small style="color:var(--ink-2)">' + esc(date(revision.at)) + ' · ' + revision.roles.length + ' ' + (CO.lang === "zh" ? "位成员" : "members") + '</small><div class="row">' + (v > 1 ? jump(v - 1) : "") + (v < p.version ? jump(v + 1) : "") + '</div></div>' +
        diffSummary + `<details class="fold"><summary>${esc(t("config"))}</summary>${revision.roles.map(r => note(r.name + " · " + r.responsibility)).join("")}</details>`, null, "close", { size: "default" });
    }
    if (readOnly()) return;
    if (name === "obsAdvise") {
      const r = run(), x = r.tasks.find(v => v.taskId === arg);
      const target = {
        runId: r.runId, agentId: x.recipient, taskId: arg, assignment: x.assignment.version,
        count: x.advice?.length || 0, requestId: crypto.randomUUID(), confirm: true, liveVersion: current().evolution?.version || 1,
      };
      return modal(t("obsAdvise"), note(x.name) + note(t("obsNotice")) + field("message", "obsAdvise", "", "required maxlength=400"),
        async f => { await call("advise", { ...target, message: f.get("message") }); sheet.close(); await refresh(); }, "send");
    }
    const r = p.roles.find(x => x.id === arg);
    if (name === "obsWorkflow") return workflow(r);
    if (name === "obsCopy") return modal(t("libCopy"), field("name", "name", r.name + " · " + t("libCopy"), "required maxlength=90"),
      f => preview({ action: "duplicate", role: r.id, name: f.get("name") }), "preview");
  }

  return { planned, node, frame, primary, controls, inspect, usage, feed, action, mount, describeEvent, humanFailure, nameOfActor, canContinueMaxRounds, collectComms, diagnosticsModal };
};
