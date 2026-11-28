"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");

const {
  parseCodexAppServerRateLimits,
  queryCodexAppServerRateLimits,
} = require("../src/codex-app-server-quota");
const { createCliQuotaRefresh, classifyCliError } = require("../src/antigravity-cli-quota");
const {
  QUOTA_REFRESH_POLICY,
  createQuotaRefreshManager,
} = require("../src/quota-refresh-manager");
const { handleBrowserQuota, ORIGIN } = require("../src/quota-browser-route");

describe("Codex active app-server quota query", () => {
  it("parses official account/rateLimits/read primary (5h) and secondary (7d) windows", () => {
    const now = 1795803000000;
    const parsed = parseCodexAppServerRateLimits({
      rateLimits: {
        limitId: "codex",
        primary: { usedPercent: 12, windowDurationMins: 300, resetsAt: 1795821000 },
        secondary: { usedPercent: 36, windowDurationMins: 10080, resetsAt: 1796143315 },
      },
    }, now);
    assert.ok(parsed);
    assert.equal(parsed.codexFiveHour.usedPercent, 12);
    assert.equal(parsed.codexFiveHour.windowMinutes, 300);
    assert.equal(parsed.codexFiveHour.resetAt, 1795821000000);
    assert.equal(parsed.codexWeekly.usedPercent, 36);
    assert.equal(parsed.codexWeekly.windowMinutes, 10080);
    assert.equal(parsed.codexWeekly.resetAt, 1796143315000);
  });

  it("speaks JSON-RPC initialize -> initialized -> account/rateLimits/read and classifies auth errors", async () => {
    const written = [];
    const fakeSpawn = () => {
      const child = new EventEmitter();
      child.stdout = new PassThrough();
      child.stderr = new PassThrough();
      child.stdin = {
        write(str) {
          written.push(str);
          const msg = JSON.parse(str.trim());
          if (msg.id === 1) {
            child.stdout.write(JSON.stringify({ id: 1, result: { codexHome: "/tmp" } }) + "\n");
          } else if (msg.id === 2) {
            child.stdout.write(JSON.stringify({
              id: 2,
              result: {
                rateLimits: {
                  primary: { usedPercent: 0, windowDurationMins: 300, resetsAt: 1795821000 },
                  secondary: { usedPercent: 36, windowDurationMins: 10080, resetsAt: 1796143315 },
                  planType: "plus",
                },
              },
            }) + "\n");
          }
        },
        end() {},
      };
      child.kill = () => { child.killed = true; };
      return child;
    };

    const ok = await queryCodexAppServerRateLimits({
      binaryPath: "/fake/codex",
      spawnFn: fakeSpawn,
      capturedAtFn: () => 1795803000000,
    });
    assert.equal(ok.status, "ok");
    assert.equal(ok.group.codexFiveHour.usedPercent, 0);
    assert.equal(ok.group.codexWeekly.usedPercent, 36);
    assert.equal(written.length, 3);

    const authSpawn = () => {
      const child = new EventEmitter();
      child.stdout = new PassThrough();
      child.stderr = new PassThrough();
      child.stdin = {
        write(str) {
          const msg = JSON.parse(str.trim());
          if (msg.id === 1) child.stdout.write(JSON.stringify({ id: 1, result: {} }) + "\n");
          else if (msg.id === 2) child.stdout.write(JSON.stringify({ id: 2, error: { message: "401 unauthorized login required" } }) + "\n");
        },
        end() {},
      };
      child.kill = () => {};
      return child;
    };
    const authRes = await queryCodexAppServerRateLimits({ binaryPath: "/fake/codex", spawnFn: authSpawn });
    assert.equal(authRes.status, "auth-required");
  });
});

describe("Antigravity CLI & Unified Quota Refresh Manager", () => {
  it("classifies CLI timeout, network, and auth errors and deduplicates concurrent refreshes", async () => {
    assert.equal(classifyCliError({ code: "ETIMEDOUT", killed: true }), "timeout");
    assert.equal(classifyCliError({ stderr: "Error: 401 unauthorized sign in" }), "auth-required");
    assert.equal(classifyCliError({ message: "getaddrinfo ENOTFOUND" }), "network-error");

    let execCount = 0;
    const refresh = createCliQuotaRefresh({
      publish: () => {},
      execute: async () => {
        execCount += 1;
        await new Promise((r) => setTimeout(r, 15));
        return {
          stdout: JSON.stringify({
            status: "SUCCESS",
            command: {
              name: "usage",
              data: {
                groups: [{
                  name: "Gemini Models",
                  buckets: [{ id: "5h", remaining_fraction: 0.9, reset_time: new Date(Date.now() + 3600_000).toISOString() }],
                }],
              },
            },
          }),
        };
      },
    });
    const [a, b] = await Promise.all([refresh({ force: true }), refresh({ force: true })]);
    assert.equal(execCount, 1);
    assert.equal(a.status, "ok");
    assert.equal(b.status, "ok");
  });

  it("handles startup refresh, failure backoff, simulated Mac sleep/wake recovery, and honest manual refreshAll", async () => {
    let clock = 1_795_800_000_000;
    const powerMonitor = new EventEmitter();
    let codexCalls = 0;
    let agyCalls = 0;
    let agyFailNext = true;

    const mgr = createQuotaRefreshManager({
      powerMonitor,
      now: () => clock,
      startupDelayMs: 0,
      wakeSettleMs: 0,
      setIntervalFn: () => ({ unref() {} }),
      clearIntervalFn: () => {},
      sources: {
        codex: {
          kind: "active",
          intervalMs: 5 * 60_000,
          refresh: async () => {
            codexCalls += 1;
            return { status: "ok", capturedAt: clock };
          },
        },
        antigravity: {
          kind: "active",
          intervalMs: 5 * 60_000,
          refresh: async () => {
            agyCalls += 1;
            if (agyFailNext) {
              agyFailNext = false;
              return { status: "network-error", error: "offline" };
            }
            return { status: "ok", capturedAt: clock };
          },
        },
        geminiChat: {
          kind: "passive",
          intervalMs: 10 * 60_000,
        },
      },
    });

    // Startup triggers both active sources
    mgr.start();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(codexCalls, 1);
    assert.equal(agyCalls, 1);
    assert.equal(mgr.getStatusSnapshot().antigravity.state, "error");
    assert.equal(mgr.getStatusSnapshot().antigravity.failureCount, 1);

    // Simulated Mac sleep & wake: clears backoff and immediately refreshes both active sources
    clock += 2 * 60_000;
    powerMonitor.emit("resume");
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(codexCalls, 2);
    assert.equal(agyCalls, 2);
    assert.equal(mgr.getStatusSnapshot().antigravity.state, "ok");
    assert.equal(mgr.getStatusSnapshot().antigravity.failureCount, 0);

    // Manual refreshAll runs active sources and honestly reports Gemini Chat as extension-managed (passive)
    clock += 10_000;
    const manual = await mgr.refreshAll({ reason: "manual" });
    assert.equal(codexCalls, 3);
    assert.equal(agyCalls, 3);
    assert.equal(manual.results.codex.status, "ok");
    assert.equal(manual.results.antigravity.status, "ok");
    assert.equal(manual.results.geminiChat.passive, true);
    assert.equal(manual.results.geminiChat.status, "extension-managed");

    mgr.stop();
  });

  it("applies dynamic active (60s), idle (300s), near-reset (45s), completion, hover-freshness, min-interval, and Gemini browser policy", async () => {
    let clock = 1_795_800_000_000;
    let codexCalls = 0;
    let agyCalls = 0;
    let accountQuota = [];

    const mgr = createQuotaRefreshManager({
      now: () => clock,
      startupDelayMs: 0,
      wakeSettleMs: 0,
      getAccountQuotaSnapshot: () => accountQuota,
      setIntervalFn: () => ({ unref() {} }),
      clearIntervalFn: () => {},
      sources: {
        codex: {
          kind: "active",
          policy: { completionDelayMs: 0 },
          refresh: async () => {
            codexCalls += 1;
            return { status: "ok", capturedAt: clock };
          },
        },
        antigravity: {
          kind: "active",
          policy: { completionDelayMs: 0 },
          refresh: async () => {
            agyCalls += 1;
            return { status: "ok", capturedAt: clock };
          },
        },
        geminiChat: {
          kind: "passive",
        },
      },
    });

    // Policy defaults match dynamic targets
    assert.equal(QUOTA_REFRESH_POLICY.codex.activeMs, 60_000);
    assert.equal(QUOTA_REFRESH_POLICY.codex.idleMs, 300_000);
    assert.equal(QUOTA_REFRESH_POLICY.antigravity.activeMs, 60_000);
    assert.equal(QUOTA_REFRESH_POLICY.antigravity.idleMs, 300_000);
    assert.equal(QUOTA_REFRESH_POLICY.geminiChat.activeMs, 120_000);
    assert.equal(QUOTA_REFRESH_POLICY.geminiChat.idleMs, 600_000);

    // Startup refresh
    mgr.start();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(codexCalls, 1);
    assert.equal(agyCalls, 1);
    assert.equal(mgr.getStatusSnapshot().codex.mode, "idle");

    // Min-interval prevents hammering right after completion (10s < 15s floor)
    clock += 10_000;
    const skipped = await mgr.refreshSource("codex", { force: false });
    assert.equal(skipped.skipped, true);
    assert.equal(codexCalls, 1);

    // Idle mode does NOT refresh at 90s (< 300s)
    clock += 80_000; // +90s total
    await mgr.pollDue();
    assert.equal(codexCalls, 1);

    // Session active -> switches to 60s active cadence and refreshes immediately on poll
    mgr.observeSessions([{ id: "c1", agentId: "codex", badge: "running" }]);
    assert.equal(mgr.getStatusSnapshot().codex.mode, "active");
    await mgr.pollDue();
    assert.equal(codexCalls, 2);

    // Task completion (running -> done) triggers immediate refresh once past min-interval
    clock += 20_000;
    mgr.observeSessions([{ id: "c1", agentId: "codex", badge: "done" }]);
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(codexCalls, 3);

    // Pet hover / Workspace open triggers async refresh ONLY for sources older than hoverFreshnessMs
    clock += 50_000; // codex age 50s (>= 45s), agy age 160s (>= 60s)
    const triggered = mgr.onUserInspect("pet-halo-hover");
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(triggered.sort(), ["antigravity", "codex"]);
    assert.equal(codexCalls, 4);
    assert.equal(agyCalls, 2);

    // Hover again 5s later -> fresh enough, triggers nothing!
    clock += 5_000;
    const triggeredAgain = mgr.onUserInspect("pet-halo-hover");
    assert.deepEqual(triggeredAgain, []);

    // Near-reset acceleration: bucket resetAt in 2 min -> switches to near-reset (45s)
    accountQuota = [{
      codexQuota: {
        group: {
          codexFiveHour: { usedPercent: 95, windowMinutes: 300, resetAt: clock + 120_000, lastSeenAt: clock - 5_000 },
        },
      },
    }];
    assert.equal(mgr.getStatusSnapshot().codex.mode, "near-reset");
    assert.equal(mgr.getStatusSnapshot().codex.desiredIntervalMs, 45_000);

    // Gemini Chrome browser policy: idle (<10m) => shouldRefresh=false; active (>=2m) => shouldRefresh=true
    mgr.noteExternalObservation("geminiChat", clock);
    clock += 3 * 60_000; // 3m later, still within 10m activeGrace from hover above => active mode (2m) => shouldRefresh=true
    let pol = mgr.getGeminiBrowserPolicy();
    assert.equal(pol.mode, "active");
    assert.equal(pol.shouldRefresh, true);

    // Verify GET /quota/gemini-browser serves policy to pinned extension origin only
    let statusCode = 0;
    let bodyOut = "";
    handleBrowserQuota(
      { method: "GET", headers: { origin: ORIGIN, "x-character-quota": "1" }, socket: { remoteAddress: "127.0.0.1" } },
      { writeHead(code) { statusCode = code; }, end(str) { bodyOut = str || ""; } },
      () => {},
      () => mgr.getGeminiBrowserPolicy()
    );
    assert.equal(statusCode, 200);
    assert.equal(JSON.parse(bodyOut).shouldRefresh, true);

    // Advance past activeGraceMs (15m after last activity) and record fresh observation -> idle mode (10m)
    clock += 15 * 60_000;
    mgr.noteExternalObservation("geminiChat", clock);
    clock += 3 * 60_000; // only 3m since last sync while idle (< 10m) => zero tabs opened!
    pol = mgr.getGeminiBrowserPolicy();
    assert.equal(pol.mode, "idle");
    assert.equal(pol.shouldRefresh, false);
    assert.equal(pol.syncMode, "auto");
    assert.equal(pol.allowNewTab, true);

    // User selects "existing-tab-only": never allows creating new Chrome tabs even when due
    clock += 15 * 60_000;
    mgr.setGeminiBrowserConfig({ syncMode: "existing-tab-only", intervalMinutes: null });
    pol = mgr.getGeminiBrowserPolicy();
    assert.equal(pol.syncMode, "existing-tab-only");
    assert.equal(pol.allowNewTab, false);
    assert.equal(pol.shouldRefresh, true);

    // User selects 30-minute low-frequency cadence
    mgr.setGeminiBrowserConfig({ syncMode: "auto", intervalMinutes: 30 });
    pol = mgr.getGeminiBrowserPolicy();
    assert.equal(pol.desiredIntervalMs, 30 * 60_000);
    assert.equal(pol.shouldRefresh, false); // only 18m elapsed < 30m

    // User pauses Gemini background sync completely
    mgr.setGeminiBrowserConfig({ syncMode: "paused", intervalMinutes: null });
    pol = mgr.getGeminiBrowserPolicy();
    assert.equal(pol.syncMode, "paused");
    assert.equal(pol.shouldRefresh, false);
    assert.equal(pol.allowNewTab, false);

    mgr.stop();
  });
});
