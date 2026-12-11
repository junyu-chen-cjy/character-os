"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { createHash, randomBytes, randomUUID, timingSafeEqual } = require("node:crypto");
const { atomicWriteJson } = require("./quota-credential-store");

const SCOPES = Object.freeze(["read", "chat", "prepare", "approve", "control", "memory", "reports", "preferences", "artifacts"]);
const ACCESS_FILE = "client.json";
const TOKEN = /^cos_v1_[A-Za-z0-9_-]{43}$/;
const RETENTION = 24 * 60 * 60 * 1000;
const MAX_OPERATIONS = 1024;

class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function readPrivate(file, maxBytes) {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0));
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.size > maxBytes ||
        (process.getuid && (stat.uid !== process.getuid() || (stat.mode & 0o077)))) {
      throw new Error("Core API requires an owner-only regular file.");
    }
    return JSON.parse(fs.readFileSync(fd, "utf8"));
  } finally {
    fs.closeSync(fd);
  }
}

function readCredential(directory) {
  const value = readPrivate(path.join(directory, ACCESS_FILE), 4096);
  if (value?.version !== 1 || !/^[a-f0-9-]{36}$/.test(value.id) || !TOKEN.test(value.token) ||
      !Array.isArray(value.scopes) || value.scopes.some(scope => !SCOPES.includes(scope))) {
    throw new Error("Invalid Core API client configuration.");
  }
  return value;
}

const tokenHash = token => createHash("sha256").update(token).digest();

function createLocalAccess(directory) {
  function authenticate(header) {
    const token = typeof header === "string" && header.startsWith("Bearer ") ? header.slice(7) : "";
    if (!TOKEN.test(token)) return null;
    try {
      const config = readCredential(directory);
      if (timingSafeEqual(tokenHash(token), tokenHash(config.token))) {
        return { id: config.id, scopes: config.scopes };
      }
    } catch {}
    return null;
  }

  return { authenticate };
}

function provisionCredential(directory, scopes) {
  if (!scopes?.length || scopes.some(scope => !SCOPES.includes(scope))) throw new Error("Choose valid Core API scopes.");
  const credential = { version: 1, id: randomUUID(), token: "cos_v1_" + randomBytes(32).toString("base64url"),
    scopes: [...new Set(scopes)] };
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const file = path.join(directory, ACCESS_FILE);
  const descriptor = fs.openSync(file, "wx", 0o600);
  try {
    fs.writeFileSync(descriptor, JSON.stringify(credential) + "\n");
    fs.fsyncSync(descriptor);
  } finally {
    fs.closeSync(descriptor);
  }
  return { id: credential.id, scopes: credential.scopes };
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
}

function createIdempotency(directory, now = Date.now) {
  const file = path.join(directory, "operations.json");
  const inFlight = new Map();
  let records;

  function load() {
    if (records) return records;
    try {
      const result = readPrivate(file, 1024 * 1024);
      if (result?.version !== 1 || !Array.isArray(result.records)) throw new Error("Invalid Core API ledger.");
      records = new Map(result.records.map(row => [row.id, row]));
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      records = new Map();
    }
    return records;
  }

  function save(next) {
    atomicWriteJson(file, { version: 1, records: [...next.values()] });
    records = next;
  }

  async function run(clientId, key, request, execute) {
    if (typeof key !== "string" || !/^[A-Za-z0-9_-]{16,96}$/.test(key)) {
      throw new ApiError(400, "IDEMPOTENCY_KEY_REQUIRED", "Supply an Idempotency-Key with 16–96 URL-safe characters.");
    }
    const id = tokenHash(clientId + ":" + key).toString("hex");
    const fingerprint = tokenHash(JSON.stringify(canonical(request))).toString("hex");
    const at = now();
    const existing = load().get(id);
    if (existing && (existing.at > at - RETENTION || inFlight.has(id))) {
      if (existing.fingerprint !== fingerprint) throw new ApiError(409, "IDEMPOTENCY_CONFLICT", "This key is bound to a different request.");
      if (inFlight.has(id)) return { reply: await inFlight.get(id), replayed: true };
      if (!existing.reply) throw new ApiError(409, "OUTCOME_UNKNOWN", "The original operation may have started. Recover its state before issuing a fresh request.");
      return { reply: existing.reply, replayed: true };
    }

    const next = new Map([...load()].filter(([entryId, row]) => row.at > at - RETENTION || inFlight.has(entryId)));
    if (next.size >= MAX_OPERATIONS) throw new ApiError(429, "OPERATION_LIMIT", "The local operation journal is full for this 24-hour period.");
    const row = { id, fingerprint, at };
    next.set(id, row);
    save(next);
    const work = Promise.resolve().then(execute).then(reply => {
      save(new Map(load()).set(id, { ...row, reply }));
      return reply;
    });
    inFlight.set(id, work);
    try {
      return { reply: await work, replayed: false };
    } finally {
      inFlight.delete(id);
    }
  }

  return { run };
}

module.exports = { ApiError, SCOPES, ACCESS_FILE, createLocalAccess, createIdempotency, provisionCredential, readCredential, readPrivate };
