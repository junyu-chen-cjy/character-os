"use strict";

const assert = require("node:assert/strict");
const { execFile } = require("node:child_process");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { promisify } = require("node:util");

const { SCOPES } = require("../src/core-api-access");
const { SCOPE_META, ORDERED_SCOPES, describeScope } = require("../mobile/scopes");
const {
  quotaWindowLevel,
  adaptQuotaPools,
  adaptAgents,
  computeDispatchSummary,
  adaptProjects,
  adaptTelemetry,
  adaptWorkspaceViewModel,
} = require("../mobile/workspace-adapter");

const execFileAsync = promisify(execFile);

test("quota adapter preserves all four canonical pools and strict remainingPercent without double inversion", () => {
  const now = Date.parse("2026-12-12T12:00:00Z");
  const quotaResp = {
    status: "ok",
    services: [
      {
        id: "codex",
        name: "Codex Agent",
        status: "ok",
        shortWindow: {
          status: "ok",
          remainingPercent: 100,
          usedPercent: 0,
          windowMinutes: 300,
          resetAt: "2026-12-12T15:00:00Z",
          lastSeenAt: "2026-12-12T11:58:00Z",
        },
        weeklyWindow: {
          status: "ok",
          remainingPercent: 0,
          usedPercent: 100,
          windowMinutes: 10080,
          resetAt: "2026-12-15T12:00:00Z",
          lastSeenAt: "2026-12-12T11:58:00Z",
        },
      },
      {
        id: "gemini-chat",
        name: "Gemini Chat",
        status: "ok",
        shortWindow: {
          status: "disabled",
          windowMinutes: 300,
        },
        weeklyWindow: {
          status: "ok",
          remainingPercent: 72,
          usedPercent: 28,
          windowMinutes: 1440,
          resetAt: "2026-12-12T18:00:00Z",
          lastSeenAt: "2026-12-12T11:55:00Z",
        },
      },
      {
        id: "antigravity-gemini",
        name: "Antigravity · Gemini",
        status: "stale",
        shortWindow: {
          status: "stale",
          remainingPercent: 38,
          usedPercent: 62,
          windowMinutes: 300,
          resetAt: "2026-12-12T14:00:00Z",
          lastSeenAt: "2026-12-12T10:30:00Z",
        },
        weeklyWindow: {
          status: "expired",
          remainingPercent: 57,
          usedPercent: 43,
          windowMinutes: 10080,
          resetAt: "2026-12-12T11:00:00Z",
          lastSeenAt: "2026-12-12T10:30:00Z",
        },
      },
      {
        id: "antigravity-claude-gpt",
        name: "Antigravity · Claude / GPT",
        status: "unknown",
        shortWindow: null,
        weeklyWindow: null,
      },
    ],
  };

  const pools = adaptQuotaPools({ quotaResp, intelSummary: null, now });
  assert.deepEqual(pools.map(p => p.id), [
    "codex",
    "gemini-chat",
    "antigravity-gemini",
    "antigravity-claude-gpt",
  ]);

  // Codex: 100% stays 100% (full), 0% stays 0% (empty); pool worst level is "empty"
  const codex = pools[0];
  assert.equal(codex.windows.length, 2);
  assert.equal(codex.windows[0].remaining, 100);
  assert.equal(quotaWindowLevel(codex.windows[0]), "ok");
  assert.equal(codex.windows[1].remaining, 0);
  assert.equal(quotaWindowLevel(codex.windows[1]), "empty");
  assert.equal(codex.level, "empty");

  // Gemini Chat: disabled short window is NOT fabricated; only real 24h window is shown
  const gchat = pools[1];
  assert.equal(gchat.windows.length, 1);
  assert.equal(gchat.windows[0].shortLabel, "24h");
  assert.equal(gchat.windows[0].remaining, 72);

  // Antigravity Gemini: backend stale and expired semantics respected
  const agGem = pools[2];
  assert.equal(quotaWindowLevel(agGem.windows[0]), "stale");
  assert.equal(quotaWindowLevel(agGem.windows[1]), "expired");
  assert.equal(agGem.windows[1].resetsInMin, null);

  // Antigravity Claude/GPT: unknown pool renders 1 unknown placeholder, not 2 fabricated windows
  const agCg = pools[3];
  assert.equal(agCg.windows.length, 1);
  assert.equal(agCg.windows[0].remaining, null);
  assert.equal(quotaWindowLevel(agCg.windows[0]), "unknown");
  assert.equal(agCg.level, "unknown");
});

test("agents adapter distinguishes online vs working vs idle vs unknown and scales beyond two agents", () => {
  const now = Date.parse("2026-12-12T12:00:00Z");
  const quotaPools = adaptQuotaPools({
    quotaResp: {
      services: [
        { id: "codex", status: "ok", shortWindow: { status: "ok", remainingPercent: 88, windowMinutes: 300, resetAt: "2026-12-12T15:00:00Z" } },
        { id: "antigravity-gemini", status: "ok", shortWindow: { status: "ok", remainingPercent: 95, windowMinutes: 300, resetAt: "2026-12-12T15:00:00Z" } },
        { id: "antigravity-claude-gpt", status: "ok", shortWindow: { status: "ok", remainingPercent: 42, windowMinutes: 300, resetAt: "2026-12-12T15:00:00Z" } },
      ],
    },
    now,
  });

  const agents = adaptAgents({
    agentsResp: {
      clients: [
        // Online process with NO observed session -> must be "unknown", NEVER "working" or "idle"
        { id: "antigravity", name: "Antigravity", running: true, status: "online", workStatus: "unknown", controls: ["confirmed_send"] },
        // Online process with verified idle desktop session -> "idle"
        { id: "codex", name: "Codex", running: true, status: "online", workStatus: "unknown", controls: ["confirmed_send"] },
        // Third dynamic agent (MAS extensibility) with active working hook session -> "working"
        { id: "researcher", name: "Research Worker", running: true, status: "online", workStatus: "running", controls: [] },
      ],
    },
    sessionsResp: {
      items: [
        {
          id: "codex:1",
          clientId: "codex",
          title: "Relay hardening",
          projectName: "character-os",
          status: "idle",
          canDelegate: true,
          currentModel: { model: "gpt-6.2-sol", effort: "high" },
          updatedAt: "2026-12-12T11:55:00Z",
        },
      ],
    },
    tasksResp: { items: [] },
    quotaPools,
    now,
  });

  assert.equal(agents.length, 3);
  assert.equal(agents[0].state, "unknown");
  assert.equal(agents[0].model, "模型未知");
  assert.equal(agents[0].hasVerifiedModel, false);
  // Unknown model on Antigravity must not falsely mark either pool as active current model
  assert.equal(agents[0].pools.some(p => p.active), false);

  assert.equal(agents[1].state, "idle");
  assert.equal(agents[1].model, "gpt-6.2-sol");
  assert.equal(agents[1].effort, "high");
  assert.equal(agents[1].delegatableCount, 1);

  assert.equal(agents[2].state, "working");
  assert.equal(agents[2].glyph, "RW");
});

test("dispatch summary avoids naive max-percent recommendations and projects only show real scheduled quotaWait", () => {
  const now = Date.parse("2026-12-12T12:00:00Z");
  const vm = adaptWorkspaceViewModel({
    connection: { phase: "online", lastSeen: now - 5000 },
    lastDataAt: now - 3000,
    raw: {
      quota: {
        services: [
          { id: "codex", status: "ok", shortWindow: { status: "ok", remainingPercent: 45, windowMinutes: 300, resetAt: "2026-12-12T14:00:00Z" } },
          { id: "gemini-chat", status: "ok", weeklyWindow: { status: "ok", remainingPercent: 99, windowMinutes: 1440, resetAt: "2026-12-12T20:00:00Z" } },
          { id: "antigravity-gemini", status: "ok", shortWindow: { status: "ok", remainingPercent: 90, windowMinutes: 300, resetAt: "2026-12-12T15:00:00Z" } },
          { id: "antigravity-claude-gpt", status: "ok", shortWindow: { status: "ok", remainingPercent: 80, windowMinutes: 300, resetAt: "2026-12-12T15:00:00Z" } },
        ],
      },
      agents: {
        clients: [
          { id: "codex", name: "Codex", running: true, status: "online", workStatus: "unknown", controls: ["confirmed_send"] },
          { id: "antigravity", name: "Antigravity", running: false, status: "offline", workStatus: "unknown", controls: [] },
        ],
      },
      sessions: {
        items: [
          { id: "s1", clientId: "codex", title: "Main", status: "idle", canDelegate: true, updatedAt: "2026-12-12T11:59:00Z" },
        ],
      },
      projects: {
        items: [
          { id: "goal:1", title: "Scheduled wait", stage: "waiting", terminal: false, client: "codex" },
          { id: "goal:2", title: "Unscheduled wait", stage: "waiting", terminal: false, client: "codex" },
        ],
      },
      tasks: { items: [] },
      usageToday: {
        coverage: { state: "records_present" },
        tokens: { total: 2480000 },
        cacheHitRate: 0.914,
        apiEquivalent: { usd: null, pricedSubtotalUSD: 18.25, pricedRecords: 40, unpricedRecords: 5 },
      },
      genToday: {
        completed: { items: [{ agent: "codex", source: "codex-item-timing", metric: "model", count: 4, averageTokPerSecond: 76.4 }] },
      },
      genRequestsToday: {
        items: [
          { source: "codex-item-timing", metric: "model", tokPerSecond: 72 },
          { source: "antigravity-native-timing", metric: "decode", tokPerSecond: 140 },
        ],
      },
    },
    projectDetailsMap: {
      "goal:1": { id: "goal:1", title: "Scheduled wait", stage: "waiting", terminal: false, quotaWait: { pool: "codex", resetAt: "2026-12-12T14:00:00Z" } },
      "goal:2": { id: "goal:2", title: "Unscheduled wait", stage: "waiting", terminal: false, quotaWait: null },
    },
    now,
  });

  // Offline Antigravity and non-agent Gemini Chat (99%) are excluded; summary stays objective without claiming "best executor"
  assert.ok(vm.dispatch.text.includes("Codex"));
  assert.ok(!vm.dispatch.text.includes("Gemini Chat"));
  assert.ok(!vm.dispatch.text.includes("Antigravity"));
  assert.ok(!/最佳/.test(vm.dispatch.text));

  // Project 1 has real quotaWait.resetAt -> shows resumeInMin (120m); Project 2 has no quotaWait -> resumeInMin is null
  assert.equal(vm.projects.active[0].resumeInMin, 120);
  assert.equal(vm.projects.active[1].resumeInMin, null);

  // Telemetry: 0.914 ratio -> 91%, pricedSubtotalUSD with unpriced disclosure, incompatible speed samples NOT mixed into sparkline
  assert.equal(vm.telemetry.cacheHitPct, 91);
  assert.equal(vm.telemetry.apiUSD, 18.25);
  assert.match(vm.telemetry.apiSub, /未计价/);
  assert.equal(vm.telemetry.speed, 76);
  assert.equal(vm.telemetry.speedSeries, null);
});

test("every Core API scope has localized Chinese title and description without exposing raw IDs as display titles", () => {
  assert.deepEqual([...ORDERED_SCOPES].sort(), [...SCOPES].sort());
  for (const scope of SCOPES) {
    const info = describeScope(scope);
    assert.ok(info.name && info.name !== scope, `Scope ${scope} should have localized name`);
    assert.ok(info.short && info.short !== scope, `Scope ${scope} should have compact localized name`);
    assert.ok(info.description && info.description.length >= 10, `Scope ${scope} should have clear description`);
    assert.ok(Object.hasOwn(SCOPE_META, scope));
  }
});

test("production mobile build excludes prototype mock data, caches all 6 hashed shell assets, and emits no inline style attributes", async t => {
  const out = await fs.mkdtemp(path.join(os.tmpdir(), "character-mobile-v2-build-"));
  t.after(() => fs.rm(out, { recursive: true, force: true }));

  await execFileAsync(process.execPath, [path.resolve(__dirname, "../scripts/build-character-mobile.js"), out]);
  const files = await fs.readdir(out);
  const jsFile = files.find(f => /^app-[0-9a-f]{16}\.js$/.test(f));
  const cssFile = files.find(f => /^style-[0-9a-f]{16}\.css$/.test(f));
  assert.ok(jsFile, "expected hashed JS bundle");
  assert.ok(cssFile, "expected hashed CSS bundle");

  const [html, sw, js, css] = await Promise.all([
    fs.readFile(path.join(out, "index.html"), "utf8"),
    fs.readFile(path.join(out, "sw.js"), "utf8"),
    fs.readFile(path.join(out, jsFile), "utf8"),
    fs.readFile(path.join(out, cssFile), "utf8"),
  ]);

  assert.ok(!/\bstyle\s*=/.test(html), "index.html must not contain inline style attributes under CSP style-src 'self'");
  assert.ok(!js.includes("mock-data"), "production bundle must never import mock-data.js");
  assert.ok(!js.includes("Relay hardening"), "production bundle must not embed prototype mock fixtures");
  assert.ok(sw.includes("skipWaiting()"), "service worker should skipWaiting after atomic shell precache");
  assert.ok(sw.includes(`"/${jsFile}"`) && sw.includes(`"/${cssFile}"`), "service worker must cache hashed JS and CSS");
  assert.ok(css.includes("--col-pct") && css.includes("--bar-fill"), "bundled CSS must include v2 design tokens");
});
