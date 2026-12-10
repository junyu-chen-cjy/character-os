"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const { resolveMacAppBundleFromExecPath, createPlatformAdapter } = require("../src/agent-integration/platform-adapter");
const { CODEX_BUNDLE_ID, createCodexAdapter } = require("../src/agent-integration/codex-adapter");
const { ANTIGRAVITY_BUNDLE_ID, createAntigravityAdapter } = require("../src/agent-integration/antigravity-adapter");
const { createAgentRegistry } = require("../src/agent-integration/agent-registry");
const { STRICT, PREFERRED, ASSIST } = require("../src/agent-integration/execution-preference");

function makeStubPlatformAdapter({
  trusted = true,
  installedPaths = {},
  desktopByBundle = {},
  deliverResult = { status: "ok", deliveryStatus: "delivered", verifiedInConversation: true, composerCleared: true },
  focusResult = { status: "ok", focused: true },
  launchCalls = [],
} = {}) {
  return {
    platform: "darwin",
    isMac: true,
    getAccessibilityStatus: () => ({
      platform: "darwin",
      supported: true,
      trusted,
      processPath: "/Applications/Character OS.app/Contents/MacOS/Character OS",
      appBundlePath: "/Applications/Character OS.app",
      appDisplayName: "Character OS",
      isDevElectron: false,
      settingsUrl: "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility",
    }),
    openAccessibilitySettings: async () => ({ status: "ok" }),
    revealAuthorizedAppInFinder: () => ({ status: "ok" }),
    findInstalledAppPath: (paths) => paths.find((p) => installedPaths[p]) || null,
    launchApp: async (opts) => {
      launchCalls.push(opts);
      return { status: "ok", ...opts };
    },
    openUrl: async (url) => ({ status: "ok", url }),
    inspectDesktopApp: async ({ bundleId }) => desktopByBundle[bundleId] || { status: "ok", running: false },
    focusDesktopSession: async (opts) => ({ ...focusResult, ...opts }),
    deliverDesktopMessage: async (opts) => ({ ...deliverResult, ...opts }),
  };
}

describe("Agent Integration v2: Platform, Adapters & Unified Registry", () => {
  it("resolves macOS .app bundle identity accurately for dev Electron and packaged builds", () => {
    const dev = resolveMacAppBundleFromExecPath(
      "/Users/cjy/projects/character-os/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron"
    );
    assert.equal(dev.appBundlePath, "/Users/cjy/projects/character-os/node_modules/electron/dist/Electron.app");
    assert.equal(dev.appDisplayName, "Electron");
    assert.equal(dev.isDevElectron, true);

    const pkg = resolveMacAppBundleFromExecPath("/Applications/Character OS.app/Contents/MacOS/Character OS");
    assert.equal(pkg.appBundlePath, "/Applications/Character OS.app");
    assert.equal(pkg.appDisplayName, "Character OS");
    assert.equal(pkg.isDevElectron, false);
  });

  it("discovers running idle Codex Desktop with explicit blank draft (never forging a session ID) and app-server threads", async () => {
    const now = Date.parse("2026-11-28T03:00:00Z");
    const platformAdapter = makeStubPlatformAdapter({
      installedPaths: { "/Applications/ChatGPT.app": true },
      desktopByBundle: {
        [CODEX_BUNDLE_ID]: {
          status: "ok",
          running: true,
          pid: 86011,
          isBlankDraft: true,
          hasComposer: true,
          activeConversationTitle: "",
          activeProjectName: "character-os",
          sidebarProjects: ["character-os", "alohamini"],
          sidebarSessions: [{ title: "初始化 character-os 桌宠仓库", label: "初始化 character-os 桌宠仓库" }],
        },
      },
    });

    const codex = createCodexAdapter({
      platformAdapter,
      queryThreadsFn: async () => ({
        status: "ok",
        threads: [
          {
            id: "019d63f1-0468-7a21-b867-5d0e1a6fc0cc",
            title: "初始化 character-os 桌宠仓库",
            cwd: "/Users/cjy/projects/character-os",
            projectName: "character-os",
            originator: "Codex Desktop",
            kind: "desktop",
            updatedAt: now - 60_000,
          },
          {
            id: "cli-thread-1",
            title: "CLI quick task",
            cwd: "/Users/cjy/projects/alohamini",
            projectName: "alohamini",
            originator: "codex-cli",
            kind: "cli",
            updatedAt: now - 120_000,
          },
        ],
      }),
      queryProjectsFn: async () => [],
      readLocalProjectsFn: () => [
        { id: "p1", name: "character-os", cwd: "/Users/cjy/projects/character-os" },
      ],
      now: () => now,
    });

    const res = await codex.discover({ hookSessions: [], pendingApprovals: [], force: true });
    assert.equal(res.client.id, "codex");
    assert.equal(res.client.bundleId, "com.openai.codex");
    assert.equal(res.client.running, true);
    assert.equal(res.client.status, "online");
    assert.equal(res.client.isBlankDraft, true);
    assert.equal(res.client.hasComposer, true);

    const draft = res.sessions.find((s) => s.isBlankDraft);
    assert.ok(draft, "blank draft must be explicitly represented");
    assert.equal(draft.key, "codex:active-draft");
    assert.equal(draft.sessionId, null, "blank draft MUST NOT forge a formal session ID");
    assert.equal(draft.isCurrentVisible, true);
    assert.equal(draft.projectName, "character-os");
    assert.equal(draft.cwd, "/Users/cjy/projects/character-os");
    assert.equal(draft.canDelegate, true);

    const desktopThread = res.sessions.find((s) => s.rawSessionId === "019d63f1-0468-7a21-b867-5d0e1a6fc0cc");
    assert.equal(desktopThread.kind, "desktop");
    assert.equal(desktopThread.status, "idle");
    assert.equal(desktopThread.inSidebar, true);

    const cliThread = res.sessions.find((s) => s.rawSessionId === "cli-thread-1");
    assert.equal(cliThread.kind, "cli");
    assert.equal(cliThread.status, "resumable");
  });

  it("targets standalone Antigravity App (com.google.antigravity) strictly and NEVER launches Google Gemini App", async () => {
    const launchCalls = [];
    const platformAdapter = makeStubPlatformAdapter({
      installedPaths: { "/Applications/Antigravity.app": true },
      desktopByBundle: {
        [ANTIGRAVITY_BUNDLE_ID]: {
          status: "ok",
          running: true,
          pid: 37274,
          isBlankDraft: false,
          hasComposer: true,
          activeConversationTitle: "Character OS UI/UX Redesign",
          activeProjectName: "character-os",
          sidebarProjects: ["character-os"],
          sidebarSessions: [
            { title: "Character OS UI/UX Redesign", label: "Conversation: Character OS UI/UX Redesign" },
          ],
        },
      },
      launchCalls,
    });

    const agy = createAntigravityAdapter({
      platformAdapter,
      readLocalConversationsFn: () => [{ id: "conv-1", updatedAt: Date.now() }],
    });

    assert.equal(agy.bundleId, "com.google.antigravity");
    assert.notEqual(agy.bundleId, "com.google.GeminiMacOS");

    const res = await agy.discover({ hookSessions: [], pendingApprovals: [] });
    assert.equal(res.client.running, true);
    assert.equal(res.client.status, "online");
    assert.equal(res.client.bundleId, "com.google.antigravity");
    assert.equal(res.sessions.length, 1);
    assert.equal(res.sessions[0].title, "Character OS UI/UX Redesign");
    assert.equal(res.sessions[0].projectName, "character-os");
    assert.equal(res.sessions[0].isCurrentVisible, true);
    assert.equal(res.sessions[0].kind, "desktop");

    await agy.launchClient();
    assert.equal(launchCalls.length, 1);
    assert.equal(launchCalls[0].bundleId, "com.google.antigravity");
    assert.equal(launchCalls[0].appPath, "/Applications/Antigravity.app");
  });

  it("enforces disambiguation, Accessibility checks, and strict delegation lifecycle (located -> confirmed -> delivered -> started -> completed)", async () => {
    let clock = Date.parse("2026-11-28T03:00:00Z");
    const hookSessions = [
      {
        id: "agy-hook-1",
        rawSessionId: "agy-hook-1",
        agentId: "antigravity-cli",
        displayTitle: "Character OS UI/UX Redesign",
        cwd: "/Users/cjy/projects/character-os",
        badge: "idle",
        lastEvent: "Stop",
        lastEventAt: clock - 5000,
        canFocus: false,
      },
    ];
    let pendingApprovals = [];
    let trusted = false;

    const platformAdapter = makeStubPlatformAdapter({
      trusted: true,
      installedPaths: {
        "/Applications/ChatGPT.app": true,
        "/Applications/Antigravity.app": true,
      },
      desktopByBundle: {
        [CODEX_BUNDLE_ID]: {
          status: "ok",
          running: true,
          pid: 86011,
          isBlankDraft: true,
          hasComposer: true,
          activeProjectName: "character-os",
          sidebarProjects: ["character-os"],
          sidebarSessions: [{ title: "Existing thread", label: "Existing thread" }],
        },
        [ANTIGRAVITY_BUNDLE_ID]: {
          status: "ok",
          running: true,
          pid: 37274,
          isBlankDraft: false,
          hasComposer: true,
          activeConversationTitle: "Character OS UI/UX Redesign",
          activeProjectName: "character-os",
          sidebarProjects: ["character-os"],
          sidebarSessions: [{ title: "Character OS UI/UX Redesign", label: "Conversation: Character OS UI/UX Redesign" }],
        },
      },
    });
    platformAdapter.getAccessibilityStatus = () => ({
      platform: "darwin",
      supported: true,
      trusted,
      appBundlePath: "/Applications/Character OS.app",
      appDisplayName: "Character OS",
    });

    const codex = createCodexAdapter({
      platformAdapter,
      queryThreadsFn: async () => ({
        status: "ok",
        threads: [
          {
            id: "codex-thread-1",
            title: "Existing thread",
            cwd: "/Users/cjy/projects/character-os",
            projectName: "character-os",
            originator: "Codex Desktop",
            kind: "desktop",
            updatedAt: clock - 10_000,
          },
        ],
      }),
      queryProjectsFn: async () => [],
      readLocalProjectsFn: () => [{ id: "p1", name: "character-os", cwd: "/Users/cjy/projects/character-os" }],
      now: () => clock,
    });
    const agy = createAntigravityAdapter({
      platformAdapter,
      readLocalConversationsFn: () => [],
      now: () => clock,
    });

    let executionMode = STRICT;
    const registry = createAgentRegistry({
      platformAdapter,
      adapters: [codex, agy],
      getHookSnapshot: () => ({ sessions: hookSessions }),
      getPendingPermissions: () => pendingApprovals,
      getExecutionMode: () => executionMode,
      now: () => clock,
    });

    const snap = await registry.refresh({ force: true });
    assert.equal(snap.clients.length, 2);
    assert.equal(snap.clients.every((c) => c.running && c.status === "online"), true);

    // 1. Multiple Codex desktop candidates (blank draft + existing thread) must disambiguate
    const ambig = await registry.prepareDelegation({ client: "codex", message: "Ping" });
    assert.equal(ambig.needsDisambiguation, true);
    assert.equal(ambig.candidates.length, 2);

    const request = { client: "antigravity", sessionKey: "antigravity:agy-hook-1", message: "Run check" };
    assert.equal((await registry.prepareDelegation(request)).deliveryStatus, "foreground_required");
    assert.equal((await registry.delegateMessage({ ...request, foregroundGrant: "assist" })).deliveryStatus, "foreground_required");
    executionMode = PREFERRED;
    const prep = await registry.prepareDelegation({ client: "antigravity", message: "Run check" });
    assert.ok(prep.confirm);
    assert.equal(prep.confirm.requestForegroundConsent, true);
    assert.equal(prep.confirm.bundleId, "com.google.antigravity");
    assert.equal(prep.confirm.sessionKey, "antigravity:agy-hook-1");
    assert.equal((await registry.delegateMessage(request)).deliveryStatus, "foreground_required");

    // 3. Untrusted Accessibility blocks delivery honestly without faking success
    const blocked = await registry.delegateMessage({
      client: "antigravity",
      sessionKey: "antigravity:agy-hook-1",
      message: "Run check",
      foregroundGrant: "confirmed",
    });
    assert.equal(blocked.status, "error");
    assert.equal(blocked.stage, "failed");
    assert.equal(blocked.deliveryStatus, "needs_accessibility");

    // 4. Once trusted, delivery enters stage = delivered (NOT started/completed!)
    trusted = true;
    const delivered = await registry.delegateMessage({
      client: "antigravity",
      sessionKey: "antigravity:agy-hook-1",
      message: "Run check",
      foregroundGrant: "confirmed",
    });
    assert.equal(delivered.status, "ok");
    assert.equal(delivered.stage, "delivered");
    assert.equal(delivered.executionStatus, "pending_observation");
    assert.equal(delivered.verifiedInConversation, true);

    // 5. Real hook observes running -> stage transitions to started
    clock += 2000;
    hookSessions[0].badge = "running";
    hookSessions[0].lastEventAt = clock;
    const snapStarted = await registry.refresh({ force: true });
    assert.equal(snapStarted.sessions.find((s) => s.key === "antigravity:agy-hook-1").lastDelegation.stage, "started");

    // 6. Real pending approval -> stage transitions to awaiting_approval
    pendingApprovals = [{ sessionId: "agy-hook-1", toolName: "Bash", command: "npm test" }];
    const snapApproval = await registry.refresh({ force: true });
    assert.equal(snapApproval.sessions.find((s) => s.key === "antigravity:agy-hook-1").lastDelegation.stage, "awaiting_approval");

    // 7. Real hook observes done -> stage transitions to completed
    clock += 5000;
    pendingApprovals = [];
    hookSessions[0].badge = "done";
    hookSessions[0].lastEventAt = clock;
    const snapDone = await registry.refresh({ force: true });
    assert.equal(snapDone.sessions.find((s) => s.key === "antigravity:agy-hook-1").lastDelegation.stage, "completed");
  });

  it("refuses delegation cleanly when the target desktop app is offline", async () => {
    const platformAdapter = makeStubPlatformAdapter({
      installedPaths: { "/Applications/ChatGPT.app": true },
      desktopByBundle: {
        [CODEX_BUNDLE_ID]: { status: "ok", running: false },
      },
    });
    const codex = createCodexAdapter({
      platformAdapter,
      queryThreadsFn: async () => ({ status: "ok", threads: [] }),
      queryProjectsFn: async () => [],
      readLocalProjectsFn: () => [],
    });
    const registry = createAgentRegistry({ platformAdapter, adapters: [codex] });
    const res = await registry.delegateMessage({ client: "codex", message: "Hello" });
    assert.equal(res.status, "error");
    assert.equal(res.stage, "failed");
    assert.match(res.error, /offline/i);
  });

  it("normalizes codex: hook IDs without double prefix and promotes blank-draft delegations through started -> completed", async () => {
    let clock = Date.parse("2026-11-28T03:43:00Z");
    let isBlank = true;
    let threads = [];
    let hookSessions = [];

    const platformAdapter = makeStubPlatformAdapter({
      trusted: true,
      installedPaths: { "/Applications/ChatGPT.app": true },
      desktopByBundle: {},
    });
    platformAdapter.inspectDesktopApp = async () => ({
      status: "ok",
      running: true,
      pid: 86011,
      isBlankDraft: isBlank,
      hasComposer: true,
      activeConversationTitle: isBlank ? "" : "确认连通性测试",
      sidebarProjects: ["character-os"],
      sidebarSessions: isBlank ? [] : [{ title: "确认连通性测试", label: "确认连通性测试" }],
    });

    const codex = createCodexAdapter({
      platformAdapter,
      queryThreadsFn: async () => ({ status: "ok", threads }),
      queryProjectsFn: async () => [],
      readLocalProjectsFn: () => [],
      now: () => clock,
    });
    const registry = createAgentRegistry({
      platformAdapter,
      adapters: [codex],
      getHookSnapshot: () => ({ sessions: hookSessions }),
      getExecutionMode: () => ASSIST,
      now: () => clock,
    });

    await registry.refresh({ force: true });
    const delivered = await registry.delegateMessage({
      client: "codex",
      sessionKey: "codex:active-draft",
      foregroundGrant: "assist",
      message: "[Character OS 连通性测试] 请仅回复收到，不执行任何任务。",
    });
    assert.equal(delivered.status, "ok");
    assert.equal(delivered.stage, "delivered");

    // Codex turns blank draft into a real thread and emits prefixed hook id "codex:<uuid>"
    clock += 1500;
    isBlank = false;
    threads = [{
      id: "01a21e88-a9d3-7043-9c8e-3fe140bda814",
      title: "确认连通性测试",
      cwd: "",
      projectName: "",
      originator: "Codex Desktop",
      kind: "desktop",
      updatedAt: clock,
      loadedStatus: "active",
    }];
    hookSessions = [{
      id: "codex:01a21e88-a9d3-7043-9c8e-3fe140bda814",
      rawSessionId: "codex:01a21e88-a9d3-7043-9c8e-3fe140bda814",
      agentId: "codex",
      badge: "running",
      lastEvent: "UserPromptSubmit",
      lastEventAt: clock,
      headless: false,
    }];

    const runningSnap = await registry.refresh({ force: true });
    const promoted = runningSnap.sessions.find((s) => s.key === "codex:01a21e88-a9d3-7043-9c8e-3fe140bda814");
    assert.ok(promoted, "must merge hook + thread under single non-duplicated key");
    assert.equal(runningSnap.sessions.some((s) => s.key.startsWith("codex:codex:")), false);
    assert.equal(promoted.lastDelegation.stage, "started");

    // Codex finishes replying "收到"
    clock += 4000;
    threads[0].loadedStatus = "idle";
    hookSessions[0].badge = "done";
    hookSessions[0].lastEvent = "Stop";
    hookSessions[0].lastEventAt = clock;

    const doneSnap = await registry.refresh({ force: true });
    const finished = doneSnap.sessions.find((s) => s.key === "codex:01a21e88-a9d3-7043-9c8e-3fe140bda814");
    assert.equal(finished.lastDelegation.stage, "completed");
  });

  it("exports createPlatformAdapter cleanly on non-darwin platforms without throwing", () => {
    const p = createPlatformAdapter({ platform: "linux" });
    const ax = p.getAccessibilityStatus();
    assert.equal(ax.supported, false);
    assert.equal(ax.trusted, false);
  });

  it("verifies a historical Codex target in the approved foreground transaction without a preceding deep link", async () => {
    const openUrls = [];
    const deliverCalls = [];
    const platformAdapter = makeStubPlatformAdapter({
      trusted: true,
      installedPaths: { "/Applications/ChatGPT.app": true },
      desktopByBundle: {
        [CODEX_BUNDLE_ID]: { status: "ok", running: true, pid: 86011, hasComposer: true, isBlankDraft: false },
      },
    });
    platformAdapter.openUrl = async (url) => { openUrls.push(url); return { status: "ok", url }; };
    platformAdapter.deliverDesktopMessage = async (opts) => {
      deliverCalls.push(opts);
      return { status: "ok", deliveryStatus: "delivered", verifiedInConversation: true, selectedModel: { model: "GPT-6.2-Sol", effort: "high" } };
    };

    const threadId = "01a21e88-a9d3-7043-9c8e-3fe140bda814";
    const codex = createCodexAdapter({
      platformAdapter,
      queryMetadataFn: async (method) => {
        if (method === "model/list") {
          return {
            status: "ok",
            result: {
              data: [
                {
                  model: "gpt-6.2-sol",
                  displayName: "GPT-6.2-Sol",
                  hidden: false,
                  isDefault: true,
                  defaultReasoningEffort: "low",
                  supportedReasoningEfforts: [{ reasoningEffort: "low" }, { reasoningEffort: "medium" }, { reasoningEffort: "high" }],
                },
              ],
            },
          };
        }
        return { status: "ok", result: {} };
      },
      readThreadInfoFn: async (id) => ({
        id,
        name: "确认连通性测试",
        title: "确认连通性测试",
        cwd: "/Users/cjy/projects/character-os",
        originator: "Codex Desktop",
        isDesktop: true,
        model: "gpt-6-luna",
        effort: "low",
      }),
      queryThreadsFn: async () => ({
        status: "ok",
        threads: [
          { id: threadId, title: "确认连通性测试", kind: "desktop" },
          { id: "01a21e88-a9d3-7043-9c8e-000000000002", title: "确认连通性测试", kind: "desktop" },
        ],
      }),
      readTurnsFn: async () => [{ turnId: "t1", prompt: "请仅回复收到，不执行任何任务。", answer: "收到" }],
      queryProjectsFn: async () => [],
      readLocalProjectsFn: () => [],
    });

    const res = await codex.deliverMessage({
      session: {
        kind: "desktop",
        rawSessionId: threadId,
        source: "app-server",
        inSidebar: false,
        isCurrentVisible: false,
        title: "确认连通性测试",
        projectName: "character-os",
      },
      message: "Ping",
      allowForeground: true,
      selection: { model: "gpt-6.2-sol", effort: "high" },
    });

    assert.equal(res.status, "ok");
    assert.deepEqual(openUrls, []);
    assert.equal(deliverCalls.length, 1);
    assert.equal(deliverCalls[0].targetId, threadId);
    assert.equal(deliverCalls[0].allowTitleMatch, true);
    assert.equal(deliverCalls[0].expectedSnippet, "请仅回复收到，不执行任何任务。");
    assert.deepEqual(deliverCalls[0].knownModels, ["GPT-6.2-Sol"]);
    assert.deepEqual(deliverCalls[0].selection, { model: "GPT-6.2-Sol", effort: "high", efforts: ["low", "medium", "high"] });
  });

  it("uses background codex queue directly when thread's verified model and effort already match requested selection", async () => {
    const queueCalls = [];
    const deliverCalls = [];
    const platformAdapter = makeStubPlatformAdapter({
      trusted: true,
      installedPaths: { "/Applications/ChatGPT.app": true },
    });
    platformAdapter.deliverDesktopMessage = async (opts) => { deliverCalls.push(opts); return { status: "ok" }; };
    platformAdapter.openUrl = async () => assert.fail("queue delivery must not use LaunchServices");

    const threadId = "01a21e88-a9d3-7043-9c8e-3fe140bda814";
    const codex = createCodexAdapter({
      platformAdapter,
      findQueueBinary: () => "codex",
      sharedDaemonAvailable: () => false,
      queryMetadataFn: async () => ({
        status: "ok",
        result: {
          data: [{
            model: "gpt-6.2-sol",
            displayName: "GPT-6.2-Sol",
            hidden: false,
            supportedReasoningEfforts: [{ reasoningEffort: "low" }, { reasoningEffort: "high" }],
          }],
        },
      }),
      readThreadInfoFn: async (id) => ({
        id,
        name: "已匹配模型对话",
        title: "已匹配模型对话",
        originator: "Codex Desktop",
        isDesktop: true,
        model: "gpt-6.2-sol",
        effort: "high",
      }),
      executeFile: async (bin, args) => { queueCalls.push({ bin, args }); return { stdout: "", stderr: "" }; },
      queryProjectsFn: async () => [],
      readLocalProjectsFn: () => [],
    });

    const res = await codex.deliverMessage({
      session: {
        kind: "desktop",
        rawSessionId: threadId,
        source: "app-server",
        isCurrentVisible: false,
        title: "已匹配模型对话",
      },
      message: "Run background check",
      wakeCodex: true,
      selection: { model: "gpt-6.2-sol", effort: "high" },
    });

    assert.equal(res.status, "ok");
    assert.equal(res.deliveryMode, "background");
    assert.equal(res.transport, "codex-queue");
    assert.equal(res.wake, "manual_wake_required");
    assert.equal(queueCalls.length, 1);
    assert.equal(deliverCalls.length, 0);
  });

  it("requests native resume once and retains unconfirmed or cold queue state", async () => {
    const calls = [];
    const platformAdapter = makeStubPlatformAdapter();
    platformAdapter.openUrl = async () => assert.fail("background resume must not open a URL");
    platformAdapter.deliverDesktopMessage = async () => assert.fail("background resume must not open a desktop composer");
    let fail = false;
    const adapter = createCodexAdapter({
      platformAdapter,
      findQueueBinary: () => "codex",
      sharedDaemonAvailable: () => true,
      readThreadInfoFn: async id => ({ id, isDesktop: true, cwd: "/isolated" }),
      executeFile: async (_bin, args) => {
        calls.push(args);
        if (fail) throw new Error("timeout after request");
        return { stderr: "Warning: failed to resume" };
      },
    });
    const session = { kind: "desktop", rawSessionId: "01a21e88-a9d3-7043-9c8e-3fe140bda814", cwd: "/isolated",
      source: "app-server", desktopTitle: "Isolated test" };
    const request = { session, message: "Build isolated artifact", wakeCodex: true };
    const queued = await adapter.deliverMessage(request);
    assert.equal(queued.wake, "manual_wake_required");
    assert.deepEqual(calls, [["queue", `--thread=${session.rawSessionId}`, "--message=Build isolated artifact", "--resume"]]);
    fail = true;
    assert.equal((await adapter.deliverMessage(request)).deliveryStatus, "queue_unconfirmed");
    assert.equal(calls.length, 2);
    const moved = { ...session, cwd: "/another-project" };
    assert.equal(await adapter.willRequireForeground({ session: moved }), true);
    assert.equal((await adapter.deliverMessage({ ...request, session: moved })).deliveryStatus, "foreground_required");
    assert.equal(calls.length, 2);
  });

  it("verifies a Codex manual link against the task project before opening exactly one existing conversation", async () => {
    const calls = [];
    const platformAdapter = makeStubPlatformAdapter();
    platformAdapter.openUrl = async url => { calls.push(url); return { status: "ok" }; };
    const rawSessionId = "01a21e88-a9d3-7043-9c8e-3fe140bda814";
    const adapter = createCodexAdapter({ platformAdapter, readThreadInfoFn: async () => ({ isDesktop: true, cwd: "/approved-project" }) });
    assert.equal((await adapter.focusExactSession({ rawSessionId, cwd: "/other-project" })).status, "error");
    assert.equal(calls.length, 0);
    assert.deepEqual(await adapter.focusExactSession({ rawSessionId, cwd: "/approved-project" }), { status: "ok", verified: false });
    assert.deepEqual(calls, [`codex://threads/${rawSessionId}`]);
  });

  it("runs only an approved project review in the exact Antigravity CLI workspace", async () => {
    const id = "01a21e88-a9d3-7043-9c8e-3fe140bda814";
    const model = "gemini-4-neon-high";
    const cwd = "/isolated";
    const calls = [];
    const adapter = createAntigravityAdapter({
      platformAdapter: makeStubPlatformAdapter(), findCliBinary: () => __filename,
      readCliSessions: project => project === cwd ? [{ id, idle: true, cwd }] : [],
      readCliTurns: async () => [{ model }],
      runCli: async (_binary, args, options) => {
        calls.push({ args, cwd: options.cwd });
        return { stdout: JSON.stringify({ status: "SUCCESS", conversation_id: id, response: "review" }) };
      },
    });
    const session = { kind: "cli", rawSessionId: id, cwd, source: "antigravity-cli-index", projectReviewOnly: true };
    const send = { session, selection: { model }, projectCwd: cwd, message: "Review project files" };
    assert.equal((await adapter.deliverMessage(send)).deliveryStatus, "foreground_required");
    assert.equal((await adapter.deliverMessage({ ...send, projectReview: true, projectCwd: "/other" })).deliveryStatus, "foreground_required");
    assert.equal((await adapter.deliverMessage({ ...send, projectReview: true, selection: { model: "unapproved" } })).deliveryStatus, "foreground_required");
    assert.equal(calls.length, 0);
    const result = await adapter.deliverMessage({ ...send, projectReview: true });
    assert.equal(result.transport, "antigravity-cli-review");
    assert.deepEqual(calls[0].args.slice(0, 7), ["--conversation", id, "--model", model, "--mode", "plan", "--sandbox"]);
    assert.equal(calls[0].cwd, cwd);
  });

  it("keeps Antigravity listModels 100% background-only during Prepare, caches real observed models on Execute, and refuses unavailable models", async () => {
    const fs = require("node:fs");
    const os = require("node:os");
    const path = require("node:path");
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-model-cache-"));
    const cachePath = path.join(tmpDir, "antigravity-model-cache.json");
    try {
      let inspectMenuCalls = 0;
      const platformAdapter = makeStubPlatformAdapter({
        trusted: true,
        installedPaths: { "/Applications/Antigravity.app": true },
        desktopByBundle: {
          [ANTIGRAVITY_BUNDLE_ID]: {
            status: "ok",
            running: true,
            pid: 37274,
            isBlankDraft: false,
            hasComposer: true,
            activeConversationTitle: "Character-OS Connectivity Test And Model Check",
            activeProjectName: "character-os",
            activeSessionId: "24bb7202-05f9-413f-adb8-7c57a4d0af5a",
            currentModel: { model: "Gemini 4 Neon", effort: "xhigh" },
            sidebarProjects: ["character-os"],
            sidebarSessions: [
              { title: "Character-OS Connectivity Test And Model Check", id: "24bb7202-05f9-413f-adb8-7c57a4d0af5a", projectName: "character-os" },
            ],
          },
        },
      });
      platformAdapter.inspectModels = async () => {
        inspectMenuCalls += 1;
        return { status: "ok", choices: [] };
      };
      platformAdapter.deliverDesktopMessage = async () => ({
        status: "ok",
        deliveryStatus: "delivered",
        deliveryMode: "brief_foreground_restored",
        foregroundSwitchCount: 1,
        focusRestored: true,
        verifiedInConversation: true,
        selectedModel: { model: "Gemini 4 Neon", effort: "high" },
        observedModels: [
          { model: "Gemini 4 Neon", effort: "", available: true, efforts: ["low", "medium", "high", "xhigh"] },
          { model: "Claude Sonnet 5.5", effort: "thinking", available: true, efforts: ["thinking"] },
          { model: "Legacy Locked Model", effort: "", available: false, efforts: [] },
        ],
      });

      const agy = createAntigravityAdapter({
        platformAdapter,
        modelCachePath: cachePath,
        readLocalConversationsFn: () => [],
      });
      const registry = createAgentRegistry({ platformAdapter, adapters: [agy], getExecutionMode: () => ASSIST });

      // 1. Cold Prepare: strictly background-only, NEVER calls inspectModels/activates Antigravity!
      const cold = await agy.listModels({
        key: "antigravity:24bb7202-05f9-413f-adb8-7c57a4d0af5a",
        axSessionId: "24bb7202-05f9-413f-adb8-7c57a4d0af5a",
        isCurrentVisible: true,
        isBlankDraft: false,
      });
      assert.equal(cold.status, "ok");
      assert.equal(inspectMenuCalls, 0, "Prepare MUST NOT call inspectModels or activate Antigravity");
      assert.equal(cold.willActivateDuringPrepare, false);
      assert.equal(cold.catalogSource, "pending-execution-verification");
      assert.equal(cold.requiresExecutionVerification, true);
      assert.deepEqual(cold.current, { model: "Gemini 4 Neon", effort: "xhigh" });

      // 2. Prepare with explicit model while cold -> pending-execution-verification, willSwitchForeground=true
      const prep = await registry.prepareDelegation({
        client: "antigravity",
        sessionKey: "antigravity:24bb7202-05f9-413f-adb8-7c57a4d0af5a",
        model: "Gemini 4 Neon",
        effort: "high",
        message: "Check",
      });
      assert.ok(prep.confirm);
      assert.equal(prep.confirm.modelVerification, "pending-execution-verification");
      assert.equal(prep.confirm.willSwitchForeground, true);
      assert.equal(inspectMenuCalls, 0);

      // 3. Execute populates real-observation cache (filtering unavailable models cleanly)
      const stages = [];
      const delivered = await registry.delegateMessage({
        client: "antigravity",
        sessionKey: "antigravity:24bb7202-05f9-413f-adb8-7c57a4d0af5a",
        selection: { model: "Gemini 4 Neon", effort: "high" },
        foregroundGrant: prep.confirm.foregroundGrant,
        message: "Check",
        onStage: (s) => stages.push(s.stage),
      });
      assert.equal(delivered.status, "ok");
      assert.equal(delivered.foregroundSwitchCount, 1);
      assert.ok(stages.includes("locating") && stages.includes("switching_model"));

      // 4. Subsequent background listModels returns real cached available & unavailable models separately
      const warm = await agy.listModels({
        key: "antigravity:24bb7202-05f9-413f-adb8-7c57a4d0af5a",
        axSessionId: "24bb7202-05f9-413f-adb8-7c57a4d0af5a",
        isCurrentVisible: true,
        isBlankDraft: false,
      });
      assert.equal(inspectMenuCalls, 0);
      assert.equal(warm.catalogSource, "cached-live-observation");
      assert.equal(warm.models.length, 2);
      assert.deepEqual(warm.models[0].efforts, ["low", "medium", "high", "xhigh"]);
      assert.equal(warm.models[0].quotaGroup, "antigravity-gemini");
      assert.equal(warm.models[1].quotaGroup, "antigravity-claude-gpt");
      assert.equal(warm.unavailableModels.length, 1);
      assert.equal(warm.unavailableModels[0].name, "Legacy Locked Model");

      // 5. Requesting an observed unavailable model fails cleanly BEFORE confirmation!
      const refused = await registry.prepareDelegation({
        client: "antigravity",
        sessionKey: "antigravity:24bb7202-05f9-413f-adb8-7c57a4d0af5a",
        model: "Legacy Locked Model",
        message: "Should refuse",
      });
      assert.equal(refused.status, "error");
      assert.equal(refused.deliveryStatus, "model_unavailable");
      assert.equal(refused.availableModels.length, 2);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("defers new-session draft creation until post-confirmation and serializes concurrent GUI transactions", async () => {
    const activeDeliveries = [];
    let maxConcurrent = 0;
    const deliverCalls = [];
    const platformAdapter = makeStubPlatformAdapter({
      trusted: true,
      installedPaths: {
        "/Applications/ChatGPT.app": true,
        "/Applications/Antigravity.app": true,
      },
      desktopByBundle: {
        [CODEX_BUNDLE_ID]: {
          status: "ok",
          running: true,
          pid: 86011,
          isBlankDraft: false,
          hasComposer: true,
          sidebarProjects: ["character-os"],
          sidebarSessions: [],
        },
        [ANTIGRAVITY_BUNDLE_ID]: {
          status: "ok",
          running: true,
          pid: 37274,
          isBlankDraft: false,
          hasComposer: true,
          sidebarProjects: ["character-os"],
          sidebarSessions: [],
        },
      },
    });
    platformAdapter.deliverDesktopMessage = async (opts) => {
      deliverCalls.push(opts);
      activeDeliveries.push(opts.clientType);
      maxConcurrent = Math.max(maxConcurrent, activeDeliveries.length);
      await new Promise((r) => setTimeout(r, 25));
      activeDeliveries.pop();
      return {
        status: "ok",
        deliveryStatus: "delivered",
        deliveryMode: "brief_foreground_restored",
        foregroundSwitchCount: 1,
        focusRestored: true,
        verifiedInConversation: true,
      };
    };

    const codex = createCodexAdapter({
      platformAdapter,
      queryMetadataFn: async () => ({
        status: "ok",
        result: {
          data: [{
            model: "gpt-6.2-sol",
            displayName: "GPT-6.2-Sol",
            hidden: false,
            supportedReasoningEfforts: [{ reasoningEffort: "low" }, { reasoningEffort: "high" }],
          }],
        },
      }),
      queryThreadsFn: async () => ({ status: "ok", threads: [] }),
      queryProjectsFn: async () => [],
      readLocalProjectsFn: () => [{ id: "p1", name: "character-os", cwd: "/Users/cjy/projects/character-os" }],
    });
    const agy = createAntigravityAdapter({ platformAdapter, readLocalConversationsFn: () => [] });
    const registry = createAgentRegistry({ platformAdapter, adapters: [codex, agy], getExecutionMode: () => ASSIST });

    // Prepare new Codex session & new Antigravity session — ZERO deliverDesktopMessage calls!
    const codexPrep = await registry.prepareDelegation({
      client: "codex",
      project: "character-os",
      createNewSession: true,
      model: "gpt-6.2-sol",
      effort: "high",
      message: "New Codex task",
    });
    assert.ok(codexPrep.confirm);
    assert.equal(codexPrep.confirm.isNewSession, true);
    assert.equal(codexPrep.confirm.willSwitchForeground, true);
    assert.equal(codexPrep.confirm.modelVerification, "catalog-verified");
    assert.equal(codexPrep.confirm.sessionKey, "codex:new-session:character-os");

    // Unsupported Codex model is rejected BEFORE confirmation
    const badModel = await registry.prepareDelegation({
      client: "codex",
      project: "character-os",
      createNewSession: true,
      model: "gpt-99-nonexistent",
      message: "Should fail",
    });
    assert.equal(badModel.status, "error");
    assert.equal(badModel.deliveryStatus, "model_unavailable");

    const agyPrep = await registry.prepareDelegation({
      client: "antigravity",
      project: "character-os",
      createNewSession: true,
      model: "Gemini 4 Neon",
      effort: "high",
      message: "New Antigravity task",
    });
    assert.ok(agyPrep.confirm);
    assert.equal(agyPrep.confirm.isNewSession, true);
    assert.equal(deliverCalls.length, 0, "Prepare must NEVER activate or create drafts before Confirm");

    // Dispatch both concurrently — shared GUI mutex must serialize them cleanly (maxConcurrent === 1)
    const [r1, r2] = await Promise.all([
      registry.delegateMessage({
        client: "codex",
        sessionKey: codexPrep.confirm.sessionKey,
        project: codexPrep.confirm.project,
        cwd: codexPrep.confirm.cwd,
        foregroundGrant: codexPrep.confirm.foregroundGrant,
        createNewSession: true,
        selection: { model: "gpt-6.2-sol", effort: "high" },
        message: "New Codex task",
      }),
      registry.delegateMessage({
        client: "antigravity",
        sessionKey: agyPrep.confirm.sessionKey,
        project: agyPrep.confirm.project,
        cwd: agyPrep.confirm.cwd,
        foregroundGrant: agyPrep.confirm.foregroundGrant,
        createNewSession: true,
        selection: { model: "Gemini 4 Neon", effort: "high" },
        message: "New Antigravity task",
      }),
    ]);

    assert.equal(r1.status, "ok");
    assert.equal(r1.isNewSession, true);
    assert.equal(r1.foregroundSwitchCount, 1);
    assert.equal(r2.status, "ok");
    assert.equal(r2.isNewSession, true);
    assert.equal(r2.foregroundSwitchCount, 1);
    assert.equal(maxConcurrent, 1, "GUI transactions across clients MUST be strictly serialized");
    assert.equal(deliverCalls[0].createNewSession, true);
    assert.equal(deliverCalls[1].createNewSession, true);
  });

  it("forwards restoreApp to desktop delivery and surfaces brief_foreground_restored metadata honestly", async () => {
    const deliverCalls = [];
    const platformAdapter = makeStubPlatformAdapter({
      trusted: true,
      installedPaths: { "/Applications/Antigravity.app": true },
      desktopByBundle: {
        [ANTIGRAVITY_BUNDLE_ID]: {
          status: "ok",
          running: true,
          pid: 37274,
          isBlankDraft: false,
          hasComposer: true,
          activeConversationTitle: "Test Conv",
          activeProjectName: "character-os",
          activeSessionId: "11111111-1111-4111-8111-111111111111",
          sidebarProjects: ["character-os"],
          sidebarSessions: [{ title: "Test Conv", id: "11111111-1111-4111-8111-111111111111", projectName: "character-os" }],
        },
      },
    });
    platformAdapter.deliverDesktopMessage = async (opts) => {
      deliverCalls.push(opts);
      return {
        status: "ok",
        deliveryStatus: "delivered",
        deliveryMode: "brief_foreground_restored",
        focusRestored: true,
        restoredAppBundleId: "com.google.Chrome",
        foregroundDurationMs: 820,
        verifiedInConversation: true,
        composerCleared: true,
      };
    };

    const agy = createAntigravityAdapter({ platformAdapter, readLocalConversationsFn: () => [] });
    const registry = createAgentRegistry({
      platformAdapter,
      adapters: [agy],
      getExecutionMode: () => ASSIST,
      getRestoreApp: () => ({ pid: 9999, bundleId: "com.google.Chrome" }),
    });

    await registry.refresh({ force: true });
    const res = await registry.delegateMessage({
      client: "antigravity",
      sessionKey: "antigravity:11111111-1111-4111-8111-111111111111",
      foregroundGrant: "assist",
      message: "Ping",
    });

    assert.equal(res.status, "ok");
    assert.equal(deliverCalls.length, 1);
    assert.deepEqual(deliverCalls[0].restoreApp, { pid: 9999, bundleId: "com.google.Chrome" });
    assert.equal(res.deliveryMode, "brief_foreground_restored");
    assert.equal(res.focusRestored, true);
    assert.equal(res.restoredAppBundleId, "com.google.Chrome");
    assert.equal(res.foregroundDurationMs, 820);
    assert.match(res.note, /previous application was restored/i);
    assert.equal(res.foregroundSwitchCount, null);
  });
});

it("separates TCC authorization from transient trust, Worker failures, and inaccessible targets", async () => {
  let now = 0;
  let probe = true;
  let observed = { status: "ok", trusted: true, running: true };
  const adapter = createPlatformAdapter({
    platform: "darwin",
    systemPreferences: { isTrustedAccessibilityClient() {
      if (probe === null) throw new Error("not ready");
      return probe;
    } },
    runWorkerFn: async () => observed,
    now: () => now,
  });
  const target = { bundleId: CODEX_BUNDLE_ID, clientType: "codex" };
  assert.equal(adapter.getAccessibilityStatus().status, "authorized");
  assert.equal((await adapter.inspectDesktopApp(target)).accessStatus, "available");
  probe = false;
  now += 1500;
  assert.equal(adapter.getAccessibilityStatus().status, "unknown");
  now += 1500;
  assert.equal(adapter.getAccessibilityStatus().status, "unknown");
  assert.equal(adapter.getAccessibilityStatus().disagreement, true);
  observed = { status: "error", workerStatus: "timeout" };
  assert.equal((await adapter.inspectDesktopApp(target)).accessStatus, "unknown");
  assert.equal(adapter.getAccessibilityStatus().status, "unknown");
  now += 10_000;
  assert.equal(adapter.getAccessibilityStatus().status, "denied");
  probe = null;
  assert.equal(adapter.getAccessibilityStatus({ refresh: true }).status, "unknown");
  observed = { status: "error", workerStatus: "unavailable" };
  assert.equal((await adapter.inspectDesktopApp(target)).accessStatus, "worker_unavailable");
  probe = true;
  adapter.invalidateAccessibilityStatus();
  observed = { status: "ok", trusted: true, running: true, targetUnavailable: true };
  assert.equal((await adapter.inspectDesktopApp(target)).accessStatus, "target_unavailable");
  assert.equal(adapter.getAccessibilityStatus().status, "authorized");
});
