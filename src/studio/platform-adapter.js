"use strict";

// Platform Adapter Layer for Character Chat Studio.
// Isolates Electron IPC, OS clipboard, external browser links, and window chrome
// so the Studio UI and ClientService can run unchanged on Web or Mobile adapters.

(function initStudioPlatformAdapter(root) {
  function createDesktopBridgeAdapter(host = root.characterStudioHost) {
    const platform = host?.platform || "web";
    const isMac = platform === "darwin";

    return {
      kind: host ? "electron-desktop" : "mock",
      platform,
      isMac,
      modKeySymbol: isMac ? "⌘" : "Ctrl+",
      async request(action, payload) {
        if (!host || typeof host.invoke !== "function") {
          return { error: "Studio host bridge is not connected." };
        }
        return host.invoke(action, payload);
      },
      notifyStreamReady() {
        host?.streamReady?.();
      },
      onStateChanged(cb) {
        return host?.onChanged?.(cb) || (() => {});
      },
      onStreamPatch(cb) {
        return host?.onStream?.(cb) || (() => {});
      },
      onFocusComposer(cb) {
        return host?.onFocusInput?.(cb) || (() => {});
      },
      onOpenMemoryDrawer(cb) {
        return host?.onOpenMemory?.(cb) || (() => {});
      },
      async copyText(text) {
        const value = String(text ?? "");
        if (root.navigator?.clipboard?.writeText) {
          await root.navigator.clipboard.writeText(value);
          return true;
        }
        return false;
      },
      openExternalUrl(url) {
        if (!url) return Promise.resolve({ error: "Empty URL" });
        if (host && typeof host.invoke === "function") {
          return host.invoke("open-link", url);
        }
        root.open?.(url, "_blank", "noopener,noreferrer");
        return Promise.resolve({ status: "ok" });
      },
    };
  }

  root.CharacterStudioPlatform = {
    createDesktopBridgeAdapter,
  };
  if (typeof module !== "undefined" && module.exports) {
    module.exports = root.CharacterStudioPlatform;
  }
})(globalThis);
