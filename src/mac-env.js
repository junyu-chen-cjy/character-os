"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

function compareSemverDesc(a, b) {
  const pa = String(a || "").replace(/^v/i, "").split(".").map((n) => parseInt(n, 10) || 0);
  const pb = String(b || "").replace(/^v/i, "").split(".").map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((pb[i] || 0) !== (pa[i] || 0)) return (pb[i] || 0) - (pa[i] || 0);
  }
  return String(b).localeCompare(String(a));
}

// Pure, fast, non-blocking macOS PATH enrichment for packaged apps launched from
// Finder / Spotlight / Launchpad (which inherit only /usr/bin:/bin:/usr/sbin:/sbin).
// Never spawns a user login shell (which can hang on slow .zshrc profiles).
function buildMacEnrichedPath({
  env = process.env,
  homeDir = os.homedir(),
  existsSync = fs.existsSync,
  readdirSync = fs.readdirSync,
} = {}) {
  const existing = String(env.PATH || "").split(":").filter(Boolean);
  const extras = [
    "/opt/homebrew/bin",
    "/opt/homebrew/sbin",
    "/usr/local/bin",
    "/usr/local/sbin",
    path.join(homeDir, ".local", "bin"),
    path.join(homeDir, ".gemini", "bin"),
    path.join(homeDir, ".volta", "bin"),
    path.join(homeDir, ".asdf", "shims"),
    path.join(homeDir, ".cargo", "bin"),
    "/Applications/Codex.app/Contents/Resources/codex-cli/bin",
    "/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin",
    path.join(homeDir, "Applications", "Codex.app", "Contents", "Resources", "codex-cli", "bin"),
    path.join(homeDir, "Applications", "ChatGPT.app", "Contents", "Resources", "codex-cli", "bin"),
  ];

  // Include active nvm node binary directory if installed
  const nvmDir = path.join(homeDir, ".nvm", "versions", "node");
  try {
    if (existsSync(nvmDir)) {
      const versions = readdirSync(nvmDir).sort(compareSemverDesc);
      for (const ver of versions.slice(0, 2)) {
        extras.push(path.join(nvmDir, ver, "bin"));
      }
    }
  } catch {}

  const systemDefaults = ["/usr/bin", "/bin", "/usr/sbin", "/sbin"];
  const seen = new Set();
  const out = [];
  const pushIfNew = (dir, mustExist) => {
    if (!dir || seen.has(dir)) return;
    if (mustExist) {
      try { if (!existsSync(dir)) return; } catch { return; }
    }
    seen.add(dir);
    out.push(dir);
  };

  for (const dir of existing) pushIfNew(dir, false);
  for (const dir of extras) pushIfNew(dir, true);
  for (const dir of systemDefaults) pushIfNew(dir, false);
  return out.join(":");
}

function ensureMacRuntimePath(options = {}) {
  if ((options.platform || process.platform) !== "darwin") return process.env.PATH || "";
  const enriched = buildMacEnrichedPath(options);
  process.env.PATH = enriched;
  return enriched;
}

module.exports = {
  buildMacEnrichedPath,
  ensureMacRuntimePath,
};
