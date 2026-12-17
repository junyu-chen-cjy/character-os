"use strict";

const core = globalThis.ClawdSettingsCore;
const { helpers, ops, state } = core;
const t = helpers.t;

globalThis.ClawdSettingsTabGeneral.init(core);
globalThis.ClawdSettingsTabPet.init(core);
globalThis.ClawdSettingsTabPermissions.init(core);

const { buildLanguageRow } = core.tabs.general;
const { buildSizeSliderRow, buildPetAlwaysOnTopRow } = core.tabs.pet;
const { renderLocalBody: renderPermissions } = core.tabs.permissions;
delete core.tabs.pet;
delete core.tabs.permissions;

const tabs = [
  { id: "general", labelKey: "sidebarGeneral" },
  { id: "models", labelKey: "productModels" },
  { id: "agents", labelKey: "productAgents" },
  { id: "data", labelKey: "productData" },
  { id: "character", labelKey: "productCharacter" },
];
let navigation;
let productVersion = "";
let themes = [];
let agents = [];
let memoryState = null;

const MEMORY_UI_STRINGS = {
  en: {
    identitySection: "Character Identity (L3)",
    identityNote: "Decoupled from LLM model profiles. Switching models keeps this identity and all memories.",
    name: "Character name",
    persona: "Persona description",
    speakingStyle: "Response style",
    userRelationship: "Relationship with user",
    principles: "Long-term behavioral principles (one per line)",
    saveIdentity: "Save identity",
    identitySaved: "Character identity saved.",
    identitySaveFailed: "Failed to save character identity.",
    memorySection: "Memory & Privacy",
    autoExtract: "Automatic memory extraction",
    autoExtractDesc: "Conservatively extract durable preferences, habits, and project progress in the background after chats.",
    consolidation: "Memory consolidation",
    consolidationDesc: "Low-frequency maintenance to archive expired shallow notes, merge duplicates, and promote corroborated memories.",
    contextInjection: "Inject relevant memories in chat",
    contextInjectionDesc: "Retrieve a bounded budget of relevant memories before answering.",
    allowRemote: "Allow non-private memories with remote models",
    allowRemoteDesc: "Memories marked local-only are never sent to remote endpoints. Disable to block all remote memory context.",
    extractionMode: "Extraction mode",
    modeHybrid: "Rules + batched model",
    modeRulesOnly: "Local rules only (no extra API calls)",
    manageMemories: "Memory entries",
    manageMemoriesDesc: "Search, edit, pin, mark local-only, or delete memories in Workspace.",
    openWorkspace: "Open Memory",
    runConsolidation: "Run consolidation",
    runConsolidationDesc: "Archive stale shallow notes, promote corroborated memories, and merge duplicates.",
    consolidateNow: "Consolidate now",
    consolidatedToast: "Consolidated: {p} promoted, {m} merged, {a} archived.",
    exportMemories: "Export local memories",
    exportMemoriesDesc: "Save a versioned JSON bundle with stable character & memory IDs.",
    exportBtn: "Export JSON",
    exportedToast: "Memories exported.",
    settingsSaved: "Memory settings updated.",
    displaySection: "Desktop appearance",
  },
  zh: {
    identitySection: "角色与人格设定 (L3)",
    identityNote: "与当前 LLM 模型配置解耦；切换模型后角色身份和记忆保持不变。",
    name: "角色名称",
    persona: "人格描述",
    speakingStyle: "回答风格",
    userRelationship: "与用户的关系",
    principles: "长期行为原则（每行一条）",
    saveIdentity: "保存角色设定",
    identitySaved: "角色设定已保存。",
    identitySaveFailed: "保存角色设定失败。",
    memorySection: "记忆与隐私",
    autoExtract: "自动记忆提取",
    autoExtractDesc: "对话结束后在后台提取有长期价值的偏好、习惯与项目进展，不阻塞流式输出。",
    consolidation: "记忆巩固整理",
    consolidationDesc: "低频归档过期浅层记忆、合并重复项并升级经过多次验证的浅层记忆。",
    contextInjection: "聊天自动注入相关记忆",
    contextInjectionDesc: "回答前按相关性与 Token 预算检索少量高相关记忆作为参考上下文。",
    allowRemote: "允许向远程模型发送非私有记忆",
    allowRemoteDesc: "标记为「仅本地」的记忆永不发给远程模型；关闭此项将阻止所有记忆上下文发往远程接口。",
    extractionMode: "提取模式",
    modeHybrid: "规则 + 批处理模型",
    modeRulesOnly: "仅本地规则（零额外模型调用）",
    manageMemories: "记忆内容管理",
    manageMemoriesDesc: "在工作台中搜索、编辑、固定、设为仅本地或删除记忆。",
    openWorkspace: "打开记忆页",
    runConsolidation: "立即整理巩固",
    runConsolidationDesc: "手动归档过期浅层记忆、合并重复项并升级已验证记忆。",
    consolidateNow: "立即整理",
    consolidatedToast: "整理完成：升级 {p} 条，合并 {m} 条，归档 {a} 条。",
    exportMemories: "导出本地记忆",
    exportMemoriesDesc: "导出含稳定角色 ID、记忆 ID 与版本号的 JSON 数据包。",
    exportBtn: "导出 JSON",
    exportedToast: "记忆数据包已导出。",
    settingsSaved: "记忆设置已更新。",
    displaySection: "桌面显示",
  },
};

function mt(key) {
  const isZh = String(state.snapshot?.lang || "").startsWith("zh");
  const pack = isZh ? MEMORY_UI_STRINGS.zh : MEMORY_UI_STRINGS.en;
  return pack[key] ?? MEMORY_UI_STRINGS.en[key] ?? key;
}

function pageHeader(parent, titleKey, subtitleKey) {
  const h1 = document.createElement("h1");
  h1.textContent = t(titleKey);
  parent.appendChild(h1);
  if (subtitleKey) {
    const subtitle = document.createElement("p");
    subtitle.className = "subtitle";
    subtitle.textContent = t(subtitleKey);
    parent.appendChild(subtitle);
  }
}

function switchRow(key, labelKey, options = {}) {
  return helpers.buildSwitchRow({ key, labelKey, ...options });
}

function actionRow(labelKey, buttonKey, action, payload, options = {}) {
  const row = helpers.buildSettingRow({
    labelKey,
    ...(options.descriptionKey ? { descriptionKey: options.descriptionKey } : {}),
  });
  const button = helpers.buildButton({
    labelKey: buttonKey,
    tone: options.tone || "neutral",
  });
  helpers.attachActivation(button, () => window.settingsAPI.command(action, payload));
  row.controlElement.appendChild(button);
  return row.element;
}

function buildThemeRow() {
  const row = helpers.buildSettingRow({ labelKey: "sidebarTheme" });
  if (!themes.length) return row.element;
  const selected = themes.find(theme => theme.id === state.snapshot?.theme)?.id || themes.find(theme => theme.active)?.id || "orbit";
  const select = helpers.buildSettingsSelect({
    value: selected,
    options: themes.map(theme => ({ value: theme.id, label: theme.name || theme.id })),
    ariaLabel: t("sidebarTheme"),
    onChange: async (themeId) => {
      const result = await window.settingsAPI.command("setThemeSelection", { themeId });
      if (result?.status === "ok") return true;
      ops.showToast(t("toastSaveFailed") + (result?.message || ""), { error: true });
      return false;
    },
  });
  row.controlElement.appendChild(select.element);
  return row.element;
}

function buildAgentStatusMeta(flags) {
  const meta = document.createElement("div");
  meta.className = "product-agent-meta";
  const dot = document.createElement("span");
  dot.className = "product-agent-dot";
  const text = document.createElement("span");
  if (flags.enabled && flags.integrationInstalled) {
    dot.classList.add("active");
    text.textContent = t("productAgentActive");
  } else if (flags.enabled && !flags.integrationInstalled) {
    dot.classList.add("warn");
    text.textContent = t("productAgentEnabledNoHooks");
  } else if (!flags.enabled && flags.integrationInstalled) {
    text.textContent = t("productAgentPaused");
  } else {
    text.textContent = t("productAgentInactive");
  }
  meta.append(dot, text);
  return meta;
}

function buildAgentRow(agent) {
  const flags = state.snapshot?.agents?.[agent.id] || {};
  const row = helpers.buildSettingRow({ label: agent.name });
  row.textElement.appendChild(buildAgentStatusMeta(flags));

  const toggle = helpers.buildButton({
    labelKey: flags.enabled ? "productPause" : "productEnable",
  });
  helpers.attachActivation(toggle, () => window.settingsAPI.command("setAgentFlag", {
    agentId: agent.id, flag: "enabled", value: !flags.enabled,
  }));

  const hooks = helpers.buildButton({
    labelKey: flags.integrationInstalled ? "productRemoveHooks" : "productInstallHooks",
    tone: flags.integrationInstalled ? "neutral" : "accent",
  });
  helpers.attachActivation(hooks, async () => {
    if (flags.integrationInstalled) {
      const result = await helpers.showSettingsConfirmModal({
        title: t("agentIntegrationUninstallConfirmTitle"),
        detail: t("agentIntegrationUninstallConfirm"),
        actions: [
          { id: "cancel", label: t("agentIntegrationUninstallCancel"), defaultFocus: true },
          { id: "remove", label: t("productRemoveHooks"), tone: "danger" },
        ],
      });
      if (result !== "remove") return { status: "ok" };
    }
    return window.settingsAPI.command(
      flags.integrationInstalled ? "uninstallAgentIntegration" : "installAgentIntegration",
      { agentId: agent.id },
    );
  });
  row.controlElement.append(toggle, hooks);
  return row.element;
}

function buildCodexModeRow() {
  const mode = core.readers.readAgentPermissionMode("codex");
  const row = helpers.buildSettingRow({
    labelKey: "rowCodexApprovalOwner",
    descriptionKey: mode === "intercept" ? "rowCodexApprovalOwnerInterceptDesc" : "rowCodexApprovalOwnerAutoDesc",
  });
  const select = helpers.buildSettingsSelect({
    value: mode === "intercept" ? "intercept" : "auto",
    options: [
      { value: "auto", label: t("productCodexAutomatic") },
      { value: "intercept", label: t("productCodexIntercept") },
    ],
    ariaLabel: t("rowCodexApprovalOwner"),
    onChange: async (nextMode) => {
      const result = await window.settingsAPI.command("setAgentPermissionMode", { agentId: "codex", mode: nextMode });
      if (result?.status === "ok") return true;
      ops.showToast(t("toastSaveFailed") + (result?.message || ""), { error: true });
      return false;
    },
  });
  row.controlElement.appendChild(select.element);
  return row.element;
}

function section(parent, labelKey, rows) {
  parent.appendChild(helpers.buildSection(t(labelKey), rows));
}

core.tabs.general = { render(parent) {
  pageHeader(parent, "sidebarGeneral", "productGeneralSubtitle");
  const startup = helpers.buildSettingRow({ labelKey: "startupModule" });
  const select = helpers.buildSettingsSelect({
    value: state.snapshot?.startupModule || "architecture",
    options: ["architecture", "chat", "workspace", "memory", "settings"].map(value => ({ value, label: t("start_" + value) })),
    ariaLabel: t("startupModule"),
    onChange: async value => (await window.settingsAPI.update("startupModule", value))?.status === "ok",
  });
  startup.controlElement.appendChild(select.element);
  section(parent, "sidebarGeneral", [
    startup.element,
    buildLanguageRow(),
    switchRow("openAtLogin", "rowOpenAtLogin"),
    switchRow("chatAutoExpandOnSend", "rowChatAutoExpandOnSend", {
      descriptionKey: "rowChatAutoExpandOnSendDesc",
    }),
  ]);
  section(parent, "desktopCompanion", [
    switchRow("desktopCompanion", "enableCompanion", { descriptionKey: "companionHelp" }),
    switchRow("showPetTelemetry", "rowShowPetTelemetry"),
    buildThemeRow(),
  ]);
  section(parent, "sidebarNotifications", [
    switchRow("soundMuted", "rowSoundEnabled", { invert: true }),
  ]);
  const network = globalThis.buildCharacterNetworkSettings?.(state.snapshot?.lang);
  if (network) parent.appendChild(helpers.buildSection("Character Network", [network]));
  section(parent, "productAbout", [helpers.buildSettingRow({ label: "Character OS " + productVersion + " · AGPL-3.0-only", descriptionKey: "productSource" }).element]);
} };

core.tabs.models = { render(parent) {
  pageHeader(parent, "productModels", "productModelsSubtitle");
  section(parent, "productModels", [
    actionRow("productModelConfiguration", "productConfigure", "openChatModelSettings", undefined, {
      descriptionKey: "productModelsDesc",
      tone: "accent",
    }),
  ]);
} };

function renderComputerUse(parent) {
  if (!core.i18n.IS_MAC) return;
  const permissionRows = ["accessibility", "screenRecording"].map((kind) => {
    const row = helpers.buildSettingRow({
      labelKey: kind === "accessibility" ? "computerUseAccessibility" : "computerUseScreenRecording",
    });
    const status = document.createElement("span");
    status.className = "row-desc";
    status.setAttribute("role", "status");
    row.controlElement.append(status);
    const button = helpers.buildButton({ labelKey: "computerUseOpenSettings", tone: "quiet" });
    helpers.attachActivation(button, () => window.settingsAPI.openComputerUsePermission(kind));
    row.controlElement.append(button);
    return { row: row.element, status, kind };
  });
  const refresh = async () => {
    const permissions = await window.settingsAPI.getComputerUsePermissions();
    for (const { kind, status } of permissionRows) {
      status.textContent = t(permissions[kind] === true ? "computerUseGranted" : "computerUseMissing");
    }
    return { status: "ok" };
  };
  const stop = helpers.buildSettingRow({
    labelKey: "computerUseStop",
    descriptionKey: "computerUseStopDesc",
  });
  const refreshButton = helpers.buildButton({ labelKey: "computerUseCheck", tone: "quiet" });
  helpers.attachActivation(refreshButton, refresh);
  const stopButton = helpers.buildButton({ labelKey: "computerUseStop", tone: "neutral" });
  helpers.attachActivation(stopButton, () => window.settingsAPI.stopComputerUse());
  stop.controlElement.append(refreshButton, stopButton);
  section(parent, "computerUseTitle", [
    switchRow("computerUseEnabled", "computerUseEnabled", { descKey: "computerUseEnabledDesc" }),
    switchRow("computerUseRemoteImages", "computerUseRemoteImages", { descKey: "computerUseRemoteImagesDesc" }),
    ...permissionRows.map(({ row }) => row),
    stop.element,
  ]);
  void refresh().catch(() => {});
}

core.tabs.agents = { render(parent) {
  pageHeader(parent, "productAgents", "productAgentsSubtitle");
  const execution = helpers.buildSettingRow({ labelKey: "agentExecutionMode", descriptionKey: "agentExecutionModeDesc" });
  const executionSelect = helpers.buildSettingsSelect({
    value: state.snapshot?.agentExecutionMode || "strict-background",
    options: [
      { value: "strict-background", label: t("agentExecutionStrict") },
      { value: "background-first", label: t("agentExecutionPreferred") },
      { value: "foreground-assist", label: t("agentExecutionAssist") },
    ],
    ariaLabel: t("agentExecutionMode"),
    onChange: async (value) => {
      const result = await window.settingsAPI.update("agentExecutionMode", value);
      if (result?.status === "ok") return true;
      ops.showToast(t("toastSaveFailed") + (result?.message || ""), { error: true });
      return false;
    },
  });
  execution.controlElement.append(executionSelect.element);
  section(parent, "productAgents", [execution.element, ...agents.map(buildAgentRow)]);
  section(parent, "sidebarPermissions", [
    switchRow("permissionBubblesEnabled", "productPermissionBubbles"),
    ...(core.readers.readAgentIntegrationInstalled("codex") ? [buildCodexModeRow()] : []),
  ]);
  renderPermissions(parent, { includeCodexLink: false });
  renderComputerUse(parent);
} };

core.tabs.data = { render(parent) {
  pageHeader(parent, "productData", "productDataSubtitle");
  section(parent, "productData", [
    actionRow("productLocalData", "productOpenFolder", "openLocalDataFolder", undefined, {
      descriptionKey: "productDataDesc",
    }),
    actionRow("productChromeExtension", "productOpenFolder", "openChromeExtensionFolder", undefined, {
      descriptionKey: "productChromeExtensionDesc",
    }),
  ]);
} };

function buildMemoryToggleRow(label, description, checked, onChange) {
  const row = helpers.buildSettingRow({ label, description });
  const input = document.createElement("input");
  input.type = "checkbox";
  input.className = "toggle-input";
  input.checked = Boolean(checked);
  const toggleLabel = document.createElement("label");
  toggleLabel.className = "toggle";
  const track = document.createElement("span");
  track.className = "toggle-track";
  toggleLabel.append(input, track);
  input.addEventListener("change", async () => {
    const next = Boolean(input.checked);
    const ok = await onChange(next);
    if (!ok) input.checked = !next;
  });
  row.controlElement.appendChild(toggleLabel);
  return row.element;
}

function buildCharacterIdentityCard() {
  const identity = memoryState?.identity || {};
  const wrap = document.createElement("div");
  wrap.className = "identity-form-wrap";

  const makeField = (labelText, value, multiline = false, maxLength = 800) => {
    const field = document.createElement("label");
    field.className = "identity-field";
    const span = document.createElement("span");
    span.className = "identity-field-label";
    span.textContent = labelText;
    const input = document.createElement(multiline ? "textarea" : "input");
    input.className = multiline ? "identity-textarea" : "identity-input";
    if (!multiline) input.type = "text";
    else input.rows = 2;
    input.maxLength = maxLength;
    input.value = value || "";
    field.append(span, input);
    return { field, input };
  };

  const nameF = makeField(mt("name"), identity.name || "Character OS", false, 80);
  const personaF = makeField(mt("persona"), identity.persona || "", true, 1200);
  const styleF = makeField(mt("speakingStyle"), identity.speakingStyle || "", true, 800);
  const relF = makeField(mt("userRelationship"), identity.userRelationship || "", false, 600);
  const principlesText = Array.isArray(identity.principles) ? identity.principles.join("\n") : "";
  const prinF = makeField(mt("principles"), principlesText, true, 2400);
  prinF.input.rows = 3;

  const foot = document.createElement("div");
  foot.className = "identity-form-foot";
  const meta = document.createElement("span");
  meta.className = "identity-meta";
  meta.textContent = mt("identityNote");

  const saveBtn = helpers.buildButton({ label: mt("saveIdentity"), tone: "accent" });
  helpers.attachActivation(saveBtn, async () => {
    if (typeof window.settingsAPI.saveCharacterIdentity !== "function") return { status: "error" };
    const res = await window.settingsAPI.saveCharacterIdentity({
      name: nameF.input.value,
      persona: personaF.input.value,
      speakingStyle: styleF.input.value,
      userRelationship: relF.input.value,
      principles: prinF.input.value,
    });
    if (res?.status === "ok") {
      if (memoryState) memoryState.identity = res.identity;
      ops.showToast(mt("identitySaved"));
      return { status: "ok" };
    }
    ops.showToast(res?.error || mt("identitySaveFailed"), { error: true });
    return { status: "error" };
  });

  foot.append(meta, saveBtn);
  wrap.append(nameF.field, personaF.field, styleF.field, relF.field, prinF.field, foot);
  return wrap;
}

function buildMemorySettingsSection() {
  const ms = memoryState?.settings || {};
  const saveFlag = async (patch) => {
    if (typeof window.settingsAPI.saveMemorySettings !== "function") return false;
    const res = await window.settingsAPI.saveMemorySettings(patch);
    if (res?.status === "ok") {
      if (memoryState) memoryState.settings = res.settings;
      ops.showToast(mt("settingsSaved"));
      return true;
    }
    ops.showToast(t("toastSaveFailed") + (res?.message || ""), { error: true });
    return false;
  };

  const modeRow = helpers.buildSettingRow({ label: mt("extractionMode") });
  const modeSelect = helpers.buildSettingsSelect({
    value: ms.extractionMode === "rules_only" ? "rules_only" : "hybrid",
    options: [
      { value: "hybrid", label: mt("modeHybrid") },
      { value: "rules_only", label: mt("modeRulesOnly") },
    ],
    ariaLabel: mt("extractionMode"),
    onChange: (val) => saveFlag({ extractionMode: val }),
  });
  modeRow.controlElement.appendChild(modeSelect.element);

  const openWsRow = helpers.buildSettingRow({ label: mt("manageMemories"), description: mt("manageMemoriesDesc") });
  const openWsBtn = helpers.buildButton({ label: mt("openWorkspace"), tone: "accent" });
  helpers.attachActivation(openWsBtn, () => window.settingsAPI.openMemoryWorkspace());
  openWsRow.controlElement.appendChild(openWsBtn);

  const consRow = helpers.buildSettingRow({ label: mt("runConsolidation"), description: mt("runConsolidationDesc") });
  const consBtn = helpers.buildButton({ label: mt("consolidateNow") });
  helpers.attachActivation(consBtn, async () => {
    const res = await window.settingsAPI.consolidateMemory();
    if (res?.status === "ok") {
      ops.showToast(mt("consolidatedToast")
        .replace("{p}", String(res.promotedCount || 0))
        .replace("{m}", String(res.mergedCount || 0))
        .replace("{a}", String(res.archivedCount || 0)));
    }
    return res;
  });
  consRow.controlElement.appendChild(consBtn);

  const expRow = helpers.buildSettingRow({ label: mt("exportMemories"), description: mt("exportMemoriesDesc") });
  const expBtn = helpers.buildButton({ label: mt("exportBtn") });
  helpers.attachActivation(expBtn, async () => {
    const res = await window.settingsAPI.exportMemoryBundle();
    if (res?.status === "ok" && !res.cancelled) ops.showToast(mt("exportedToast"));
    return res;
  });
  expRow.controlElement.appendChild(expBtn);

  return helpers.buildSection(mt("memorySection"), [
    buildMemoryToggleRow(mt("autoExtract"), mt("autoExtractDesc"), ms.autoExtractEnabled !== false, (v) => saveFlag({ autoExtractEnabled: v })),
    buildMemoryToggleRow(mt("consolidation"), mt("consolidationDesc"), ms.consolidationEnabled !== false, (v) => saveFlag({ consolidationEnabled: v })),
    buildMemoryToggleRow(mt("contextInjection"), mt("contextInjectionDesc"), ms.contextInjectionEnabled !== false, (v) => saveFlag({ contextInjectionEnabled: v })),
    buildMemoryToggleRow(mt("allowRemote"), mt("allowRemoteDesc"), ms.allowRemoteMemoryContext !== false, (v) => saveFlag({ allowRemoteMemoryContext: v })),
    modeRow.element,
    openWsRow.element,
    consRow.element,
    expRow.element,
  ]);
}

core.tabs.character = { render(parent) {
  pageHeader(parent, "productCharacter", "productCharacterSubtitle");
  if (memoryState && memoryState.status === "ok") {
    parent.appendChild(helpers.buildSection(mt("identitySection"), [buildCharacterIdentityCard()]));
    parent.appendChild(buildMemorySettingsSection());
  }
  parent.appendChild(helpers.buildSection(mt("displaySection"), [
    buildSizeSliderRow(),
    switchRow("keepSizeAcrossDisplays", "rowKeepSizeAcrossDisplays"),
    buildPetAlwaysOnTopRow(),
    ...(core.i18n.IS_MAC || core.i18n.IS_WIN ? [
      switchRow("fullscreenAutoHide", "rowFullscreenAutoHide"),
    ] : []),
    actionRow("productPetPosition", "productRecoverPet", "recoverPetPosition"),
  ]));
} };

function renderSidebarTabButton(button, option) {
  const iconWrap = document.createElement("span");
  iconWrap.className = "sidebar-item-icon";
  iconWrap.setAttribute("aria-hidden", "true");
  const icons = globalThis.ClawdSettingsIcons;
  if (icons && typeof icons.getIcon === "function") {
    iconWrap.innerHTML = icons.getIcon(option.value);
  }
  const labelWrap = document.createElement("span");
  labelWrap.className = "sidebar-item-label";
  labelWrap.textContent = option.label;
  button.replaceChildren(iconWrap, labelWrap);
}

function renderSidebar() {
  const sidebar = document.getElementById("sidebar");
  const panels = navigation?.panels;
  navigation?.dispose();
  const brand = document.createElement("div");
  brand.className = "sidebar-brand";
  brand.textContent = "Character OS";
  navigation = helpers.buildTabs({
    id: "settings-navigation",
    ariaLabel: t("settingsWindowTitle"),
    orientation: "vertical",
    className: "settings-sidebar-tabs",
    buttonClassName: "sidebar-item",
    value: state.activeTab,
    panels,
    options: tabs.map(({ id, labelKey }) => ({ value: id, label: t(labelKey) })),
    renderLabel: renderSidebarTabButton,
    onChange: tab => ops.selectTab(tab),
  });
  sidebar.replaceChildren(brand, navigation.element);
}

function renderContent() {
  document.title = t("settingsWindowTitle");
  const content = document.getElementById("content");
  ops.clearMountedControls();
  if (!navigation) renderSidebar();
  navigation.setValue(state.activeTab);
  content.replaceChildren(...navigation.panels.values());
  const panel = navigation.panels.get(state.activeTab);
  panel.replaceChildren();
  core.tabs[state.activeTab].render(panel);
}

function applyRequestedTab(requestedTab) {
  if (typeof requestedTab === "string" && tabs.some(tab => tab.id === requestedTab)) {
    ops.selectTab(requestedTab, { persist: false });
  }
}

ops.installRenderHooks({ sidebar: renderSidebar, content: renderContent });
ops.restoreNavigationState();
if (!tabs.some(tab => tab.id === state.activeTab)) ops.selectTab("general");
if (typeof window.settingsAPI.consumeRequestedTab === "function") {
  applyRequestedTab(window.settingsAPI.consumeRequestedTab());
}
if (typeof window.settingsAPI.onRequestedTab === "function") {
  window.settingsAPI.onRequestedTab(applyRequestedTab);
}
window.addEventListener("beforeunload", () => ops.persistNavigationState());
window.settingsAPI.onChanged(payload => ops.applyChanges(payload));
window.settingsAPI.onSizeContextChanged(() => ops.syncMountedSizeControl({ fromBroadcast: true }));

Promise.all([
  window.settingsAPI.getSnapshot(),
  window.settingsAPI.listThemes().catch(() => []),
  window.settingsAPI.listAgents().catch(() => []),
  typeof window.settingsAPI.getMemoryState === "function"
    ? window.settingsAPI.getMemoryState().catch(() => null)
    : Promise.resolve(null),
  window.settingsAPI.getAboutInfo?.().catch(() => null),
]).then(([snapshot, localThemes, localAgents, localMemoryState, about]) => {
  productVersion = about?.version || "";
  themes = localThemes;
  agents = localAgents;
  memoryState = localMemoryState;
  ops.applyBootstrap(snapshot);
  if (typeof window.settingsAPI.consumeRequestedTab === "function") {
    applyRequestedTab(window.settingsAPI.consumeRequestedTab());
  }
}).catch(() => {
  document.getElementById("content").textContent = t("toastSaveFailed");
});
