"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const MIGRATION_RECEIPT_FILE = "migration-v1.json";

// App-owned files safe to migrate from legacy dev userData (clawd-on-desk) into
// the independent Character OS userData directory. Deliberately excludes Chromium
// caches, GPUCache, SingletonLock/Socket, and debug logs.
const MIGRATABLE_FILES = Object.freeze([
  "clawd-prefs.json",
  "gemini-quota-sync.json",
  "chat/model.json",
  "chat/history.json",
  "chat/delegations.json",
  "chat/panel-state.json",
  "chat/antigravity-model-cache.json",
]);

const MIGRATABLE_DIRS = Object.freeze([
  "themes",
]);

function copyFileSafe(src, dest, fsApi = fs) {
  fsApi.mkdirSync(path.dirname(dest), { recursive: true });
  fsApi.copyFileSync(src, dest);
}

function copyDirRecursiveSafe(srcDir, destDir, fsApi = fs) {
  if (!fsApi.existsSync(srcDir)) return 0;
  let copied = 0;
  const entries = fsApi.readdirSync(srcDir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name === ".DS_Store") continue;
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    if (entry.isSymbolicLink && entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      copied += copyDirRecursiveSafe(srcPath, destPath, fsApi);
    } else if (entry.isFile()) {
      copyFileSafe(srcPath, destPath, fsApi);
      copied += 1;
    }
  }
  return copied;
}

function inspectEncryptedChatKeys(modelJsonPath, fsApi = fs) {
  try {
    if (!fsApi.existsSync(modelJsonPath)) return { profileCount: 0, hasEncryptedKeys: false };
    const parsed = JSON.parse(fsApi.readFileSync(modelJsonPath, "utf8"));
    const profiles = Array.isArray(parsed?.profiles) ? parsed.profiles : [];
    const hasEncryptedKeys = Boolean(
      parsed?.encryptedKey
      || profiles.some((p) => p && typeof p.encryptedKey === "string" && p.encryptedKey.length > 0)
    );
    return { profileCount: profiles.length, hasEncryptedKeys };
  } catch {
    return { profileCount: 0, hasEncryptedKeys: false };
  }
}

function resolveLegacyUserDataDir(targetUserDataDir, legacyNames = ["clawd-on-desk", "Clawd on Desk"]) {
  if (!targetUserDataDir) return null;
  const parent = path.dirname(path.resolve(targetUserDataDir));
  const targetResolved = path.resolve(targetUserDataDir);
  for (const name of legacyNames) {
    const candidate = path.join(parent, name);
    if (path.resolve(candidate) === targetResolved) continue;
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

// Safely migrates user settings, chat history, model profiles (ciphertext preserved
// intact — NEVER exports plaintext keys), delegation records, panel state, and
// custom themes from the legacy dev userData directory into the standalone
// Character OS userData directory.
//
// Guarantees:
// 1. Idempotent via migration-v1.json receipt (never overwrites existing Character OS data).
// 2. Creates a timestamped rollback backup BEFORE copying anything.
// 3. NEVER deletes or modifies anything in the legacy source directory or ~/.clawd.
function migrateLegacyUserData({
  targetUserDataDir,
  legacyUserDataDir = null,
  sharedClawdDir = path.join(os.homedir(), ".clawd"),
  now = Date.now,
  fsApi = fs,
} = {}) {
  if (!targetUserDataDir) return { status: "skipped", reason: "missing-target" };
  const targetDir = path.resolve(targetUserDataDir);
  const receiptPath = path.join(targetDir, MIGRATION_RECEIPT_FILE);

  if (fsApi.existsSync(receiptPath)) {
    try {
      return { status: "already-migrated", receipt: JSON.parse(fsApi.readFileSync(receiptPath, "utf8")) };
    } catch {
      return { status: "already-migrated" };
    }
  }

  const sourceDir = legacyUserDataDir
    ? path.resolve(legacyUserDataDir)
    : resolveLegacyUserDataDir(targetDir);

  if (!sourceDir || sourceDir === targetDir || !fsApi.existsSync(sourceDir)) {
    return { status: "skipped", reason: "no-legacy-source" };
  }

  // Never overwrite an already-initialized Character OS directory.
  const targetAlreadyInitialized = [
    path.join(targetDir, "clawd-prefs.json"),
    path.join(targetDir, "chat", "history.json"),
    path.join(targetDir, "chat", "model.json"),
  ].some((p) => fsApi.existsSync(p));

  if (targetAlreadyInitialized) {
    const receipt = {
      schemaVersion: 1,
      status: "skipped-target-initialized",
      timestamp: new Date(now()).toISOString(),
      sourceDir,
      targetDir,
    };
    try {
      fsApi.mkdirSync(targetDir, { recursive: true });
      fsApi.writeFileSync(receiptPath, `${JSON.stringify(receipt, null, 2)}\n`, { mode: 0o600 });
    } catch {}
    return { status: "skipped", reason: "target-already-initialized", receipt };
  }

  const presentFiles = MIGRATABLE_FILES.filter((rel) => fsApi.existsSync(path.join(sourceDir, rel)));
  const presentDirs = MIGRATABLE_DIRS.filter((rel) => {
    const dir = path.join(sourceDir, rel);
    try {
      return fsApi.existsSync(dir) && fsApi.readdirSync(dir).some((n) => n !== ".DS_Store");
    } catch {
      return false;
    }
  });

  if (presentFiles.length === 0 && presentDirs.length === 0) {
    return { status: "skipped", reason: "legacy-empty" };
  }

  const ts = now();
  const stamp = new Date(ts).toISOString().replace(/[:.]/g, "-");
  const backupDir = path.join(targetDir, "migration-backups", stamp);
  const migratedFiles = [];
  const copiedDirFiles = {};

  fsApi.mkdirSync(backupDir, { recursive: true, mode: 0o700 });

  // Phase 1: Create full pre-migration rollback backup BEFORE touching target files.
  for (const rel of presentFiles) {
    copyFileSafe(path.join(sourceDir, rel), path.join(backupDir, "legacy-userData", rel), fsApi);
  }
  for (const rel of presentDirs) {
    copyDirRecursiveSafe(path.join(sourceDir, rel), path.join(backupDir, "legacy-userData", rel), fsApi);
  }
  const quotaCacheSrc = path.join(sharedClawdDir, "account-quota.json");
  let backedUpQuotaCache = false;
  if (fsApi.existsSync(quotaCacheSrc)) {
    try {
      copyFileSafe(quotaCacheSrc, path.join(backupDir, "shared-clawd", "account-quota.json"), fsApi);
      backedUpQuotaCache = true;
    } catch {}
  }

  // Phase 2: Copy app-owned files into target Character OS userData directory.
  for (const rel of presentFiles) {
    copyFileSafe(path.join(sourceDir, rel), path.join(targetDir, rel), fsApi);
    migratedFiles.push(rel);
  }
  for (const rel of presentDirs) {
    copiedDirFiles[rel] = copyDirRecursiveSafe(path.join(sourceDir, rel), path.join(targetDir, rel), fsApi);
  }

  const keyInfo = inspectEncryptedChatKeys(path.join(targetDir, "chat", "model.json"), fsApi);
  const receipt = {
    schemaVersion: 1,
    status: "migrated",
    timestamp: new Date(ts).toISOString(),
    sourceDir,
    targetDir,
    backupDir,
    sharedClawdDir,
    backedUpQuotaCache,
    migratedFiles,
    copiedDirFiles,
    chatModelProfiles: keyInfo.profileCount,
    hasEncryptedChatKeys: keyInfo.hasEncryptedKeys,
    keychainNote: keyInfo.hasEncryptedKeys
      ? "Encrypted API keys were copied as ciphertext only (never exported in plaintext). Because Character OS.app uses its own macOS Keychain identity, re-enter your API key once in Model Settings if decryption fails."
      : "No encrypted API keys were present during migration.",
    rollbackHint: "Original dev data remains untouched in sourceDir. To roll back, quit Character OS.app and remove targetDir (or restore files from backupDir).",
  };

  fsApi.writeFileSync(path.join(backupDir, "manifest.json"), `${JSON.stringify(receipt, null, 2)}\n`, { mode: 0o600 });
  fsApi.writeFileSync(receiptPath, `${JSON.stringify(receipt, null, 2)}\n`, { mode: 0o600 });
  return { status: "migrated", receipt };
}

module.exports = {
  MIGRATION_RECEIPT_FILE,
  MIGRATABLE_FILES,
  resolveLegacyUserDataDir,
  migrateLegacyUserData,
};
