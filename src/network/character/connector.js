"use strict";

const path = require("node:path");
const { createHash } = require("node:crypto");
const { atomicWriteJson } = require("../../quota-credential-store");
const { SCOPES, readPrivate } = require("../../core-api-access");
const { connectSocket } = require("./ws-client");
const protocol = require("./protocol");
const {
  MAX_BODY, MAX_RESPONSE, CHUNK_SIZE, INVITE_TTL, REFRESH_TTL, MAX_CLIENTS, id, secret, validId,
  validHash, validSecret, length, toBytes, encode, seal, open, relayUrl, pairingKey, sessionKeys, helloKey, fingerprint,
} = protocol;

const deviceIdFor = token => createHash("sha256").update(token).digest("hex");
const uniqueScopes = scopes => Array.isArray(scopes) && scopes.length > 0 && scopes.length <= SCOPES.length &&
  new Set(scopes).size === scopes.length && scopes.every(scope => SCOPES.includes(scope));
const clientLabel = value => typeof value === "string" && value.trim().length > 0 && value.length <= 80 && !/[\x00-\x1f\x7f]/.test(value);

function load(file) {
  try {
    const data = readPrivate(file, 128 * 1024);
    if (data?.version !== 1 || typeof data.enabled !== "boolean" || relayUrl(data.relay) !== data.relay ||
        !validSecret(data.deviceToken) || deviceIdFor(data.deviceToken) !== data.deviceId ||
        !Array.isArray(data.clients) || data.clients.length > MAX_CLIENTS ||
        new Set(data.clients.map(row => row?.id)).size !== data.clients.length ||
        data.clients.some(row => !row || !validId(row.id) || !validSecret(row.key) || !validHash(row.hash) ||
          !clientLabel(row.name) || !uniqueScopes(row.scopes) || !Number.isSafeInteger(row.expiresAt))) {
      throw new Error("Invalid Character Network state.");
    }
    return data;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return { version: 1, enabled: false, relay: "", deviceId: "", deviceToken: "", clients: [] };
  }
}

function createDeviceConnector({ directory, coreApi, now = Date.now, WebSocketImpl, retryMs = 1000 }) {
  const file = path.join(directory, "connection.json");
  let state;
  let phase = "off";
  try { state = load(file); } catch { phase = "storage_error"; }
  let socket;
  let retry;
  let reconnectDelay = retryMs;
  let connectionTimer;
  let offer;
  let pending;
  let started = false;
  const links = new Map();

  function persist(next) {
    atomicWriteJson(file, next);
    state = next;
  }

  function activeClient(clientId) {
    return state?.enabled ? state.clients.find(row => row.id === clientId && row.expiresAt > now()) : null;
  }

  function current() {
    return {
      phase, enabled: state?.enabled || false, relay: state?.relay || "", deviceId: state?.deviceId || "",
      clients: (state?.clients || []).filter(row => row.expiresAt > now())
        .map(({ id, name, scopes, expiresAt }) => ({ id, name, scopes, expiresAt })),
      pending: pending?.expiresAt > now() ? {
        id: pending.link, name: pending.name, fingerprint: pending.fingerprint, expiresAt: pending.expiresAt,
      } : null,
      availableScopes: SCOPES,
    };
  }

  function drop(linkId, tellRelay = false) {
    const link = links.get(linkId);
    if (!link) return;
    links.delete(linkId);
    link.events?.close?.();
    if (tellRelay) socket?.send({ type: "drop", link: linkId });
  }

  function clearOffer(error = "Pairing cancelled.") {
    if (offer) {
      offer.reject?.(new Error(error));
      clearTimeout(offer.timer);
      offer = null;
    }
    if (pending) {
      socket?.send({ type: "drop", link: pending.link });
      pending = null;
    }
  }

  function disconnect() {
    clearTimeout(retry);
    clearTimeout(connectionTimer);
    retry = connectionTimer = null;
    clearOffer("The Relay connection ended.");
    for (const linkId of links.keys()) drop(linkId);
    const previous = socket;
    socket = null;
    previous?.close();
  }

  function sync() {
    const clients = state.clients.filter(row => row.expiresAt > now()).map(({ id, hash, expiresAt }) => ({ id, hash, expiresAt }));
    socket?.send({ type: "sync", clients });
  }

  function connect() {
    if (!started || !state?.enabled || socket) return;
    phase = "connecting";
    const target = state;
    const connection = connectSocket(target.relay, {
      WebSocketImpl,
      onOpen: () => connection.send({ type: "device", token: target.deviceToken }),
      onMessage: message => socket === connection && receive(message, connection),
      onClose() {
        if (socket !== connection) return;
        disconnect();
        phase = state.enabled ? "reconnecting" : "off";
        if (started && state.enabled) {
          retry = setTimeout(connect, reconnectDelay);
          retry.unref();
          reconnectDelay = Math.min(reconnectDelay * 2, 30_000);
        }
      },
    });
    socket = connection;
    connectionTimer = setTimeout(() => connection.close(), 12_000);
    connectionTimer.unref();
  }

  function start() {
    if (started) return;
    started = true;
    connect();
  }

  function stop() {
    started = false;
    disconnect();
    if (state) phase = "off";
  }

  function configure(config) {
    if (!state || typeof config?.enabled !== "boolean") throw new Error("Connection settings are unavailable.");
    const relay = config.relay ? relayUrl(config.relay) : state.relay;
    if (!relay) {
      if (config.enabled) throw new Error("Enter a Relay URL before enabling the connection.");
      return current();
    }
    if (relay !== state.relay && state.clients.some(row => row.expiresAt > now())) {
      throw new Error("Revoke the current clients before changing the Relay origin.");
    }
    const identity = relay === state.relay ? {} : { deviceToken: secret(), clients: [] };
    if (identity.deviceToken) identity.deviceId = deviceIdFor(identity.deviceToken);
    const next = { ...state, ...identity, relay, enabled: config.enabled };
    const changed = state.relay !== relay || state.enabled !== config.enabled;
    persist(next);
    if (changed) {
      disconnect();
      phase = "off";
      reconnectDelay = retryMs;
      connect();
    }
    return current();
  }

  function invite() {
    if (phase !== "online" || !socket) throw new Error("The Relay must be online for pairing.");
    if (state.clients.filter(row => row.expiresAt > now()).length >= MAX_CLIENTS) throw new Error("The paired client limit has been reached.");
    clearOffer();
    const next = { id: id(), secret: secret(), expiresAt: now() + INVITE_TTL };
    offer = next;
    return new Promise((resolve, reject) => {
      next.resolve = resolve;
      next.reject = reject;
      next.timer = setTimeout(() => {
        if (offer === next) clearOffer("The Relay did not acknowledge pairing.");
      }, 5000);
      next.timer.unref();
      socket.send({ type: "invite", inviteId: next.id, expiresAt: next.expiresAt });
    });
  }

  async function receivePair(message, connection) {
    const request = offer;
    if (!request || request.id !== message.inviteId || request.expiresAt <= now() || !validId(message.link)) {
      return connection.send({ type: "drop", link: message.link });
    }
    offer = null;
    clearTimeout(request.timer);
    try {
      const key = await pairingKey(request.secret, request.id, "request");
      const input = await open(key, message.box);
      if (input.kind !== "pair" || input.deviceId !== state.deviceId || input.inviteId !== request.id ||
          !validSecret(input.key) || !validId(input.clientId) || !validHash(input.hash) ||
          !clientLabel(input.name) || state.clients.some(row => row.id === input.clientId)) throw new Error("Bad pairing request.");
      const code = await fingerprint(input.clientId, input.key);
      if (socket !== connection || pending || request.expiresAt <= now()) throw new Error("Pairing expired.");
      pending = { ...request, link: message.link, clientId: input.clientId, name: input.name.trim(),
        key: input.key, hash: input.hash, fingerprint: code };
    } catch {
      connection.send({ type: "drop", link: message.link });
    }
  }

  async function decide({ id: pairingId, approved, scopes }) {
    const request = pending;
    const connection = socket;
    if (!request || request.link !== pairingId || request.expiresAt <= now() || phase !== "online" ||
        typeof approved !== "boolean" || (approved && !uniqueScopes(scopes))) throw new Error("The exact pairing request and scopes are required.");
    const key = await pairingKey(request.secret, request.id, "reply");
    const expiresAt = now() + REFRESH_TTL;
    const result = { kind: "pairResult", approved, inviteId: request.id, deviceId: state.deviceId,
      clientId: request.clientId, ...(approved ? { scopes, expiresAt } : {}) };
    const box = await seal(key, result);
    if (pending !== request || socket !== connection || request.expiresAt <= now()) throw new Error("Pairing has expired.");
    let record;
    if (approved) {
      const clients = state.clients.filter(row => row.expiresAt > now());
      if (clients.length >= MAX_CLIENTS) throw new Error("The paired client limit has been reached.");
      record = { id: request.clientId, hash: request.hash, expiresAt };
      persist({ ...state, clients: [...clients, { ...record, scopes, name: request.name, key: request.key }] });
    }
    pending = null;
    if (!connection.send({ type: "pairResult", link: request.link, box, client: record })) {
      throw new Error("The Relay connection ended during pairing.");
    }
    return current();
  }

  function revoke(clientId) {
    if (!state?.clients.some(row => row.id === clientId)) throw new Error("The paired client was not found.");
    persist({ ...state, clients: state.clients.filter(row => row.id !== clientId) });
    for (const [linkId, link] of links) if (link.clientId === clientId) drop(linkId, true);
    if (phase === "online") sync();
    return current();
  }

  async function join(message, connection) {
    const client = activeClient(message.clientId);
    if (!client || !validId(message.link) || !validId(message.nonce) || links.has(message.link) || links.size >= MAX_CLIENTS) {
      return connection.send({ type: "drop", link: message.link });
    }
    const nonce = id();
    const [keys, key] = await Promise.all([
      sessionKeys(client.key, state.deviceId, client.id, message.nonce, nonce),
      helloKey(client.key, state.deviceId, client.id),
    ]);
    const hello = await seal(key, { kind: "hello", deviceId: state.deviceId, clientId: client.id,
      clientNonce: message.nonce, nonce });
    if (socket !== connection || activeClient(client.id) !== client) return;
    links.set(message.link, { clientId: client.id, nonce, requestKey: keys[0], replyKey: keys[1],
      seen: new Set(), work: new Map(), tail: Promise.resolve(), pendingBytes: 0 });
    connection.send({ type: "deliver", link: message.link, box: hello });
  }

  function sendFrame(linkId, frame) {
    const link = links.get(linkId);
    const connection = socket;
    if (!link || !connection || !activeClient(link.clientId)) return false;
    const bytes = length(JSON.stringify(frame));
    if (link.pendingBytes + bytes > 5 * 1024 * 1024) { drop(linkId, true); return false; }
    link.pendingBytes += bytes;
    link.tail = link.tail.then(async () => {
      if (links.get(linkId) !== link || !activeClient(link.clientId)) return;
      const box = await seal(link.replyKey, { ...frame, nonce: link.nonce });
      if (links.get(linkId) === link && activeClient(link.clientId)) connection.send({ type: "deliver", link: linkId, box });
    }).catch(() => drop(linkId, true)).finally(() => { link.pendingBytes -= bytes; });
    return true;
  }

  function sendText(linkId, requestId, kind, text, order) {
    const bytes = toBytes(text);
    for (let offset = 0; offset < bytes.length; offset += CHUNK_SIZE) {
      if (!sendFrame(linkId, { kind, id: requestId, index: order.index++, data: encode(bytes.subarray(offset, offset + CHUNK_SIZE)) })) return false;
    }
    return true;
  }

  function error(linkId, requestId, status, code) {
    sendText(linkId, requestId, "result", JSON.stringify({ status, response: { error: { code } } }), { index: 0 });
    sendFrame(linkId, { kind: "end", id: requestId });
  }

  async function handleFrame(linkId, box) {
    const link = links.get(linkId);
    if (!link || !activeClient(link.clientId)) return;
    let request;
    try { request = await open(link.requestKey, box); }
    catch { return drop(linkId, true); }
    if (links.get(linkId) !== link) return;
    if (request.nonce !== link.nonce || !validId(request.id)) return drop(linkId, true);
    if (request.kind === "cancel") {
      if (link.events?.id === request.id) link.events.close();
      // Core work already accepted continues with its original authorization.
      if (link.work.has(request.id)) link.work.set(request.id, false);
      return;
    }
    if (link.seen.has(request.id) || link.seen.size >= 1024) return drop(linkId, true);
    link.seen.add(request.id);
    const authenticate = () => {
      const client = activeClient(link.clientId);
      return client && { id: state.deviceId + ":" + client.id, scopes: client.scopes };
    };
    if (request.kind === "events") {
      if (link.events || (request.cursor !== undefined && (typeof request.cursor !== "string" || request.cursor.length > 100))) {
        return error(linkId, request.id, 400, "INVALID_SUBSCRIPTION");
      }
      const order = { index: 0 };
      try {
        const close = coreApi.subscribeRemote(request.cursor, authenticate,
          text => sendText(linkId, request.id, "events", text, order), () => {
            if (link.events?.id === request.id) link.events = null;
            sendFrame(linkId, { kind: "end", id: request.id });
          });
        if (links.has(linkId)) link.events = { id: request.id, close };
        else close();
      } catch (failure) {
        error(linkId, request.id, failure.status || 500, failure.code || "EVENTS_UNAVAILABLE");
      }
      return;
    }
    if (request.kind !== "request" || !["GET", "POST", "PATCH", "DELETE"].includes(request.method) ||
        typeof request.path !== "string" || !request.path.startsWith("/") || request.path.length > 8192 ||
        (request.body !== undefined && length(JSON.stringify(request.body)) > MAX_BODY)) {
      return error(linkId, request.id, 400, "INVALID_REQUEST");
    }
    if (link.work.size >= 8) return error(linkId, request.id, 429, "REQUEST_LIMIT");
    link.work.set(request.id, true);
    void Promise.resolve().then(() => coreApi.requestRemote(request, authenticate)).then(result => {
      if (!link.work.get(request.id) || links.get(linkId) !== link) return;
      const text = JSON.stringify(result);
      if (length(text) > MAX_RESPONSE) return error(linkId, request.id, 413, "RESPONSE_TOO_LARGE");
      sendText(linkId, request.id, "result", text, { index: 0 });
      sendFrame(linkId, { kind: "end", id: request.id });
    }).catch(() => error(linkId, request.id, 500, "DEVICE_ERROR")).finally(() => link.work.delete(request.id));
  }

  async function receive(message, connection) {
    switch (message.type) {
      case "deviceReady":
        if (message.deviceId !== state.deviceId) return connection.close();
        sync();
        break;
      case "synced":
        if (message.deviceId !== state.deviceId) return connection.close();
        clearTimeout(connectionTimer);
        phase = "online";
        reconnectDelay = retryMs;
        break;
      case "inviteReady":
        if (offer?.id !== message.inviteId) break;
        clearTimeout(offer.timer);
        offer.resolve?.({ code: ["cn1", state.deviceId, offer.id, offer.secret].join("."), expiresAt: offer.expiresAt });
        offer.resolve = offer.reject = undefined;
        offer.timer = setTimeout(() => clearOffer("Pairing code expired."), Math.max(0, offer.expiresAt - now()));
        offer.timer.unref();
        break;
      case "pair": await receivePair(message, connection); break;
      case "pairGone": if (pending?.link === message.link) pending = null; break;
      case "join": await join(message, connection); break;
      case "leave": drop(message.link); break;
      case "frame": await handleFrame(message.link, message.box); break;
      case "error": connection.close(); break;
      default: connection.close();
    }
  }

  return { start, stop, configure, current, invite, decide, revoke };
}

module.exports = { createDeviceConnector };
