"use strict";

const { setTimeout: delay } = require("node:timers/promises");
const { pathToFileURL } = require("node:url");
const path = require("node:path");

const CALCULATOR = "com.apple.calculator";
const TEXTEDIT = "com.apple.TextEdit";
const QQ = "com.tencent.qq";

const KEYS = Object.freeze({
  "*": ["乘", "乘号", "Multiply", "Times", "×"],
  "/": ["除", "Divide", "÷"],
  "+": ["加", "Add", "Plus", "+"],
  "-": ["减", "Subtract", "Minus", "−", "-"],
  ".": ["点", "Decimal", ".", ","],
  "=": ["等于", "Equals", "Equal", "="],
  clear: ["全部清除", "清除", "All Clear", "Clear", "AC", "C"],
});

function numeric(text) {
  const clean = String(text ?? "").replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069\s,]/g, "").replace("−", "-");
  return /^-?\d+(?:\.\d+)?$/.test(clean) ? clean : null;
}

function displayValue(state) {
  const displayed = (state.observations || []).filter((el) => el.role === "AXStaticText")
    .map((el) => numeric(el.value ?? el.label)).filter((value) => value !== null);
  return new Set(displayed).size === 1 ? displayed[0] : null;
}

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  throw error;
}

function loadEmbeddedSdk() {
  if (!__dirname.includes("app.asar")) return import("@trycua/cua-driver");
  const file = path.join(process.resourcesPath, "app.asar.unpacked", "node_modules", "@trycua", "cua-driver", "dist", "index.js");
  return import(pathToFileURL(file).href);
}

function createCuaDriver({ loadSdk = loadEmbeddedSdk, nativeAdapter, launchApp }) {
  async function begin({ taskId, bundleId, signal }) {
    if (bundleId === QQ) {
      // No generic driver tree or window screenshot for private messaging.
      // Only the user-selected editor and an exact draft equality check cross the worker boundary.
      const native = nativeAdapter.begin();
      return {
        run: (action, args, actionSignal) => native.run("qq_draft", { action, taskId, bundleId, ...args }, actionSignal),
        close: () => native.close(),
      };
    }

    const sdk = await loadSdk();
    signal.throwIfAborted();
    const driver = sdk.CuaDriver.create({ embedded: true, claudeCodeCompatibility: false });
    const session = "character-" + taskId;
    let identity;
    let disposed = false;
    const records = await driver.startSession({ session }, { signal }).catch(async () => {
      await driver.shutdown();
      driver.uniffiDestroy();
      fail("driver_start", "Could not start the embedded Cua Driver session.");
    });
    if (!records) fail("driver_start", "Cua Driver did not open a local session.");
    try {
      await driver.setAgentCursorEnabled({ session, enabled: false }, { signal });
    } catch {
      await driver.endSession({ session }).catch(() => {});
      await driver.shutdown();
      driver.uniffiDestroy();
      fail("driver_start", "Could not configure the embedded Cua Driver session.");
    }

    async function app(actionSignal) {
      const response = await driver.listApps({}, { signal: actionSignal });
      const matches = response.apps.filter((app) => app.running && app.bundleId === bundleId);
      if (matches.length > 1) fail("ambiguous_process", "Multiple instances of the permitted application are running.");
      const running = matches[0];
      if (identity && identity.pid !== running?.pid) fail("process_changed", "The target application restarted during this task.");
      if (running) identity = running;
      return running;
    }

    async function inventory(actionSignal) {
      const running = await app(actionSignal);
      if (!running) return [];
      const result = await driver.listWindows({ pid: running.pid, onScreenOnly: false }, { signal: actionSignal });
      return result.windows.filter((win) => win.pid === running.pid && !win.kind
        && (win.layer === undefined || win.layer === 0 || win.layer === 8));
    }

    function target(win) {
      return new sdk.ActionTarget.Window({ pid: identity.pid, windowId: win.windowId });
    }

    async function observe(win, actionSignal) {
      const current = (await inventory(actionSignal)).find((item) => item.windowId === win.windowId);
      if (!current) fail("window_changed", "The permitted window is no longer available.");
      return driver.getWindowState({
        pid: identity.pid, windowId: win.windowId, session, includeScreenshot: false,
        includeAccessibilityTree: true, treeFormat: "elements", maxDepth: 32, maxElements: 140, timeoutMs: 2400,
      }, { signal: actionSignal });
    }

    async function click(win, token, actionSignal) {
      actionSignal.throwIfAborted();
      try {
        return await driver.click({
          target: target(win), position: new sdk.ClickPosition.Element({ elementToken: token }),
          deliveryMode: sdk.InputDeliveryMode.Background, session,
        }, { signal: actionSignal });
      } catch {
        actionSignal.throwIfAborted();
        fail("click_refused", "Cua Driver refused the exact background click. No click was retried.");
      }
    }

    async function waitFor(actionSignal, probe, duration = 2200) {
      const deadline = Date.now() + duration;
      do {
        actionSignal.throwIfAborted();
        const result = await probe();
        if (result !== null && result !== undefined && result !== false) return result;
        await delay(75, undefined, { signal: actionSignal });
      } while (Date.now() < deadline);
      return null;
    }

    let selected;
    let document;
    let preexistingWindows;
    let before;
    let foregroundFallback = false;
    let native;

    async function run(action, args, actionSignal) {
      actionSignal.throwIfAborted();
      if (disposed) fail("driver_closed", "The driver session is closed.");
      if (action === "open") {
        before ??= (await driver.listApps({}, { signal: actionSignal })).apps.find((app) => app.active);
        const opened = await app(actionSignal);
        preexistingWindows = new Set((await inventory(actionSignal)).map((win) => win.windowId));
        if (!opened || !preexistingWindows.size) {
          const result = await launchApp({ bundleId, background: true, signal: actionSignal });
          if (result.status !== "ok") fail("launch_failed", "macOS did not open the authorized application.");
        }
        if (!await waitFor(actionSignal, () => app(actionSignal))) fail("launch_unverified", "The target application could not be observed running.");
        return { verification: "application-running" };
      }
      if (action === "calculator_key" || action === "calculator_read") {
        if (bundleId !== CALCULATOR) fail("scope_denied", "Calculator operations require the Calculator task.");
        selected ??= await waitFor(actionSignal, async () => {
          const visible = (await inventory(actionSignal)).filter((win) => win.layer === 0 && !win.minimized);
          if (visible.length > 1) fail("ambiguous_window", "Select a single Calculator window.");
          return visible[0];
        });
        if (!selected) fail("window_unavailable", "No Calculator window could be identified.");
        const before = await observe(selected, actionSignal);
        if (action === "calculator_read") {
          const result = displayValue(before);
          if (result === null) fail("read_unverified", "The Calculator display could not be read unambiguously.");
          return { verification: "calculator-display", value: result };
        }
        const labels = KEYS[args.key] || [args.key];
        const matching = (before.elements || []).filter((element) => element.role === "AXButton" && element.enabled !== false
          && labels.some((label) => element.label?.trim().toLowerCase() === label.toLowerCase()) && element.elementToken);
        if (matching.length !== 1) fail("ambiguous_control", "The requested Calculator key was missing or ambiguous.");
        const result = await click(selected, matching[0].elementToken, actionSignal);
        if (result.route !== sdk.ActionRoute.Accessibility || result.effect === sdk.ActionEffect.Refused
          || result.effect === sdk.ActionEffect.SuspectedNoop || result.effect === sdk.ActionEffect.Partial) {
          fail("action_uncertain", "Calculator key delivery was refused or uncertain. The batch stopped without retrying it.");
        }
        return { verification: result.effect === sdk.ActionEffect.Confirmed ? "driver-confirmed" : "window-ax-dispatched" };
      }
      if (bundleId !== TEXTEDIT) fail("scope_denied", "The operation is outside the permitted application.");
      if (action === "new_document") {
        native ??= nativeAdapter.begin();
        const result = await native.run("textedit_task", {
          action, pid: identity.pid, originPid: before?.pid, taskId,
        }, actionSignal);
        if (result.status !== "ok") fail(result.code || "new_document_unverified", result.error || "A new TextEdit document could not be verified.");
        foregroundFallback = result.foreground === true;
        document = true;
        return result;
      }
      if (!document) fail("window_unavailable", "No task-created TextEdit document is available.");
      native ??= nativeAdapter.begin();
      const result = await native.run("textedit_task", {
        action, taskId, pid: identity.pid, ...args,
      }, actionSignal);
      if (result.status !== "ok") fail(result.code || "action_unverified", result.error || "The exact TextEdit action could not be verified.");
      return result;
    }

    async function close() {
      if (disposed) return;
      disposed = true;
      native?.close();
      try { await driver.endSession({ session }); } catch {}
      try { await driver.shutdown(); } finally { driver.uniffiDestroy(); }
    }

    return { run, close, foregroundUsed: () => foregroundFallback };
  }
  return { begin };
}

module.exports = { createCuaDriver, CALCULATOR, TEXTEDIT, QQ, displayValue };
