"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { getDefaults } = require("../src/prefs");
const loader = require("../src/theme-loader");
const pkg = require("../package.json");
const root = path.resolve(__dirname, "..");

test("Character OS opens the workbench without a companion by default", () => {
  const prefs = getDefaults();
  assert.equal(prefs.desktopCompanion, false);
  assert.equal(prefs.startupModule, "architecture");
  assert.equal(prefs.theme, "orbit");
  assert.equal(pkg.name, "character-os");
  assert.equal(pkg.build.productName, "Character OS");
  assert.equal(pkg.build.appId, "ai.junyuchen.characteros");
  assert.equal(pkg.license, "AGPL-3.0-only");
});

test("every Orbit state resolves without legacy assets, including missing-theme fallback", () => {
  loader.init(path.join(root, "src"), null, "orbit");
  const theme = loader.loadTheme("orbit", {strict:true});
  assert.equal(loader.loadTheme("missing-product-theme")._id, "orbit");
  const ctx = loader.createThemeContext(theme);
  for (const file of Object.values(theme.states).flat()) {
    const target = ctx.resolveAssetPath(file);
    assert.equal(path.dirname(target), path.join(root,"themes/orbit/assets"));
    assert.ok(fs.existsSync(target));
  }
  assert.match(ctx.getSoundUrl("confirm"), /orbit-confirm\.wav$/);
  assert.match(ctx.getSoundUrl("complete"), /orbit-complete\.wav$/);
});

test("packaging only admits named product resources, original icons and notices", () => {
  for (const item of [...pkg.build.files, ...pkg.build.asarUnpack, ...pkg.build.extraResources]) {
    const input = typeof item === "string" ? item : item.from;
    if (/^(assets|themes)\//.test(input)) {
      assert.match(input, /^(themes\/orbit\/\*\*\/\*|assets\/(LICENSE|icons\/(256x256|512x512)\.png|character-os-[\w@-]+\.(png|ico|icns)|sounds\/orbit-(confirm|complete)\.wav))$/);
      if (!input.includes("*")) assert.ok(fs.existsSync(path.join(root,input)),input);
    }
  }
  for (const file of ["LICENSE","NOTICE.md","RESOURCE-NOTICES.md","THIRD_PARTY_QUOTA.md"]) {
    assert.ok(pkg.build.files.includes(file));
  }
  const notices = require("../scripts/product-notices").dependencyNotices();
  assert.match(notices,/Nathan Rajlich/);
  assert.doesNotMatch(notices,/REVIEW REQUIRED/);
});
