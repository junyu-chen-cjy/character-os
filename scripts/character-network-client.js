#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const readline = require("node:readline/promises");
const { createNetworkClient, pairDevice } = require("../src/network/character/client");
const { readPrivate } = require("../src/core-api-access");

async function main(argv) {
  const args = [...argv];
  function option(name) {
    const index = args.indexOf(name);
    if (index < 0) return undefined;
    const value = args[index + 1];
    if (!value || value.startsWith("--")) throw new Error("Missing value for " + name);
    args.splice(index, 2);
    return value;
  }
  const file = path.resolve(option("--file") || ".character-network-client.json");
  const relay = option("--relay");
  const name = option("--name");
  const key = option("--key");
  const cursor = option("--cursor");
  const [command, route, input] = args;

  if (command === "pair") {
    if (!relay || !name) throw new Error("Use pair --relay <origin> --name <name> --file <private file>.");
    if (fs.existsSync(file)) throw new Error("Choose a new credential file.");
    const rl = readline.createInterface({ input: process.stdin, output: process.stderr, terminal: false });
    const code = await new Promise((resolve, reject) => {
      rl.once("line", resolve);
      rl.once("close", () => reject(new Error("Provide the pairing code on stdin.")));
    }).finally(() => rl.close());
    const credentials = await pairDevice({ relay, code, name,
      onFingerprint: value => console.error("Compare this fingerprint in Settings: " + value) });
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    const fd = fs.openSync(file, "wx", 0o600);
    try {
      fs.writeFileSync(fd, JSON.stringify(credentials) + "\n");
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    console.log(JSON.stringify({ deviceId: credentials.deviceId, clientId: credentials.clientId, scopes: credentials.scopes,
      expiresAt: credentials.expiresAt, file }, null, 2));
    return;
  }

  if (!["devices", "watch", "get", "post", "patch", "delete"].includes(command)) {
    throw new Error("Use pair, devices, watch, or get/post/patch/delete /route [JSON|-].");
  }
  const credentials = readPrivate(file, 4096);
  const client = createNetworkClient({ credentials });
  const controller = new AbortController();
  process.once("SIGINT", () => controller.abort());
  try {
    if (command === "devices") console.log(JSON.stringify(await client.devices(), null, 2));
    else if (command === "watch") {
      for await (const event of client.events({ cursor, signal: controller.signal })) console.log(JSON.stringify(event));
    } else {
      const body = input === "-" ? JSON.parse(fs.readFileSync(0, "utf8")) : input === undefined ? undefined : JSON.parse(input);
      console.log(JSON.stringify(await client.request(command.toUpperCase(), route, { body, key, signal: controller.signal }), null, 2));
    }
  } finally {
    client.close();
  }
}
if (require.main === module) main(process.argv.slice(2)).catch(error => {
  console.error(JSON.stringify({ code: error.code, status: error.status, message: error.message, key: error.idempotencyKey }));
  process.exitCode = 1;
});
