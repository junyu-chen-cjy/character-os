"use strict";

(function exposeCharacterNetwork(root) {
  root.buildCharacterNetworkSettings = function buildCharacterNetworkSettings(lang) {
    const api = root.settingsAPI?.characterNetwork;
    if (!api) return null;
    const zh = /^zh/i.test(lang || "");
    const text = (en, cn) => zh ? cn : en;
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
          const label = node("label");
          const input = node("input");
          input.type = "checkbox";
          input.checked = ["read", "chat"].includes(scope);
          input.setAttribute("aria-label", "Scope " + scope);
          label.append(input, scope);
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
        row.append(node("span", client.name + " · " + client.scopes.join(", ")),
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
