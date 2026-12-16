"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createStudioControl } = require("../src/mas/studio-control");
const prod = require("../scripts/verify-hybrid-production.cjs");

test("full 14-step hybrid software production: 3 layers, parallel peer, cross-provider handoff, objective audit defect, autonomous rework, deterministic re-verify, and runnable TaskDesk app", async (t) => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mas-prod-")));
  const modelEvents = [];
  const modelServer = await prod.startControlledModelServer(modelEvents);
  const dev = prod.createControlledDevAdapters();
  let stage1Snapshot = null;

  const env = await prod.setupOrganization({
    dir,
    adapters: dev.adapters,
    controlledModelServer: modelServer,
    onStage1Completed: (root) => { stage1Snapshot = prod.readSources(root); },
  });
  t.after(async () => {
    await env.service.close();
    await modelServer.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const runId = await env.call("start", env.startPayload);
  await env.service.settled(runId);
  const snap = await env.call("snapshot", { runId });

  const { fullCheck, heldCheck } = prod.assertProductionSnapshot(env.root, snap);
  assert.ok(stage1Snapshot && Object.hasOwn(stage1Snapshot, "src/store.mjs"));
  assert.equal(fullCheck.passed, 9);
  assert.equal(heldCheck.passed, 16);

  // Verify independent non-dependent peer branch completed without waiting for Antigravity pool recovery
  const peerBranch = snap.hybrid.branches.find(b => b.name === "Spec & Baseline Verifier");
  assert.equal(peerBranch.state, "completed");
  assert.equal(peerBranch.provider, "controlled-local-http");

  // Verify 3 distinct isolated programmable coding turns (Antigravity Stage 1, Codex Stage 2 takeover, Codex Rework #1)
  assert.deepEqual(dev.calls.map(c => [c.provider, c.stage, c.rework]), [
    ["antigravity", 1, 0],
    ["codex", 2, 0],
    ["codex", 2, 1],
  ]);
  assert.equal(new Set(dev.calls.map(c => c.cwd)).size, 3, "Every engineering turn must execute in its own isolated temp directory");

  // Verify L1 Coordinator ran AFTER deterministic re-verify completed
  const l1Branch = snap.hybrid.branches.find(b => b.name === "Overall Coordinator");
  const verifyBranch = snap.hybrid.branches.find(b => b.provider === "character");
  assert.ok(l1Branch.dependencies.includes(verifyBranch.id), "L1 Coordinator must depend on autonomous Re-Verify branch");
  assert.ok(l1Branch.startedAt >= verifyBranch.endedAt, "L1 Coordinator must not execute before Re-Verify finishes");

  // Verify Workspace scheduler projection matches Architecture snapshot
  const report = env.service.scheduler.report();
  assert.equal(report.jobs[0].engineering.owner, "codex");
  assert.equal(report.jobs[0].engineering.stages.length, 3);
  assert.equal(report.jobs[0].engineering.packet, snap.handoffs[0].packet.sha256);
  assert.deepEqual(report.jobs[0].hybrid.branches.map(b => b.owner), snap.hybrid.branches.map(b => b.owner));

  // Verify the delivered TaskDesk software actually runs (CLI + disk JSON persistence + interactive HTTP HTML UI)
  const appResult = await prod.verifyRunnableApp(env.root);
  assert.equal(appResult.cliVerified, true);
  assert.equal(appResult.httpUiVerified, true);
});

test("security & governance boundaries: read-only parent cannot own source write, unauthorized auditor cannot trigger rework, and unverified prose never triggers rework", async (t) => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mas-prod-neg-")));
  const modelServer = await prod.startControlledModelServer([]);
  const dev = prod.createControlledDevAdapters();
  const root = path.join(dir, "repo");
  prod.initProject(root);
  const service = createStudioControl({
    filename: path.join(dir, "studio.sqlite"),
    adapters: dev.adapters,
    catalog: prod.makeControlledCatalog(modelServer),
    scheduling: { interval: 0 },
  });
  t.after(async () => {
    await service.close();
    await modelServer.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  let p = await service.command("create", { root, name: "Security Negative" });
  const call = (op, q = {}) => service.command(op, { id: p.id, version: p.version, ...q });
  const edit = async (change) => { p = await call("apply", { change, hash: (await call("preview", { change })).hash }); };
  await edit({ action: "project", mode: "manual", allowed: ["file_digest"], defaults: [], toolBudget: 12, share: false });

  await edit({ action: "role", value: { name: "ReadOnly Lead", layer: "L1", driver: "api", profileId: "controlled-local", readOnly: true, allow: ["file_digest"], inherit: false, files: prod.ALL_PROJECT_FILES } });
  await edit({ action: "role", value: { name: "Dev", layer: "L3", driver: "programmable", provider: "antigravity", model: "gemini-4-neon-low", effort: "low", readOnly: false, sourceWrite: true, inherit: false, files: prod.SOURCE_FILES } });
  const [roLead, devRole] = p.roles.map(r => r.id);

  // 1. Missing allowWrite rejected
  await assert.rejects(call("start", {
    type: "hybrid", confirm: true, goal: "G", criteria: ["C"],
    jobs: [{ role: roLead, after: [devRole] }, { role: devRole, parent: roLead, kind: "source", stage: 1 }],
  }), { code: "WRITE_APPROVAL_REQUIRED" });

  // 2. Read-only parent delegating sourceWrite child rejected with CHILD_SCOPE
  await assert.rejects(call("start", {
    type: "hybrid", confirm: true, allowWrite: true, goal: "G", criteria: ["C"],
    jobs: [{ role: roLead, after: [devRole] }, { role: devRole, parent: roLead, kind: "source", stage: 1 }],
  }), { code: "CHILD_SCOPE" });

  // 3. Auditor without source_verify tool grant rejected with PERMISSION_SCOPE
  await assert.rejects(call("start", {
    type: "hybrid", confirm: true, allowWrite: true, goal: "G", criteria: ["C"],
    jobs: [
      { role: roLead, after: [devRole], audit: { reworkTarget: devRole, verifyRole: roLead, coordinatorRole: roLead } },
      { role: devRole, kind: "source", stage: 1 },
    ],
  }), { code: "PERMISSION_SCOPE" });

  assert.equal(dev.calls.length, 0, "Zero coding dispatches allowed on rejected plans");
});

test("non-dependent branch continues while source engineering branch waits on exhausted pool with no standby", async (t) => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mas-prod-pool-")));
  const modelServer = await prod.startControlledModelServer([]);
  const dev = prod.createControlledDevAdapters();
  const root = path.join(dir, "repo");
  prod.initProject(root);
  const pools = [{ pool: "antigravity-gemini", remaining: 0, minutes: 300, at: Date.now() - 100, resetAt: Date.now() + 3600_000 }];
  const service = createStudioControl({
    filename: path.join(dir, "studio.sqlite"),
    adapters: dev.adapters,
    catalog: prod.makeControlledCatalog(modelServer),
    scheduling: { interval: 0, observations: () => pools },
  });
  t.after(async () => {
    await service.close();
    await modelServer.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  let p = await service.command("create", { root, name: "Local Pool Isolation" });
  const call = (op, q = {}) => service.command(op, { id: p.id, version: p.version, ...q });
  const edit = async (change) => { p = await call("apply", { change, hash: (await call("preview", { change })).hash }); };
  await edit({ action: "project", mode: "manual", allowed: ["file_digest"], defaults: [], toolBudget: 12, share: false });
  await edit({ action: "role", value: { name: "Overall Coordinator", layer: "L1", driver: "api", profileId: "controlled-local", readOnly: false, allow: ["file_digest"], inherit: false, files: prod.ALL_PROJECT_FILES } });
  await edit({ action: "role", value: { name: "Spec & Baseline Verifier", layer: "L2", driver: "api", profileId: "controlled-local", readOnly: true, allow: ["file_digest"], inherit: false, files: prod.ALL_PROJECT_FILES } });
  await edit({ action: "role", value: { name: "Initial Dev", layer: "L3", driver: "programmable", provider: "antigravity", model: "gemini-4-neon-low", effort: "low", readOnly: false, sourceWrite: true, inherit: false, files: prod.SOURCE_FILES } });
  const [coord, peer, initDev] = p.roles.map(r => r.id);

  const runId = await call("start", {
    type: "hybrid", confirm: true, allowWrite: true, goal: "Partial wait", criteria: ["Peer continues"],
    jobs: [
      { role: coord, after: [peer, initDev] },
      { role: peer, parent: coord },
      { role: initDev, parent: coord, kind: "source", stage: 1, verifyStage: 1, work: "Stage 1" },
    ],
  });
  await service.settled(runId);
  const mid = await call("snapshot", { runId });
  assert.equal(mid.hybrid.branches.find(b => b.name === "Spec & Baseline Verifier").state, "completed", "Independent peer must finish while Antigravity pool is empty");
  assert.equal(mid.hybrid.branches.find(b => b.name === "Initial Dev").reason, "POOL_EMPTY");
  assert.equal(mid.hybrid.branches.find(b => b.name === "Overall Coordinator").reason, "DEPENDENCY_WAIT");

  // Replenish pool -> engineering branch resumes and completes without repeating peer branch
  pools.splice(0, 1, { pool: "antigravity-gemini", remaining: 80, minutes: 300, at: Date.now() + 10 });
  service.scheduler.tick();
  await service.settled(runId);
  const done = await call("snapshot", { runId });
  assert.equal(done.run.state, "completed");
  assert.equal(dev.calls.length, 1);
});
