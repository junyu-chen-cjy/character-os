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
  const input = typeof text === "string" ? text.replace(/```[\s\S]*?```|`[^`]*`|^>.*$/gm, "") : "";
  const directTarget = /(?:^|[。！？!?；;\n])\s*(?:【[^】]+】\s*)?(?:(?:请|請|帮我|幫我|为我|现在|現在|当前|當前|please|currently)\s*)?(?:(?:只|仅|僅|仅限|僅限)\s*)?(?:(?:看|查看|查一下|查询|查詢|统计|統計|计算|計算|查|读取|讀取|汇总|彙總|show|inspect|query|check|look at)\s*(?:only\s+)?)?\bcodex\s*[- ]?\s*(cli\b|desktop\b|桌面(?:端|版)?)/gi;
  const trailingRestriction = /(?:只看|只统计|只統計|仅限|僅限|限定|only)\s*\bcodex\s*[- ]?\s*(cli\b|desktop\b|桌面(?:端|版)?)/gi;
  const surfaces = [...input.matchAll(directTarget), ...input.matchAll(trailingRestriction)]
    .map(match => match[1].toLowerCase() === "cli" ? "cli" : "desktop");
  const cli = surfaces.includes("cli");
  const desktop = surfaces.includes("desktop");
  if (cli && /\bcodex\s*[- ]?\s*(?:desktop\b|桌面)/i.test(input) || desktop && /\bcodex\s*[- ]?\s*cli\b/i.test(input)) return client;
  return cli === desktop ? client : cli ? "codex-cli" : "codex-desktop";
}

module.exports = { nativeSessionId, sessionRef, turnRef, turnIdentity, requestedClient };
