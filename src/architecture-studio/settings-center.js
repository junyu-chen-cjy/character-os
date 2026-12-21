"use strict";
// Unified Settings Center (Scheme A): frosted modal over Organization Studio canvas.
// Connects directly to real main-process settings, models, agents, memory, network,
// and tools/MCP services without changing canvas coordinates or leaving the studio.
window.createSettingsCenter = function ({ call, current, notify, refresh, ic, esc, L, t, hostEnv, onTheme, onLang, openHelp, runStudioAction }) {
  const host = () => document.getElementById("settingsOverlay");
  const cat = window.OrgCatalog;
  let open = false;
  let tab = "general";
  let toolTab = "builtin";
  let bundle = null;
  let connections = [];
  let modelEditor = null; // null | { id, name, baseUrl, model, apiKey, clearKey, effort, systemPrompt, imageInput, discovered, testMsg, testErr, busy }
  let networkCode = null; // { code, expiresAt }
  let pollTimer = null;

  const TABS = () => [
    ["general", "settings", L("通用", "General")],
    ["models", "key", L("模型与 API", "Models & API")],
    ["agents", "bolt", L("智能体连接", "Agent connections")],
    ["tools", "shield", L("工具与 MCP", "Tools & MCP")],
    ["memory", "memory", L("个人记忆", "Personal memory")],
    ["companion", "pet", L("桌面伙伴", "Companion")],
    ["network", "monitor", L("设备与网络", "Devices & network")],
    ["data", "folder", L("数据管理", "Data")],
    ["about", "help", L("关于", "About")],
  ];

  const SCOPE_INFO = () => ({
    read: [L("状态与聊天读取", "Status & chat reading"), L("查看在线状态、聊天记录、项目进度、额度与统计", "View status, chats, projects, quotas & usage")],
    chat: [L("对话与会话模型", "Chat & session model"), L("发送消息、停止生成、切换当前会话模型", "Send messages, stop, pick chat model")],
    prepare: [L("准备项目与委托", "Prepare projects & delegations"), L("提交草稿并生成待确认授权卡（不直接执行）", "Draft plans & confirmation cards only")],
    approve: [L("批准或拒绝执行", "Approve or reject execution"), L("对已核验的授权卡作出批准或拒绝决定", "Approve or reject verified cards")],
    control: [L("项目运行控制", "Project runtime control"), L("暂停、恢复或取消正在运行的项目", "Pause, resume or cancel runs")],
    memory: [L("共享记忆管理", "Shared memory management"), L("检索或编辑允许远程访问的非私有记忆", "Search or edit shareable memories")],
    reports: [L("工作与项目报告", "Work & project reports"), L("读取已完成项目与任务回执报告", "Read completed reports & receipts")],
    preferences: [L("全局默认模型设置", "Global default model"), L("更改新建聊天共享的全局默认模型", "Change default model for new chats")],
    artifacts: [L("已核验交付物下载", "Verified deliverable downloads"), L("下载批准清单中未变更的交付文件", "Download unchanged approved deliverables")],
  });

  const MODEL_PRESETS = [
    ["deepseek", "DeepSeek", "https://api.deepseek.com/v1", "deepseek-chat"],
    ["openai", "OpenAI", "https://api.openai.com/v1", "gpt-5.4"],
    ["openrouter", "OpenRouter", "https://openrouter.ai/api/v1", "anthropic/claude-sonnet-4.5"],
    ["custom", L("自定义 OpenAI 兼容", "Custom OpenAI-compatible"), "", ""],
  ];

  async function load(withConnections = false, forceConn = false) {
    try {
      const [b, conns] = await Promise.all([
        call("settings-bundle"),
        withConnections ? call("connections", { force: forceConn }).catch(() => []) : Promise.resolve(connections),
      ]);
      bundle = b;
      if (withConnections) connections = Array.isArray(conns) ? conns : [];
    } catch (err) {
      if (String(err?.message || "").includes("SETTINGS_UNAVAILABLE")) {
        bundle = { unavailable: true, snapshot: {}, models: { list: current()?.profiles || [] }, agents: [], themes: [], version: "" };
      } else {
        notify(err.message);
      }
    }
  }

  async function show(initialTab = "general", opts = {}) {
    tab = TABS().some(x => x[0] === initialTab) ? initialTab : "general";
    if (opts.toolTab) toolTab = opts.toolTab;
    modelEditor = null;
    open = true;
    render();
    await load(tab === "agents" || tab === "models", false);
    if (open) render();
    startPoll();
  }

  function close() {
    if (!open) return;
    open = false;
    modelEditor = null;
    stopPoll();
    const el = host();
    if (el) { el.classList.remove("open"); el.innerHTML = ""; }
  }

  function startPoll() {
    stopPoll();
    pollTimer = setInterval(async () => {
      if (!open || tab !== "network") return;
      try {
        const res = await call("settings-network", { action: "status" });
        if (res?.data && bundle) {
          const prev = JSON.stringify(bundle.network);
          bundle.network = res.data;
          if (JSON.stringify(res.data) !== prev && open && tab === "network") render();
        }
      } catch {}
    }, 1500);
  }
  function stopPoll() {
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  }

  const sw = (act, on, extra = "") =>
    `<button type="button" class="switch ${on ? "on" : ""}" role="switch" aria-checked="${!!on}" data-sc="${act}" ${extra}><i></i></button>`;
  const seg = (act, items) =>
    `<div class="seg">${items.map(([v, label, on]) =>
      `<button type="button" class="${on ? "on" : ""}" data-sc="${act}" data-v="${esc(v)}">${esc(label)}</button>`).join("")}</div>`;

  function renderGeneral(s) {
    const curTheme = hostEnv()?.themePreference || document.documentElement.dataset.theme || "light";
    const curLang = String(s.lang || CO.lang || "en").toLowerCase().startsWith("zh") ? "zh" : "en";
    const startups = [
      ["architecture", L("组织画布", "Organization Studio")],
      ["chat", L("个人 Agent", "Personal Agent")],
      ["workspace", L("遥测与工作区", "Workspace & Telemetry")],
      ["memory", L("个人记忆", "Memory")],
    ];
    return `
      <div>
        <div class="sc-group-h">${L("外观与语言", "Appearance & language")}</div>
        <div class="sc-group">
          <div class="sc-row"><div class="grow"><b>${L("主题外观", "Appearance")}</b><small>${L("即时应用于组织画布与所有浮层", "Applies immediately across canvas and overlays")}</small></div>
            ${seg("theme", [["light", L("浅色", "Light"), curTheme === "light"], ["dark", L("深色", "Dark"), curTheme === "dark"], ["system", L("跟随系统", "System"), curTheme === "system"]])}</div>
          <div class="sc-row"><div class="grow"><b>${L("界面语言", "Language")}</b><small>${L("切换简体中文或英文界面", "Switch between Simplified Chinese and English")}</small></div>
            ${seg("lang", [["zh", "简体中文", curLang === "zh"], ["en", "English", curLang === "en"]])}</div>
        </div>
      </div>
      <div>
        <div class="sc-group-h">${L("启动与交互", "Startup & behavior")}</div>
        <div class="sc-group">
          <div class="sc-row"><div class="grow"><b>${L("启动默认界面", "Startup view")}</b><small>${L("下次打开应用时优先展示的工作空间", "Workspace shown when launching the app")}</small></div>
            <select class="inp compact" data-sc-change="startupModule">${startups.map(([k, v]) => `<option value="${k}" ${(s.startupModule || "architecture") === k ? "selected" : ""}>${esc(v)}</option>`).join("")}</select></div>
          <div class="sc-row"><div class="grow"><b>${L("登录时自动启动", "Open at login")}</b><small>${L("系统登录后在后台启动 Character OS", "Start Character OS automatically on login")}</small></div>
            ${sw("toggle-pref", s.openAtLogin === true, 'data-k="openAtLogin"')}</div>
          <div class="sc-row"><div class="grow"><b>${L("发送消息时自动展开聊天", "Auto-expand chat on send")}</b><small>${L("从轻量聊天发出消息后自动展开完整视图", "Expand full view after sending from quick chat")}</small></div>
            ${sw("toggle-pref", s.chatAutoExpandOnSend !== false, 'data-k="chatAutoExpandOnSend"')}</div>
          <div class="sc-row"><div class="grow"><b>${L("提示音", "Sound alerts")}</b><small>${L("在重要状态变化与审批提醒时播放提示音", "Play notification sounds for approvals and status changes")}</small></div>
            ${sw("toggle-pref-inv", s.soundMuted !== true, 'data-k="soundMuted"')}</div>
        </div>
      </div>`;
  }

  function renderModels() {
    const models = bundle?.models || { list: [], defaultId: null, keyStorageAvailable: false };
    if (modelEditor) return renderModelEditor(modelEditor, models.keyStorageAvailable);
    const subsHtml = (connections.length ? connections : [{ id: "codex", name: "Codex" }, { id: "antigravity", name: "Antigravity" }]).map(c => {
      const hue = c.id === "codex" ? "#10a37f" : "#4a7cf6";
      const letter = c.id === "codex" ? "C" : "A";
      const stateText = c.running ? L("客户端运行中", "Client running") : c.installed ? L("已安装 · 未运行", "Installed · Offline") : L("未检测到客户端", "Not detected");
      const obsText = c.observationReady ? L("观测已启用", "Observation on") : L("观测未启用", "Observation off");
      return `<div class="sc-row">
        <span class="ai-logo" style="--c:${hue};--s:28px;border:0">${letter}</span>
        <div class="grow"><b>${esc(c.name)}</b><small>${esc(stateText)} · ${esc(obsText)}</small></div>
        <button type="button" class="btn sm" data-sc="goto" data-v="agents">${L("管理连接", "Manage")}</button>
      </div>`;
    }).join("");
    const apiRows = models.list.length
      ? models.list.map(m => {
        const isDef = m.id === models.defaultId;
        const efforts = Array.isArray(m.supportedEfforts) && m.supportedEfforts.length ? m.supportedEfforts.join(" / ") : L("标准", "Standard");
        let hostText = m.baseUrl || "";
        try { hostText = new URL(m.baseUrl).host; } catch {}
        return `<div class="sc-row">
          <div class="grow">
            <b>${esc(m.name || m.model)}${isDef ? `<span class="tagx">${L("默认", "Default")}</span>` : ""}</b>
            <small>${esc(m.model)} · ${esc(hostText)} · ${L("推理档位：", "Efforts: ")}${esc(efforts)}</small>
            <div class="conn-badges">
              <span class="badge ${m.hasKey ? "ok" : "warn"}">${m.hasKey ? L("密钥已加密保存", "Encrypted key saved") : L("未配置密钥", "No key saved")}</span>
              ${m.effort ? `<span class="badge">${L("默认档位", "Default")}: ${esc(m.effort)}</span>` : ""}
              ${m.imageInput ? `<span class="badge acc">${L("支持图片", "Vision")}</span>` : ""}
            </div>
          </div>
          <div class="row">
            ${isDef ? "" : `<button type="button" class="btn sm ghost" data-sc="model-default" data-id="${esc(m.id)}">${L("设为默认", "Set default")}</button>`}
            <button type="button" class="btn sm" data-sc="model-edit" data-id="${esc(m.id)}">${L("编辑", "Edit")}</button>
            <button type="button" class="icon-btn" data-sc="model-delete" data-id="${esc(m.id)}" title="${L("删除", "Delete")}">${ic("trash", 15)}</button>
          </div>
        </div>`;
      }).join("")
      : `<div class="sc-row"><div class="grow"><b>${L("尚未配置 API 模型", "No API models configured")}</b><small>${L("添加兼容 OpenAI 接口的 API 供角色按需使用，密钥由系统钥匙串安全加密存储。", "Add an OpenAI-compatible API profile. Keys are encrypted via system keychain.")}</small></div></div>`;

    return `
      <div>
        <div class="sc-group-h">${L("本机订阅客户端（优先使用）", "Local subscriptions (preferred)")}</div>
        <div class="sc-group">${subsHtml}</div>
        <p class="note">${L("订阅执行需在项目任务中显式指定或通过规划器确认；API 仅在明确绑定或授权备用时使用。", "Subscription execution is authorized per task; metered APIs are only used when explicitly assigned or authorized as fallback.")}</p>
      </div>
      <div>
        <div class="sc-group-h"><span>${L("已配置的 API 模型", "Configured API models")} (${models.list.length})</span>
          <button type="button" class="btn pri sm" data-sc="model-new">${ic("plus", 14)}${L("添加 API 模型", "Add API model")}</button></div>
        <div class="sc-group">${apiRows}</div>
      </div>`;
  }

  function renderModelEditor(ed, keyStorageOk) {
    const efforts = ed.supportedEfforts || [];
    const presetPills = MODEL_PRESETS.map(([id, label, url, mdl]) =>
      `<button type="button" class="pill ${ed.preset === id ? "on" : ""}" data-sc="model-preset" data-v="${id}" data-url="${esc(url)}" data-model="${esc(mdl)}">${esc(label)}</button>`).join("");
    return `
      <div>
        <button type="button" class="back-link" data-sc="model-back">${ic("chevr", 13)}${L("返回模型与 API", "Back to Models & API")}</button>
        <div class="sc-card">
          <div class="fld"><label>${L("服务商快捷预设", "Provider presets")}</label><div class="pills">${presetPills}</div></div>
          <div class="sc-form-grid">
            <div class="fld"><label>${L("配置名称", "Profile name")}</label><input class="inp" data-sc-in="name" value="${esc(ed.name)}" placeholder="DeepSeek"></div>
            <div class="fld"><label>${L("接口地址 (Base URL)", "Base URL")}</label><input class="inp" data-sc-in="baseUrl" value="${esc(ed.baseUrl)}" placeholder="https://api.deepseek.com/v1"></div>
          </div>
          <div class="fld">
            <label>${L("模型 ID", "Model ID")}<button type="button" class="lnk" data-sc="model-discover" ${ed.busy ? "disabled" : ""}>${ed.busy === "discover" ? L("正在拉取…", "Loading…") : L("从接口拉取模型列表", "Discover models")}</button></label>
            <input class="inp" data-sc-in="model" value="${esc(ed.model)}" placeholder="deepseek-chat">
            ${ed.discovered?.length ? `<div class="pills" style="margin-top:8px">${ed.discovered.slice(0, 14).map(m => `<button type="button" class="pill ${ed.model === m ? "on" : ""}" data-sc="model-pick-id" data-v="${esc(m)}">${esc(m)}</button>`).join("")}</div>` : ""}
          </div>
          <div class="fld">
            <label>API Key${ed.hasKey ? `<span class="tagx">${L("已加密存储 · 留空保持不变", "Encrypted · leave blank to keep")}</span>` : ""}</label>
            <input class="inp" type="password" data-sc-in="apiKey" value="${esc(ed.apiKey)}" placeholder="${ed.hasKey ? "••••••••••••••••" : "sk-…"}" autocomplete="off">
            ${!keyStorageOk ? `<p class="note warning">${L("系统安全存储当前不可用，无法加密新密钥。", "OS secure storage is currently unavailable.")}</p>` : ""}
          </div>
          <div class="sc-form-grid">
            <div class="fld"><label>${L("默认推理档位", "Default reasoning effort")}</label>
              <select class="inp" data-sc-in="effort">
                <option value="">${L("跟随模型默认", "Model default")}</option>
                ${efforts.map(v => `<option value="${esc(v)}" ${ed.effort === v ? "selected" : ""}>${esc(v)}</option>`).join("")}
              </select></div>
            <div class="fld"><label>${L("图片输入", "Image input")}</label>
              <div style="padding-top:6px">${sw("model-vision", ed.imageInput === true)}</div></div>
          </div>
          <div class="fld"><label>${L("默认系统提示词（可选）", "Default system prompt (optional)")}</label>
            <textarea class="inp" rows="2" data-sc-in="systemPrompt">${esc(ed.systemPrompt || "")}</textarea></div>
          ${ed.testMsg ? `<p class="note" style="color:var(--ok)">${esc(ed.testMsg)}</p>` : ""}
          ${ed.testErr ? `<p class="note danger">${esc(ed.testErr)}</p>` : ""}
          <div class="row" style="justify-content:flex-end;margin-top:4px">
            <button type="button" class="btn" data-sc="model-test" ${ed.busy ? "disabled" : ""}>${ed.busy === "test" ? L("正在测试…", "Testing…") : L("测试连接", "Test connection")}</button>
            <button type="button" class="btn pri" data-sc="model-save" ${ed.busy ? "disabled" : ""}>${L("保存配置", "Save profile")}</button>
          </div>
        </div>
      </div>`;
  }

  function renderAgents(s) {
    const execMode = s.agentExecutionMode || "strict-background";
    const connMap = new Map(connections.map(c => [c.id, c]));
    const agentRows = (bundle?.agents || []).map(a => {
      const c = connMap.get(a.id);
      const hue = a.id === "codex" ? "#10a37f" : a.id === "antigravity" ? "#4a7cf6" : "#6c6d78";
      const badges = [];
      if (c) {
        if (c.error) badges.push(`<span class="badge danger">${L("检测异常", "Error")}: ${esc(c.error)}</span>`);
        else if (c.running) badges.push(`<span class="badge ok">${L("客户端运行中", "Running")}</span>`);
        else if (c.installed) badges.push(`<span class="badge">${L("已安装 · 未运行", "Installed · Offline")}</span>`);
        else badges.push(`<span class="badge warn">${L("未检测到客户端", "Not installed")}</span>`);
        if (c.loginStatus === "observed") badges.push(`<span class="badge acc">${L("已观测额度信号", "Quota observed")}</span>`);
      }
      if (a.integrationInstalled && a.enabled) badges.push(`<span class="badge ok">${L("观测已启用", "Observation active")}</span>`);
      else if (a.integrationInstalled && !a.enabled) badges.push(`<span class="badge">${L("观测已暂停", "Observation paused")}</span>`);
      else badges.push(`<span class="badge">${L("未安装观测集成", "Integration not installed")}</span>`);

      const progNote = a.id === "codex"
        ? L("程序化执行需在项目任务中按次授权（观测不等于执行授权）", "Programmable execution requires per-task grant (observation ≠ execution)")
        : a.id === "antigravity"
          ? L("CLI 受限模式按次授权；桌面版不支持静默后台派发", "CLI restricted mode per task; desktop does not allow silent background dispatch")
          : "";
      return `<div class="sc-row">
        <span class="ai-logo" style="--c:${hue};--s:30px;border:0">${esc(a.name[0])}</span>
        <div class="grow">
          <b>${esc(a.name)}</b>
          <div class="conn-badges">${badges.join("")}</div>
          ${progNote ? `<small>${esc(progNote)}</small>` : ""}
        </div>
        <div class="row">
          ${c?.installed && !c?.running ? `<button type="button" class="btn sm" data-sc="launch-client" data-id="${esc(a.id)}">${L("启动", "Launch")}</button>` : ""}
          <button type="button" class="btn sm" data-sc="agent-toggle" data-id="${esc(a.id)}" data-on="${a.enabled ? "1" : "0"}">${a.enabled ? L("暂停观测", "Pause") : L("启用观测", "Enable")}</button>
          <button type="button" class="btn sm ${a.integrationInstalled ? "ghost" : "pri"}" data-sc="agent-hook" data-id="${esc(a.id)}" data-inst="${a.integrationInstalled ? "1" : "0"}">${a.integrationInstalled ? L("卸载集成", "Uninstall") : L("安装集成", "Install")}</button>
        </div>
      </div>`;
    }).join("");

    const codexAgent = (bundle?.agents || []).find(a => a.id === "codex");
    const permMode = s.permissionAutomationMode || "off";
    const cu = bundle?.computerUse;
    return `
      <div>
        <div class="sc-group-h"><span>${L("本机智能体客户端", "Local AI clients")}</span>
          <button type="button" class="btn sm ghost" data-sc="rescan-agents">${ic("refresh", 13)}${L("重新检测", "Scan again")}</button></div>
        <div class="sc-group">
          <div class="sc-row"><div class="grow"><b>${L("外部智能体执行偏好", "Agent execution preference")}</b><small>${L("控制与本机客户端交互时是否允许切到前台", "Controls whether local client automation may bring windows forward")}</small></div>
            ${seg("exec-mode", [
              ["strict-background", L("严格后台", "Strict background"), execMode === "strict-background"],
              ["background-first", L("后台优先", "Background first"), execMode === "background-first"],
              ["foreground-assist", L("前台辅助", "Foreground assist"), execMode === "foreground-assist"],
            ])}</div>
          ${agentRows}
        </div>
      </div>
      <div>
        <div class="sc-group-h">${L("审批与观测权限", "Approvals & bubbles")}</div>
        <div class="sc-group">
          <div class="sc-row"><div class="grow"><b>${L("权限审批气泡", "Permission bubbles")}</b><small>${L("在桌面展示智能体的权限确认请求", "Show permission confirmation requests on desktop")}</small></div>
            ${sw("toggle-pref", s.permissionBubblesEnabled !== false, 'data-k="permissionBubblesEnabled"')}</div>
          ${codexAgent?.integrationInstalled ? `<div class="sc-row"><div class="grow"><b>${L("Codex 审批归属", "Codex approval owner")}</b><small>${codexAgent.permissionMode === "intercept" ? L("由 Character OS 拦截审批", "Intercepted by Character OS") : L("保留 Codex 原生自动处理", "Handled natively by Codex")}</small></div>
            ${seg("codex-perm", [["auto", L("自动", "Auto"), codexAgent.permissionMode !== "intercept"], ["intercept", L("拦截审批", "Intercept"), codexAgent.permissionMode === "intercept"]])}</div>` : ""}
          <div class="sc-row"><div class="grow"><b>${L("权限自动化策略", "Permission automation")}</b><small>${L("默认关闭，开启自动放行前需明确确认风险", "Off by default; enabling automatic approval requires explicit confirmation")}</small></div>
            ${seg("perm-auto", [["off", L("关闭", "Off"), permMode === "off"], ["auto-tools", L("常规工具", "Auto tools"), permMode === "auto-tools"], ["unattended", L("无人值守", "Unattended"), permMode === "unattended"]])}</div>
          <div class="sc-row"><div class="grow"><b>${L("高危操作二次提醒", "Destructive action reminder")}</b><small>${L("删除、强制覆盖等高风险命令前额外提示", "Extra reminder before destructive operations")}</small></div>
            ${sw("toggle-pref", s.destructiveActionReminder !== false, 'data-k="destructiveActionReminder"')}</div>
        </div>
      </div>
      ${bundle?.isMac ? `<div>
        <div class="sc-group-h"><span>${L("macOS 计算机控制权限", "macOS Computer Use permissions")}</span>
          <button type="button" class="btn sm ghost" data-sc="cu-refresh">${ic("refresh", 13)}${L("检查权限", "Check")}</button></div>
        <div class="sc-group">
          <div class="sc-row"><div class="grow"><b>${L("启用计算机控制", "Enable Computer Use")}</b><small>${L("允许经确认的个人 Agent 操作本机界面", "Allow confirmed Personal Agent desktop actions")}</small></div>
            ${sw("toggle-pref", s.computerUseEnabled === true, 'data-k="computerUseEnabled"')}</div>
          <div class="sc-row"><div class="grow"><b>${L("辅助功能权限", "Accessibility")}</b><small>${cu?.accessibility ? L("已授权", "Granted") : L("未授权 · 无法定位本机窗口控件", "Not granted")}</small></div>
            <button type="button" class="btn sm" data-sc="cu-open" data-v="accessibility">${L("打开系统设置", "System Settings")}</button></div>
          <div class="sc-row"><div class="grow"><b>${L("屏幕录制权限", "Screen Recording")}</b><small>${cu?.screenRecording ? L("已授权", "Granted") : L("未授权 · 无法采集屏幕画面", "Not granted")}</small></div>
            <button type="button" class="btn sm" data-sc="cu-open" data-v="screenRecording">${L("打开系统设置", "System Settings")}</button></div>
          <div class="sc-row"><div class="grow"><b>${L("紧急停止桌面控制", "Stop active Computer Use")}</b><small>${L("立即中止正在执行的桌面操作", "Immediately halt any active desktop automation")}</small></div>
            <button type="button" class="btn sm danger" data-sc="cu-stop">${L("立即停止", "Stop now")}</button></div>
        </div>
      </div>` : ""}`;
  }

  function renderTools() {
    const d = current();
    const caps = Array.isArray(d?.capabilities) ? d.capabilities : [];
    const mcps = Array.isArray(d?.mcp) ? d.mcp : [];
    const p = d?.project;
    const grouped = { builtin: [], mcp: [], skill: [], vendor: [] };
    for (const c of caps) grouped[cat.capabilityGroup(c)].push(c);

    const tabsHtml = `<div class="tool-tabs">
      <div class="seg">
        ${[
          ["builtin", L("内置工具", "Built-in tools"), grouped.builtin.length],
          ["mcp", L("MCP 服务", "MCP servers"), grouped.mcp.length + mcps.length],
          ["skill", L("技能", "Skills"), grouped.skill.length],
          ["vendor", L("厂商能力", "Vendor capabilities"), grouped.vendor.length],
        ].map(([k, lbl, count]) => `<button type="button" class="${toolTab === k ? "on" : ""}" data-sc="tool-tab" data-v="${k}">${esc(lbl)} <span style="opacity:.65;font-size:11px">${count}</span></button>`).join("")}
      </div>
      ${p ? `<button type="button" class="btn sm" data-sc="open-project-perms">${L("当前项目权限上限", "Project tool ceiling")}</button>` : ""}
    </div>`;

    const cardFor = c => {
      const vb = cat.verificationBadge(c.verification, c.available);
      const driverList = (c.drivers || []).map(k => ({ api: "API", programmable: L("可编程", "Programmable"), native: L("原生", "Native") }[k] || k)).join(" · ");
      return `<div class="tool-card">
        <div class="tool-card-top">
          <div class="tool-card-title"><b>${esc(cat.humanToolName(c.id, c))}</b></div>
          <div class="tool-card-meta">
            <span class="badge">${esc(cat.providerLabel(c.provider))}</span>
            ${c.sideEffect ? `<span class="badge">${esc(cat.sideEffectLabel(c.sideEffect))}</span>` : ""}
            <span class="badge ${vb.cls}">${esc(vb.text)}</span>
          </div>
        </div>
        <div class="tool-card-desc">${esc(cat.humanToolDesc(c.id, c))}</div>
        <details>
          <summary>${L("技术详情与参数 Schema", "Technical details & schema")}</summary>
          <div style="margin-top:8px;display:flex;flex-direction:column;gap:4px">
            <div class="kv"><span>${L("内部标识", "Identifier")}</span><strong><code>${esc(c.id)}</code></strong></div>
            <div class="kv"><span>${L("来源与版本", "Source & version")}</span><strong>${esc(c.source)} · v${c.version}</strong></div>
            <div class="kv"><span>${L("适用执行方式", "Drivers")}</span><strong>${esc(driverList || "—")}</strong></div>
            <div class="kv"><span>${L("执行与控制", "Execution / Control")}</span><strong>${esc(c.execution)} · ${esc(c.configuration)}</strong></div>
            ${c.permissions?.length ? `<div class="kv"><span>${L("所需权限", "Permissions")}</span><strong>${esc(c.permissions.join(", "))}</strong></div>` : ""}
            ${c.input ? `<pre>${esc(JSON.stringify(c.input, null, 2))}</pre>` : ""}
            ${c.content ? `<pre>${esc(c.content)}</pre>` : ""}
          </div>
        </details>
      </div>`;
    };

    let body = "";
    if (toolTab === "mcp") {
      const projBox = p
        ? `<div class="sc-card">
            <div class="frow">
              <div><b>${L("项目级 MCP 服务", "Project MCP servers")} · ${esc(p.name)}</b>
                <small style="display:block;margin-top:2px">${p.root ? esc(p.root) : L("未绑定项目本地目录（仅本地项目不可启动 stdio MCP）", "No project folder bound (local-only project)")}</small></div>
              ${p.root ? `<button type="button" class="btn pri sm" data-sc="mcp-connect">${ic("plus", 13)}${L("连接可信 stdio 程序", "Connect stdio server")}</button>` : ""}
            </div>
            <p class="note" style="margin-top:0">${esc(t("obsMcpNote"))}</p>
            ${mcps.length ? mcps.map(srv => `<div class="tool-card" style="background:var(--surface-2)">
              <div class="tool-card-top">
                <div class="tool-card-title"><b>${esc(srv.executable.split(/[\\/]/).pop())}</b><span class="badge ${srv.status === "ready" ? "ok" : "warn"}">${esc(srv.status)} · v${srv.revision}</span></div>
                ${srv.status === "ready" ? `<div class="row">
                  <button type="button" class="btn sm" data-sc="mcp-refresh" data-id="${esc(srv.id)}">${L("刷新发现", "Refresh")}</button>
                  <button type="button" class="btn sm ghost" data-sc="mcp-disconnect" data-id="${esc(srv.id)}">${L("断开", "Disconnect")}</button>
                </div>` : ""}
              </div>
              <small>${esc(srv.executable)}</small>
              ${srv.status === "ready" && srv.items?.length ? `<div class="tool-list" style="margin-top:6px">${srv.items.map((item, idx) => `
                <div class="frow" style="padding:6px 8px;border-radius:8px;background:var(--surface)">
                  <div class="grow"><b style="font-size:12.5px">${esc(item.name)}</b><small style="display:block">${esc(item.description || item.type)}</small></div>
                  ${item.type === "mcp" && !srv.expired ? `<button type="button" class="btn sm pri" data-sc="mcp-bind" data-id="${esc(srv.id + "|" + idx)}">${L("注册工具", "Register")}</button>` : `<span class="badge">${esc(item.type)}</span>`}
                </div>`).join("")}</div>` : ""}
            </div>`).join("") : `<p class="note">${L("当前项目尚未连接 MCP 服务。", "No MCP servers connected to this project.")}</p>`}
          </div>`
        : `<div class="sc-card"><p class="note" style="margin:0">${L("请先打开一个绑定了工作目录的项目，以连接并注册项目级 MCP 服务。", "Open a project with a local folder to connect and register project-level MCP servers.")}</p></div>`;
      body = projBox + (grouped.mcp.length ? `<div class="sc-group-h">${L("已注册的 MCP 工具", "Registered MCP tools")}</div><div class="tool-list">${grouped.mcp.map(cardFor).join("")}</div>` : "");
    } else if (toolTab === "vendor") {
      // Group vendor capabilities cleanly by provider & driver!
      const sections = [["codex", "programmable", "Codex · " + L("可编程通道", "Programmable")], ["codex", "native", "Codex · " + L("原生桌面", "Native")], ["antigravity", "programmable", "Antigravity · " + L("可编程 CLI", "Programmable CLI")], ["antigravity", "native", "Antigravity · " + L("原生桌面", "Native")]];
      body = `<p class="note" style="margin:0">${L("以下展示各客户端驱动实际经过验证的系统能力边界，并非普通可勾选工具。", "Verified system capability boundaries per client driver — distinct from user-assigned tools.")}</p>` +
        sections.map(([prov, drv, heading]) => {
          const items = grouped.vendor.filter(c => c.provider === prov && c.drivers.includes(drv));
          if (!items.length) return "";
          return `<div><div class="sc-group-h">${esc(heading)}</div><div class="sc-group">${items.map(c => {
            const vb = cat.verificationBadge(c.verification, c.available);
            return `<div class="sc-row">
              <div class="grow"><b>${esc(cat.humanToolName(c.id, c))}</b><small>${esc(cat.humanToolDesc(c.id, c))}</small></div>
              <span class="badge ${vb.cls}">${esc(vb.text)}</span>
            </div>`;
          }).join("")}</div></div>`;
        }).join("");
    } else {
      const list = grouped[toolTab] || [];
      body = list.length ? `<div class="tool-list">${list.map(cardFor).join("")}</div>` : `<p class="note">${L("暂无条目。", "No entries.")}</p>`;
    }

    return `
      <p class="note" style="margin:0">${L("这里管理全局可用工具、MCP 服务与能力目录；项目权限上限请在「项目设置」中配置，成员权限请在画布角色检查器中配置。", "Global tools, MCP servers & capabilities. Configure project limits in Project Settings, and member grants in the Role Inspector.")}</p>
      ${tabsHtml}
      ${body}`;
  }

  function renderMemory() {
    const mem = bundle?.memory;
    if (!mem) return `<p class="note">${L("记忆服务当前不可用。", "Memory service is currently unavailable.")}</p>`;
    const id = mem.identity || {};
    const ms = mem.settings || {};
    const principles = Array.isArray(id.principles) ? id.principles.join("\n") : "";
    return `
      <div>
        <div class="sc-group-h">${L("角色与人格设定 (L3)", "Character Identity (L3)")}</div>
        <div class="sc-card">
          <div class="sc-form-grid">
            <div class="fld"><label>${L("角色名称", "Character name")}</label><input class="inp" id="scMemName" value="${esc(id.name || "Character OS")}" maxlength="80"></div>
            <div class="fld"><label>${L("与用户的关系", "Relationship with user")}</label><input class="inp" id="scMemRel" value="${esc(id.userRelationship || "")}" maxlength="600"></div>
          </div>
          <div class="fld"><label>${L("人格描述", "Persona description")}</label><textarea class="inp" id="scMemPersona" rows="2" maxlength="1200">${esc(id.persona || "")}</textarea></div>
          <div class="fld"><label>${L("回答风格", "Response style")}</label><textarea class="inp" id="scMemStyle" rows="2" maxlength="800">${esc(id.speakingStyle || "")}</textarea></div>
          <div class="fld"><label>${L("长期行为原则（每行一条）", "Behavioral principles (one per line)")}</label><textarea class="inp" id="scMemPrin" rows="3" maxlength="2400">${esc(principles)}</textarea></div>
          <div class="frow">
            <small>${L("与当前模型解耦，切换模型后角色身份和记忆保持不变。", "Decoupled from models; switching models preserves identity and memory.")}</small>
            <button type="button" class="btn pri sm" data-sc="mem-save-id">${L("保存角色设定", "Save identity")}</button>
          </div>
        </div>
      </div>
      <div>
        <div class="sc-group-h">${L("记忆与隐私", "Memory & privacy")}</div>
        <div class="sc-group">
          <div class="sc-row"><div class="grow"><b>${L("自动记忆提取", "Automatic memory extraction")}</b><small>${L("对话结束后在后台提取长期偏好、习惯与进展", "Conservatively extract preferences & progress in background")}</small></div>
            ${sw("mem-toggle", ms.autoExtractEnabled !== false, 'data-k="autoExtractEnabled"')}</div>
          <div class="sc-row"><div class="grow"><b>${L("记忆巩固整理", "Memory consolidation")}</b><small>${L("低频归档过期浅层笔记、合并重复并升级已验证记忆", "Archive stale notes, merge duplicates, promote corroborated memories")}</small></div>
            ${sw("mem-toggle", ms.consolidationEnabled !== false, 'data-k="consolidationEnabled"')}</div>
          <div class="sc-row"><div class="grow"><b>${L("聊天自动注入相关记忆", "Inject relevant memories in chat")}</b><small>${L("回答前按预算检索高相关记忆上下文", "Retrieve bounded relevant memories before answering")}</small></div>
            ${sw("mem-toggle", ms.contextInjectionEnabled !== false, 'data-k="contextInjectionEnabled"')}</div>
          <div class="sc-row"><div class="grow"><b>${L("允许向远程模型发送非私有记忆", "Allow non-private memories with remote models")}</b><small>${L("标记为「仅本地」的记忆永不外发；关闭将阻止全部记忆外发", "Local-only memories are never sent remotely")}</small></div>
            ${sw("mem-toggle", ms.allowRemoteMemoryContext !== false, 'data-k="allowRemoteMemoryContext"')}</div>
          <div class="sc-row"><div class="grow"><b>${L("提取模式", "Extraction mode")}</b></div>
            ${seg("mem-mode", [["hybrid", L("规则 + 批处理模型", "Rules + model"), ms.extractionMode !== "rules_only"], ["rules_only", L("仅本地规则", "Local rules only"), ms.extractionMode === "rules_only"]])}</div>
          <div class="sc-row"><div class="grow"><b>${L("记忆条目管理", "Manage memory entries")}</b><small>${L("搜索、编辑、固定、设为仅本地或删除记忆", "Search, edit, pin, mark local-only, or delete memories")}</small></div>
            <div class="row">
              <button type="button" class="btn sm" data-sc="mem-consolidate">${L("立即整理", "Consolidate")}</button>
              <button type="button" class="btn sm" data-sc="mem-export">${L("导出 JSON", "Export JSON")}</button>
              <button type="button" class="btn pri sm" data-sc="mem-open">${L("打开记忆页", "Open Memory")}</button>
            </div></div>
        </div>
      </div>`;
  }

  function renderCompanion(s) {
    const themes = bundle?.themes || [];
    const curTheme = themes.find(x => x.id === s.theme)?.id || themes.find(x => x.active)?.id || "orbit";
    const sizeVal = String(s.size || "P:10");
    return `
      <div>
        <div class="sc-group-h">${L("桌面伙伴", "Desktop companion")}</div>
        <div class="sc-group">
          <div class="sc-row"><div class="grow"><b>${L("启用桌面伙伴", "Enable Desktop Companion")}</b><small>${L("可选的桌面常驻小角色，随智能体状态变化（默认关闭）", "Optional floating desktop companion reacting to agent states")}</small></div>
            ${sw("toggle-pref", s.desktopCompanion === true, 'data-k="desktopCompanion"')}</div>
          <div class="sc-row"><div class="grow"><b>${L("显示伙伴遥测条", "Show companion telemetry")}</b><small>${L("在伙伴旁显示紧凑的额度与状态指示", "Show compact quota & status indicators alongside companion")}</small></div>
            ${sw("toggle-pref", s.showPetTelemetry !== false, 'data-k="showPetTelemetry"')}</div>
          ${themes.length ? `<div class="sc-row"><div class="grow"><b>${L("伙伴外观主题", "Companion theme")}</b></div>
            <select class="inp compact" data-sc-change="petTheme">${themes.map(th => `<option value="${esc(th.id)}" ${th.id === curTheme ? "selected" : ""}>${esc(th.name)}</option>`).join("")}</select></div>` : ""}
          <div class="sc-row"><div class="grow"><b>${L("伙伴尺寸", "Companion size")}</b></div>
            ${seg("pet-size", [["P:8", L("小", "Small"), sizeVal === "P:8"], ["P:10", L("中", "Medium"), sizeVal === "P:10"], ["P:13", L("大", "Large"), sizeVal === "P:13"]])}</div>
          <div class="sc-row"><div class="grow"><b>${L("跨显示器保持尺寸", "Keep size across displays")}</b></div>
            ${sw("toggle-pref", s.keepSizeAcrossDisplays === true, 'data-k="keepSizeAcrossDisplays"')}</div>
          <div class="sc-row"><div class="grow"><b>${L("始终置顶", "Always on top")}</b></div>
            ${sw("toggle-pref", s.petAlwaysOnTop !== false, 'data-k="petAlwaysOnTop"')}</div>
          <div class="sc-row"><div class="grow"><b>${L("全屏应用时自动隐藏", "Auto-hide in fullscreen")}</b></div>
            ${sw("toggle-pref", s.fullscreenAutoHide !== false, 'data-k="fullscreenAutoHide"')}</div>
          <div class="sc-row"><div class="grow"><b>${L("重置伙伴位置", "Recover companion position")}</b><small>${L("当伙伴移出屏幕边界时将其召回主屏幕", "Bring companion back onto the primary display")}</small></div>
            <button type="button" class="btn sm" data-sc="recover-pet">${L("找回位置", "Recover")}</button></div>
        </div>
      </div>`;
  }

  function renderNetwork() {
    const net = bundle?.network;
    const ssh = bundle?.remoteSsh || [];
    const about = bundle?.about || {};
    const phaseMap = {
      off: ["", L("远程访问已关闭", "Remote access is off")],
      online: ["ok", L("Relay 已连接", "Relay connected")],
      connecting: ["acc", L("正在连接 Relay", "Connecting to Relay")],
      reconnecting: ["warn", L("正在重连 Relay", "Reconnecting to Relay")],
      storage_error: ["danger", L("无法读取连接设置", "Connection settings unreadable")],
    };
    const [pCls, pTxt] = phaseMap[net?.phase] || ["", net?.phase || L("未启用", "Off")];
    const scopes = SCOPE_INFO();
    const pendingHtml = net?.pending ? `<div class="sc-card" style="border-color:var(--warn)">
      <div class="frow"><b>${L("待批准的设备配对", "Pending pairing request")}</b><span class="badge warn">${esc(net.pending.name)}</span></div>
      <small>${L("指纹", "Fingerprint")}: <code>${esc(net.pending.fingerprint)}</code></small>
      <div style="display:flex;flex-direction:column;gap:2px">${(net.availableScopes || []).map(sc => {
        const [title, desc] = scopes[sc] || [sc, ""];
        return `<label class="chk"><input type="checkbox" name="netScope" value="${esc(sc)}" ${["read", "chat"].includes(sc) ? "checked" : ""}><span><b>${esc(title)}</b>${desc ? `<small>${esc(desc)}</small>` : ""}</span></label>`;
      }).join("")}</div>
      <div class="row" style="justify-content:flex-end">
        <button type="button" class="btn sm" data-sc="net-reject" data-id="${esc(net.pending.id)}">${L("拒绝", "Reject")}</button>
        <button type="button" class="btn pri sm" data-sc="net-approve" data-id="${esc(net.pending.id)}">${L("检查并批准", "Review & approve")}</button>
      </div>
    </div>` : "";
    const codeActive = networkCode && networkCode.expiresAt > Date.now() && net?.enabled && !net?.pending;
    return `
      <div>
        <div class="sc-group-h">${L("当前设备", "This device")}</div>
        <div class="sc-group">
          <div class="sc-row">${ic("monitor", 18)}<div class="grow"><b>${esc(about.platform === "darwin" ? "macOS" : about.platform || "Desktop")} · ${esc(about.arch || "")}</b>
            <small>${net?.deviceId ? L("设备 ID：", "Device ID: ") + esc(net.deviceId) : L("本机运行", "Running locally")}</small></div>
            <span class="badge ok">${L("在线", "Online")}</span></div>
        </div>
      </div>
      <div>
        <div class="sc-group-h"><span>Character Network · ${L("远程访问与配对", "Remote access & pairing")}</span><span class="badge ${pCls}">${esc(pTxt)}</span></div>
        ${net ? `<div class="sc-card">
          <div class="fld"><label>Relay URL</label><input class="inp" id="scNetRelay" type="url" value="${esc(net.relay || "")}" placeholder="https://relay.example.com"></div>
          <div class="frow">
            <label class="chk" style="padding:0"><input type="checkbox" id="scNetEnabled" ${net.enabled ? "checked" : ""}><span>${L("启用远程访问", "Enable remote access")}</span></label>
            <div class="row">
              ${net.phase === "online" ? `<button type="button" class="btn sm" data-sc="net-invite">${L("生成配对码", "Create pairing code")}</button>` : ""}
              <button type="button" class="btn pri sm" data-sc="net-save">${L("保存连接", "Save connection")}</button>
            </div>
          </div>
          ${codeActive ? `<div class="sc-row" style="padding:10px 12px;border-radius:10px;background:var(--accent-soft);border:1px solid var(--accent-ring)">
            <div class="grow"><small>${L("配对码（5 分钟内有效）", "Pairing code (expires in 5m)")}</small><b style="font:600 15px var(--font-mono)">${esc(networkCode.code)}</b></div>
          </div>` : ""}
        </div>` : `<p class="note">${L("Character Network 当前不可用。", "Character Network is unavailable.")}</p>`}
        ${pendingHtml}
        ${net?.clients?.length ? `<div class="sc-group" style="margin-top:10px">${net.clients.map(c => `<div class="sc-row">
          <div class="grow"><b>${esc(c.name)}</b><small>${esc((c.scopes || []).map(k => (scopes[k]?.[0] || k)).join("、"))}</small></div>
          <button type="button" class="btn sm danger" data-sc="net-revoke" data-id="${esc(c.id)}">${L("撤销", "Revoke")}</button>
        </div>`).join("")}</div>` : ""}
      </div>
      <div>
        <div class="sc-group-h">Remote SSH</div>
        <div class="sc-group">
          ${ssh.length ? ssh.map(h => `<div class="sc-row"><div class="grow"><b>${esc(h.name || h.host || h.id)}</b><small>${esc(h.state || h.status || "")}</small></div></div>`).join("")
            : `<div class="sc-row"><div class="grow"><b>${L("暂无远程 SSH 主机", "No Remote SSH hosts")}</b><small>${L("当前未配置后台 SSH 隧道。", "No background SSH tunnels configured.")}</small></div></div>`}
        </div>
      </div>`;
  }

  function renderData() {
    const about = bundle?.about || {};
    return `
      <div>
        <div class="sc-group-h">${L("本地数据目录", "Local data storage")}</div>
        <div class="sc-group">
          <div class="sc-row"><div class="grow"><b>${L("应用数据目录", "Local data folder")}</b><small>${esc(about.userData || "")}</small></div>
            <button type="button" class="btn sm" data-sc="open-data">${L("打开目录", "Open folder")}</button></div>
          <div class="sc-row"><div class="grow"><b>${L("Chrome 额度扩展目录", "Chrome extension folder")}</b><small>${L("用于配合读取本机浏览器订阅额度快照的扩展文件", "Companion extension files for reading local browser quota snapshots")}</small></div>
            <button type="button" class="btn sm" data-sc="open-ext">${L("打开目录", "Open folder")}</button></div>
        </div>
        <p class="note">${L("所有项目架构、运行记录、记忆与加密凭据均存储在本地设备。API Key 使用系统钥匙串加密。", "All projects, run logs, memories and encrypted credentials stay local on this device.")}</p>
      </div>`;
  }

  function renderAbout() {
    const a = bundle?.about || {};
    return `
      <div class="sc-card">
        <div class="card-top"><span class="logo" style="width:36px;height:36px;font-size:17px">C</span>
          <div class="grow"><b style="font-size:15px">Character OS</b><small style="display:block">${L("版本", "Version")} ${esc(a.version || "—")} · ${esc(a.license || "AGPL-3.0-only")}</small></div></div>
        <p class="note" style="margin:0">${L("以多智能体组织画布为核心的软件工厂操作系统。支持 Codex、Antigravity 与 API Agent 混合协作、独立审计与版本化治理。", "Hybrid multi-agent Software Factory centered on the organization canvas, with governed execution, auditing and versioned workflows.")}</p>
        <div class="kv"><span>Electron</span><strong>${esc(a.electron || "—")}</strong></div>
        <div class="kv"><span>${L("运行平台", "Platform")}</span><strong>${esc((a.platform || "") + " / " + (a.arch || ""))}</strong></div>
        <div class="row" style="margin-top:6px">
          <button type="button" class="btn sm" data-sc="open-help">${ic("help", 14)}${L("查看概念说明", "View concepts")}</button>
        </div>
      </div>`;
  }

  function render() {
    const el = host();
    if (!el) return;
    if (!open) { el.classList.remove("open"); el.innerHTML = ""; return; }
    const scroll = el.querySelector(".sc-body")?.scrollTop || 0;
    const s = bundle?.snapshot || {};
    const tabItem = TABS().find(x => x[0] === tab) || TABS()[0];
    let content = "";
    if (!bundle && tab !== "tools") {
      content = `<p class="note">${L("正在加载设置…", "Loading settings…")}</p>`;
    } else {
      switch (tab) {
        case "general": content = renderGeneral(s); break;
        case "models": content = renderModels(); break;
        case "agents": content = renderAgents(s); break;
        case "tools": content = renderTools(); break;
        case "memory": content = renderMemory(); break;
        case "companion": content = renderCompanion(s); break;
        case "network": content = renderNetwork(); break;
        case "data": content = renderData(); break;
        case "about": content = renderAbout(); break;
      }
    }
    el.classList.add("open");
    el.innerHTML = `<div class="scrim" data-sc="close"></div>
      <section class="settings-center" role="dialog" aria-modal="true" aria-label="${esc(L("设置", "Settings"))}" tabindex="-1">
        <nav class="sc-nav" aria-label="${esc(L("设置分类", "Settings categories"))}">
          <div class="sc-nav-title">${L("设置", "Settings")}</div>
          ${TABS().map(([id, glyph, label]) =>
            `<button type="button" class="sc-tab ${tab === id ? "on" : ""}" data-sc="tab" data-v="${id}">${ic(glyph, 16)}<span>${esc(label)}</span></button>`).join("")}
        </nav>
        <div class="sc-main">
          <header class="sc-head">
            <div><h2>${esc(tabItem[2])}</h2></div>
            <button type="button" class="icon-btn" data-sc="close" aria-label="${esc(L("关闭", "Close"))}">${ic("x", 16)}</button>
          </header>
          <div class="sc-body">${content}</div>
        </div>
      </section>`;
    const bodyEl = el.querySelector(".sc-body");
    if (bodyEl) bodyEl.scrollTop = scroll;
  }

  async function onAction(act, target) {
    if (act === "close") return close();
    if (act === "tab" || act === "goto") {
      tab = target.dataset.v; modelEditor = null;
      render();
      if (tab === "agents" || tab === "models" || tab === "network") { await load(tab === "agents" || tab === "models"); if (open) render(); }
      return;
    }
    if (act === "tool-tab") { toolTab = target.dataset.v; return render(); }
    if (act === "open-project-perms") { close(); return runStudioAction("settings"); }
    if (act === "open-help") { close(); return openHelp(); }
    if (act === "theme") { await onTheme(target.dataset.v); render(); return; }
    if (act === "lang") { await onLang(target.dataset.v); await load(false); if (open) render(); return; }
    if (act === "toggle-pref" || act === "toggle-pref-inv") {
      const k = target.dataset.k;
      const wasOn = target.getAttribute("aria-checked") === "true";
      const value = act === "toggle-pref-inv" ? wasOn : !wasOn;
      const res = await call("settings-update", { key: k, value });
      if (res?.snapshot && bundle) bundle.snapshot = res.snapshot;
      return render();
    }
    if (act === "exec-mode") {
      const res = await call("settings-update", { key: "agentExecutionMode", value: target.dataset.v });
      if (res?.snapshot && bundle) bundle.snapshot = res.snapshot;
      return render();
    }
    if (act === "rescan-agents") { await load(true, true); notify(L("已刷新客户端检测", "Client scan refreshed")); return render(); }
    if (act === "launch-client") {
      await call("settings-command", { action: "launchClient", payload: { id: target.dataset.id } });
      notify(L("正在启动客户端…", "Launching client…"));
      setTimeout(async () => { if (open) { await load(true); render(); } }, 1500);
      return;
    }
    if (act === "agent-toggle") {
      await call("settings-command", { action: "setAgentFlag", payload: { agentId: target.dataset.id, flag: "enabled", value: target.dataset.on !== "1" } });
      await load(true); return render();
    }
    if (act === "agent-hook") {
      const installed = target.dataset.inst === "1";
      if (installed && !window.confirm(L("确定要卸载该智能体的本机观测集成吗？", "Uninstall local observation integration for this agent?"))) return;
      await call("settings-command", { action: installed ? "uninstallAgentIntegration" : "installAgentIntegration", payload: { agentId: target.dataset.id } });
      await load(true); return render();
    }
    if (act === "codex-perm") {
      await call("settings-command", { action: "setAgentPermissionMode", payload: { agentId: "codex", mode: target.dataset.v } });
      await load(false); return render();
    }
    if (act === "perm-auto") {
      const mode = target.dataset.v;
      if (mode !== "off") {
        const msg = mode === "unattended"
          ? L("开启「无人值守」将自动放行可处理的审批请求（包含未知工具），请确认风险。", "Unattended mode auto-approves requests including unknown tools. Continue?")
          : L("开启「常规工具」将自动放行已知安全工具请求，请确认。", "Auto-tools mode auto-approves known built-in tools. Continue?");
        if (!window.confirm(msg)) return;
      }
      await call("settings-command", { action: "setPermissionAutomationMode", payload: { mode, confirmed: mode !== "off" } });
      await load(false); return render();
    }
    if (act === "cu-refresh") { await load(false); return render(); }
    if (act === "cu-open") { await call("settings-command", { action: "openComputerUsePermission", payload: { kind: target.dataset.v } }); return; }
    if (act === "cu-stop") { await call("settings-command", { action: "stopComputerUse" }); notify(L("已停止计算机控制", "Computer Use stopped")); return; }
    if (act === "pet-size") { await call("settings-command", { action: "resizePet", payload: target.dataset.v }); await load(false); return render(); }
    if (act === "recover-pet") { await call("settings-command", { action: "recoverPetPosition" }); notify(L("已召回桌面伙伴", "Companion recovered")); return; }
    if (act === "open-data") { await call("settings-command", { action: "openLocalDataFolder" }); return; }
    if (act === "open-ext") { await call("settings-command", { action: "openChromeExtensionFolder" }); return; }

    // Models & API
    if (act === "model-new") {
      modelEditor = { id: "", preset: "deepseek", name: "DeepSeek", baseUrl: "https://api.deepseek.com/v1", model: "deepseek-chat", apiKey: "", clearKey: false, effort: "", systemPrompt: "", imageInput: false, hasKey: false, supportedEfforts: [], discovered: [], testMsg: "", testErr: "" };
      try {
        const pr = await call("settings-models", { op: "preview", payload: { baseUrl: modelEditor.baseUrl, model: modelEditor.model } });
        modelEditor.supportedEfforts = pr?.capabilities?.levels || [];
      } catch {}
      return render();
    }
    if (act === "model-edit") {
      const m = (bundle?.models?.list || []).find(x => x.id === target.dataset.id);
      if (!m) return;
      modelEditor = { id: m.id, preset: "custom", name: m.name || "", baseUrl: m.baseUrl || "", model: m.model || "", apiKey: "", clearKey: false, effort: m.profileEffort || m.effort || "", systemPrompt: m.systemPrompt || "", imageInput: m.imageInput === true, hasKey: Boolean(m.hasKey), supportedEfforts: m.supportedEfforts || [], discovered: [], testMsg: "", testErr: "" };
      return render();
    }
    if (act === "model-back") { modelEditor = null; return render(); }
    if (act === "model-preset") {
      modelEditor.preset = target.dataset.v;
      if (target.dataset.url) modelEditor.baseUrl = target.dataset.url;
      if (target.dataset.model) { modelEditor.model = target.dataset.model; if (!modelEditor.id) modelEditor.name = target.textContent.trim(); }
      modelEditor.testMsg = ""; modelEditor.testErr = "";
      try {
        const pr = await call("settings-models", { op: "preview", payload: { id: modelEditor.id, baseUrl: modelEditor.baseUrl, model: modelEditor.model } });
        modelEditor.supportedEfforts = pr?.capabilities?.levels || [];
      } catch { modelEditor.supportedEfforts = []; }
      return render();
    }
    if (act === "model-pick-id") {
      modelEditor.model = target.dataset.v;
      try {
        const pr = await call("settings-models", { op: "preview", payload: { id: modelEditor.id, baseUrl: modelEditor.baseUrl, model: modelEditor.model } });
        modelEditor.supportedEfforts = pr?.capabilities?.levels || [];
      } catch {}
      return render();
    }
    if (act === "model-vision") { modelEditor.imageInput = !modelEditor.imageInput; return render(); }
    if (act === "model-discover") {
      modelEditor.busy = "discover"; modelEditor.testErr = ""; render();
      try {
        const res = await call("settings-models", { op: "discover", payload: { id: modelEditor.id || undefined, baseUrl: modelEditor.baseUrl, apiKey: modelEditor.apiKey, clearKey: false } });
        modelEditor.discovered = res?.models || [];
        if (!modelEditor.discovered.length) modelEditor.testErr = L("未发现可用模型，请手动输入模型 ID。", "No models returned; enter a Model ID manually.");
      } catch (e) { modelEditor.testErr = e.message; }
      modelEditor.busy = ""; return render();
    }
    if (act === "model-test") {
      modelEditor.busy = "test"; modelEditor.testMsg = ""; modelEditor.testErr = ""; render();
      try {
        const res = await call("settings-models", { op: "test", payload: { id: modelEditor.id || undefined, baseUrl: modelEditor.baseUrl, apiKey: modelEditor.apiKey, model: modelEditor.model, effort: modelEditor.effort, clearKey: false } });
        modelEditor.testMsg = L("连接测试通过 · 返回模型：", "Connection verified · ") + (res?.model || modelEditor.model);
      } catch (e) { modelEditor.testErr = e.message; }
      modelEditor.busy = ""; return render();
    }
    if (act === "model-save") {
      modelEditor.busy = "save"; modelEditor.testErr = ""; render();
      try {
        await call("settings-models", { op: "save", payload: {
          id: modelEditor.id || undefined, name: modelEditor.name, baseUrl: modelEditor.baseUrl,
          model: modelEditor.model, apiKey: modelEditor.apiKey, clearKey: false,
          effort: modelEditor.effort, systemPrompt: modelEditor.systemPrompt || "", imageInput: modelEditor.imageInput === true,
        } });
        modelEditor = null;
        await load(false);
        await refresh();
        notify(L("模型配置已保存", "Model profile saved"));
      } catch (e) { modelEditor.testErr = e.message; modelEditor.busy = ""; }
      return render();
    }
    if (act === "model-default") {
      await call("settings-models", { op: "default", payload: { id: target.dataset.id } });
      await load(false); await refresh(); notify(L("已设为默认模型", "Default model updated")); return render();
    }
    if (act === "model-delete") {
      if (!window.confirm(L("确认删除该 API 模型配置？已保存的密钥也会移除。", "Delete this model profile and its stored key?"))) return;
      await call("settings-models", { op: "delete", payload: { id: target.dataset.id, confirmed: true } });
      await load(false); await refresh(); notify(L("已删除模型配置", "Model profile deleted")); return render();
    }

    // Memory
    if (act === "mem-save-id") {
      const payload = {
        name: document.getElementById("scMemName")?.value || "",
        userRelationship: document.getElementById("scMemRel")?.value || "",
        persona: document.getElementById("scMemPersona")?.value || "",
        speakingStyle: document.getElementById("scMemStyle")?.value || "",
        principles: document.getElementById("scMemPrin")?.value || "",
      };
      await call("settings-memory", { op: "save-identity", payload });
      await load(false); notify(L("角色设定已保存", "Character identity saved")); return render();
    }
    if (act === "mem-toggle") {
      const k = target.dataset.k;
      const curVal = bundle?.memory?.settings?.[k] !== false;
      await call("settings-memory", { op: "save-settings", payload: { [k]: !curVal } });
      await load(false); notify(L("记忆设置已更新", "Memory settings updated")); return render();
    }
    if (act === "mem-mode") {
      await call("settings-memory", { op: "save-settings", payload: { extractionMode: target.dataset.v } });
      await load(false); notify(L("提取模式已更新", "Extraction mode updated")); return render();
    }
    if (act === "mem-consolidate") {
      const res = await call("settings-memory", { op: "consolidate" });
      notify(L(`整理完成：升级 ${res?.promotedCount || 0} 条，合并 ${res?.mergedCount || 0} 条，归档 ${res?.archivedCount || 0} 条`,
        `Consolidated: ${res?.promotedCount || 0} promoted, ${res?.mergedCount || 0} merged, ${res?.archivedCount || 0} archived`));
      return;
    }
    if (act === "mem-export") {
      const res = await call("settings-memory", { op: "export" });
      if (res?.status === "ok" && !res.cancelled) notify(L("记忆数据包已导出", "Memories exported"));
      return;
    }
    if (act === "mem-open") { close(); await call("settings-memory", { op: "open-workspace" }); return; }

    // Network
    if (act === "net-save") {
      const relay = document.getElementById("scNetRelay")?.value.trim() || "";
      const enabled = document.getElementById("scNetEnabled")?.checked === true;
      const res = await call("settings-network", { action: "configure", payload: { relay, enabled } });
      if (bundle && res?.data) bundle.network = res.data;
      notify(L("远程连接设置已保存", "Connection settings saved")); return render();
    }
    if (act === "net-invite") {
      const res = await call("settings-network", { action: "invite" });
      if (res?.data?.code) { networkCode = res.data; notify(L("配对码五分钟内有效", "Pairing code expires in 5 minutes")); }
      return render();
    }
    if (act === "net-approve" || act === "net-reject") {
      const scopes = Array.from(document.querySelectorAll('#settingsOverlay input[name="netScope"]:checked')).map(x => x.value);
      const res = await call("settings-network", { action: "decide", payload: { id: target.dataset.id, approved: act === "net-approve", scopes } });
      if (bundle && res?.data) bundle.network = res.data;
      return render();
    }
    if (act === "net-revoke") {
      const res = await call("settings-network", { action: "revoke", payload: { id: target.dataset.id } });
      if (bundle && res?.data) bundle.network = res.data;
      notify(L("已撤销设备访问权限", "Client access revoked")); return render();
    }

    // Project MCP inside Tools & MCP
    if (act === "mcp-connect") { await runStudioAction("obsMcpConnect"); await load(false); return render(); }
    if (act === "mcp-refresh") { await runStudioAction("obsMcpRefresh", target.dataset.id); await load(false); return render(); }
    if (act === "mcp-disconnect") { await runStudioAction("obsMcpDisconnect", target.dataset.id); await load(false); return render(); }
    if (act === "mcp-bind") { close(); return runStudioAction("obsMcpBind", target.dataset.id); }
  }

  document.addEventListener("click", async e => {
    const btn = e.target.closest("[data-sc]");
    if (!btn) return;
    if (btn.classList.contains("scrim") && e.target !== btn) return;
    e.preventDefault();
    try { await onAction(btn.dataset.sc, btn); } catch (err) { notify(err.message); }
  });
  document.addEventListener("input", e => {
    if (!open || !modelEditor) return;
    const k = e.target.dataset.scIn;
    if (!k) return;
    modelEditor[k] = e.target.value;
    if (k === "baseUrl" || k === "model") { modelEditor.testMsg = ""; modelEditor.testErr = ""; }
  });
  document.addEventListener("change", async e => {
    if (!open) return;
    const sc = e.target.dataset.scChange;
    if (!sc) return;
    try {
      if (sc === "startupModule") {
        const res = await call("settings-update", { key: "startupModule", value: e.target.value });
        if (res?.snapshot && bundle) bundle.snapshot = res.snapshot;
      } else if (sc === "petTheme") {
        await call("settings-command", { action: "setThemeSelection", payload: { themeId: e.target.value } });
        await load(false); render();
      }
    } catch (err) { notify(err.message); }
  });
  document.addEventListener("keydown", e => {
    if (open && e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); }
  }, true);

  return { show, close, isOpen: () => open, refreshIfOpen: async () => { if (open) { await load(false); render(); } } };
};
