"use strict";

(function exposeCharacterNetwork(root) {
  root.buildCharacterNetworkSettings = function buildCharacterNetworkSettings(lang) {
    const api = root.settingsAPI?.characterNetwork;
    if (!api) return null;
    const zh = /^zh/i.test(lang || "");
    const text = (en, cn) => zh ? cn : en;
    const scopeInfo = Object.freeze({
      read: {
        name: text("Status & chat reading", "状态与聊天读取"),
        desc: text("View device status, chats, Agent activity, projects, quotas, and usage.", "查看设备在线状态、聊天记录、Agent 状态、项目进度、额度与统计。"),
      },
      chat: {
        name: text("Chat & session model", "对话与会话模型"),
        desc: text("Send messages, stop generation, pick a chat model, and edit the latest turn.", "新建或继续聊天、停止生成、切换当前会话模型，以及修改最新一轮普通对话。"),
      },
      prepare: {
        name: text("Prepare projects & delegations", "准备项目与委托"),
        desc: text("Draft background projects or delegations and create confirmation cards.", "提交后台自主项目或 Agent 委托草稿并生成待确认的授权卡（不直接执行）。"),
      },
      approve: {
        name: text("Approve or reject execution", "批准或拒绝执行"),
        desc: text("Approve or reject verified background project and delegation cards.", "对已核验的后台项目或委托授权卡作出批准、拒绝决定。"),
      },
      control: {
        name: text("Project runtime control", "项目运行控制"),
        desc: text("Pause, resume, or cancel running projects, or stop task supervision.", "暂停、恢复或取消正在运行的自主项目，或停止任务监督。"),
      },
      memory: {
        name: text("Shared memory management", "共享记忆管理"),
        desc: text("Search, add, edit, or delete remotely shareable memories.", "检索、新增、编辑或删除允许远程访问的记忆，或将其设为仅 Mac 可见。"),
      },
      reports: {
        name: text("Work & project reports", "工作与项目报告"),
        desc: text("Read completed project reports, task reports, and chat task receipts.", "读取已完成项目、Agent 委托任务的工作报告及聊天中的任务回执正文。"),
      },
      preferences: {
        name: text("Global default model", "全局默认模型设置"),
        desc: text("Change the shared default model for new Character OS chats.", "更改 Mac 上 Character OS 新建会话共享的全局默认模型。"),
      },
      artifacts: {
        name: text("Verified deliverable downloads", "已核验交付物下载"),
        desc: text("Download unchanged verified deliverable files from completed projects.", "下载已完成项目中列入批准清单且未变更的交付文件（上限 2 MiB）。"),
      },
    });
    const scopeTitle = scope => scopeInfo[scope]?.name || scope;
    const panel = document.createElement("div");
    panel.className = "network-settings";

    function node(tag, value) {
      const item = document.createElement(tag);
      if (value) item.textContent = value;
      return item;
    }
    function button(label, act) {
      const item = node("button", label);
      item.className = "settings-button";
      item.type = "button";
      item.addEventListener("click", async () => {
        item.disabled = true;
        notice.textContent = "";
        try { await act(); } catch (error) { notice.textContent = error.message; }
        finally { item.disabled = false; }
      });
      return item;
    }
    async function call(action, payload) {
      const reply = await api(action, payload);
      if (reply?.status !== "ok") throw new Error(reply?.message || "Character Network is unavailable.");
      return reply.data;
    }
    const notice = node("p");
    notice.setAttribute("role", "status");
    const relay = node("input");
    relay.type = "url";
    relay.placeholder = "https://relay.example.com";
    relay.setAttribute("aria-label", "Relay URL");
    const enabled = node("input");
    enabled.type = "checkbox";
    const enableLabel = node("label");
    enableLabel.append(enabled, text("Remote access", "远程访问"));
    const status = node("p");
    status.setAttribute("role", "status");
    const device = node("p");
    const code = node("input");
    code.readOnly = true;
    code.hidden = true;
    code.setAttribute("aria-label", text("Pairing code", "配对码"));
    const pair = button(text("Create pairing code", "生成配对码"), async () => {
      const invite = await call("invite");
      code.value = invite.code;
      codeExpiry = invite.expiresAt;
      code.hidden = false;
      notice.textContent = text("Pairing code expires in five minutes.", "配对码五分钟后失效。");
    });
    const save = button(text("Save connection", "保存连接"), () => update("configure", { relay: relay.value.trim(), enabled: enabled.checked }));
    const rows = node("div");
    let initialized = false;
    let signature = "";
    let codeExpiry = 0;
    let revision = 0;

    function render(data, config = false) {
      if (!initialized || config) {
        relay.value = data.relay;
        enabled.checked = data.enabled;
        initialized = true;
      }
      if (codeExpiry <= Date.now() || data.pending || !data.enabled) { code.hidden = true; code.value = ""; }
      status.textContent = ({
        off: text("Remote access is off", "远程访问已关闭"),
        online: text("Relay connected", "Relay 已连接"),
        connecting: text("Connecting to Relay", "正在连接 Relay"),
        reconnecting: text("Reconnecting to Relay", "正在重连 Relay"),
        storage_error: text("Connection settings could not be read", "无法读取连接设置"),
      })[data.phase] || data.phase;
      device.textContent = data.deviceId ? text("Device ID ", "设备 ID ") + data.deviceId : "";
      pair.hidden = data.phase !== "online";
      const next = JSON.stringify([data.pending, data.clients]);
      if (signature === next) return;
      signature = next;
      rows.replaceChildren();
      if (data.pending) {
        const group = node("fieldset");
        group.append(node("legend", text("Pairing approval", "配对批准")),
          node("p", data.pending.name + " · " + data.pending.fingerprint));
        const scopes = new Map();
        for (const scope of data.availableScopes) {
          const info = scopeInfo[scope];
          const label = node("label");
          label.className = "network-scope-option";
          const input = node("input");
          input.type = "checkbox";
          input.checked = ["read", "chat"].includes(scope);
          input.setAttribute("aria-label", info ? `${info.name} (${scope})` : "Scope " + scope);
          const title = node("strong", scopeTitle(scope));
          label.append(input, title);
          if (info?.desc) {
            const detail = node("small", " — " + info.desc);
            label.append(detail);
          }
          scopes.set(scope, input);
          group.append(label);
        }
        group.append(
          button(text("Review and approve", "检查并批准"), () => update("decide", { id: data.pending.id, approved: true,
            scopes: [...scopes].filter(([, input]) => input.checked).map(([scope]) => scope) })),
          button(text("Reject", "拒绝"), () => update("decide", { id: data.pending.id, approved: false })),
        );
        rows.append(group);
      }
      for (const client of data.clients) {
        const row = node("div");
        row.className = "network-client-row";
        row.append(node("span", client.name + " · " + client.scopes.map(scopeTitle).join(text(", ", "、"))),
          button(text("Revoke", "撤销"), () => update("revoke", { id: client.id })));
        rows.append(row);
      }
    }
    async function update(action, payload) {
      const request = ++revision;
      updating = true;
      try {
        const data = await call(action, payload);
        if (request === revision && panel.isConnected) render(data, action === "configure");
      } finally {
        if (request === revision) updating = false;
      }
    }
    let updating = false;
    async function poll() {
      if (!panel.isConnected) return;
      const request = revision;
      try {
        const data = await call("status");
        if (!updating && request === revision && panel.isConnected) render(data);
      } catch (error) {
        if (request === revision) notice.textContent = error.message;
      } finally {
        if (panel.isConnected) setTimeout(poll, 1000);
      }
    }
    panel.append(relay, enableLabel, save, status, device, pair, code, rows, notice);
    setTimeout(poll, 0);
    return panel;
  };
})(window);
