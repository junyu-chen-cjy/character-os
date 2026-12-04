"use strict";

const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { Worker } = require("node:worker_threads");
const { listInstalledApps } = require("./cua-driver");

const execFileAsync = promisify(execFile);
const workerPath = path.join(__dirname, "../agent-integration/platform-adapter-macos-worker.js")
  .replace(/app\.asar(?=[\\/])/, "app.asar.unpacked");
const MAX_CAPTURE_SIDE = 1280;
const MAX_CAPTURE_BYTES = 400_000;

function openNativeSession() {
  const worker = new Worker(workerPath, { workerData: { command: "computer-use" } });
  let pending;
  let closed = false;
  const exited = new Promise((resolve) => worker.once("exit", resolve));
  worker.on("message", (result) => pending?.finish(result));
  worker.on("error", () => pending?.finish({ status: "error", error: "macOS desktop worker failed." }));
  worker.on("exit", () => {
    closed = true;
    pending?.finish({ status: "error", error: "macOS desktop worker exited." });
  });

  function close() {
    if (!closed) {
      closed = true;
      pending?.cancel();
      worker.postMessage({ close: true });
      worker.unref();
    }
    return exited;
  }

  function run(command, args, signal) {
    if (closed || pending || signal?.aborted) {
      return Promise.resolve({ status: "cancelled", error: "Desktop operation stopped or busy." });
    }
    const cancelBuffer = new SharedArrayBuffer(4);
    return new Promise((resolve) => {
      const finish = (result) => {
        pending = null;
        signal?.removeEventListener("abort", cancel);
        resolve(result);
      };
      // Leave the native call to unwind. Closing the worker while Koffi is
      // still in an AX call can crash the Electron process.
      const cancel = () => {
        Atomics.store(new Int32Array(cancelBuffer), 0, 1);
        finish({ status: "cancelled", error: "Desktop operation stopped." });
        void close();
      };
      pending = { finish, cancel };
      signal?.addEventListener("abort", cancel, { once: true });
      worker.postMessage({ command, args, cancelBuffer });
    });
  }

  return { run, close };
}

function createMacComputerUseAdapter({ screen, nativeImage, systemPreferences, platformAdapter, openSession = openNativeSession, capture = execFileAsync, catalog = listInstalledApps }) {
  function permissions() {
    return {
      supported: true,
      accessibility: platformAdapter.getAccessibilityStatus({ refresh: true }).trusted,
      screenRecording: systemPreferences.getMediaAccessStatus("screen") === "granted",
    };
  }

  function displays() {
    const primary = screen.getPrimaryDisplay().id;
    return screen.getAllDisplays().map(({ id, bounds, workArea, scaleFactor, rotation }) => ({
      id, primary: id === primary, bounds, workArea, scaleFactor, rotation,
      backingPixels: { width: Math.round(bounds.width * scaleFactor), height: Math.round(bounds.height * scaleFactor) },
    }));
  }

  let draining = null;
  function begin() {
    let native;
    async function run(command, args, signal) {
      signal?.throwIfAborted();
      if (command === "get_computer_environment") return { status: "ok", platform: "macOS", release: os.version(), architecture: process.arch, permissions: permissions() };
      if (command === "get_displays") return { status: "ok", coordinateSpace: "macOS global logical points, top-left origin", displays: displays() };
      if (draining) return { status: "error", error: "The previous desktop operation is still stopping." };
      native ??= openSession();
      if (command === "get_application_catalog") {
        const installed = await catalog(signal).catch(() => {
          signal?.throwIfAborted();
          return [];
        });
        const running = (await native.run("get_running_apps", {}, signal)).apps || [];
        const apps = new Map();
        for (const app of [...installed, ...running]) {
          const key = app.bundleId.toLowerCase();
          const previous = apps.get(key);
          const localized = { "com.apple.calculator": "计算器", "com.apple.textedit": "文本编辑", "com.apple.finder": "访达",
            "com.apple.systempreferences": "系统设置", "com.apple.systemsettings": "系统设置" }[key];
          apps.set(key, { ...previous, ...app, aliases: [...new Set([...(previous?.aliases || []), previous?.name, localized].filter(Boolean))] });
        }
        return { status: "ok", apps: [...apps.values()] };
      }
      if (command === "open_application") {
        const launched = await platformAdapter.launchApp({ bundleId: args.bundleId, signal });
        signal?.throwIfAborted();
        if (launched.status !== "ok") return { status: "error", error: "macOS could not open the specified application." };
        return native.run("verify_application", args, signal);
      }
      if (command !== "get_screen") return native.run(command, args, signal);
      if (!permissions().screenRecording) return { status: "error", error: "Screen Recording permission is required." };

      if (!args.windowId) return { status: "not_executed", error: "A verified window is required." };
      const window = await native.run("capture_target", args, signal);
      if (window.status !== "ok") return window;
      const { bounds } = window;
      if (bounds.width * bounds.height > 12_000_000) return { status: "not_executed", error: "The target window exceeds the capture budget." };

      const directory = await fs.mkdtemp(path.join(os.tmpdir(), "character-os-capture-"));
      try {
        const file = path.join(directory, "capture.jpg");
        await capture("/usr/sbin/screencapture", ["-x", "-t", "jpg", "-l" + args.windowId, "-o", "-a", file], { signal, timeout: 4500 });
        signal?.throwIfAborted();
        const current = await native.run("capture_target", args, signal);
        if (current.status !== "ok" || JSON.stringify(current.bounds) !== JSON.stringify(bounds)) {
          return { status: "error", error: "Window changed during capture. Observe it again." };
        }
        const original = nativeImage.createFromPath(file);
        const { width, height } = original.getSize();
        if (!width || !height) return { status: "error", error: "macOS returned an empty screenshot." };
        const scale = Math.min(1, MAX_CAPTURE_SIDE / Math.max(width, height));
        const image = scale === 1 ? original : original.resize({ width: Math.round(width * scale) });
        let jpeg = image.toJPEG(75);
        if (jpeg.length > MAX_CAPTURE_BYTES) jpeg = image.toJPEG(45);
        if (jpeg.length > MAX_CAPTURE_BYTES) return { status: "error", error: "Screenshot exceeds the image budget. Capture a smaller region." };
        return {
          status: "ok", scope: "window",
          bounds, sourcePixels: { width, height }, imagePixels: image.getSize(),
          image: { mimeType: "image/jpeg", base64: jpeg.toString("base64") },
        };
      } catch (error) {
        if (signal?.aborted) throw signal.reason;
        return { status: "error", error: "macOS could not capture the specified target." };
      } finally {
        await fs.rm(directory, { recursive: true, force: true });
      }
    }

    function close() {
      if (!native) return;
      const exiting = native.close();
      native = null;
      draining = Promise.resolve(exiting).finally(() => { draining = null; });
    }

    return { run, close };
  }

  return { permissions, begin };
}

module.exports = { createMacComputerUseAdapter, openNativeSession };
