"use strict";

// Test-only guard: keep isolated Electron tests off the macOS login keychain
// (and any missing temp-HOME keychain) so tests never touch user credentials
// or trigger SecurityAgent system dialogs. Never import from src/ production code.
const ELECTRON_MOCK_KEYCHAIN_FLAG = "--use-mock-keychain";

function enableTestMockKeychain(electronApp) {
  if (electronApp?.commandLine && typeof electronApp.commandLine.appendSwitch === "function") {
    electronApp.commandLine.appendSwitch("use-mock-keychain");
  }
}

module.exports = {
  ELECTRON_MOCK_KEYCHAIN_FLAG,
  enableTestMockKeychain,
};
