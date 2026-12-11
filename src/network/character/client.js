"use strict";

const protocol = require("./protocol");
const { connectSocket } = require("./ws-client");
const {
  MAX_BODY, MAX_RESPONSE, INVITE_TTL, id, secret, validId, validSecret, validHash, length, decode,
  sha256, seal, open, relayUrl, invitation, fingerprint, pairingKey, helloKey, sessionKeys,
} = protocol;

class NetworkError extends Error {
  constructor(code, message = code, status) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

function pairDevice({ relay, code, name, signal, onFingerprint, WebSocketImpl }) {
  if (typeof name !== "string" || !name.trim() || name.length > 80 || /[\x00-\x1f\x7f]/.test(name)) throw new Error("Enter a client name.");
  const origin = relayUrl(relay);
  const { deviceId, inviteId, inviteSecret } = invitation(code);
  const clientId = id();
  const clientKey = secret();
  const refresh = secret();
  return new Promise((resolve, reject) => {
    let finished = false;
    let socket;
    const timeout = setTimeout(() => finish(new NetworkError("PAIR_TIMEOUT")), INVITE_TTL);
    const abort = () => finish(signal.reason || new NetworkError("CANCELLED"));

    function finish(failure, credentials) {
      if (finished) return;
      finished = true;
      clearTimeout(timeout);
      signal?.removeEventListener("abort", abort);
      socket?.close();
      if (failure) reject(failure);
      else resolve(credentials);
    }

    const initial = async () => {
      const [key, hash, code] = await Promise.all([
        pairingKey(inviteSecret, inviteId, "request"), sha256(refresh), fingerprint(clientId, clientKey),
      ]);
      onFingerprint?.(code);
      const box = await seal(key, { kind: "pair", deviceId, inviteId, clientId, name, key: clientKey, hash });
      socket.send({ type: "pair", deviceId, inviteId, box });
    };
    if (signal?.aborted) return abort();
    signal?.addEventListener("abort", abort, { once: true });
    socket = connectSocket(origin, {
      WebSocketImpl,
      onOpen: initial,
      onClose: () => finish(new NetworkError("PAIR_DISCONNECTED")),
      async onMessage(message) {
        if (message.type === "error") return finish(new NetworkError(message.code || "PAIR_FAILED"));
        if (message.type !== "paired") return finish(new NetworkError("BAD_PAIRING"));
        try {
          const key = await pairingKey(inviteSecret, inviteId, "reply");
          const result = await open(key, message.box);
          if (result.kind !== "pairResult" || result.deviceId !== deviceId || result.clientId !== clientId || result.inviteId !== inviteId) {
            throw new NetworkError("BAD_PAIRING");
          }
          if (result.approved !== true) throw new NetworkError("PAIR_REJECTED");
          if (!Array.isArray(result.scopes) || !result.scopes.length || !Number.isSafeInteger(result.expiresAt) ||
              result.expiresAt <= Date.now()) throw new NetworkError("BAD_PAIRING");
          finish(null, { version: 1, relay: origin, deviceId, clientId, clientKey, refresh, scopes: result.scopes, expiresAt: result.expiresAt });
        } catch (error) {
          finish(error);
        }
      },
    });
  });
}

async function smallJson(response) {
  if (!response.body) throw new NetworkError("BAD_RELAY_REPLY");
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0;
  let text = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return JSON.parse(text + decoder.decode());
      size += value.length;
      if (size > 16 * 1024) throw new NetworkError("BAD_RELAY_REPLY");
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

function sseFrame(block) {
  const lines = block.split("\n");
  const fields = name => lines.filter(line => line.startsWith(name + ":"))
    .map(line => line.slice(name.length + 1).replace(/^ /, ""));
  const data = fields("data");
  if (!data.length) return null;
  return { id: fields("id")[0], event: fields("event")[0] || "message", data: JSON.parse(data.join("\n")) };
}

function createNetworkClient({ credentials, fetchImpl = globalThis.fetch, WebSocketImpl }) {
  const { version, relay, deviceId, clientId, clientKey, refresh } = credentials || {};
  if (version !== 1 || !validHash(deviceId) || !validId(clientId) || !validSecret(clientKey) || !validSecret(refresh)) {
    throw new Error("Invalid paired client credentials.");
  }
  const origin = relayUrl(relay);
  let token;
  let tokenWork;
  let connection;
  let connecting;
  let stopped = false;

  async function relayRequest(path, options) {
    const response = await fetchImpl(origin + path, {
      ...options, cache: "no-store", credentials: "omit", redirect: "error", signal: AbortSignal.timeout(10_000),
    });
    const body = await smallJson(response);
    if (!response.ok) throw new NetworkError(body?.error?.code || "RELAY_ERROR", "The Relay rejected the request.", response.status);
    return body;
  }

  async function access() {
    if (token?.expiresAt > Date.now() + 1000) return token;
    if (!tokenWork) {
      tokenWork = relayRequest("/v1/token", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ deviceId, clientId, refresh }),
      }).then(value => {
        if (!validSecret(value.token) || !Number.isSafeInteger(value.expiresAt) || value.expiresAt <= Date.now()) {
          throw new NetworkError("BAD_RELAY_REPLY");
        }
        token = value;
        return token;
      }).finally(() => { tokenWork = null; });
    }
    return tokenWork;
  }

  async function devices() {
    const current = await access();
    try {
      return (await relayRequest("/v1/devices", { headers: { Authorization: "Bearer " + current.token } })).devices;
    } catch (error) {
      if (error.status !== 401) throw error;
      token = null;
      const renewed = await access();
      return (await relayRequest("/v1/devices", { headers: { Authorization: "Bearer " + renewed.token } })).devices;
    }
  }

  async function openConnection() {
    const current = await access();
    if (stopped) throw new NetworkError("CLIENT_CLOSED");
    const nonce = id();
    let ready;
    let fail;
    let failure;
    const readyPromise = new Promise((resolve, reject) => { ready = resolve; fail = reject; });
    const session = { pending: new Map(), requestKey: null, replyKey: null, nonce: null };
    connection = session;
    const timer = setTimeout(() => terminate(new NetworkError("HANDSHAKE_TIMEOUT")), 10_000);
    const lifetime = setTimeout(() => terminate(new NetworkError("TOKEN_EXPIRED")), Math.max(1, current.expiresAt - Date.now()));
    function terminate(error) {
      failure ||= error;
      session.socket.close();
    }
    session.socket = connectSocket(origin, {
      WebSocketImpl,
      onOpen: () => session.socket.send({ type: "client", token: current.token, nonce }),
      onClose() {
        clearTimeout(timer);
        clearTimeout(lifetime);
        if (connection === session) connection = null;
        const error = failure || new NetworkError("DISCONNECTED", "The connection ended. Recover state before retrying a write.");
        if (["TOKEN_EXPIRED", "REVOKED", "UNAUTHORIZED", "CONNECTION_CLOSED"].includes(error.code)) token = null;
        fail(error);
        for (const operation of session.pending.values()) operation.finish(error);
        session.pending.clear();
      },
      async onMessage(message) {
        if (message.type === "error") return terminate(new NetworkError(message.code || "RELAY_ERROR"));
        if (message.type !== "frame") return terminate(new NetworkError("BAD_RELAY_REPLY"));
        if (!session.replyKey) {
          const key = await helloKey(clientKey, deviceId, clientId);
          const hello = await open(key, message.box);
          if (hello.kind !== "hello" || hello.deviceId !== deviceId || hello.clientId !== clientId ||
              hello.clientNonce !== nonce || !validId(hello.nonce)) return terminate(new NetworkError("DEVICE_AUTH_FAILED"));
          const [requestKey, replyKey] = await sessionKeys(clientKey, deviceId, clientId, nonce, hello.nonce);
          if (connection !== session) return;
          Object.assign(session, { requestKey, replyKey, nonce: hello.nonce });
          clearTimeout(timer);
          ready(session);
          return;
        }
        const frame = await open(session.replyKey, message.box);
        if (frame.nonce !== session.nonce) return terminate(new NetworkError("BAD_SESSION"));
        try { session.pending.get(frame.id)?.receive(frame); }
        catch (error) { terminate(error); }
      },
    });
    session.send = async message => {
      if (connection !== session || !session.requestKey) throw new NetworkError("DISCONNECTED");
      const box = await seal(session.requestKey, { ...message, nonce: session.nonce });
      if (!session.socket.send({ type: "frame", box })) throw new NetworkError("DISCONNECTED");
    };
    return readyPromise;
  }

  function connect() {
    if (stopped) return Promise.reject(new NetworkError("CLIENT_CLOSED"));
    if (connection?.requestKey) return Promise.resolve(connection);
    if (!connecting) connecting = openConnection().finally(() => { connecting = null; });
    return connecting;
  }

  async function request(method, path, { body, key, signal } = {}) {
    if (!["GET", "POST", "PATCH", "DELETE"].includes(method) || typeof path !== "string" || !path.startsWith("/") || path.length > 8192 ||
        (body !== undefined && length(JSON.stringify(body)) > MAX_BODY)) throw new NetworkError("INVALID_REQUEST");
    const operationId = id();
    const idempotencyKey = method !== "GET" ? key || id() : undefined;
    try {
      const session = await connect();
      signal?.throwIfAborted();
      return await new Promise((resolve, reject) => {
        let index = 0;
        let size = 0;
        let text = "";
        const decoder = new TextDecoder("utf-8", { fatal: true });
        const timer = setTimeout(() => cancel(new NetworkError("REQUEST_TIMEOUT")), 60_000);
        const abort = () => cancel(signal.reason || new NetworkError("CANCELLED"));
        function finish(error, result) {
          if (!session.pending.delete(operationId)) return;
          clearTimeout(timer);
          signal?.removeEventListener("abort", abort);
          if (error) reject(error);
          else resolve(result);
        }
        function cancel(error) {
          finish(error);
          void session.send({ kind: "cancel", id: operationId }).catch(() => {});
        }
        session.pending.set(operationId, { finish, receive(frame) {
          if (frame.kind === "end") {
            const result = JSON.parse(text + decoder.decode());
            const { status, response, replayed } = result;
            if (status < 200 || status >= 300) finish(new NetworkError(response?.error?.code || "CORE_ERROR", response?.error?.message, status));
            else finish(null, { ...response, replayed: Boolean(replayed) });
            return;
          }
          if (frame.kind !== "result" || frame.index !== index++) throw new NetworkError("BAD_SEQUENCE");
          const bytes = decode(frame.data);
          size += bytes.length;
          if (size > MAX_RESPONSE) throw new NetworkError("RESPONSE_TOO_LARGE");
          text += decoder.decode(bytes, { stream: true });
        } });
        signal?.addEventListener("abort", abort, { once: true });
        session.send({ kind: "request", id: operationId, method, path, key: idempotencyKey, body }).catch(finish);
      });
    } catch (error) {
      if (idempotencyKey && error && typeof error === "object") error.idempotencyKey = idempotencyKey;
      throw error;
    }
  }

  async function* subscribe({ cursor, signal } = {}) {
    const session = await connect();
    signal?.throwIfAborted();
    const subscriptionId = id();
    let order = 0;
    let buffer = "";
    let errorText = "";
    let pendingBytes = 0;
    let complete = false;
    let failure;
    let notify;
    const decoder = new TextDecoder("utf-8", { fatal: true });
    const queue = [];
    const finish = error => { failure = error; complete = true; notify?.(); };
    const abort = () => finish(signal.reason || new NetworkError("CANCELLED"));
    session.pending.set(subscriptionId, { finish, receive(frame) {
      if (frame.kind === "end") {
        const info = errorText ? JSON.parse(errorText + decoder.decode()) : null;
        return finish(info && new NetworkError(info.response?.error?.code, "Event subscription failed.", info.status));
      }
      if (!["events", "result"].includes(frame.kind) || frame.index !== order++) throw new NetworkError("BAD_SEQUENCE");
      const text = decoder.decode(decode(frame.data), { stream: true });
      if (frame.kind === "result") {
        errorText += text;
        if (errorText.length > 16 * 1024) throw new NetworkError("BAD_RELAY_REPLY");
        return;
      }
      buffer += text;
      let end;
      while ((end = buffer.indexOf("\n\n")) !== -1) {
        const frame = sseFrame(buffer.slice(0, end));
        buffer = buffer.slice(end + 2);
        if (!frame) continue;
        const bytes = length(JSON.stringify(frame));
        pendingBytes += bytes;
        if (queue.length >= 1024 || pendingBytes > MAX_RESPONSE) throw new NetworkError("SUBSCRIBER_TOO_SLOW");
        queue.push({ frame, bytes });
      }
      if (buffer.length > 512 * 1024) throw new NetworkError("EVENT_TOO_LARGE");
      notify?.();
    } });
    signal?.addEventListener("abort", abort, { once: true });
    try {
      await session.send({ kind: "events", id: subscriptionId, cursor });
      while (!complete || queue.length) {
        if (!queue.length) { await new Promise(resolve => { notify = resolve; }); continue; }
        const item = queue.shift();
        pendingBytes -= item.bytes;
        yield item.frame;
      }
      if (failure) throw failure;
    } finally {
      signal?.removeEventListener("abort", abort);
      session.pending.delete(subscriptionId);
      void session.send({ kind: "cancel", id: subscriptionId }).catch(() => {});
    }
  }

  async function* events({ cursor, signal, reconnect = true } = {}) {
    let delay = 300;
    while (!stopped && !signal?.aborted) {
      try {
        for await (const event of subscribe({ cursor, signal })) {
          delay = 300;
          yield event;
          if (event.id) cursor = event.id;
        }
        if (!reconnect) return;
      } catch (error) {
        if (signal?.aborted || stopped) return;
        if (!reconnect || ["REVOKED", "UNAUTHORIZED", "SCOPE_REQUIRED", "BAD_SEQUENCE", "DEVICE_AUTH_FAILED", "INVALID_SUBSCRIPTION"]
          .includes(error.code)) throw error;
      }
      await new Promise(resolve => {
        const done = () => { clearTimeout(timer); signal?.removeEventListener("abort", done); resolve(); };
        const timer = setTimeout(done, delay);
        signal?.addEventListener("abort", done, { once: true });
      });
      delay = Math.min(delay * 2, 5000);
    }
  }

  function close() {
    stopped = true;
    connection?.socket.close();
  }

  return { devices, request, events, close };
}

module.exports = { createNetworkClient, pairDevice, NetworkError };
