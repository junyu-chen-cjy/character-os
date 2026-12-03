#!/usr/bin/env node
"use strict";

// Fast local macOS arm64 development deployment for Character OS.
//
// Pipeline:
//   1. Fast dir-only build (`electron-builder --mac dir --arm64`, skips DMG & ZIP).
//   2. Verify Bundle ID (`ai.junyuchen.characteros`), app name, and code signature
//      BEFORE touching `/Applications/Character OS.app` or stopping running instances.
//   3. Stage copy into `/Applications/.Character OS.app.staging` and verify signature.
//   4. Gracefully stop both running installed `/Applications/Character OS.app` and
//      any dev instance (`launch.js` / repo Electron) so port 23333 never collides.
//   5. Atomically swap `/Applications/Character OS.app` (keeping `.previous` backup).
//   6. Launch `/Applications/Character OS.app` via macOS LaunchServices (`open -a`)
//      and verify process + `GET http://127.0.0.1:23333/state === 200`.
//   7. If swap or startup health check fails, automatically restore `.previous`
//      and relaunch the last working version. Never touches userData or ~/.clawd.

const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { execFileSync, spawnSync } = require("node:child_process");

const ROOT = path.resolve(__dirname, "..");
const APP_NAME = "Character OS";
const EXPECTED_BUNDLE_ID = "ai.junyuchen.characteros";
const BUILT_APP = path.join(ROOT, "dist", "mac-arm64", `${APP_NAME}.app`);
const TARGET_APP = path.join("/Applications", `${APP_NAME}.app`);
const STAGING_APP = path.join("/Applications", `.${APP_NAME}.app.staging`);
const BACKUP_APP = path.join("/Applications", `.${APP_NAME}.app.previous`);
const USER_DATA_DIR = path.join(os.homedir(), "Library", "Application Support", APP_NAME);
const LOCAL_SIGNING_CONFIG_PATH = path.join(os.homedir(), ".config", "character-os", "local-signing.json");
const HEALTH_URL = "http://127.0.0.1:23333/state";

function resolveSigningIdentity({
  env = process.env,
  configPath = LOCAL_SIGNING_CONFIG_PATH,
  fsApi = fs,
} = {}) {
  const fromCsc = String(env.CSC_NAME || "").trim();
  if (fromCsc) return { identity: fromCsc, source: "env:CSC_NAME", explicit: true };
  const fromEnv = String(env.CHARACTER_OS_SIGN_IDENTITY || "").trim();
  if (fromEnv) return { identity: fromEnv, source: "env:CHARACTER_OS_SIGN_IDENTITY", explicit: true };
  try {
    if (configPath && fsApi.existsSync(configPath)) {
      const parsed = JSON.parse(fsApi.readFileSync(configPath, "utf8"));
      const saved = typeof parsed?.identity === "string" ? parsed.identity.trim() : "";
      if (saved && saved !== "-") {
        return { identity: saved, source: `local-config:${configPath}`, explicit: false };
      }
    }
  } catch {}
  return { identity: "", source: "default:ad-hoc", explicit: false };
}

function saveLocalSigningIdentity(identity, {
  configPath = LOCAL_SIGNING_CONFIG_PATH,
  fsApi = fs,
} = {}) {
  const trimmed = typeof identity === "string" ? identity.trim() : "";
  if (!trimmed || trimmed === "-" || !configPath) return false;
  fsApi.mkdirSync(path.dirname(configPath), { recursive: true, mode: 0o700 });
  const payload = JSON.stringify({ identity: trimmed, updatedAt: new Date().toISOString() }, null, 2) + "\n";
  fsApi.writeFileSync(configPath, payload, { mode: 0o600 });
  return true;
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function log(msg) {
  process.stdout.write(`[deploy:mac] ${msg}\n`);
}

function readPlistKey(plistPath, key) {
  return execFileSync("/usr/bin/plutil", ["-extract", key, "raw", plistPath], { encoding: "utf8" }).trim();
}

function getDesignatedRequirement(appPath) {
  return execFileSync("/usr/bin/codesign", ["-d", "-r-", appPath], { stdio: ["ignore", "pipe", "pipe"] })
    .toString("utf8").trim();
}

function verifyAppBundle(appPath, { requireCertificate = false } = {}) {
  const plistPath = path.join(appPath, "Contents", "Info.plist");
  if (!fs.existsSync(plistPath)) {
    throw new Error(`Missing Info.plist in ${appPath}`);
  }
  const bundleId = readPlistKey(plistPath, "CFBundleIdentifier");
  const bundleName = readPlistKey(plistPath, "CFBundleName");
  const version = readPlistKey(plistPath, "CFBundleShortVersionString");
  if (bundleId !== EXPECTED_BUNDLE_ID) {
    throw new Error(`Unexpected CFBundleIdentifier "${bundleId}" (expected "${EXPECTED_BUNDLE_ID}")`);
  }
  if (bundleName !== APP_NAME) {
    throw new Error(`Unexpected CFBundleName "${bundleName}" (expected "${APP_NAME}")`);
  }
  execFileSync("/usr/bin/codesign", ["--verify", "--verbose=1", appPath], { stdio: "pipe" });
  const detail = spawnSync("/usr/bin/codesign", ["-dv", "--verbose=4", appPath], { encoding: "utf8" });
  if (detail.status !== 0) throw new Error("Could not inspect the macOS app signing identity.");
  const authorities = [...detail.stderr.matchAll(/^Authority=(.+)$/gm)].map((m) => m[1].trim());
  const cdhash = (/^CDHash=(.+)$/m.exec(detail.stderr)?.[1] || "").trim();
  const hasCertificate = authorities.length > 0;
  if (requireCertificate && !hasCertificate) {
    throw new Error("Configured signing identity did not produce a certificate-signed app. Installed app was preserved.");
  }
  const frameworksDir = path.join(appPath, "Contents", "Frameworks");
  const helperApps = [];
  if (fs.existsSync(frameworksDir)) {
    for (const entry of fs.readdirSync(frameworksDir)) {
      if (!entry.endsWith(".app")) continue;
      const helperPath = path.join(frameworksDir, entry);
      execFileSync("/usr/bin/codesign", ["--verify", "--verbose=1", helperPath], { stdio: "pipe" });
      const helperDetail = spawnSync("/usr/bin/codesign", ["-dv", "--verbose=2", helperPath], { encoding: "utf8" });
      if (helperDetail.status !== 0) throw new Error(`Could not inspect helper signature: ${entry}`);
      const helperAuth = (/^Authority=(.+)$/m.exec(helperDetail.stderr)?.[1] || "").trim();
      if (requireCertificate && !helperAuth) {
        throw new Error(`Helper bundle was not certificate-signed: ${entry}`);
      }
      helperApps.push({ name: entry, authority: helperAuth || "ad-hoc" });
    }
  }
  return {
    bundleId,
    bundleName,
    version,
    hasCertificate,
    authority: authorities[0] || "ad-hoc",
    cdhash,
    helperApps,
    requirement: getDesignatedRequirement(appPath),
  };
}

function pgrepExact(pattern) {
  try {
    const out = execFileSync("/usr/bin/pgrep", ["-f", pattern], { encoding: "utf8" });
    return out.trim().split(/\r?\n/).filter(Boolean).map(Number).filter((n) => Number.isInteger(n) && n !== process.pid);
  } catch {
    return [];
  }
}

function findRunningCharacterOsPids({
  targetApp = TARGET_APP,
  repoRoot = ROOT,
  pgrepFn = pgrepExact,
} = {}) {
  const installedExec = path.join(targetApp, "Contents", "MacOS", APP_NAME);
  const devElectronExec = path.join(repoRoot, "node_modules", "electron", "dist", "Electron.app", "Contents", "MacOS", "Electron");
  const devLaunch = path.join(repoRoot, "launch.js");
  const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  const pids = new Set();
  for (const pat of [
    `^${escapeRe(installedExec)}( |$)`,
    // launch.js invokes Electron with "." as its entry. GUI audit fixtures
    // use absolute JS entry points and must not be stopped during deploy.
    `^${escapeRe(devElectronExec)} \\.( |$)`,
    `(^|/)node ${escapeRe(devLaunch)}( |$)`,
  ]) {
    for (const pid of pgrepFn(pat)) pids.add(pid);
  }
  return Array.from(pids);
}

function isPidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function stopRunningInstances({ timeoutMs = 6000 } = {}) {
  // Ask installed app to quit cleanly first if running, then SIGTERM any remaining
  // installed or dev processes that could compete for 127.0.0.1:23333.
  const initialPids = findRunningCharacterOsPids();
  if (!initialPids.length) return;
  log(`Stopping ${initialPids.length} existing Character OS process(es) (${initialPids.join(", ")})...`);

  for (const pid of initialPids) {
    try { process.kill(pid, "SIGTERM"); } catch {}
  }
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const remaining = findRunningCharacterOsPids().filter(isPidAlive);
    if (!remaining.length) return;
    await wait(200);
  }
  const stubborn = findRunningCharacterOsPids().filter(isPidAlive);
  for (const pid of stubborn) {
    try { process.kill(pid, "SIGKILL"); } catch {}
  }
  await wait(300);
}

function httpGetStatus(url) {
  return new Promise((resolve) => {
    const req = http.get(url, (res) => {
      res.resume();
      resolve(res.statusCode || 0);
    });
    req.on("error", () => resolve(0));
    req.setTimeout(1500, () => {
      req.destroy();
      resolve(0);
    });
  });
}

async function waitForInstalledHealth(timeoutMs = 15_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const installedExec = path.join(TARGET_APP, "Contents", "MacOS", APP_NAME).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const pids = pgrepExact(`${installedExec}$`);
    if (pids.length > 0) {
      const code = await httpGetStatus(HEALTH_URL);
      if (code === 200) return { ok: true, pid: pids[0], statusCode: code };
    }
    await wait(300);
  }
  return { ok: false, pid: null, statusCode: await httpGetStatus(HEALTH_URL) };
}

// Pure atomic-swap + rollback helper (unit-testable with injected fs).
function swapWithBackup({
  stagingPath,
  targetPath,
  backupPath,
  fsApi = fs,
}) {
  if (!fsApi.existsSync(stagingPath)) {
    throw new Error(`Staging bundle missing: ${stagingPath}`);
  }
  if (fsApi.existsSync(backupPath)) {
    fsApi.rmSync(backupPath, { recursive: true, force: true });
  }
  const hadPrevious = fsApi.existsSync(targetPath);
  if (hadPrevious) {
    fsApi.renameSync(targetPath, backupPath);
  }
  try {
    fsApi.renameSync(stagingPath, targetPath);
    return { hadPrevious };
  } catch (err) {
    if (hadPrevious && fsApi.existsSync(backupPath) && !fsApi.existsSync(targetPath)) {
      try { fsApi.renameSync(backupPath, targetPath); } catch {}
    }
    throw err;
  }
}

function rollbackFromBackup({
  targetPath,
  backupPath,
  fsApi = fs,
}) {
  if (!fsApi.existsSync(backupPath)) return false;
  if (fsApi.existsSync(targetPath)) {
    fsApi.rmSync(targetPath, { recursive: true, force: true });
  }
  fsApi.renameSync(backupPath, targetPath);
  return true;
}

function runFastArm64DirBuild(identity) {
  const started = Date.now();
  log("Building arm64 Character OS.app (dir-only, skipping DMG/ZIP)...");
  const builderBin = path.join(ROOT, "node_modules", ".bin", "electron-builder");
  const localElectronDist = path.join(ROOT, "node_modules", "electron", "dist");
  const args = ["--mac", "dir", "--arm64", "--publish", "never", "-c.mac.notarize=false"];
  if (fs.existsSync(path.join(localElectronDist, "Electron.app"))) {
    args.push(`-c.electronDist=${localElectronDist}`);
  }
  const env = { ...process.env };
  // Explicit config overrides the package's local ad-hoc default. CSC_NAME
  // alone has lower priority than mac.identity in electron-builder v26.
  // Skip Apple's remote timestamp server for local certificate builds unless
  // CHARACTER_OS_SIGN_TIMESTAMP=1 is explicitly set so local deploys never hang
  // on unreachable timestamp servers while preserving designated requirements.
  if (identity) {
    args.push(`-c.mac.identity=${identity}`, "-c.forceCodeSigning=true");
    if (env.CHARACTER_OS_SIGN_TIMESTAMP !== "1") {
      args.push("-c.mac.timestamp=none");
    }
  }
  const res = spawnSync(builderBin, args, {
    cwd: ROOT,
    env,
    stdio: "inherit",
  });
  if (res.error) throw res.error;
  if (res.status !== 0) {
    throw new Error(`electron-builder exited with code ${res.status}`);
  }
  return Date.now() - started;
}

async function main() {
  if (process.platform !== "darwin") {
    throw new Error("deploy:mac is macOS-only.");
  }
  const totalStart = Date.now();

  // 1. Build new .app FIRST (existing app stays untouched & running if build fails!)
  const resolvedSign = resolveSigningIdentity();
  const identity = resolvedSign.identity;
  const verification = { requireCertificate: Boolean(identity && identity !== "-") };
  log(`Signing identity: ${identity || "- (ad-hoc)"} (${resolvedSign.source})`);
  const buildMs = runFastArm64DirBuild(identity);
  const meta = verifyAppBundle(BUILT_APP, verification);
  if (resolvedSign.explicit && verification.requireCertificate && meta.hasCertificate) {
    try {
      if (saveLocalSigningIdentity(identity)) {
        log(`Saved local signing identity "${identity}" to ${LOCAL_SIGNING_CONFIG_PATH} for future npm run deploy:mac runs.`);
      }
    } catch {}
  }
  if (fs.existsSync(TARGET_APP)) {
    try {
      const previous = getDesignatedRequirement(TARGET_APP);
      if (previous !== meta.requirement) log("macOS code requirement changed. Accessibility or Keychain may request authorization.");
      else log("macOS designated requirement unchanged across deployment.");
    } catch {}
  }
  log(`Build verified in ${(buildMs / 1000).toFixed(1)}s: ${meta.bundleName} ${meta.version} (${meta.bundleId}) | Authority: ${meta.authority} | CDHash: ${meta.cdhash || "n/a"} | Helpers verified: ${meta.helperApps.length}`);

  // 2. Stage copy inside /Applications BEFORE stopping the running app
  if (fs.existsSync(STAGING_APP)) {
    fs.rmSync(STAGING_APP, { recursive: true, force: true });
  }
  try {
    execFileSync("/usr/bin/ditto", [BUILT_APP, STAGING_APP], { stdio: "pipe" });
    verifyAppBundle(STAGING_APP, verification);
  } catch (err) {
    if (fs.existsSync(STAGING_APP)) fs.rmSync(STAGING_APP, { recursive: true, force: true });
    throw new Error(`Staging copy to /Applications failed (previous version untouched): ${err.message}`);
  }

  // 3. Stop both running installed app and any dev instance so port 23333 is free
  await stopRunningInstances();

  // 4. Atomic swap into /Applications/Character OS.app (keeping .previous backup)
  let hadPrevious = false;
  try {
    ({ hadPrevious } = swapWithBackup({
      stagingPath: STAGING_APP,
      targetPath: TARGET_APP,
      backupPath: BACKUP_APP,
    }));
  } catch (err) {
    if (fs.existsSync(STAGING_APP)) fs.rmSync(STAGING_APP, { recursive: true, force: true });
    if (fs.existsSync(TARGET_APP)) {
      try { execFileSync("/usr/bin/open", ["-a", TARGET_APP], { stdio: "pipe" }); } catch {}
    }
    throw new Error(`Failed to replace ${TARGET_APP} (previous version restored): ${err.message}`);
  }

  // 5. Launch new version via LaunchServices and verify local state server health
  log(`Launching ${TARGET_APP}...`);
  execFileSync("/usr/bin/open", ["-a", TARGET_APP], { stdio: "pipe" });
  const health = await waitForInstalledHealth(15_000);

  if (!health.ok) {
    log(`New version failed health check (HTTP ${health.statusCode}); rolling back to previous version...`);
    await stopRunningInstances();
    const restored = hadPrevious && rollbackFromBackup({ targetPath: TARGET_APP, backupPath: BACKUP_APP });
    if (restored) {
      execFileSync("/usr/bin/open", ["-a", TARGET_APP], { stdio: "pipe" });
      const prevHealth = await waitForInstalledHealth(12_000);
      log(prevHealth.ok
        ? `Rollback succeeded: previous version running (PID ${prevHealth.pid}, HTTP 200).`
        : "Rollback restored files, but previous version health check timed out.");
    }
    throw new Error("Deployment aborted because new Character OS.app did not pass local state server check.");
  }

  // 6. Clean up previous backup only after new version is confirmed healthy
  if (fs.existsSync(BACKUP_APP)) {
    try { fs.rmSync(BACKUP_APP, { recursive: true, force: true }); } catch {}
  }

  const totalSec = ((Date.now() - totalStart) / 1000).toFixed(1);
  log(`Deployed ${meta.bundleName} ${meta.version} (${meta.bundleId}) in ${totalSec}s`);
  log(`Running PID: ${health.pid} | Health: ${HEALTH_URL} -> HTTP ${health.statusCode}`);
  log(`User data preserved at: ${USER_DATA_DIR}`);
}

if (require.main === module) {
  main().catch((err) => {
    process.stderr.write(`[deploy:mac] ERROR: ${err && err.message ? err.message : String(err)}\n`);
    process.exitCode = 1;
  });
}

module.exports = {
  EXPECTED_BUNDLE_ID,
  LOCAL_SIGNING_CONFIG_PATH,
  resolveSigningIdentity,
  saveLocalSigningIdentity,
  findRunningCharacterOsPids,
  swapWithBackup,
  rollbackFromBackup,
};
