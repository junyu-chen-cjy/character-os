"use strict";

// Native Electron fixtures need a GUI login session with access to WindowServer.
// A restricted local runner can abort in AppKit before the fixture executes.
function shouldSkipMacGuiFixture(platform = process.platform, env = process.env) {
  return platform === "darwin" && env.CLAWD_TEST_MAC_GUI !== "1" && env.CI !== "true";
}

module.exports = { shouldSkipMacGuiFixture };
