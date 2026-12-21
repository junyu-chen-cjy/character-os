"use strict";

const assert = require("node:assert");
const { describe, it } = require("node:test");
const { EventEmitter } = require("node:events");

const { createMacDockVisibilityCoordinator } = require("../src/mac-dock-visibility");

describe("macOS Dock visibility coordinator", () => {
  it("ignores AppKit order-out during a Space transition but releases parked windows", async () => {
    const controller=createMacDockVisibilityCoordinator({app:{setActivationPolicy(){}}});
    const win=new EventEmitter();
    let parked=false;
    await controller.apply(false);
    controller.registerStandardWindow(win,{releaseOnHide:true,isParked:()=>parked});
    win.emit("hide");
    await controller.apply(false);
    assert.equal(controller.isRegularActive(),true);
    parked=true;
    win.emit("hide");
    await controller.apply(false);
    assert.equal(controller.isRegularActive(),false);
  });

  it("releases hidden workbench hosts and reuses their listeners on reopen", async () => {
    const controller = createMacDockVisibilityCoordinator({ app: { setActivationPolicy() {} } });
    const win = new EventEmitter();
    await controller.apply(false);
    for (let i = 0; i < 2; i++) {
      controller.registerStandardWindow(win, { releaseOnHide: true });
      assert.equal(controller.hasStandardWindows(), true);
      win.emit("hide");
      await controller.apply(false);
      assert.equal(controller.isRegularActive(), false);
    }
    assert.equal(win.listenerCount("focus"), 1);
    assert.equal(win.listenerCount("hide"), 1);
  });

  it("shows Dock synchronously through activation policy without DockShow", async () => {
    const calls = [];
    const coordinator = createMacDockVisibilityCoordinator({
      dockIconPath: "/app/assets/dock-icon.png",
      app: {
        setActivationPolicy: (policy) => calls.push(["policy", policy]),
      },
      dock: {
        setIcon: (icon) => calls.push(["setIcon", icon]),
        show: () => calls.push(["show"]),
        hide: () => calls.push(["hide"]),
      },
      reapplyMacVisibility: () => calls.push(["reapply"]),
    });

    await coordinator.apply(true);

    assert.deepStrictEqual(calls, [
      ["setIcon", "/app/assets/dock-icon.png"],
      ["policy", "regular"],
      ["setIcon", "/app/assets/dock-icon.png"],
      ["reapply"],
    ]);
  });

  it("promotes Dock without runtime icon writes when the shared policy disables them", async () => {
    const calls = [];
    const coordinator = createMacDockVisibilityCoordinator({
      dockIconPath: "/app/assets/dock-icon.png",
      shouldInstallDockIcon: () => false,
      app: {
        setActivationPolicy: (policy) => calls.push(["policy", policy]),
      },
      dock: {
        setIcon: (icon) => calls.push(["setIcon", icon]),
      },
      reapplyMacVisibility: () => calls.push(["reapply"]),
    });

    await coordinator.apply(true);

    assert.deepStrictEqual(calls, [
      ["policy", "regular"],
      ["reapply"],
    ]);
  });

  it("contains an icon-policy callback failure without blocking Dock promotion", async () => {
    const calls = [];
    const warnings = [];
    const coordinator = createMacDockVisibilityCoordinator({
      dockIconPath: "/app/assets/dock-icon.png",
      shouldInstallDockIcon: () => { throw new Error("version failure"); },
      app: {
        setActivationPolicy: (policy) => calls.push(["policy", policy]),
      },
      dock: {
        setIcon: (icon) => calls.push(["setIcon", icon]),
      },
      reapplyMacVisibility: () => calls.push(["reapply"]),
      logWarn: (...args) => warnings.push(args),
    });

    await coordinator.apply(true);

    assert.deepStrictEqual(calls, [
      ["policy", "regular"],
      ["reapply"],
    ]);
    assert.deepStrictEqual(warnings, [[
      "Clawd: failed to resolve macOS Dock icon policy:",
      "version failure",
    ]]);
  });

  it("hides Dock immediately through accessory policy without DockHide", async () => {
    const calls = [];
    const coordinator = createMacDockVisibilityCoordinator({
      dockIconPath: "/app/assets/dock-icon.png",
      app: {
        setActivationPolicy: (policy) => calls.push(["policy", policy]),
      },
      dock: {
        setIcon: () => calls.push(["setIcon"]),
        show: () => calls.push(["show"]),
        hide: () => calls.push(["hide"]),
      },
      reapplyMacVisibility: () => calls.push(["reapply"]),
    });

    await coordinator.apply(false);

    assert.deepStrictEqual(calls, [
      ["policy", "accessory"],
      ["reapply"],
    ]);
  });

  it("keeps the app regular until the last standard window closes without seizing focus", async () => {
    const calls = [];
    const settings = new EventEmitter();
    const workspace = new EventEmitter();
    const coordinator = createMacDockVisibilityCoordinator({
      app: {
        setActivationPolicy: (policy) => calls.push(["policy", policy]),
        focus: () => assert.fail("activation policy must not force focus"),
      },
      reapplyMacVisibility: () => calls.push(["reapply"]),
    });

    await coordinator.apply(false);
    coordinator.registerStandardWindow(workspace);
    coordinator.registerStandardWindow(settings);
    await coordinator.apply(false);
    workspace.emit("minimize");
    settings.emit("closed");
    await coordinator.apply(false);
    assert.deepStrictEqual(calls, [
      ["policy", "accessory"], ["reapply"], ["policy", "regular"], ["reapply"],
    ]);
    workspace.emit("closed");
    await coordinator.apply(false);
    assert.deepStrictEqual(calls.slice(-2), [["policy", "accessory"], ["reapply"]]);
  });

  it("collapses a same-turn show-hide-show burst to the final visible state", async () => {
    const calls = [];
    const coordinator = createMacDockVisibilityCoordinator({
      dockIconPath: "/dock.png",
      app: {
        setActivationPolicy: (policy) => calls.push(policy),
      },
      dock: {
        setIcon: () => calls.push("icon"),
      },
      reapplyMacVisibility: () => calls.push("reapply"),
    });

    const first = coordinator.apply(true);
    coordinator.apply(false);
    coordinator.apply(true);
    await first;

    assert.deepStrictEqual(calls, ["icon", "regular", "icon", "reapply"]);
  });

  it("applies separate user transitions immediately in order", async () => {
    const calls = [];
    const coordinator = createMacDockVisibilityCoordinator({
      dockIconPath: "/dock.png",
      app: {
        setActivationPolicy: (policy) => calls.push(policy),
      },
      dock: {
        setIcon: () => {},
      },
      reapplyMacVisibility: () => {},
    });

    await coordinator.apply(true);
    await coordinator.apply(false);

    assert.deepStrictEqual(calls, ["regular", "accessory"]);
  });

  it("contains an activation-policy failure and reports it", async () => {
    const warnings = [];
    const coordinator = createMacDockVisibilityCoordinator({
      app: {
        setActivationPolicy: () => { throw new Error("native failure"); },
      },
      logWarn: (...args) => warnings.push(args),
    });

    await coordinator.apply(false);

    assert.strictEqual(warnings.length, 1);
    assert.deepStrictEqual(warnings[0], [
      "Clawd: macOS Dock transition failed:",
      "native failure",
    ]);
  });

  it("keeps registered ordinary windows regular while moving between desktop and fullscreen Spaces", async () => {
    const calls = [];
    const workspace = new EventEmitter();
    workspace._focused = false;
    workspace.isFocused = () => workspace._focused;
    workspace.isDestroyed = () => false;

    const coordinator = createMacDockVisibilityCoordinator({
      app: {
        setActivationPolicy: (policy) => calls.push(["policy", policy]),
      },
      reapplyMacVisibility: () => calls.push(["reapply"]),
    });

    await coordinator.apply(false);
    coordinator.registerStandardWindow(workspace);
    assert.strictEqual(coordinator.isRegularActive(), true);

    const afterRegister = calls.length;
    workspace.emit("blur");
    coordinator.setThirdPartyFullscreenSpace(true);
    await coordinator.apply(false);
    assert.strictEqual(coordinator.isRegularActive(), true);
    assert.strictEqual(calls.length, afterRegister);

    workspace.emit("focus");
    assert.strictEqual(coordinator.prepareStandardWindow().transitioned, false);
    assert.strictEqual(calls.length, afterRegister);

    workspace.emit("closed");
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(coordinator.isRegularActive(), false);
    assert.deepStrictEqual(calls.slice(-2), [["policy", "accessory"], ["reapply"]]);
  });
});
