"use strict";

// Run from the signed Character OS executable in ELECTRON_RUN_AS_NODE mode.
// Takes a temporary directory containing the compiled, synthetic AppKit fixture.
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const http = require("node:http");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { once } = require("node:events");
const { setTimeout: delay } = require("node:timers/promises");
const koffi = require("koffi");
const { writeSse } = require("./mock-openai-sse");
const { createMacComputerUseAdapter } = require("../../../src/computer-use/platform-macos");
const { createPlatformAdapter } = require("../../../src/agent-integration/platform-adapter");
const { createComputerUse } = require("../../../src/computer-use/core");
const { createChatService } = require("../../../src/chat-service");

const exec = promisify(execFile);
const bundleId = "ai.junyuchen.characteros.fixture";
const marker = "Character OS fixture 你好";
const retry = async (fn, ms = 5000) => {
  const until = Date.now() + ms;
  do {
    const result = await fn();
    if (result) return result;
    await delay(25);
  } while (Date.now() < until);
  throw new Error("Fixture expectation timed out.");
};

async function main() {
  const dir = process.argv[2];
  const fixtureState = path.join(dir, "fixture.json");
  const chatDir = await fs.mkdtemp(path.join(dir, "chat-run-"));
  const native = koffi.load("/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices");
  const axTrusted = native.func("bool AXIsProcessTrusted()")();
  const screenTrusted = native.func("bool CGPreflightScreenCaptureAccess()")();
  assert.equal(axTrusted, true, "Accessibility trust is required");
  const systemPreferences = {
    isTrustedAccessibilityClient: () => axTrusted,
    getMediaAccessStatus: () => screenTrusted ? "granted" : "denied",
  };
  const platformAdapter = createPlatformAdapter({ systemPreferences });
  // The signed Node entry can use real Core Graphics and screencapture. Use
  // macOS sips here to inspect the JPEG because Electron's nativeImage is
  // available only in Electron's normal main-process entry point.
  let realCapture;
  const adapter = createMacComputerUseAdapter({
    platformAdapter,
    systemPreferences,
    screen: { getPrimaryDisplay: () => ({ id: 1 }), getAllDisplays: () => [] },
    nativeImage: {
      createFromPath() {
        assert.ok(realCapture);
        return {
          getSize: () => realCapture.size,
          resize() { assert.fail("The fixture should fit the image budget without resizing."); },
          toJPEG: () => realCapture.bytes,
        };
      },
    },
    async capture(file, args, options) {
      await exec(file, args, options);
      const output = args.at(-1);
      const { stdout } = await exec("/usr/bin/sips", ["-g", "pixelWidth", "-g", "pixelHeight", output]);
      const width = Number(stdout.match(/pixelWidth: (\d+)/)?.[1]);
      const height = Number(stdout.match(/pixelHeight: (\d+)/)?.[1]);
      realCapture = { size: { width, height }, bytes: await fs.readFile(output) };
    },
  });
  const desktop = adapter.begin();
  const deadline = AbortSignal.timeout(70_000);
  function run(name, args = {}) {
    return desktop.run(name, args, deadline);
  }

  let server;
  try {
    await retry(async () => {
      try { await fs.access(fixtureState); return true; } catch { return false; }
    });
    const active = await run("get_active_app");
    const apps = await run("get_running_apps");
    assert.ok(active.active?.pid);
    assert.ok(apps.apps.some((app) => app.bundleId === bundleId));
    const observed = await run("get_windows", { bundleId, includeTitles: true });
    assert.equal(observed.windows.length, 1, JSON.stringify(observed));
    const window = observed.windows[0];
    console.log("PASS: real frontmost app, running app and exact fixture window");

    const tree = await run("inspect_ui", { windowId: window.windowId, includeText: true });
    assert.equal(tree.status, "ok", JSON.stringify(tree));
    assert.ok(tree.elements.some((item) => item.role === "AXButton" && item.label === "Increment fixture"), JSON.stringify(tree));
    assert.ok(tree.elements.some((item) => item.role === "AXTextField"), JSON.stringify(tree));
    console.log("PASS: real Accessibility window and controls");

    if (screenTrusted) {
      const shot = await run("get_screen", { windowId: window.windowId });
      assert.equal(shot.status, "ok", JSON.stringify(shot));
      const ratio = shot.sourcePixels.width / window.bounds.width;
      assert.ok(ratio >= 1 && ratio <= 3, `unexpected window image width ratio ${ratio}`);
      assert.ok(Math.abs(shot.sourcePixels.height / window.bounds.height - ratio) < 0.08);
      assert.ok(shot.image.base64.length > 256);
      console.log(`PASS: real window-only screenshot ${shot.sourcePixels.width}×${shot.sourcePixels.height}`);
    } else {
      console.log("SKIP: Screen Recording permission is unavailable");
    }

    const computerUse = createComputerUse({ adapter, getPreferences: () => ({ computerUseEnabled: true }) });
    let phase = "deny";
    let toolResult;
    const completed = [];
    server = http.createServer(async (req, res) => {
      try {
        let body = "";
        for await (const chunk of req) body += chunk;
        const payload = JSON.parse(body);
        const tools = payload.messages.filter((m) => m.role === "tool").map((m) => JSON.parse(m.content));
        const step = tools.length;
        if (step) toolResult = tools.at(-1);
        const reportedWindow = tools[0]?.windows?.[0];
        const all = tools[phase === "run" ? 2 : 1]?.elements;
        const button = all?.find((node) => node.role === "AXButton" && node.label === "Increment fixture");
        const input = all?.find((node) => node.role === "AXTextField");
        const winArgs = { windowId: reportedWindow?.windowId };
        const plan = [
          ["get_windows", { bundleId }],
          ...(phase === "run" ? [["focus_window", winArgs]] : []),
          ["inspect_ui", winArgs],
          ["ui_element", { ...winArgs, operation: "press", elementId: button?.id }],
          ["ui_element", { ...winArgs, operation: "focus", elementId: input?.id }],
          ["type_text", { ...winArgs, text: marker }],
          ["inspect_ui", winArgs],
        ];
        const maxSteps = phase === "run" ? plan.length : 3;
        const next = step < maxSteps ? plan[step] : null;
        if (step) completed.push([phase, plan[step - 1][0], toolResult.status, toolResult.verification || toolResult.error]);
        if (next) assert.ok(!next[1].elementId || reportedWindow?.windowId === window.windowId);
        const delta = next ? {
          tool_calls: [{ index: 0, id: `fixture-call-${step}`, type: "function", function: { name: next[0], arguments: JSON.stringify(next[1]) } }],
        } : { content: "Fixture turn finished." };
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        writeSse(res, { choices: [{ index: 0, delta, finish_reason: next ? "tool_calls" : "stop" }] });
        res.end("data: [DONE]\n\n");
      } catch (err) {
        console.error(err.message);
        res.writeHead(500).end();
      }
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const chat = createChatService({ app: { getPath: () => chatDir, getLocale: () => "en" }, getLang: () => "en", computerUse });
    chat.saveModel({
      baseUrl: `http://127.0.0.1:${server.address().port}/v1`, model: "fixture",
      effort: "", systemPrompt: "", apiKey: "", clearKey: false,
    });
    const snapshot = () => chat.buildStudioSnapshot({ markdownRenderer: { render: (text) => text }, renderedCache: new WeakMap() });
    const handled = new Set();
    const scenarios = process.argv[3] === "actions" ? ["run"] : ["deny", "stop", "run"];
    for (const scenario of scenarios) {
      phase = scenario;
      chat.send(`Fixture scenario ${scenario}`, { surface: scenario === "run" ? "studio" : "companion" });
      await retry(() => {
        if (!chat.isGenerating()) return true;
        const step = snapshot().messages.at(-1)?.steps?.find((s) => s.status === "confirming");
        if (step && !handled.has(step.id)) {
          handled.add(step.id);
          if (step.tool === "ui_element" && scenario === "stop") chat.stop({ sessionId: chat.getSelectedId() });
          else chat.confirmTool({ stepId: step.id, approved: step.tool !== "ui_element" || scenario !== "deny" });
        }
        return false;
      }, 16_000);
      const latest = snapshot().messages.at(-1);
      assert.equal(latest.status, scenario === "stop" ? "stopped" : "done", JSON.stringify(latest));
      const current = JSON.parse(await fs.readFile(fixtureState, "utf8"));
      assert.equal(current.count, scenario === "run" ? 1 : 0, JSON.stringify(completed));
      if (scenario === "run") assert.equal(current.text, marker, JSON.stringify(completed));
      console.log(`PASS: production ChatService, SSE and native Computer Use (${scenario})`);
      await delay(150);
    }
    console.log(JSON.stringify(completed));
  } finally {
    desktop.close();
    await fs.rm(chatDir, { recursive: true, force: true });
    if (server) {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
