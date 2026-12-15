"use strict";

const { spawn, execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { findCodexBinary } = require("../codex-app-server-quota");
const { findAntigravityBinary } = require("../antigravity-cli-quota");

const error = code => Object.assign(new Error(code), { code });
function executable(provider) {
  const file = provider === "codex" ? findCodexBinary() : findAntigravityBinary();
  if (!file) throw error("CLI_UNAVAILABLE");
  return file;
}

// Login remains owned by each installed CLI. Never pass through API keys,
// cloud billing overrides, inherited thread IDs or arbitrary tool credentials.
function environment() {
  const keep = ["HOME", "USER", "PATH", "TMPDIR", "LANG", "LC_ALL", "SHELL", "SystemRoot", "USERPROFILE", "LOCALAPPDATA", "APPDATA"];
  return { ...Object.fromEntries(keep.filter(k => process.env[k]).map(k => [k, process.env[k]])),
    CI: "true", BROWSER: "false", NO_COLOR: "1", AGY_CLI_DISABLE_AUTO_UPDATE: "true" };
}

async function command(provider, args, cwd, signal) {
  const result = await promisify(execFile)(executable(provider), args,
    { env: environment(), cwd, signal, timeout: 20000, maxBuffer: 524288, windowsHide: true });
  return (args[0] === "--help" ? result.stdout + result.stderr : result.stdout).trim();
}

function stream(provider, args, cwd, onMessage) {
  const child = spawn(executable(provider), args, { cwd, env: environment(), stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
  child.stdin.on("error", () => {});
  child.stderr.resume();
  const send = message => child.stdin.write(JSON.stringify(message) + "\n");
  let failure, buf = "", timer, killTimer;
  function close() {
    if (timer || child.exitCode != null) return;
    child.stdin.end();
    timer = setTimeout(() => {
      child.kill("SIGTERM");
      killTimer = setTimeout(() => child.kill("SIGKILL"), 2000);
      killTimer.unref();
    }, 500);
    timer.unref();
  }
  const exited = new Promise(resolve => {
    child.on("error", () => { failure = "PROVIDER_PROCESS_ERROR"; });
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", chunk => {
      if (failure) return;
      buf += chunk;
      if (buf.length > 4 * 1024 * 1024) {
        failure = "PROVIDER_FRAME_LIMIT";
        close();
        return;
      }
      const lines = buf.split("\n");
      buf = lines.pop();
      for (const line of lines) {
        if (!line.trim()) continue;
        try { onMessage(JSON.parse(line)); }
        catch (e) {
          failure = e instanceof SyntaxError ? "PROVIDER_BAD_FRAME" : e.code || "PROVIDER_EVENT_ERROR";
          close();
          break;
        }
      }
    });
    child.once("close", (code, signal) => {
      clearTimeout(timer);
      clearTimeout(killTimer);
      resolve({ code, signal, failure });
    });
  });
  return { send, close, exited, pid: child.pid, end: input => child.stdin.end(input) };
}

function rpc(args, cwd, notify) {
  const pending = new Map();
  let next = 0, closed = false;
  const pipe = stream("codex", args, cwd, msg => {
    if (msg.method && msg.id != null) {
      // No server request can grant itself broader access or credentials.
      const decision = { "item/commandExecution/requestApproval": { decision: "decline" },
        "item/fileChange/requestApproval": { decision: "decline" },
        "item/permissions/requestApproval": { permissions: {}, scope: "turn" } }[msg.method];
      pipe.send({ id: msg.id, ...(decision ? { result: decision } : { error: { code: -32601, message: "Unsupported" } }) });
      notify("permission.denied", msg.params ?? {});
    } else if (msg.id != null) {
      const p = pending.get(msg.id);
      if (!p) return;
      pending.delete(msg.id);
      if (msg.error) {
        const err = error("RPC_" + p.method.replaceAll("/", "_").toUpperCase() + "_" + msg.error.code);
        if (p.method === "turn/interrupt") err.detail = String(msg.error.message).slice(0,200);
        p.reject(err);
      }
      else p.resolve(msg.result);
    } else if (msg.method) notify(msg.method, msg.params || {});
  });
  pipe.exited.then(result => {
    closed = true;
    for (const p of pending.values()) p.reject(error(result.failure || "PROVIDER_EXIT"));
    pending.clear();
  });
  async function call(method, params) {
    if (closed) throw error("PROVIDER_EXIT");
    const id = ++next;
    let timer;
    try {
      return await new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject, method });
        timer = setTimeout(() => reject(error("RPC_TIMEOUT")), 20000);
        pipe.send({ method, id, params });
      });
    } finally {
      clearTimeout(timer);
      pending.delete(id);
    }
  }
  async function init() {
    const result = await call("initialize", { clientInfo: { name: "character_os", version: "1.0" },
      capabilities: { experimentalApi: true } });
    pipe.send({ method: "initialized", params: {} });
    return result;
  }
  return { ...pipe, init, call };
}

module.exports = { error, environment, executable, command, stream, rpc };
