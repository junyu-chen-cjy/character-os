"use strict";

const { createHash, timingSafeEqual } = require("node:crypto");
const http = require("node:http");
const https = require("node:https");
const fs = require("node:fs");
const path = require("node:path");
const { WebSocketServer } = require("ws");
const { openRelayStore } = require("./store");
const {
  MAX_FRAME, INVITE_TTL, REFRESH_TTL, ACCESS_TTL, MAX_CLIENTS, id, secret, validId, validSecret, validHash,
} = require("../src/network/character/protocol");

const MAX_SOCKETS = 128;
const MAX_DEVICES = 16;
const MAX_ACCESS = 512;
const hash = value => createHash("sha256").update(value).digest("hex");
const isBox = box => typeof box === "string" && box.length <= MAX_FRAME && box.startsWith("eyJ");
const validFuture = (at, now, maximum) => Number.isSafeInteger(at) && at > now && at <= now + maximum + 5000;

function openRelay({ directory, allowedDevices = [], localTest = false, tls = null, publicOrigin = null, webOrigin = null,
  now = Date.now, accessTtl = ACCESS_TTL } = {}) {
  const allow = new Set(allowedDevices);
  if (allow.size > MAX_DEVICES || [...allow].some(value => !validHash(value))) throw new Error("Invalid device allowlist.");
  if (!localTest && (!allow.size || !publicOrigin || new URL(publicOrigin).protocol !== "https:" ||
      new URL(publicOrigin).origin !== publicOrigin)) throw new Error("Production requires an HTTPS origin and device allowlist.");
  if (webOrigin) {
    const url = new URL(webOrigin);
    if (url.origin !== webOrigin || (url.protocol !== "https:" &&
        !(localTest && url.protocol === "http:" && url.hostname === "127.0.0.1"))) {
      throw new Error("The mobile web origin must be one exact HTTPS origin.");
    }
  }
  const store = openRelayStore(directory);
  const devices = new Map();
  const links = new Map();
  const access = new Map();
  const rate = new Map();
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_FRAME, perMessageDeflate: false });
  const server = tls ? https.createServer(tls) : http.createServer();
  server.requestTimeout = 12_000;
  server.headersTimeout = 8000;
  server.maxHeadersCount = 32;
  server.maxConnections = 256;

  function permit(address, group, cap) {
    const key = address + ":" + group;
    let slot = rate.get(key);
    if (!slot || slot.until <= now()) {
      if (rate.size >= 1024) return false;
      slot = { used: 0, until: now() + 60_000 };
      rate.set(key, slot);
    }
    return ++slot.used <= cap;
  }

  function send(socket, message) {
    if (socket.readyState !== 1) return false;
    if (socket.bufferedAmount > 2 * 1024 * 1024) {
      socket.terminate();
      return false;
    }
    socket.send(JSON.stringify(message), error => { if (error) socket.terminate(); });
    return true;
  }

  function online(deviceId) {
    const device = devices.get(deviceId);
    return device?.synced && device.ws.readyState === 1 ? device : null;
  }

  function removeLink(link) {
    if (!links.delete(link.id)) return;
    link.device.links.delete(link.id);
    if (link.kind === "client") send(link.device.ws, { type: "leave", link: link.id });
    else send(link.device.ws, { type: "pairGone", link: link.id });
  }

  function deny(socket, code) {
    if (socket.readyState === 1) {
      send(socket, { type: "error", code });
      socket.close(1008);
    }
  }

  function credential(token) {
    if (!validSecret(token)) return null;
    const row = access.get(hash(token));
    if (!row || row.until <= now()) return null;
    const stored = store.get(row.deviceId, row.clientId);
    return stored?.hash === row.hash && stored.expiresAt > now() ? row : null;
  }

  function sendJson(res, status, value) {
    res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff" });
    res.end(JSON.stringify(value));
  }

  function sendError(res, status, code) { sendJson(res, status, { error: { code } }); }

  function originAllowed(req) {
    return !req.headers.origin || req.headers.origin === publicOrigin ||
      (localTest && req.headers.origin === "http://127.0.0.1:" + req.socket.localPort);
  }

  async function handleHttp(req, res) {
    const mobile = webOrigin && req.headers.origin === webOrigin;
    if (!mobile && !originAllowed(req)) return sendError(res, 403, "ORIGIN_DENIED");
    const contract = req.url === "/v1/token" ? { method: "POST", header: "content-type" }
      : req.url === "/v1/devices" ? { method: "GET", header: "authorization" } : null;
    if (mobile && contract && (req.method === contract.method || req.method === "OPTIONS")) {
      res.setHeader("Vary", "Origin, Access-Control-Request-Method, Access-Control-Request-Headers");
      if (req.method === contract.method) res.setHeader("Access-Control-Allow-Origin", webOrigin);
    }
    if (req.method === "GET" && req.url === "/healthz") return sendJson(res, 200, { status: "ok", version: 1 });
    if (!permit(req.socket.remoteAddress, "http", 120)) return sendError(res, 429, "RATE_LIMIT");
    if (mobile && contract) {
      if (req.method === "OPTIONS") {
        if (req.headers["access-control-request-method"] !== contract.method ||
            req.headers["access-control-request-headers"]?.trim().toLowerCase() !== contract.header) {
          return sendError(res, 403, "PREFLIGHT_DENIED");
        }
        res.writeHead(204, { "Access-Control-Allow-Origin": webOrigin, "Access-Control-Allow-Methods": contract.method,
          "Access-Control-Allow-Headers": contract.header, "Access-Control-Max-Age": "600" });
        return res.end();
      }
    }
    if (req.method === "GET" && req.url === "/v1/devices") {
      const row = credential(req.headers.authorization?.replace(/^Bearer /, ""));
      if (!row) return sendError(res, 401, "UNAUTHORIZED");
      return sendJson(res, 200, { devices: [{ id: row.deviceId, online: Boolean(online(row.deviceId)) }] });
    }
    if (req.method !== "POST" || req.url !== "/v1/token") return sendError(res, 404, "NOT_FOUND");
    if (!/^application\/json(?:;|$)/i.test(req.headers["content-type"] || "")) return sendError(res, 415, "JSON_REQUIRED");
    const chunks = [];
    let size = 0;
    const bodyTimer = setTimeout(() => req.destroy(), 8000);
    try {
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 4096) return req.destroy();
        chunks.push(chunk);
      }
      let input;
      try { input = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { return sendError(res, 400, "INVALID_JSON"); }
      const { deviceId, clientId, refresh } = input || {};
      if (!validHash(deviceId) || !validId(clientId) || !validSecret(refresh)) return sendError(res, 401, "UNAUTHORIZED");
      const stored = store.get(deviceId, clientId);
      const digest = hash(refresh);
      if (!stored || stored.expiresAt <= now() || !timingSafeEqual(Buffer.from(stored.hash), Buffer.from(digest))) {
        return sendError(res, 401, "UNAUTHORIZED");
      }
      for (const [key, row] of access) if (row.until <= now()) access.delete(key);
      if (access.size >= MAX_ACCESS) return sendError(res, 429, "RATE_LIMIT");
      const token = secret();
      const until = Math.min(now() + accessTtl, stored.expiresAt);
      access.set(hash(token), { until, deviceId, clientId, hash: digest });
      sendJson(res, 200, { token, expiresAt: until });
    } finally {
      clearTimeout(bodyTimer);
    }
  }

  server.on("request", (req, res) => {
    void handleHttp(req, res).catch(() => {
      if (!res.headersSent && !res.destroyed) sendError(res, 500, "RELAY_ERROR");
      else res.destroy();
    });
  });
  server.on("upgrade", (req, socket, head) => {
    const mobile = webOrigin && req.headers.origin === webOrigin;
    if (req.url !== "/v1/connect" || (!mobile && !originAllowed(req)) || wss.clients.size >= MAX_SOCKETS ||
        !permit(req.socket.remoteAddress, "ws", 120)) {
      socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      return;
    }
    wss.handleUpgrade(req, socket, head, ws => wss.emit("connection", ws));
  });

  function validRow(row) {
    return row && validId(row.id) && validHash(row.hash) && validFuture(row.expiresAt, now(), REFRESH_TTL);
  }

  function handleDevice(device, message) {
    if (devices.get(device.id) !== device) return deny(device.ws, "DEVICE_REPLACED");
    const type = message.type;
    if (type === "sync") {
      const rows = message.clients;
      if (!Array.isArray(rows) || rows.length > MAX_CLIENTS || !rows.every(validRow) ||
          new Set(rows.map(row => row.id)).size !== rows.length) return deny(device.ws, "BAD_SYNC");
      store.sync(device.id, rows);
      device.synced = true;
      for (const linkId of device.links) {
        const link = links.get(linkId);
        if (link?.kind === "client" && !rows.some(row => row.id === link.clientId && row.hash === link.hash)) {
          deny(link.ws, "REVOKED");
          removeLink(link);
        }
      }
      return send(device.ws, { type: "synced", deviceId: device.id });
    }
    if (!device.synced) return deny(device.ws, "SYNC_REQUIRED");
    if (type === "invite") {
      if (!validId(message.inviteId) || !validFuture(message.expiresAt, now(), INVITE_TTL)) return deny(device.ws, "BAD_INVITE");
      device.invite = { id: message.inviteId, expiresAt: message.expiresAt };
      return send(device.ws, { type: "inviteReady", inviteId: message.inviteId });
    }
    const link = links.get(message.link);
    if (!link || link.device !== device) return;
    if (type === "pairResult" && link.kind === "pair") {
      if (message.client && !validRow(message.client)) return deny(device.ws, "BAD_PAIRING");
      if (!isBox(message.box) || link.until <= now()) return deny(link.ws, "PAIR_EXPIRED");
      if (message.client) store.add(device.id, message.client);
      send(link.ws, { type: "paired", box: message.box });
      removeLink(link);
      return;
    }
    if (type === "deliver" && link.kind === "client" && isBox(message.box)) {
      if (link.until <= now()) return deny(link.ws, "TOKEN_EXPIRED");
      return send(link.ws, { type: "frame", box: message.box });
    }
    if (type === "drop") {
      deny(link.ws, "CONNECTION_CLOSED");
      removeLink(link);
    }
  }

  function bind(ws, message) {
    if (message.type === "device") {
      if (!validSecret(message.token)) return null;
      const deviceId = hash(message.token);
      if ((!localTest || allow.size) && !allow.has(deviceId)) return null;
      const old = devices.get(deviceId);
      if (!old && devices.size >= MAX_DEVICES) return null;
      if (old) {
        for (const linkId of old.links) links.get(linkId)?.ws.terminate();
        old.ws.terminate();
      }
      const device = { id: deviceId, ws, links: new Set(), synced: false };
      devices.set(deviceId, device);
      send(ws, { type: "deviceReady", deviceId });
      return { kind: "device", device };
    }
    if (message.type === "pair") {
      const device = online(message.deviceId);
      if (!device || !device.invite || device.invite.id !== message.inviteId || device.invite.expiresAt <= now() || !isBox(message.box) ||
          device.links.size >= MAX_CLIENTS) {
        deny(ws, "PAIR_UNAVAILABLE");
        return null;
      }
      const link = { kind: "pair", id: id(), device, ws, until: device.invite.expiresAt };
      device.invite = null;
      links.set(link.id, link);
      device.links.add(link.id);
      send(device.ws, { type: "pair", link: link.id, inviteId: message.inviteId, box: message.box });
      return link;
    }
    if (message.type !== "client" || !validId(message.nonce)) return null;
    const row = credential(message.token);
    if (!row) return null;
    const device = online(row.deviceId);
    if (!device || device.links.size >= MAX_CLIENTS) {
      deny(ws, "DEVICE_UNAVAILABLE");
      return null;
    }
    const link = { kind: "client", id: id(), device, ws, ...row };
    links.set(link.id, link);
    device.links.add(link.id);
    send(device.ws, { type: "join", link: link.id, clientId: row.clientId, nonce: message.nonce });
    return link;
  }

  wss.on("connection", ws => {
    let binding;
    let count = 0;
    let windowEnd = now() + 10_000;
    ws.alive = true;
    const authTimer = setTimeout(() => deny(ws, "HELLO_REQUIRED"), 5000);
    ws.on("pong", () => { ws.alive = true; });
    ws.on("error", () => ws.terminate());
    ws.on("message", (bytes, binary) => {
      if (ws.readyState !== 1) return;
      if (windowEnd <= now()) { windowEnd = now() + 10_000; count = 0; }
      const limit = binding?.kind === "device" ? 2400 : 160;
      if (binary || ++count > limit) return deny(ws, "RATE_LIMIT");
      try {
        const message = JSON.parse(bytes.toString("utf8"));
        if (!message || typeof message.type !== "string") return deny(ws, "BAD_FRAME");
        if (!binding) {
          binding = bind(ws, message);
          if (!binding) return deny(ws, "UNAUTHORIZED");
          clearTimeout(authTimer);
          ws.binding = binding;
          return;
        }
        if (binding.kind === "device") return handleDevice(binding.device, message);
        if (binding.kind !== "client" || !links.has(binding.id) || binding.until <= now() ||
            message.type !== "frame" || !isBox(message.box)) return deny(ws, "BAD_FRAME");
        send(binding.device.ws, { type: "frame", link: binding.id, box: message.box });
      } catch {
        deny(ws, "RELAY_ERROR");
      }
    });
    ws.on("close", () => {
      clearTimeout(authTimer);
      if (!binding) return;
      if (binding.kind !== "device") return removeLink(binding);
      const device = binding.device;
      if (devices.get(device.id) === device) devices.delete(device.id);
      for (const linkId of device.links) links.get(linkId)?.ws.terminate();
    });
  });

  const heartbeat = setInterval(() => {
    const timestamp = now();
    for (const [key, row] of access) if (row.until <= timestamp) access.delete(key);
    for (const [key, row] of rate) if (row.until <= timestamp) rate.delete(key);
    try { store.prune(timestamp); } catch {}
    for (const ws of wss.clients) {
      if (!ws.alive || ws.binding?.until <= timestamp) { ws.terminate(); continue; }
      ws.alive = false;
      ws.ping();
    }
  }, 15_000);
  heartbeat.unref();

  async function close() {
    clearInterval(heartbeat);
    for (const ws of wss.clients) ws.terminate();
    wss.close();
    await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
    store.close();
  }

  function listen(port = 8080, host = "127.0.0.1") {
    if ((!tls || localTest) && host !== "127.0.0.1") throw new Error("Plaintext and local-test listeners are restricted to IPv4 loopback.");
    return new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, host, () => { server.off("error", reject); resolve(server.address()); });
    });
  }
  return { listen, close };
}

async function main(env = process.env) {
  const localTest = env.CHARACTER_RELAY_LOCAL_TEST === "1";
  if (!localTest && require("ws/package.json").version !== require("./package.json").dependencies.ws) {
    throw new Error("Install the standalone Relay's locked dependencies before starting production.");
  }
  const tls = env.CHARACTER_RELAY_TLS_CERT && env.CHARACTER_RELAY_TLS_KEY ? {
    cert: fs.readFileSync(env.CHARACTER_RELAY_TLS_CERT), key: fs.readFileSync(env.CHARACTER_RELAY_TLS_KEY),
    minVersion: "TLSv1.2",
  } : null;
  if (!localTest && !tls && env.CHARACTER_RELAY_TLS_PROXY !== "1") {
    throw new Error("Configure TLS or an HTTPS proxy with a loopback listener.");
  }
  const relay = openRelay({ directory: path.resolve(env.CHARACTER_RELAY_DATA_DIR || "./relay-data"),
    allowedDevices: (env.CHARACTER_RELAY_DEVICE_IDS || "").split(",").map(value => value.trim()).filter(Boolean),
    localTest, tls, publicOrigin: env.CHARACTER_RELAY_ORIGIN || null, webOrigin: env.CHARACTER_RELAY_WEB_ORIGIN || null });
  const address = await relay.listen(Number(env.CHARACTER_RELAY_PORT || 8080), env.CHARACTER_RELAY_HOST || "127.0.0.1");
  console.log("[character-relay] listening on " + address.address + ":" + address.port);
  for (const signal of ["SIGTERM", "SIGINT"]) process.once(signal, () => void relay.close());
}
if (require.main === module) main().catch(error => { console.error("[character-relay]", error.message); process.exitCode = 1; });

module.exports = { openRelay };
