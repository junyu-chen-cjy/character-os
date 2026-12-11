"use strict";

const { node, row, card, muted, button, label, title, formatTime, picker, prose, statusText } = require("./ui");
const projectRoute = id => "/projects/" + encodeURIComponent(id);
const ordinary = name => String(name || "").replace(/[^\p{Letter}\p{Number}._() -]/gu, "_").slice(0, 160) || "artifact";
const percentage = value => Number.isFinite(value) ? value + "%" : "未知";
const reportScope = bag => bag.allowed("reports");

function quotaCard(service) {
  return card(node("h3", {}, service.name),
    [service.shortWindow, service.weeklyWindow].map((window, index) => {
      if (!window) return null;
      return node("div", {},
        node("div", { className: "row space" }, node("span", {}, index ? "周周期" : "短周期"),
          node("span", { className: "muted" }, "已用 " + percentage(window.usedPercent) + " · 剩余 " + percentage(window.remainingPercent))),
        Number.isFinite(window.usedPercent) && node("div", { className: "progress", "aria-hidden": "true" },
          Object.assign(node("span"), { style: "width:" + Math.min(100, Math.max(0, window.usedPercent)) + "%" })),
        muted("重置 " + formatTime(window.resetAt)));
    }));
}

function reportDialog(bag, titleText, route) {
  const body = node("div");
  let next = 0;
  let text = "";
  const more = button("继续读取", () => bag.handle(load));
  async function load() {
    more.disabled = true;
    try {
      const report = await bag.get(route + "?offset=" + next + "&limit=2400");
      text += report.text || "";
      next = report.nextOffset;
      body.replaceChildren(text ? prose(text) : muted("暂未收到可用报告。"), next == null ? "" : more);
    } finally { more.disabled = false; }
  }
  bag.dialog(titleText, body);
  return bag.handle(load);
}

const workspace = {
  async load(bag, epoch) {
    if (bag.state.selectedProject) return projectDetails.load(bag, epoch);
    const [agents, sessions, quota, projects, tasks] = await Promise.all([
      bag.get("/agents"), bag.get("/agents/sessions?limit=100"), bag.get("/quota"),
      bag.get("/projects?limit=24"), bag.get("/tasks?limit=12"),
    ]);
    if (!bag.valid(epoch)) return;
    bag.state.workspace = { agents, sessions, quota, projects, tasks };
  },

  render(bag) {
    const data = bag.state.workspace;
    const device = bag.connection();
    return [node("div", { className: "row space" }, title("工作空间"),
      bag.allowed("prepare") && button("＋ 新项目", () => newProject(bag), "primary")),
    card(node("div", { className: "row space" }, node("h2", {}, "当前设备"), node("span", { className: "pill" }, "Mac 在线")),
      muted("最近在线 " + formatTime(device.lastSeen) + " · 数据更新 " + formatTime(bag.state.lastData))),
    data ? [
      node("h2", {}, "项目"),
      data.projects.items.length ? node("div", { className: "stack" }, data.projects.items.map(project => card(
        node("div", { className: "row space" }, node("h3", {}, project.title || "项目"), node("span", { className: "pill" }, statusText(project.stage))),
        button("查看项目", () => projectDetails.open(bag, project.id))))) : muted("没有项目。"),
      data.projects.nextOffset != null && button("更多项目", () => bag.handle(async () => {
        const next = await bag.get("/projects?limit=24&offset=" + data.projects.nextOffset);
        data.projects.items = [...new Map([...data.projects.items, ...next.items].map(item => [item.id, item])).values()];
        data.projects.nextOffset = next.nextOffset; bag.show();
      })),
      node("h2", {}, "智能体"),
      node("div", { className: "grid" }, data.agents.clients.map(agent => {
        const sessions = data.sessions.items.filter(session => session.clientId === agent.id).slice(0, 4);
        const active = data.tasks.items.find(task => task.client === agent.id && !task.terminal);
        return card(node("div", { className: "row space" }, node("h3", {}, agent.name),
          node("span", { className: "pill" }, statusText(agent.status))),
          active && muted("当前委托 " + (active.title || statusText(active.stage))),
          sessions.map(session => muted([session.title, statusText(session.status),
            session.currentModel?.model, session.currentModel?.effort].filter(Boolean).join(" · "))),
          button("最近执行", () => bag.handle(async () => {
            const evidence = await bag.get("/agents/activity?client=" + encodeURIComponent(agent.id) + "&scope=last_finished");
            const turn = evidence.turn || evidence.activity || evidence;
            const result = data.tasks.items.find(task => task.client === agent.id && task.hasReport);
            bag.dialog(agent.name + " · 最近执行", card(
              muted([turn.model, turn.effort, statusText(turn.status || turn.stage), formatTime(turn.endedAt || turn.completedAt)].filter(Boolean).join(" · ")),
              result && reportScope(bag) && button("打开最近工作报告", () => reportDialog(bag, "工作报告", "/tasks/" + encodeURIComponent(result.id) + "/report"))));
          }), "ghost"));
      })),
      node("h2", {}, "额度"),
      node("div", { className: "grid" }, data.quota.services.filter(service => /^(codex|antigravity)/.test(service.id)).map(quotaCard)),
      button("容量估计", () => bag.handle(async () => {
        const result = await bag.get("/quota/intelligence?pool=codex&window=short&view=window");
        const capacity = result.projection?.fullWindowTokens;
        const remaining = result.projection?.remainingTokens;
        bag.dialog("Codex · 容量估计", card(
          muted(Number.isFinite(capacity?.estimate) ? "估计总容量 " + capacity.estimate.toLocaleString() + " Token" : "当前证据不足以显示容量估计。"),
          Number.isFinite(remaining?.estimate) && muted("估计剩余 " + remaining.estimate.toLocaleString() + " Token"),
          Number.isFinite(capacity?.low) && Number.isFinite(capacity?.high) &&
            muted("估计区间 " + capacity.low.toLocaleString() + "–" + capacity.high.toLocaleString() + " Token")));
      }), "ghost"),
    ].flat() : muted("正在载入 Mac 上的状态。")].flat();
  },
};

const projectDetails = {
  open(bag, id) {
    bag.state.selectedProject = id;
    bag.state.project = null;
    bag.show();
    void bag.handle(() => bag.refresh());
  },

  async load(bag, epoch) {
    const id = bag.state.selectedProject;
    const path = projectRoute(id);
    const project = await bag.get(path);
    if (bag.valid(epoch) && bag.state.selectedProject === id) bag.state.project = project;
  },

  render(bag) {
    const p = bag.state.project;
    const back = button("← 工作空间", () => {
      bag.state.selectedProject = null; bag.show(); void bag.handle(() => bag.refresh());
    }, "ghost");
    if (!p) return [back, muted("正在载入项目…")];
    const path = projectRoute(p.id);
    const controls = ({ waiting: ["pause", "cancel"], running: ["pause", "cancel"], paused: ["resume", "cancel"] })[p.stage];
    const commands = { pause: "暂停", resume: "恢复", cancel: "取消" };
    const step = item => card(node("div", { className: "row space" },
      node("h3", {}, [item.number && "#" + item.number, item.purpose === "review" ? "复核" : "执行", item.client].filter(Boolean).join(" · ")),
      node("span", { className: "pill" }, statusText(item.stage))),
      muted([item.model, item.effort, item.executionStatus].filter(Boolean).join(" · ")),
      item.taskId && reportScope(bag) && item.stage === "completed" &&
        button("读取任务报告", () => reportDialog(bag, "任务报告", "/tasks/" + encodeURIComponent(item.taskId) + "/report")));
    return [
      back, title(p.title || "项目"),
      card(node("div", { className: "row space" }, node("h2", {}, "项目进度"), node("span", { className: "pill" }, statusText(p.stage))),
        p.scope?.goal && node("p", {}, p.scope.goal), p.waitingReason && muted(p.waitingReason), p.error && muted(p.error),
        p.quotaWait?.resetAt && muted("额度重置 " + formatTime(p.quotaWait.resetAt)),
        Number.isFinite(p.dispatchCount) && muted("已投递 " + p.dispatchCount + " 次"),
        row(p.chatId && button("打开授权聊天", () => bag.openChat(p.chatId)),
          reportScope(bag) && p.hasReport && button("项目报告", () => reportDialog(bag, "项目报告", path + "/report"))),
        controls && bag.allowed("control") && row(controls.map(command => button(commands[command], () =>
          bag.dialog(commands[command] + "项目", bag.form([muted("此操作会同步到 Mac 上的同一项目。")], "确认" + commands[command], async () => {
            await bag.write("POST", path + "/control", { command }); bag.closeDialog(); await bag.refresh();
          })), command === "cancel" ? "danger" : "")))),
      node("h2", {}, "Agent 委托"),
      p.current && !p.steps?.some(item => item.taskId === p.current.id) && step(p.current),
      (p.steps || []).map(step),
      node("h2", {}, "交付物"),
      p.artifacts?.length ? p.artifacts.map(item => card(node("h3", {}, item.name), muted(item.size == null ? item.status : item.size + " 字节"),
        item.status === "verified_file" && p.stage === "completed" && bag.allowed("artifacts") &&
        button("下载", () => bag.handle(async () => {
          const artifact = await bag.get(path + "/artifact?name=" + encodeURIComponent(item.name));
          const data = Uint8Array.from(atob(artifact.base64), ch => ch.charCodeAt(0));
          if (artifact.size !== data.byteLength) throw new Error("下载未完整，请重试。");
          const url = URL.createObjectURL(new Blob([data], { type: "application/octet-stream" }));
          document.body.append(node("a", { href: url, download: ordinary(artifact.name), hidden: true }));
          const anchor = document.body.lastElementChild;
          anchor.click();
          anchor.remove();
          setTimeout(() => URL.revokeObjectURL(url), 30_000);
        })))) : muted("还没有可下载的已核验文件。"),
    ];
  },
};

async function newProject(bag) {
  return bag.handle(async () => {
    const sessions = (await bag.get("/agents/sessions?limit=100")).items.filter(session =>
      session.canDelegate && session.cwd && session.clientId && !session.pendingApprovalCount);
    if (!sessions.length) { bag.dialog("新项目", muted("Mac 上没有可用于准备项目的原生会话。")); return; }
    const target = picker(sessions.map(session => [session.id, [session.clientId, session.title || session.projectName, statusText(session.status)].join(" · ")]), null, "原生会话");
    const scopeText = muted(sessions[0].cwd);
    target.addEventListener("change", () => { scopeText.textContent = sessions.find(item => item.id === target.value)?.cwd || ""; });
    const goal = node("textarea", { required: true, rows: 3, maxlength: 1600, placeholder: "要完成什么？" });
    const success = node("textarea", { required: true, rows: 2, maxlength: 500, placeholder: "怎样确认完成？" });
    const files = node("textarea", { required: true, rows: 2, placeholder: "例如 README.md，每行一个相对路径" });
    const writes = node("textarea", { rows: 2, placeholder: "默认只读。每行一个已列入核验的路径" });
    const paths = value => [...new Set(value.split("\n").map(line => line.trim()).filter(Boolean))];
    bag.dialog("新项目", bag.form([
      label("原生 Agent 会话", target), scopeText, label("项目目标", goal), label("成功条件", success),
      label("核验文件", files), node("details", {}, node("summary", {}, "可写范围"), label("授权写入文件", writes)),
    ], "准备授权卡", async () => {
      const selected = sessions.find(item => item.id === target.value);
      const verify = paths(files.value);
      const writable = paths(writes.value);
      if (!verify.length || verify.length > 8 || writable.some(file => !verify.includes(file))) {
        throw new Error("请提供 1–8 个核验路径，可写文件必须包含在核验范围中。");
      }
      const chatId = await bag.ensureChat();
      await bag.write("POST", "/projects", {
        chatId, goal: goal.value.trim(), success: success.value.trim(), project: selected.cwd,
        client: selected.clientId, session_key: selected.id,
        ...(selected.currentModel?.model ? { model: selected.currentModel.model } : {}),
        ...(selected.currentModel?.effort ? { effort: selected.currentModel.effort } : {}),
        verify_paths: verify, write_paths: writable, capability: writable.length ? "coding" : "review",
        max_delegations: 2, max_reworks: 0,
      });
      bag.closeDialog();
      bag.openChat(chatId);
    }));
  });
}

const memoryPage = {
  async load(bag, epoch) {
    const params = new URLSearchParams({ limit: "35", layer: bag.state.memoryLayer });
    if (bag.state.memorySearch) params.set("search", bag.state.memorySearch);
    const data = await bag.get("/memory?" + params);
    if (bag.valid(epoch)) bag.state.memory = data;
  },

  render(bag) {
    if (!bag.allowed("memory")) return [title("记忆"), muted("请在 Mac 为此浏览器批准记忆权限。")];
    const search = node("input", { type: "search", value: bag.state.memorySearch, maxlength: 500, "aria-label": "搜索记忆", placeholder: "搜索记忆" });
    const filter = picker([["all", "全部"], ["shallow", "浅层"], ["deep", "深层"]], bag.state.memoryLayer, "记忆层级");
    const results = bag.state.memory;
    return [title("记忆"), muted("显示允许远程访问的记忆。"),
      node("form", { className: "stack", submit: event => {
        event.preventDefault(); bag.state.memorySearch = search.value.trim(); bag.state.memoryLayer = filter.value;
        void bag.handle(() => bag.refresh());
      } }, search, filter, node("button", { className: "button", type: "submit" }, "搜索")),
      results?.items.length ? results.items.map(memory => card(node("div", { className: "row space" },
        node("span", { className: "pill" }, memory.layer === "deep" ? "深层" : "浅层"),
        memory.pinned && muted("已固定")), node("p", {}, memory.content), button("查看和编辑", () => bag.handle(async () => {
          const detail = await bag.get("/memory/" + encodeURIComponent(memory.id)); editMemory(bag, detail);
        })))) : muted("没有匹配的记忆。"),
      results?.nextOffset != null && button("更多记忆", () => bag.handle(async () => {
        const params = new URLSearchParams({ limit: "35", layer: bag.state.memoryLayer, offset: String(results.nextOffset) });
        if (bag.state.memorySearch) params.set("search", bag.state.memorySearch);
        const extra = await bag.get("/memory?" + params);
        results.items = [...new Map([...results.items, ...extra.items].map(item => [item.id, item])).values()];
        results.nextOffset = extra.nextOffset; bag.show();
      }))];
  },
};

function editMemory(bag, record) {
  const path = "/memory/" + encodeURIComponent(record.id);
  const content = node("textarea", { required: true, maxlength: 8000, rows: 6, value: record.content });
  const layer = picker([["shallow", "浅层"], ["deep", "深层"]], record.layer, "记忆层级");
  const pinned = node("input", { type: "checkbox", checked: record.pinned });
  const privateMemory = node("input", { type: "checkbox" });
  bag.dialog("编辑记忆", node("div", {},
    bag.form([label("内容", content), label("层级", layer), row(pinned, node("label", { click: () => pinned.click() }, "固定记忆")),
      row(privateMemory, node("label", { click: () => privateMemory.click() }, "仅保留在 Mac"))], "保存", async () => {
        await bag.write("PATCH", path, { content: content.value.trim(), layer: layer.value, pinned: pinned.checked,
          ...(privateMemory.checked ? { makePrivate: true } : {}) });
        bag.closeDialog();
        await bag.refresh();
      }),
    button("删除记忆", () => bag.dialog("删除记忆", bag.form([muted("确定从 Mac 的共享记忆中删除这条内容？")], "确认删除", async () => {
      await bag.write("DELETE", path, {});
      bag.closeDialog();
      await bag.refresh();
    })), "danger")));
}

module.exports = { workspace, projectDetails, newProject, memoryPage };
