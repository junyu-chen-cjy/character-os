"use strict";

function createMacDockVisibilityCoordinator(options = {}) {
  const app = options.app || null;
  const dock = options.dock || (app && app.dock) || null;
  const dockIconPath = options.dockIconPath || null;
  const shouldInstallDockIcon = options.shouldInstallDockIcon || (() => true);
  const reapplyMacVisibility = options.reapplyMacVisibility || (() => {});
  const logWarn = options.logWarn || ((...args) => console.warn(...args));

  let desiredVisible = null;
  let lastApplied = null;
  const standardWindows = new Set();
  let needsDrain = false;
  let activeRun = null;
  let disposed = false;

  function warn(message, err) {
    try {
      logWarn(message, err && err.message ? err.message : err);
    } catch {}
  }

  function installDockIcon() {
    if (!dock || !dockIconPath || typeof dock.setIcon !== "function") return;
    try {
      dock.setIcon(dockIconPath);
    } catch (err) {
      warn("Clawd: failed to install macOS Dock icon:", err);
    }
  }

  function resolveInstallDockIcon() {
    try {
      return shouldInstallDockIcon() === true;
    } catch (err) {
      warn("Clawd: failed to resolve macOS Dock icon policy:", err);
      return false;
    }
  }

  function reapplyVisibility() {
    try {
      reapplyMacVisibility();
    } catch (err) {
      warn("Clawd: failed to reapply macOS window visibility after Dock transition:", err);
    }
  }

  function applyNativeVisibility(visible, { force = false } = {}) {
    // Electron's dock.show() deliberately performs two delayed app activations
    // when the app is frontmost. Switching NSApplication activation policy is
    // synchronous and avoids exposing that ~2 second sequence to Settings.
    if (!force && visible === lastApplied) return;
    // Older macOS and development builds still pin the padded runtime icon
    // immediately before and after promotion. Packaged Tahoe+ deliberately
    // skips both writes so the system can render the themed bundle icon.
    const installIcon = visible && resolveInstallDockIcon();
    if (installIcon) installDockIcon();
    if (!app || typeof app.setActivationPolicy !== "function") {
      warn("Clawd: macOS activation policy API is unavailable");
      reapplyVisibility();
      return;
    }
    app.setActivationPolicy(visible ? "regular" : "accessory");
    if (installIcon) installDockIcon();
    lastApplied = visible;
    reapplyVisibility();
  }

  function scheduleDrain() {
    if (disposed) return Promise.resolve();
    if (activeRun) return activeRun;
    activeRun = Promise.resolve()
      .then(() => {
        while (needsDrain && !disposed) {
          needsDrain = false;
          const target = desiredVisible === true || standardWindows.size > 0;
          try {
            applyNativeVisibility(target);
          } catch (err) {
            warn("Clawd: macOS Dock transition failed:", err);
          }
          needsDrain = target !== (desiredVisible === true || standardWindows.size > 0);
        }
      })
      .finally(() => {
        activeRun = null;
        if (needsDrain && !disposed) scheduleDrain();
      });
    return activeRun;
  }

  function apply(visible) {
    desiredVisible = !!visible;
    needsDrain = true;
    return scheduleDrain();
  }

  // Reserve ordinary activation before showing a native window. A minimized
  // window stays registered so the Dock and Window menu can restore it.
  function registerStandardWindow(win) {
    if (disposed || !win || standardWindows.has(win)) return;
    standardWindows.add(win);
    win.once("closed", () => {
      standardWindows.delete(win);
      needsDrain = true;
      void scheduleDrain();
    });
    try { applyNativeVisibility(true, { force: standardWindows.size === 1 }); }
    catch (err) { warn("Clawd: macOS Dock transition failed:", err); }
  }

  function dispose() {
    disposed = true;
    needsDrain = false;
  }

  return {
    apply,
    registerStandardWindow,
    hasStandardWindows: () => standardWindows.size > 0,
    dispose,
    getDesiredVisible: () => desiredVisible,
  };
}

module.exports = {
  createMacDockVisibilityCoordinator,
};
