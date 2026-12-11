"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { loadCodexProfiles } = require("../codex-profiles");
const { isPersistedCodexTranscript } = require("../codex-session-persistence");
const { nativeSessionId } = require("./agent-identity");
const { isCodexDesktopSession } = require("../../hooks/codex-originator");
const { classifySessionMeta, ROLE_SUBAGENT } = require("../../hooks/codex-subagent-fields");
const { codexTokens } = require("../telemetry/codex");

const DAY = 86_400_000;
const HEAD = 48 * 1024;
const TAIL = 2 * 1024 * 1024;
const ROLLOUT = /^rollout-.*?([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})(?:_[a-f0-9-]{36})?\.jsonl$/i;
const dateMs = (nativeSeconds, fallback) => Number.isFinite(nativeSeconds) ? nativeSeconds * 1000 : fallback;
const dirEntries = dir => fs.promises.readdir(dir, { withFileTypes: true }).catch(() => []);
const textOf = p => (Array.isArray(p.content) ? p.content : [])
  .filter(v => v?.type === (p.role === "user" ? "input_text" : "output_text"))
  .map(v => typeof v.text === "string" ? v.text : "").join("\n").slice(0, 64_000);

function userTextOf(message, turnId) {
  const metadata = message.internal_chat_message_metadata_passthrough;
  if (!metadata || (!Object.hasOwn(metadata, "content_item_kinds") && !Object.hasOwn(metadata, "content_item_metadata"))) {
    return textOf(message);
  }
  const { turn_id: nativeTurn, content_item_kinds: kinds, content_item_metadata: items } = metadata;
  const { content } = message;
  if (nativeTurn !== turnId || !Array.isArray(content) || !Array.isArray(kinds) || !Array.isArray(items) ||
      kinds.length !== content.length || items.length !== content.length) return "";
  // The harness can persist environment context as a user-role item before
  // the real queued input. Only native user text can identify a dispatch.
  return textOf({ ...message, content: content.filter((_, index) =>
    kinds[index] === "user.text" && items[index]?.provenance?.type === "user") });
}

function codexTerminalStatus(event, error) {
  if (event === "turn_aborted") return "interrupted";
  if (!error) return "completed";
  const code = error.codex_error_info ?? error.codexErrorInfo;
  return typeof code === "string" && ["usagelimitexceeded", "quotaexceeded"].includes(code.replaceAll("_", "").toLowerCase())
    ? "quota_exhausted" : "failed";
}

// Only structural events and user/final-assistant text go into the result.
// No tool contents, progress messages, or reasoning are returned.
function projectTurns(lines, id, meta, limit, { excerptScope = "both", turnId } = {}) {
  const includePrompt = excerptScope === "prompt" || excerptScope === "both";
  const includeAnswer = excerptScope === "answer" || excerptScope === "both";
  const selected = turn => !turnId || turn.turnId === turnId;
  const turns = new Map();
  let current = null;
  function exact(id, at) {
    if (typeof id !== "string" || !id || id.length > 120) return null;
    if (!turns.has(id)) turns.set(id, { turnId: id, startedAt: null, completedAt: null,
      lastObservedAt: at, status: "unknown", prompt: "", answer: "", source: "codex-rollout",
      cwd: typeof meta.cwd === "string" ? meta.cwd : null });
    const turn = turns.get(id);
    turn.lastObservedAt = at;
    return turn;
  }
  for (const line of lines) {
    const head = line.slice(0, 620);
    if (!/"(?:turn_context|token_usage_record|task_started|task_complete|turn_aborted|user_message|response_item)"/.test(head)) continue;
    if (/"type"\s*:\s*"response_item"/.test(head) && !/"type"\s*:\s*"message"/.test(head)) continue;
    let row;
    try { row = JSON.parse(line); } catch { continue; }
    const p = row?.payload;
    const at = Date.parse(row?.timestamp);
    if (!p || !Number.isFinite(at) || (p.thread_id && nativeSessionId(p.thread_id) !== id)) continue;
    if (row.type === "event_msg" && p.type === "task_started") {
      current = exact(p.turn_id, at);
      if (current) current.startedAt = dateMs(p.started_at, at);
    } else if (row.type === "turn_context") {
      current = exact(p.turn_id, at);
      if (current) {
        current.model = typeof p.model === "string" ? p.model : null;
        current.effort = typeof (p.reasoning_effort ?? p.effort) === "string" ? p.reasoning_effort ?? p.effort : null;
        if (typeof p.cwd === "string") current.cwd = p.cwd;
      }
    } else if (row.type === "event_msg" && ["task_complete", "turn_aborted"].includes(p.type)) {
      const turn = exact(p.turn_id, at);
      if (!turn) continue;
      turn.startedAt ??= dateMs(p.started_at, null);
      turn.completedAt = dateMs(p.completed_at, at);
      turn.status = codexTerminalStatus(p.type, p.error);
      if (turn.status === "quota_exhausted") turn.error = "Codex reported a usage limit for this turn.";
      if (turn.status === "failed") turn.error = "Codex reported an error for this turn.";
      if (includeAnswer && selected(turn) && turn.status === "completed" && typeof p.last_agent_message === "string") {
        turn.answer = p.last_agent_message.slice(0, 64_000);
      }
      if (current === turn) current = null;
    } else if (row.type === "token_usage_record" && p.turn_id && p.thread_id && p.turn_token_usage) {
      const turn = exact(p.turn_id, at);
      const tokens = codexTokens(p.turn_token_usage);
      if (turn && tokens.total !== null) {
        if (turn.usage && tokens.total < turn.usage.tokens.total) turn.usageReversed = true;
        if (!turn.usageReversed) turn.usage = { scope: "native_turn_counter", source: "codex-rollout", at, tokens };
        else turn.usage = null;
      }
    } else if (includePrompt && current && selected(current) && row.type === "event_msg" && p.type === "user_message" && typeof p.message === "string") {
      current.prompt ||= p.message.slice(0, 32_000);
    } else if (current && selected(current) && row.type === "response_item" && p.type === "message") {
      if (includePrompt && p.role === "user") current.prompt ||= userTextOf(p, current.turnId);
      if (includeAnswer && p.role === "assistant" && p.phase === "final_answer") current.answer = textOf(p);
    }
  }
  return [...turns.values()].filter(selected).sort((a, b) => (b.startedAt || b.completedAt || b.lastObservedAt)
    - (a.startedAt || a.completedAt || a.lastObservedAt)).slice(0, limit);
}

function createCodexRolloutReader({ profiles = loadCodexProfiles(), now = Date.now } = {}) {
  const homes = profiles.map(profile => profile.home);
  async function inventory(id, signal, cap = 14) {
    const uuidTime = id?.[14] === "7" ? parseInt(id.slice(0, 13).replace("-", ""), 16) : NaN;
    const days = [...new Set([now(), now() - DAY, now() - 2 * DAY, now() + DAY,
      ...(Number.isFinite(uuidTime) ? [uuidTime, uuidTime - DAY, uuidTime + DAY] : [])]
      .map(t => new Date(t).toISOString().slice(0, 10).replaceAll("-", path.sep)))];
    const directories = homes.flatMap(home => [path.join(home, "archived_sessions"),
      ...days.map(day => path.join(home, "sessions", day))]);
    const entries = await Promise.all(directories.map(async dir => {
      const files = (await dirEntries(dir)).filter(d => d.isFile() && ROLLOUT.test(d.name)
        && (!id || isPersistedCodexTranscript(path.join(dir, d.name), id)));
      signal?.throwIfAborted();
      const candidates = files.sort((a, b) => b.name.localeCompare(a.name)).slice(0, id ? 4 : 120)
        .map(d => path.join(dir, d.name));
      return Promise.all(candidates.map(async file => ({ file, at: (await fs.promises.lstat(file).catch(() => null))?.mtimeMs || 0 })));
    }));
    return entries.flat().filter(row => row.at).sort((a, b) => b.at - a.at).slice(0, cap);
  }

  async function readFile(file, id, limit, { signal, maxBytes = TAIL, excerptScope, turnId } = {}) {
    signal?.throwIfAborted();
    if (!isPersistedCodexTranscript(file, id)) return null;
    const validDir = await fs.promises.realpath(path.dirname(file));
    const normalized = await fs.promises.realpath(file);
    if (normalized !== path.join(validDir, path.basename(file))) return null;
    // Both inventory and App Server hints must stay inside an authorized profile.
    const roots = (await Promise.all(homes.flatMap(home => ["sessions", "archived_sessions"]
      .map(dir => fs.promises.realpath(path.join(home, dir)).catch(() => null))))).filter(Boolean);
    if (!roots.some(root => normalized.startsWith(root + path.sep))) return null;
    const handle = await fs.promises.open(normalized, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK | (fs.constants.O_NOFOLLOW || 0));
    try {
      const { size, isFile } = await handle.stat().then(stat => ({ size: stat.size, isFile: stat.isFile() }));
      if (!isFile || !size) return null;
      const header = Buffer.alloc(Math.min(size, HEAD));
      const head = await handle.read(header, 0, header.length, 0);
      const first = header.subarray(0, head.bytesRead).toString("utf8").split("\n", 1)[0];
      const session = JSON.parse(first);
      if (session.type !== "session_meta" || nativeSessionId(session.payload?.id) !== id) return null;
      if (classifySessionMeta(session.payload) === ROLE_SUBAGENT) return { rawSessionId: id, internal: true, turns: [] };
      const start = Math.max(0, size - maxBytes);
      const tail = Buffer.alloc(size - start);
      const { bytesRead } = await handle.read(tail, 0, tail.length, start);
      signal?.throwIfAborted();
      const lines = tail.toString("utf8", 0, bytesRead).split("\n");
      if (start) lines.shift();
      const kind = isCodexDesktopSession(session.payload.originator, session.payload.source) ? "desktop" : "cli";
      return { rawSessionId: id, kind, cwd: session.payload.cwd || "",
        turns: projectTurns(lines, id, session.payload, limit, { excerptScope, turnId }).map(turn => ({ ...turn, clientKind: kind })) };
    } finally { await handle.close(); }
  }

  async function load(file, id, limit, options) {
    try { return await readFile(file, id, limit, options); } catch (error) {
      if (options.signal?.aborted) throw options.signal.reason;
      return null;
    }
  }
  async function read(id, limit = 3, { signal, transcriptPath, fullText = true, excerptScope, turnId } = {}) {
    id = nativeSessionId(id);
    if (!id) return [];
    const options = { signal, maxBytes: fullText ? 16 * 1024 * 1024 : TAIL, excerptScope, turnId };
    const userTurns = result => {
      if (result?.internal) throw Object.assign(new Error("This is an internal Codex subagent transcript."), { code: "CODEX_INTERNAL_TRANSCRIPT" });
      return result?.turns || [];
    };
    if (transcriptPath) {
      const hinted = await load(transcriptPath, id, limit, options);
      if (hinted) return userTurns(hinted);
    }
    const found = (await inventory(id, signal, 4));
    if (found.length !== 1) return [];
    return userTurns(await load(found[0].file, id, limit, options));
  }
  async function recent({ signal, kind, excerptScope } = {}) {
    const found = await inventory(null, signal);
    const loaded = await Promise.all(found.map(row => load(row.file,
      ROLLOUT.exec(path.basename(row.file))?.[1].toLowerCase(), 4, { signal, excerptScope })));
    const repeats = new Set(loaded.filter(Boolean).filter((row, i) => loaded.some((other, j) => i !== j && other?.rawSessionId === row.rawSessionId))
      .map(row => row.rawSessionId));
    return loaded.filter(row => row?.turns.length && !repeats.has(row.rawSessionId) && (!kind || row.kind === kind));
  }
  return { read, recent };
}

module.exports = { createCodexRolloutReader, codexTerminalStatus };
