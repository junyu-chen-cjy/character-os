"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { test } = require("node:test");
const { WebSocketServer } = require("ws");
const { openRelay } = require("../relay/server");
const { createDeviceConnector } = require("../src/network/character/connector");
const { createNetworkClient, pairDevice } = require("../src/network/character/client");
const { createCoreApi } = require("../src/core-api");
const { createChatService } = require("../src/chat-service");
const { connectSocket } = require("../src/network/character/ws-client");
const protocol = require("../src/network/character/protocol");

async function until(check) {
  for (let i = 0; i < 100; i++) {
    const result = check();
    if (result) return result;
    await delay(20);
  }
  throw new Error("Timed out waiting for the fixture.");
}

test("the JWE profile authenticates payloads and binds keys to session direction", async () => {
  const secret = protocol.secret();
  const [request, reply] = await protocol.sessionKeys(secret, "device", "client", "a", "b");
  const payload = { nonce: "b", text: "private chat and API key-shaped fixture" };
  const box = await protocol.seal(request, payload);
  assert.doesNotMatch(box, /private|fixture/);
  assert.deepEqual(await protocol.open(request, box), payload);
  await assert.rejects(protocol.open(reply, box));
  const parts = box.split(".");
  parts[4] = protocol.encode(Uint8Array.from({ length: 16 }, () => 1));
  await assert.rejects(protocol.open(request, parts.join(".")));
});

test("the SDK rejects a forged device proof and an authenticated hello replay", async t => {
  const credentials = { version: 1, deviceId: await protocol.sha256(protocol.secret()), clientId: protocol.id(),
    clientKey: protocol.secret(), refresh: protocol.secret() };
  const relay = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  await new Promise(resolve => relay.once("listening", resolve));
  t.after(() => { for (const socket of relay.clients) socket.terminate(); relay.close(); });
  credentials.relay = "http://127.0.0.1:" + relay.address().port;
  const previousNonce = protocol.id();
  const replay = await protocol.seal(await protocol.helloKey(credentials.clientKey, credentials.deviceId, credentials.clientId),
    { kind: "hello", deviceId: credentials.deviceId, clientId: credentials.clientId, clientNonce: previousNonce, nonce: protocol.id() });
  let receivedRequests = 0;
  let mode = "forgery";
  relay.on("connection", socket => socket.on("message", async raw => {
    const message = JSON.parse(raw);
    if (message.type !== "client") { receivedRequests++; return; }
    const box = mode === "forgery" ? await protocol.seal(
      await protocol.helloKey(protocol.secret(), credentials.deviceId, credentials.clientId),
      { kind: "hello", deviceId: credentials.deviceId, clientId: credentials.clientId, clientNonce: message.nonce, nonce: protocol.id() })
      : replay;
    socket.send(JSON.stringify({ type: "frame", box }));
  }));
  const fetchImpl = async () => Response.json({ token: protocol.secret(), expiresAt: Date.now() + 60_000 });
  for (const [attempt, code] of [["forgery", "DISCONNECTED"], ["replay", "DEVICE_AUTH_FAILED"]]) {
    mode = attempt;
    const client = createNetworkClient({ credentials, fetchImpl });
    try { await assert.rejects(client.request("GET", "/chats"), { code }); }
    finally { client.close(); }
  }
  assert.equal(receivedRequests, 0);
});

test("an independent client pairs over the Relay, recovers events and loses access when revoked", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "character-network-"));
  const directory = path.join(root, "core");
  const chat = createChatService({ app: { getPath: () => root } });
  const api = createCoreApi({ directory, chat, telemetry: { subscribe: () => () => {} },
    tools: { get_quota: { execute: async () => ({ services: [{ id: "codex", shortWindow: { remainingPercent: 42 } }] }) } } });
  const relay = openRelay({ directory: path.join(root, "relay"), localTest: true });
  const port = (await relay.listen(0)).port;
  const origin = "http://127.0.0.1:" + port;
  const connector = createDeviceConnector({ directory: path.join(root, "device"), coreApi: api, retryMs: 100 });
  let client;
  let second;
  t.after(async () => {
    client?.close();
    second?.close();
    connector.stop();
    api.close();
    await relay.close();
    fs.rmSync(root, { recursive: true, force: true });
  });
  assert.equal(connector.current().enabled, false);
  connector.start();
  connector.configure({ enabled: true, relay: origin });
  await until(() => connector.current().phase === "online");
  assert.equal((await fetch(origin + "/v1/devices")).status, 401);
  const unauthorized = await new Promise(resolve => {
    const socket = connectSocket(origin, { onOpen: () => socket.send({ type: "client", token: protocol.secret(), nonce: protocol.id() }),
      onMessage: message => { socket.close(); resolve(message.code); } });
  });
  assert.equal(unauthorized, "UNAUTHORIZED");

  const invite = await connector.invite();
  let fingerprint;
  const attempt = pairDevice({ relay: origin, code: invite.code, name: "Test device", onFingerprint: value => { fingerprint = value; } });
  const pending = await until(() => connector.current().pending);
  assert.equal(pending.fingerprint, fingerprint);
  await connector.decide({ id: pending.id, approved: true, scopes: ["read", "chat"] });
  const credentials = await attempt;
  await assert.rejects(pairDevice({ relay: origin, code: invite.code, name: "Replay" }), { code: "PAIR_UNAVAILABLE" });
  const wire = [];
  class RecordingSocket extends WebSocket {
    constructor(url) {
      super(url);
      this.addEventListener("message", event => wire.push(JSON.parse(event.data)));
    }
    send(frame) {
      wire.push(JSON.parse(frame));
      super.send(frame);
    }
  }
  client = createNetworkClient({ credentials, WebSocketImpl: RecordingSocket });
  assert.deepEqual(await client.devices(), [{ id: credentials.deviceId, online: true }]);
  assert.equal((await client.request("GET", "/quota")).data.services[0].shortWindow.remainingPercent, 42);
  await assert.rejects(client.request("GET", "/memory"), { code: "SCOPE_REQUIRED" });
  const cursor = (await client.request("GET", "/chats")).cursor;
  const key = "network-repeat-create-1";
  const request = { body: { title: "confidential-network-fixture" }, key };
  const created = await client.request("POST", "/chats", request);
  assert.equal((await client.request("POST", "/chats", request)).replayed, true);
  const framed = wire.filter(message => message.type === "frame");
  assert.ok(framed.length >= 5);
  assert.ok(framed.every(message => Object.keys(message).length === 2 && typeof message.box === "string" &&
    !message.box.includes("confidential-network-fixture") && !message.box.includes("/chats")));
  client.close();

  second = createNetworkClient({ credentials });
  const events = second.events({ cursor, reconnect: false, signal: AbortSignal.timeout(5000) });
  const event = (await events.next()).value;
  assert.equal(event.event, "chat.changed");
  assert.equal(event.data.object.id, created.data.chatId);
  await events.return();
  assert.equal((await second.request("GET", "/chats")).data.total, 1);
  const sqliteText = fs.readdirSync(path.join(root, "relay")).map(name =>
    fs.readFileSync(path.join(root, "relay", name)).toString("latin1")).join("");
  for (const value of [credentials.clientKey, credentials.refresh, "confidential-network-fixture", invite.code]) {
    assert.equal(sqliteText.includes(value), false);
  }
  connector.revoke(credentials.clientId);
  await delay(100);
  await assert.rejects(second.request("GET", "/chats"), { code: "UNAUTHORIZED" });
});
