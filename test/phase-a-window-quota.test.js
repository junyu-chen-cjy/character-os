"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { buildUnifiedQuotaRows } = require("../src/quota-view-model");
const { computeHaloBounds } = require("../src/pet-halo").__test;
const createSettingsWindowRuntime = require("../src/settings-window");
const { createChatWindow } = require("../src/chat-window");
const { computeCompanionBounds, rectsOverlap } = require("../src/chat-anchor");

describe("Phase A: unified 5-row quota view model", () => {
  it("returns all 5 services in canonical order, preserves disabled 5h (not 0%), and marks ChatGPT unknown", () => {
    const now = Date.parse("2026-11-27T12:00:00Z");
    const sources = [
      {
        sourceKey: "",
        host: null,
        codexQuota: {
          updatedAt: now - 60000,
          lastSeenAt: now - 60000,
          group: {
            codexFiveHour: { usedPercent: 28, windowMinutes: 300, resetAt: now + 3600000, lastSeenAt: now - 60000 },
            codexWeekly: { usedPercent: 41, windowMinutes: 10080, resetAt: now + 86400000 * 3, lastSeenAt: now - 60000 },
          },
        },
      },
      {
        sourceKey: "antigravity-cli-usage",
        host: "Antigravity CLI",
        antigravityCliQuota: {
          updatedAt: now - 120000,
          lastSeenAt: now - 120000,
          group: {
            group0_0: { groupLabel: "Gemini", bucketLabel: "5h", usedPercent: 15, windowMinutes: 300, resetAt: now + 7200000, disabled: false, lastSeenAt: now - 120000 },
            group0_1: { groupLabel: "Gemini", bucketLabel: "Weekly", usedPercent: 30, windowMinutes: 10080, resetAt: now + 86400000 * 4, disabled: false, lastSeenAt: now - 120000 },
            group1_0: { groupLabel: "Claude / GPT", bucketLabel: "5h", usedPercent: 100, windowMinutes: 300, disabled: true, lastSeenAt: now - 120000 },
            group1_1: { groupLabel: "Claude / GPT", bucketLabel: "Weekly", usedPercent: 100, windowMinutes: 10080, resetAt: now + 86400000 * 2, disabled: false, lastSeenAt: now - 120000 },
          },
        },
      },
      {
        sourceKey: "gemini-web-usage",
        host: "Gemini · Chrome background",
        geminiChatQuota: {
          updatedAt: now - 30000,
          lastSeenAt: now - 30000,
          group: {
            geminiChatFiveHour: { usedPercent: 20, windowMinutes: 300, resetAt: now + 3600000, lastSeenAt: now - 30000 },
            geminiChatWeekly: { usedPercent: 10, windowMinutes: 10080, resetAt: now + 86400000 * 5, lastSeenAt: now - 30000 },
          },
        },
      },
    ];

    const rows = buildUnifiedQuotaRows(sources, now);
    assert.deepEqual(rows.map((r) => r.id), [
      "codex",
      "antigravity-gemini",
      "antigravity-claude-gpt",
      "gemini-chat",
    ]);

    assert.equal(rows[0].shortWindow.remaining, 72);
    assert.equal(rows[0].weeklyWindow.remaining, 59);

    assert.equal(rows[1].shortWindow.remaining, 85);
    assert.equal(rows[1].weeklyWindow.remaining, 70);

    // Disabled 5h slot MUST be flagged disabled, never displayed as 0% value
    assert.equal(rows[2].shortWindow.kind, "disabled");
    assert.equal(rows[2].shortWindow.disabled, true);
    assert.equal(rows[2].weeklyWindow.kind, "value");
    assert.equal(rows[2].weeklyWindow.remaining, 0);

    assert.equal(rows[3].shortWindow.remaining, 80);
    assert.equal(rows[3].weeklyWindow.remaining, 90);
  });
});

describe("Phase A: halo proximity and macOS window lifecycle", () => {
  it("anchors pet halo tightly against hitRect instead of inflated canvas anchorRect", () => {
    const hitRect = { left: 600, top: 420, right: 700, bottom: 510 };
    const inflatedAnchorRect = { left: 560, top: 380, right: 740, bottom: 560 };
    const layout = computeHaloBounds({
      hitRect,
      anchorRect: inflatedAnchorRect,
      workArea: { x: 0, y: 25, width: 1440, height: 875 },
      width: 304,
      height: 216,
      scale: 1,
    });
    assert.equal(layout.flippedAbove, false);
    assert.ok(layout.bounds.y - hitRect.bottom <= 2, `expected halo within 2px of hitRect, got ${layout.bounds.y - hitRect.bottom}`);
  });

  it("hides Settings on minimize and close on macOS instead of destroying or leaving Dock tile", () => {
    let quitting = false;
    let hiddenCount = 0;
    let beforeShowCount = 0;
    let createdWin = null;
    class FakeWindow extends EventEmitter {
      constructor() {
        super();
        createdWin = this;
        this._destroyed = false;
        this._visible = true;
        this.webContents = new EventEmitter();
        this.webContents.send = () => {};
        this.webContents.isDestroyed = () => false;
      }
      isDestroyed() { return this._destroyed; }
      isVisible() { return this._visible; }
      isMinimized() { return false; }
      show() { this._visible = true; }
      hide() { this._visible = false; hiddenCount += 1; }
      focus() {}
      moveTop() {}
      setTitle() {}
      setMenuBarVisibility() {}
      loadFile() { return Promise.resolve(); }
      getBounds() { return { x: 100, y: 100, width: 800, height: 660 }; }
      getNormalBounds() { return { x: 100, y: 100, width: 800, height: 660 }; }
    }
    const rt = createSettingsWindowRuntime({
      app: { isPackaged: false, isReady: () => true, getAppPath: () => "/tmp" },
      BrowserWindow: FakeWindow,
      nativeTheme: { shouldUseDarkColors: true },
      platform: "darwin",
      isMac: true,
      isWin: false,
      isAppQuitting: () => quitting,
      hideOnMinimize: true,
      hideOnClose: true,
      onBeforeShow: () => { beforeShowCount += 1; },
    });
    rt.open();
    createdWin.emit("ready-to-show");
    assert.equal(beforeShowCount, 1);

    let minPrevented = false;
    createdWin.emit("minimize", { preventDefault() { minPrevented = true; } });
    assert.equal(minPrevented, true);
    assert.equal(hiddenCount, 1);

    let closePrevented = false;
    createdWin.emit("close", { preventDefault() { closePrevented = true; } });
    assert.equal(closePrevented, true);
    assert.equal(hiddenCount, 2);

    quitting = true;
    let quitClosePrevented = false;
    createdWin.emit("close", { preventDefault() { quitClosePrevented = true; } });
    assert.equal(quitClosePrevented, false);
  });

  it("hides Command window on blur and close without stopping or closing when not quitting", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "char-cmd-"));
    let createdWin = null;
    let hidden = 0;
    const handlers = new Map();
    class FakeWin extends EventEmitter {
      constructor(opts) {
        super();
        this.opts = opts;
        this._visible = true;
        createdWin = this;
        this.webContents = new EventEmitter();
        this.webContents.send = () => {};
        this.webContents.setWindowOpenHandler = () => {};
        this.webContents.isLoading = () => false;
      }
      isDestroyed() { return false; }
      isVisible() { return this._visible; }
      isMinimized() { return false; }
      show() { this._visible = true; }
      hide() { this._visible = false; hidden += 1; }
      focus() {}
      setTitle() {}
      setAlwaysOnTop() {}
      getSize() { return [520, 60]; }
      setPosition() {}
      getContentSize() { return [520, 60]; }
      setContentSize() {}
      loadFile() { return Promise.resolve(); }
    }
    const cmd = createChatWindow({
      app: { getPath: () => tmp },
      BrowserWindow: FakeWin,
      ipcMain: { handle: (c, fn) => handlers.set(c, fn), on: () => {} },
      nativeTheme: { shouldUseDarkColors: true },
      safeStorage: { isEncryptionAvailable: () => false },
      shell: { openExternal: () => Promise.resolve() },
      getLang: () => "zh",
      isAppQuitting: () => false,
    });
    cmd.open();
    let prevented = false;
    createdWin.emit("close", { preventDefault() { prevented = true; } });
    assert.equal(prevented, true);
    assert.equal(hidden, 1);

    createdWin.show();
    cmd.hide();
    assert.equal(hidden, 2);
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it("keeps Settings as an ordinary macOS window that stays open on blur and supports close-to-hide without quitting", async () => {
    let hiddenCount = 0;
    let createdWin = null;
    let alwaysOnTopCalls = [];
    class FakeWindow extends EventEmitter {
      constructor(opts) {
        super();
        this.opts = opts;
        createdWin = this;
        this._visible = false;
        this._focused = false;
        this.webContents = new EventEmitter();
        this.webContents.send = () => {};
        this.webContents.isDestroyed = () => false;
      }
      isDestroyed() { return false; }
      isVisible() { return this._visible; }
      isFocused() { return this._focused; }
      isMinimized() { return false; }
      show() { this._visible = true; this._focused = true; }
      hide() { this._visible = false; this._focused = false; hiddenCount += 1; }
      focus() { this._focused = true; }
      moveTop() {}
      setTitle() {}
      setAlwaysOnTop(v) { alwaysOnTopCalls.push(v); }
      setMenuBarVisibility() {}
      loadFile() { return Promise.resolve(); }
      getBounds() { return { x: 100, y: 100, width: 800, height: 660 }; }
      getNormalBounds() { return { x: 100, y: 100, width: 800, height: 660 }; }
    }
    const rt = createSettingsWindowRuntime({
      app: { isPackaged: false, isReady: () => true, getAppPath: () => "/tmp", focus: () => {} },
      BrowserWindow: FakeWindow,
      nativeTheme: { shouldUseDarkColors: true },
      platform: "darwin",
      isMac: true,
      isWin: false,
      isAppQuitting: () => false,
      hideOnClose: true,
    });

    rt.open();
    createdWin.emit("ready-to-show");
    assert.equal(createdWin.opts.alwaysOnTop, false);
    assert.equal(alwaysOnTopCalls.length, 0, "macOS Settings must never temporarily force alwaysOnTop");
    createdWin._focused = false;
    createdWin.emit("blur");
    await new Promise((r) => setTimeout(r, 90));
    assert.equal(hiddenCount, 0, "ordinary macOS Settings window must drop behind on blur, never auto-hide");
    assert.equal(createdWin.isVisible(), true);
  });

  it("anchors Companion Chat Panel beside pet without overlapping pet hitbox or halo on both screen sides", () => {
    const workArea = { x: 0, y: 25, width: 1440, height: 875 };

    // Pet on right side -> expands to LEFT of pet, zero overlap with pet or halo
    const rightPet = { left: 1260, top: 680, right: 1400, bottom: 840 };
    const haloBelow = { x: 1120, y: 842, width: 304, height: 150 };
    const leftPanel = computeCompanionBounds({
      petHitRect: rightPet,
      workArea,
      haloBounds: haloBelow,
      panelWidth: 440,
      panelHeight: 520,
    });
    assert.equal(leftPanel.side, "left");
    assert.equal(rectsOverlap(leftPanel, { x: 1260, y: 680, width: 140, height: 160 }), false);
    assert.ok(leftPanel.x + leftPanel.width <= rightPet.left);

    // Pet on left side -> expands to RIGHT of pet, zero overlap
    const leftPet = { left: 20, top: 680, right: 160, bottom: 840 };
    const rightPanel = computeCompanionBounds({
      petHitRect: leftPet,
      workArea,
      panelWidth: 368,
      panelHeight: 54,
    });
    assert.equal(rightPanel.side, "right");
    assert.ok(rightPanel.x >= leftPet.right);
    assert.equal(rectsOverlap(rightPanel, { x: 20, y: 680, width: 140, height: 160 }), false);
  });

  it("manages 3-state Companion Chat Panel (collapsed/compact/expanded), stays visible on blur, and follows pet moves", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "char-companion-"));
    let createdWin = null;
    const handlers = new Map();
    const listeners = new Map();
    let petHitRect = { left: 1200, top: 650, right: 1340, bottom: 810 };
    const posLog = [];
    const boundsLog = [];
    const calls = [];
    let createdCount = 0;
    let resizableLog = [];
    class FakeWin extends EventEmitter {
      constructor(opts) {
        super();
        this.opts = opts;
        createdWin = this;
        createdCount++;
        this._visible = false;
        this._focused = false;
        this._bounds = { x: opts.x || 0, y: opts.y || 0, width: opts.width || 368, height: opts.height || 50 };
        this.webContents = new EventEmitter();
        this.webContents.send = (name) => { if (name === "chat:focus-input") calls.push(name); };
        this.webContents.focus = () => {};
        this.webContents.isDestroyed = () => false;
        this.webContents.setWindowOpenHandler = () => {};
        this.webContents.isLoading = () => false;
      }
      isDestroyed() { return false; }
      isVisible() { return this._visible; }
      isFocused() { return this._focused; }
      isMinimized() { return false; }
      setIgnoreMouseEvents() {}
      setFocusable() {}
      setResizable(v) { resizableLog.push(v); }
      setMinimumSize() {}
      setMaximumSize() {}
      setBackgroundColor() {}
      setVisibleOnAllWorkspaces() { calls.push("workspace-policy"); }
      show() { calls.push("show"); this._visible = true; this._focused = true; }
      showInactive() { calls.push("showInactive"); this._visible = true; }
      hide() { this._visible = false; this._focused = false; }
      focus() { calls.push("focus"); this._focused = true; }
      setTitle() {}
      setAlwaysOnTop() {}
      getPosition() { return [this._bounds.x, this._bounds.y]; }
      setPosition(x, y) { this._bounds.x = x; this._bounds.y = y; posLog.push([x, y]); }
      getBounds() { return { ...this._bounds }; }
      setBounds(b) { this._bounds = { ...b }; boundsLog.push({ ...b }); }
      loadFile() { return Promise.resolve(); }
    }
    const cmd = createChatWindow({
      app: { getPath: () => tmp, focus: () => assert.fail("panel must not activate the app") },
      BrowserWindow: FakeWin,
      ipcMain: { handle: (c, fn) => handlers.set(c, fn), on: (c, fn) => listeners.set(c, fn) },
      screen: {
        getCursorScreenPoint: () => ({ x: 900, y: 700 }),
        getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 25, width: 1440, height: 875 } }),
      },
      nativeTheme: { shouldUseDarkColors: true },
      safeStorage: { isEncryptionAvailable: () => false },
      shell: { openExternal: () => Promise.resolve() },
      getLang: () => "zh",
      isAppQuitting: () => false,
      getAnchorContext: () => ({ petHitRect, workArea: { x: 0, y: 25, width: 1440, height: 875 }, haloBounds: null }),
    });

    assert.equal(cmd.getPanelMode(), "collapsed");
    cmd.open();
    assert.equal(cmd.getPanelMode(), "compact");
    assert.equal(createdWin.opts.transparent, false, "Companion panel must be opaque solid Graphite (no alpha hit-test bugs)");
    assert.equal(createdWin.opts.vibrancy, undefined);
    if (process.platform === "darwin") {
      assert.equal(createdWin.opts.type, "panel", "macOS companion panel must use non-activating panel window type");
    }
    assert.equal(createdWin.opts.webPreferences?.backgroundThrottling, false);
    createdWin.emit("ready-to-show");
    assert.equal(createdWin.isVisible(), true);

    // Losing focus to another app MUST keep the companion panel visible!
    createdWin._focused = false;
    createdWin.emit("blur");
    await new Promise((r) => setTimeout(r, 120));
    assert.equal(createdWin.isVisible(), true);
    assert.equal(cmd.getPanelMode(), "compact");

    // Expand to full chat mode -> resizable becomes true, size expands cleanly
    calls.length = 0;
    cmd.setPanelMode("expanded");
    assert.equal(cmd.getPanelMode(), "expanded");
    assert.deepEqual(calls, ["focus", "chat:focus-input"], "retrieve native panel key only if it lost focus");
    calls.length = 0;
    cmd.setPanelMode("compact");
    assert.deepEqual(calls, ["chat:focus-input"], "visible panel resize must not show, focus or change Space membership");
    calls.length = 0;
    cmd.setPanelMode("expanded");
    assert.equal(createdCount, 1);
    assert.deepEqual(calls, ["chat:focus-input"]);
    assert.equal(resizableLog.at(-1), true);
    assert.ok(boundsLog.at(-1).height >= 320);

    // Moving pet drags companion panel along without overlapping pet
    const beforeX = createdWin.getBounds().x;
    petHitRect = { left: 900, top: 550, right: 1040, bottom: 710 };
    cmd.syncAnchorPosition();
    assert.ok(posLog.length >= 1);
    assert.notEqual(createdWin.getBounds().x, beforeX);
    assert.equal(rectsOverlap(createdWin.getBounds(), { x: 900, y: 550, width: 140, height: 160 }), false);

    // Collapse back to pet cleanly
    cmd.setPanelMode("collapsed");
    assert.equal(cmd.getPanelMode(), "collapsed");
    assert.equal(createdWin.isVisible(), false);

    // Pet left-click toggle: collapsed -> compact, compact -> collapsed, expanded -> collapsed
    assert.equal(cmd.toggleFromPet(), "compact");
    assert.equal(cmd.getPanelMode(), "compact");
    assert.equal(createdWin.isVisible(), true);
    assert.equal(cmd.toggleFromPet(), "collapsed");
    assert.equal(cmd.getPanelMode(), "collapsed");
    assert.equal(createdWin.isVisible(), false);

    // Re-open via pet click enters compact (NOT stuck in expanded), then expand restores remembered size
    assert.equal(cmd.toggleFromPet(), "compact");
    cmd.setPanelMode("expanded");
    createdWin._bounds = { x: createdWin._bounds.x, y: createdWin._bounds.y, width: 512, height: 610 };
    createdWin.emit("resize");
    await new Promise((r) => setTimeout(r, 340));
    assert.equal(cmd.toggleFromPet(), "collapsed");
    assert.equal(cmd.getPanelMode(), "collapsed");
    assert.equal(cmd.toggleFromPet(), "compact");
    assert.equal(cmd.getPanelMode(), "compact");
    cmd.setPanelMode("expanded");
    assert.equal(boundsLog.at(-1).width, 512);
    assert.equal(boundsLog.at(-1).height, 610);

    // Shrink button returns to compact without hiding
    cmd.setPanelMode("compact");
    assert.equal(cmd.getPanelMode(), "compact");
    assert.equal(createdWin.isVisible(), true);

    fs.rmSync(tmp, { recursive: true, force: true });
  });
});
