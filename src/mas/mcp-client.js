"use strict";

const { spawn } = require("node:child_process");
const fs = require("node:fs");
const { randomUUID } = require("node:crypto");
const { digest } = require("../agent-integration/dispatch-authorization");
const { key, integer, safe } = require("./agent-spec");
const { fail } = require("./domain");
const { normalizeToolSchema, parseAndValidateToolArguments } = require("./tool-governance");

const protocol = "2026-07-28";
const error = code => Object.assign(new Error(code), { code });
const maxBytes = 512 * 1024;
const meta = { "io.modelcontextprotocol/protocolVersion": protocol,
  "io.modelcontextprotocol/clientInfo": { name: "character-os", version: "1" },
  "io.modelcontextprotocol/clientCapabilities": {} };

// Host-only stdio transport. The server is a trusted local executable, NOT a sandbox.
// Authorization covers the exact command, arguments, cwd and credential reference.
function createMcpManager({ authorize, credential, audit = () => {} }) {
  const servers = new Map();
  function register({ id, executable, args = [], cwd, credentialRef, timeoutMs = 5000 }) {
    key(id);
    if (servers.has(id) || !Array.isArray(args) || args.length > 32 ||
      fs.realpathSync(executable) !== executable || fs.realpathSync(cwd) !== cwd || !fs.statSync(cwd).isDirectory()) fail("INVALID_SERVER");
    const config = { id, executable, cwd, args: args.map(a => safe(a, 1024)),
      credentialRef: credentialRef ? key(credentialRef) : null, timeoutMs: integer(timeoutMs, 60000, 50) };
    servers.set(id, { config, status: "offline", revision: 0, items: [] });
    return digest(config);
  }
  function get(id) {
    const s = servers.get(id);
    if (!s) fail("UNKNOWN_SERVER");
    return s;
  }
  function status(id) {
    const { status, revision, items, expiresAt } = get(id);
    return structuredClone({ id, protocol, status, revision, items, expiresAt });
  }
  function disconnect(id) {
    const s = get(id);
    s.cancelled = true;
    s.stop?.("MCP_CLOSED");
  }

  async function connect(id) {
    const s = get(id), c = s.config;
    if (s.status !== "offline") fail("SERVER_BUSY");
    s.status = "connecting";
    s.cancelled = false;
    try {
      if (await authorize?.(structuredClone(c)) !== digest(c)) fail("MCP_NOT_APPROVED");
      const env = {};
      if (c.credentialRef) {
        env.MCP_TOKEN = await credential?.(id, c.credentialRef);
        if (!env.MCP_TOKEN) fail("MCP_CREDENTIAL_UNAVAILABLE");
      }
      if (s.cancelled) fail("MCP_CANCELLED");
      if (fs.realpathSync(c.executable) !== c.executable || fs.realpathSync(c.cwd) !== c.cwd) fail("MCP_PATH_CHANGED");
      const child = spawn(c.executable, c.args, { cwd: c.cwd, shell: false, env, stdio: ["pipe","pipe","ignore"] });
      const pending = new Map();
      let buffer = "", stopped = false;
      function stop(code) {
        if (stopped) return;
        stopped = true;
        s.status = "offline";
        s.items = [];
        s.request = null;
        for (const item of pending.values()) item.finish(error(code));
        child.stdin.destroy();
        child.kill("SIGKILL");
      }
      s.stop = stop;
      for (const stream of [child, child.stdin, child.stdout]) stream.on("error", () => stop("MCP_IO"));
      child.on("exit", () => stop("MCP_EXIT"));
      child.stdout.setEncoding("utf8");
      child.stdout.on("data", chunk => {
        buffer += chunk;
        if (Buffer.byteLength(buffer) > maxBytes) return stop("MCP_SIZE");
        let end;
        while ((end = buffer.indexOf("\n")) >= 0) {
          let msg;
          try { msg = JSON.parse(buffer.slice(0, end)); } catch { return stop("MCP_PROTOCOL"); }
          buffer = buffer.slice(end + 1);
          const item = pending.get(msg?.id);
          if (msg?.jsonrpc !== "2.0" || !item || !!msg.error === !!msg.result || msg.method) return stop("MCP_PROTOCOL");
          if (env.MCP_TOKEN && JSON.stringify(msg).includes(env.MCP_TOKEN)) return stop("MCP_CREDENTIAL_ECHO");
          item.finish(msg.error ? error("MCP_REMOTE_ERROR")
            : msg.result?.resultType !== "complete" ? error("MCP_UNSUPPORTED_RESULT") : null, msg.result);
        }
      });
      s.request = (method, params, signal) => new Promise((resolve, reject) => {
        if (stopped || pending.size >= 8 || signal?.aborted) return reject(error("MCP_INACTIVE"));
        const requestId = randomUUID();
        const line = JSON.stringify({ jsonrpc: "2.0", id: requestId, method, params: { ...params, _meta: meta } });
        if (Buffer.byteLength(line) > maxBytes) return reject(error("MCP_SIZE"));
        const timer = setTimeout(() => stop("MCP_TIMEOUT"), c.timeoutMs);
        const abort = () => stop("MCP_CANCELLED");
        signal?.addEventListener("abort", abort, { once: true });
        pending.set(requestId, { finish(err, value) {
          clearTimeout(timer);
          signal?.removeEventListener("abort", abort);
          pending.delete(requestId);
          err ? reject(err) : resolve(value);
        } });
        child.stdin.write(line + "\n");
      });
      return await refresh(id);
    } catch (err) { disconnect(id); s.status = "offline"; throw err; }
  }

  async function refresh(id) {
    const s = get(id);
    if (!s.request || s.status === "refreshing") fail("MCP_INACTIVE");
    const request = s.request;
    s.status = "refreshing";
    try {
      const { capabilities, supportedVersions, ttlMs } = await request("server/discover", {});
      if (!Array.isArray(supportedVersions) || !supportedVersions.includes(protocol) || !capabilities ||
        !Number.isSafeInteger(ttlMs) || ttlMs < 0) fail("MCP_PROTOCOL");
      s.expiresAt = Date.now() + ttlMs;
      const items = [];
      for (const [kind, type, field] of [["tools","mcp","name"],["resources","resource","uri"],["prompts","prompt","name"]]) {
        if (!capabilities?.[kind]) continue;
        let cursor;
        for (let page = 0; page < 8; page++) {
          const result = await request(kind + "/list", { cursor });
          if (!Array.isArray(result[kind])) fail("MCP_PROTOCOL");
          for (const row of result[kind]) {
            const name = safe(row[field], 240);
            if (items.length >= 128 || items.some(i => i.type === type && i.name === name)) fail("MCP_CATALOG");
            const item = { name, type, description: String(row.description ?? "").slice(0, 280) };
            if (type === "mcp") {
              // Never compile server-provided regexes. Reject unsupported JSON Schema.
              if (row.inputSchema?.type !== "object" || /"pattern":/.test(JSON.stringify(row))) fail("INVALID_TOOL_SCHEMA");
              item.input = normalizeToolSchema(row.inputSchema);
              if (row.outputSchema) {
                if (row.outputSchema.type !== "object") fail("INVALID_TOOL_SCHEMA");
                item.output = normalizeToolSchema(row.outputSchema);
              }
            }
            items.push(item);
          }
          cursor = result.nextCursor;
          if (!cursor) break;
        }
        if (cursor) fail("MCP_CATALOG");
      }
      if (s.request !== request) fail("MCP_INACTIVE");
      if (digest(items) !== digest(s.items) || !s.revision) s.revision++;
      s.items = items;
      s.status = "ready";
      return status(id);
    } catch (e) { if (s.request === request) disconnect(id); throw e; }
  }

  // A host must explicitly review and pin a discovered revision and assign local
  // identifiers and privileges. There is no public call-by-name bypass.
  function bind(registry, id, revision, name, policy) {
    const s = get(id);
    const item = s.items.find(t => t.name === name && t.type === "mcp");
    if (s.status !== "ready" || s.revision !== revision || !item) fail("MCP_CHANGED");
    const connection = s.request;
    return registry.register({ ...policy, type: "mcp", provider: id, source: "stdio:" + id + ":" + revision,
      input: item.input, output: item.output, drivers: ["api"], verification: "discovered",
      sideEffect: policy.sideEffect ?? "approval-required" }, async (args, ctx) => {
      let state = "failed";
      try {
        if (s.status !== "ready" || Date.now() >= s.expiresAt || s.revision !== revision || s.request !== connection) fail("MCP_CHANGED");
        const reply = await connection("tools/call", { name, arguments: args }, ctx.signal);
        if (reply.isError || !Array.isArray(reply.content)) fail("MCP_TOOL_ERROR");
        if (item.output && (!reply.structuredContent || typeof reply.structuredContent !== "object" || !parseAndValidateToolArguments(reply.structuredContent, item.output).ok)) fail("MCP_INVALID_OUTPUT");
        state = "returned";
        return item.output ? reply.structuredContent : { untrusted: true, content: reply.content };
      } finally { audit({ server: id, revision, tool: policy.id, executionId: ctx.executionId, at: Date.now(), state }); }
    });
  }
  return { register, connect, status, refresh, bind, disconnect, close() { for (const id of servers.keys()) disconnect(id); } };
}

module.exports = { createMcpManager, protocol };
