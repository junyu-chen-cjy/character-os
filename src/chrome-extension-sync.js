"use strict";

const fs = require("node:fs");
const path = require("node:path");

function resolveBundledGeminiExtensionSource({
  appDir = path.resolve(__dirname, ".."),
  isPackaged = false,
  resourcesPath = process.resourcesPath || "",
  fsApi = fs,
} = {}) {
  const candidates = [];
  if (isPackaged && resourcesPath) {
    candidates.push(path.join(resourcesPath, "app.asar.unpacked", "extensions", "gemini-quota"));
  }
  const unpacked = path.join(appDir, "extensions", "gemini-quota").replace(/app\.asar([\\/])/, "app.asar.unpacked$1");
  candidates.push(unpacked);
  candidates.push(path.join(appDir, "extensions", "gemini-quota"));

  for (const dir of candidates) {
    try {
      if (dir && fsApi.existsSync(path.join(dir, "manifest.json"))) return dir;
    } catch {}
  }
  return null;
}

// Copies the bundled Chrome Gemini Quota extension into a stable, permanent
// user-writable directory under `<userData>/extensions/gemini-quota/` so Chrome
// never depends on a volatile git source repo or internal `.app/Contents/Resources/` path.
// Because `manifest.json` carries a pinned `key`, Chrome keeps the exact same
// Extension ID after moving from the source repo to this stable directory.
function syncStableChromeExtension({
  userDataDir,
  appDir = path.resolve(__dirname, ".."),
  isPackaged = false,
  resourcesPath = process.resourcesPath || "",
  fsApi = fs,
} = {}) {
  if (!userDataDir) return { status: "skipped", path: null };
  const srcDir = resolveBundledGeminiExtensionSource({ appDir, isPackaged, resourcesPath, fsApi });
  const destDir = path.join(userDataDir, "extensions", "gemini-quota");
  if (!srcDir) {
    return { status: "source-missing", path: fsApi.existsSync(destDir) ? destDir : null };
  }

  fsApi.mkdirSync(destDir, { recursive: true });
  const entries = fsApi.readdirSync(srcDir, { withFileTypes: true });
  let updated = 0;
  for (const entry of entries) {
    if (!entry.isFile() || entry.name.startsWith(".")) continue;
    const srcFile = path.join(srcDir, entry.name);
    const destFile = path.join(destDir, entry.name);
    const srcBuf = fsApi.readFileSync(srcFile);
    let same = false;
    try {
      if (fsApi.existsSync(destFile)) {
        same = fsApi.readFileSync(destFile).equals(srcBuf);
      }
    } catch {}
    if (!same) {
      fsApi.writeFileSync(destFile, srcBuf);
      updated += 1;
    }
  }
  return { status: "ok", path: destDir, source: srcDir, updated };
}

module.exports = {
  resolveBundledGeminiExtensionSource,
  syncStableChromeExtension,
};
