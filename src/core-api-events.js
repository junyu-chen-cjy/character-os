"use strict";

const { randomUUID } = require("node:crypto");
const { ApiError } = require("./core-api-access");

function createCoreEvents({ now = Date.now, capacity = 512, byteLimit = 2 * 1024 * 1024 } = {}) {
  const epoch = randomUUID();
  let sequence = 0;
  let bytes = 0;
  const journal = [];
  const subscribers = new Set();
  const cursor = () => epoch + ":" + sequence;

  function publish(type, object, data = {}, scope = "read") {
    const frame = { event: { id: epoch + ":" + ++sequence, sequence, time: new Date(now()).toISOString(), type, object, data }, scope };
    frame.wire = `id: ${frame.event.id}\nevent: ${type}\ndata: ${JSON.stringify(frame.event)}\n\n`;
    frame.bytes = Buffer.byteLength(frame.wire);
    journal.push(frame);
    bytes += frame.bytes;
    while (journal.length > capacity || bytes > byteLimit) bytes -= journal.shift().bytes;
    for (const subscriber of subscribers) subscriber.send(frame);
  }

  function connect({ last, principal, reauthenticate, start, write: send, onClose }) {
    if (subscribers.size >= 16) throw new ApiError(429, "STREAM_LIMIT", "Too many event subscriptions.");
    start?.();
    let timer;
    const close = () => {
      clearInterval(timer);
      if (subscribers.delete(subscriber)) onClose?.();
    };
    function write(wire) {
      if (subscribers.has(subscriber) && send(wire) === false) close();
    }
    const subscriber = { send: frame => {
      if (principal.scopes.includes(frame.scope)) write(frame.wire);
    }, close };
    subscribers.add(subscriber);

    const match = typeof last === "string" && /^([a-f0-9-]+):(\d+)$/.exec(last);
    const since = match ? Number(match[2]) : -1;
    const oldest = journal[0]?.event.sequence ?? sequence + 1;
    if (!match || match[1] !== epoch || !Number.isSafeInteger(since) || since < oldest - 1 || since > sequence) {
      write(`id: ${cursor()}\nevent: reset\ndata: ${JSON.stringify({ cursor: cursor(), reason: last ? "cursor_unavailable" : "initial_snapshot" })}\n\n`);
    } else {
      for (const frame of journal) if (frame.event.sequence > since) subscriber.send(frame);
      write(`id: ${cursor()}\nevent: ready\ndata: ${JSON.stringify({ cursor: cursor() })}\n\n`);
    }

    if (!subscribers.has(subscriber)) return close;
    timer = setInterval(() => {
      const current = reauthenticate();
      if (!current || current.id !== principal.id || current.scopes.join(",") !== principal.scopes.join(",")) close();
      else write(": heartbeat\n\n");
    }, 15_000);
    timer.unref();
    return close;
  }

  function subscribe(req, res, principal, reauthenticate) {
    const close = connect({
      last: req.headers["last-event-id"], principal, reauthenticate,
      start: () => res.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-store, no-transform",
        "X-Content-Type-Options": "nosniff",
        "X-Accel-Buffering": "no",
      }),
      write: wire => !res.destroyed && (res.write(wire) || res.writableLength <= 256 * 1024),
      onClose: () => res.destroy(),
    });
    res.once("close", close);
  }

  return { publish, connect, subscribe, cursor, close: () => { for (const subscriber of subscribers) subscriber.close(); } };
}

module.exports = { createCoreEvents };
