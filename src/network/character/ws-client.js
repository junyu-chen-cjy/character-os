"use strict";

const { MAX_FRAME, length, socketUrl } = require("./protocol");

// Browser-compatible WebSocket wrapper. Node uses its built-in WebSocket.
function connectSocket(relay, { WebSocketImpl = globalThis.WebSocket, onMessage, onClose, onOpen } = {}) {
  const ws = new WebSocketImpl(socketUrl(relay));
  let queue = Promise.resolve();
  let queued = 0;
  let queuedBytes = 0;
  let closed = false;
  let ending = false;
  const connectTimer = setTimeout(() => close(), 10_000);

  function close() {
    if (closed) return;
    closed = true;
    clearTimeout(connectTimer);
    try { ws.close(); } catch {}
    onClose?.();
  }

  function send(message) {
    if (closed || ws.readyState !== 1) return false;
    const encoded = JSON.stringify(message);
    if (length(encoded) > MAX_FRAME || ws.bufferedAmount > 2 * 1024 * 1024) {
      close();
      return false;
    }
    try { ws.send(encoded); return true; } catch { close(); return false; }
  }

  ws.addEventListener("close", () => {
    ending = true;
    void queue.finally(close);
  }, { once: true });
  ws.addEventListener("error", close, { once: true });
  ws.addEventListener("open", () => {
    clearTimeout(connectTimer);
    if (closed) return;
    Promise.resolve().then(() => onOpen?.()).catch(close);
  }, { once: true });
  ws.addEventListener("message", event => {
    if (closed || ending) return;
    const bytes = typeof event.data === "string" ? length(event.data) : Infinity;
    if (bytes > MAX_FRAME || queued >= 1024 || queuedBytes + bytes > 5 * 1024 * 1024) return close();
    queued++;
    queuedBytes += bytes;
    queue = queue.then(async () => {
      if (!closed) await onMessage?.(JSON.parse(event.data));
    }).catch(close).finally(() => { queued--; queuedBytes -= bytes; });
  });
  return { send, close };
}

module.exports = { connectSocket };
