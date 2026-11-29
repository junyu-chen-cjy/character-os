"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { buildMacEnrichedPath } = require("../src/mac-env");
const { migrateLegacyUserData, MIGRATION_RECEIPT_FILE } = require("../src/user-data-migration");
const { syncStableChromeExtension } = require("../src/chrome-extension-sync");
const { findAntigravityBinary } = require("../src/antigravity-cli-quota");
const {
  swapWithBackup,
  rollbackFromBackup,
  resolveSigningIdentity,
  saveLocalSigningIdentity,
  EXPECTED_BUNDLE_ID,
} = require("../scripts/deploy-mac");

describe("macOS Alpha packaging: PATH, safe migration, extension sync & build contract", () => {
  it("enriches minimal Finder PATH with Homebrew, Antigravity CLI, Codex CLI, and nvm without duplicates", () => {
    const existingDirs = new Set([
      "/opt/homebrew/bin",
      "/usr/local/bin",
      "/Users/tester/.gemini/bin",
      "/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin",
      "/Users/tester/.nvm/versions/node",
      "/Users/tester/.nvm/versions/node/v22.14.0/bin",
    ]);
    const result = buildMacEnrichedPath({
      env: { PATH: "/usr/bin:/bin" },
      homeDir: "/Users/tester",
      existsSync: (p) => existingDirs.has(p),
      readdirSync: () => ["v20.11.0", "v22.14.0"],
    });
    const parts = result.split(":");
    assert.equal(parts[0], "/usr/bin");
    assert.ok(parts.includes("/opt/homebrew/bin"));
    assert.ok(parts.includes("/Users/tester/.gemini/bin"));
    assert.ok(parts.includes("/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin"));
    assert.ok(parts.includes("/Users/tester/.nvm/versions/node/v22.14.0/bin"));
    assert.equal(new Set(parts).size, parts.length, "PATH entries must be deduplicated");
  });

  it("migrates legacy dev userData safely with rollback backup, skips Chromium caches, preserves source untouched, and is idempotent", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "char-migrate-"));
    try {
      const legacy = path.join(root, "clawd-on-desk");
      const target = path.join(root, "Character OS");
      const sharedClawd = path.join(root, ".clawd");
      fs.mkdirSync(path.join(legacy, "chat"), { recursive: true });
      fs.mkdirSync(path.join(legacy, "Cache"), { recursive: true });
      fs.mkdirSync(path.join(legacy, "themes", "custom-theme"), { recursive: true });
      fs.mkdirSync(sharedClawd, { recursive: true });

      fs.writeFileSync(path.join(legacy, "clawd-prefs.json"), JSON.stringify({ lang: "zh", theme: "clawd" }));
      fs.writeFileSync(path.join(legacy, "chat", "model.json"), JSON.stringify({
        version: 2,
        selectedId: "p1",
        profiles: [{ id: "p1", name: "Main", baseUrl: "https://api.example.com/v1", model: "gpt-5", encryptedKey: "YmFzZTY0" }],
      }));
      fs.writeFileSync(path.join(legacy, "chat", "history.json"), JSON.stringify({ version: 1, selectedId: "s1", sessions: [{ id: "s1", title: "Hi", messages: [] }] }));
      fs.writeFileSync(path.join(legacy, "chat", "delegations.json"), "[]");
      fs.writeFileSync(path.join(legacy, "chat", "panel-state.json"), JSON.stringify({ expandedWidth: 480, expandedHeight: 560 }));
      fs.writeFileSync(path.join(legacy, "Cache", "junk.bin"), "ignore-me");
      fs.writeFileSync(path.join(legacy, "themes", "custom-theme", "theme.json"), "{}");
      fs.writeFileSync(path.join(sharedClawd, "account-quota.json"), JSON.stringify({ updatedAt: 123 }));

      const first = migrateLegacyUserData({
        targetUserDataDir: target,
        legacyUserDataDir: legacy,
        sharedClawdDir: sharedClawd,
        now: () => Date.parse("2026-11-29T02:00:00Z"),
      });

      assert.equal(first.status, "migrated");
      assert.equal(first.receipt.hasEncryptedChatKeys, true);
      assert.equal(first.receipt.backedUpQuotaCache, true);
      assert.ok(fs.existsSync(path.join(target, "clawd-prefs.json")));
      assert.ok(fs.existsSync(path.join(target, "chat", "history.json")));
      assert.ok(fs.existsSync(path.join(target, "chat", "model.json")));
      assert.ok(fs.existsSync(path.join(target, "chat", "panel-state.json")));
      assert.ok(fs.existsSync(path.join(target, "themes", "custom-theme", "theme.json")));
      assert.equal(fs.existsSync(path.join(target, "Cache")), false, "Chromium Cache must never be copied");
      // Backup exists and preserves rollback manifest + legacy files + quota cache snapshot
      assert.ok(fs.existsSync(path.join(first.receipt.backupDir, "manifest.json")));
      assert.ok(fs.existsSync(path.join(first.receipt.backupDir, "legacy-userData", "clawd-prefs.json")));
      assert.ok(fs.existsSync(path.join(first.receipt.backupDir, "shared-clawd", "account-quota.json")));
      // Original legacy files remain completely untouched
      assert.ok(fs.existsSync(path.join(legacy, "clawd-prefs.json")));
      assert.ok(fs.existsSync(path.join(legacy, "chat", "history.json")));

      // Second run is strictly idempotent
      const second = migrateLegacyUserData({
        targetUserDataDir: target,
        legacyUserDataDir: legacy,
        sharedClawdDir: sharedClawd,
      });
      assert.equal(second.status, "already-migrated");
      assert.ok(fs.existsSync(path.join(target, MIGRATION_RECEIPT_FILE)));
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("refuses to overwrite an already-initialized Character OS userData directory", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "char-migrate-existing-"));
    try {
      const legacy = path.join(root, "clawd-on-desk");
      const target = path.join(root, "Character OS");
      fs.mkdirSync(legacy, { recursive: true });
      fs.mkdirSync(target, { recursive: true });
      fs.writeFileSync(path.join(legacy, "clawd-prefs.json"), JSON.stringify({ lang: "en" }));
      fs.writeFileSync(path.join(target, "clawd-prefs.json"), JSON.stringify({ lang: "zh" }));

      const res = migrateLegacyUserData({ targetUserDataDir: target, legacyUserDataDir: legacy });
      assert.equal(res.status, "skipped");
      assert.equal(res.reason, "target-already-initialized");
      assert.deepEqual(JSON.parse(fs.readFileSync(path.join(target, "clawd-prefs.json"), "utf8")), { lang: "zh" });
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("syncs bundled Gemini Chrome extension into stable userData directory without redundant writes", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "char-ext-sync-"));
    try {
      const repoDir = path.resolve(__dirname, "..");
      const first = syncStableChromeExtension({ userDataDir: root, appDir: repoDir, isPackaged: false });
      assert.equal(first.status, "ok");
      assert.ok(first.updated >= 2);
      assert.ok(fs.existsSync(path.join(first.path, "manifest.json")));
      assert.ok(fs.existsSync(path.join(first.path, "background.js")));

      const second = syncStableChromeExtension({ userDataDir: root, appDir: repoDir, isPackaged: false });
      assert.equal(second.status, "ok");
      assert.equal(second.updated, 0);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("resolves Antigravity CLI binary across AGY_BIN, ~/.gemini/bin, Homebrew, and PATH", () => {
    assert.equal(
      findAntigravityBinary({
        env: { AGY_BIN: "/custom/bin/agy" },
        existsSync: (p) => p === "/custom/bin/agy",
      }),
      "/custom/bin/agy"
    );
    assert.equal(
      findAntigravityBinary({
        env: { PATH: "/usr/bin:/bin" },
        homeDir: "/Users/tester",
        platform: "darwin",
        existsSync: (p) => p === "/opt/homebrew/bin/agy",
      }),
      "/opt/homebrew/bin/agy"
    );
  });

  it("enforces Character OS macOS Alpha electron-builder packaging contract", () => {
    const pkg = JSON.parse(fs.readFileSync(path.resolve(__dirname, "..", "package.json"), "utf8"));
    assert.equal(pkg.build.appId, "ai.junyuchen.characteros");
    assert.equal(pkg.build.productName, "Character OS");
    assert.equal(pkg.build.mac.icon, "assets/character-os-icon.icns");
    assert.equal(pkg.build.publish, null);
    assert.equal(pkg.license, "AGPL-3.0-only");
    assert.ok(pkg.build.files.includes("LICENSE"));
    assert.ok(pkg.build.files.includes("NOTICE.md"));
    assert.ok(pkg.build.files.includes("assets/LICENSE"));
    assert.ok(pkg.build.asarUnpack.includes("src/agent-integration/**/*"));
    assert.ok(pkg.build.asarUnpack.includes("src/antigravity-usage-worker.js"));
    assert.ok(fs.existsSync(path.resolve(__dirname, "..", "assets", "character-os-icon.icns")));
    assert.ok(fs.existsSync(path.resolve(__dirname, "..", "build", "entitlements.mac.plist")));
    assert.equal(pkg.scripts["deploy:mac"], "node scripts/deploy-mac.js");
    assert.equal(pkg.scripts["build:mac:arm64"], "electron-builder --mac dmg:arm64 zip:arm64");
    assert.equal(EXPECTED_BUNDLE_ID, "ai.junyuchen.characteros");
  });

  it("atomically swaps staged app into target and cleanly rolls back to previous working version on failure", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "char-deploy-swap-"));
    try {
      const target = path.join(root, "Character OS.app");
      const staging = path.join(root, ".Character OS.app.staging");
      const backup = path.join(root, ".Character OS.app.previous");
      fs.mkdirSync(target);
      fs.writeFileSync(path.join(target, "version.txt"), "old-working");
      fs.mkdirSync(staging);
      fs.writeFileSync(path.join(staging, "version.txt"), "new-candidate");

      const swapped = swapWithBackup({ stagingPath: staging, targetPath: target, backupPath: backup });
      assert.equal(swapped.hadPrevious, true);
      assert.equal(fs.readFileSync(path.join(target, "version.txt"), "utf8"), "new-candidate");
      assert.equal(fs.readFileSync(path.join(backup, "version.txt"), "utf8"), "old-working");
      assert.equal(fs.existsSync(staging), false);

      // Simulate post-launch health failure -> rollback restores old-working cleanly
      const rolledBack = rollbackFromBackup({ targetPath: target, backupPath: backup });
      assert.equal(rolledBack, true);
      assert.equal(fs.readFileSync(path.join(target, "version.txt"), "utf8"), "old-working");
      assert.equal(fs.existsSync(backup), false);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("persists and reuses local macOS signing identity outside git while honoring explicit env overrides", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "char-sign-cfg-"));
    try {
      const cfg = path.join(root, "local-signing.json");
      assert.equal(resolveSigningIdentity({ env: {}, configPath: cfg }).identity, "");

      assert.equal(saveLocalSigningIdentity("Character OS Local Development", { configPath: cfg }), true);
      assert.equal(saveLocalSigningIdentity("-", { configPath: cfg }), false);

      const saved = resolveSigningIdentity({ env: {}, configPath: cfg });
      assert.equal(saved.identity, "Character OS Local Development");
      assert.equal(saved.explicit, false);

      const envOverride = resolveSigningIdentity({ env: { CHARACTER_OS_SIGN_IDENTITY: "-" }, configPath: cfg });
      assert.equal(envOverride.identity, "-");
      assert.equal(envOverride.explicit, true);

      const cscOverride = resolveSigningIdentity({
        env: { CSC_NAME: "Other Cert", CHARACTER_OS_SIGN_IDENTITY: "Ignored" },
        configPath: cfg,
      });
      assert.equal(cscOverride.identity, "Other Cert");
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
