"use strict";

// Portions adapted from Cua Driver platform-macos/src/ax/{enablement,bindings,tree}.rs
// at 3ba6c9dff63e38084324306f23fd27513381f1be (Copyright 2026 Cua AI, Inc., MIT).
// Uses public AX calls and the existing Character OS process and TCC identity.

function createAxWalk({ children, arrayItems, getAttr, getText, getBool, setTrue, equal, release, retain, pause, check }) {
  const enabled = new Map();

  function topLevel(app) {
    const result = [];
    for (const attr of ["AXChildren", "AXWindows", "AXFocusedWindow", "AXMainWindow"]) {
      const value = getAttr(app, attr);
      if (!value) continue;
      try {
        const elements = attr === "AXChildren" || attr === "AXWindows" ? arrayItems(value, 80) : [value];
        for (const element of elements) {
          if (!result.some((current) => equal(current, element))) result.push(retain(element));
        }
      } finally {
        release(value);
      }
    }
    return result;
  }

  function webPopulation(root) {
    const deadline = Date.now() + 130;
    let visited = 0;
    function probe(element, depth, web) {
      if (depth > 18 || visited++ >= 180 || Date.now() >= deadline) return 0;
      check();
      const role = getText(element, "AXRole");
      if (["AXMenuBar", "AXMenu", "AXOutline", "AXTable", "AXList"].includes(role)) return 0;
      const nested = children(element, web ? 12 : 28);
      if (web) {
        const count = nested.length;
        for (const child of nested) release(child);
        return count;
      }
      try {
        if (role === "AXWebArea" && nested.length) {
          return nested.reduce((n, child) => n + 1 + probe(child, depth + 1, true), 0);
        }
        for (const child of nested) {
          const count = probe(child, depth + 1, false);
          if (count) return count;
        }
        return 0;
      } finally {
        for (const child of nested) release(child);
      }
    }
    return probe(root, 0, false);
  }

  function ensureWebContent(app, window, { stamp, chromium }) {
    if (!chromium) return { populated: null, optIn: "native" };
    const cached = enabled.get(stamp);
    if (cached?.populated) return cached;
    if (cached && Date.now() - cached.at < 3000) return cached;
    if (cached?.attempts >= 3) return cached;

    const manual = setTrue(app, "AXManualAccessibility");
    let optIn = manual === 0 ? "manual" : "not-accepted";
    // kAXErrorAttributeUnsupported. A transient AX failure must not silently
    // trigger the legacy mode or repeatedly restart Chromium's enable timer.
    if (manual === -25205) {
      const legacy = setTrue(app, "AXEnhancedUserInterface");
      optIn = legacy === 0 ? "enhanced" : getBool(app, "AXEnhancedUserInterface") ? "deferred" : "refused";
    }
    let populated = false;
    const deadline = Date.now() + 3800;
    let previous = 0;
    do {
      check();
      const count = webPopulation(window);
      if (count && count === previous) {
        populated = true;
        break;
      }
      previous = count;
      pause(count ? 50 : 100);
    } while (Date.now() < deadline);
    const state = { populated, optIn, at: Date.now(), attempts: (cached?.attempts || 0) + 1 };
    enabled.set(stamp, state);
    return state;
  }

  return { topLevel, ensureWebContent, webPopulation };
}

module.exports = { createAxWalk };
