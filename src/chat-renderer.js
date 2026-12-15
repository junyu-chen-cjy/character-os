"use strict";

const STRINGS = {
  en: {
    chatModelsHeading: "Character OS chat models", manageModels: "Manage models", addModel: "Add model", setDefaultModel: "Set default", defaultModel: "Default", testConnection: "Test connection", testConnected: "Verified response from {model}", noModels: "No models configured",
    profileName: "Profile name", newModelProfile: "New model profile", discoverModels: "Fetch model list", reasoningEffort: "Reasoning effort (compatible endpoints)", providerDefault: "Provider default", confirmDeleteProfile: "Confirm profile deletion",
    searchChats: "Search chats", renameChat: "Rename", deleteChat: "Delete", deleteChatConfirm: "Delete this local chat?", copyReply: "Copy", regenerateReply: "Regenerate text", retryReply: "Retry text",
    windowTitle: "Character OS · Command",
    title: "Command",
    newChat: "New",
    newChatTitle: "New conversation (⌘N)",
    historyTitle: "History",
    recentThreads: "Recent",
    untitledThread: "Untitled",
    connectModel: "Connect model",
    editModelTitle: "Model settings",
    unconfiguredNotice: "No model connected.",
    keyNeedsReentryNotice: "Cannot read the saved API key. Check any Keychain prompt or open Model Settings.",
    awaitingReply: "Waiting for first output…",
    waitingNextReply: "Waiting for model reply…",
    reasoningReply: "Model is reasoning…",
    toolCallingReply: "Preparing tool call…",
    configureButton: "Configure model",
    reenterKeyButton: "Re-enter key",
    placeholder: "Ask anything or give a command…",
    moreTitle: "More",
    closeTitle: "Close (Esc)",
    historyLabel: "History",
    modelLabel: "Model",
    noHistory: "No conversations yet.",
    send: "Send",
    sendTitle: "Send message (Enter)",
    stop: "Stop generating",
    generating: "Generating…",
    modalTitle: "Model Settings",
    baseUrl: "Base URL",
    modelId: "Model ID",
    apiKey: "API Key",
    apiKeyPlaceholder: "Optional for local endpoints",
    apiKeySavedPlaceholder: "Leave blank to keep saved key",
    keyHint: "Encrypted locally with system credential storage.",
    keySavedHint: "A key is saved for this endpoint. Enter a new key to replace it.",
    clearKey: "Remove saved key",
    systemPrompt: "System Prompt",
    systemPromptPlaceholder: "Optional system instructions",
    modelImageInput: "Model supports image input",
    computerObserving: "Observing",
    computerOperating: "Operating",
    computerConfirming: "Waiting for confirmation",
    computerDone: "Succeeded",
    computerError: "Failed",
    computerStopped: "Stopped",
    computerUnverified: "Result unverified",
    computerApprove: "Approve",
    cancel: "Cancel",
    save: "Save",
    unreachable: "Could not reach the command window.",
    stepSearchingFiles: "Searching files…",
    stepFoundFiles: "Found {n} file(s)",
    stepOpeningFile: "Opening file…",
    stepOpenedFile: "Opened {name}",
    stepLocatingAgents: "Locating Agent sessions…",
    stepFoundSessions: "Checked {n} Agent session(s)",
    stepReadingQuota: "Checking AI quotas…",
    stepReadQuota: "Checked AI quotas",
    stepSendingAgent: "Sending task to Agent…",
    stepPreparing: "Preparing delegation in background…",
    stepLocating: "Locating target session…",
    stepSwitchingModel: "Switching client model & effort…",
    stepConfirmTitle: "Confirm Agent delegation",
    stepConfirmSend: "Send",
    confirmCreate: "Create folder", shareExcerpt: "Share this excerpt with the configured model", shareProjectNames: "Share these project names with the configured model", chooseTarget: "Choose project and conversation",
    stepTaskSent: "Submitted (awaiting Agent start)",
    stepTaskQueued: "Codex queued in background (0 switches)",
    stepUnconfirmed: "Submission unconfirmed (inspect client before retrying)",
    stepRunning: "Agent running…",
    stepAwaitingApproval: "Awaiting native Agent approval",
    stepCompleted: "Completed",
    currentTargetModel: "Current client model", targetEffort: "Client effort",
    stepBlankDraftLabel: "Current blank chat",
    stepNewSessionLabel: "New blank chat (created in {project} after confirm)",
    badgeBackgroundDelivery: "Background delivery · no foreground switch",
    badgeBriefForeground: "1x brief client switch after confirm · auto-restores",
    badgeModelPendingVerify: "Model verified on live menu during execute",
    badgeModelVerified: "Model verified",
    stepCancelled: "Cancelled",
    stepFailed: "Failed",
    stepOpenBtn: "Open",
    stepToolsUnsupported: "This model does not support tool calling; switched to plain chat.",
    scrollToBottomTitle: "Scroll to bottom",
    compactTitle: "Shrink to compact bar (Compact)",
    expandTitle: "Expand chat panel (Expanded)",
    collapseToPetTitle: "Close & collapse to pet (Collapsed)",
    autoExpandOnReply: "Auto-expand after sending",
    useSessionMemory: "Use memory in this chat",
    openInStudio: "Open in Chat Studio",
    memoryOffBadge: "Memory off",
    confirmForgetMemory: "Confirm memory deletion",
    confirmForgetBtn: "Delete memory",
    confirmUpdateIdentity: "Confirm identity update",
    confirmUpdateIdentityBtn: "Update identity",
    memRemembered: "Remembered",
    memUpdated: "Memory updated",
    memForgotten: "Memory deleted",
    memUsed: "Used memory",
    stepMemorySearching: "Checking memory…",
    stepMemoryChecked: "Checked memory",
    stepMemorySaving: "Saving memory…",
    stepMemoryDeleting: "Deleting memory…",
    stepIdentityChecked: "Checked character identity",
    stepIdentityUpdated: "Updated character identity",
    snapToPetHint: "Drag to move · Double-click to snap next to pet",
  },
  zh: {
    chatModelsHeading: "Character OS 聊天模型", manageModels: "管理模型", addModel: "添加模型", setDefaultModel: "设为默认", defaultModel: "默认", testConnection: "测试连接", testConnected: "已收到 {model} 的测试响应", noModels: "还没有模型配置",
    profileName: "配置名称", newModelProfile: "新建模型配置", discoverModels: "获取模型列表", reasoningEffort: "推理档位（仅兼容接口）", providerDefault: "服务商默认", confirmDeleteProfile: "确认删除模型配置",
    searchChats: "搜索聊天", renameChat: "重命名", deleteChat: "删除", deleteChatConfirm: "删除这条本地聊天？", copyReply: "复制", regenerateReply: "重新生成文本", retryReply: "重试文本",
    windowTitle: "Character OS · 指令",
    title: "指令",
    newChat: "新对话",
    newChatTitle: "新建对话 (⌘N)",
    historyTitle: "历史记录",
    recentThreads: "最近对话",
    untitledThread: "未命名对话",
    connectModel: "未配置模型",
    editModelTitle: "模型配置",
    unconfiguredNotice: "尚未配置模型接口。",
    keyNeedsReentryNotice: "暂时无法读取已保存的 API Key。请检查钥匙串提示或打开模型设置。",
    awaitingReply: "等待首个输出…",
    waitingNextReply: "等待模型继续输出…",
    reasoningReply: "模型正在推理…",
    toolCallingReply: "正在准备工具调用…",
    configureButton: "配置模型",
    reenterKeyButton: "重新输入密钥",
    placeholder: "输入问题或指令…",
    moreTitle: "更多",
    closeTitle: "关闭 (Esc)",
    historyLabel: "历史记录",
    modelLabel: "模型",
    noHistory: "还没有对话。",
    send: "发送",
    sendTitle: "发送消息 (Enter)",
    stop: "停止生成",
    generating: "生成中…",
    modalTitle: "模型配置",
    baseUrl: "接口地址 (Base URL)",
    modelId: "模型 ID",
    apiKey: "API 密钥",
    apiKeyPlaceholder: "本地免鉴权接口可留空",
    apiKeySavedPlaceholder: "留空则保留已保存的密钥",
    keyHint: "API 密钥通过系统钥匙串在本机加密存储。",
    keySavedHint: "当前接口已保存密钥，输入新密钥即可替换。",
    clearKey: "移除已保存密钥",
    systemPrompt: "系统提示词",
    systemPromptPlaceholder: "可选的全局指令",
    modelImageInput: "模型支持图像输入",
    computerObserving: "正在观察",
    computerOperating: "正在操作",
    computerConfirming: "等待确认",
    computerDone: "操作成功",
    computerError: "操作失败",
    computerStopped: "已停止",
    computerUnverified: "结果待验证",
    computerApprove: "批准",
    cancel: "取消",
    save: "保存",
    unreachable: "无法连接指令窗口。",
    stepSearchingFiles: "正在查找文件…",
    stepFoundFiles: "找到 {n} 个结果",
    stepOpeningFile: "正在打开文件…",
    stepOpenedFile: "已打开 {name}",
    stepLocatingAgents: "正在定位 Agent 会话…",
    stepFoundSessions: "已读取 {n} 个 Agent 会话",
    stepReadingQuota: "正在读取服务额度…",
    stepReadQuota: "已读取服务额度",
    stepSendingAgent: "正在向 Agent 发送任务…",
    stepPreparing: "正在后台准备委托信息…",
    stepLocating: "正在定位目标会话…",
    stepSwitchingModel: "正在切换客户端模型与档位…",
    stepConfirmTitle: "等待确认 · 发送任务",
    stepConfirmSend: "确认发送",
    confirmCreate: "创建文件夹", shareExcerpt: "向当前模型提供以下摘录", shareProjectNames: "向当前模型提供以下项目名称", chooseTarget: "选择项目和会话",
    stepTaskSent: "已提交任务（等待 Agent 开始执行）",
    stepTaskQueued: "Codex 已后台入队（不切前台）",
    stepUnconfirmed: "提交状态未确认（请先检查客户端，勿自动重试）",
    stepRunning: "Agent 执行中…",
    stepAwaitingApproval: "等待客户端原生审批",
    stepCompleted: "已完成",
    currentTargetModel: "保留客户端当前模型", targetEffort: "客户端推理档位",
    stepBlankDraftLabel: "当前空白对话",
    stepNewSessionLabel: "新建空白对话（确认后在 {project} 自动创建）",
    badgeBackgroundDelivery: "后台直接投递 · 不切前台",
    badgeBriefForeground: "确认后短暂切换 1 次客户端并自动切回",
    badgeModelPendingVerify: "模型将在执行时按实时菜单核验",
    badgeModelVerified: "模型已核验",
    stepCancelled: "已取消",
    stepFailed: "执行失败",
    stepOpenBtn: "打开",
    stepToolsUnsupported: "当前模型不支持工具调用，已降级为普通对话。",
    scrollToBottomTitle: "回到底部",
    compactTitle: "缩小为紧凑输入条 (Compact)",
    expandTitle: "展开完整对话 (Expanded)",
    collapseToPetTitle: "关闭并收起到桌宠 (Collapsed)",
    autoExpandOnReply: "发送后自动展开",
    useSessionMemory: "本对话使用记忆",
    openInStudio: "在聊天工作室中打开",
    memoryOffBadge: "记忆已关",
    confirmForgetMemory: "等待确认 · 删除记忆",
    confirmForgetBtn: "确认删除",
    confirmUpdateIdentity: "等待确认 · 更新角色设定",
    confirmUpdateIdentityBtn: "确认更新",
    memRemembered: "已记住",
    memUpdated: "已更新记忆",
    memForgotten: "已删除记忆",
    memUsed: "使用了相关记忆",
    stepMemorySearching: "正在检索记忆…",
    stepMemoryChecked: "已检索记忆",
    stepMemorySaving: "正在保存记忆…",
    stepMemoryDeleting: "正在删除记忆…",
    stepIdentityChecked: "已读取角色身份",
    stepIdentityUpdated: "已更新角色身份",
    snapToPetHint: "拖动移动位置 · 双击贴回桌宠旁",
  },
  "zh-TW": {
    chatModelsHeading: "Character OS 聊天模型", manageModels: "管理模型", addModel: "新增模型", setDefaultModel: "設為預設", defaultModel: "預設", testConnection: "測試連線", testConnected: "已收到 {model} 的測試回應", noModels: "尚未設定模型",
    profileName: "設定名稱", newModelProfile: "新增模型設定", discoverModels: "取得模型清單", reasoningEffort: "推理等級（僅相容介面）", providerDefault: "供應商預設", confirmDeleteProfile: "確認刪除模型設定",
    searchChats: "搜尋聊天", renameChat: "重新命名", deleteChat: "刪除", deleteChatConfirm: "刪除這條本機聊天？", copyReply: "複製", regenerateReply: "重新產生文字", retryReply: "重試文字",
    windowTitle: "Character OS · 指令",
    title: "指令",
    newChat: "新對話",
    newChatTitle: "新增對話 (⌘N)",
    historyTitle: "歷史記錄",
    recentThreads: "最近對話",
    untitledThread: "未命名對話",
    connectModel: "未設定模型",
    editModelTitle: "模型設定",
    unconfiguredNotice: "尚未設定模型介面。",
    keyNeedsReentryNotice: "暫時無法讀取已儲存的 API 金鑰。請檢查鑰匙圈提示或開啟模型設定。",
    awaitingReply: "等待第一個輸出…",
    waitingNextReply: "等待模型繼續輸出…",
    reasoningReply: "模型正在推理…",
    toolCallingReply: "正在準備工具呼叫…",
    configureButton: "設定模型",
    reenterKeyButton: "重新輸入金鑰",
    placeholder: "輸入問題或指令…",
    moreTitle: "更多",
    closeTitle: "關閉 (Esc)",
    historyLabel: "歷史記錄",
    modelLabel: "模型",
    noHistory: "還沒有對話。",
    send: "傳送",
    sendTitle: "傳送訊息 (Enter)",
    stop: "停止產生",
    generating: "產生中…",
    modalTitle: "模型設定",
    baseUrl: "介面位址 (Base URL)",
    modelId: "模型 ID",
    apiKey: "API 金鑰",
    apiKeyPlaceholder: "本機免驗證介面可留空",
    apiKeySavedPlaceholder: "留空則保留已儲存金鑰",
    keyHint: "API 金鑰透過系統鑰匙圈在本機加密儲存。",
    keySavedHint: "目前介面已儲存金鑰，輸入新金鑰即可取代。",
    clearKey: "移除已儲存金鑰",
    systemPrompt: "系統提示詞",
    systemPromptPlaceholder: "可選的全域指令",
    modelImageInput: "模型支援影像輸入",
    computerObserving: "正在觀察",
    computerOperating: "正在操作",
    computerConfirming: "等待確認",
    computerDone: "操作成功",
    computerError: "操作失敗",
    computerStopped: "已停止",
    computerUnverified: "結果待驗證",
    computerApprove: "核准",
    cancel: "取消",
    save: "儲存",
    unreachable: "無法連接指令視窗。",
    stepSearchingFiles: "正在尋找檔案…",
    stepFoundFiles: "找到 {n} 個結果",
    stepOpeningFile: "正在開啟檔案…",
    stepOpenedFile: "已開啟 {name}",
    stepLocatingAgents: "正在定位 Agent 工作階段…",
    stepFoundSessions: "已讀取 {n} 個 Agent 工作階段",
    stepReadingQuota: "正在讀取服務額度…",
    stepReadQuota: "已讀取服務額度",
    stepSendingAgent: "正在向 Agent 傳送任務…",
    stepPreparing: "正在背景準備委託資訊…",
    stepLocating: "正在定位目標工作階段…",
    stepSwitchingModel: "正在切換用戶端模型與等級…",
    stepConfirmTitle: "等待確認 · 傳送任務",
    stepConfirmSend: "確認傳送",
    confirmCreate: "建立資料夾", shareExcerpt: "向目前模型提供以下摘錄", shareProjectNames: "向目前模型提供以下專案名稱", chooseTarget: "選擇專案及對話",
    stepTaskSent: "已提交任務（等待 Agent 開始執行）",
    stepTaskQueued: "Codex 已背景加入佇列（不切前景）",
    stepUnconfirmed: "提交狀態未確認（請先檢查用戶端，勿自動重試）",
    stepRunning: "Agent 執行中…",
    stepAwaitingApproval: "等待用戶端原生核准",
    stepCompleted: "已完成",
    currentTargetModel: "保留用戶端目前模型", targetEffort: "用戶端推理等級",
    stepBlankDraftLabel: "目前空白對話",
    stepNewSessionLabel: "新建空白對話（確認後在 {project} 自動建立）",
    badgeBackgroundDelivery: "背景直接投遞 · 不切前景",
    badgeBriefForeground: "確認後短暫切換 1 次用戶端並自動切回",
    badgeModelPendingVerify: "模型將在執行時依即時選單核驗",
    badgeModelVerified: "模型已核驗",
    stepCancelled: "已取消",
    stepFailed: "執行失敗",
    stepOpenBtn: "開啟",
    stepToolsUnsupported: "目前模型不支援工具呼叫，已降級為一般對話。",
    scrollToBottomTitle: "捲動至底部",
    compactTitle: "縮小為緊湊輸入列 (Compact)",
    expandTitle: "展開完整對話 (Expanded)",
    collapseToPetTitle: "關閉並收起到桌寵 (Collapsed)",
    autoExpandOnReply: "傳送後自動展開",
    openInStudio: "在聊天工作室中開啟",
    snapToPetHint: "拖曳移動位置 · 雙擊貼回桌寵旁",
  },
};

const el = id => document.getElementById(id);
const messageInput = el("message");
const transcript = el("transcript");
const viewport = el("viewport");
const bodyWrap = el("body-wrap");
const scrollBottomBtn = el("scroll-bottom");
const cmd = el("cmd");
const historyPanel = el("history");
const modelForm = el("model-form");
const toolsStrip = el("tools");
const moreBtn = el("more");
const toggleHistoryBtn = el("toggle-history");

const BOTTOM_THRESHOLD_PX = 36;

let state;
let currentLang = "en";
let appliedLocale = "";
let settingsRequested = false;
let pending = false;
let sidebarKey = "";
let renderedSessionId = "";
let renderedMessages = [];
let view = "chat";
let toolsOpen = false;
let modelPickerOpen = false;
let modelOptionsKey = "";
let lastReportedHeight = 0;
let autoFollow = true;
let isProgrammaticScroll = false;
let scrollRafId = null;
let imeComposing = false;
let imeSawKey229Commit = false;
let lastUnkeyedCompositionEndAt = 0;
const WEBKIT_SAME_TICK_COMMIT_MS = 16;

function resetImeState() {
  imeComposing = false;
  imeSawKey229Commit = false;
  lastUnkeyedCompositionEndAt = 0;
}

function t(key) {
  const dict = STRINGS[currentLang] || STRINGS.en;
  return dict[key] || STRINGS.en[key] || key;
}

function applyLocaleChrome() {
  if (appliedLocale === currentLang) return;
  appliedLocale = currentLang;
  document.documentElement.lang = currentLang;
  document.title = t("windowTitle");
  moreBtn.title = t("moreTitle");
  moreBtn.setAttribute("aria-label", t("moreTitle"));
  const closeBtn = el("close-cmd");
  if (closeBtn) {
    closeBtn.title = t("collapseToPetTitle");
    closeBtn.setAttribute("aria-label", t("collapseToPetTitle"));
  }
  const closeCompact = el("close-compact");
  if (closeCompact) {
    closeCompact.title = t("collapseToPetTitle");
    closeCompact.setAttribute("aria-label", t("collapseToPetTitle"));
  }
  const compactBtn = el("btn-compact");
  if (compactBtn) {
    compactBtn.title = t("compactTitle");
    compactBtn.setAttribute("aria-label", t("compactTitle"));
  }
  const expandBtn = el("btn-expand");
  if (expandBtn) {
    expandBtn.title = t("expandTitle");
    expandBtn.setAttribute("aria-label", t("expandTitle"));
  }
  const autoExpandLabel = el("auto-expand-label");
  if (autoExpandLabel) autoExpandLabel.textContent = t("autoExpandOnReply");
  const grip = el("composer-grip");
  if (grip) grip.title = t("snapToPetHint");
  const head = el("panel-head");
  if (head) head.title = t("snapToPetHint");
  el("new-chat-label").textContent = t("newChat");
  el("history-label").textContent = t("historyLabel");
  el("drawer-title").textContent = t("recentThreads");
  el("setup-message").textContent = t("unconfiguredNotice");
  el("configure").textContent = t("configureButton");
  messageInput.placeholder = t("placeholder");
  messageInput.setAttribute("aria-label", t("title"));
  el("stop").setAttribute("aria-label", t("stop"));
  el("stop").title = t("stop");
  el("send").setAttribute("aria-label", t("send"));
  el("send").title = t("sendTitle");
  el("lbl-base-url").textContent = t("baseUrl");
  el("lbl-model-id").textContent = t("modelId");
  el("lbl-api-key").textContent = t("apiKey");
  el("lbl-clear-key").textContent = t("clearKey");
  el("lbl-model-image-input").textContent = t("modelImageInput");
  el("lbl-system-prompt").textContent = t("systemPrompt");
  el("system-prompt").placeholder = t("systemPromptPlaceholder");
  el("cancel-settings").textContent = t("cancel");
  el("save-model").textContent = t("save");
  el("lbl-profile-name").textContent = t("profileName");
  el("model-settings-heading").textContent = t("chatModelsHeading");
  el("model-settings").textContent = t("manageModels");
  el("add-model").textContent = t("addModel");
  el("new-profile").textContent = t("addModel");
  el("make-default-profile").textContent = t("setDefaultModel");
  el("test-connection").textContent = t("testConnection");
  el("model-picker").ariaLabel = t("chatModelsHeading");

  el("discover-models").textContent = t("discoverModels");
  el("lbl-reasoning-effort").textContent = t("reasoningEffort");
  el("reasoning-effort").options[0].textContent = t("providerDefault");
  el("remove-profile").textContent = t("deleteChat");
  el("confirm-remove-profile").textContent = t("confirmDeleteProfile");
  el("history-search").placeholder = t("searchChats");
  el("history-search").ariaLabel = t("searchChats");
  const sessionMemLabel = el("session-memory-label");
  if (sessionMemLabel) sessionMemLabel.textContent = t("useSessionMemory");
  const openStudioBtn = el("btn-open-studio");
  if (openStudioBtn) {
    openStudioBtn.title = t("openInStudio");
    openStudioBtn.setAttribute("aria-label", t("openInStudio"));
  }
  const openStudioLabel = el("open-studio-label");
  if (openStudioLabel) openStudioLabel.textContent = t("openInStudio");
  const memOffBadge = el("memory-off-badge");
  if (memOffBadge) memOffBadge.textContent = t("memoryOffBadge");
  if (scrollBottomBtn) {
    scrollBottomBtn.title = t("scrollToBottomTitle");
    scrollBottomBtn.setAttribute("aria-label", t("scrollToBottomTitle"));
  }
}

function getDistanceFromBottom() {
  return Math.max(0, viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop);
}

function updateScrollBottomButton() {
  if (!scrollBottomBtn) return;
  const hasContent = Boolean(state && (state.messages.length || state.notice));
  const scrollable = viewport.scrollHeight > viewport.clientHeight + BOTTOM_THRESHOLD_PX;
  scrollBottomBtn.hidden = view !== "chat" || !hasContent || !scrollable || autoFollow;
}

function applyScrollToBottomNow() {
  scrollRafId = null;
  if (!autoFollow || view !== "chat") {
    updateScrollBottomButton();
    return;
  }
  const targetTop = Math.max(0, viewport.scrollHeight - viewport.clientHeight);
  if (Math.abs(viewport.scrollTop - targetTop) > 1) {
    isProgrammaticScroll = true;
    viewport.scrollTop = targetTop;
    requestAnimationFrame(() => {
      isProgrammaticScroll = false;
      updateScrollBottomButton();
    });
  } else {
    updateScrollBottomButton();
  }
}

function scheduleScrollToBottom({ force = false } = {}) {
  if (force) autoFollow = true;
  if (!autoFollow) {
    updateScrollBottomButton();
    return;
  }
  if (scrollRafId !== null) return;
  scrollRafId = requestAnimationFrame(applyScrollToBottomNow);
}

function showError(target, message = "") {
  target.hidden = !message;
  target.textContent = message;
}

function syncTextareaHeight() {
  messageInput.style.height = "auto";
  messageInput.style.height = `${Math.min(168, Math.max(24, messageInput.scrollHeight))}px`;
}

// In compact mode, keep the window height tightly matched to the single-row composer;
// in expanded mode, the user owns window sizing natively via OS resize handles.
function reportHeight() {
  if (state?.panelMode === "expanded") {
    if (autoFollow) scheduleScrollToBottom();
    else updateScrollBottomButton();
    return;
  }
  const height = Math.ceil(cmd.getBoundingClientRect().height);
  if (height > 40 && height !== lastReportedHeight && typeof window.chat.resize === "function") {
    lastReportedHeight = height;
    window.chat.resize(height);
  }
}
new ResizeObserver(reportHeight).observe(cmd);
new ResizeObserver(() => {
  if (autoFollow) scheduleScrollToBottom();
  else updateScrollBottomButton();
}).observe(transcript);
new ResizeObserver(() => {
  if (autoFollow) scheduleScrollToBottom();
  else updateScrollBottomButton();
}).observe(viewport);

function setView(next) {
  if (next !== "chat") modelPickerOpen = false;
  view = next;
  cmd.dataset.view = view;
  historyPanel.hidden = view !== "history";
  modelForm.hidden = view !== "model";
  syncChrome();
}

function setToolsOpen(next) {
  toolsOpen = Boolean(next);
  moreBtn.setAttribute("aria-expanded", toolsOpen ? "true" : "false");
  syncChrome();
}

function syncChrome() {
  toolsStrip.hidden = !(toolsOpen && view === "chat");
  el("model-picker").hidden = !(modelPickerOpen && view === "chat");
  el("model-picker-button").setAttribute("aria-expanded", String(modelPickerOpen && view === "chat"));
  const hasContent = Boolean(state && (state.messages.length || state.notice));
  const showBody = view === "chat" && hasContent;
  viewport.classList.toggle("has-content", showBody);
  if (bodyWrap) bodyWrap.classList.toggle("has-content", showBody);
  updateScrollBottomButton();
}

function updateComposer() {
  const generating = Boolean(state?.generating);
  el("send").hidden = generating;
  el("send").disabled = pending || !state || !messageInput.value.trim();
  el("stop").hidden = !generating;
  el("stop").disabled = pending;
  el("chat-status").textContent = generating ? t("generating") : "";
}

// A launcher-style box never strands itself on top: it leaves with focus
// unless a reply is streaming or the model form is being edited.
function isPristine() {
  return view !== "model" && !state?.generating;
}

function stepHeadline(step) {
  if (step.computerUse) {
    const key = {
      confirming: "computerConfirming", cancelled: "computerStopped", done: "computerDone",
      error: "computerError", unverified: "computerUnverified",
    }[step.status] || (step.stage === "operating" ? "computerOperating" : "computerObserving");
    return t(key);
  }
  if (step.tool === "system" && step.code === "tools-unsupported") return t("stepToolsUnsupported");
  if (step.status === "confirming") {
    if (step.confirmation?.action === "interrupt") return t("stop");
    if (step.confirmation?.action === "create_project") return t("confirmCreate");
    if (step.confirmation?.action === "share_excerpt") return t("shareExcerpt");
    if (step.confirmation?.action === "share_telemetry_project_names") return t("shareProjectNames");
    if (step.confirmation?.action === "forget_memory") return t("confirmForgetMemory");
    if (step.confirmation?.action === "update_character_identity") return t("confirmUpdateIdentity");
    return t("stepConfirmTitle");
  }
  if (step.status === "cancelled") return t("stepCancelled");
  if (step.status === "error") return `${t("stepFailed")}`;
  if (step.tool === "search_files") {
    return step.status === "running"
      ? t("stepSearchingFiles")
      : t("stepFoundFiles").replace("{n}", String(step.totalFound ?? (step.files?.length || 0)));
  }
  if (step.tool === "open_file") {
    return step.status === "running"
      ? t("stepOpeningFile")
      : t("stepOpenedFile").replace("{name}", step.file?.name || "");
  }
  if (step.tool === "list_agent_sessions" || step.tool === "get_agent_status") {
    if (step.status === "running") return t("stepLocatingAgents");
    const count = step.tool === "list_agent_sessions"
      ? (step.liveCount || 0)
      : (step.sessionCount || 0);
    return t("stepFoundSessions").replace("{n}", String(count));
  }
  if (step.tool === "get_quota") {
    return step.status === "running" ? t("stepReadingQuota") : t("stepReadQuota");
  }
  if (step.tool === "send_agent_message") {
    if (step.status === "running") {
      if (step.stage === "preparing") return t("stepPreparing");
      if (step.stage === "locating") return t("stepLocating");
      if (step.stage === "switching_model") return t("stepSwitchingModel");
      return t("stepSendingAgent");
    }
    if (step.stage === "unconfirmed") return t("stepUnconfirmed");
    if (step.stage === "started") return t("stepRunning");
    if (step.stage === "awaiting_approval") return t("stepAwaitingApproval");
    if (step.stage === "completed") return t("stepCompleted");
    if (step.transport === "codex-queue") return t("stepTaskQueued");
    if (step.deliveryStatus === "delivered" || step.deliveryStatus === "sent") return t("stepTaskSent");
    if (step.ambiguousCount) return t("stepFoundSessions").replace("{n}", String(step.ambiguousCount));
    return step.error ? t("stepFailed") : t("stepTaskSent");
  }
  if (step.tool === "remember") {
    if (step.status === "running") return t("stepMemorySaving");
    if (step.memoryAction === "superseded" || step.memoryAction === "merged") return t("memUpdated");
    return t("memRemembered");
  }
  if (step.tool === "update_memory") {
    return step.status === "running" ? t("stepMemorySaving") : t("memUpdated");
  }
  if (step.tool === "forget_memory") {
    return step.status === "running" ? t("stepMemoryDeleting") : t("memForgotten");
  }
  if (step.tool === "search_memory" || step.tool === "list_memory" || step.tool === "get_memory" || step.tool === "get_memory_summary") {
    return step.status === "running" ? t("stepMemorySearching") : t("stepMemoryChecked");
  }
  if (step.tool === "get_character_identity") {
    return t("stepIdentityChecked");
  }
  if (step.tool === "update_character_identity") {
    return t("stepIdentityUpdated");
  }
  return step.tool || "";
}

function renderStepsBlock(steps) {
  const wrap = document.createElement("div");
  wrap.className = "steps";
  for (const step of steps) {
    const card = document.createElement("div");
    card.className = `step is-${step.status || "done"}`;

    const head = document.createElement("div");
    head.className = "step-head";
    const dot = document.createElement("span");
    dot.className = "step-dot";
    const title = document.createElement("span");
    title.className = "step-title";
    title.textContent = stepHeadline(step);
    head.append(dot, title);
    card.appendChild(head);

    if (step.taskId && step.clientLabel) {
      const target = document.createElement("div");
      target.className = "confirm-meta";
      target.textContent = [step.clientLabel, step.project, step.sessionTitle].filter(Boolean).join(" · ");
      target.title = step.taskId;
      card.appendChild(target);
    }

    if (step.status === "error" && step.error) {
      const err = document.createElement("div");
      err.className = "step-error";
      err.textContent = step.error;
      card.appendChild(err);
    }

    if (["search_files", "get_task_evidence"].includes(step.tool) && Array.isArray(step.files) && step.files.length) {
      const list = document.createElement("div");
      list.className = "file-results";
      for (const file of step.files) {
        const row = document.createElement("div");
        row.className = "file-row";
        const info = document.createElement("div");
        info.className = "file-info";
        const nameEl = document.createElement("span");
        nameEl.className = "file-name";
        nameEl.textContent = file.name;
        const pathEl = document.createElement("span");
        pathEl.className = "file-path";
        pathEl.textContent = file.path;
        pathEl.title = file.path;
        info.append(nameEl, pathEl);

        const openBtn = document.createElement("button");
        openBtn.type = "button";
        openBtn.className = "file-open-btn";
        openBtn.textContent = t("stepOpenBtn");
        openBtn.addEventListener("click", () => {
          if (typeof window.chat.openFile === "function") {
            void action(() => window.chat.openFile(file.taskId ? { taskId: file.taskId, artifactName: file.name } : { path: file.path }));
          }
        });
        row.append(info, openBtn);
        list.appendChild(row);
      }
      card.appendChild(list);
    }

    if (step.status === "confirming" && step.confirmation) {
      const c = step.confirmation;
      const meta = document.createElement("div");
      meta.className = "confirm-meta";
      const sessionLabel = c.isNewSession
        ? t("stepNewSessionLabel").replace("{project}", c.project || c.cwd || "")
        : c.isBlankDraft ? t("stepBlankDraftLabel") : c.sessionTitle;
      meta.textContent = [c.clientLabel || c.client, c.cwd || c.project, sessionLabel].filter(Boolean).join(" · ");
      if (c.action === "send_agent_message") {
        const badges = document.createElement("div");
        badges.className = "confirm-badges";
        if (typeof c.willSwitchForeground === "boolean") {
          const fgBadge = document.createElement("span");
          fgBadge.className = `confirm-badge ${c.willSwitchForeground ? "is-fg" : "is-bg"}`;
          fgBadge.textContent = t(c.willSwitchForeground ? "badgeBriefForeground" : "badgeBackgroundDelivery");
          badges.append(fgBadge);
        }
        if (c.model || c.effort) {
          const mvBadge = document.createElement("span");
          mvBadge.className = "confirm-badge";
          mvBadge.textContent = t(c.modelVerification === "pending-execution-verification" ? "badgeModelPendingVerify" : "badgeModelVerified");
          badges.append(mvBadge);
        }
        if (badges.childElementCount) meta.append(badges);
      }
      const selector = document.createElement("select");
      if (c.choices?.length) {
        selector.setAttribute("aria-label", t("chooseTarget"));
        selector.add(new Option(t("chooseTarget"), ""));
        for (const item of c.choices) {
          const itemLabel = item.isNewSession
            ? t("stepNewSessionLabel").replace("{project}", item.project || item.cwd || "")
            : (item.sessionTitle || t("stepBlankDraftLabel"));
          selector.add(new Option([item.client, item.cwd || item.project, itemLabel, item.sessionKey].filter(Boolean).join(" · "), item.sessionKey));
        }
        selector.value = c.sessionKey || "";
        meta.append(selector);
      }
      const zhPlan = document.documentElement.lang.startsWith("zh");
      if (c.sourceReport || c.outputs?.length || c.access) {
        const scope = document.createElement("div");
        scope.className = "confirm-msg";
        scope.textContent = [
          c.sourceReport && (zhPlan ? "共享指定任务的实际报告" : "Share exact report") + " " + c.sourceReport.taskId,
          c.access && (zhPlan ? (c.access === "write" ? "项目写入" : "项目只读") : c.access),
          c.outputs?.length && (zhPlan ? "交付文件 " : "Deliverables ") + c.outputs.join(", "),
        ].filter(Boolean).join(" · ");
        meta.append(scope);
      }
      for (let nextStep = c.handoff, stepIndex = 2; nextStep; nextStep = nextStep.next, stepIndex++) {
        const row = document.createElement("div");
        row.className = "confirm-msg";
        const { target, instruction, sessionTitle } = nextStep;
        const transfers = [
          nextStep.shareReply && (zhPlan ? "上一步真实报告" : "Prior exact report"),
          (nextStep.shareCheckpoint || (!nextStep.shareReply && nextStep.shareCheckpoint !== false))
            && (zhPlan ? "Git 分支与检查点" : "Git branch and checkpoint"),
        ].filter(Boolean);
        row.textContent = [
          zhPlan ? `第 ${stepIndex} 步 · 上一步明确完成后` : `Step ${stepIndex} · requires native completion`,
          target.client, target.cwd, sessionTitle || target.sessionKey, target.selection?.model, target.selection?.effort,
          nextStep.access && (zhPlan ? (nextStep.access === "write" ? "项目写入" : "项目只读") : nextStep.access),
          nextStep.outputs?.join(", "), instruction, transfers.join(", "),
        ].filter(Boolean).join("\n");
        meta.append(row);
      }
      const editable = c.action === "send_agent_message";
      const foregroundConsent = document.createElement("input");
      foregroundConsent.type = "checkbox";
      if (c.requestForegroundConsent || c.goalScope?.targets?.some(target => target.requestForegroundConsent)
          || c.decisionChange?.nativeConfirmation?.requestForegroundConsent) {
        const label = document.createElement("label");
        label.append(foregroundConsent, zhPlan ? " 允许为上述确认的会话切换前台" : " Allow switching focus for the approved conversations");
        meta.append(label);
      }
      const model = document.createElement("input");
      const effort = document.createElement("input");
      if (editable) {
        for (const [input, label, value] of [[model, "currentTargetModel", c.model], [effort, "targetEffort", c.effort]]) {
          input.className = "confirm-msg";
          input.placeholder = t(label);
          input.setAttribute("aria-label", t(label));
          input.maxLength = 120;
          input.value = value || "";
          meta.append(input);
        }
      }
      const preview = document.createElement(editable ? "textarea" : "div");
      preview.className = "confirm-msg";
      if (editable) {
        preview.value = c.message || "";
        preview.maxLength = 8000;
        preview.rows = 4;
        preview.setAttribute("aria-label", "Prompt");
      } else preview.textContent = c.message || "";
      const actions = document.createElement("div");
      actions.className = "confirm-actions";

      const cancelBtn = document.createElement("button");
      cancelBtn.type = "button";
      cancelBtn.className = "ui-btn quiet";
      cancelBtn.textContent = t("cancel");
      cancelBtn.addEventListener("click", (event) => {
        if (!event.isTrusted) return;
        if (typeof window.chat.confirmTool === "function") {
          void window.chat.confirmTool({ stepId: step.id, planId: c.planId, planVersion: c.planVersion, sessionId: c.chatSessionId,
            activation: event.detail ? "pointer" : "keyboard_or_accessibility", approved: false });
        }
      });

      const okBtn = document.createElement("button");
      okBtn.type = "button";
      okBtn.className = "ui-btn primary";
      okBtn.textContent = t(c.action === "computer_use" ? "computerApprove" : editable ? "stepConfirmSend"
        : c.action === "create_project" ? "confirmCreate"
          : c.action === "interrupt" ? "stop"
            : c.action === "share_telemetry_project_names" ? "shareProjectNames"
              : c.action === "forget_memory" ? "confirmForgetBtn"
                : c.action === "update_character_identity" ? "confirmUpdateIdentityBtn"
                  : "shareExcerpt");
      const validate = () => {
        okBtn.disabled = (editable && !preview.value.trim()) || Boolean(c.choices?.length && !selector.value);
        const target = c.choices?.find(item => item.sessionKey === selector.value) || c;
        model.placeholder = target.currentModel?.model || t("currentTargetModel");
        effort.placeholder = target.currentModel?.effort || t("targetEffort");
      };
      selector.addEventListener("change", validate);
      preview.addEventListener("input", validate);
      validate();
      okBtn.addEventListener("keydown", event => { if (event.key === "Enter") event.preventDefault(); });
      okBtn.addEventListener("click", (event) => {
        if (!event.isTrusted || okBtn.disabled) return;
        if (typeof window.chat.confirmTool === "function") {
          void window.chat.confirmTool({ stepId: step.id, planId: c.planId, planVersion: c.planVersion, sessionId: c.chatSessionId,
            activation: event.detail ? "pointer" : "keyboard_or_accessibility", approved: true, message: editable ? preview.value : undefined,
            foregroundConsent: foregroundConsent.checked, sessionKey: selector.value,
            model: editable ? model.value : undefined, effort: editable ? effort.value : undefined });
        }
      });

      actions.append(cancelBtn, okBtn);
      card.append(meta, preview, actions);
    }

    wrap.appendChild(card);
  }
  return wrap;
}

function syncStreamingNote(row, message) {
  let note = row.querySelector(".streaming-note");
  let label = "";
  if (message.phase === "reasoning") {
    label = "reasoningReply";
  } else if (message.phase === "tool-calling") {
    label = "toolCallingReply";
  } else if (message.phase === "waiting") {
    label = !message.html && !(Array.isArray(message.steps) && message.steps.length)
      ? "awaitingReply"
      : "waitingNextReply";
  }
  if (!label) {
    note?.remove();
    return;
  }
  if (!note) {
    note = document.createElement("p");
    note.className = "reply-detail streaming-note";
    row.append(note);
  }
  note.textContent = t(label);
}

function buildMemoryFeedbackBar(feedback) {
  if (!feedback || typeof feedback !== "object") return null;
  const labels = [];
  if (feedback.remembered > 0) labels.push(t("memRemembered"));
  if (feedback.updated > 0) labels.push(t("memUpdated"));
  if (feedback.forgotten > 0) labels.push(t("memForgotten"));
  if (feedback.usedCount > 0) labels.push(t("memUsed"));
  if (!labels.length) return null;
  const bar = document.createElement("div");
  bar.className = "memory-feedback";
  for (const label of labels) {
    const pill = document.createElement("span");
    pill.className = "memory-feedback-pill";
    pill.textContent = label;
    bar.append(pill);
  }
  return bar;
}

function updateComputerTaskNote(row, task) {
  const existing = row.querySelector(".computer-task-note");
  if (!task) { existing?.remove(); return; }
  const status = {
    planning: "computerObserving", "awaiting-authorization": "computerConfirming",
    executing: "computerOperating", verifying: "computerObserving",
    cancelled: "computerStopped", failed: "computerError", partial: "computerUnverified",
    paused: "computerUnverified", verified: "computerDone",
  }[task.stage] || "computerObserving";
  const note = existing || document.createElement("p");
  note.className = "reply-detail computer-task-note";
  note.textContent = `${task.app} · ${t(status)}${task.actionTarget ? ` · ${task.actions}/${task.actionTarget}` : ""}`;
  if (!existing) row.prepend(note);
}

function buildMessageElement(message, isLast) {
  const row = document.createElement("article");
  row.className = message.role === "assistant" ? "message assistant" : "message user";
  if (message.role !== "assistant") {
    row.textContent = message.text;
    return row;
  }
  if (message.status === "streaming") row.classList.add("streaming");
  updateComputerTaskNote(row, message.computerTask);
  if (Array.isArray(message.steps) && message.steps.length) {
    row.append(renderStepsBlock(message.steps));
  }
  const body = document.createElement("div");
  body.className = "markdown";
  body.innerHTML = message.html;
  row.append(body);
  const memBar = buildMemoryFeedbackBar(message.memoryFeedback);
  if (memBar) row.append(memBar);
  if (message.status === "streaming") syncStreamingNote(row, message);
  if (message.detail) {
    const detail = document.createElement("p");
    detail.className = message.status === "error" ? "reply-detail error" : "reply-detail";
    detail.textContent = message.detail;
    row.append(detail);
  }
  if (message.status !== "streaming") {
    const actions = document.createElement("div");
    actions.className = "reply-actions";
    if (message.text) {
      const copy = document.createElement("button");
      copy.type = "button";
      copy.className = "link";
      copy.textContent = t("copyReply");
      copy.addEventListener("click", () => void navigator.clipboard.writeText(message.text).catch(() => showError(el("chat-error"), t("unreachable"))));
      actions.append(copy);
    }
    if (isLast) {
      const retry = document.createElement("button");
      retry.type = "button";
      retry.className = "link";
      retry.textContent = t(message.status === "error" ? "retryReply" : "regenerateReply");
      retry.addEventListener("click", () => void action(() => window.chat.regenerate(state.selectedId)));
      actions.append(retry);
    }
    row.append(actions);
  }
  return row;
}

let renderedTailMessage;
let transcriptPatchPending = false;
let pendingStreamPatch = null;
const streamPaintStats = { sessionId: "", patchCount: 0, firstPaintAt: null, samples: [] };
window.__chatStreamStats = streamPaintStats;

function recordStreamPaint(sessionId, htmlLength, phase, sentAt) {
  const now = Date.now();
  if (streamPaintStats.sessionId !== sessionId) {
    streamPaintStats.sessionId = sessionId;
    streamPaintStats.patchCount = 0;
    streamPaintStats.firstPaintAt = null;
    streamPaintStats.samples = [];
  }
  streamPaintStats.patchCount += 1;
  if (streamPaintStats.firstPaintAt == null && htmlLength > 0) streamPaintStats.firstPaintAt = now;
  if (streamPaintStats.samples.length < 40) {
    streamPaintStats.samples.push({ at: now, sentAt: sentAt || null, ipcLagMs: sentAt ? now - sentAt : null, htmlLength, phase });
  }
}

function selectionIntersectsTail(start) {
  const selection = window.getSelection?.();
  if (!selection || selection.isCollapsed || !selection.rangeCount) return false;
  const range = selection.getRangeAt(0);
  for (let index = start; index < transcript.children.length; index++) {
    if (range.intersectsNode(transcript.children[index])) return true;
  }
  return false;
}

function syncStreamingTailInPlace(row, nextTail, prevTail) {
  updateComputerTaskNote(row, nextTail.computerTask);
  const stepsChanged = JSON.stringify(nextTail.steps || null) !== JSON.stringify(prevTail?.steps || null);
  if (stepsChanged) {
    const existingSteps = row.querySelector(".steps");
    const hasSteps = Array.isArray(nextTail.steps) && nextTail.steps.length > 0;
    if (hasSteps) {
      const nextStepsEl = renderStepsBlock(nextTail.steps);
      if (existingSteps) existingSteps.replaceWith(nextStepsEl);
      else row.prepend(nextStepsEl);
    } else if (existingSteps) {
      existingSteps.remove();
    }
  }
  if (nextTail.html !== prevTail?.html) {
    const body = row.querySelector(".markdown");
    if (body) body.innerHTML = nextTail.html;
  }
  syncStreamingNote(row, nextTail);
}

function patchTranscriptMessages(nextSessionId, nextMessages) {
  const serialized = nextMessages.map((m, i) => JSON.stringify([m, i === nextMessages.length - 1]));
  const sessionSwitched = nextSessionId !== renderedSessionId;
  const shrunk = serialized.length < renderedMessages.length;

  let firstDiff = 0;
  if (!sessionSwitched && !shrunk) {
    while (firstDiff < renderedMessages.length && renderedMessages[firstDiff] === serialized[firstDiff]) {
      firstDiff += 1;
    }
    if (firstDiff === serialized.length) return false;
  }

  if (!sessionSwitched && selectionIntersectsTail(firstDiff)) {
    transcriptPatchPending = true;
    return false;
  }
  transcriptPatchPending = false;
  pendingStreamPatch = null;
  const nextTail = nextMessages.at(-1);
  const hasConfirmCard = Boolean(renderedTailMessage?.steps?.some(s => s?.status === "confirming"))
    || Boolean(nextTail?.steps?.some(s => s?.status === "confirming"));
  const updateStreamingTail = !sessionSwitched && serialized.length === renderedMessages.length
    && firstDiff === serialized.length - 1 && nextTail?.status === "streaming"
    && renderedTailMessage?.status === "streaming"
    && (!hasConfirmCard || JSON.stringify(nextTail.steps) === JSON.stringify(renderedTailMessage.steps));
  if (updateStreamingTail) {
    const row = transcript.lastElementChild;
    if (row) {
      syncStreamingTailInPlace(row, nextTail, renderedTailMessage);
      recordStreamPaint(nextSessionId, (nextTail.html || "").length, nextTail.phase, null);
    }
  } else if (sessionSwitched || shrunk || firstDiff === 0) {
    transcript.replaceChildren(...nextMessages.map((message, index) => buildMessageElement(message, index === nextMessages.length - 1)));
  } else {
    // Preserve untouched earlier message DOM nodes so selecting/copying text in
    // earlier messages is NEVER disrupted by streaming deltas in the latest reply.
    while (transcript.children.length > firstDiff) {
      transcript.lastElementChild.remove();
    }
    for (let i = firstDiff; i < nextMessages.length; i += 1) {
      transcript.appendChild(buildMessageElement(nextMessages[i], i === nextMessages.length - 1));
    }
  }
  renderedSessionId = nextSessionId;
  renderedMessages = serialized;
  renderedTailMessage = nextTail;
  return true;
}

function applyStreamPatch(patch) {
  if (!patch || !state || !state.generating) return;
  if (patch.sessionId !== state.selectedId || patch.revision <= state.revision) return;
  const lastIndex = state.messages.length - 1;
  if (lastIndex < 0) return;
  const tail = state.messages[lastIndex];
  if (!tail || tail.status !== "streaming") return;
  state.revision = patch.revision;
  const nextTail = { ...tail, html: patch.html, phase: patch.phase };
  state.messages[lastIndex] = nextTail;
  if (selectionIntersectsTail(lastIndex)) {
    pendingStreamPatch = patch;
    transcriptPatchPending = true;
    return;
  }
  const row = transcript.lastElementChild;
  if (!row || renderedSessionId !== state.selectedId || renderedMessages.length !== state.messages.length) {
    patchTranscriptMessages(state.selectedId || "", state.messages);
  } else {
    if (nextTail.html !== renderedTailMessage?.html) {
      const body = row.querySelector(".markdown");
      if (body) body.innerHTML = nextTail.html;
    }
    syncStreamingNote(row, nextTail);
    renderedMessages[lastIndex] = JSON.stringify([nextTail, true]);
    renderedTailMessage = nextTail;
    recordStreamPaint(state.selectedId, (nextTail.html || "").length, nextTail.phase, patch.sentAt);
  }
  if (autoFollow) scheduleScrollToBottom();
  else updateScrollBottomButton();
}

document.addEventListener("selectionchange", () => {
  if (transcriptPatchPending && state) {
    const patch = pendingStreamPatch;
    if (patch) {
      pendingStreamPatch = null;
      if (!selectionIntersectsTail(Math.max(0, state.messages.length - 1))) {
        transcriptPatchPending = false;
        patchTranscriptMessages(state.selectedId || "", state.messages || []);
        if (autoFollow) scheduleScrollToBottom();
        else updateScrollBottomButton();
        return;
      }
      pendingStreamPatch = patch;
      return;
    }
    if (patchTranscriptMessages(state.selectedId || "", state.messages || [])) {
      if (autoFollow) scheduleScrollToBottom();
      else updateScrollBottomButton();
    }
  }
});

const unsentBySession = new Map();

function renderModelPicker() {
  if (!state) return;
  const picker = el("model-picker-button");
  const label = state.model.name || state.model.model || t("modelLabel");
  el("model-label").textContent = label;
  picker.ariaLabel = `${t("chatModelsHeading")} · ${label}`;
  picker.title = state.model.model ? `${label} · ${state.model.model}` : t("addModel");
  const sessionId = state.selectedId;
  const key = JSON.stringify([currentLang, sessionId, state.model.id, state.model.effort, state.model.sessionEffort, state.model.supportedEfforts,
    state.defaultModelId, state.models.map(p => [p.id, p.name, p.model])]);
  if (key === modelOptionsKey) return;
  modelOptionsKey = key;
  const choices = state.models.map(profile => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "session";
    const selected = profile.id === state.model.id;
    const label = profile.name || profile.model;
    button.textContent = `${selected ? "✓ " : ""}${label}${profile.id === state.defaultModelId ? ` · ${t("defaultModel")}` : ""}`;
    button.title = profile.model;
    if (selected) button.setAttribute("aria-current", "true");
    button.addEventListener("click", async () => {
      if (await action(() => window.chat.selectModel(profile.id, sessionId))) {
        setModelPickerOpen(false);
        messageInput.focus({ preventScroll: true });
      }
    });
    return button;
  });
  if (!choices.length) {
    const empty = document.createElement("div");
    empty.className = "hint";
    empty.textContent = t("noModels");
    choices.push(empty);
  }
  if (state.model.supportedEfforts?.length) {
    const profile = state.model;
    const effort = document.createElement("select");
    effort.setAttribute("aria-label", t("reasoningEffort"));
    for (const value of ["", ...profile.supportedEfforts]) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = value || [t("defaultModel"), profile.profileEffort || profile.capabilities?.defaultLevel].filter(Boolean).join(" · ");
      effort.append(option);
    }
    effort.value = profile.sessionEffort || "";
    effort.addEventListener("change", () => action(() => window.chat.setReasoningEffort(profile.id, effort.value, sessionId)));
    choices.push(effort);
  }
  el("model-options").replaceChildren(...choices);
}

function setModelPickerOpen(open) {
  modelPickerOpen = open;
  if (open) {
    setToolsOpen(false);
    renderModelPicker();
  }
  syncChrome();
}

function render(next) {
  if (!next || (state && next.revision <= state.revision)) return;
  const changedSession = next.selectedId !== state?.selectedId;
  const prevMsgCount = state?.messages?.length || 0;
  const nextMsgCount = next.messages?.length || 0;
  const userAddedMessage = !changedSession
    && nextMsgCount > prevMsgCount
    && next.messages[nextMsgCount - 1]?.role === "user";

  if (changedSession && state) {
    unsentBySession.set(state.selectedId, messageInput.value);
    messageInput.value = unsentBySession.get(next.selectedId) || "";
    syncTextareaHeight();
  }
  state = next;
  if (typeof state.lang === "string" && state.lang) {
    currentLang = state.lang;
  }
  applyLocaleChrome();
  const panelTitle = el("panel-title");
  if (panelTitle) panelTitle.textContent = state.characterName || t("title");

  const navKey = JSON.stringify([currentLang, state.selectedId, state.sessions]);
  if (navKey !== sidebarKey) {
    sidebarKey = navKey;
    const buttons = state.sessions.map(session => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "session";
      button.dataset.sessionId = session.id;
      button.textContent = session.title || t("untitledThread");
      button.title = button.textContent;
      if (session.id === state.selectedId) button.setAttribute("aria-current", "true");
      button.addEventListener("click", async () => {
        setView("chat");
        autoFollow = true;
        if (await action(() => window.chat.select(session.id))) {
          messageInput.focus();
          scheduleScrollToBottom({ force: true });
        }
      });
      const row = document.createElement("div");
      row.className = "history-row";
      row.append(button);
      const manage = document.createElement("details");
      const more = document.createElement("summary");
      more.textContent = "…";
      more.ariaLabel = t("moreTitle");
      manage.append(more);
      for (const mode of ["renameChat", "deleteChat"]) {
        const control = document.createElement("button");
        control.type = "button";
        control.className = "ui-btn quiet";
        control.textContent = t(mode);
        control.addEventListener("click", () => {
          const inline = document.createElement("form");
          inline.className = "history-edit";
          const title = document.createElement("input");
          title.className = "compact-input";
          title.value = session.title;
          title.maxLength = 100;
          title.ariaLabel = t("renameChat");
          const rename = mode === "renameChat";
          inline.append(rename ? title : document.createTextNode(t("deleteChatConfirm")));
          const submit = document.createElement("button");
          submit.type = "submit";
          submit.className = "ui-btn primary";
          submit.textContent = t(rename ? "save" : "deleteChat");
          inline.append(submit);
          inline.addEventListener("submit", async event => {
            event.preventDefault();
            if (await action(() => rename
              ? window.chat.rename({ id: session.id, title: title.value })
              : window.chat.remove({ id: session.id, confirmed: true }))) manage.open = false;
          });
          manage.querySelector("form")?.remove();
          manage.append(inline);
          if (rename) title.focus();
        });
        manage.append(control);
      }
      row.append(manage);
      return row;
    });
    if (!buttons.length) {
      const note = document.createElement("div");
      note.className = "empty-note";
      note.textContent = t("noHistory");
      buttons.push(note);
    }
    el("sessions").replaceChildren(...buttons);
  }

  const messagesChanged = patchTranscriptMessages(state.selectedId || "", state.messages || []);

  const configured = Boolean(state.model.baseUrl && state.model.model);
  const needsKeyReentry = Boolean(configured && state.model.keyNeedsReentry);
  el("setup").hidden = configured && !needsKeyReentry;
  el("setup-message").textContent = needsKeyReentry ? t("keyNeedsReentryNotice") : t("unconfiguredNotice");
  el("configure").textContent = needsKeyReentry ? t("reenterKeyButton") : t("configureButton");
  const mode = state.panelMode === "expanded" ? "expanded" : "compact";
  if (cmd.dataset.panelMode !== mode) {
    cmd.dataset.panelMode = mode;
    lastReportedHeight = 0;
    if (mode === "compact") {
      modelPickerOpen = false;
      toolsOpen = false;
      if (view !== "chat") setView("chat");
      requestAnimationFrame(reportHeight);
    }
  }
  const autoExpandToggle = el("auto-expand-toggle");
  if (autoExpandToggle) autoExpandToggle.checked = state.autoExpandOnReply !== false;
  const sessionMemRow = el("session-memory-row");
  if (sessionMemRow) sessionMemRow.hidden = state.memoryAvailable === false;
  const sessionMemToggle = el("session-memory-toggle");
  if (sessionMemToggle) sessionMemToggle.checked = state.memoryDisabled !== true;
  const memOffBadge = el("memory-off-badge");
  if (memOffBadge) memOffBadge.hidden = state.memoryDisabled !== true;
  const openStudioBtn = el("btn-open-studio");
  if (openStudioBtn) openStudioBtn.hidden = !state.studioAvailable;
  const openStudioTool = el("open-studio-tool");
  if (openStudioTool) openStudioTool.hidden = !state.studioAvailable;
  const expandDot = el("expand-dot");
  if (expandDot) expandDot.hidden = !(state.hasUnreadReply || state.generating);
  renderModelPicker();
  showError(el("chat-error"), state.notice);
  updateComposer();
  syncChrome();
  if (changedSession || userAddedMessage) {
    scheduleScrollToBottom({ force: true });
  } else if (messagesChanged && autoFollow) {
    scheduleScrollToBottom();
  } else {
    updateScrollBottomButton();
  }
  if (settingsRequested) showSettings();
}

async function action(run, errorTarget = view === "history" ? el("history-error") : el("chat-error")) {
  if (pending) return false;
  pending = true;
  updateComposer();
  showError(errorTarget);
  try {
    const result = await run();
    if (result.error) {
      showError(errorTarget, result.error);
      syncChrome();
      return false;
    }
    render(result.state);
    return true;
  } catch {
    showError(errorTarget, t("unreachable"));
    return false;
  } finally {
    pending = false;
    updateComposer();
  }
}

let editingProfileId = "";
let profileRevision = 0;

async function refreshProfileEffort(preferred = "") {
  const rev = ++profileRevision;
  const select = el("reasoning-effort");
  select.disabled = true;
  const result = await window.chat.previewModel({ id: editingProfileId, baseUrl: el("base-url").value, model: el("model-id").value });
  if (rev !== profileRevision) return;
  const cap = result?.data;
  const levels = cap?.levels || [];
  select.replaceChildren(new Option([t("providerDefault"), cap?.defaultLevel].filter(Boolean).join(" · "), ""),
    ...levels.map(level => new Option(level, level)));
  select.disabled = !levels.length;
  select.value = levels.includes(preferred) ? preferred : "";
  el("model-image-input").disabled = cap?.vision === false;
  if (cap?.vision === false) el("model-image-input").checked = false;
}

for (const field of ["base-url", "model-id"]) {
  el(field).addEventListener("input", () => void refreshProfileEffort());
}

function editProfile(id) {
  const profile = state.models.find(p => p.id === id) || {};
  editingProfileId = profile.id || "";
  el("edit-profile").value = editingProfileId;
  el("profile-name").value = profile.name || "";
  el("base-url").value = profile.baseUrl || "";
  el("model-id").value = profile.model || "";
  void refreshProfileEffort(profile.effort);
  el("api-key").value = "";
  el("api-key").placeholder = profile.hasKey ? t("apiKeySavedPlaceholder") : t("apiKeyPlaceholder");
  el("key-hint").textContent = profile.hasKey ? t("keySavedHint") : t("keyHint");
  el("clear-key").checked = false;
  el("clear-key-row").hidden = !profile.hasKey;
  el("model-image-input").checked = profile.imageInput === true;
  el("system-prompt").value = profile.systemPrompt || "";
  el("remove-profile").hidden = !editingProfileId;
  el("make-default-profile").hidden = !editingProfileId || editingProfileId === state.defaultModelId;
  showError(el("settings-status"));
  el("confirm-remove-profile").hidden = true;
  el("remote-models").hidden = true;
  showError(el("settings-error"));
}

function showSettings(id = state?.model.id || "") {
  if (!state) {
    settingsRequested = true;
    return;
  }
  settingsRequested = false;
  el("edit-profile").replaceChildren(new Option(t("newModelProfile"), ""),
    ...state.models.map(p => new Option(p.name || p.model, p.id)));
  editProfile(id);
  setToolsOpen(false);
  setView("model");
  el(id ? "profile-name" : "base-url").focus();
}

async function submitMessage() {
  const text = messageInput.value;
  if (!text.trim() || state?.generating) return;
  autoFollow = true;
  if (await action(() => window.chat.send(text))) {
    messageInput.value = "";
    syncTextareaHeight();
    updateComposer();
    messageInput.focus();
    scheduleScrollToBottom({ force: true });
  }
}

function newConversation() {
  setView("chat");
  setToolsOpen(false);
  autoFollow = true;
  void action(() => window.chat.create()).then((ok) => {
    if (ok) {
      messageInput.focus();
      scheduleScrollToBottom({ force: true });
    }
  });
}

function closeSubview() {
  if (view === "model") el("api-key").value = "";
  setView("chat");
  messageInput.focus();
}

moreBtn.addEventListener("click", () => {
  if (view !== "chat") setView("chat");
  setToolsOpen(!toolsOpen);
});
el("close-cmd")?.addEventListener("click", () => {
  if (typeof window.chat.setPanelMode === "function") void action(() => window.chat.setPanelMode("collapsed"));
  else if (typeof window.chat.dismiss === "function") window.chat.dismiss();
});
el("close-compact")?.addEventListener("click", () => {
  if (typeof window.chat.setPanelMode === "function") void action(() => window.chat.setPanelMode("collapsed"));
  else if (typeof window.chat.dismiss === "function") window.chat.dismiss();
});
el("btn-compact")?.addEventListener("click", () => {
  if (typeof window.chat.setPanelMode === "function") {
    void action(() => window.chat.setPanelMode("compact")).then(() => messageInput.focus({ preventScroll: true }));
  }
});
el("btn-expand")?.addEventListener("click", () => {
  if (typeof window.chat.setPanelMode === "function") {
    void action(() => window.chat.setPanelMode("expanded")).then(() => {
      messageInput.focus({ preventScroll: true });
      scheduleScrollToBottom({ force: true });
    });
  }
});
el("auto-expand-toggle")?.addEventListener("change", (event) => {
  if (typeof window.chat.setAutoExpand === "function") {
    void action(() => window.chat.setAutoExpand(Boolean(event.target.checked)));
  }
});
el("session-memory-toggle")?.addEventListener("change", (event) => {
  if (typeof window.chat.setSessionMemory === "function") {
    void action(() => window.chat.setSessionMemory(Boolean(event.target.checked)));
  }
});
toggleHistoryBtn.addEventListener("click", () => {
  setToolsOpen(false);
  setView("history");
});
let searchTimer;
el("history-search").addEventListener("input", event => {
  clearTimeout(searchTimer);
  const query = event.target.value;
  searchTimer = setTimeout(() => void action(() => window.chat.search(query), el("history-error")), 180);
});
el("new-chat").addEventListener("click", newConversation);
function openStudioFromPanel() {
  setToolsOpen(false);
  if (typeof window.chat.openStudio === "function") {
    void action(() => window.chat.openStudio());
  }
}
el("btn-open-studio")?.addEventListener("click", openStudioFromPanel);
el("open-studio-tool")?.addEventListener("click", openStudioFromPanel);
el("configure").addEventListener("click", () => showSettings(state?.model?.keyNeedsReentry ? (state.model.id || "") : ""));
el("model-settings").addEventListener("click", () => showSettings());
el("add-model").addEventListener("click", () => showSettings(""));
el("model-picker-button").addEventListener("click", () => setModelPickerOpen(!modelPickerOpen));
el("cancel-settings").addEventListener("click", closeSubview);
el("stop").addEventListener("click", () => void action(() => window.chat.stop()));

el("composer").addEventListener("submit", event => {
  event.preventDefault();
  void submitMessage();
});

messageInput.addEventListener("compositionstart", () => {
  imeComposing = true;
  imeSawKey229Commit = false;
  lastUnkeyedCompositionEndAt = 0;
  window.chat.imeCandidates?.(true);
});
messageInput.addEventListener("compositionupdate", () => window.chat.imeCandidates?.(true));
messageInput.addEventListener("compositionend", () => {
  imeComposing = false;
  window.chat.imeCandidates?.(false);
  lastUnkeyedCompositionEndAt = imeSawKey229Commit ? 0 : Date.now();
  imeSawKey229Commit = false;
  syncTextareaHeight();
  updateComposer();
});
messageInput.addEventListener("compositioncancel", () => {
  resetImeState();
  window.chat.imeCandidates?.(false);
});
messageInput.addEventListener("blur", () => {
  if (imeComposing) window.chat.imeCandidates?.(false);
  resetImeState();
});

messageInput.addEventListener("input", (event) => {
  if (imeComposing && event.isComposing === false) {
    resetImeState();
    window.chat.imeCandidates?.(false);
  }
  syncTextareaHeight();
  updateComposer();
});

messageInput.addEventListener("keydown", event => {
  if ((imeComposing || event.isComposing) && event.keyCode === 229) {
    if (
      event.key === "Enter"
      || event.code === "Enter"
      || event.code === "NumpadEnter"
      || event.key === " "
      || event.code === "Space"
      || /^Digit[1-9]$/.test(event.code || "")
    ) {
      imeSawKey229Commit = true;
    }
  }
  const isEnterKey = event.key === "Enter" || event.code === "Enter" || event.code === "NumpadEnter";
  if (isEnterKey && !event.shiftKey && !event.altKey) {
    // Protect macOS Chinese/Japanese IME candidate commit Enter from submitting,
    // without swallowing the real post-commit Enter press in Chromium/Electron.
    if (
      event.isComposing
      || imeComposing
      || event.keyCode === 229
      || (lastUnkeyedCompositionEndAt > 0 && Date.now() - lastUnkeyedCompositionEndAt < WEBKIT_SAME_TICK_COMMIT_MS)
    ) {
      return;
    }
    event.preventDefault();
    void submitMessage();
  }
});

viewport.addEventListener("wheel", (event) => {
  if (event.deltaY < 0) {
    autoFollow = false;
    updateScrollBottomButton();
  }
}, { passive: true });

viewport.addEventListener("scroll", () => {
  if (isProgrammaticScroll) return;
  autoFollow = getDistanceFromBottom() <= BOTTOM_THRESHOLD_PX;
  updateScrollBottomButton();
}, { passive: true });

scrollBottomBtn?.addEventListener("click", () => {
  scheduleScrollToBottom({ force: true });
  messageInput.focus();
});

function hasTranscriptSelection() {
  const sel = window.getSelection?.();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return false;
  const anchor = sel.anchorNode;
  return Boolean(anchor && transcript.contains(anchor));
}

function focusComposerSafely() {
  if (view !== "chat") return;
  if (modelPickerOpen || hasTranscriptSelection() || document.activeElement?.closest(".confirm-msg, .confirm-meta select, .confirm-meta input")) return;
  if (document.activeElement !== messageInput) {
    messageInput.focus({ preventScroll: true });
  }
}

// Manual pointer dragging for .mark (compact grip) and #panel-head (expanded header),
// completely replacing -webkit-app-region: drag so macOS WindowServer hit-testing never breaks.
function attachPointerDrag(handleEl, { ignoreInteractive = false } = {}) {
  if (!handleEl) return;
  let dragging = false;
  handleEl.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    if (ignoreInteractive && event.target instanceof Element && event.target.closest("button, input, select, a, label")) return;
    dragging = true;
    handleEl.classList.add("is-dragging");
    try { handleEl.setPointerCapture(event.pointerId); } catch {}
    if (typeof window.chat.dragStart === "function") window.chat.dragStart();
  });
  handleEl.addEventListener("pointermove", () => {
    if (!dragging) return;
    if (typeof window.chat.dragMove === "function") window.chat.dragMove();
  });
  const stopDrag = (event) => {
    if (!dragging) return;
    dragging = false;
    handleEl.classList.remove("is-dragging");
    try { handleEl.releasePointerCapture(event.pointerId); } catch {}
    if (typeof window.chat.dragEnd === "function") window.chat.dragEnd();
    focusComposerSafely();
  };
  handleEl.addEventListener("pointerup", stopDrag);
  handleEl.addEventListener("pointercancel", stopDrag);
  handleEl.addEventListener("dblclick", (event) => {
    if (ignoreInteractive && event.target instanceof Element && event.target.closest("button, input, select, a, label")) return;
    if (typeof window.chat.snapToPet === "function") window.chat.snapToPet();
  });
}
attachPointerDrag(el("composer-grip"));
attachPointerDrag(el("panel-head"), { ignoreInteractive: true });

// Keep clicks on the composer bar reliably focused on #message and dismiss
// transient popovers (#model-picker / #tools) when clicking outside them.
document.addEventListener("mousedown", (event) => {
  const target = event.target instanceof Element ? event.target : null;
  if (typeof window.chat.debugLog === "function") {
    window.chat.debugLog({
      event: "mousedown",
      targetId: target?.id || "",
      targetClass: typeof target?.className === "string" ? target.className : "",
      activeId: document.activeElement?.id || "",
      view,
      modelPickerOpen,
      toolsOpen,
    });
  }
  if (!target) return;
  if (modelPickerOpen && !target.closest("#model-picker, #model-picker-button")) {
    setModelPickerOpen(false);
  }
  if (toolsOpen && !target.closest("#tools, #more")) {
    setToolsOpen(false);
  }
  if (target === messageInput || (target.closest("#composer") && !target.closest("button, .mark, select, input"))) {
    if (view !== "chat") setView("chat");
    requestAnimationFrame(() => {
      if (document.activeElement !== messageInput) {
        messageInput.focus({ preventScroll: true });
      }
    });
  }
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !event.isComposing && !imeComposing) {
    event.preventDefault();
    if (view !== "chat") closeSubview();
    else if (modelPickerOpen) { setModelPickerOpen(false); messageInput.focus({ preventScroll: true }); }
    else if (toolsOpen) { setToolsOpen(false); messageInput.focus({ preventScroll: true }); }
    else if (state?.panelMode === "expanded" && typeof window.chat.setPanelMode === "function") {
      void action(() => window.chat.setPanelMode("compact")).then(() => messageInput.focus({ preventScroll: true }));
    } else if (typeof window.chat.setPanelMode === "function") {
      void action(() => window.chat.setPanelMode("collapsed"));
    } else if (typeof window.chat.dismiss === "function") {
      window.chat.dismiss();
    }
  } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "n" && view !== "model") {
    event.preventDefault();
    newConversation();
  }
});

el("new-profile").addEventListener("click", () => editProfile(""));
el("make-default-profile").addEventListener("click", async () => {
  const id = editingProfileId;
  if (await action(() => window.chat.setDefaultModel(id), el("settings-error"))) showSettings(id);
});
el("test-connection").addEventListener("click", async () => {
  const profile = profileInput();
  showError(el("settings-status"));
  let replyModel;
  const ok = await action(async () => {
    const result = await window.chat.testModel(profile);
    replyModel = result.data;
    return result;
  }, el("settings-error"));
  if (ok && view === "model" && profile.id === editingProfileId && profile.baseUrl === el("base-url").value) {
    showError(el("settings-status"), t("testConnected").replace("{model}", replyModel));
  }
});
el("edit-profile").addEventListener("change", event => editProfile(event.target.value));
el("remove-profile").addEventListener("click", () => { el("confirm-remove-profile").hidden = false; });
el("confirm-remove-profile").addEventListener("click", async () => {
  if (await action(() => window.chat.deleteModel({ id: editingProfileId, confirmed: true }), el("settings-error"))) showSettings();
});
el("discover-models").addEventListener("click", async () => {
  const id = editingProfileId;
  const baseUrl = el("base-url").value;
  let models;
  const ok = await action(async () => {
    const result = await window.chat.listModels({ id, baseUrl, apiKey: el("api-key").value, clearKey: el("clear-key").checked });
    models = result.data;
    return result;
  }, el("settings-error"));
  if (!ok || id !== editingProfileId || baseUrl !== el("base-url").value || view !== "model") return;
  void refreshProfileEffort(el("reasoning-effort").value);
  const select = el("remote-models");
  select.replaceChildren(new Option(t("modelId"), ""), ...(models || []).map(model => new Option(model, model)));
  select.hidden = false;
});
el("remote-models").addEventListener("change", event => {
  if (event.target.value) {
    el("model-id").value = event.target.value;
    void refreshProfileEffort();
  }
});

function profileInput() {
  return {
    id: editingProfileId,
    name: el("profile-name").value,
    effort: el("reasoning-effort").value,
    baseUrl: el("base-url").value,
    model: el("model-id").value,
    apiKey: el("api-key").value,
    clearKey: el("clear-key").checked,
    systemPrompt: el("system-prompt").value,
    imageInput: el("model-image-input").checked,
  };
}

el("model-form").addEventListener("submit", async event => {
  event.preventDefault();
  const profile = profileInput();
  if (await action(() => window.chat.saveModel(profile), el("settings-error"))) {
    showSettings(profile.id || state.models.at(-1)?.id);
  }
});

transcript.addEventListener("click", event => {
  const link = event.target.closest("a[href]");
  if (!link) return;
  event.preventDefault();
  void window.chat.openLink(link.href);
});

// Companion panel stays visible when focus moves to another app; only return
// input focus when the user focuses this panel again.
window.addEventListener("focus", () => {
  focusComposerSafely();
});

window.chat.onChanged(render);
if (typeof window.chat.onStream === "function") {
  window.chat.onStream(applyStreamPatch);
}
if (typeof window.chat.streamReady === "function") {
  window.chat.streamReady();
}
window.chat.onOpenModelSettings(() => showSettings());
if (typeof window.chat.onFocusInput === "function") {
  window.chat.onFocusInput(() => {
    focusComposerSafely();
  });
}

applyLocaleChrome();
void action(() => window.chat.get()).then((ok) => {
  if (ok && view !== "model") messageInput.focus();
});
