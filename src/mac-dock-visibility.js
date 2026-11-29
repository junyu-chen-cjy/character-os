"use strict";

const REGULAR_PROMOTION_SETTLE_MS = 120;

function createMacDockVisibilityCoordinator(options = {}) {
  const app = options.app || null;
  const dock = options.dock || (app && app.dock) || null;
  const dockIconPath = options.dockIconPath || null;
  const shouldInstallDockIcon = options.shouldInstallDockIcon || (() => true);
  const reapplyMacVisibility = options.reapplyMacVisibility || (() => {});
  const onStandardWindowBlur = options.onStandardWindowBlur || (() => {});
  const now = typeof options.now === "function" ? options.now : () => Date.now();
  const logWarn = options.logWarn || ((...args) => console.warn(...args));

  let desiredVisible = null;
  let lastApplied = null;
  let lastPromotedRegularAt = 0;
  const standardWindows = new Set();
  let companionOverlayActive = false;
  let needsDrain = false;
  let activeRun = null;
  let disposed = false;

  function isWindowLive(win) {
    return !!(win && (typeof win.isDestroyed !== "function" || !win.isDestroyed()));
  }

  function hasFocusedStandardWindow() {
    for (const win of standardWindows) {
      if (!isWindowLive(win)) continue;
      if (typeof win.isFocused === "function" && win.isFocused()) return true;
    }
    return false;
  }

  function computeEffectiveRegular() {
    if (hasFocusedStandardWindow()) return true;
    if (companionOverlayActive) return false;
    return desiredVisible === true || standardWindows.size > 0;
  }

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
    if (!force && visible === lastApplied) return false;
    const wasRegular = lastApplied === true;
    // Older macOS and development builds still pin the padded runtime icon
    // immediately before and after promotion. Packaged Tahoe+ deliberately
    // skips both writes so the system can render the themed bundle icon.
    const installIcon = visible && resolveInstallDockIcon();
    if (installIcon) installDockIcon();
    if (!app || typeof app.setActivationPolicy !== "function") {
      warn("Clawd: macOS activation policy API is unavailable");
      reapplyVisibility();
      return false;
    }
    app.setActivationPolicy(visible ? "regular" : "accessory");
    if (installIcon) installDockIcon();
    lastApplied = visible;
    if (visible && !wasRegular) {
      lastPromotedRegularAt = now();
    } else if (!visible) {
      lastPromotedRegularAt = 0;
    }
    reapplyVisibility();
    return visible && !wasRegular;
  }

  function remainingRegularSettleMs() {
    if (!lastPromotedRegularAt || lastApplied !== true) return 0;
    const elapsed = now() - lastPromotedRegularAt;
    if (!Number.isFinite(elapsed) || elapsed < 0) return REGULAR_PROMOTION_SETTLE_MS;
    return elapsed < REGULAR_PROMOTION_SETTLE_MS ? Math.ceil(REGULAR_PROMOTION_SETTLE_MS - elapsed) : 0;
  }

  function scheduleDrain() {
    if (disposed) return Promise.resolve();
    if (activeRun) return activeRun;
    activeRun = Promise.resolve()
      .then(() => {
        while (needsDrain && !disposed) {
          needsDrain = false;
          const target = computeEffectiveRegular();
          try {
            applyNativeVisibility(target);
          } catch (err) {
            warn("Clawd: macOS Dock transition failed:", err);
          }
          needsDrain = target !== computeEffectiveRegular();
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

  function promoteForStandardWindow(force = false) {
    companionOverlayActive = false;
    let transitioned = false;
    try { transitioned = applyNativeVisibility(true, { force }); }
    catch (err) { warn("Clawd: macOS Dock transition failed:", err); }
    return { transitioned, settleMs: remainingRegularSettleMs() };
  }

  // Promote NSApplication to regular BEFORE creating a standard native window
  // (Workspace / Settings) so the NSWindow is born under regular policy and
  // never attaches to a third-party Fullscreen Space.
  function prepareStandardWindow() {
    if (disposed) return { transitioned: false, settleMs: 0 };
    return promoteForStandardWindow(false);
  }

  // Reserve ordinary activation before showing a native window. A minimized
  // window stays registered so the Dock and Window menu can restore it.
  function registerStandardWindow(win) {
    if (disposed || !win) return { transitioned: false, settleMs: 0 };
    const isNew = !standardWindows.has(win);
    if (isNew) {
      standardWindows.add(win);
      if (typeof win.on === "function") {
        win.on("focus", () => {
          if (disposed || !standardWindows.has(win)) return;
          promoteForStandardWindow(false);
        });
        win.on("enter-full-screen", () => {
          if (disposed || !standardWindows.has(win)) return;
          promoteForStandardWindow(false);
        });
        win.on("blur", () => {
          if (disposed || !standardWindows.has(win)) return;
          try { onStandardWindowBlur(win); } catch {}
        });
      }
      if (typeof win.once === "function") {
        win.once("closed", () => {
          standardWindows.delete(win);
          needsDrain = true;
          void scheduleDrain();
        });
      }
    }
    return promoteForStandardWindow(isNew && standardWindows.size === 1);
  }

  // Temporarily drop NSApplication to accessory before showing/focusing the
  // pet-anchored Companion Chat Panel so activating it over another app or a
  // third-party macOS Fullscreen Space never triggers a Space jump back to
  // Desktop Space 1 (where Workspace/Settings may be open).
  function enterCompanionOverlay() {
    if (disposed) return;
    companionOverlayActive = true;
    if (hasFocusedStandardWindow()) return;
    try { applyNativeVisibility(false); }
    catch (err) { warn("Clawd: macOS Dock transition failed:", err); }
  }

  function leaveCompanionOverlay() {
    if (disposed || !companionOverlayActive) return;
    companionOverlayActive = false;
    needsDrain = true;
    void scheduleDrain();
  }

  // Kept as a no-op for compatibility: standard desktop windows (Workspace &
  // Settings) must keep regular activation, Dock, and Mission Control presence
  // without background polling flipping activationPolicy while in other Spaces.
  function setThirdPartyFullscreenSpace() {}

  function dispose() {
    disposed = true;
    needsDrain = false;
  }

  return {
    apply,
    prepareStandardWindow,
    registerStandardWindow,
    enterCompanionOverlay,
    leaveCompanionOverlay,
    setThirdPartyFullscreenSpace,
    hasStandardWindows: () => standardWindows.size > 0,
    isRegularActive: () => lastApplied === true,
    dispose,
    getDesiredVisible: () => desiredVisible,
  };
}

module.exports = {
  createMacDockVisibilityCoordinator,
};
