"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { Worker } = require("node:worker_threads");

const execFileAsync = promisify(execFile);

const TRUST_SAMPLE_MS = 700;
const TRUST_DENIAL_CONFIRM_MS = 1200;
const WORKER_EVIDENCE_MS = 10_000;

const MAC_ACCESSIBILITY_SETTINGS_URL = "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility";
// In packaged ASAR builds, worker_threads + native koffi load most reliably from app.asar.unpacked.
const WORKER_PATH = path.join(__dirname, "platform-adapter-macos-worker.js")
  .replace(/app\.asar(?=[\\/])/, "app.asar.unpacked");

function resolveMacAppBundleFromExecPath(execPath = process.execPath) {
  const normalized = String(execPath || "");
  const match = /^(.+?\.app)(?:\/|$)/.exec(normalized);
  if (match) {
    const bundlePath = match[1];
    return {
      appBundlePath: bundlePath,
      appDisplayName: path.basename(bundlePath, ".app"),
      isDevElectron: path.basename(bundlePath) === "Electron.app",
    };
  }
  return {
    appBundlePath: normalized,
    appDisplayName: path.basename(normalized || "Character OS"),
    isDevElectron: false,
  };
}

function runMacWorker(workerData, timeoutMs = 12_000, signal) {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve({ status: "error", deliveryStatus: "cancelled", error: "Desktop delivery cancelled before execution." });
      return;
    }
    const cancelBuffer = typeof SharedArrayBuffer === "function" ? new SharedArrayBuffer(4) : null;
    const cancelFlag = cancelBuffer ? new Int32Array(cancelBuffer) : null;
    let worker;
    try {
      worker = new Worker(WORKER_PATH, {
        workerData: cancelBuffer ? { ...workerData, cancelBuffer } : workerData,
      });
    } catch (err) {
      resolve({ status: "error", workerStatus: "unavailable", error: err?.message || "Failed to start macOS platform worker." });
      return;
    }
    let settled = false;
    const finish = (value, { timedOut = false } = {}) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", cancel);
      // Never call worker.terminate() while koffi native FFI (_Out_ void **) may
      // still be unwinding on the worker thread — doing so triggers napi_fatal_error
      // and crashes Electron. Signal cooperative cancellation and let the worker exit.
      if (timedOut) {
        if (cancelFlag) {
          try { Atomics.store(cancelFlag, 0, 1); } catch {}
        }
        try { if (typeof worker.unref === "function") worker.unref(); } catch {}
      }
      resolve(value);
    };
    const cancel = () => { if (cancelFlag) Atomics.store(cancelFlag, 0, 1); };
    const timer = setTimeout(() => {
      finish({ status: "error", deliveryStatus: "timeout", workerStatus: "timeout", error: "Desktop UI operation timed out." }, { timedOut: true });
    }, timeoutMs);
    if (typeof timer.unref === "function") timer.unref();
    signal?.addEventListener("abort", cancel, { once: true });
    if (signal?.aborted) cancel();
    worker.once("message", (value) => finish(value));
    worker.once("error", (err) => finish({ status: "error", workerStatus: "unavailable", error: err?.message || "Worker error." }));
    worker.once("exit", (code) => finish({ status: "error", workerStatus: "unavailable", error: `Worker exited (${code}).` }));
  });
}

// Encapsulates OS-specific app detection, Accessibility permissions, window focus,
// and desktop UI delegation. Future Windows/Linux backends can implement this same contract.
function createPlatformAdapter({
  platform = process.platform,
  systemPreferences = null,
  shell = null,
  execPath = process.execPath,
  existsSync = fs.existsSync,
  execFileFn = execFileAsync,
  runWorkerFn = runMacWorker,
  now = Date.now,
} = {}) {
  const isMac = platform === "darwin";

  const bundle = resolveMacAppBundleFromExecPath(execPath);
  const workerTrust = new Map();
  let lastProbeAt = -Infinity;
  let denialSince = null;
  let mainTrust = null;

  function invalidateAccessibilityStatus() {
    lastProbeAt = -Infinity;
    denialSince = null;
    mainTrust = null;
    workerTrust.clear();
  }

  function getAccessibilityStatus({ prompt = false, refresh = false } = {}) {
    const at = now();
    if (isMac && (prompt || refresh || at - lastProbeAt >= TRUST_SAMPLE_MS)) {
      lastProbeAt = at;
      try {
        const result = systemPreferences?.isTrustedAccessibilityClient?.(Boolean(prompt));
        mainTrust = typeof result === "boolean" ? result : null;
      } catch {
        mainTrust = null;
      }
      denialSince = mainTrust === false ? (denialSince ?? at) : null;
    }
    const recentWorkerTrust = [...workerTrust.values()]
      .filter(sample => at - sample.at <= WORKER_EVIDENCE_MS).map(sample => sample.trusted);
    const disagreement = mainTrust !== null && recentWorkerTrust.some(trusted => trusted !== mainTrust);
    let status = "unknown";
    if (!isMac) status = "unsupported";
    else if (mainTrust === true) status = "authorized";
    else if (mainTrust === false && !disagreement && at - denialSince >= TRUST_DENIAL_CONFIRM_MS) status = "denied";
    return {
      platform,
      supported: isMac,
      status,
      trusted: status === "authorized",
      disagreement,
      processPath: execPath,
      ...bundle,
      settingsUrl: isMac ? MAC_ACCESSIBILITY_SETTINGS_URL : "",
    };
  }

  async function openAccessibilitySettings() {
    if (!isMac) return { status: "unsupported" };
    // Trigger macOS's standard Accessibility trust prompt if supported, then open Privacy pane.
    const status = getAccessibilityStatus({ prompt: true });
    if (shell && typeof shell.openExternal === "function") {
      try {
        await shell.openExternal(MAC_ACCESSIBILITY_SETTINGS_URL);
        return { status: "ok", accessibility: status };
      } catch (err) {
        return { status: "error", error: err?.message || "Failed to open System Settings.", accessibility: status };
      }
    }
    return { status: "unavailable", accessibility: status };
  }

  function revealAuthorizedAppInFinder() {
    const status = getAccessibilityStatus();
    if (!status.appBundlePath || !shell || typeof shell.showItemInFolder !== "function") {
      return { status: "unavailable", accessibility: status };
    }
    try {
      shell.showItemInFolder(status.appBundlePath);
      return { status: "ok", path: status.appBundlePath, accessibility: status };
    } catch (err) {
      return { status: "error", error: err?.message || "Failed to reveal application.", accessibility: status };
    }
  }

  function findInstalledAppPath(candidates = []) {
    for (const candidate of candidates) {
      try {
        if (candidate && existsSync(candidate)) return candidate;
      } catch {}
    }
    return null;
  }

  async function launchApp({ bundleId, appPath, signal, background = false }) {
    if (!isMac) return { status: "unsupported" };
    const args = bundleId ? ["-b", bundleId] : (appPath ? [appPath] : []);
    if (!args.length) return { status: "error", error: "No application target specified." };
    try {
      await execFileFn("/usr/bin/open", background ? ["-g", ...args] : args, { timeout: 6000, ...(signal ? { signal } : {}) });
      return { status: "ok" };
    } catch (err) {
      // If bundleId failed (e.g. Spotlight database stale), retry by explicit appPath.
      if (!signal?.aborted && bundleId && appPath && existsSync(appPath)) {
        try {
          await execFileFn("/usr/bin/open", background ? ["-g", appPath] : [appPath], { timeout: 6000 });
          return { status: "ok" };
        } catch {}
      }
      return { status: "error", error: err?.message || "Failed to open application." };
    }
  }

  async function openUrl(url, { background = false, signal } = {}) {
    if (!url || typeof url !== "string") return { status: "error", error: "Invalid URL." };
    if (background && isMac) {
      try {
        await execFileFn("/usr/bin/open", ["-g", url], { timeout: 6000, signal });
        return { status: "ok" };
      } catch { return { status: "unavailable" }; }
    }
    if (shell && typeof shell.openExternal === "function") {
      try {
        await shell.openExternal(url);
        return { status: "ok" };
      } catch (err) {
        return { status: "error", error: err?.message || "Failed to open URL." };
      }
    }
    return { status: "unavailable" };
  }

  async function inspectDesktopApp({ bundleId, clientType }) {
    if (!isMac) return { status: "unsupported", trusted: false, running: false };
    let result;
    try {
      result = await runWorkerFn({ command: "inspect", bundleId, clientType }, 6500);
    } catch {
      result = { status: "error", workerStatus: "unavailable" };
    }
    if (typeof result?.trusted === "boolean") workerTrust.set(bundleId, { at: now(), trusted: result.trusted });
    const trust = getAccessibilityStatus();
    let accessStatus = "available";
    if (result?.workerStatus === "unavailable" || !result) accessStatus = "worker_unavailable";
    else if (result.workerStatus === "timeout" || result.status === "error" || trust.disagreement) accessStatus = "unknown";
    else if (result.trusted === false) accessStatus = trust.status === "denied" ? "denied" : "unknown";
    else if (result.targetUnavailable || !result.running) accessStatus = "target_unavailable";
    return { ...result, accessStatus };
  }

  async function focusDesktopSession({ bundleId, clientType, targetTitle, targetId, isBlankDraft }) {
    if (!isMac) return { status: "unsupported" };
    return runWorkerFn({ command: "focus", bundleId, clientType, targetTitle, targetId, isBlankDraft }, 8000);
  }

  async function deliverDesktopMessage({
    bundleId,
    clientType,
    targetTitle,
    targetId,
    isBlankDraft,
    createNewSession = false,
    projectCwd = "",
    expectedProject,
    expectedProjectId,
    expectedSnippet,
    knownModels,
    restoreApp,
    message,
    selection,
    verifyOnly = false,
    allowTitleMatch = false,
    signal,
  }) {
    if (!isMac) {
      return { status: "error", deliveryStatus: "unsupported_platform", error: "Desktop delegation requires macOS." };
    }
    return runWorkerFn({
      command: "deliver",
      bundleId,
      clientType,
      targetTitle,
      targetId,
      isBlankDraft,
      createNewSession,
      projectCwd,
      expectedProject,
      ...(expectedProjectId ? { expectedProjectId } : {}),
      expectedSnippet,
      knownModels,
      restoreApp,
      message,
      selection,
      verifyOnly,
      allowTitleMatch,
    }, 34_000, signal);
  }

  return {
    platform,
    isMac,
    getAccessibilityStatus,
    invalidateAccessibilityStatus,
    openAccessibilitySettings,
    revealAuthorizedAppInFinder,
    findInstalledAppPath,
    launchApp,
    openUrl,
    createProjectDraft: (bundleId, clientType, project, cwd, options = {}) => isMac
      ? runWorkerFn({ command: "create-project-draft", bundleId, clientType, project, cwd, ...options }, 15_000)
      : Promise.resolve({ status: "unsupported" }),
    inspectDesktopApp,
    inspectModels: (bundleId, clientType, inspectMenu = false, options = {}) => isMac
      ? runWorkerFn({ command: "models", bundleId, clientType, inspectMenu, ...options }, 16_000)
      : Promise.resolve({ status: "unsupported" }),
    focusDesktopSession,
    deliverDesktopMessage,
  };
}

module.exports = {
  MAC_ACCESSIBILITY_SETTINGS_URL,
  resolveMacAppBundleFromExecPath,
  createPlatformAdapter,
};
