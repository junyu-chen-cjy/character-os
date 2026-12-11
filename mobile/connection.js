"use strict";

const { createNetworkClient, pairDevice } = require("../src/network/character/client");
const { savePairing, readPairing, clearPairing, preference } = require("./storage");

/* global __RELAY__ */
const relay = __RELAY__;
const revoked = error => ["UNAUTHORIZED", "REVOKED"].includes(error?.code);
const ambiguous = error => ["DISCONNECTED", "CONNECTION_CLOSED", "TOKEN_EXPIRED", "OUTCOME_UNKNOWN", "RECONNECT_REQUIRED",
  "SERVICE_TIMEOUT", "HANDSHAKE_TIMEOUT", "TimeoutError", "TypeError"].includes(error?.code || error?.name);

const connectionLabels = {
  unpaired: "未配对", connecting: "正在连接", online: "Mac 在线", offline: "设备离线",
  network: "连接中断", revoked: "配对已失效", untrusted: "设备身份校验失败",
};

function network({ changed, received, lost }) {
  let client;
  let credentials;
  let eventController;
  let probing;
  let phase = "unpaired";
  let lastSeen;
  let lastChecked;
  let identity;
  let deviceSession = 0;

  function state() { return { phase, lastSeen, lastChecked, credentials, identity }; }
  function status(next) {
    const previous = phase;
    phase = next;
    changed(state(), previous);
  }

  function end() {
    deviceSession++;
    eventController?.abort();
    eventController = null;
    client?.close();
    client = credentials = identity = null;
    probing = null;
    lastSeen = lastChecked = null;
  }

  async function forget(next = "unpaired") {
    const old = credentials?.deviceId;
    end();
    if (old) for (const key of ["seen", "cursor", "chat"]) preference(key + "-" + old, null);
    status(next);
    await clearPairing();
  }

  function start(value) {
    end();
    if (value.relay !== relay) throw new Error("当前网站的 Relay 地址已变化，请重新配对。");
    credentials = value;
    client = createNetworkClient({ credentials });
    lastSeen = Number(preference("seen-" + value.deviceId)) || null;
    status("connecting");
    void probe();
  }

  async function restore() {
    const saved = await readPairing();
    if (!saved) return;
    if (saved.expiresAt <= Date.now()) await forget("revoked");
    else start(saved);
  }

  async function pair({ code, name, onFingerprint, signal }) {
    const value = await pairDevice({ relay, code, name, onFingerprint, signal });
    await savePairing(value);
    start(value);
  }

  function watch(target, generation) {
    const controller = new AbortController();
    eventController = controller;
    const key = "cursor-" + credentials.deviceId;
    void (async () => {
      try {
        for await (const event of target.events({ cursor: preference(key) || undefined, signal: controller.signal, reconnect: false })) {
          if (controller.signal.aborted || generation !== deviceSession) return;
          await received(event);
          if (event.id) preference(key, event.id);
        }
      } catch (error) {
        if (generation !== deviceSession || controller.signal.aborted) return;
        if (revoked(error)) { await forget("revoked"); return; }
        if (error.code === "DEVICE_AUTH_FAILED") { status("untrusted"); return; }
      } finally {
        if (eventController === controller) {
          eventController = null;
          if (phase === "online" && generation === deviceSession && !controller.signal.aborted) {
            status("connecting");
            lost();
            setTimeout(probe, 500);
          }
        }
      }
    })();
  }

  async function probe() {
    if (!client || probing || phase === "untrusted") return probing;
    const target = client;
    const generation = deviceSession;
    const work = (async () => {
      try {
        const [device] = await target.devices();
        if (generation !== deviceSession) return;
        lastChecked = Date.now();
        if (!device?.online) {
          eventController?.abort();
          status("offline");
          return;
        }
        const nextIdentity = (await target.request("GET", "/", { signal: AbortSignal.timeout(11_000) })).data;
        if (generation !== deviceSession) return;
        identity = nextIdentity;
        lastSeen = Date.now();
        preference("seen-" + credentials.deviceId, lastSeen);
        status("online");
        if (!eventController || eventController.signal.aborted) watch(target, generation);
      } catch (error) {
        if (generation !== deviceSession) return;
        if (revoked(error)) { await forget("revoked"); return; }
        eventController?.abort();
        status(error.code === "DEVICE_AUTH_FAILED" ? "untrusted" : "network");
      }
    })();
    probing = work;
    try { await work; } finally { if (probing === work) probing = null; }
  }

  async function request(method, path, options = {}) {
    const target = client;
    const generation = deviceSession;
    if (!target || phase !== "online") throw new Error("Mac 暂不可用。连接恢复后可继续。");
    try {
      const reply = await target.request(method, path, { ...options, signal: AbortSignal.timeout(50_000) });
      if (generation !== deviceSession) throw new Error("连接已更换，请重新载入。");
      return reply;
    } catch (error) {
      if (generation === deviceSession && revoked(error)) await forget("revoked");
      throw error;
    }
  }

  addEventListener("online", probe);
  addEventListener("offline", () => {
    if (client) { eventController?.abort(); status("network"); }
  });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) void probe(); });
  setInterval(() => { if (!document.hidden) void probe(); }, 12_000);

  return { pair, restore, probe, request, forget, state, matches: scope => Boolean(identity?.scopes.includes(scope)) };
}

module.exports = { network, connectionLabels, relay, ambiguous };
