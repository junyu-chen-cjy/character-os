"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");

const READ_SIZE = 512 * 1024;
const MAX_LINE_SIZE = 2 * 1024 * 1024;
const MAX_QUEUE = 10_000;
const DISCOVER_MS = 30_000;

async function directories(dir) {
  try { return await fs.promises.readdir(dir, { withFileTypes: true }); } catch { return []; }
}

// The same reader serves Codex and Antigravity. Cursor state contains only
// adapter metadata and counters. Incomplete records are reread after restart.
async function boundaryHash(handle, offset) {
  const size = Math.min(offset, 256);
  const bytes = Buffer.alloc(size);
  await handle.read(bytes, 0, size, offset - size);
  return createHash("sha256").update(bytes).digest("hex").slice(0, 16);
}

function createJsonlReader({
  sources, loadCursor = () => null, saveCursor = () => {}, now = Date.now, rescanMs = DISCOVER_MS,
}) {
  const queue = new Map();
  const cursors = new Map();
  const watches = new Map();
  let lastDiscovery = -Infinity;
  let timer;
  let scheduledAt = Infinity;
  let stopped = true;
  let running = false;
  let wakePending = false;

  function enqueue(source, absolute) {
    absolute = source.resolve?.(absolute) ?? absolute;
    const relative = path.relative(source.root, absolute);
    if (!relative || relative.startsWith("..") || path.isAbsolute(relative) || !source.matches(relative)) return;
    if (queue.size < MAX_QUEUE) queue.set(absolute, source);
  }

  async function scanFile(source, file) {
    let handle;
    try {
      const directoryEntry = await fs.promises.lstat(file);
      if (!directoryEntry.isFile()) return false;
      if (source.scan) {
        const key = source.key(file);
        const last = cursors.get(file) ?? loadCursor(key);
        const update = await source.scan(file, directoryEntry, last);
        if (!update || stopped) return false;
        if (cursors.size >= MAX_QUEUE) cursors.delete(cursors.keys().next().value);
        cursors.set(file, update.cursor);
        saveCursor(key, update.cursor);
        return update.more;
      }
      handle = await fs.promises.open(file, "r");
      const stat = await handle.stat();
      if (directoryEntry.ino !== stat.ino || directoryEntry.dev !== stat.dev) return false;
      const identity = [stat.dev, stat.ino, stat.birthtimeMs].join(":");
      const sourceKey = source.key(file);
      let cursor = cursors.get(file);
      if (!cursor) {
        cursor = loadCursor(sourceKey);
      }
      const fromDisk = cursor && !cursors.has(file);
      if (!cursor || cursor.identity !== identity || stat.size < cursor.offset
        || (cursor.boundary && cursor.mtime !== stat.mtimeMs && cursor.boundary !== await boundaryHash(handle, cursor.offset))) {
        cursor = { identity, offset: 0, state: {}, discard: false, at: now() };
      } else if (fromDisk) {
        source.restore?.(file, cursor.state);
      }
      const replayVersion = source.replayVersion ?? 1;
      if (source.replayTail && (Number(cursor.generationReplayed) || 0) < replayVersion) {
        cursor.generationReplayed = replayVersion;
        const end = cursor.replay?.end ?? cursor.offset;
        if (end > 0 && stat.mtimeMs >= now() - (source.replayMaxAge ?? 48 * 3_600_000)) {
          const start = source.replayFromStart ? 0 : Math.max(0, end - source.replayTail);
          cursor.replay = { end, generationAt: stat.mtimeMs >= now() - 48 * 3_600_000
            ? Math.max(0, end - source.replayTail) : end, state: source.replaySeed?.(cursor.state) ?? {} };
          cursor.offset = start;
          cursor.discard = start > 0;
          cursor.boundary = null;
        }
        saveCursor(sourceKey, cursor);
      }
      if (stat.size === cursor.offset) {
        if (cursor.offset > 0) cursors.set(file, cursor);
        return false;
      }
      const buffer = Buffer.allocUnsafe(Math.min(MAX_LINE_SIZE, stat.size - cursor.offset));
      let length = 0;
      while (length < buffer.length) {
        const { bytesRead } = await handle.read(buffer, length, Math.min(READ_SIZE, buffer.length - length), cursor.offset + length);
        length += bytesRead;
        if (!bytesRead || buffer.subarray(length - bytesRead, length).includes(10)) break;
      }
      if (stopped || !length) return false;
      const bytes = buffer.subarray(0, length);
      let processed = 0;
      while (processed < bytes.length) {
        const end = bytes.indexOf(10, processed);
        if (end === -1) break;
        if (!cursor.discard) {
          const line = bytes.toString("utf8", processed, end);
          if (cursor.replay) {
            const { replay } = cursor;
            replay.state = source.onLine(file, replay.state, line, { replay: true,
              quotaOnly: cursor.offset + processed < replay.generationAt }) ?? replay.state;
          } else {
            cursor.state = source.onLine(file, cursor.state, line) ?? cursor.state;
          }
        }
        cursor.discard = false;
        processed = end + 1;
        if (cursor.replay && cursor.offset + processed >= cursor.replay.end) {
          cursor.state = source.finishReplay?.(cursor.state, cursor.replay.state) ?? cursor.state;
          delete cursor.replay;
        }
      }
      if (processed === 0 && length === MAX_LINE_SIZE) {
        cursor.discard = true;
        processed = length;
      }
      if (processed > 0) {
        cursor.offset += processed;
        cursor.at = now();
        cursor.boundary = await boundaryHash(handle, cursor.offset);
        cursor.mtime = stat.mtimeMs;
        if (stopped) return false;
        if (cursors.size >= MAX_QUEUE) cursors.delete(cursors.keys().next().value);
        cursors.set(file, cursor);
        saveCursor(sourceKey, cursor);
      }
      return processed > 0 && cursor.offset < stat.size;
    } catch {
      return false;
    } finally {
      if (handle) await handle.close().catch(() => {});
    }
  }

  function schedule(delay) {
    if (stopped) return;
    const deadline = now() + delay;
    if (deadline >= scheduledAt) return;
    clearTimeout(timer);
    scheduledAt = deadline;
    timer = setTimeout(() => {
      scheduledAt = Infinity;
      void poll();
    }, delay);
    timer.unref?.();
  }

  async function poll() {
    if (stopped || running) return;
    running = true;
    wakePending = false;
    try {
      if (now() - lastDiscovery >= rescanMs) {
        lastDiscovery = now();
        for (const source of sources) {
          if (!watches.has(source.root)) {
            try {
              const watcher = fs.watch(source.root, { recursive: true, persistent: false }, (_event, relative) => {
                if (!relative || stopped) return;
                enqueue(source, path.join(source.root, relative));
                if (!queue.size) return;
                if (running) wakePending = true;
                else schedule(350);
              });
              watcher.on("error", () => { watcher.close(); watches.delete(source.root); });
              watches.set(source.root, watcher);
            } catch {}
          }
          try {
            for (const file of await source.discover()) enqueue(source, file);
          } catch {}
        }
      }
      for (const [file, source] of [...queue].slice(0, 24)) {
        if (stopped) break;
        queue.delete(file);
        if (await scanFile(source, file)) enqueue(source, file);
      }
    } finally {
      running = false;
      schedule(wakePending || queue.size ? 350 : rescanMs);
    }
  }

  function start() {
    if (!stopped) return;
    stopped = false;
    lastDiscovery = -Infinity;
    schedule(0);
  }

  function stop() {
    stopped = true;
    clearTimeout(timer);
    scheduledAt = Infinity;
    for (const watcher of watches.values()) watcher.close();
    watches.clear();
    queue.clear();
  }

  function nudge({ discover = true } = {}) {
    if (stopped) return;
    if (discover && now() - lastDiscovery >= 2500) {
      lastDiscovery = -Infinity;
    }
    if (running) wakePending = true;
    else schedule(50);
  }

  return { start, stop, nudge };
}

module.exports = { createJsonlReader, directories };
