"use strict";

// Portable Client Service Interface for Character Chat Studio.
// UI components talk strictly to this service rather than Electron IPC or SQLite.

(function initStudioClientService(root) {
  function createStudioClientService(adapter) {
    if (!adapter || typeof adapter.request !== "function") {
      throw new Error("createStudioClientService requires a valid platform adapter");
    }

    const stateListeners = new Set();
    const streamListeners = new Set();
    let latestState = null;

    function emitState(next) {
      if (!next || typeof next !== "object") return;
      if (latestState && Number.isFinite(next.revision) && next.revision < latestState.revision) {
        return;
      }
      latestState = next;
      for (const fn of stateListeners) {
        try { fn(latestState); } catch {}
      }
    }

    adapter.onStateChanged((next) => emitState(next));
    adapter.onStreamPatch((patch) => {
      if (!patch || typeof patch !== "object") return;
      for (const fn of streamListeners) {
        try { fn(patch); } catch {}
      }
    });

    async function call(action, payload) {
      const res = await adapter.request(action, payload);
      if (res?.state) emitState(res.state);
      return res || { error: "No response from service." };
    }

    return {
      adapter,
      getState: () => latestState,
      subscribeState(fn) {
        stateListeners.add(fn);
        if (latestState) {
          try { fn(latestState); } catch {}
        }
        return () => stateListeners.delete(fn);
      },
      subscribeStream(fn) {
        streamListeners.add(fn);
        return () => streamListeners.delete(fn);
      },
      init() {
        adapter.notifyStreamReady();
        return call("get");
      },

      // Sessions
      selectSession: (id) => call("select-session", id),
      createSession: (opts = {}) => call("create-session", opts),
      startTemporaryChat: () => call("create-session", { temporary: true }),
      renameSession: (id, title) => call("rename-session", { id, title }),
      pinSession: (id, pinned) => call("pin-session", { id, pinned }),
      archiveSession: (id, archived) => call("archive-session", { id, archived }),
      deleteSession: (id) => call("delete-session", { id, confirmed: true }),
      branchSession: (sessionId, upToMessageId) => call("branch-session", { sessionId, upToMessageId }),
      searchSessions: (query) => call("search", query),
      setSessionMemory: (enabled, sessionId) => call("set-session-memory", { enabled, sessionId }),

      // Messaging & Turn Control
      sendMessage: (text, opts = {}) => call("send", { text, ...opts }),
      editUserMessage: (sessionId, messageId, text) => call("edit-message", { sessionId, messageId, text }),
      regenerateMessage: (sessionId, messageId) => call("regenerate", { sessionId, messageId }),
      retryMessage: (sessionId, messageId) => call("retry", { sessionId, messageId }),
      stopGeneration: (sessionId) => call("stop", { sessionId }),

      // Models & Capabilities
      selectModel: (id, sessionId) => call("select-model", { id, sessionId }),
      setReasoningEffort: (id, effort, sessionId) => call("set-effort", { id, effort, sessionId }),
      saveModelProfile: (profile) => call("save-model", profile),
      deleteModelProfile: (id) => call("delete-model", { id, confirmed: true }),
      setDefaultModel: (id) => call("default-model", id),
      previewModel: input => adapter.request("preview-model", input),
      discoverModels: (input) => call("list-models", input),
      testModelConnection: (input) => call("test-model", input),

      // Tools & External Files
      confirmTool: (payload) => call("confirm-tool", payload),
      openFile: (payload) => call("open-file", payload),
      openTaskSession: (payload) => call("open-task-session", payload),
      openExternalLink: (url) => adapter.openExternalUrl(url),
      copyText: (text) => adapter.copyText(text),

      // Studio Preferences
      setUiPrefs: (prefs) => call("set-ui-prefs", prefs),

      // Memory Core Operations
      listMemories: (opts = {}) => call("memory-list", opts),
      searchMemories: (opts = {}) => call("memory-search", opts),
      getMemory: (id) => call("memory-get", { id }),
      createMemory: (payload) => call("memory-create", payload),
      updateMemory: (payload) => call("memory-update", payload),
      deleteMemory: (id) => call("memory-delete", { id }),
      consolidateMemories: () => call("memory-consolidate"),

      // Cross-Window Navigation
      openArchitecture: () => call("open-architecture"),
      openWorkspace: (opts = {}) => call("open-workspace", opts),
      openSettings: (opts = {}) => call("open-settings", opts),
    };
  }

  root.CharacterStudioClient = {
    createStudioClientService,
  };
  if (typeof module !== "undefined" && module.exports) {
    module.exports = root.CharacterStudioClient;
  }
})(globalThis);
