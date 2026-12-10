"use strict";

const { CODEX_THREAD_ID_RE } = require("../codex-thread-id");
const { fingerprint } = require("../telemetry/core");
const OPAQUE = /^[a-f0-9]{32}$/i;

function nativeSessionId(value) {
  if (typeof value !== "string") return null;
  const id = value.trim().replace(/^(?:codex|antigravity)(?:-(?:cli|desktop))?:/i, "").toLowerCase();
  return CODEX_THREAD_ID_RE.test(id) ? id : null;
}

function sessionRef(client, value) {
  if (typeof value !== "string" || !value.trim()) return null;
  if (OPAQUE.test(value)) return value.toLowerCase();
  if (client === "character") return fingerprint("character", value);
  const id = nativeSessionId(value);
  return id && ["codex", "antigravity"].includes(client) ? fingerprint(client, id) : null;
}

function turnRef(session, turn) {
  return session && turn ? (OPAQUE.test(turn) ? turn.toLowerCase() : fingerprint(session, "turn", turn)) : null;
}

function turnIdentity(client, nativeSession, nativeTurn) {
  const session = nativeSessionId(nativeSession);
  const telemetrySession = sessionRef(client, session);
  return { client, nativeSessionId: session, nativeTurnId: nativeTurn || null, sessionId: telemetrySession,
    turnRef: turnRef(telemetrySession, nativeTurn) };
}

function requestedClient(client, text) {
  const input = typeof text === "string" ? text : "";
  const cli = /\bcodex[ -]+cli\b/i.test(input);
  const desktop = /\bcodex[ -]+desktop\b|\bCodex\s*桌面(?:端|版)?/i.test(input);
  return cli === desktop ? client : cli ? "codex-cli" : "codex-desktop";
}

module.exports = { nativeSessionId, sessionRef, turnRef, turnIdentity, requestedClient };
