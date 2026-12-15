"use strict";

(function initCharacterChatStudio(root) {
  const STRINGS = {
    zh: {
      appTitle: "Character OS · 聊天工作室",
      searchPlaceholder: "搜索历史对话…",
      groupTemp: "临时对话",
      groupPinned: "已置顶",
      groupToday: "今天",
      groupYesterday: "昨天",
      group7d: "过去 7 天",
      group30d: "过去 30 天",
      groupOlder: "更早",
      archivedToggle: "已归档 ({n})",
      noChats: "暂无匹配的对话",
      untitled: "新对话",
      tempUntitled: "临时对话",
      memoryNav: "记忆管理",
      architectureNav: "架构",
      workspaceNav: "工作台",
      settingsNav: "设置",
      themeLight: "浅色外观",
      themeDark: "深色外观",
      themeSystem: "跟随系统",
      unconfiguredModel: "尚未配置对话模型。",
      keyUnreadable: "暂时无法读取已保存的 API Key。请确认钥匙串授权提示，或在模型配置中重新输入。",
      configureModelBtn: "配置模型",
      reenterKeyBtn: "重新输入密钥",
      connectModelLabel: "选择或配置模型",
      effortDefault: "默认推理",
      effortLabel: "推理 {v}",
      tempBadge: "临时对话",
      memOffBadge: "记忆已关",
      emptyRegularSub: "统一调度本机 Agent、实时配额、Token 遥测与长期角色记忆。",
      emptyTempSub: "当前为临时对话：不会保存聊天记录，也不会读取或自动写入长期记忆。",
      starter1: "检查 Codex 与 Antigravity 当前额度",
      starter2: "汇总今日 Token 消耗与模型生成吞吐",
      starter3: "查看当前活跃的 Coding Agent 会话",
      starter4: "查看你目前记住的偏好与工作习惯",
      composerPlaceholder: "输入问题或指令…",
      composerTempPlaceholder: "在临时对话中提问（不留历史、不读写记忆）…",
      memChipOn: "记忆开启",
      memChipOff: "记忆已关",
      memChipTemp: "临时对话 · 记忆隔离",
      memUnavailable: "记忆未启用",
      kbdHint: "Enter 发送 · Shift+Enter 换行",
      jumpLatest: "最新消息",
      statusToolsReady: "工具已就绪",
      statusWaiting: "等待模型响应…",
      statusReasoning: "正在思考…",
      statusToolCalling: "正在准备工具调用…",
      statusToolRunning: "正在执行工具…",
      statusConfirming: "等待你的确认…",
      statusAnswering: "正在生成…",
      reasonedFor: "已思考 {s}s",
      copyBtn: "复制",
      copiedBtn: "已复制",
      editBtn: "编辑",
      saveAndSend: "保存并发送",
      cancelBtn: "取消",
      regenerateBtn: "重新生成",
      retryBtn: "重试",
      branchBtn: "创建分支",
      stoppedDetail: "生成已停止。",
      errorFallback: "请求未能完成，请重试。",
      // Popover & Menu
      menuNewChat: "新建对话",
      menuTempChat: "新建临时对话",
      menuBranchChat: "从当前对话创建分支",
      menuCopyThread: "复制整段对话 Markdown",
      menuOpenMemory: "打开记忆检查器",
      menuRename: "重命名",
      menuPin: "置顶",
      menuUnpin: "取消置顶",
      menuArchive: "归档",
      menuUnarchive: "取消归档",
      menuDelete: "删除",
      menuConfirmDelete: "确认删除",
      modelMenuHeader: "对话模型",
      modelDefaultTag: "默认",
      modelAddNew: "+ 添加新模型…",
      modelManage: "管理模型与密钥…",
      modelIdentity: "角色与人格设定…",
      // Tools
      toolArgsLabel: "调用参数",
      toolResultLabel: "执行结果",
      toolPreservedNote: "此前已完成的有副作用操作（本次重新生成未重复执行）",
      toolUnsupported: "当前模型不支持工具调用，已自动切换为纯文本对话。",
      toolConfirmSend: "确认发送",
      toolConfirmDeleteMem: "确认删除记忆",
      toolConfirmIdentity: "确认更新设定",
      toolConfirmCreateDir: "确认创建目录",
      toolConfirmApprove: "批准并继续",
      toolOpenFile: "打开",
      toolChooseSession: "选择目标项目与会话",
      toolTargetModelPlaceholder: "客户端模型（留空保持当前）",
      toolTargetEffortPlaceholder: "推理档位（可选）",
      toolBadgeBg: "后台直接投递 · 不切前台",
      toolBadgeFg: "确认后短暂切换客户端并自动切回",
      toolStatusRunning: "执行中",
      toolStatusConfirming: "待确认",
      toolStatusDone: "已完成",
      toolStatusError: "失败",
      toolStatusCancelled: "已取消",
      modalImageInput: "模型支持图像输入",
      computerObserving: "正在观察",
      computerOperating: "正在操作",
      computerDone: "操作成功",
      computerStopped: "已停止",
      computerUnverified: "结果待验证",
      computerUnsupported: "当前不支持",
      computerNotExecuted: "未执行",
      // Memory Provenance & Drawer
      memProvUsed: "参考了 {n} 条记忆",
      memProvWritten: "写入 {n} 条记忆",
      memProvAuto: "自动提取 {n} 条记忆",
      memProvForgotten: "删除 {n} 条记忆",
      memInspectBtn: "管理",
      drawerTitle: "角色记忆",
      drawerOpenWs: "工作台视图",
      drawerTabSession: "本对话相关",
      drawerTabAll: "全部记忆",
      drawerStatTotal: "活跃 {n}",
      drawerStatDeep: "深层 {n}",
      drawerStatShallow: "浅层 {n}",
      drawerStatPinned: "固定 {n}",
      drawerStatLocal: "仅本地 {n}",
      drawerSessionEmpty: "本对话尚未引用或产生新的记忆记录。",
      drawerSessionTemp: "临时对话已隔离长期记忆，不会读取也不会自动写入记忆。",
      drawerSessionOff: "本对话已关闭记忆开关，不会自动检索或提取长期记忆。",
      drawerAllEmpty: "暂无匹配的记忆记录。",
      memSearchPlaceholder: "搜索浅层与深层记忆…",
      memFilterAll: "全部",
      memFilterDeep: "深层",
      memFilterShallow: "浅层",
      memConsolidate: "整理",
      memConsolidating: "整理中…",
      memConsolidatedDone: "整理完成：升级 {p} 条，合并 {m} 条，归档 {a} 条。",
      memAddBtn: "+ 新增",
      memAddPlaceholder: "输入简明的偏好、长期事实、工作习惯或短期项目计划…",
      memLayerDeep: "深层 (L2)",
      memLayerShallow: "浅层 (L1)",
      memLocalOnly: "仅本地",
      memAllowRemote: "允许远程",
      memPinned: "已固定",
      memPin: "固定",
      memUnpin: "取消固定",
      memSave: "保存",
      memRoleUsed: "本次检索引用",
      memRoleWritten: "工具写入",
      memRoleAuto: "自动提取",
      memRoleSession: "本对话产生",
      drawerViewAllBtn: "查看全部 {n} 条记忆 →",
      source_user_explicit: "用户明确陈述",
      source_agent_observed: "Agent 实际结果",
      source_consolidation_summary: "整理总结",
      source_model_inferred: "模型推断",
      // Modal
      modalHeading: "模型与接口配置",
      modalNewProfile: "新建配置",
      modalSetDefault: "设为默认",
      modalDeleteProfile: "删除",
      modalConfirmDeleteProfile: "确认删除",
      modalName: "配置名称",
      modalUrl: "接口地址 (Base URL)",
      modalModelId: "模型 ID",
      modalTest: "测试连接",
      modalTestOk: "连接正常：{model}",
      modalDiscover: "拉取模型列表",
      modalEffort: "默认推理档位（可选）",
      modalProviderDefault: "服务商默认",
      modalApiKey: "API 密钥",
      modalKeySavedPlaceholder: "留空则保留当前已保存密钥",
      modalKeyEmptyPlaceholder: "本地免鉴权接口可留空",
      modalKeyHint: "密钥使用 macOS 系统安全存储在本机加密，不会明文落盘。",
      modalKeySavedHint: "当前接口已加密保存密钥，输入新密钥即可替换。",
      modalClearKey: "移除已保存密钥",
      modalSysPrompt: "全局附加系统提示词（可选）",
      modalSave: "保存配置",
    },
    en: {
      appTitle: "Character OS · Chat Studio",
      searchPlaceholder: "Search conversations…",
      groupTemp: "Temporary",
      groupPinned: "Pinned",
      groupToday: "Today",
      groupYesterday: "Yesterday",
      group7d: "Previous 7 Days",
      group30d: "Previous 30 Days",
      groupOlder: "Older",
      archivedToggle: "Archived ({n})",
      noChats: "No matching conversations",
      untitled: "New chat",
      tempUntitled: "Temporary chat",
      memoryNav: "Memory",
      architectureNav: "Architecture",
      workspaceNav: "Workspace",
      settingsNav: "Settings",
      themeLight: "Light theme",
      themeDark: "Dark theme",
      themeSystem: "Match system",
      unconfiguredModel: "No chat model configured yet.",
      keyUnreadable: "Cannot read saved API key. Respond to any Keychain prompt or re-enter it in Model Settings.",
      configureModelBtn: "Configure model",
      reenterKeyBtn: "Re-enter key",
      connectModelLabel: "Select model",
      effortDefault: "Default effort",
      effortLabel: "Effort: {v}",
      tempBadge: "Temporary",
      memOffBadge: "Memory off",
      emptyRegularSub: "Unified control entry for local Coding Agents, live quotas, token telemetry, and persistent character memory.",
      emptyTempSub: "Temporary chat: messages are not saved to history and long-term memory is neither read nor updated.",
      starter1: "Check current Codex and Antigravity quotas",
      starter2: "Summarize today's token usage and generation speed",
      starter3: "List currently active Coding Agent sessions",
      starter4: "Show preferences and habits you remember about me",
      composerPlaceholder: "Ask anything or issue a command…",
      composerTempPlaceholder: "Message in temporary chat (no history, no memory)…",
      memChipOn: "Memory on",
      memChipOff: "Memory off",
      memChipTemp: "Temporary · Memory isolated",
      memUnavailable: "Memory unavailable",
      kbdHint: "Enter to send · Shift+Enter for newline",
      jumpLatest: "Latest",
      statusToolsReady: "Tools ready",
      statusWaiting: "Waiting for response…",
      statusReasoning: "Reasoning…",
      statusToolCalling: "Preparing tool call…",
      statusToolRunning: "Running tool…",
      statusConfirming: "Awaiting confirmation…",
      statusAnswering: "Generating…",
      reasonedFor: "Thought for {s}s",
      copyBtn: "Copy",
      copiedBtn: "Copied",
      editBtn: "Edit",
      saveAndSend: "Save & Submit",
      cancelBtn: "Cancel",
      regenerateBtn: "Regenerate",
      retryBtn: "Retry",
      branchBtn: "Branch",
      stoppedDetail: "Generation stopped.",
      errorFallback: "Request failed. Try again.",
      menuNewChat: "New chat",
      menuTempChat: "New temporary chat",
      menuBranchChat: "Branch conversation",
      menuCopyThread: "Copy thread as Markdown",
      menuOpenMemory: "Open Memory Inspector",
      menuRename: "Rename",
      menuPin: "Pin",
      menuUnpin: "Unpin",
      menuArchive: "Archive",
      menuUnarchive: "Unarchive",
      menuDelete: "Delete",
      menuConfirmDelete: "Confirm delete",
      modelMenuHeader: "Chat Models",
      modelDefaultTag: "Default",
      modelAddNew: "+ Add model…",
      modelManage: "Manage models & keys…",
      modelIdentity: "Character identity…",
      toolArgsLabel: "Arguments",
      toolResultLabel: "Result",
      toolPreservedNote: "Previously completed side-effect action (not repeated during regeneration)",
      toolUnsupported: "This model does not support tool calling; switched to plain chat.",
      toolConfirmSend: "Confirm & Send",
      toolConfirmDeleteMem: "Delete memory",
      toolConfirmIdentity: "Update identity",
      toolConfirmCreateDir: "Create folder",
      toolConfirmApprove: "Approve",
      toolOpenFile: "Open",
      toolChooseSession: "Select target project & session",
      toolTargetModelPlaceholder: "Client model (blank keeps current)",
      toolTargetEffortPlaceholder: "Reasoning effort (optional)",
      toolBadgeBg: "Background delivery · 0 foreground switches",
      toolBadgeFg: "Brief client switch · auto-restores focus",
      toolStatusRunning: "Running",
      toolStatusConfirming: "Confirm",
      toolStatusDone: "Done",
      toolStatusError: "Failed",
      toolStatusCancelled: "Cancelled",
      modalImageInput: "Model supports image input",
      computerObserving: "Observing",
      computerOperating: "Operating",
      computerDone: "Succeeded",
      computerStopped: "Stopped",
      computerUnverified: "Result unverified",
      computerUnsupported: "Unsupported operation",
      computerNotExecuted: "Not executed",
      memProvUsed: "Used {n} memor{ies}",
      memProvWritten: "Saved {n} memor{ies}",
      memProvAuto: "Auto-extracted {n} memor{ies}",
      memProvForgotten: "Deleted {n} memor{ies}",
      memInspectBtn: "Inspect",
      drawerTitle: "Character Memory",
      drawerOpenWs: "Workspace",
      drawerTabSession: "This Chat",
      drawerTabAll: "All Memories",
      drawerStatTotal: "Active {n}",
      drawerStatDeep: "Deep {n}",
      drawerStatShallow: "Shallow {n}",
      drawerStatPinned: "Pinned {n}",
      drawerStatLocal: "Local-only {n}",
      drawerSessionEmpty: "No memories have been recalled or written in this conversation yet.",
      drawerSessionTemp: "Temporary chat isolates long-term memory: nothing is read or saved.",
      drawerSessionOff: "Memory is turned off for this conversation.",
      drawerAllEmpty: "No matching memories found.",
      memSearchPlaceholder: "Search shallow & deep memories…",
      memFilterAll: "All",
      memFilterDeep: "Deep",
      memFilterShallow: "Shallow",
      memConsolidate: "Consolidate",
      memConsolidating: "Consolidating…",
      memConsolidatedDone: "Done: {p} promoted, {m} merged, {a} archived.",
      memAddBtn: "+ Add",
      memAddPlaceholder: "Concise preference, durable fact, habit, or short-term project plan…",
      memLayerDeep: "Deep (L2)",
      memLayerShallow: "Shallow (L1)",
      memLocalOnly: "Local only",
      memAllowRemote: "Allow remote",
      memPinned: "Pinned",
      memPin: "Pin",
      memUnpin: "Unpin",
      memSave: "Save",
      memRoleUsed: "Recalled",
      memRoleWritten: "Saved via tool",
      memRoleAuto: "Auto-extracted",
      memRoleSession: "From this chat",
      drawerViewAllBtn: "View all {n} memories →",
      source_user_explicit: "User explicit",
      source_agent_observed: "Agent observed",
      source_consolidation_summary: "Consolidated",
      source_model_inferred: "Model inferred",
      modalHeading: "Model & Endpoint Settings",
      modalNewProfile: "New profile",
      modalSetDefault: "Set default",
      modalDeleteProfile: "Delete",
      modalConfirmDeleteProfile: "Confirm delete",
      modalName: "Profile name",
      modalUrl: "Base URL",
      modalModelId: "Model ID",
      modalTest: "Test connection",
      modalTestOk: "Connected: {model}",
      modalDiscover: "Fetch models",
      modalEffort: "Default reasoning effort (optional)",
      modalProviderDefault: "Provider default",
      modalApiKey: "API Key",
      modalKeySavedPlaceholder: "Leave blank to keep saved key",
      modalKeyEmptyPlaceholder: "Optional for local endpoints",
      modalKeyHint: "Encrypted locally with system credential storage.",
      modalKeySavedHint: "A key is saved for this endpoint. Enter a new key to replace it.",
      modalClearKey: "Remove saved key",
      modalSysPrompt: "System prompt (optional)",
      modalSave: "Save profile",
    },
  };

  const TOOL_LABELS_ZH = Object.freeze({
    get_quota: "查询 AI 服务额度",
    get_telemetry_summary: "读取 Token 遥测概览",
    query_telemetry_history: "查询历史 Token 消耗",
    query_quota_intelligence: "查询订阅额度分析",
    get_agent_activity: "查询 Agent 原生回合",
    get_task_usage: "查询回合用量",
    query_generation_metrics: "查询模型生成速度与 TTFT",
    get_work_summary: "生成综合工作与额度摘要",
    list_agent_sessions: "检查 Coding Agent 会话",
    get_agent_status: "读取 Agent 实时运行状态",
    list_agents: "检查已安装 Agent 客户端",
    list_agent_models: "读取客户端可选模型",
    launch_agent: "启动桌面 Agent 客户端",
    list_projects: "查询本地与注册项目",
    create_project: "创建新项目目录",
    open_project: "在客户端中打开项目",
    create_agent_session: "创建空白 Agent 会话",
    search_agent_sessions: "搜索历史 Agent 会话",
    focus_agent_session: "聚焦目标 Agent 会话",
    read_session_history: "读取会话历史摘录",
    cancel_agent_task: "中断进行中的委托任务",
    list_delegated_tasks: "查询已委托任务记录",
    get_task_result: "读取委托任务执行结果",
    send_agent_message: "向 Coding Agent 委托任务",
    search_files: "搜索本机文件",
    open_file: "打开本机文件",
    search_memory: "检索角色记忆",
    list_memory: "读取角色记忆列表",
    get_memory: "查看记忆详情",
    get_memory_summary: "读取角色记忆统计",
    remember: "保存新记忆",
    update_memory: "更新已有记忆",
    forget_memory: "删除指定记忆",
    get_character_identity: "读取角色核心身份",
    update_character_identity: "更新角色核心身份",
  });

  const TOOL_LABELS_EN = Object.freeze({
    get_quota: "Check AI service quotas",
    get_telemetry_summary: "Read telemetry overview",
    query_telemetry_history: "Query token usage history",
    query_quota_intelligence: "Query subscription quota analysis",
    get_agent_activity: "Read native Agent activity",
    get_task_usage: "Read turn usage",
    query_generation_metrics: "Query generation speed & TTFT",
    get_work_summary: "Build work & quota summary",
    list_agent_sessions: "List Coding Agent sessions",
    get_agent_status: "Inspect live Agent status",
    list_agents: "Inspect installed Agent clients",
    list_agent_models: "Inspect client models",
    launch_agent: "Launch desktop Agent client",
    list_projects: "List local & registered projects",
    create_project: "Create project folder",
    open_project: "Open project in client",
    create_agent_session: "Create blank Agent chat",
    search_agent_sessions: "Search Agent session history",
    focus_agent_session: "Focus Agent session",
    read_session_history: "Read session excerpt",
    cancel_agent_task: "Interrupt delegated task",
    list_delegated_tasks: "List delegated tasks",
    get_task_result: "Read delegated task result",
    send_agent_message: "Delegate task to Coding Agent",
    search_files: "Search local files",
    open_file: "Open local file",
    search_memory: "Search character memory",
    list_memory: "List character memories",
    get_memory: "Inspect memory record",
    get_memory_summary: "Read memory summary",
    remember: "Remember fact",
    update_memory: "Update memory",
    forget_memory: "Forget memory",
    get_character_identity: "Read character identity",
    update_character_identity: "Update character identity",
  });

  const adapter = root.CharacterStudioPlatform.createDesktopBridgeAdapter();
  const client = root.CharacterStudioClient.createStudioClientService(adapter);

  const el = (id) => document.getElementById(id);
  const shellEl = el("studio-shell");
  const viewportEl = el("chat-viewport");
  const transcriptListEl = el("transcript-list");
  const composerInputEl = el("composer-input");

  const SCROLL_BOTTOM_THRESHOLD = 48;

  let state = null;
  let lang = "zh";
  let appliedLang = "";
  let pendingAction = false;
  let autoFollow = true;
  let isProgrammaticScroll = false;
  let scrollRaf = null;
  let streamRaf = null;
  let queuedStreamPatch = null;

  // UI Ephemeral States
  let renamingSessionId = null;
  let showArchived = false;
  let editingMessageId = null;
  let editingDraftText = "";
  const draftsBySession = new Map();
  let renderedSessionId = "";
  let renderedMsgKeys = [];
  const openDetailIds = new Set();

  // IME State
  let imeComposing = false;
  let imeSawKey229Commit = false;
  let lastUnkeyedCompositionEndAt = 0;
  const WEBKIT_SAME_TICK_COMMIT_MS = 16;

  // Action error kept separate from state.notice so background snapshots don't wipe it
  let actionError = "";

  function resetImeState() {
    imeComposing = false;
    imeSawKey229Commit = false;
    lastUnkeyedCompositionEndAt = 0;
  }

  // Memory Drawer State
  let memoryDrawerOpen = false;
  let memoryTab = "session"; // "session" | "all"
  let memLayerFilter = "all";
  let memSearchQuery = "";
  let memAllItems = [];
  let memEditingId = null;
  let memConfirmDeleteId = null;
  let memHighlightId = null;
  let memStatusText = "";
  let memSearchTimer = null;

  // Model Modal State
  let modalOpen = false;
  let modalProfileId = "";
  let modalConfirmDelete = false;

  // Context Menu State
  let rowMenuConfirmDeleteId = null;

  function isZh() {
    return String(lang || "zh").toLowerCase().startsWith("zh");
  }

  function t(key) {
    const pack = isZh() ? STRINGS.zh : STRINGS.en;
    return pack[key] ?? STRINGS.en[key] ?? key;
  }

  function formatShortTime(ts) {
    if (!Number.isFinite(ts) || ts <= 0) return "";
    try {
      const d = new Date(ts);
      return d.toLocaleString(isZh() ? "zh-CN" : "en-US", {
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      });
    } catch {
      return "";
    }
  }

  function localizeCodeCopyLabels(container) {
    if (!container) return;
    const copyLabel = t("copyBtn");
    for (const btn of container.querySelectorAll(".md-codecopy")) {
      if (!btn.classList.contains("is-copied")) {
        btn.textContent = copyLabel;
      }
    }
  }

  function renderGlobalError() {
    const banner = el("global-error");
    if (!banner) return;
    const msg = actionError || state?.notice || "";
    banner.hidden = !msg;
    banner.textContent = msg;
  }

  function showGlobalError(msg = "") {
    actionError = typeof msg === "string" ? msg : "";
    renderGlobalError();
  }

  async function runAction(fn) {
    showGlobalError("");
    pendingAction = true;
    syncComposerControls();
    try {
      const res = await fn();
      if (res?.error) {
        showGlobalError(res.error);
        return null;
      }
      return res;
    } catch (err) {
      showGlobalError(err?.message || t("errorFallback"));
      return null;
    } finally {
      pendingAction = false;
      syncComposerControls();
    }
  }

  // ── Scroll & Follow Management ────────────────────────────────────────────

  function distanceFromBottom() {
    return Math.max(0, viewportEl.scrollHeight - viewportEl.clientHeight - viewportEl.scrollTop);
  }

  function syncJumpButton() {
    const btn = el("btn-jump-latest");
    if (!btn) return;
    const hasMessages = Boolean(state?.messages?.length);
    const canScroll = viewportEl.scrollHeight > viewportEl.clientHeight + SCROLL_BOTTOM_THRESHOLD;
    btn.hidden = !hasMessages || !canScroll || autoFollow;
  }

  function scrollToBottomNow() {
    scrollRaf = null;
    if (!autoFollow) {
      syncJumpButton();
      return;
    }
    const target = Math.max(0, viewportEl.scrollHeight - viewportEl.clientHeight);
    if (Math.abs(viewportEl.scrollTop - target) > 1) {
      isProgrammaticScroll = true;
      viewportEl.scrollTop = target;
      requestAnimationFrame(() => {
        isProgrammaticScroll = false;
        syncJumpButton();
      });
    } else {
      syncJumpButton();
    }
  }

  function scheduleScrollToBottom({ force = false } = {}) {
    if (force) autoFollow = true;
    if (!autoFollow) {
      syncJumpButton();
      return;
    }
    if (scrollRaf !== null) return;
    scrollRaf = requestAnimationFrame(scrollToBottomNow);
  }

  viewportEl.addEventListener("wheel", (e) => {
    if (e.deltaY < -2) {
      autoFollow = false;
      syncJumpButton();
    }
  }, { passive: true });

  viewportEl.addEventListener("scroll", () => {
    if (isProgrammaticScroll) return;
    autoFollow = distanceFromBottom() <= SCROLL_BOTTOM_THRESHOLD;
    syncJumpButton();
  }, { passive: true });

  el("btn-jump-latest")?.addEventListener("click", () => {
    scheduleScrollToBottom({ force: true });
    composerInputEl.focus({ preventScroll: true });
  });

  new ResizeObserver(() => {
    if (autoFollow) scheduleScrollToBottom();
    else syncJumpButton();
  }).observe(transcriptListEl);

  // ── Locale Chrome Application ─────────────────────────────────────────────

  function applyStaticLocale() {
    if (appliedLang === lang) return;
    appliedLang = lang;
    document.documentElement.lang = isZh() ? "zh-CN" : "en";
    document.title = t("appTitle");

    el("sidebar-search").placeholder = t("searchPlaceholder");
    el("lbl-sidebar-memory").textContent = t("memoryNav");
    el("lbl-sidebar-architecture").textContent = t("architectureNav");
    el("lbl-sidebar-workspace").textContent = t("workspaceNav");
    el("lbl-sidebar-settings").textContent = t("settingsNav");
    el("tag-temp-chat").textContent = t("tempBadge");
    el("tag-memory-off").textContent = t("memOffBadge");
    el("lbl-jump-latest").textContent = t("jumpLatest");
    el("composer-kbd-hint").textContent = t("kbdHint");

    // Theme seg tooltips
    for (const btn of document.querySelectorAll("[data-theme-pref]")) {
      const pref = btn.getAttribute("data-theme-pref");
      btn.title = pref === "light" ? t("themeLight") : pref === "dark" ? t("themeDark") : t("themeSystem");
    }

    // Drawer static labels
    el("lbl-drawer-title").textContent = t("drawerTitle");
    el("btn-drawer-open-ws").textContent = t("drawerOpenWs");
    el("tab-mem-session").textContent = t("drawerTabSession");
    el("tab-mem-all").textContent = t("drawerTabAll");
    el("mem-search-input").placeholder = t("memSearchPlaceholder");
    el("mem-filter-all").textContent = t("memFilterAll");
    el("mem-filter-deep").textContent = t("memFilterDeep");
    el("mem-filter-shallow").textContent = t("memFilterShallow");
    el("btn-mem-consolidate").textContent = t("memConsolidate");
    el("btn-mem-add-toggle").textContent = t("memAddBtn");
    el("mem-add-content").placeholder = t("memAddPlaceholder");
    el("mem-add-layer").options[0].textContent = t("memLayerDeep");
    el("mem-add-layer").options[1].textContent = t("memLayerShallow");
    el("lbl-mem-add-local").textContent = t("memLocalOnly");
    el("btn-mem-add-cancel").textContent = t("cancelBtn");
    el("btn-mem-add-save").textContent = t("memSave");

    // Modal static labels
    el("modal-model-heading").textContent = t("modalHeading");
    el("btn-modal-new-profile").textContent = t("modalNewProfile");
    el("btn-modal-default-profile").textContent = t("modalSetDefault");
    el("lbl-modal-name").textContent = t("modalName");
    el("lbl-modal-url").textContent = t("modalUrl");
    el("lbl-modal-model").textContent = t("modalModelId");
    el("btn-modal-test").textContent = t("modalTest");
    el("btn-modal-discover").textContent = t("modalDiscover");
    el("plan-status").textContent = isZh()
      ? "ChatGPT 订阅推理尚未接入。此处的 API Key 使用服务商 API 计费。"
      : "ChatGPT plan usage is not connected. API keys use the provider’s API billing.";
    el("lbl-modal-effort").textContent = t("modalEffort");
    el("modal-effort").options[0].textContent = t("modalProviderDefault");
    el("lbl-modal-key").textContent = t("modalApiKey");
    el("lbl-modal-clear-key").textContent = t("modalClearKey");
    el("lbl-modal-image-input").textContent = t("modalImageInput");
    el("lbl-modal-sysprompt").textContent = t("modalSysPrompt");
    el("btn-modal-cancel").textContent = t("cancelBtn");
    el("btn-modal-save").textContent = t("modalSave");
  }

  // ── Sidebar Grouping & Rendering ──────────────────────────────────────────

  function bucketForTimestamp(ts, nowMs) {
    if (!Number.isFinite(ts) || ts <= 0) return "groupOlder";
    const nowDate = new Date(nowMs);
    const startOfToday = new Date(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate()).getTime();
    if (ts >= startOfToday) return "groupToday";
    if (ts >= startOfToday - 86_400_000) return "groupYesterday";
    if (ts >= startOfToday - 7 * 86_400_000) return "group7d";
    if (ts >= startOfToday - 30 * 86_400_000) return "group30d";
    return "groupOlder";
  }

  function buildSessionRow(session) {
    const row = document.createElement("div");
    row.className = "session-row" + (session.id === state.selectedId ? " is-selected" : "");
    row.dataset.sessionId = session.id;

    if (renamingSessionId === session.id) {
      const input = document.createElement("input");
      input.type = "text";
      input.className = "session-inline-input";
      input.maxLength = 100;
      input.value = session.title || "";
      let committed = false;
      let localIme = false;
      input.addEventListener("compositionstart", () => { localIme = true; });
      input.addEventListener("compositionend", () => { localIme = false; });
      const finishRename = async (save) => {
        if (committed) return;
        committed = true;
        const nextVal = input.value.trim();
        renamingSessionId = null;
        if (save && nextVal && nextVal !== session.title) {
          await runAction(() => client.renameSession(session.id, nextVal));
        } else {
          renderSidebar();
        }
      };
      input.addEventListener("keydown", (e) => {
        if (e.isComposing || localIme || e.keyCode === 229) return;
        if (e.key === "Enter") { e.preventDefault(); void finishRename(true); }
        else if (e.key === "Escape") { e.preventDefault(); void finishRename(false); }
      });
      input.addEventListener("blur", () => { void finishRename(true); });
      row.append(input);
      requestAnimationFrame(() => { input.focus(); input.select(); });
      return row;
    }

    const mainBtn = document.createElement("button");
    mainBtn.type = "button";
    mainBtn.className = "session-row-main";
    if (session.isGenerating) {
      const dot = document.createElement("span");
      dot.className = "session-live-dot";
      mainBtn.append(dot);
    }
    const titleSpan = document.createElement("span");
    titleSpan.className = "session-row-title";
    titleSpan.textContent = session.title || (session.temporary ? t("tempUntitled") : t("untitled"));
    mainBtn.append(titleSpan);
    if (session.pinned) {
      const pinMark = document.createElement("span");
      pinMark.className = "session-pin-mark";
      pinMark.textContent = "📌";
      pinMark.style.fontSize = "10px";
      pinMark.style.opacity = "0.65";
      pinMark.textContent = "•";
      mainBtn.append(pinMark);
    }
    mainBtn.addEventListener("click", async () => {
      closeAllPopovers();
      if (window.innerWidth <= 860) {
        void client.setUiPrefs({ sidebarCollapsed: true });
      }
      if (session.id !== state.selectedId) {
        autoFollow = true;
        await runAction(() => client.selectSession(session.id));
        scheduleScrollToBottom({ force: true });
      }
      composerInputEl.focus({ preventScroll: true });
    });

    const moreBtn = document.createElement("button");
    moreBtn.type = "button";
    moreBtn.className = "session-row-more";
    moreBtn.setAttribute("aria-label", "More");
    moreBtn.textContent = "···";
    moreBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      openRowContextMenu(session, moreBtn.getBoundingClientRect());
    });

    row.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      openRowContextMenu(session, { left: e.clientX, bottom: e.clientY, top: e.clientY, right: e.clientX });
    });

    row.append(mainBtn, moreBtn);
    return row;
  }

  let lastSidebarSignature = "";
  function renderSidebar(force = false) {
    if (!state) return;
    const container = el("sidebar-sessions");
    const sig = JSON.stringify([
      lang,
      state.selectedId,
      renamingSessionId,
      showArchived,
      state.sessions,
      state.archivedCount,
    ]);
    if (!force && sig === lastSidebarSignature) return;
    lastSidebarSignature = sig;

    const nowMs = Date.now();
    const activeSessions = (state.sessions || []).filter((s) => !s.archived);
    const archivedSessions = (state.sessions || []).filter((s) => s.archived);

    const groups = {
      groupTemp: [],
      groupPinned: [],
      groupToday: [],
      groupYesterday: [],
      group7d: [],
      group30d: [],
      groupOlder: [],
    };

    for (const s of activeSessions) {
      if (s.temporary) groups.groupTemp.push(s);
      else if (s.pinned) groups.groupPinned.push(s);
      else groups[bucketForTimestamp(s.updatedAt || s.createdAt, nowMs)].push(s);
    }

    const fragment = document.createDocumentFragment();
    let renderedAny = false;

    for (const key of ["groupTemp", "groupPinned", "groupToday", "groupYesterday", "group7d", "group30d", "groupOlder"]) {
      const list = groups[key];
      if (!list.length) continue;
      renderedAny = true;
      const section = document.createElement("div");
      section.className = "session-group";
      const label = document.createElement("div");
      label.className = "session-group-label";
      label.textContent = t(key);
      section.append(label);
      for (const item of list) {
        section.append(buildSessionRow(item));
      }
      fragment.append(section);
    }

    if (!renderedAny && !archivedSessions.length) {
      const empty = document.createElement("div");
      empty.className = "sidebar-empty";
      empty.textContent = t("noChats");
      fragment.append(empty);
    }

    if (archivedSessions.length > 0) {
      const archWrap = document.createElement("div");
      archWrap.className = "archived-section";
      const toggle = document.createElement("button");
      toggle.type = "button";
      toggle.className = "archived-toggle";
      toggle.innerHTML = `<span>${escapeText(t("archivedToggle").replace("{n}", String(archivedSessions.length)))}</span><span>${showArchived ? "▾" : "▸"}</span>`;
      toggle.addEventListener("click", () => {
        showArchived = !showArchived;
        renderSidebar(true);
      });
      archWrap.append(toggle);
      if (showArchived) {
        for (const item of archivedSessions) {
          archWrap.append(buildSessionRow(item));
        }
      }
      fragment.append(archWrap);
    }

    container.replaceChildren(fragment);
  }

  function escapeText(s) {
    return String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }

  // ── Tool Call & Confirmation Rendering ────────────────────────────────────

  function describeToolHeadline(step) {
    const dict = isZh() ? TOOL_LABELS_ZH : TOOL_LABELS_EN;
    const baseName = dict[step.tool] || step.tool || "Tool";
    if (step.computerUse) {
      const key = {
        confirming: "statusConfirming", cancelled: "computerStopped", done: "computerDone",
        error: "toolStatusError", unverified: "computerUnverified", partial: "computerUnverified",
        unsupported: "computerUnsupported", not_executed: "computerNotExecuted",
      }[step.status] || (step.stage === "operating" ? "computerOperating" : "computerObserving");
      return `${baseName} · ${t(key)}`;
    }

    if (step.tool === "system" && step.code === "tools-unsupported") {
      return t("toolUnsupported");
    }
    if (step.status === "confirming") {
      if (step.confirmation?.action === "forget_memory") return `${baseName} · ${t("toolConfirmDeleteMem")}`;
      if (step.confirmation?.action === "update_character_identity") return `${baseName} · ${t("toolConfirmIdentity")}`;
      return `${baseName} · ${t("statusConfirming")}`;
    }
    if (step.status === "cancelled") return `${baseName} · ${t("toolStatusCancelled")}`;
    if (step.status === "error") return `${baseName} · ${t("toolStatusError")}`;

    if (step.tool === "search_files" && step.status === "done") {
      const n = step.totalFound ?? (step.files?.length || 0);
      return isZh() ? `${baseName} · 找到 ${n} 项` : `${baseName} · ${n} result(s)`;
    }
    if (step.tool === "open_file" && step.status === "done" && step.file?.name) {
      return `${baseName} · ${step.file.name}`;
    }
    if (step.tool === "list_agent_sessions" && step.status === "done") {
      return isZh() ? `${baseName} · ${step.liveCount || 0} 个活跃会话` : `${baseName} · ${step.liveCount || 0} live`;
    }
    if (step.tool === "get_quota" && step.status === "done") {
      return isZh() ? `${baseName} · ${step.serviceCount || 0} 项服务` : `${baseName} · ${step.serviceCount || 0} service(s)`;
    }
    if ((step.tool === "search_memory" || step.tool === "list_memory") && step.status === "done") {
      return isZh() ? `${baseName} · ${step.memoryCount || 0} 条记录` : `${baseName} · ${step.memoryCount || 0} item(s)`;
    }
    if (step.tool === "send_agent_message") {
      if (step.status === "running" && step.stage) return `${baseName} (${step.stage})`;
      const labels = {
        delivered: ["已投递", "Submitted"],
        queued: ["已进入队列", "Queued"],
        unconfirmed: ["投递未确认", "Delivery unconfirmed"],
        started: ["执行中", "Running"],
        awaiting_approval: ["待批准", "Awaiting approval"],
        reply_observed: ["已收到回复", "Reply received"],
        completed: ["已完成", "Completed"],
        failed: ["失败", "Failed"],
        interrupted: ["已中断", "Interrupted"],
        quota_exhausted: ["额度耗尽", "Quota exhausted"],
        supervision_stopped: ["监督已停止", "Supervision stopped"],
        unknown: ["状态未知", "Status unknown"],
      };
      const progress = labels[step.taskProgress]?.[isZh() ? 0 : 1];
      const handoff = labels[step.handoffProgress]?.[isZh() ? 0 : 1];
      if (step.clientLabel) return [baseName, step.clientLabel, progress,
        handoff && (isZh() ? `接续 ${handoff}` : `Handoff ${handoff}`)].filter(Boolean).join(" · ");
    }
    return baseName;
  }

  function buildToolStepElement(step, msgId) {
    const detailKey = `tool:${msgId}:${step.id}`;
    const box = document.createElement("div");
    box.className = `tool-item is-${step.status || "done"}`;

    const details = document.createElement("details");
    details.className = "tool-disclosure";
    if (openDetailIds.has(detailKey)) details.open = true;
    details.addEventListener("toggle", () => {
      if (details.open) openDetailIds.add(detailKey);
      else openDetailIds.delete(detailKey);
    });

    const summary = document.createElement("summary");
    const dot = document.createElement("span");
    dot.className = "tool-dot";
    const headline = document.createElement("span");
    headline.className = "tool-headline";
    headline.textContent = describeToolHeadline(step);
    const mono = document.createElement("span");
    mono.className = "tool-name-mono";
    mono.textContent = step.tool !== "system" ? step.tool : "";
    const chev = document.createElement("span");
    chev.className = "tool-chevron";
    chev.textContent = "›";
    summary.append(dot, headline, mono, chev);
    details.append(summary);

    const detailBody = document.createElement("div");
    detailBody.className = "tool-detail-body";

    if (step.preservedSideEffect) {
      const note = document.createElement("div");
      note.className = "tool-kv-label";
      note.textContent = t("toolPreservedNote");
      detailBody.append(note);
    }
    if (step.error) {
      const errLine = document.createElement("div");
      errLine.style.color = "var(--status-err)";
      errLine.textContent = step.error;
      detailBody.append(errLine);
    }
    if (step.safeArgs) {
      const argWrap = document.createElement("div");
      argWrap.className = "tool-kv-block";
      const lbl = document.createElement("span");
      lbl.className = "tool-kv-label";
      lbl.textContent = t("toolArgsLabel");
      const pre = document.createElement("pre");
      pre.className = "tool-kv-pre";
      pre.textContent = JSON.stringify(step.safeArgs, null, 2);
      argWrap.append(lbl, pre);
      detailBody.append(argWrap);
    }
    if (step.safeResult) {
      const resWrap = document.createElement("div");
      resWrap.className = "tool-kv-block";
      const lbl = document.createElement("span");
      lbl.className = "tool-kv-label";
      lbl.textContent = t("toolResultLabel");
      const pre = document.createElement("pre");
      pre.className = "tool-kv-pre";
      pre.textContent = JSON.stringify(step.safeResult, null, 2);
      resWrap.append(lbl, pre);
      detailBody.append(resWrap);
    }

    if (step.taskId && (step.canOpenSession || step.tool === "send_agent_message")) {
      const view = document.createElement("button");
      view.type = "button";
      view.className = "quiet-btn is-accent";
      view.textContent = isZh() ? "查看会话" : "View session";
      const status = document.createElement("span");
      status.setAttribute("role", "status");
      view.addEventListener("click", async event => {
        if (!event.isTrusted || view.disabled) return;
        view.disabled = true;
        try {
          const result = await client.openTaskSession({ taskId: step.taskId });
          status.textContent = result?.stage === "verified" ? "" : result?.stage === "open_requested"
            ? (isZh() ? "已请求打开，客户端尚未确认定位。" : "Open requested. The client has yet to confirm the location.")
            : (isZh() ? "无法核实原生会话及项目。" : "The exact conversation and project could not be verified.");
        } catch {
          status.textContent = isZh() ? "无法打开会话。" : "The conversation could not be opened.";
        } finally { view.disabled = false; }
      });
      detailBody.append(view, status);
    }

    if (["search_files", "get_task_evidence"].includes(step.tool) && Array.isArray(step.files) && step.files.length) {
      const filesWrap = document.createElement("div");
      filesWrap.className = "tool-files-list";
      for (const f of step.files) {
        const fRow = document.createElement("div");
        fRow.className = "tool-file-row";
        const fInfo = document.createElement("div");
        fInfo.className = "tool-file-info";
        const fName = document.createElement("span");
        fName.className = "tool-file-name";
        fName.textContent = f.name;
        const fPath = document.createElement("span");
        fPath.className = "tool-file-path";
        fPath.textContent = f.path;
        fPath.title = f.path;
        fInfo.append(fName, fPath);

        const openBtn = document.createElement("button");
        openBtn.type = "button";
        openBtn.className = "quiet-btn is-accent";
        openBtn.textContent = t("toolOpenFile");
        openBtn.addEventListener("click", () => {
          void runAction(() => client.openFile(f.taskId ? { taskId: f.taskId, artifactName: f.name } : { path: f.path }));
        });
        fRow.append(fInfo, openBtn);
        filesWrap.append(fRow);
      }
      detailBody.append(filesWrap);
    }

    if (detailBody.childElementCount > 0) {
      details.append(detailBody);
    }
    box.append(details);

    // Inline Confirmation Sheet (always visible when status === "confirming")
    if (step.status === "confirming" && step.confirmation) {
      const c = step.confirmation;
      const sheet = document.createElement("div");
      sheet.className = "tool-confirm-sheet";

      const targetText = [c.clientLabel || c.client, c.cwd || c.project, c.sessionTitle].filter(Boolean).join(" · ");
      if (targetText) {
        const targetLine = document.createElement("div");
        targetLine.className = "confirm-target-line";
        targetLine.textContent = targetText;
        sheet.append(targetLine);
      }

      if (c.action === "send_agent_message" && typeof c.willSwitchForeground === "boolean") {
        const badges = document.createElement("div");
        badges.className = "confirm-badges-row";
        const b = document.createElement("span");
        b.className = "confirm-tag";
        b.textContent = c.willSwitchForeground ? t("toolBadgeFg") : t("toolBadgeBg");
        badges.append(b);
        sheet.append(badges);
      }

      const selector = document.createElement("select");
      selector.className = "compact-field";
      if (Array.isArray(c.choices) && c.choices.length) {
        selector.add(new Option(t("toolChooseSession"), ""));
        for (const ch of c.choices) {
          const lbl = [ch.client, ch.cwd || ch.project, ch.sessionTitle || ch.sessionKey].filter(Boolean).join(" · ");
          selector.add(new Option(lbl, ch.sessionKey));
        }
        selector.value = c.sessionKey || "";
        sheet.append(selector);
      }

      const zhPlan = document.documentElement.lang.startsWith("zh");
      const foregroundConsent = document.createElement("input");
      foregroundConsent.type = "checkbox";
      if (c.requestForegroundConsent || c.goalScope?.targets?.some(target => target.requestForegroundConsent)
          || c.decisionChange?.nativeConfirmation?.requestForegroundConsent) {
        const label = document.createElement("label");
        label.className = "confirm-target-line";
        label.append(foregroundConsent, zhPlan ? " 允许为上述确认的会话切换前台" : " Allow switching focus for the approved conversations");
        sheet.append(label);
      }
      if (c.sourceReport || c.outputs?.length || c.access) {
        const scope = document.createElement("div");
        scope.className = "confirm-target-line";
        scope.textContent = [
          c.sourceReport && (zhPlan ? "共享指定任务的实际报告" : "Share exact report") + " " + c.sourceReport.taskId,
          c.access && (zhPlan ? (c.access === "write" ? "项目写入" : "项目只读") : c.access),
          c.outputs?.length && (zhPlan ? "交付文件 " : "Deliverables ") + c.outputs.join(", "),
        ].filter(Boolean).join(" · ");
        sheet.append(scope);
      }
      for (let nextStep = c.handoff, stepIndex = 2; nextStep; nextStep = nextStep.next, stepIndex++) {
        const row = document.createElement("div");
        row.className = "confirm-target-line";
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
        ].filter(Boolean).join(" · ");
        sheet.append(row);
      }
      const editable = c.action === "send_agent_message";
      const modelInput = document.createElement("input");
      const effortInput = document.createElement("input");
      if (editable) {
        const rowInputs = document.createElement("div");
        rowInputs.className = "confirm-inputs-row";
        modelInput.className = "compact-field";
        modelInput.placeholder = t("toolTargetModelPlaceholder");
        modelInput.maxLength = 120;
        modelInput.value = c.model || "";
        effortInput.className = "compact-field";
        effortInput.placeholder = t("toolTargetEffortPlaceholder");
        effortInput.maxLength = 120;
        effortInput.value = c.effort || "";
        rowInputs.append(modelInput, effortInput);
        sheet.append(rowInputs);
      }

      const msgPreview = document.createElement(editable ? "textarea" : "div");
      if (editable) {
        msgPreview.className = "compact-textarea";
        msgPreview.rows = 4;
        msgPreview.maxLength = 8000;
        msgPreview.value = c.message || "";
      } else {
        msgPreview.className = "confirm-prompt-box";
        msgPreview.textContent = c.message || "";
      }
      sheet.append(msgPreview);

      const btnRow = document.createElement("div");
      btnRow.className = "confirm-btn-row";
      const cancelBtn = document.createElement("button");
      cancelBtn.type = "button";
      cancelBtn.className = "quiet-btn";
      cancelBtn.textContent = t("cancelBtn");
      cancelBtn.addEventListener("click", (event) => {
        if (!event.isTrusted) return;
        void client.confirmTool({ stepId: step.id, planId: c.planId, planVersion: c.planVersion, sessionId: c.chatSessionId,
          activation: event.detail ? "pointer" : "keyboard_or_accessibility", approved: false });
      });

      const okBtn = document.createElement("button");
      okBtn.type = "button";
      okBtn.className = "primary-btn";
      okBtn.textContent = editable
        ? t("toolConfirmSend")
        : c.action === "forget_memory"
          ? t("toolConfirmDeleteMem")
          : c.action === "update_character_identity"
            ? t("toolConfirmIdentity")
            : c.action === "create_project"
              ? t("toolConfirmCreateDir")
              : t("toolConfirmApprove");

      const syncValid = () => {
        okBtn.disabled = (editable && !msgPreview.value.trim()) || Boolean(c.choices?.length && !selector.value);
      };
      selector.addEventListener("change", syncValid);
      if (editable) msgPreview.addEventListener("input", syncValid);
      syncValid();

      // A Return intended for the composer or another window must not activate
      // a confirmation that received focus. Space and native AX activation work.
      okBtn.addEventListener("keydown", event => { if (event.key === "Enter") event.preventDefault(); });
      okBtn.addEventListener("click", (event) => {
        if (!event.isTrusted || okBtn.disabled) return;
        void client.confirmTool({
          stepId: step.id,
          planId: c.planId,
          planVersion: c.planVersion,
          sessionId: c.chatSessionId,
          activation: event.detail ? "pointer" : "keyboard_or_accessibility",
          approved: true,
          foregroundConsent: foregroundConsent.checked,
          message: editable ? msgPreview.value : undefined,
          sessionKey: selector.value || undefined,
          model: editable ? modelInput.value : undefined,
          effort: editable ? effortInput.value : undefined,
        });
      });

      btnRow.append(cancelBtn, okBtn);
      sheet.append(btnRow);
      box.append(sheet);
    }

    return box;
  }

  // ── Real Memory Provenance Rendering ──────────────────────────────────────

  function buildMemoryProvenanceElement(feedback, msgId) {
    if (!feedback || typeof feedback !== "object") return null;
    const usedItems = Array.isArray(feedback.usedItems) ? feedback.usedItems : [];
    const writtenItems = Array.isArray(feedback.writtenItems) ? feedback.writtenItems : [];
    const autoItems = Array.isArray(feedback.autoExtractedItems) ? feedback.autoExtractedItems : [];
    const usedCount = Number(feedback.usedCount) || usedItems.length || 0;
    const savedCount = (Number(feedback.remembered) || 0) + (Number(feedback.updated) || 0);
    const autoCount = autoItems.length;
    const forgottenCount = Number(feedback.forgotten) || 0;

    const parts = [];
    if (usedCount > 0) {
      parts.push(t("memProvUsed").replace("{n}", String(usedCount)).replace("{ies}", usedCount === 1 ? "y" : "ies"));
    }
    if (savedCount > 0) {
      parts.push(t("memProvWritten").replace("{n}", String(savedCount)).replace("{ies}", savedCount === 1 ? "y" : "ies"));
    }
    if (autoCount > 0) {
      parts.push(t("memProvAuto").replace("{n}", String(autoCount)).replace("{ies}", autoCount === 1 ? "y" : "ies"));
    }
    if (forgottenCount > 0) {
      parts.push(t("memProvForgotten").replace("{n}", String(forgottenCount)).replace("{ies}", forgottenCount === 1 ? "y" : "ies"));
    }
    if (!parts.length) return null;

    const wrap = document.createElement("div");
    wrap.className = "mem-provenance";

    const detailRecords = [
      ...usedItems.map((m) => ({ ...m, _role: t("memRoleUsed") })),
      ...writtenItems.map((m) => ({ ...m, _role: t("memRoleWritten") })),
      ...autoItems.map((m) => ({ ...m, _role: t("memRoleAuto") })),
    ];
    if (detailRecords.length === 0 && savedCount > 0 && Array.isArray(state?.sessionMemories) && state.sessionMemories.length > 0) {
      for (const m of state.sessionMemories) {
        detailRecords.push({ ...m, _role: t("memRoleWritten") });
      }
    }

    if (detailRecords.length === 0) {
      const pillBtn = document.createElement("button");
      pillBtn.type = "button";
      pillBtn.className = "mem-prov-pill-btn";
      const lbl = document.createElement("span");
      lbl.textContent = parts.join(" · ");
      const chev = document.createElement("span");
      chev.className = "mem-prov-chev";
      chev.textContent = "›";
      pillBtn.append(lbl, chev);
      pillBtn.addEventListener("click", () => {
        const hasSessMem = Array.isArray(state?.sessionMemories) && state.sessionMemories.length > 0;
        toggleMemoryDrawer(true, hasSessMem ? "session" : "all");
      });
      wrap.append(pillBtn);
      return wrap;
    }

    const detailKey = `memprov:${msgId}`;
    const details = document.createElement("details");
    details.className = "mem-prov-details";
    if (openDetailIds.has(detailKey)) details.open = true;
    details.addEventListener("toggle", () => {
      if (details.open) openDetailIds.add(detailKey);
      else openDetailIds.delete(detailKey);
    });

    const summary = document.createElement("summary");
    const summaryLbl = document.createElement("span");
    summaryLbl.textContent = parts.join(" · ");
    const summaryChev = document.createElement("span");
    summaryChev.className = "mem-prov-chev";
    summaryChev.textContent = "›";
    summary.append(summaryLbl, summaryChev);
    details.append(summary);

    const panel = document.createElement("div");
    panel.className = "mem-prov-panel";
    for (const rec of detailRecords) {
      const row = document.createElement("div");
      row.className = "mem-prov-row";

      const left = document.createElement("div");
      const p = document.createElement("p");
      p.className = "mem-prov-text";
      p.textContent = rec.content;
      const meta = document.createElement("div");
      meta.className = "mem-prov-meta";
      const metaBits = [
        rec._role,
        rec.layer === "deep" ? t("memLayerDeep") : t("memLayerShallow"),
        t(`source_${rec.sourceType}`) || rec.sourceType,
        rec.localOnly ? t("memLocalOnly") : "",
        rec.updatedAt ? formatShortTime(rec.updatedAt) : "",
      ].filter(Boolean);
      meta.textContent = metaBits.join(" · ");
      left.append(p, meta);

      const inspectBtn = document.createElement("button");
      inspectBtn.type = "button";
      inspectBtn.className = "quiet-btn";
      inspectBtn.textContent = t("memInspectBtn");
      inspectBtn.addEventListener("click", () => {
        openMemoryDrawerToItem(rec.id);
      });

      row.append(left, inspectBtn);
      panel.append(row);
    }
    details.append(panel);

    wrap.append(details);
    return wrap;
  }

  // ── Transcript Turn Construction & Incremental Patching ───────────────────

  function streamingPhaseText(phase, hasText, hasSteps) {
    if (phase === "reasoning") return t("statusReasoning");
    if (phase === "tool-calling") return t("statusToolCalling");
    if (phase === "tool-running") return t("statusToolRunning");
    if (phase === "confirming") return t("statusConfirming");
    if (phase === "waiting" && !hasText && !hasSteps) return t("statusWaiting");
    if (phase === "waiting") return t("statusWaiting");
    return "";
  }

  const COMPUTER_TASK_STAGES = {
    planning: ["正在规划", "Planning"], "awaiting-authorization": ["等待授权", "Waiting for approval"],
    executing: ["正在操作", "Operating"], verifying: ["正在验证", "Verifying"],
    paused: ["已暂停", "Paused"], partial: ["部分完成", "Partially completed"],
    failed: ["失败", "Failed"], verified: ["已完成并验证", "Completed and verified"], cancelled: ["已停止", "Stopped"],
  };

  function buildComputerTaskProgress(task) {
    const zh = isZh();
    const row = document.createElement(task.log?.length ? "details" : "div");
    row.className = "tool-detail computer-task-progress";
    const label = document.createElement(task.log?.length ? "summary" : "div");
    label.className = "tool-detail-head";
    const stage = COMPUTER_TASK_STAGES[task.stage]?.[zh ? 0 : 1] || task.stage;
    label.textContent = `${task.app} · ${stage}${task.actionTarget ? ` · ${task.actions}/${task.actionTarget}` : ""}`;
    row.append(label);
    if (task.log?.length) {
      const body = document.createElement("div");
      body.className = "tool-detail-body";
      const list = document.createElement("ol");
      for (const entry of task.log) {
        const item = document.createElement("li");
        item.textContent = `${entry.action} · ${entry.verification}`;
        list.append(item);
      }
      const counts = document.createElement("p");
      const seconds = (task.elapsedMs / 1000).toFixed(1);
      counts.textContent = zh ? `${task.modelRequests} 次模型请求 · ${task.observations} 次回读 · ${seconds} 秒`
        : `${task.modelRequests} model requests · ${task.observations} readbacks · ${seconds} s`;
      body.append(list, counts);
      row.append(body);
    }
    return row;
  }

  function buildMessageTurnElement(msg, isLastAssistant) {
    const turn = document.createElement("article");
    turn.dataset.msgId = msg.id || "";

    if (msg.role === "user") {
      turn.className = "msg-turn is-user";

      if (editingMessageId && editingMessageId === msg.id) {
        const editBox = document.createElement("div");
        editBox.className = "user-edit-box";
        const ta = document.createElement("textarea");
        ta.className = "user-edit-textarea";
        ta.maxLength = 32000;
        ta.value = editingDraftText;
        let editComposing = false;
        ta.addEventListener("compositionstart", () => { editComposing = true; });
        ta.addEventListener("compositionend", () => { editComposing = false; });
        ta.addEventListener("input", () => { editingDraftText = ta.value; });

        const submitEdit = async () => {
          const trimmed = ta.value.trim();
          if (!trimmed || !state?.selectedId) return;
          const targetMsgId = msg.id;
          editingMessageId = null;
          editingDraftText = "";
          autoFollow = true;
          await runAction(() => client.editUserMessage(state.selectedId, targetMsgId, trimmed));
          scheduleScrollToBottom({ force: true });
        };

        ta.addEventListener("keydown", (e) => {
          if (e.isComposing || editComposing || e.keyCode === 229) return;
          if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
            e.preventDefault();
            void submitEdit();
          } else if (e.key === "Escape") {
            e.preventDefault();
            editingMessageId = null;
            editingDraftText = "";
            renderTranscript(true);
          }
        });

        const actRow = document.createElement("div");
        actRow.className = "user-edit-actions";
        const cancelBtn = document.createElement("button");
        cancelBtn.type = "button";
        cancelBtn.className = "quiet-btn";
        cancelBtn.textContent = t("cancelBtn");
        cancelBtn.addEventListener("click", () => {
          editingMessageId = null;
          editingDraftText = "";
          renderTranscript(true);
        });
        const saveBtn = document.createElement("button");
        saveBtn.type = "button";
        saveBtn.className = "primary-btn";
        saveBtn.textContent = t("saveAndSend");
        saveBtn.addEventListener("click", () => void submitEdit());

        actRow.append(cancelBtn, saveBtn);
        editBox.append(ta, actRow);
        turn.append(editBox);
        requestAnimationFrame(() => { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); });
        return turn;
      }

      const bubble = document.createElement("div");
      bubble.className = "user-bubble";
      bubble.textContent = msg.text;
      turn.append(bubble);

      const actions = document.createElement("div");
      actions.className = "msg-actions";
      const copyBtn = makeMsgActionBtn(t("copyBtn"), async () => {
        await client.copyText(msg.text);
        setMsgActionBtnLabel(copyBtn, t("copiedBtn"), "check");
        setTimeout(() => { setMsgActionBtnLabel(copyBtn, t("copyBtn"), "copy"); }, 1400);
      }, "copy");
      const editBtn = makeMsgActionBtn(t("editBtn"), () => {
        if (state?.generating) return;
        editingMessageId = msg.id;
        editingDraftText = msg.text;
        renderTranscript(true);
      }, "edit");
      const branchBtn = makeMsgActionBtn(t("branchBtn"), () => {
        if (!state?.selectedId) return;
        void runAction(() => client.branchSession(state.selectedId, msg.id));
      }, "branch");
      actions.append(copyBtn, editBtn, branchBtn);
      turn.append(actions);
      return turn;
    }

    // Assistant Turn
    turn.className = "msg-turn is-assistant"
      + (msg.status === "streaming" ? " is-streaming" : "")
      + (isLastAssistant ? " is-last-assistant" : "");

    if (msg.reasoningDurationMs >= 200 && msg.phase !== "reasoning") {
      const rCap = document.createElement("div");
      rCap.className = "reasoning-caption";
      rCap.textContent = t("reasonedFor").replace("{s}", (msg.reasoningDurationMs / 1000).toFixed(1));
      turn.append(rCap);
    }

    if (msg.computerTask) turn.append(buildComputerTaskProgress(msg.computerTask));

    if (Array.isArray(msg.steps) && msg.steps.length > 0) {
      const stack = document.createElement("div");
      stack.className = "tool-stack";
      const history = msg.steps.filter((s) => s.computerUse && s.status !== "confirming");
      if (history.length) {
        const detail = document.createElement("details");
        detail.className = "tool-detail computer-task-progress";
        const label = document.createElement("summary");
        label.className = "tool-detail-head";
        const latest = history.at(-1);
        label.textContent = describeToolHeadline(latest) + " · " + (isZh() ? history.length + " 条记录" : history.length + " events");
        detail.append(label);
        const body = document.createElement("div");
        body.className = "tool-detail-body";
        for (const step of history) body.append(buildToolStepElement(step, msg.id || "stream"));
        detail.append(body);
        stack.append(detail);
      }
      for (const step of msg.steps) {
        if (!step.computerUse || step.status === "confirming") stack.append(buildToolStepElement(step, msg.id || "stream"));
      }
      turn.append(stack);
    }

    const mdBody = document.createElement("div");
    mdBody.className = "studio-md";
    mdBody.innerHTML = msg.html || "";
    localizeCodeCopyLabels(mdBody);
    turn.append(mdBody);

    if (msg.status === "streaming") {
      const phaseNote = msg.computerTask ? "" : streamingPhaseText(msg.phase, Boolean(msg.html), Boolean(msg.steps?.length));
      if (phaseNote) {
        const line = document.createElement("div");
        line.className = "streaming-status-line";
        line.textContent = phaseNote;
        turn.append(line);
      }
      return turn;
    }

    const prov = buildMemoryProvenanceElement(msg.memoryFeedback, msg.id);
    if (prov) turn.append(prov);

    if (msg.status === "error" || msg.status === "stopped") {
      const banner = document.createElement("div");
      banner.className = "turn-status-banner" + (msg.status === "error" ? " is-error" : "");
      const span = document.createElement("span");
      span.textContent = msg.detail || (msg.status === "stopped" ? t("stoppedDetail") : t("errorFallback"));
      const retryBtn = document.createElement("button");
      retryBtn.type = "button";
      retryBtn.className = "quiet-btn" + (msg.status === "error" ? " is-danger" : "");
      retryBtn.textContent = t("retryBtn");
      retryBtn.addEventListener("click", () => {
        if (!state?.selectedId || state.generating) return;
        autoFollow = true;
        void runAction(() => client.retryMessage(state.selectedId, msg.id));
      });
      banner.append(span, retryBtn);
      turn.append(banner);
    }

    const actions = document.createElement("div");
    actions.className = "msg-actions";
    if (msg.text) {
      const copyBtn = makeMsgActionBtn(t("copyBtn"), async () => {
        await client.copyText(msg.text);
        setMsgActionBtnLabel(copyBtn, t("copiedBtn"), "check");
        setTimeout(() => { setMsgActionBtnLabel(copyBtn, t("copyBtn"), "copy"); }, 1400);
      }, "copy");
      actions.append(copyBtn);
    }
    const regenBtn = makeMsgActionBtn(
      msg.status === "error" ? t("retryBtn") : t("regenerateBtn"),
      () => {
        if (!state?.selectedId || state.generating) return;
        autoFollow = true;
        if (msg.status === "error") {
          void runAction(() => client.retryMessage(state.selectedId, msg.id));
        } else {
          void runAction(() => client.regenerateMessage(state.selectedId, msg.id));
        }
      },
      "refresh",
    );
    const branchBtn = makeMsgActionBtn(t("branchBtn"), () => {
      if (!state?.selectedId) return;
      void runAction(() => client.branchSession(state.selectedId, msg.id));
    }, "branch");
    actions.append(regenBtn, branchBtn);
    if (msg.model) {
      const stamp = document.createElement("span");
      stamp.className = "msg-model-stamp";
      const run = msg.apiRuns?.at(-1);
      stamp.textContent = run?.reportedModel || msg.model;
      if (run) {
        const unknown = isZh() ? "未回显" : "unreported";
        const info = isZh() ? ["请求模型", "回报模型", "请求档位", "发送档位", "确认档位", "Token"]
          : ["Requested model", "Reported model", "Requested effort", "Sent effort", "Confirmed effort", "Tokens"];
        stamp.title = msg.apiRuns.map(row => [row.requestedModel, row.reportedModel, row.requestedEffort,
          row.sentEffort, row.confirmedEffort, row.usage?.total].map((v,i) => info[i] + " · " + (v ?? unknown)).join("\n")
          + (row.error ? "\n" + row.error : "")).join("\n\n");
      }
      actions.append(stamp);
    }
    turn.append(actions);
    return turn;
  }

  const ACTION_ICONS = Object.freeze({
    copy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>',
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"></path></svg>',
    edit: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"></path><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"></path></svg>',
    refresh: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 0 1 15-6.7L21 8"></path><path d="M21 3v5h-5"></path><path d="M21 12a9 9 0 0 1-15 6.7L3 16"></path><path d="M3 21v-5h5"></path></svg>',
    branch: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="6" y1="3" x2="6" y2="15"></line><circle cx="18" cy="6" r="3"></circle><circle cx="6" cy="18" r="3"></circle><path d="M18 9a9 9 0 0 1-9 9"></path></svg>',
  });

  function setMsgActionBtnLabel(btn, label, iconKey = "") {
    const svg = ACTION_ICONS[iconKey] || "";
    btn.innerHTML = svg ? `${svg}<span></span>` : "<span></span>";
    btn.querySelector("span").textContent = label;
  }

  function makeMsgActionBtn(label, onClick, iconKey = "") {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "msg-action-btn";
    setMsgActionBtnLabel(b, label, iconKey);
    b.addEventListener("click", onClick);
    return b;
  }

  function renderTranscript(force = false) {
    if (!state) return;
    const messages = state.messages || [];
    const emptyStage = el("empty-stage");
    const transcriptCol = el("transcript-column");

    if (messages.length === 0) {
      emptyStage.hidden = false;
      transcriptCol.hidden = true;
      transcriptListEl.replaceChildren();
      renderedSessionId = state.selectedId || "";
      renderedMsgKeys = [];
      renderEmptyState();
      syncJumpButton();
      return;
    }

    emptyStage.hidden = true;
    transcriptCol.hidden = false;

    const lastAssistantIdx = messages.findLastIndex((m) => m.role === "assistant");
    const nextKeys = messages.map((m, idx) => JSON.stringify([
      lang,
      m.id,
      m.role,
      m.status,
      m.phase,
      m.html || m.text,
      m.detail,
      m.steps,
      m.computerTask,
      m.memoryFeedback,
      m.reasoningDurationMs,
      idx === lastAssistantIdx,
      editingMessageId === m.id ? editingDraftText : null,
    ]));

    const switched = state.selectedId !== renderedSessionId;
    const shrunk = nextKeys.length < renderedMsgKeys.length;

    if (!force && !switched && !shrunk) {
      let firstDiff = 0;
      while (firstDiff < renderedMsgKeys.length && renderedMsgKeys[firstDiff] === nextKeys[firstDiff]) {
        firstDiff += 1;
      }
      if (firstDiff === nextKeys.length) {
        return;
      }
      // Fast path: only streaming tail updated without active confirmation sheet rebuild
      const tail = messages.at(-1);
      const tailNode = transcriptListEl.lastElementChild;
      if (
        firstDiff === nextKeys.length - 1
        && nextKeys.length === renderedMsgKeys.length
        && tail?.status === "streaming"
        && !tail.computerTask
        && tailNode?.classList.contains("is-streaming")
        && !tail.steps?.some((s) => s.status === "confirming")
      ) {
        const mdEl = tailNode.querySelector(".studio-md");
        if (mdEl) {
          mdEl.innerHTML = tail.html || "";
          localizeCodeCopyLabels(mdEl);
        }
        const existingStatus = tailNode.querySelector(".streaming-status-line");
        const nextStatus = streamingPhaseText(tail.phase, Boolean(tail.html), Boolean(tail.steps?.length));
        if (nextStatus) {
          if (existingStatus) existingStatus.textContent = nextStatus;
          else {
            const line = document.createElement("div");
            line.className = "streaming-status-line";
            line.textContent = nextStatus;
            tailNode.append(line);
          }
        } else {
          existingStatus?.remove();
        }
        renderedMsgKeys = nextKeys;
        if (autoFollow) scheduleScrollToBottom();
        return;
      }

      while (transcriptListEl.children.length > firstDiff) {
        transcriptListEl.lastElementChild.remove();
      }
      for (let i = firstDiff; i < messages.length; i += 1) {
        transcriptListEl.append(buildMessageTurnElement(messages[i], i === lastAssistantIdx));
      }
    } else {
      const frag = document.createDocumentFragment();
      for (let i = 0; i < messages.length; i += 1) {
        frag.append(buildMessageTurnElement(messages[i], i === lastAssistantIdx));
      }
      transcriptListEl.replaceChildren(frag);
    }

    renderedSessionId = state.selectedId || "";
    renderedMsgKeys = nextKeys;
    if (switched) {
      scheduleScrollToBottom({ force: true });
    } else if (autoFollow) {
      scheduleScrollToBottom();
    } else {
      syncJumpButton();
    }
  }

  function renderEmptyState() {
    if (!state) return;
    const isTemp = Boolean(state.session?.temporary);
    el("empty-heading").textContent = isTemp
      ? t("tempUntitled")
      : (state.character?.name || "Character OS");
    el("empty-subtitle").textContent = isTemp ? t("emptyTempSub") : t("emptyRegularSub");

    const grid = el("starter-grid");
    const prompts = [t("starter1"), t("starter2"), t("starter3"), t("starter4")];
    grid.replaceChildren(...prompts.map((promptText) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "starter-btn";
      b.textContent = promptText;
      b.addEventListener("click", () => {
        composerInputEl.value = promptText;
        syncTextareaHeight();
        syncComposerControls();
        void submitComposer();
      });
      return b;
    }));
  }

  // ── Incremental Stream Patch Handler ──────────────────────────────────────

  client.subscribeStream((patch) => {
    if (!state || patch.sessionId !== state.selectedId) return;
    queuedStreamPatch = patch;
    if (streamRaf !== null) return;
    streamRaf = requestAnimationFrame(() => {
      streamRaf = null;
      const p = queuedStreamPatch;
      queuedStreamPatch = null;
      if (!p || !state || p.sessionId !== state.selectedId) return;

      const tailNode = transcriptListEl.lastElementChild;
      if (tailNode && tailNode.classList.contains("is-streaming")) {
        const lastMsg = state.messages?.at(-1);
        if (lastMsg && lastMsg.status === "streaming") {
          lastMsg.html = p.html || "";
          if (typeof p.text === "string") lastMsg.text = p.text;
          lastMsg.phase = p.phase;
        }
        const mdEl = tailNode.querySelector(".studio-md");
        if (mdEl) {
          mdEl.innerHTML = p.html || "";
          localizeCodeCopyLabels(mdEl);
        }
        const existingStatus = tailNode.querySelector(".streaming-status-line");
        const nextStatus = streamingPhaseText(p.phase, Boolean(p.html), false);
        if (nextStatus) {
          if (existingStatus) existingStatus.textContent = nextStatus;
          else {
            const line = document.createElement("div");
            line.className = "streaming-status-line";
            line.textContent = nextStatus;
            tailNode.append(line);
          }
        } else {
          existingStatus?.remove();
        }
        syncComposerStatusFromPhase(p.phase);
        if (autoFollow) scheduleScrollToBottom();
      }
    });
  });

  // ── Topbar, Composer & Theme Synchronization ──────────────────────────────

  function syncComposerStatusFromPhase(phase) {
    const hint = el("composer-status-hint");
    if (!hint) return;
    if (state?.generating && state.generatingSessionId === state.selectedId) {
      hint.textContent = streamingPhaseText(phase || state.generatingPhase, true, false) || t("statusAnswering");
    } else if (state?.toolsAvailable) {
      hint.textContent = t("statusToolsReady");
    } else {
      hint.textContent = "";
    }
  }

  function syncComposerControls() {
    const isThisGenerating = Boolean(state?.generating && state.generatingSessionId === state.selectedId);
    const anyGenerating = Boolean(state?.generating);
    el("btn-stop").hidden = !isThisGenerating;
    el("btn-stop").disabled = pendingAction;
    el("btn-send").hidden = isThisGenerating;
    const hasDraft = Boolean(composerInputEl.value.trim());
    el("btn-send").disabled = pendingAction || anyGenerating || !state || !hasDraft;
    el("composer-form")?.classList.toggle("has-text", hasDraft);

    const isTemp = Boolean(state?.session?.temporary);
    composerInputEl.placeholder = isTemp ? t("composerTempPlaceholder") : t("composerPlaceholder");

    const memChip = el("btn-composer-memory");
    const memLabel = el("lbl-composer-memory");
    if (!state?.memoryAvailable) {
      memChip.disabled = true;
      memChip.className = "composer-chip is-off";
      memLabel.textContent = t("memUnavailable");
    } else if (isTemp) {
      memChip.disabled = true;
      memChip.className = "composer-chip is-temp";
      memLabel.textContent = t("memChipTemp");
    } else if (state?.session?.memoryDisabled) {
      memChip.disabled = false;
      memChip.className = "composer-chip is-off";
      memLabel.textContent = t("memChipOff");
    } else {
      memChip.disabled = false;
      memChip.className = "composer-chip";
      memLabel.textContent = t("memChipOn");
    }

    syncComposerStatusFromPhase(state?.generatingPhase);
  }

  function syncTopbarAndShell() {
    if (!state) return;
    document.documentElement.dataset.theme = state.effectiveDark ? "dark" : "light";
    shellEl.dataset.sidebar = state.sidebarCollapsed ? "collapsed" : "open";
    shellEl.dataset.platform = state.platform || adapter.platform || "darwin";
    shellEl.dataset.fullscreen = state.isFullscreen ? "true" : "false";

    for (const btn of document.querySelectorAll("[data-theme-pref]")) {
      btn.classList.toggle("is-active", btn.getAttribute("data-theme-pref") === state.themePreference);
    }

    el("topbar-char-name").textContent = state.character?.name || "Character OS";
    const configured = Boolean(state.model?.baseUrl && state.model?.model);
    el("topbar-model-name").textContent = configured
      ? (state.model.name || state.model.model)
      : t("connectModelLabel");

    // Honest Reasoning Effort Selector — ONLY displayed if supported by the active model
    const supportedEfforts = Array.isArray(state.model?.supportedEfforts) ? state.model.supportedEfforts : [];
    const effortWrap = el("effort-wrap");
    const effortSelect = el("composer-effort");
    if (configured && supportedEfforts.length > 0) {
      effortWrap.hidden = false;
      const base = state.model.profileEffort || state.model.capabilities?.defaultLevel;
      const opts = [new Option((isZh() ? "默认" : "Default") + (base ? " · " + base : ""), "")];
      effortSelect.setAttribute("aria-label", isZh() ? "当前会话推理档位" : "Conversation reasoning effort");
      effortSelect.title = effortSelect.getAttribute("aria-label");
      effortSelect.disabled = !!state.generating;
      for (const eff of supportedEfforts) {
        opts.push(new Option(t("effortLabel").replace("{v}", eff), eff));
      }
      effortSelect.replaceChildren(...opts);
      effortSelect.value = state.model.sessionEffort || "";
    } else {
      effortWrap.hidden = true;
    }

    // Session Title & Mode Tags
    const sessionTitle = state.session?.title || "";
    el("topbar-session-title").textContent = sessionTitle;
    const isTemp = Boolean(state.session?.temporary);
    const isMemOff = Boolean(!isTemp && state.session?.memoryDisabled);
    el("tag-temp-chat").hidden = !isTemp;
    el("tag-memory-off").hidden = !isMemOff;
    el("btn-temp-chat").classList.toggle("is-active", isTemp);

    // Setup / Keychain Notice
    const needsKey = Boolean(configured && state.model?.keyNeedsReentry);
    const setupBanner = el("setup-banner");
    setupBanner.hidden = configured && !needsKey;
    el("setup-banner-text").textContent = needsKey ? t("keyUnreadable") : t("unconfiguredModel");
    el("btn-setup-configure").textContent = needsKey ? t("reenterKeyBtn") : t("configureModelBtn");

    // Memory Badge Count in Sidebar
    const memCountEl = el("sidebar-memory-count");
    const totalMem = state.memorySummary?.counts?.totalActive;
    if (Number.isFinite(totalMem)) {
      memCountEl.hidden = false;
      memCountEl.textContent = String(totalMem);
    } else {
      memCountEl.hidden = true;
    }
    el("btn-topbar-memory").classList.toggle("is-active", memoryDrawerOpen);
  }

  // ── Main State Subscriber ─────────────────────────────────────────────────

  client.subscribeState((next) => {
    const prevSelectedId = state?.selectedId;
    if (prevSelectedId && next.selectedId !== prevSelectedId) {
      draftsBySession.set(prevSelectedId, composerInputEl.value);
      composerInputEl.value = draftsBySession.get(next.selectedId) || "";
      editingMessageId = null;
      editingDraftText = "";
      actionError = "";
      resetImeState();
      syncTextareaHeight();
    }
    state = next;
    if (typeof state.lang === "string" && state.lang) {
      lang = state.lang;
    }
    applyStaticLocale();
    syncTopbarAndShell();
    renderSidebar();
    renderTranscript();
    renderGlobalError();
    syncComposerControls();
    if (memoryDrawerOpen) {
      renderMemoryOverview();
      if (memoryTab === "session") renderSessionMemoriesTab();
    }
  });

  // ── Composer Input & Chinese IME Safe Submission ──────────────────────────

  function syncTextareaHeight() {
    composerInputEl.style.height = "auto";
    composerInputEl.style.height = `${Math.min(220, Math.max(26, composerInputEl.scrollHeight))}px`;
  }

  async function submitComposer() {
    const text = composerInputEl.value.trim();
    if (!text || pendingAction || state?.generating) return;
    const sessionId = state?.selectedId;
    const prevValue = composerInputEl.value;
    composerInputEl.value = "";
    if (sessionId) draftsBySession.delete(sessionId);
    syncTextareaHeight();
    autoFollow = true;
    const res = await runAction(() => client.sendMessage(text, { sessionId }));
    if (!res) {
      if (sessionId !== state?.selectedId) draftsBySession.set(sessionId, prevValue);
      else composerInputEl.value = prevValue;
      syncTextareaHeight();
      syncComposerControls();
    } else {
      scheduleScrollToBottom({ force: true });
    }
    composerInputEl.focus({ preventScroll: true });
  }

  composerInputEl.addEventListener("compositionstart", () => {
    imeComposing = true;
    imeSawKey229Commit = false;
    lastUnkeyedCompositionEndAt = 0;
  });
  composerInputEl.addEventListener("compositionend", () => {
    imeComposing = false;
    // Chromium/Electron dispatches keydown(keyCode=229, isComposing=true) BEFORE
    // compositionend with no trailing Enter keydown; only arm a tiny same-tick guard
    // when compositionend arrived without a preceding 229 commit key (WebKit compat).
    lastUnkeyedCompositionEndAt = imeSawKey229Commit ? 0 : Date.now();
    imeSawKey229Commit = false;
    syncTextareaHeight();
    syncComposerControls();
  });
  composerInputEl.addEventListener("compositioncancel", () => {
    resetImeState();
  });
  composerInputEl.addEventListener("blur", () => {
    resetImeState();
  });
  composerInputEl.addEventListener("input", (e) => {
    if (imeComposing && e.isComposing === false) {
      resetImeState();
    }
    if (actionError) showGlobalError("");
    syncTextareaHeight();
    syncComposerControls();
  });
  composerInputEl.addEventListener("keydown", (e) => {
    if ((imeComposing || e.isComposing) && e.keyCode === 229) {
      if (
        e.key === "Enter"
        || e.code === "Enter"
        || e.code === "NumpadEnter"
        || e.key === " "
        || e.code === "Space"
        || /^Digit[1-9]$/.test(e.code || "")
      ) {
        imeSawKey229Commit = true;
      }
    }
    const isEnterKey = e.key === "Enter" || e.code === "Enter" || e.code === "NumpadEnter";
    if (isEnterKey && !e.shiftKey && !e.altKey) {
      // Strictly guard Chinese / Japanese / Korean IME composition & candidate commit,
      // without swallowing the real post-commit Enter press in Chromium/Electron!
      if (
        e.isComposing
        || imeComposing
        || e.keyCode === 229
        || (lastUnkeyedCompositionEndAt > 0 && Date.now() - lastUnkeyedCompositionEndAt < WEBKIT_SAME_TICK_COMMIT_MS)
      ) {
        return;
      }
      e.preventDefault();
      void submitComposer();
    }
  });

  el("composer-form").addEventListener("click", (e) => {
    const target = e.target instanceof Element ? e.target : null;
    if (!target || target === composerInputEl) return;
    if (target.closest("button, input, textarea, select, a, label")) return;
    composerInputEl.focus({ preventScroll: true });
  });

  el("composer-form").addEventListener("submit", (e) => {
    e.preventDefault();
    void submitComposer();
  });

  el("btn-stop").addEventListener("click", () => {
    void runAction(() => client.stopGeneration(state?.selectedId || undefined));
  });

  el("btn-composer-memory").addEventListener("click", () => {
    if (!state || state.session?.temporary) return;
    const nextEnabled = Boolean(state.session?.memoryDisabled);
    void runAction(() => client.setSessionMemory(nextEnabled, state.selectedId));
  });

  // ── Delegated Transcript Clicks (Copy Code & Safe External Links) ─────────

  transcriptListEl.addEventListener("click", async (e) => {
    const target = e.target instanceof Element ? e.target : null;
    if (!target) return;

    const copyBtn = target.closest("[data-copy-code='1']");
    if (copyBtn) {
      const codeEl = copyBtn.closest(".md-codeblock")?.querySelector("pre > code");
      if (codeEl) {
        await client.copyText(codeEl.textContent || "");
        copyBtn.textContent = t("copiedBtn");
        copyBtn.classList.add("is-copied");
        setTimeout(() => {
          copyBtn.classList.remove("is-copied");
          copyBtn.textContent = t("copyBtn");
        }, 1600);
      }
      return;
    }

    const link = target.closest("a[href]");
    if (link) {
      e.preventDefault();
      void client.openExternalLink(link.href);
    }
  });

  // ── Popovers (Model Picker, Session Menu, Row Context Menu) ───────────────

  function closeAllPopovers() {
    el("model-popover").hidden = true;
    el("session-popover").hidden = true;
    el("row-context-popover").hidden = true;
    el("btn-model-trigger").setAttribute("aria-expanded", "false");
    el("btn-session-menu").setAttribute("aria-expanded", "false");
    rowMenuConfirmDeleteId = null;
  }

  function positionPopover(popEl, anchorRect, alignRight = false) {
    const pad = 8;
    popEl.style.top = `${Math.min(window.innerHeight - 260, Math.max(pad, anchorRect.bottom + 6))}px`;
    if (alignRight) {
      popEl.style.left = "auto";
      popEl.style.right = `${Math.max(pad, window.innerWidth - anchorRect.right)}px`;
    } else {
      popEl.style.right = "auto";
      popEl.style.left = `${Math.min(window.innerWidth - 240, Math.max(pad, anchorRect.left))}px`;
    }
  }

  function openModelPopover() {
    if (!state) return;
    const pop = el("model-popover");
    const wasOpen = !pop.hidden;
    closeAllPopovers();
    if (wasOpen) return;

    const frag = document.createDocumentFragment();
    const hdr = document.createElement("div");
    hdr.className = "pop-section-label";
    hdr.textContent = t("modelMenuHeader");
    frag.append(hdr);

    const targetSessionId = state.selectedId;
    for (const m of state.models || []) {
      const item = document.createElement("button");
      item.type = "button";
      item.className = "pop-item";
      const left = document.createElement("span");
      left.textContent = m.name || m.model;
      const right = document.createElement("span");
      right.className = "pop-item-sub";
      const marks = [];
      if (m.id === state.defaultModelId) marks.push(t("modelDefaultTag"));
      if (m.id === state.model?.id) marks.push("✓");
      right.textContent = marks.join(" · ");
      item.append(left, right);
      item.addEventListener("click", async () => {
        closeAllPopovers();
        await runAction(() => client.selectModel(m.id, targetSessionId));
      });
      frag.append(item);
    }

    const sep = document.createElement("div");
    sep.className = "pop-sep";
    frag.append(sep);

    const addBtn = document.createElement("button");
    addBtn.type = "button";
    addBtn.className = "pop-item";
    addBtn.textContent = t("modelAddNew");
    addBtn.addEventListener("click", () => {
      closeAllPopovers();
      openModelModal("");
    });

    const manageBtn = document.createElement("button");
    manageBtn.type = "button";
    manageBtn.className = "pop-item";
    manageBtn.textContent = t("modelManage");
    manageBtn.addEventListener("click", () => {
      closeAllPopovers();
      openModelModal(state.model?.id || "");
    });

    const idBtn = document.createElement("button");
    idBtn.type = "button";
    idBtn.className = "pop-item";
    idBtn.textContent = t("modelIdentity");
    idBtn.addEventListener("click", () => {
      closeAllPopovers();
      void client.openSettings({ tab: "character" });
    });

    frag.append(addBtn, manageBtn, idBtn);
    pop.replaceChildren(frag);
    const anchor = el("btn-model-trigger").getBoundingClientRect();
    positionPopover(pop, anchor, false);
    pop.style.top = "auto";
    pop.style.bottom = (window.innerHeight - anchor.top + 6) + "px";
    pop.style.maxHeight = Math.max(80, anchor.top - 16) + "px";
    pop.hidden = false;
    el("btn-model-trigger").setAttribute("aria-expanded", "true");
  }

  function openSessionPopover() {
    if (!state) return;
    const pop = el("session-popover");
    const wasOpen = !pop.hidden;
    closeAllPopovers();
    if (wasOpen) return;

    const sess = state.session;
    const frag = document.createDocumentFragment();
    const makeItem = (label, fn, danger = false, disabled = false) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "pop-item" + (danger ? " is-danger" : "");
      b.disabled = disabled;
      b.textContent = label;
      b.addEventListener("click", () => {
        closeAllPopovers();
        fn();
      });
      return b;
    };

    frag.append(
      makeItem(t("menuNewChat"), () => void startNewChat(false)),
      makeItem(t("menuTempChat"), () => void startNewChat(true)),
    );

    if (sess && state.messages?.length > 0) {
      const sep1 = document.createElement("div");
      sep1.className = "pop-sep";
      frag.append(
        sep1,
        makeItem(t("menuBranchChat"), () => void runAction(() => client.branchSession(sess.id, null))),
        makeItem(t("menuCopyThread"), () => {
          const mdText = (state.messages || [])
            .filter((m) => m.text)
            .map((m) => `### ${m.role === "user" ? "User" : (state.character?.name || "Assistant")}\n\n${m.text}`)
            .join("\n\n---\n\n");
          void client.copyText(mdText);
        }),
      );
    }

    if (sess && !sess.temporary) {
      const sep2 = document.createElement("div");
      sep2.className = "pop-sep";
      let confirmingTopDelete = false;
      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "pop-item is-danger";
      delBtn.disabled = Boolean(sess.isGenerating);
      delBtn.textContent = t("menuDelete");
      delBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        if (!confirmingTopDelete) {
          confirmingTopDelete = true;
          delBtn.textContent = t("menuConfirmDelete");
          return;
        }
        closeAllPopovers();
        void runAction(() => client.deleteSession(sess.id));
      });
      frag.append(
        sep2,
        makeItem(t("menuRename"), () => beginTopbarTitleEdit()),
        makeItem(sess.pinned ? t("menuUnpin") : t("menuPin"), () => void runAction(() => client.pinSession(sess.id, !sess.pinned))),
        makeItem(sess.archived ? t("menuUnarchive") : t("menuArchive"), () => void runAction(() => client.archiveSession(sess.id, !sess.archived)), false, sess.isGenerating),
        delBtn,
      );
    }

    pop.replaceChildren(frag);
    positionPopover(pop, el("btn-session-menu").getBoundingClientRect(), true);
    pop.hidden = false;
    el("btn-session-menu").setAttribute("aria-expanded", "true");
  }

  function openRowContextMenu(session, anchorRect) {
    const pop = el("row-context-popover");
    closeAllPopovers();

    const buildMenu = () => {
      const frag = document.createDocumentFragment();
      const addItem = (label, fn, danger = false, disabled = false) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "pop-item" + (danger ? " is-danger" : "");
        b.disabled = disabled;
        b.textContent = label;
        b.addEventListener("click", fn);
        frag.append(b);
      };

      addItem(t("menuRename"), () => {
        closeAllPopovers();
        renamingSessionId = session.id;
        renderSidebar(true);
      });

      if (!session.temporary) {
        addItem(session.pinned ? t("menuUnpin") : t("menuPin"), () => {
          closeAllPopovers();
          void runAction(() => client.pinSession(session.id, !session.pinned));
        });
      }

      if (session.messageCount > 0) {
        addItem(t("menuBranchChat"), () => {
          closeAllPopovers();
          void runAction(() => client.branchSession(session.id, null));
        });
      }

      if (!session.temporary) {
        addItem(session.archived ? t("menuUnarchive") : t("menuArchive"), () => {
          closeAllPopovers();
          void runAction(() => client.archiveSession(session.id, !session.archived));
        }, false, session.isGenerating);
      }

      const sep = document.createElement("div");
      sep.className = "pop-sep";
      frag.append(sep);

      const isConfirming = rowMenuConfirmDeleteId === session.id;
      addItem(
        isConfirming ? t("menuConfirmDelete") : t("menuDelete"),
        (e) => {
          e.stopPropagation();
          if (!isConfirming) {
            rowMenuConfirmDeleteId = session.id;
            buildMenu();
            return;
          }
          closeAllPopovers();
          void runAction(() => client.deleteSession(session.id));
        },
        true,
        session.isGenerating,
      );

      pop.replaceChildren(frag);
    };

    buildMenu();
    positionPopover(pop, anchorRect, false);
    pop.hidden = false;
  }

  // ── Topbar & Sidebar Controls Wiring ──────────────────────────────────────

  async function startNewChat(temporary = false) {
    closeAllPopovers();
    autoFollow = true;
    editingMessageId = null;
    if (temporary) {
      await runAction(() => client.startTemporaryChat());
    } else {
      await runAction(() => client.createSession({ temporary: false }));
    }
    composerInputEl.focus({ preventScroll: true });
  }

  function toggleSidebar() {
    if (!state) return;
    void client.setUiPrefs({ sidebarCollapsed: !state.sidebarCollapsed });
  }

  el("btn-new-chat").addEventListener("click", () => void startNewChat(false));
  el("btn-topbar-new").addEventListener("click", () => void startNewChat(false));
  el("btn-temp-chat").addEventListener("click", () => {
    const isEmptyTemp = Boolean(state?.session?.temporary && !(state?.messages?.length));
    void startNewChat(!isEmptyTemp);
  });
  el("btn-collapse-sidebar").addEventListener("click", toggleSidebar);
  el("btn-expand-sidebar").addEventListener("click", toggleSidebar);
  el("sidebar-scrim").addEventListener("click", () => void client.setUiPrefs({ sidebarCollapsed: true }));

  let sidebarSearchTimer = null;
  el("sidebar-search").addEventListener("input", (e) => {
    const val = e.target.value || "";
    clearTimeout(sidebarSearchTimer);
    sidebarSearchTimer = setTimeout(() => {
      void client.searchSessions(val);
    }, 140);
  });

  el("btn-sidebar-memory").addEventListener("click", () => toggleMemoryDrawer(true, "all"));
  el("btn-topbar-memory").addEventListener("click", () => toggleMemoryDrawer(!memoryDrawerOpen));
  el("btn-sidebar-architecture").addEventListener("click", () => void client.openArchitecture());
  el("btn-sidebar-workspace").addEventListener("click", () => void client.openWorkspace());
  el("btn-sidebar-settings").addEventListener("click", () => void client.openSettings());

  el("theme-seg").addEventListener("click", (e) => {
    const btn = e.target instanceof Element ? e.target.closest("[data-theme-pref]") : null;
    if (!btn) return;
    const pref = btn.getAttribute("data-theme-pref");
    if (pref) void client.setUiPrefs({ themePreference: pref });
  });

  el("btn-model-trigger").addEventListener("click", (e) => {
    e.stopPropagation();
    openModelPopover();
  });
  el("btn-session-menu").addEventListener("click", (e) => {
    e.stopPropagation();
    openSessionPopover();
  });

  el("composer-effort").addEventListener("change", (e) => {
    if (!state?.model?.id) return;
    const select = e.target;
    select.disabled = true;
    void runAction(() => client.setReasoningEffort(state.model.id, select.value, state.selectedId)).finally(() => {
      select.value = state.model?.sessionEffort || "";
      select.disabled = !!state.generating;
    });
  });

  el("btn-setup-configure").addEventListener("click", () => {
    openModelModal(state?.model?.id || "");
  });

  function beginTopbarTitleEdit() {
    if (!state?.session || state.session.temporary) return;
    const btn = el("btn-session-title");
    const input = el("topbar-title-input");
    btn.hidden = true;
    input.hidden = false;
    input.value = state.session.title || "";
    input.focus();
    input.select();

    let done = false;
    let composing = false;
    const onCompStart = () => { composing = true; };
    const onCompEnd = () => { composing = false; };
    const finish = async (save) => {
      if (done) return;
      done = true;
      input.removeEventListener("compositionstart", onCompStart);
      input.removeEventListener("compositionend", onCompEnd);
      input.removeEventListener("keydown", onKey);
      input.removeEventListener("blur", onBlur);
      const nextTitle = input.value.trim();
      input.hidden = true;
      btn.hidden = false;
      if (save && nextTitle && nextTitle !== state.session?.title) {
        await runAction(() => client.renameSession(state.session.id, nextTitle));
      }
    };
    const onKey = (e) => {
      if (e.isComposing || composing || e.keyCode === 229) return;
      if (e.key === "Enter") { e.preventDefault(); void finish(true); }
      else if (e.key === "Escape") { e.preventDefault(); void finish(false); }
    };
    const onBlur = () => void finish(true);
    input.addEventListener("compositionstart", onCompStart);
    input.addEventListener("compositionend", onCompEnd);
    input.addEventListener("keydown", onKey);
    input.addEventListener("blur", onBlur);
  }
  el("btn-session-title").addEventListener("click", beginTopbarTitleEdit);

  // ── Memory Inspector Drawer ───────────────────────────────────────────────

  function toggleMemoryDrawer(nextOpen, tab = null) {
    memoryDrawerOpen = Boolean(nextOpen);
    if (tab) memoryTab = tab;
    el("memory-drawer").hidden = !memoryDrawerOpen;
    el("btn-topbar-memory").classList.toggle("is-active", memoryDrawerOpen);
    if (memoryDrawerOpen) {
      syncMemoryTabs();
      renderMemoryOverview();
      if (memoryTab === "session") renderSessionMemoriesTab();
      else void refreshAllMemories();
    }
  }

  function openMemoryDrawerToItem(memId) {
    memHighlightId = memId || null;
    memLayerFilter = "all";
    memSearchQuery = "";
    el("mem-search-input").value = "";
    toggleMemoryDrawer(true, "all");
  }

  function syncMemoryTabs() {
    el("tab-mem-session").classList.toggle("is-active", memoryTab === "session");
    el("tab-mem-all").classList.toggle("is-active", memoryTab === "all");
    el("drawer-session-pane").hidden = memoryTab !== "session";
    el("drawer-all-pane").hidden = memoryTab !== "all";
  }

  function renderMemoryOverview() {
    const box = el("drawer-overview");
    if (!box || !state) return;
    el("drawer-char-sub").textContent = state.character?.name || "";

    const counts = state.memorySummary?.counts || {};
    const persona = state.character?.persona || "";
    box.replaceChildren();
    if (persona) {
      const p = document.createElement("p");
      p.className = "overview-persona";
      p.textContent = persona;
      box.append(p);
    }
    const stats = document.createElement("div");
    stats.className = "overview-stats";
    const pairs = [
      ["drawerStatTotal", counts.totalActive || 0],
      ["drawerStatDeep", counts.deep || 0],
      ["drawerStatShallow", counts.shallow || 0],
      ["drawerStatPinned", counts.pinned || 0],
      ["drawerStatLocal", counts.localOnly || 0],
    ];
    for (const [k, val] of pairs) {
      const span = document.createElement("span");
      span.textContent = t(k).replace("{n}", String(val));
      stats.append(span);
    }
    box.append(stats);
  }

  function renderSessionMemoriesTab() {
    const listEl = el("drawer-session-list");
    if (!listEl || !state) return;

    if (state.session?.temporary) {
      const p = document.createElement("p");
      p.className = "sidebar-empty";
      p.textContent = t("drawerSessionTemp");
      listEl.replaceChildren(p);
      return;
    }

    const byId = new Map();
    for (const m of state.sessionMemories || []) {
      if (m && m.id) byId.set(m.id, { ...m, _role: t("memRoleSession") });
    }
    for (const msg of state.messages || []) {
      const fb = msg.memoryFeedback;
      if (!fb) continue;
      for (const m of fb.usedItems || []) {
        byId.set(m.id, { ...m, _role: t("memRoleUsed") });
      }
      for (const m of fb.writtenItems || []) {
        byId.set(m.id, { ...m, _role: t("memRoleWritten") });
      }
      for (const m of fb.autoExtractedItems || []) {
        byId.set(m.id, { ...m, _role: t("memRoleAuto") });
      }
    }

    if (byId.size === 0) {
      const wrap = document.createElement("div");
      wrap.className = "sidebar-empty";
      const p = document.createElement("p");
      p.style.margin = "0 0 10px";
      p.textContent = state.session?.memoryDisabled ? t("drawerSessionOff") : t("drawerSessionEmpty");
      wrap.append(p);
      const totalActive = state.memorySummary?.counts?.totalActive || 0;
      if (totalActive > 0) {
        const viewAllBtn = document.createElement("button");
        viewAllBtn.type = "button";
        viewAllBtn.className = "quiet-btn is-accent";
        viewAllBtn.textContent = t("drawerViewAllBtn").replace("{n}", String(totalActive));
        viewAllBtn.addEventListener("click", () => {
          memoryTab = "all";
          syncMemoryTabs();
          void refreshAllMemories();
        });
        wrap.append(viewAllBtn);
      }
      listEl.replaceChildren(wrap);
      return;
    }

    const cards = Array.from(byId.values()).map((item) => {
      const card = document.createElement("article");
      card.className = "mem-card";
      const text = document.createElement("p");
      text.className = "mem-card-text";
      text.textContent = item.content;
      const foot = document.createElement("div");
      foot.className = "mem-card-foot";
      const tags = document.createElement("div");
      tags.className = "mem-tags";
      const roleB = document.createElement("span");
      roleB.className = "mem-badge is-pinned";
      roleB.textContent = item._role;
      const layerB = document.createElement("span");
      layerB.className = "mem-badge";
      layerB.textContent = item.layer === "deep" ? t("memLayerDeep") : t("memLayerShallow");
      tags.append(roleB, layerB);
      if (item.localOnly) {
        const lb = document.createElement("span");
        lb.className = "mem-badge is-local";
        lb.textContent = t("memLocalOnly");
        tags.append(lb);
      }
      const manageBtn = document.createElement("button");
      manageBtn.type = "button";
      manageBtn.className = "quiet-btn";
      manageBtn.textContent = t("editBtn");
      manageBtn.addEventListener("click", () => openMemoryDrawerToItem(item.id));
      foot.append(tags, manageBtn);
      card.append(text, foot);
      return card;
    });
    listEl.replaceChildren(...cards);
  }

  async function refreshAllMemories() {
    if (!memoryDrawerOpen || memoryTab !== "all") return;
    const res = memSearchQuery.trim()
      ? await client.searchMemories({ query: memSearchQuery.trim(), layer: memLayerFilter, limit: 40 })
      : await client.listMemories({ layer: memLayerFilter, status: "active", limit: 60, offset: 0 });

    const data = res?.data;
    if (data?.status === "ok" && Array.isArray(data.items)) {
      memAllItems = data.items;
    }
    renderAllMemoriesList();
  }

  function renderAllMemoriesList() {
    const statusEl = el("mem-drawer-status");
    statusEl.hidden = !memStatusText;
    statusEl.textContent = memStatusText;

    for (const pill of el("mem-layer-pills").querySelectorAll("[data-layer]")) {
      pill.classList.toggle("is-active", pill.getAttribute("data-layer") === memLayerFilter);
    }

    const listEl = el("drawer-all-list");
    if (!memAllItems.length) {
      const empty = document.createElement("p");
      empty.className = "sidebar-empty";
      empty.textContent = t("drawerAllEmpty");
      listEl.replaceChildren(empty);
      return;
    }

    const cards = memAllItems.map((item) => {
      const card = document.createElement("article");
      card.className = "mem-card" + (memHighlightId === item.id ? " is-highlighted" : "");
      card.dataset.memId = item.id;

      if (memEditingId === item.id) {
        const form = document.createElement("form");
        form.style.display = "flex";
        form.style.flexDirection = "column";
        form.style.gap = "6px";
        const ta = document.createElement("textarea");
        ta.className = "compact-textarea";
        ta.rows = 3;
        ta.maxLength = 600;
        ta.value = item.content;

        const bar = document.createElement("div");
        bar.className = "mem-add-foot";
        const sel = document.createElement("select");
        sel.className = "compact-select";
        sel.add(new Option(t("memLayerDeep"), "deep"));
        sel.add(new Option(t("memLayerShallow"), "shallow"));
        sel.value = item.layer === "shallow" ? "shallow" : "deep";

        const chkWrap = document.createElement("label");
        chkWrap.className = "inline-check";
        const chk = document.createElement("input");
        chk.type = "checkbox";
        chk.checked = item.allowRemote === false;
        const chkLbl = document.createElement("span");
        chkLbl.textContent = t("memLocalOnly");
        chkWrap.append(chk, chkLbl);

        const sp = document.createElement("div");
        sp.className = "spacer";
        const cancelB = document.createElement("button");
        cancelB.type = "button";
        cancelB.className = "quiet-btn";
        cancelB.textContent = t("cancelBtn");
        cancelB.addEventListener("click", () => {
          memEditingId = null;
          renderAllMemoriesList();
        });
        const saveB = document.createElement("button");
        saveB.type = "submit";
        saveB.className = "primary-btn";
        saveB.textContent = t("memSave");
        bar.append(sel, chkWrap, sp, cancelB, saveB);
        form.append(ta, bar);

        form.addEventListener("submit", async (e) => {
          e.preventDefault();
          const content = ta.value.trim();
          if (!content) return;
          const upd = await client.updateMemory({
            id: item.id,
            content,
            layer: sel.value,
            allowRemote: !chk.checked,
          });
          if (upd?.data?.status === "ok") {
            memEditingId = null;
            await refreshAllMemories();
          } else {
            memStatusText = upd?.data?.error || upd?.error || "";
            renderAllMemoriesList();
          }
        });
        card.append(form);
        return card;
      }

      const p = document.createElement("p");
      p.className = "mem-card-text";
      p.textContent = item.content;

      const foot = document.createElement("div");
      foot.className = "mem-card-foot";
      const tags = document.createElement("div");
      tags.className = "mem-tags";

      const layerB = document.createElement("span");
      layerB.className = "mem-badge";
      layerB.textContent = item.layer === "deep" ? t("memLayerDeep") : t("memLayerShallow");
      tags.append(layerB);

      if (item.pinned) {
        const pinB = document.createElement("span");
        pinB.className = "mem-badge is-pinned";
        pinB.textContent = t("memPinned");
        tags.append(pinB);
      }
      if (item.allowRemote === false) {
        const locB = document.createElement("span");
        locB.className = "mem-badge is-local";
        locB.textContent = t("memLocalOnly");
        tags.append(locB);
      }
      const srcSpan = document.createElement("span");
      srcSpan.textContent = [
        t(`source_${item.sourceType}`) || item.sourceType,
        formatShortTime(item.updatedAt),
      ].filter(Boolean).join(" · ");
      tags.append(srcSpan);

      const btns = document.createElement("div");
      btns.className = "mem-card-btns";

      const editB = document.createElement("button");
      editB.type = "button";
      editB.className = "quiet-btn";
      editB.textContent = t("editBtn");
      editB.addEventListener("click", () => {
        memEditingId = item.id;
        memConfirmDeleteId = null;
        renderAllMemoriesList();
      });

      const pinBtn = document.createElement("button");
      pinBtn.type = "button";
      pinBtn.className = "quiet-btn";
      pinBtn.textContent = item.pinned ? t("memUnpin") : t("memPin");
      pinBtn.addEventListener("click", async () => {
        await client.updateMemory({ id: item.id, pinned: !item.pinned });
        await refreshAllMemories();
      });

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      const confirming = memConfirmDeleteId === item.id;
      delBtn.className = "quiet-btn" + (confirming ? " is-danger" : "");
      delBtn.textContent = confirming ? t("menuConfirmDelete") : t("menuDelete");
      delBtn.addEventListener("click", async () => {
        if (!confirming) {
          memConfirmDeleteId = item.id;
          renderAllMemoriesList();
          return;
        }
        memConfirmDeleteId = null;
        await client.deleteMemory(item.id);
        await refreshAllMemories();
      });

      btns.append(editB, pinBtn, delBtn);
      foot.append(tags, btns);
      card.append(p, foot);
      return card;
    });

    listEl.replaceChildren(...cards);
    if (memHighlightId) {
      const targetEl = listEl.querySelector(`[data-mem-id="${CSS.escape(memHighlightId)}"]`);
      targetEl?.scrollIntoView({ block: "nearest" });
      memHighlightId = null;
    }
  }

  el("btn-close-drawer").addEventListener("click", () => toggleMemoryDrawer(false));
  el("btn-drawer-open-ws").addEventListener("click", () => void client.openWorkspace({ view: "memory" }));
  el("tab-mem-session").addEventListener("click", () => {
    memoryTab = "session";
    syncMemoryTabs();
    renderSessionMemoriesTab();
  });
  el("tab-mem-all").addEventListener("click", () => {
    memoryTab = "all";
    syncMemoryTabs();
    void refreshAllMemories();
  });

  el("mem-search-input").addEventListener("input", (e) => {
    memSearchQuery = e.target.value || "";
    clearTimeout(memSearchTimer);
    memSearchTimer = setTimeout(() => void refreshAllMemories(), 150);
  });

  el("mem-layer-pills").addEventListener("click", (e) => {
    const btn = e.target instanceof Element ? e.target.closest("[data-layer]") : null;
    if (!btn) return;
    memLayerFilter = btn.getAttribute("data-layer") || "all";
    memStatusText = "";
    void refreshAllMemories();
  });

  el("btn-mem-add-toggle").addEventListener("click", () => {
    const form = el("mem-add-form");
    form.hidden = !form.hidden;
    if (!form.hidden) el("mem-add-content").focus();
  });
  el("btn-mem-add-cancel").addEventListener("click", () => {
    el("mem-add-form").hidden = true;
  });
  el("mem-add-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const content = el("mem-add-content").value.trim();
    if (!content) return;
    const res = await client.createMemory({
      content,
      layer: el("mem-add-layer").value,
      allowRemote: !el("mem-add-local").checked,
    });
    if (res?.data?.status === "ok") {
      el("mem-add-content").value = "";
      el("mem-add-local").checked = false;
      el("mem-add-form").hidden = true;
      memStatusText = "";
      await refreshAllMemories();
    } else {
      memStatusText = res?.data?.error || res?.error || "";
      renderAllMemoriesList();
    }
  });

  el("btn-mem-consolidate").addEventListener("click", async () => {
    memStatusText = t("memConsolidating");
    renderAllMemoriesList();
    const res = await client.consolidateMemories();
    if (res?.data?.status === "ok") {
      memStatusText = t("memConsolidatedDone")
        .replace("{p}", String(res.data.promotedCount || 0))
        .replace("{m}", String(res.data.mergedCount || 0))
        .replace("{a}", String(res.data.archivedCount || 0));
      await refreshAllMemories();
    } else {
      memStatusText = res?.data?.error || res?.error || "";
      renderAllMemoriesList();
    }
  });

  // ── Shared Model Configuration Modal ──────────────────────────────────────

  function showModalFeedback({ status = "", error = "" } = {}) {
    const st = el("modal-status");
    const er = el("modal-error");
    st.hidden = !status;
    st.textContent = status;
    er.hidden = !error;
    er.textContent = error;
  }

  // A manual mapping belongs to one exact endpoint and model. Only the
  // main process interprets provider metadata and validates the wire format.
  let previewGeneration = 0;
  const featureLabels = { tools: ["工具", "Tools"], structuredOutput: ["JSON 输出", "JSON output"], streaming: ["流式", "Streaming"] };
  function resetOverrides(value) {
    const mapping = el("custom-mapping");
    mapping.options[0].textContent = isZh() ? "自动识别" : "Automatic";
    mapping.value = value?.mapping || "";
    el("lbl-capabilities").textContent = isZh() ? "自定义接口能力" : "Custom endpoint capabilities";
    mapping.setAttribute("aria-label", el("lbl-capabilities").textContent);
    el("custom-capabilities").open = !!value;
    el("custom-levels").replaceChildren(...["none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"].map(level => {
      const label = document.createElement("label");
      const field = document.createElement("input");
      field.type = "checkbox";
      field.value = level;
      field.checked = value?.levels.includes(level) || false;
      label.append(field, level);
      return label;
    }));
    el("custom-features").replaceChildren(...Object.entries(featureLabels).map(([key, labels]) => {
      const label = document.createElement("label");
      label.className = "field-label";
      const menu = document.createElement("select");
      menu.className = "compact-field";
      menu.dataset.key = key;
      menu.replaceChildren(new Option(isZh() ? "未知" : "Unknown", ""), new Option(isZh() ? "支持" : "Yes", "true"),
        new Option(isZh() ? "不支持" : "No", "false"));
      menu.value = String(value?.[key] ?? "");
      label.append(labels[isZh() ? 0 : 1], menu);
      return label;
    }));
  }

  function readOverrides() {
    const mapping = el("custom-mapping").value;
    if (!mapping) return null;
    const levels = Array.from(el("custom-levels").querySelectorAll("input:checked"), input => input.value);
    const settings = { mapping, levels };
    for (const menu of el("custom-features").querySelectorAll("select")) {
      if (menu.value) settings[menu.dataset.key] = menu.value === "true";
    }
    return settings;
  }

  async function updateModelFields(preferred = el("modal-effort").value) {
    const revision = ++previewGeneration;
    const mapping = el("custom-mapping").value;
    el("custom-levels").hidden = el("custom-features").hidden = !mapping;
    for (const input of el("custom-levels").querySelectorAll("input")) {
      input.parentElement.hidden = mapping === "deepseek" && !["none", "low", "high", "max"].includes(input.value);
      if (input.parentElement.hidden) input.checked = false;
    }
    const select = el("modal-effort");
    select.disabled = true;
    const res = await client.previewModel({ id: modalProfileId, baseUrl: el("modal-base-url").value,
      model: el("modal-model-id").value, capabilityOverride: readOverrides() });
    if (revision !== previewGeneration) return;
    const cap = res?.data;
    const levels = cap?.levels || [];
    el("custom-capabilities").hidden = cap?.provider !== "compatible";
    select.replaceChildren(new Option(t("modalProviderDefault") + (cap?.defaultLevel ? " · " + cap.defaultLevel : ""), ""),
      ...levels.map(level => new Option(level, level)));
    select.disabled = !levels.length;
    select.value = levels.includes(preferred) ? preferred : "";
    el("modal-image-input").disabled = cap?.vision === false;
    if (cap?.vision === false) el("modal-image-input").checked = false;
  }

  for (const id of ["modal-base-url", "modal-model-id"]) {
    el(id).addEventListener("input", () => { resetOverrides(null); void updateModelFields(""); });
  }
  el("custom-capabilities").addEventListener("change", () => void updateModelFields());

  function populateModalProfile(profileId) {
    const profiles = state?.models || [];
    const select = el("modal-profile-select");
    const opts = profiles.map((p) => {
      const label = `${p.name || p.model}${p.id === state?.defaultModelId ? ` (${t("modelDefaultTag")})` : ""}`;
      return new Option(label, p.id);
    });
    if (!opts.length || profileId === "") {
      opts.push(new Option(t("modalNewProfile"), ""));
    }
    select.replaceChildren(...opts);

    const target = profileId ? profiles.find((p) => p.id === profileId) : null;
    modalProfileId = target?.id || "";
    modalConfirmDelete = false;
    select.value = modalProfileId;

    el("modal-profile-name").value = target?.name || "";
    el("modal-base-url").value = target?.baseUrl || "";
    el("modal-model-id").value = target?.model || "";
    resetOverrides(target?.capabilityOverride);
    void updateModelFields(target?.effort || "");
    el("modal-api-key").value = "";
    el("modal-api-key").placeholder = target?.hasKey ? t("modalKeySavedPlaceholder") : t("modalKeyEmptyPlaceholder");
    el("modal-key-hint").textContent = target?.hasKey ? t("modalKeySavedHint") : t("modalKeyHint");
    el("modal-clear-key").checked = false;
    el("modal-clear-key-wrap").hidden = !target?.hasKey;
    el("modal-image-input").checked = target?.imageInput === true;
    el("modal-sys-prompt").value = target?.systemPrompt || "";
    el("modal-discovered-select").hidden = true;
    el("btn-modal-default-profile").disabled = !modalProfileId || modalProfileId === state?.defaultModelId;
    el("btn-modal-delete-profile").disabled = !modalProfileId;
    el("btn-modal-delete-profile").textContent = t("modalDeleteProfile");
    showModalFeedback();
  }

  function openModelModal(profileId = null) {
    modalOpen = true;
    el("model-modal-backdrop").hidden = false;
    const initialId = profileId !== null ? profileId : (state?.model?.id || "");
    populateModalProfile(initialId);
    el("modal-base-url").focus();
  }

  function closeModelModal() {
    modalOpen = false;
    el("model-modal-backdrop").hidden = true;
    composerInputEl.focus({ preventScroll: true });
  }

  function readModalFormInput() {
    return {
      id: modalProfileId,
      name: el("modal-profile-name").value,
      baseUrl: el("modal-base-url").value,
      model: el("modal-model-id").value,
      effort: el("modal-effort").value,
      capabilityOverride: readOverrides(),
      apiKey: el("modal-api-key").value,
      clearKey: el("modal-clear-key").checked,
      systemPrompt: el("modal-sys-prompt").value,
      imageInput: el("modal-image-input").checked,
    };
  }

  el("btn-close-model-modal").addEventListener("click", closeModelModal);
  el("btn-modal-cancel").addEventListener("click", closeModelModal);
  el("modal-modal-backdrop")?.addEventListener("click", (e) => {
    if (e.target === el("model-modal-backdrop")) closeModelModal();
  });
  el("model-modal-backdrop").addEventListener("mousedown", (e) => {
    if (e.target === el("model-modal-backdrop")) closeModelModal();
  });

  el("modal-profile-select").addEventListener("change", (e) => populateModalProfile(e.target.value));
  el("btn-modal-new-profile").addEventListener("click", () => populateModalProfile(""));
  el("btn-modal-default-profile").addEventListener("click", async () => {
    if (!modalProfileId) return;
    const res = await client.setDefaultModel(modalProfileId);
    if (res?.error) showModalFeedback({ error: res.error });
    else populateModalProfile(modalProfileId);
  });
  el("btn-modal-delete-profile").addEventListener("click", async () => {
    if (!modalProfileId) return;
    if (!modalConfirmDelete) {
      modalConfirmDelete = true;
      el("btn-modal-delete-profile").textContent = t("modalConfirmDeleteProfile");
      return;
    }
    const res = await client.deleteModelProfile(modalProfileId);
    if (res?.error) showModalFeedback({ error: res.error });
    else populateModalProfile(state?.model?.id || "");
  });

  el("btn-modal-test").addEventListener("click", async () => {
    showModalFeedback();
    const res = await client.testModelConnection(readModalFormInput());
    if (res?.error) showModalFeedback({ error: res.error });
    else showModalFeedback({ status: t("modalTestOk").replace("{model}", String(res?.data || "")) });
  });

  el("btn-modal-discover").addEventListener("click", async () => {
    showModalFeedback();
    const input = readModalFormInput();
    const res = await client.discoverModels(input);
    if (res?.error) {
      showModalFeedback({ error: res.error });
      return;
    }
    const list = Array.isArray(res?.data) ? res.data : [];
    const sel = el("modal-discovered-select");
    sel.replaceChildren(new Option(t("modalModelId"), ""), ...list.map((m) => new Option(m, m)));
    sel.hidden = false;
    void updateModelFields();
  });

  el("modal-discovered-select").addEventListener("change", (e) => {
    if (e.target.value) {
      el("modal-model-id").value = e.target.value;
      resetOverrides(null);
      void updateModelFields("");
    }
  });

  el("studio-model-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    showModalFeedback();
    const input = readModalFormInput();
    const res = await client.saveModelProfile(input);
    if (res?.error) {
      showModalFeedback({ error: res.error });
      return;
    }
    const savedId = res?.data?.id || input.id || state?.model?.id || "";
    if (savedId) await client.selectModel(savedId, state?.selectedId);
    closeModelModal();
  });

  // ── Global Click & Keyboard Shortcuts ─────────────────────────────────────

  document.addEventListener("mousedown", (e) => {
    const target = e.target instanceof Element ? e.target : null;
    if (!target) return;
    if (!target.closest(".floating-popover, #btn-model-trigger, #btn-session-menu, .session-row-more")) {
      closeAllPopovers();
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.isComposing || imeComposing || e.keyCode === 229) return;
    const mod = adapter.isMac ? e.metaKey : e.ctrlKey;

    if (e.key === "Escape") {
      if (!el("model-popover").hidden || !el("session-popover").hidden || !el("row-context-popover").hidden) {
        e.preventDefault();
        closeAllPopovers();
        return;
      }
      if (modalOpen) {
        e.preventDefault();
        closeModelModal();
        return;
      }
      if (memoryDrawerOpen) {
        e.preventDefault();
        toggleMemoryDrawer(false);
        return;
      }
      return;
    }

    if (mod && e.key.toLowerCase() === "n") {
      e.preventDefault();
      void startNewChat(Boolean(e.shiftKey));
      return;
    }
    if (mod && (e.key === "\\" || e.key.toLowerCase() === "b")) {
      e.preventDefault();
      toggleSidebar();
      return;
    }
    if (mod && e.key.toLowerCase() === "k") {
      e.preventDefault();
      if (state?.sidebarCollapsed) {
        void client.setUiPrefs({ sidebarCollapsed: false });
      }
      requestAnimationFrame(() => el("sidebar-search").focus());
      return;
    }
    if (mod && e.key.toLowerCase() === "m") {
      e.preventDefault();
      toggleMemoryDrawer(!memoryDrawerOpen);
    }
  });

  adapter.onFocusComposer(() => {
    if (!modalOpen) composerInputEl.focus({ preventScroll: true });
  });
  adapter.onOpenMemoryDrawer(() => {
    toggleMemoryDrawer(true, "all");
  });

  if (root.location?.search?.includes("workbench=embedded")) {
    document.documentElement.dataset.workbench = "embedded";
  }
  if (root.characterStudioHost && typeof root.characterStudioHost.onWorkbenchMode === "function") {
    root.characterStudioHost.onWorkbenchMode((payload) => {
      document.documentElement.dataset.workbench = payload && payload.embedded ? "embedded" : "standalone";
    });
  }

  // Boot Studio
  applyStaticLocale();
  void client.init().then(() => {
    if (typeof client.getState()?.workbenchEmbedded === "boolean") {
      document.documentElement.dataset.workbench = client.getState().workbenchEmbedded ? "embedded" : "standalone";
    }
    composerInputEl.focus({ preventScroll: true });
  });
})(globalThis);
