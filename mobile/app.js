"use strict";

const { network, connectionLabels, relay, ambiguous } = require("./connection");
const { preference } = require("./storage");
const { node, row, card, muted, button, label, title, formatTime, picker, prose, statusText } = require("./ui");
const { icon } = require("./icons");
const { ORDERED_SCOPES, describeScope } = require("./scopes");
const { workspace, memoryPage, closeWorkspaceSheet } = require("./workspace");

const mainPane = document.querySelector("#main-pane");
const legacyTop = document.querySelector("#legacy-top");
const page = document.querySelector("#page");
const dialog = document.querySelector("#dialog");
const dialogBody = document.querySelector("#dialog-content");
const notice = document.querySelector("#notice");
const sidebar = document.querySelector("#sidebar");
const railNav = document.querySelector("#navigation");
const tabbar = document.querySelector("#tabbar");
const compactHistory = document.querySelector("#history-button");
const themeMeta = document.querySelector('meta[name="theme-color"]');

const useTabs = ["chat", "workspace", "memory", "settings"];
const names = { chat: "Chat", workspace: "Workspace", memory: "Memory", settings: "Settings" };

const state = {
  tab: useTabs.includes(location.hash.slice(1)) ? location.hash.slice(1) : "chat",
  chats: [], chatOffset: null, chatId: null, chat: null, messages: [], messageOffset: null,
  draft: "", draftModel: null, models: null, working: false, plan: null, live: null,
  workspace: null, lastData: null, title: "Character OS", memorySearch: "", memoryLayer: "all",
};

const writeKeys = new Map();
const darkMedia = matchMedia("(prefers-color-scheme: dark)");

function currentThemeSetting() {
  const saved = preference("theme");
  return ["light", "dark", "system"].includes(saved) ? saved : "system";
}

function isDarkTheme() {
  const mode = currentThemeSetting();
  return mode === "dark" || (mode !== "light" && darkMedia.matches);
}

function applyTheme(mode = currentThemeSetting()) {
  document.documentElement.dataset.theme = mode;
  if (themeMeta) themeMeta.content = isDarkTheme() ? "#0d0e10" : "#f5f5f3";
}

function toggleTheme() {
  const next = isDarkTheme() ? "light" : "dark";
  preference("theme", next);
  applyTheme(next);
  show();
}

darkMedia.addEventListener("change", () => {
  applyTheme();
  if (state.tab === "workspace") show();
});

const bag = {
  state, get, write, handle, dialog: showDialog, closeDialog, refresh, show, scrollPane,
  allowed: scope => transport.matches(scope),
  connection: () => transport.state(),
  probe: () => transport.probe(),
  navTo,
  openChat,
  ensureChat,
  setNotice,
  ambiguous,
  isDarkTheme,
  toggleTheme,
};

let viewEpoch = 0;
let generationFrame;
let eventTimer;
let deferredRefresh = false;
let probeView;
let composer;
let timeline;
let transient;
let historyDialog;
let pairAbort;

compactHistory.replaceChildren(icon("menu", 20));

function renderNavigation() {
  const hasBadge = workspace.blockerCount(bag) > 0;
  for (const container of [railNav, tabbar]) {
    if (!container) continue;
    container.replaceChildren(...useTabs.map(tab => {
      const active = state.tab === tab;
      return node("button", {
        type: "button",
        className: "tab",
        "data-tab": tab,
        "aria-label": names[tab],
        ...(active ? { "aria-current": "page" } : {}),
        click: () => navTo(tab),
      },
        node("span", { className: "tab-ic" },
          icon(tab, 22),
          tab === "workspace" && hasBadge && node("i", { className: "badge", "aria-hidden": "true" }),
        ),
        node("span", {}, names[tab]),
      );
    }));
  }
}

function setNotice(message = "") {
  notice.hidden = !message;
  notice.textContent = message;
}

function describe(error) {
  const known = {
    DEVICE_OFFLINE: "Mac 已离线。Mac 在线时会自动恢复。",
    SCOPE_REQUIRED: "这个操作需要在 Mac 上批准对应的客户端权限。",
    UNAUTHORIZED: "此配对已失效。请在 Mac 上生成新的配对码。",
    PLAN_STALE: "授权卡已过期或已变动。请重新加载。",
    PLAN_DECIDED: "这个授权已由其他窗口处理。",
    TURN_NOT_EDITABLE: "只能修改最新一轮普通对话。",
    CHAT_BUSY: "当前还有一轮对话或授权正在处理。",
    PLAN_UNAVAILABLE: "当前会话无法建立后台授权。请检查目标会话与路径。",
    PAIR_REJECTED: "Mac 拒绝了此配对。",
    PAIR_TIMEOUT: "配对已超时，请生成新配对码。",
    OUTCOME_UNKNOWN: "操作结果尚未确认。请先查看聊天或项目历史。",
    ARTIFACT_UNAVAILABLE: "文件已变更或无法读取，请在 Mac Workspace 查看。",
  };
  return known[error?.code] || (ambiguous(error) ? "连接中断，操作结果可能已保存。请先确认最新状态。" :
    error?.message || "操作未完成。");
}

async function handle(work) {
  try { setNotice(); return await work(); }
  catch (error) { setNotice(describe(error)); return undefined; }
}

const transport = network({
  changed(next, previous) {
    const btn = document.querySelector("#connection");
    btn.dataset.status = next.phase;
    btn.querySelector("span").textContent = connectionLabels[next.phase];
    const fingerprint = next.credentials?.clientId || next.phase;
    if (next.phase === "online" && fingerprint !== probeView) {
      probeView = fingerprint;
      state.chatId ||= preference("chat-" + next.credentials.deviceId);
      void handle(() => refresh(true));
    } else if (["unpaired", "revoked"].includes(next.phase)) {
      probeView = null;
      state.chats = []; state.chatId = state.chat = state.plan = state.live = null;
      state.messages = []; state.models = null; state.workspace = null; state.draft = ""; state.draftModel = null;
      state.title = "Character OS"; state.lastData = null; writeKeys.clear();
      closeWorkspaceSheet();
      closeDialog();
      show();
      if (next.phase === "revoked") setNotice("配对已失效。请在 Mac 上生成新的配对码。");
    } else if (previous !== next.phase) {
      if (next.phase !== "online") {
        probeView = null;
        state.live = null;
        if (pairAbort === undefined) show();
      }
    } else if ((state.tab === "settings" || state.tab === "workspace") && !dialog.open) {
      show();
    }
    if (["connecting", "network", "offline"].includes(next.phase)) {
      if (composer) composer.querySelector("button[data-send]")?.setAttribute("disabled", "");
    }
  },
  async received(event) {
    if (event.event === "reset") { await refresh(true); return; }
    if (event.event === "ready") return;
    const data = event.data?.data || {};
    const selected = event.data?.object?.id === state.chatId;
    if ((event.event === "chat.stream" || event.event === "chat.tools") && selected && data.userMessageId) {
      state.live = { ...(state.live?.userMessageId === data.userMessageId ? state.live : {}), ...data };
      state.chat && (state.chat.generating = true);
      paintLive();
      return;
    }
    if (event.event === "chat.changed" || event.event.startsWith("approval.") ||
        /^(project|task|quota|agents?|telemetry)\./.test(event.event)) {
      if (selected && event.event === "chat.changed" && data.reason === "stream-finished") state.live = null;
      clearTimeout(eventTimer);
      eventTimer = setTimeout(() => {
        if (dialog.open || state.working) deferredRefresh = true;
        else void handle(() => refresh());
      }, 200);
    }
  },
  lost() { /* The next successful probe resumes from the last applied cursor. */ },
});

function get(route) { return transport.request("GET", route).then(reply => reply.data); }

async function write(method, route, body, logicalKey = route + JSON.stringify(body)) {
  if (writeKeys.size >= 16 && !writeKeys.has(logicalKey)) throw new Error("有多项操作结果待确认。请刷新对应记录。");
  const key = writeKeys.get(logicalKey) || crypto.randomUUID();
  writeKeys.set(logicalKey, key);
  try {
    const response = await transport.request(method, route, { body, key });
    writeKeys.delete(logicalKey);
    return response.data;
  } catch (error) {
    if (!ambiguous(error)) writeKeys.delete(logicalKey);
    throw error;
  }
}

function showDialog(heading, content, close = true) {
  dialogBody.replaceChildren(node("div", { className: "row space dialog-head" },
    node("h2", { id: "dialog-title" }, heading),
    close && button("关闭", closeDialog, "ghost")), content);
  if (!dialog.open) dialog.showModal();
}
function closeDialog() { if (dialog.open) dialog.close(); }
dialog.addEventListener("close", () => {
  pairAbort?.abort();
  pairAbort = undefined;
  historyDialog = false;
  dialogBody.replaceChildren();
  if (deferredRefresh) { deferredRefresh = false; void handle(() => refresh(true)); }
});

function scrollPane(content) { return node("div", { className: "scroll" }, node("div", { className: "content" }, content)); }

function navigate(tab) {
  if (!useTabs.includes(tab)) return;
  if (state.tab === tab) return;
  closeWorkspaceSheet();
  state.tab = tab;
  show();
  void handle(() => refresh());
}

function navTo(tab) {
  if (!useTabs.includes(tab)) return;
  if (location.hash !== "#" + tab) location.hash = tab;
  navigate(tab);
}
addEventListener("hashchange", () => navigate(location.hash.slice(1) || "chat"));
document.querySelector("#connection").addEventListener("click", () => navTo("settings"));
compactHistory.addEventListener("click", () => {
  historyDialog = true;
  showDialog("聊天历史", historyList());
});

function memoryKey() { return "chat-" + transport.state().credentials?.deviceId; }
function historyList() {
  const choices = state.chats.filter(item => item.messageCount > 0);
  return node("div", { className: "history" },
    button("＋ 新建聊天", () => openChat(null), "primary"),
    choices.map(chat => button(chat.title || "无标题聊天", () => openChat(chat.id), chat.id === state.chatId ? "selected" : "ghost")),
    state.chatOffset != null && button("更多聊天", () => handle(async () => {
      const out = await get("/chats?limit=40&offset=" + state.chatOffset);
      state.chats = merge(state.chats, out.items);
      state.chatOffset = out.nextOffset;
      renderHistory();
      if (historyDialog) showDialog("聊天历史", historyList());
    })));
}

function renderHistory() {
  sidebar.replaceChildren(state.tab === "chat" && transport.state().phase === "online" ? historyList() : "");
}

function openChat(id) {
  if (state.working) return;
  state.chatId = id;
  state.chat = state.plan = state.live = null;
  state.messages = []; state.messageOffset = null;
  state.draft = ""; state.draftModel = null;
  if (transport.state().credentials) preference(memoryKey(), id);
  closeWorkspaceSheet();
  closeDialog();
  navTo("chat");
  show();
  void handle(() => refresh(true));
}

function merge(first, next) {
  return [...new Map([...first, ...next].map(item => [item.id, item])).values()];
}

async function ensureChat() {
  if (state.chatId) return state.chatId;
  const created = await write("POST", "/chats", {}, "new-chat");
  state.chatId = created.chatId;
  preference(memoryKey(), state.chatId);
  if (state.draftModel) {
    await write("PATCH", "/chats/" + encodeURIComponent(state.chatId) + "/model", state.draftModel);
    state.draftModel = null;
  }
  return created.chatId;
}

async function refresh(deep = false) {
  if (transport.state().phase !== "online") return;
  const epoch = ++viewEpoch;
  const chatId = state.chatId;
  const tab = state.tab;
  const pending = [];
  if (deep || !state.models) pending.push(get("/models").then(model => {
    if (epoch === viewEpoch) state.models = model;
  }));
  if (deep) pending.push(get("/character").then(character => {
    if (epoch === viewEpoch) state.title = character.name || "Character OS";
  }));
  if (tab === "chat") {
    pending.push(get("/chats?limit=40").then(chatList => {
      if (epoch !== viewEpoch) return;
      state.chats = merge(chatList.items, state.chats.filter(chat => !chatList.items.some(fresh => fresh.id === chat.id)));
      if (state.chatOffset == null || deep) state.chatOffset = chatList.nextOffset;
    }));
    if (chatId) pending.push(loadChat(chatId, epoch));
  }
  if (tab === "workspace") pending.push(workspace.load(bag, epoch));
  if (tab === "memory" && bag.allowed("memory")) pending.push(memoryPage.load(bag, epoch));
  await Promise.all(pending);
  if (epoch !== viewEpoch) return;
  state.lastData = Date.now();
  show();
}
bag.valid = epoch => epoch === viewEpoch;

async function loadChat(id, epoch) {
  const route = "/chats/" + encodeURIComponent(id);
  try {
    const [meta, history] = await Promise.all([get(route), get(route + "/messages?limit=40")]);
    if (epoch !== viewEpoch || state.chatId !== id) return;
    state.chat = meta;
    state.plan = meta.plan;
    if (!meta.generating) state.live = null;
    else if (meta.active && state.live?.userMessageId !== meta.active.userMessageId) state.live = meta.active;
    const keep = state.messages.length > 40 && state.loadedChat === id && history.items.length === 40;
    const old = keep ? state.messages.filter(m => m.createdAt < history.items.at(-1).createdAt) : [];
    state.messages = merge(history.items, old);
    state.messageOffset = keep ? Math.max(history.nextOffset ?? 0, state.messages.length) : history.nextOffset;
    state.loadedChat = id;
  } catch (error) {
    if (error.code !== "CHAT_NOT_FOUND" || epoch !== viewEpoch) throw error;
    state.chatId = null; state.chat = null; state.messages = [];
    preference(memoryKey(), null);
  }
}

function show() {
  let anchor;
  const scrollView = page.querySelector(".scroll:not(.chat-scroll), .ws-scroll");
  const viewKey = state.tab;
  const top = scrollView?.dataset.view === viewKey ? scrollView.scrollTop : 0;

  if (state.tab === "chat") {
    const scroller = page.querySelector(".chat-scroll");
    if (scroller && scroller.dataset.chat === String(state.chatId)) {
      anchor = { near: scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 110, top: scroller.scrollTop };
    }
    if (document.activeElement === composer?.querySelector("textarea")) {
      if (transport.state().phase === "online" && timeline) {
        renderNavigation();
        renderHistory();
        renderThread();
        updateComposer();
        return;
      }
    }
  }

  composer = timeline = transient = null;
  renderNavigation();

  const { phase } = transport.state();
  const isPaired = !["unpaired", "revoked"].includes(phase);
  const useWorkspaceHeader = state.tab === "workspace" && isPaired;
  legacyTop.hidden = useWorkspaceHeader;
  mainPane.classList.toggle("is-workspace-pane", useWorkspaceHeader);

  document.querySelector("#page-title").textContent = state.tab === "chat" && state.chat?.title ? state.chat.title : names[state.tab];
  compactHistory.hidden = state.tab !== "chat" || phase !== "online";
  renderHistory();

  if (state.tab === "settings") {
    const content = settingsPage();
    page.replaceChildren(content);
    content.dataset.view = viewKey;
    content.scrollTop = top;
    return;
  }

  // Paired clients viewing Workspace get the full Workspace v2 layout (including offline/reconnecting states)
  if (state.tab === "workspace" && isPaired) {
    const wsNode = workspace.render(bag);
    page.replaceChildren(wsNode);
    wsNode.dataset.view = viewKey;
    wsNode.scrollTop = top;
    return;
  }

  if (phase !== "online") {
    const available = ["unpaired", "revoked"].includes(phase);
    page.replaceChildren(node("section", { className: "hero" },
      node("img", { src: "/icon-192.png", alt: "" }),
      node("h2", {}, available ? "连接你的 Mac" : connectionLabels[phase]),
      node("p", {}, available ? "使用 Mac 上生成的配对码，继续你的聊天与项目。" : "连接恢复后会重新读取 Mac 上的状态。"),
      button(available ? "开始配对" : "重试连接", () => available ? pairDialog() : transport.probe(), "primary")));
    return;
  }

  if (state.tab === "chat") {
    renderChat();
    const scroller = page.querySelector(".chat-scroll");
    if (scroller) scroller.scrollTop = anchor && !anchor.near ? anchor.top : scroller.scrollHeight;
  } else {
    page.replaceChildren(scrollPane(memoryPage.render(bag)));
  }

  const nextView = page.querySelector(".scroll:not(.chat-scroll), .ws-scroll");
  if (nextView) { nextView.dataset.view = viewKey; nextView.scrollTop = top; }
}

function renderChat() {
  const thread = node("div", { className: "thread" });
  const area = node("div", { className: "scroll chat-scroll", "data-chat": String(state.chatId) }, thread);
  timeline = thread;
  const field = node("textarea", {
    rows: 1, maxlength: 32000, placeholder: "发一条消息…", "aria-label": "消息",
    value: state.draft, input: event => {
      state.draft = event.target.value;
      updateComposer();
    },
    keydown: event => {
      if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && !event.isComposing) { event.preventDefault(); void send(); }
    },
  });
  composer = node("form", { className: "composer", submit: event => { event.preventDefault(); void send(); } },
    node("div", { className: "composer-box" }, field, node("div", { className: "row space" },
      node("div", { className: "row model-options" }, button("选择模型", modelsDialog, "model ghost"),
        node("span", { className: "effort-choice" })),
      node("button", { type: "submit", className: "button primary", "data-send": "true" }, "发送"))));
  page.replaceChildren(area, composer);
  renderThread();
  updateComposer();
}

function updateComposer() {
  if (!composer) return;
  const stop = Boolean(state.live?.userMessageId || state.chat?.active?.userMessageId);
  const busy = Boolean(state.chat?.generating || stop);
  const selected = state.models?.profiles?.find(model => model.id === state.draftModel?.profileId);
  const profile = selected || state.chat?.model || state.models?.profiles?.find(model => model.id === state.models.defaultId);
  const model = composer.querySelector(".model");
  model.textContent = profile ? profile.name || profile.model : "选择模型";
  model.disabled = !bag.allowed("chat") || busy || state.working;
  const holder = composer.querySelector(".effort-choice");
  const levels = profile?.supportedEfforts || [];
  const chosen = state.draftModel?.effort ?? profile?.sessionEffort ?? "";
  const base = profile?.profileEffort || profile?.capabilities?.defaultLevel;
  const signature = JSON.stringify([state.chatId, profile?.id, levels, chosen, base]);
  if (holder.dataset.key !== signature) {
    holder.dataset.key = signature;
    holder.replaceChildren();
    if (levels.length) {
      const id = state.chatId;
      const menu = picker([["", base ? "默认 · " + base : "默认"], ...levels.map(v => [v, v])], chosen, "推理档位");
      menu.addEventListener("change", async () => {
        if (id !== state.chatId || state.working) return;
        const selection = { profileId: profile.id, effort: menu.value };
        state.working = true;
        updateComposer();
        await handle(async () => {
          if (id) await write("PATCH", "/chats/" + encodeURIComponent(id) + "/model", selection);
          else state.draftModel = selection;
          await refresh();
        });
        holder.dataset.key = "";
        state.working = false;
        updateComposer();
      });
      holder.append(menu);
    }
  }
  if (holder.firstChild) holder.firstChild.disabled = model.disabled || Boolean(state.plan);
  const action = composer.querySelector("[data-send]");
  action.textContent = stop ? "停止" : "发送";
  action.disabled = !bag.allowed("chat") || state.working || transport.state().phase !== "online" ||
    (!stop && (!state.draft.trim() || busy || Boolean(state.plan)));
}

function renderThread() {
  if (!timeline) return;
  const history = [...state.messages].reverse();
  const scroll = timeline.parentElement;
  const near = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 110;
  const content = [];
  if (!state.chatId && !history.length) {
    content.push(node("div", { className: "hero" },
      node("img", { src: "/icon-192.png", alt: "" }), node("h2", {}, state.title), muted("开始一段新对话。")));
  }
  if (state.messageOffset != null) content.push(button("更早的消息", () => handle(async () => {
    const id = state.chatId;
    const oldHeight = scroll.scrollHeight;
    const older = await get("/chats/" + encodeURIComponent(id) + "/messages?limit=40&offset=" + state.messageOffset);
    if (id !== state.chatId) return;
    state.messages = merge(state.messages, older.items);
    state.messageOffset = older.nextOffset;
    renderThread();
    scroll.scrollTop += scroll.scrollHeight - oldHeight;
  }), "ghost"));
  const latest = history.at(-1);
  const lastUser = latest?.role === "assistant" ? history.at(-2) : latest;
  const simple = latest && lastUser?.role === "user" && [latest, lastUser].every(item =>
    item.text && !item.steps?.length && !item.receipt && !item.planId && !item.planDecision);
  for (const message of history) {
    const user = message.role === "user";
    const action = simple && bag.allowed("chat") && !state.chat?.generating && !state.plan &&
      (user ? message === lastUser : message === latest);
    const tools = message.steps?.length && node("details", {},
      node("summary", {}, "工具活动"), message.steps.map(toolLine));
    content.push(node("article", { className: "turn " + (user ? "user" : "assistant") },
      !user && node("div", { className: "turn-label" }, message.receipt ? "执行回执" : state.title),
      message.text == null ? muted("此内容仅在 Mac 上可见。") : prose(message.text, user),
      tools,
      message.receipt?.taskId?.startsWith("goal:") && button("打开项目", () => {
        navTo("workspace");
        workspace.openProject(bag, message.receipt.taskId);
      }, "ghost"),
      node("div", { className: "row" },
        message.text && button("复制", () => handle(async () => {
          await navigator.clipboard.writeText(message.text); setNotice("已复制");
        }), "ghost"),
        action && button(user ? "编辑" : "重新生成", () => reviseDialog(message), "ghost"))));
  }
  transient = node("div", { "aria-live": "off" });
  content.push(transient);
  if (state.plan) content.push(authorization(state.plan));
  timeline.replaceChildren(...content);
  paintLive();
  if (near) scroll.scrollTop = scroll.scrollHeight;
}

function toolLine(step) {
  return node("p", { className: "muted" }, step.tool?.replaceAll("_", " ") || "工具", " · ", statusText(step.stage || step.status));
}

function paintLive() {
  if (generationFrame) return;
  generationFrame = requestAnimationFrame(() => {
    generationFrame = null;
    if (!transient || !timeline) return;
    const scroll = timeline.parentElement;
    const nearBottom = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 110;
    const live = state.live;
    transient.replaceChildren();
    if (live) transient.append(node("article", { className: "turn assistant", "data-stream": "true" },
      node("div", { className: "turn-label", role: "status" }, state.title + " · 正在回复"),
      live.text ? prose(live.text) : muted("正在生成…"), live.steps?.map(toolLine) || []));
    updateComposer();
    if (nearBottom) scroll.scrollTop = scroll.scrollHeight;
  });
}

async function send() {
  if (state.working || !bag.allowed("chat")) return;
  const userMessageId = state.live?.userMessageId || state.chat?.active?.userMessageId;
  const text = state.draft.trim();
  if (!userMessageId && (!text || state.chat?.generating || state.plan)) return;
  state.working = true;
  updateComposer();
  await handle(async () => {
    const id = await ensureChat();
    const route = "/chats/" + encodeURIComponent(id);
    if (userMessageId) await write("POST", route + "/stop", { userMessageId });
    else {
      await write("POST", route + "/messages", { text });
      if (state.chatId === id && state.draft.trim() === text) {
        state.draft = "";
        const field = composer?.querySelector("textarea");
        if (field) field.value = "";
      }
    }
    await refresh();
  });
  state.working = false;
  deferredRefresh = false;
  updateComposer();
  if (transport.state().phase === "online") void handle(() => refresh());
}

function reviseDialog(message) {
  const editing = message.role === "user";
  const field = node("textarea", { rows: 5, required: true, maxlength: 32000, value: message.text });
  const id = state.chatId;
  const route = "/chats/" + encodeURIComponent(id) + "/messages/" + encodeURIComponent(message.id);
  showDialog(editing ? "编辑最新消息" : "重新生成回复", actionForm([
    editing ? label("消息", field) : muted("替换这一轮的回复。"),
  ], editing ? "保存并发送" : "重新生成", async () => {
    await write(editing ? "PATCH" : "POST", route + (editing ? "" : "/regenerate"), editing ? { text: field.value } : {});
    closeDialog();
    await refresh();
  }));
}

function modelsDialog() {
  const profiles = state.models?.profiles || [];
  if (!profiles.length) { showDialog("选择模型", muted("请在 Mac 上配置模型。")); return; }
  const picked = picker(profiles.map(profile => [profile.id, profile.name || profile.model]),
    state.draftModel?.profileId || state.chat?.model?.id || state.models.defaultId, "模型");
  const options = node("div");
  let effort;
  function showEfforts() {
    const profile = profiles.find(model => model.id === picked.value);
    effort = picker([["", "默认"], ...(profile?.supportedEfforts || []).map(name => [name, name])],
      (state.chat?.model?.id === picked.value ? state.chat.model.sessionEffort : null) ??
      (state.draftModel?.profileId === picked.value ? state.draftModel.effort : null) ?? "", "推理档位");
    options.replaceChildren(...(profile?.supportedEfforts?.length ? [label("推理档位", effort)] : []));
  }
  picked.addEventListener("change", showEfforts);
  showEfforts();
  showDialog("会话模型", actionForm([label("模型", picked), options], "应用", async () => {
    const selection = { profileId: picked.value, effort: effort.value };
    if (state.chatId) await write("PATCH", "/chats/" + encodeURIComponent(state.chatId) + "/model", selection);
    else state.draftModel = selection;
    closeDialog();
    await refresh();
  }));
}

function authorization(plan) {
  const scope = plan.scope;
  const canDecide = plan.coreDecidable && bag.allowed("approve") && plan.expiresAt > Date.now();
  const approve = approved => showDialog(approved ? "批准后台执行" : "拒绝这份授权",
    actionForm([muted(approved ? scope?.goal || plan.preview?.message || "确认按卡片范围执行。" : "这份授权将关闭。")],
      approved ? "确认批准" : "确认拒绝", async () => {
        const route = "/chats/" + encodeURIComponent(plan.sessionId) + "/plans/" + encodeURIComponent(plan.id) + "/decision";
        try {
          const decision = await write("POST", route, { version: plan.version, approved });
          closeDialog();
          await refresh();
          if (decision.projectId) setNotice("项目已批准。可在 Workspace 查看执行进度。");
        } catch (error) {
          if (ambiguous(error) || error.code === "PLAN_DECIDED") {
            const decision = await get(route).catch(() => null);
            if (decision) { closeDialog(); await refresh(); return; }
          }
          throw error;
        }
      }));
  return card(node("div", { className: "row space" }, node("h2", {}, "项目授权"), node("span", { className: "pill" }, "待确认")),
    scope && node("p", {}, scope.goal),
    scope && muted("核验 " + (scope.verifyPaths.join("、") || "报告") + " · " +
      (scope.writePaths.length ? "可写 " + scope.writePaths.join("、") : "只读")),
    plan.preview?.message && node("details", {}, node("summary", {}, "查看授权范围"),
      node("p", { className: "plan-preview" }, plan.preview.message)),
    canDecide ? row(button("拒绝", () => approve(false)), button("批准", () => approve(true), "primary"))
      : muted(plan.coreDecidable ? `此客户端未获批「${describeScope("approve").name}」权限，或授权已过期。` : "请在 Mac 上处理此授权。"));
}

function actionForm(contents, submitLabel, work) {
  const error = node("p", { className: "alert", role: "alert", hidden: true });
  const submit = node("button", { className: "button primary", type: "submit" }, submitLabel);
  const form = node("form", { className: "stack", submit: async event => {
    event.preventDefault();
    error.hidden = true;
    submit.disabled = true;
    try { await work(); }
    catch (failure) { error.textContent = describe(failure); error.hidden = false; }
    finally { submit.disabled = false; }
  } }, contents, error, row(submit));
  return form;
}
bag.form = actionForm;

function scopeGuideDetails() {
  return node("details", {},
    node("summary", { className: "ws-link" }, "查看各项权限说明"),
    node("div", { className: "scope-list" },
      ...ORDERED_SCOPES.map(id => {
        const info = describeScope(id);
        return node("div", { className: "scope-item" },
          node("div", { className: "scope-item-title" }, info.name),
          node("div", { className: "scope-item-desc" }, info.description),
        );
      }),
    ),
  );
}

function pairDialog() {
  const code = node("input", { type: "password", required: true, maxlength: 180, autocomplete: "off",
    spellcheck: false, autocapitalize: "none", "aria-label": "配对码" });
  const name = node("input", { type: "text", value: "Character Web", required: true, maxlength: 70, autocomplete: "off" });
  const fingerprint = muted("请先在 Mac 的 Settings → 通用 → Character Network 生成一次性配对码。");
  showDialog("配对这台浏览器", actionForm([
    label("客户端名称", name),
    label("一次性配对码", code),
    fingerprint,
    scopeGuideDetails(),
  ],
    "请求配对", async () => {
      if (!window.isSecureContext || !crypto.subtle || !window.indexedDB) throw new Error("请使用支持安全存储的 HTTPS 浏览器。");
      pairAbort?.abort();
      const controller = new AbortController();
      pairAbort = controller;
      const value = code.value.trim();
      code.value = "";
      try {
        await transport.pair({
          code: value,
          name: name.value.trim(),
          signal: controller.signal,
          onFingerprint(id) {
            fingerprint.textContent = `安全指纹 ${id}。请在 Mac 核对相同指纹后选择所需权限并批准（请保留「${describeScope("read").name}」）。`;
          },
        });
        closeDialog();
        await transport.probe();
      } finally {
        pairAbort = undefined;
      }
    }));
}

function settingsPage() {
  const connection = transport.state();
  const themes = picker([["system", "跟随系统"], ["light", "浅色"], ["dark", "深色"]], currentThemeSetting(), "外观");
  themes.addEventListener("change", () => {
    preference("theme", themes.value);
    applyTheme(themes.value);
  });
  const profiles = state.models?.profiles || [];
  const choice = picker(profiles.map(item => [item.id, item.name || item.model]), state.models?.defaultId, "全局默认模型");
  const status = card(node("div", { className: "row space" }, node("h2", {}, "设备连接"),
    node("span", { className: "pill" }, connectionLabels[connection.phase])),
    muted(relay),
    connection.credentials && muted("最近在线 " + formatTime(connection.lastSeen)),
    connection.credentials ? row(button("重新检查", transport.probe), button("退出此浏览器", () =>
      showDialog("退出此浏览器", actionForm([muted("将清除本浏览器的配对。正在执行的项目会在 Mac 上继续。可在 Mac Settings 单独撤销客户端。")],
        "确认退出", async () => { await transport.forget(); closeDialog(); })), "danger"))
      : button("设备配对", pairDialog, "primary"));

  const grantedScopes = connection.credentials
    ? (connection.identity?.scopes || connection.credentials.scopes || [])
    : [];
  const permissions = connection.credentials && card(
    node("div", { className: "row space" },
      node("h2", {}, "已授权客户端权限"),
      node("span", { className: "pill num" }, `${grantedScopes.length} 项`),
    ),
    grantedScopes.length
      ? node("div", { className: "scope-list" },
        ...grantedScopes.map(scope => {
          const info = describeScope(scope);
          return node("div", { className: "scope-item" },
            node("div", { className: "scope-item-title" }, info.name),
            node("div", { className: "scope-item-desc" }, info.description),
          );
        }),
      )
      : muted("连接 Mac 后可同步已批准的权限清单。"),
    muted("如需增减权限或撤销此客户端，请在 Mac 的 Settings → Character Network 中管理。"),
  );

  const models = card(node("h2", {}, "全局默认模型"),
    profiles.length ? label("模型", choice) : muted("连接 Mac 后可查看可用模型。"),
    bag.allowed("preferences") && button("设为默认", () => handle(async () => {
      if (!choice.value) return;
      await write("PATCH", "/models/default", { profileId: choice.value });
      await refresh(true);
      setNotice("已同步到 Mac。");
    }), "primary", !choice.value),
    profiles.length && !bag.allowed("preferences") && muted(`更改全局默认模型需要 Mac 批准「${describeScope("preferences").name}」权限。`));

  return scrollPane([
    title("设置"),
    status,
    permissions,
    models,
    card(node("h2", {}, "外观"), label("主题", themes)),
    card(node("h2", {}, "安装到主屏幕"), muted("iOS Safari 在分享菜单中选择「添加到主屏幕」。Android Chrome 在菜单中选择「安装应用」。")),
  ]);
}

applyTheme();
if (window.visualViewport) {
  const updateViewport = () => {
    const keyboard = window.visualViewport.scale === 1 && innerHeight - window.visualViewport.height > 110;
    document.documentElement.toggleAttribute("data-keyboard", keyboard);
    document.documentElement.style.setProperty("--visible-height", keyboard ? Math.ceil(window.visualViewport.height) + "px" : "");
  };
  window.visualViewport.addEventListener("resize", updateViewport);
  window.addEventListener("orientationchange", updateViewport);
}
if ("serviceWorker" in navigator && window.isSecureContext) {
  addEventListener("load", () => { navigator.serviceWorker.register("/sw.js").catch(() => {}); });
}
show();
void handle(() => transport.restore());
