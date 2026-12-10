#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { ACCESS_FILE, SCOPES, readCredential, provisionCredential } = require("../src/core-api-access");

function defaultUserData() {
  if (process.platform === "darwin") return path.join(os.homedir(), "Library", "Application Support", "Character OS");
  if (process.platform === "win32" && process.env.APPDATA) return path.join(process.env.APPDATA, "Character OS");
  return path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config"), "Character OS");
}

class CoreClientError extends Error {
  constructor(status, body) {
    super(body?.error?.message || "Core API request failed.");
    this.code = body?.error?.code || "HTTP_ERROR";
    this.status = status;
  }
}

function createCoreClient({ port = 23333, userData = defaultUserData(), token } = {}) {
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error("Choose a valid local port.");
  const credential = token || readCredential(path.join(userData, "core-api-v1")).token;
  const base = "http://127.0.0.1:" + port + "/api/v1";

  function fetchLocal(route, options) {
    if (typeof route !== "string" || !route.startsWith("/") || route.startsWith("//") ||
        route.includes("\\") || /(?:^|\/)\.{1,2}(?:\/|\?|$)/.test(route)) throw new Error("Use a relative Core API route.");
    return fetch(base + route, {
      ...options, redirect: "error",
      headers: { ...options.headers, Authorization: "Bearer " + credential },
    });
  }

  async function request(method, route, { body, key, signal } = {}) {
    const writable = method !== "GET";
    const response = await fetchLocal(route, {
      method, signal: signal || AbortSignal.timeout(55_000),
      ...(writable ? { body: JSON.stringify(body || {}), headers: {
        "Content-Type": "application/json", "Idempotency-Key": key || randomUUID(),
      } } : {}),
    });
    if (!response.headers.get("content-type")?.startsWith("application/json")) throw new CoreClientError(response.status);
    const value = await response.json();
    if (!response.ok) throw new CoreClientError(response.status, value);
    return { ...value, replayed: response.headers.get("idempotency-replayed") === "true" };
  }

  async function* events({ cursor, signal } = {}) {
    const response = await fetchLocal("/events", { signal, headers: {
      Accept: "text/event-stream", ...(cursor ? { "Last-Event-ID": cursor } : {}),
    } });
    if (!response.ok) throw new CoreClientError(response.status, await response.json().catch(() => null));
    if (!response.headers.get("content-type")?.startsWith("text/event-stream")) throw new Error("Expected an event stream.");
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffered = "";
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return;
        buffered += decoder.decode(value, { stream: true });
        let end;
        while ((end = buffered.indexOf("\n\n")) !== -1) {
          const lines = buffered.slice(0, end).split("\n");
          buffered = buffered.slice(end + 2);
          const data = lines.find(line => line.startsWith("data: "));
          if (!data) continue;
          const event = lines.find(line => line.startsWith("event: "))?.slice(7);
          const id = lines.find(line => line.startsWith("id: "))?.slice(4);
          yield { event, id, data: JSON.parse(data.slice(6)) };
        }
        if (buffered.length > 512 * 1024) throw new Error("Event exceeds the client buffer limit.");
      }
    } finally {
      await reader.cancel().catch(() => {});
      reader.releaseLock();
    }
  }

  return { request, events };
}

async function main(argv) {
  const args = [...argv];
  function take(flag) {
    const index = args.indexOf(flag);
    if (index < 0) return undefined;
    if (!args[index + 1] || args[index + 1].startsWith("--")) throw new Error("Missing value for " + flag);
    return args.splice(index, 2)[1];
  }
  const userData = path.resolve(take("--user-data") || defaultUserData());
  const port = Number(take("--port") || "23333");
  const key = take("--key");
  const cursor = take("--cursor");
  const scopes = take("--scopes")?.split(",");
  const [command, route, input] = args;
  const directory = path.join(userData, "core-api-v1");
  if (command === "contract") {
    console.log(JSON.stringify(require("../src/core-api-contract").openapi(), null, 2));
    return;
  }
  if (command === "init") {
    if (!scopes || scopes.some(scope => !SCOPES.includes(scope))) throw new Error("Specify --scopes " + SCOPES.join(","));
    const client = provisionCredential(directory, scopes);
    console.log(JSON.stringify({ ...client, credentialFile: path.join(directory, ACCESS_FILE) }, null, 2));
    return;
  }
  if (command === "revoke") {
    fs.unlinkSync(path.join(directory, ACCESS_FILE));
    console.log("Local Core API credential revoked.");
    return;
  }
  if (!["watch", "get", "post", "patch", "delete"].includes(command)) {
    throw new Error("Use init, revoke, contract, watch, or get/post/patch/delete /route [JSON|-].");
  }
  const client = createCoreClient({ port, userData });
  if (command === "watch") {
    const controller = new AbortController();
    process.once("SIGINT", () => controller.abort());
    try {
      for await (const frame of client.events({ cursor, signal: controller.signal })) console.log(JSON.stringify(frame));
    } catch (error) {
      if (!controller.signal.aborted) throw error;
    }
  } else {
    const body = input === "-" ? JSON.parse(fs.readFileSync(0, "utf8")) : input ? JSON.parse(input) : undefined;
    console.log(JSON.stringify(await client.request(command.toUpperCase(), route, { body, key }), null, 2));
  }
}

if (require.main === module) main(process.argv.slice(2)).catch(error => {
  console.error(JSON.stringify({ status: error.status, code: error.code, message: error.message }));
  process.exitCode = 1;
});

module.exports = { createCoreClient, CoreClientError, defaultUserData };
