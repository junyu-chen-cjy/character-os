"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const root = path.resolve(__dirname, "..");
const target = path.resolve(process.argv[2] || path.join(root, "dist", "character-relay-v1.tar.gz"));
fs.mkdirSync(path.dirname(target), { recursive: true });
execFileSync("tar", ["-czf", target, "-C", root,
  "relay/server.js", "relay/store.js", "relay/package.json", "relay/package-lock.json",
  "relay/character-relay.service", "relay/character-relay.env.example", "relay/README.md",
  "src/network/character/protocol.js",
]);
console.log(target);
