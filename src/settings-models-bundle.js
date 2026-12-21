"use strict";

// Read configured model profiles for the Unified Settings Center without
// rendering chat history or touching macOS Keychain / safeStorage.
function readSettingsModelsBundle({ chatService, safeStorage } = {}) {
  const keyStorageAvailable = typeof safeStorage?.isEncryptionAvailable === "function";
  const fallback = { list: [], defaultId: null, selectedId: null, keyStorageAvailable };
  if (!chatService || typeof chatService.coreModels !== "function") return fallback;
  try {
    const core = chatService.coreModels();
    const list = Array.isArray(core?.profiles) ? core.profiles : [];
    const defaultId = core?.defaultId || null;
    let selectedId = null;
    if (typeof chatService.activeProfile === "function") {
      const active = chatService.activeProfile();
      selectedId = active?.id || null;
    }
    return {
      list,
      defaultId,
      selectedId,
      keyStorageAvailable,
    };
  } catch {
    return fallback;
  }
}

module.exports = { readSettingsModelsBundle };
