"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { CODEX_THREAD_ID_RE } = require("../codex-thread-id");
const { count, fingerprint, label } = require("./core");
const { directories } = require("./jsonl-reader");

const SOURCE = "antigravity-native-timing";
const MAX_BLOB = 2 * 1024 * 1024;
const REPLAY_ROWS = 512;
const BATCH = 20;
const OPEN = new Set([1, 2, 8, 9, 11]);
const PLANNER_RESPONSE = 15;

// Reads the small subset of the SQLite protobuf wire format used for timing.
// Length-delimited prompt, tool and response fields are skipped as byte ranges.
function varint(bytes, cursor) {
  let value = 0;
  for (let offset = 0; offset < 10 && cursor.pos < bytes.length; offset++) {
    const byte = bytes[cursor.pos++];
    value += (byte & 127) * (2 ** (offset * 7));
    if (byte < 128) return value;
  }
  throw new Error("Invalid protobuf varint");
}

function* fields(bytes) {
  if (!bytes) return;
  const cursor = { pos: 0 };
  while (cursor.pos < bytes.length) {
    const tag = varint(bytes, cursor);
    const field = Math.floor(tag / 8);
    const wire = tag % 8;
    if (!field || field >= 2 ** 29) throw new Error("Invalid protobuf field");
    if (wire === 0) {
      yield [field, varint(bytes, cursor)];
    } else if (wire === 2) {
      const size = varint(bytes, cursor);
      const end = cursor.pos + size;
      if (end > bytes.length) throw new Error("Invalid protobuf length");
      yield [field, bytes.subarray(cursor.pos, end)];
      cursor.pos = end;
    } else if (wire === 1 || wire === 5) {
      cursor.pos += wire === 1 ? 8 : 4;
      if (cursor.pos > bytes.length) throw new Error("Invalid protobuf length");
    } else {
      throw new Error("Unsupported protobuf wire type");
    }
  }
}

function select(bytes, wanted) {
  const result = {};
  for (const [field, value] of fields(bytes)) if (wanted.includes(field)) result[field] = value;
  return result;
}

function millis(bytes) {
  if (!ArrayBuffer.isView(bytes)) return null;
  const { 1: seconds = 0, 2: nanos = 0 } = select(bytes, [1, 2]);
  if (count(seconds) === null || count(nanos) === null || nanos >= 1_000_000_000) return null;
  const value = seconds * 1000 + nanos / 1_000_000;
  return value > 0 && value <= Number.MAX_SAFE_INTEGER ? value : null;
}

function parseAntigravityGeneration(blob) {
  let chat;
  const stepIndices = new Set();
  for (const [field, value] of fields(blob)) {
    if (field === 1) chat = value;
    if (field !== 2) continue;
    if (typeof value === "number") {
      stepIndices.add(value);
    } else {
      const cursor = { pos: 0 };
      while (cursor.pos < value.length && stepIndices.size <= 64) stepIndices.add(varint(value, cursor));
    }
    if (stepIndices.size > 64) return null;
  }
  const meta = select(chat, [4, 11, 12, 19, 21]);
  const usage = select(meta[4], [3, 9, 10]);
  const model = [meta[19], meta[21]].find(value => ArrayBuffer.isView(value) && value.length <= 160);
  return { stepIndices: [...stepIndices], output: count(usage[3]), reasoning: count(usage[9]),
    response: count(usage[10]), ttftMs: millis(meta[11]), streamMs: millis(meta[12]),
    model: model ? label(Buffer.from(model).toString("utf8")) : null };
}

function makeAntigravitySample(blob, readStep, meta) {
  if (!blob) return null;
  const request = parseAntigravityGeneration(blob);
  if (!request || request.output === null) return null;
  const planners = request.stepIndices.map(readStep).filter(step => step?.step_type === PLANNER_RESPONSE);
  if (planners.length !== 1 || ![3, 5].includes(planners[0].status)) return null;
  const step = planners[0];
  const stepMeta = select(step.metadata, [1, 6, 7, 9]);
  const stepUsage = select(stepMeta[9], [3, 11]);
  if (count(stepUsage[3]) !== request.output) return null;
  const created = millis(stepMeta[1]);
  const first = millis(stepMeta[6]);
  const finished = millis(stepMeta[7]);
  const elapsed = finished - created;
  if (!created || !finished || elapsed < 150 || elapsed > 600_000) return null;
  const ttftMs = request.ttftMs && request.ttftMs <= elapsed + 25 ? request.ttftMs : null;
  const metrics = { model: { tokens: request.output, durationMs: elapsed, accuracy: "native" } };
  // Buffered or inconsistent stage timers still have a valid end-to-end
  // request rate, but don't provide a usable decode denominator.
  if (first && first >= created && request.streamMs >= 150 && ttftMs
      && Math.abs((finished - first) - request.streamMs) <= Math.max(25, request.streamMs * 0.05)
      && Math.abs((first - created) - ttftMs) <= Math.max(25, ttftMs * 0.05)) {
    metrics.decode = { tokens: request.output, durationMs: request.streamMs, accuracy: "native",
      windows: [[Math.round(first), Math.round(finished)]] };
  }
  const nativeKey = stepUsage[11];
  const id = ArrayBuffer.isView(nativeKey) && nativeKey.length > 0 && nativeKey.length <= 160
    ? fingerprint("antigravity-generation", Buffer.from(nativeKey).toString("hex"))
    : fingerprint(meta.sessionId, "generation", step.idx, Math.floor(created));
  return { ...meta, model: request.model, kind: "generation", id, at: Math.round(finished), source: SOURCE,
    metrics, ttftMs, breakdown: { output: request.output, response: request.response, reasoning: request.reasoning } };
}

function antigravityGenerationSources(telemetry, home = os.homedir(), now = Date.now) {
  return ["antigravity", "antigravity-ide", "antigravity-cli"].map(directory => {
    const root = path.join(home, ".gemini", directory, "conversations");
    const client = directory === "antigravity" ? "antigravity-desktop" : directory;
    const matches = name => name.endsWith(".db") && CODEX_THREAD_ID_RE.test(name.slice(0, -3));
    const lstat = file => fs.promises.lstat(file).catch(() => null);
    return {
      root, matches,
      resolve: file => file.replace(/\.db-wal$/, ".db"),
      key: file => fingerprint("antigravity-generation-file", file),
      async discover() {
        const results = [];
        for (const entry of await directories(root)) {
          if (!entry.isFile() || !matches(entry.name)) continue;
          const file = path.join(root, entry.name);
          const [db, wal] = await Promise.all([lstat(file), lstat(`${file}-wal`)]);
          if (Math.max(db?.mtimeMs ?? 0, wal?.mtimeMs ?? 0) >= now() - 48 * 3_600_000) results.push(file);
        }
        return results;
      },
      async scan(file, stat, last) {
        const wal = await lstat(`${file}-wal`);
        if (wal && (!wal.isFile() || !(await lstat(`${file}-shm`))?.isFile())) return null;
        const identity = [stat.dev, stat.ino, stat.birthtimeMs].join(":");
        const revision = [stat.mtimeMs, stat.size, wal?.mtimeMs, wal?.size].join(":");
        const sameDatabase = last?.windowVersion === 1 && last.identity === identity;
        if (sameDatabase && last.revision === revision && !last.more) return null;
        const uri = pathToFileURL(file);
        if (!wal) uri.searchParams.set("immutable", "1");
        const { DatabaseSync } = require("node:sqlite");
        const db = new DatabaseSync(uri, { readOnly: true });
        try {
          const meta = { sessionId: fingerprint("antigravity", path.basename(file, ".db").toLowerCase()),
            agent: "antigravity", client };
          const head = db.prepare("SELECT max(idx) AS idx FROM gen_metadata").get().idx;
          const follow = sameDatabase && last.idx <= head;
          const idx = follow ? last.idx - (last.more ? 0 : 3) : (head ?? 0) - REPLAY_ROWS;
          const data = db.prepare(`SELECT idx, CASE WHEN length(data) <= ${MAX_BLOB} THEN data END AS blob
            FROM gen_metadata WHERE idx > ? ORDER BY idx LIMIT ${BATCH}`);
          const getStep = db.prepare(`SELECT idx, step_type, status, metadata FROM steps
            WHERE idx = ? AND length(metadata) <= 65536`);
          let end = follow ? last.idx : -1;
          for (const row of data.iterate(idx)) {
            end = Math.max(row.idx, end);
            let sample;
            try {
              sample = makeAntigravitySample(row.blob, index => getStep.get(index), meta);
            } catch { /* Unknown or malformed record versions leave timing unavailable. */ }
            if (sample) telemetry.record(sample);
          }
          const tail = db.prepare(`SELECT step_type, status, metadata FROM steps
            WHERE length(metadata) <= 65536 ORDER BY idx DESC LIMIT 1`).get();
          if (tail) {
            const times = select(tail.metadata, [1, 6, 7, 8]);
            const at = Math.floor(Math.max(0, ...Object.values(times).map(millis).filter(Boolean)));
            let phase = null;
            if (OPEN.has(tail.status)) {
              if (tail.step_type === PLANNER_RESPONSE) phase = times[6] ? "generating" : "waiting";
              else if (tail.step_type !== 14) phase = "tools";
            } else if (tail.step_type === PLANNER_RESPONSE) phase = "idle";
            if (at) telemetry.session(meta, at, { generationPhase: phase });
          }
          const more = head !== null && end < head;
          return { cursor: { identity, revision, idx: end, at: now(), more, windowVersion: 1 }, more };
        } finally {
          db.close();
        }
      },
    };
  });
}

module.exports = { antigravityGenerationSources, makeAntigravitySample };
