"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { createMasRuntime } = require("../src/mas/runtime");
const { createConfiguredModelCatalog } = require("../src/mas/configured-model");
const { assertValidToolMessageSequence } = require("../src/mas/context-manager");

const DEFAULT_LIMITS = {
  agents: 12,
  depth: 5,
  calls: 32,
  cost: 400_000,
  messages: 64,
  durationMs: 120_000,
  concurrency: 4,
  tasks: 48,
  outputTokens: 512,
  callMs: 30_000,
};

function startHttpMockServer(t, handler) {
  const requests = [];
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const rawBody = Buffer.concat(chunks).toString("utf8");
    const parsedBody = rawBody ? JSON.parse(rawBody) : null;
    const record = {
      method: req.method,
      url: req.url,
      headers: req.headers,
      body: parsedBody,
    };
    requests.push(record);
    await handler(record, res, requests.length);
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      t.after(() => server.close());
      const { port } = server.address();
      resolve({
        baseUrl: `http://127.0.0.1:${port}/v1`,
        requests,
        server,
      });
    });
  });
}

function writeSse(res, frames, { closeAbruptly = false } = {}) {
  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
  });
  for (const frame of frames) {
    res.write(`data: ${typeof frame === "string" ? frame : JSON.stringify(frame)}\n\n`);
  }
  if (closeAbruptly) {
    // Prematurely end SSE stream before finish_reason or [DONE] to trigger mid-stream interruption
    res.end();
    return;
  }
  res.write("data: [DONE]\n\n");
  res.end();
}

function toolCallFrame({ model = "mock-reported-v1", calls, reasoning = "", usage = { prompt_tokens: 40, completion_tokens: 18, total_tokens: 58 } }) {
  const frames = [];
  if (reasoning) {
    frames.push({
      model,
      choices: [{ index: 0, delta: { reasoning_content: reasoning }, finish_reason: null }],
    });
  }
  frames.push({
    model,
    choices: [{
      index: 0,
      delta: {
        tool_calls: calls.map((c, index) => ({
          index,
          id: c.id || `call_${index + 1}`,
          type: "function",
          function: {
            name: c.name,
            arguments: typeof c.args === "string" ? c.args : JSON.stringify(c.args ?? {}),
          },
        })),
      },
      finish_reason: "tool_calls",
    }],
  });
  frames.push({
    model,
    choices: [],
    usage,
  });
  return frames;
}

function textSseFrames({
  model = "mock-reported-v1",
  text,
  reasoning = "",
  confirmedEffort = null,
  usage = { prompt_tokens: 45, prompt_cache_hit_tokens: 12, completion_tokens: 20, completion_tokens_details: { reasoning_tokens: 6 }, total_tokens: 65 },
}) {
  const mid = Math.max(1, Math.floor(text.length / 2));
  const frames = [];
  if (reasoning) {
    frames.push({ model, choices: [{ index: 0, delta: { reasoning_content: reasoning } }] });
  }
  frames.push({
    model,
    ...(confirmedEffort ? { reasoning_effort: confirmedEffort } : {}),
    choices: [{ index: 0, delta: { content: text.slice(0, mid) } }],
  });
  frames.push({
    model,
    choices: [{ index: 0, delta: { content: text.slice(mid) }, finish_reason: "stop" }],
  });
  frames.push({ model, choices: [], usage });
  return frames;
}

function createTempSettings(t, profiles, defaultId = profiles[0].id) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mas-7-2-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const settingsFile = path.join(dir, "model.json");
  const sqliteFile = path.join(dir, "mas-runtime.sqlite");
  const normalized = profiles.map((p) => ({
    id: p.id,
    name: p.name || p.model,
    baseUrl: p.baseUrl,
    model: p.model,
    systemPrompt: "",
    encryptedKey: p.encryptedKey || "",
    effort: p.effort || "",
    ...(p.capabilityOverride ? { capabilityOverride: p.capabilityOverride } : {}),
    ...(p.metadata ? { metadata: p.metadata } : {}),
  }));
  fs.writeFileSync(settingsFile, JSON.stringify({
    version: 2,
    selectedId: defaultId,
    defaultId,
    profiles: normalized,
  }, null, 2));
  return { dir, settingsFile, sqliteFile };
}

test("A. Multi-round HTTP Agent Loop: streaming tool calls, parallel read-only execution, schema/approval governance, and rejection of unverified self-reports", async (t) => {
  let activeReads = 0;
  let peakParallelReads = 0;
  let deployedCount = 0;

  const mock = await startHttpMockServer(t, async (req, res, callNum) => {
    assertValidToolMessageSequence(req.body.messages);
    if (callNum === 1) {
      // Model attempts premature self-reported completion BEFORE running required inspection tools!
      return writeSse(res, textSseFrames({
        text: JSON.stringify({ total: 999, checksum: "fake" }),
        reasoning: "hidden-thought-1",
      }));
    }
    if (callNum === 2) {
      // After objective rejection, model invokes two read-only tools in parallel + one unregistered command + one invalid-schema call
      return writeSse(res, toolCallFrame({
        reasoning: "hidden-thought-round-2",
        calls: [
          { id: "c_read_a", name: "read_shard", args: { shard: "north" } },
          { id: "c_read_b", name: "read_shard", args: { shard: "south" } },
          { id: "c_bypass", name: "exec_raw_shell", args: { cmd: "rm -rf /" } },
          { id: "c_bad_schema", name: "read_shard", args: { shard: "north", undeclaredField: true } },
        ],
      }));
    }
    if (callNum === 3) {
      // DeepSeek reasoning_content from Round 2 must be preserved on the wire for continuation
      const assistantTurns = req.body.messages.filter((m) => m.role === "assistant");
      assert.equal(assistantTurns.at(-1).reasoning_content, "hidden-thought-round-2");
      // Request an approval-required release gate tool
      return writeSse(res, toolCallFrame({
        reasoning: "hidden-thought-round-3",
        calls: [{ id: "c_approve", name: "commit_ledger_seal", args: { total: 125 } }],
      }));
    }
    // Round 4: After user approval & seal receipt, return objective final JSON
    return writeSse(res, textSseFrames({
      text: JSON.stringify({ total: 125, seal: "SEAL-125" }),
      confirmedEffort: "high",
    }));
  });

  const { settingsFile, sqliteFile } = createTempSettings(t, [{
    id: "ds-local",
    baseUrl: mock.baseUrl,
    model: "deepseek-v4-pro",
    effort: "high",
    capabilityOverride: {
      mapping: "deepseek",
      levels: ["none", "low", "high", "max"],
      defaultLevel: "high",
      tools: true,
      streaming: true,
      structuredOutput: true,
    },
  }]);

  const catalog = createConfiguredModelCatalog({
    settingsFile,
    credentials: () => "sk-live-secret-token-1234567890",
  });

  const runtime = createMasRuntime({
    filename: sqliteFile,
    model: catalog.model,
    toolDefinitions: [
      {
        id: "read_shard",
        kind: "local",
        sideEffect: "read-only",
        description: "Read metric shard count",
        parameters: {
          type: "object",
          properties: { shard: { type: "string", enum: ["north", "south"] } },
          required: ["shard"],
          additionalProperties: false,
        },
      },
      {
        id: "commit_ledger_seal",
        kind: "local",
        sideEffect: "approval-required",
        description: "Seal verified total after explicit host approval",
        parameters: {
          type: "object",
          properties: { total: { type: "integer", minimum: 1 } },
          required: ["total"],
          additionalProperties: false,
        },
      },
    ],
    tools: {
      read_shard: async ({ shard }) => {
        peakParallelReads = Math.max(peakParallelReads, ++activeReads);
        await new Promise((r) => setTimeout(r, 25));
        activeReads--;
        return { shard, value: shard === "north" ? 70 : 55 };
      },
      commit_ledger_seal: async ({ total }) => {
        deployedCount++;
        return { sealed: true, seal: `SEAL-${total}` };
      },
    },
    verifiers: {
      "check-ledger-seal": ({ output, toolExecutions }) => {
        const reads = toolExecutions.filter((e) => e.toolId === "read_shard" && e.status === "completed");
        const seal = toolExecutions.find((e) => e.toolId === "commit_ledger_seal" && e.status === "completed");
        const ok = reads.length === 2 && Boolean(seal) && output?.total === 125 && output?.seal === "SEAL-125";
        return { ok, result: { verifiedTotal: 125, seal: output?.seal } };
      },
    },
  });
  t.after(() => runtime.close());

  const projectId = "proj-acceptance-a";
  const arch = runtime.architecture(projectId);
  const analyst = arch.save("role", {
    id: "analyst",
    layer: "L2",
    identity: "Ledger Analyst",
    responsibilities: ["Read metric shards", "Seal verified total"],
    toolBindings: ["read_shard", "commit_ledger_seal"],
    permissionPolicy: { grants: ["publish", "tool:read_shard", "tool:commit_ledger_seal"] },
    verificationPolicy: { criteria: ["Total must equal north + south and carry an approved seal"] },
  });
  const tpl = arch.save("template", {
    id: "single-harness",
    bindings: [{ key: "analyst", specId: analyst.id, version: analyst.version }],
    edges: [],
  });

  const runId = runtime.create({
    projectId,
    mode: "single-agent",
    recipe: "api-harness",
    plan: { id: tpl.id, version: tpl.version, mode: "manual" },
    model: catalog.defaultSelection,
    limits: DEFAULT_LIMITS,
    permissions: ["publish", "tool:read_shard", "tool:commit_ledger_seal"],
    objective: "Compute and seal north + south shard total",
    criteria: ["Exact sum 125 with approved seal"],
    input: {
      agents: [{ key: "analyst", binding: "analyst", goal: "Compute and seal total" }],
      tasks: [{
        key: "main",
        agent: "analyst",
        name: "Compute and seal shards",
        input: "Read north and south shards, then seal the exact sum.",
        harness: {
          maxRounds: 6,
          requireTools: ["read_shard", "commit_ledger_seal"],
          requireEvidence: true,
          verifier: "check-ledger-seal",
          autoPublishResult: true,
          outputSchema: {
            type: "object",
            properties: {
              total: { type: "integer" },
              seal: { type: "string" },
            },
            required: ["total", "seal"],
            additionalProperties: false,
          },
        },
      }],
    },
  });

  // First drive pauses cleanly at awaiting-approval on Round 3!
  const midTrace = await runtime.drive(runId);
  assert.equal(midTrace.state, "running");
  assert.equal(midTrace.tasks[0].state, "awaiting-approval");
  assert.equal(peakParallelReads, 2, "Read-only tool calls in the same turn must execute in parallel");
  assert.equal(deployedCount, 0, "Approval-required tool must not execute before explicit approval");

  const midTaskId = midTrace.tasks[0].taskId;
  const harnessMid = arch.inspectHarness(runId, midTaskId);
  const pendingApproval = harnessMid.harness.toolExecutions.find((e) => e.status === "pending-approval");
  assert.ok(pendingApproval);
  assert.equal(pendingApproval.toolId, "commit_ledger_seal");

  // Verify unregistered tool & schema violation were rejected and recorded
  assert.equal(
    harnessMid.harness.toolExecutions.find((e) => e.toolId === "exec_raw_shell").error,
    "UNREGISTERED_TOOL"
  );
  assert.equal(
    harnessMid.harness.toolExecutions.find((e) => e.wireCallId === "c_bad_schema").error,
    "TOOL_SCHEMA_INVALID"
  );

  // Grant tool approval and resume drive
  arch.approveToolCall(runId, midTaskId, pendingApproval.executionId, { approved: true, reason: "Verified 70 + 55 = 125" });
  const finalTrace = await runtime.drive(runId);
  assert.equal(finalTrace.state, "completed");
  assert.equal(deployedCount, 1);
  assert.ok(finalTrace.resultRef, "Objective verifier must publish verified resultRef");

  const fullHarness = arch.inspectHarness(runId, midTaskId, { content: true });
  assert.equal(fullHarness.harness.ledger.verification.status, "verified");
  assert.equal(fullHarness.harness.ledger.verification.verified, true);
  assert.equal(fullHarness.harness.ledger.modelIntents[0].selfReported, true);
  assert.equal(fullHarness.harness.rounds.length, 4);
  assert.equal(mock.requests.length, 4);
  // Secrets and hidden reasoning chain must never leak into persisted trace or Architecture view
  const serialized = JSON.stringify({ finalTrace, fullHarness });
  assert.doesNotMatch(serialized, /sk-live-secret-token|hidden-thought/);
});

test("B & G. Role-level explicit model bindings, context/memory isolation across roles, readOnly enforcement, and zero implicit model fallback", async (t) => {
  const dsServer = await startHttpMockServer(t, async (req, res) => {
    const envelope = JSON.parse(req.body.messages[1].content);
    const roleIdentity = envelope.pinnedState.originalTask.name;
    if (roleIdentity.includes("L1 Director")) {
      // Verify L1 uses DeepSeek V4 Pro with inherited default effort "high"
      assert.equal(req.body.model, "deepseek-v4-pro");
      assert.equal(req.body.reasoning_effort, "high");
      const hasPrivate = req.body.messages.some((m) => m.role === "tool");
      if (!hasPrivate) {
        return writeSse(res, toolCallFrame({
          model: "deepseek-v4-pro-2026",
          calls: [
            { id: "m1", name: "mas_working_memory", args: { action: "write_private", key: "director_secret_note", content: "DIRECTOR_ONLY_MARKER_991" } },
            { id: "s1", name: "mas_send_message", args: { toBinding: "auditor", type: "task-request", key: "audit-1", body: "Audit public summary" } },
          ],
        }));
      }
      return writeSse(res, textSseFrames({ model: "deepseek-v4-pro-2026", text: JSON.stringify({ plan: "dispatched" }) }));
    }
    assert.fail(`Unexpected request on DeepSeek primary server: ${roleIdentity}`);
  });

  const gptServer = await startHttpMockServer(t, async (req, res) => {
    const envelope = JSON.parse(req.body.messages[1].content);
    // Verify L3 Auditor is bound to second provider/endpoint with explicit effort "low",
    // NEVER receives L1 Director's private working memory, and cannot write to user long-term memory!
    assert.equal(req.body.model, "gpt-5.2-custom");
    assert.equal(req.body.reasoning_effort, "low");
    assert.doesNotMatch(JSON.stringify(req.body), /DIRECTOR_ONLY_MARKER_991/);
    assert.equal(envelope.context.userLongTermMemory.length, 1);
    assert.equal(envelope.context.userLongTermMemory[0].content, "User prefers strict deterministic checksums.");

    // Read-only Auditor tries to call a side-effecting tool if exposed (it should not even be in effective tools!)
    assert.equal(
      (req.body.tools ?? []).some((tool) => tool.function.name === "mutate_record"),
      false,
      "readOnly role must exclude side-effecting tools from effective tool schemas"
    );
    return writeSse(res, textSseFrames({ model: "gpt-5.2-custom-2026", text: JSON.stringify({ verdict: "clean" }) }));
  });

  const failingServer = await startHttpMockServer(t, async (_req, res) => {
    res.writeHead(429, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: { message: "Quota exhausted for profile-quota-empty" } }));
  });

  const { settingsFile } = createTempSettings(t, [
    {
      id: "ds-pro",
      baseUrl: dsServer.baseUrl,
      model: "deepseek-v4-pro",
      effort: "high",
      capabilityOverride: { mapping: "deepseek", levels: ["none", "low", "high", "max"], tools: true, streaming: true },
    },
    {
      id: "gpt-audit",
      baseUrl: gptServer.baseUrl,
      model: "gpt-5.2-custom",
      effort: "medium",
      capabilityOverride: { mapping: "reasoning_effort", levels: ["none", "low", "medium", "high"], tools: true, streaming: true },
    },
    {
      id: "empty-quota",
      baseUrl: failingServer.baseUrl,
      model: "quota-test-model",
      effort: "low",
      capabilityOverride: { mapping: "reasoning_effort", levels: ["low", "high"], tools: true, streaming: true },
    },
  ], "ds-pro");

  const catalog = createConfiguredModelCatalog({
    settingsFile,
    credentials: (_url, profileId) => `key-for-${profileId}`,
  });

  let longTermWrites = 0;
  const mockMemoryCore = {
    getSettings: () => ({ allowRemoteMemoryContext: true }),
    searchMemories: async () => ({
      items: [{ id: "mem_1", layer: "deep", category: "preference", content: "User prefers strict deterministic checksums.", allowRemote: true }],
    }),
    remember: () => { longTermWrites++; throw new Error("Must never be called by MAS working memory"); },
    updateMemory: () => { longTermWrites++; throw new Error("Must never be called by MAS working memory"); },
  };

  const runtime = createMasRuntime({
    filename: ":memory:",
    model: catalog.model,
    memoryCore: mockMemoryCore,
    toolDefinitions: [
      { id: "read_record", kind: "local", sideEffect: "read-only", description: "Read record" },
      { id: "mutate_record", kind: "local", sideEffect: "side-effecting", description: "Mutate record" },
    ],
    tools: {
      read_record: async () => ({ ok: true }),
      mutate_record: async () => assert.fail("readOnly role must never execute mutate_record"),
    },
  });
  t.after(() => runtime.close());

  const projectId = "proj-isolation-models";
  const arch = runtime.architecture(projectId);
  assert.equal(arch.modelProfiles().length, 3);

  // L1 inherits default profile (ds-pro / high); L3 binds explicit profile (gpt-audit / low) with readOnly + longTerm: "read"
  const director = arch.save("role", {
    id: "director",
    layer: "L1",
    identity: "Director",
    permissionPolicy: { grants: ["communicate"] },
    communicationPolicy: { send: ["task-request"], layers: ["L1", "L3"] },
    memoryPolicy: { working: true, longTerm: "disabled" },
    resourceBudget: { calls: 4, cost: 80_000, concurrency: 1 },
  });
  const auditor = arch.save("role", {
    id: "auditor",
    layer: "L3",
    identity: "Read-Only Auditor",
    driver: { kind: "api", profileId: "gpt-audit", model: "gpt-5.2-custom", effort: "low" },
    toolBindings: ["read_record"],
    permissionPolicy: { grants: ["tool:read_record"], readOnly: true },
    communicationPolicy: { receive: ["task-request"], layers: ["L1", "L3"] },
    memoryPolicy: { working: true, longTerm: "read" },
    resourceBudget: { calls: 2, cost: 40_000, concurrency: 1 },
  });

  const tpl = arch.save("template", {
    id: "dual-provider",
    bindings: [
      { key: "director", specId: director.id, version: director.version },
      { key: "auditor", specId: auditor.id, version: auditor.version },
    ],
    edges: [{ type: "communicates", from: "director", to: "auditor" }],
  });

  const plannedBindings = arch.modelBindings({ id: tpl.id, version: tpl.version, mode: "manual" }, { model: catalog.defaultSelection });
  assert.equal(plannedBindings.bindings[0].modelSelection.inherited, true);
  assert.equal(plannedBindings.bindings[0].modelSelection.model, "deepseek-v4-pro");
  assert.equal(plannedBindings.bindings[1].modelSelection.inherited, false);
  assert.equal(plannedBindings.bindings[1].modelSelection.profileId, "gpt-audit");
  assert.equal(plannedBindings.bindings[1].modelSelection.effort, "low");

  const runId = runtime.create({
    projectId,
    mode: "hybrid",
    recipe: "api-harness",
    plan: { id: tpl.id, version: tpl.version, mode: "manual" },
    model: catalog.defaultSelection,
    limits: DEFAULT_LIMITS,
    permissions: ["communicate", "tool:read_record"],
    input: {
      agents: [
        { key: "director", binding: "director", goal: "Coordinate audit" },
        { key: "auditor", binding: "auditor", goal: "Audit deterministically" },
      ],
      links: [["director", "auditor"]],
      tasks: [
        { key: "t1", agent: "director", name: "L1 Director dispatch", input: "Store private note and request audit." },
        { key: "t2", agent: "auditor", name: "L3 Auditor review", input: "Review incoming request.", inboxFrom: ["director"] },
      ],
    },
  });

  // Modify auditor role model for FUTURE runs via bindRoleModel while runId is pinned to v1!
  const auditorV2 = arch.bindRoleModel("auditor", 1, { profileId: "empty-quota", model: "quota-test-model", effort: "low" });
  assert.equal(auditorV2.version, 2);
  assert.equal(arch.verifyModelBinding(auditorV2).valid, true);

  // Drive existing runId -> must keep pinned v1 ("gpt-audit") and succeed!
  const trace = await runtime.drive(runId);
  assert.equal(trace.state, "completed");
  assert.equal(dsServer.requests.length, 2);
  assert.equal(gptServer.requests.length, 1);
  assert.equal(failingServer.requests.length, 0);
  assert.equal(longTermWrites, 0, "Temporary agent working memory must never pollute user long-term memory");

  // Live graph & modelBindings show two distinct model nodes for the two roles
  const liveGraph = arch.graph(runId, "live");
  assert.equal(liveGraph.nodes.filter((n) => n.type === "model").length, 2);

  // Now run v2 bound to empty-quota -> must fail with QUOTA_EXHAUSTED and NEVER switch to ds-pro or gpt-audit!
  const tplV2 = arch.save("template", {
    id: "quota-fail-check",
    bindings: [{ key: "auditor", specId: "auditor", version: 2 }],
    edges: [],
  });
  const quotaRunId = runtime.create({
    projectId,
    mode: "single-agent",
    recipe: "api-harness",
    plan: { id: tplV2.id, version: tplV2.version, mode: "manual" },
    model: catalog.defaultSelection,
    limits: DEFAULT_LIMITS,
    permissions: ["tool:read_record"],
    input: {
      agents: [{ key: "auditor", binding: "auditor", goal: "Test quota failure" }],
      tasks: [{ key: "q1", agent: "auditor", name: "Quota test", input: "Run check" }],
    },
  });
  const quotaTrace = await runtime.drive(quotaRunId);
  assert.equal(quotaTrace.state, "failed");
  assert.equal(quotaTrace.failure, "QUOTA_EXHAUSTED");
  assert.equal(failingServer.requests.length, 1);
  assert.equal(dsServer.requests.length, 2, "Must never fall back to project default model on failure");
  assert.equal(gptServer.requests.length, 1, "Must never fall back to another configured model on failure");
});

test("C. Long-task Context Manager: tight capability window triggers pruning, atomic round compaction, and budgeted summarization while preserving all 6 pinned invariants", async (t) => {
  const capturedEnvelopes = [];
  let modelCallIndex = 0;

  const mock = await startHttpMockServer(t, async (req, res) => {
    assertValidToolMessageSequence(req.body.messages);
    const isSummaryCall = req.body.messages[0]?.content?.startsWith("Summarize prior tool round outcomes");
    if (isSummaryCall) {
      return writeSse(res, textSseFrames({
        text: "Rounds 1-2 fetched chunk-1 (sum=40) and chunk-2 (sum=60).",
        usage: { prompt_tokens: 80, completion_tokens: 20, total_tokens: 100 },
      }));
    }
    modelCallIndex++;
    capturedEnvelopes.push(JSON.parse(req.body.messages[1].content));
    if (modelCallIndex <= 3) {
      return writeSse(res, toolCallFrame({
        calls: [{ id: `chunk_${modelCallIndex}`, name: "fetch_large_log", args: { page: modelCallIndex } }],
        usage: { prompt_tokens: 180, completion_tokens: 25, total_tokens: 205 },
      }));
    }
    return writeSse(res, textSseFrames({
      text: JSON.stringify({ combined: 150, pagesRead: 3 }),
      usage: { prompt_tokens: 190, completion_tokens: 20, total_tokens: 210 },
    }));
  });

  // Configure tight contextWindow (2400 tokens) + maxOutputTokens (200) in Model Capability Registry
  const { settingsFile } = createTempSettings(t, [{
    id: "tight-window",
    baseUrl: mock.baseUrl,
    model: "deepseek-flash",
    effort: "low",
    capabilityOverride: {
      mapping: "deepseek",
      levels: ["none", "low", "high", "max"],
      defaultLevel: "low",
      tools: true,
      streaming: true,
      contextWindow: 2400,
      maxOutputTokens: 200,
    },
  }]);

  const catalog = createConfiguredModelCatalog({ settingsFile, credentials: () => "" });
  const runtime = createMasRuntime({
    filename: ":memory:",
    model: catalog.model,
    toolDefinitions: [{
      id: "fetch_large_log",
      kind: "local",
      sideEffect: "read-only",
      description: "Fetch verbose log page",
      parameters: {
        type: "object",
        properties: { page: { type: "integer", minimum: 1, maximum: 5 } },
        required: ["page"],
        additionalProperties: false,
      },
    }],
    tools: {
      fetch_large_log: async ({ page }) => ({
        page,
        subtotal: page * 25 + 25,
        verboseLog: `PAGE_${page}_` + "entry=verified_metric_payload_record;".repeat(65),
      }),
    },
    verifiers: {
      "verify-pages": ({ output, toolExecutions }) => ({
        ok: output?.combined === 150 && toolExecutions.filter((e) => e.status === "completed").length === 3,
        result: output,
      }),
    },
  });
  t.after(() => runtime.close());

  const projectId = "proj-context-compaction";
  const arch = runtime.architecture(projectId);
  const role = arch.save("role", {
    id: "log-reader",
    layer: "L3",
    identity: "Long Horizon Log Reader",
    toolBindings: ["fetch_large_log"],
    permissionPolicy: { grants: ["publish", "tool:fetch_large_log"] },
    contextPolicy: { maxContextTokens: 2400, compaction: "model-assisted" },
    verificationPolicy: { criteria: ["Read all 3 log pages and report combined=150"] },
  });
  const tpl = arch.save("template", {
    id: "compaction-tpl",
    bindings: [{ key: "reader", specId: role.id, version: role.version }],
    edges: [],
  });

  const runId = runtime.create({
    projectId,
    mode: "single-agent",
    recipe: "api-harness",
    plan: { id: tpl.id, version: tpl.version, mode: "manual" },
    model: catalog.defaultSelection,
    limits: DEFAULT_LIMITS,
    permissions: ["publish", "tool:fetch_large_log"],
    objective: "Aggregate 3 large log pages within a 2400-token window",
    constraints: ["Never drop permissions or acceptance criteria"],
    criteria: ["Combined subtotal must equal 150"],
    input: {
      agents: [{ key: "reader", binding: "reader", goal: "Read pages 1..3" }],
      tasks: [{
        key: "read",
        agent: "reader",
        name: "Read 3 bulky pages",
        input: "Fetch pages 1, 2, and 3 and return {combined, pagesRead}.",
        harness: {
          maxRounds: 6,
          maxContextTokens: 2400,
          compactionMode: "model-assisted",
          requireTools: ["fetch_large_log"],
          verifier: "verify-pages",
        },
      }],
    },
  });

  const trace = await runtime.drive(runId);
  assert.equal(trace.state, "completed");

  const taskId = trace.tasks[0].taskId;
  const inspected = arch.inspectHarness(runId, taskId, { content: true });
  assert.ok(inspected.harness.context.compactions.length >= 1, "Tight window must trigger context compaction");
  assert.ok(
    trace.events.some((e) => e.type === "context.pruned") && trace.events.some((e) => e.type === "context.compacted"),
    "Pruning and compaction events must be recorded in trace"
  );

  // Verify the final round's pinnedState preserved all 6 critical invariants as structured JSON!
  const lastPinned = capturedEnvelopes.at(-1).pinnedState;
  assert.equal(lastPinned.originalTask.objective, "Aggregate 3 large log pages within a 2400-token window");
  assert.deepEqual(lastPinned.effectivePermissions.grants, ["publish", "tool:fetch_large_log"]);
  assert.ok(lastPinned.acceptanceCriteria.some((c) => c.includes("150")));
  assert.equal(lastPinned.executedToolsAndSideEffects.length, 3);
  assert.ok(inspected.harness.context.lastMetrics.estimatedInputTokens <= inspected.harness.context.lastMetrics.availableInputBudget);

  // If model-assisted summary ran, its call and tokens must be explicitly accounted in resources()!
  const resLedger = arch.resources(runId);
  assert.equal(
    trace.usage.modelCalls,
    4 + inspected.harness.usage.compaction.calls,
    "Any model-assisted compaction call must be explicitly billed in run.usage.modelCalls"
  );
  assert.equal(resLedger.accounting.parentSubagentDoubleCounted, false);
});

test("D. Side-effect durability & crash recovery: mid-stream interrupt + restart never repeats completed side effects, and unknown in-flight side effects block fail-closed", async (t) => {
  const externalLedger = [];
  let dropRound2Once = true;

  const mock = await startHttpMockServer(t, async (_req, res) => {
    if (externalLedger.length === 0) {
      return writeSse(res, toolCallFrame({
        calls: [{ id: "se_1", name: "append_external_invoice", args: { invoiceId: "INV-001", amount: 88 } }],
      }));
    }
    if (dropRound2Once) {
      dropRound2Once = false;
      // Simulate mid-stream SSE TCP disconnect AFTER Round 1's side-effecting tool already committed!
      return writeSse(res, [
        { model: "mock-v1", choices: [{ index: 0, delta: { content: '{"status":' } }] },
      ], { closeAbruptly: true });
    }
    return writeSse(res, textSseFrames({
      text: JSON.stringify({ invoiceId: "INV-001", recordedCount: externalLedger.length }),
    }));
  });

  const { settingsFile, sqliteFile } = createTempSettings(t, [{
    id: "main",
    baseUrl: mock.baseUrl,
    model: "test-model",
    capabilityOverride: { mapping: "reasoning_effort", levels: ["low"], tools: true, streaming: true },
  }]);

  const makeRuntime = (extraTools = {}) => {
    const catalog = createConfiguredModelCatalog({ settingsFile, credentials: () => "" });
    return createMasRuntime({
      filename: sqliteFile,
      model: catalog.model,
      toolDefinitions: [
        {
          id: "append_external_invoice",
          kind: "local",
          sideEffect: "side-effecting",
          description: "Append an irreversible invoice entry",
          parameters: {
            type: "object",
            properties: { invoiceId: { type: "string" }, amount: { type: "integer" } },
            required: ["invoiceId", "amount"],
            additionalProperties: false,
          },
        },
        ...(extraTools.definitions ?? []),
      ],
      tools: {
        append_external_invoice: async ({ invoiceId, amount }, { executionId }) => {
          externalLedger.push({ invoiceId, amount, executionId });
          return { committed: true, entryNumber: externalLedger.length };
        },
        ...(extraTools.impls ?? {}),
      },
    });
  };

  // 1. Run until Round 2 drops mid-SSE stream, then close runtime (simulating app restart)
  const rt1 = makeRuntime();
  const projectId = "proj-recovery-d";
  const arch1 = rt1.architecture(projectId);
  const role = arch1.save("role", {
    id: "biller",
    layer: "L3",
    identity: "Invoice Operator",
    toolBindings: ["append_external_invoice"],
    permissionPolicy: { grants: ["tool:append_external_invoice"] },
  });
  const tpl = arch1.save("template", {
    id: "billing-tpl",
    bindings: [{ key: "biller", specId: role.id, version: role.version }],
    edges: [],
  });

  const catalog1 = createConfiguredModelCatalog({ settingsFile, credentials: () => "" });
  const runId = rt1.create({
    projectId,
    mode: "single-agent",
    recipe: "api-harness",
    plan: { id: tpl.id, version: tpl.version, mode: "manual" },
    model: catalog1.defaultSelection,
    limits: DEFAULT_LIMITS,
    permissions: ["tool:append_external_invoice"],
    input: {
      agents: [{ key: "biller", binding: "biller", goal: "Record INV-001 once" }],
      tasks: [{ key: "bill", agent: "biller", name: "Bill INV-001", input: "Record INV-001 for 88." }],
    },
  });

  const crashedTrace = await rt1.drive(runId);
  assert.equal(crashedTrace.state, "failed");
  assert.equal(crashedTrace.failure, "STREAM_INTERRUPTED");
  assert.equal(externalLedger.length, 1, "Side effect ran once in Round 1 before Round 2 stream dropped");
  rt1.close();

  // 2. Reopen SQLite in a brand-new runtime instance, recover checkpoint, and resume drive!
  const rt2 = makeRuntime();
  t.after(() => rt2.close());
  const arch2 = rt2.architecture(projectId);
  const recoveryReport = await arch2.recoverHarness(runId);
  assert.equal(recoveryReport.recoveredTasks.length, 1);
  assert.equal(recoveryReport.recoveredTasks[0].completedToolCount, 1);

  const resumedTrace = await rt2.drive(runId);
  assert.equal(resumedTrace.state, "completed");
  assert.equal(externalLedger.length, 1, "Restart recovery MUST NOT re-execute completed Round 1 side effect!");

  // 3. Negative case: Crash occurred WHILE a side-effecting tool was "dispatched" with NO reliable external receipt!
  const { DatabaseSync } = require("node:sqlite");
  let unverifiedCalls = 0;
  const rt3 = createMasRuntime({
    filename: sqliteFile,
    model: catalog1.model,
    toolDefinitions: [{
      id: "untracked_wire_transfer",
      kind: "local",
      sideEffect: "side-effecting",
      description: "External side effect without receipt probe",
    }],
    tools: {
      untracked_wire_transfer: async () => {
        unverifiedCalls++;
        return { sent: true };
      },
    },
  });
  t.after(() => rt3.close());
  const arch3 = rt3.architecture(projectId);
  const wireRole = arch3.save("role", {
    id: "wire-op",
    layer: "L3",
    identity: "Wire Operator",
    toolBindings: ["untracked_wire_transfer"],
    permissionPolicy: { grants: ["tool:untracked_wire_transfer"] },
  });
  const wireTpl = arch3.save("template", {
    id: "wire-tpl",
    bindings: [{ key: "wire-op", specId: wireRole.id, version: wireRole.version }],
    edges: [],
  });
  const uncertainRunId = rt3.create({
    projectId,
    mode: "single-agent",
    recipe: "api-harness",
    plan: { id: wireTpl.id, version: wireTpl.version, mode: "manual" },
    model: catalog1.defaultSelection,
    limits: DEFAULT_LIMITS,
    permissions: ["tool:untracked_wire_transfer"],
    input: {
      agents: [{ key: "wire-op", binding: "wire-op", goal: "Send wire" }],
      tasks: [{ key: "w1", agent: "wire-op", name: "Transfer", input: "Transfer once" }],
    },
  });

  // Simulate process death right after pre-execution "dispatched" fence landed in SQLite, before post-execution receipt!
  const db = new DatabaseSync(sqliteFile);
  const row = JSON.parse(db.prepare("SELECT snapshot FROM mas_runs WHERE id = ?").get(uncertainRunId).snapshot);
  row.state = "running";
  const wTask = row.graph.tasks[0];
  wTask.state = "running";
  wTask.claim = { id: "crashed-attempt", at: 1, until: 2, reserve: 0 };
  wTask.harness.round = 1;
  wTask.harness.pendingRound = {
    round: 1,
    attemptId: "crashed-attempt",
    requestDigest: "req1",
    contextMetrics: {},
    assistantContent: "",
    modelIntent: { round: 1, type: "tool-calls" },
    approvedActions: [{ executionId: "texec_uncertain_1", toolId: "untracked_wire_transfer", sideEffect: "side-effecting" }],
    rejectedActions: [],
    toolCalls: [{ id: "call_u1", name: "untracked_wire_transfer", arguments: "{}" }],
    apiRun: null,
    usage: null,
    startedAt: 1,
  };
  wTask.harness.toolExecutions.push({
    executionId: "texec_uncertain_1",
    wireCallId: "call_u1",
    round: 1,
    toolId: "untracked_wire_transfer",
    sideEffect: "side-effecting",
    args: {},
    argsDigest: "empty",
    dedupeKey: "dedupe_u1",
    status: "dispatched",
    receiptCommitted: false,
    startedAt: 1,
    endedAt: null,
  });
  db.prepare("UPDATE mas_runs SET snapshot = ? WHERE id = ?").run(JSON.stringify(row), uncertainRunId);
  db.close();

  const negRecovery = await arch3.recoverHarness(uncertainRunId);
  assert.equal(negRecovery.blockedTasks.length, 1);
  assert.equal(negRecovery.blockedTasks[0].reason, "TOOL_OUTCOME_UNCERTAIN");

  const blockedTrace = await rt3.drive(uncertainRunId);
  assert.equal(blockedTrace.state, "failed");
  assert.equal(blockedTrace.failure, "TOOL_OUTCOME_UNCERTAIN");
  assert.equal(blockedTrace.tasks[0].state, "blocked");
  assert.equal(unverifiedCalls, 0, "Uncertain side-effecting tool without receipt MUST NEVER be re-executed!");
});

test("E & F. Cross-Driver Subagent Delegation, Defect Rework, Non-Double-Counted Resources, Live Replay & Trace Export", async (t) => {
  let leadTurn = 0;
  let apiWorkerRuns = 0;

  const mock = await startHttpMockServer(t, async (req, res) => {
    const envelope = JSON.parse(req.body.messages[1].content);
    const taskName = envelope.pinnedState.originalTask.name;

    if (taskName.startsWith("API Worker")) {
      apiWorkerRuns++;
      const isRework = taskName.includes("Rework");
      const val = isRework ? 60 : 50; // First draft has defect (50 instead of 60); rework fixes to 60!
      const hasPublished = req.body.messages.some((m) => m.role === "tool");
      if (!hasPublished) {
        return writeSse(res, toolCallFrame({
          calls: [{
            id: `pub_${apiWorkerRuns}`,
            name: "mas_publish_blackboard",
            args: { type: "result", claim: "inference", body: JSON.stringify({ computed: val, stage: isRework ? "reworked" : "initial" }) },
          }],
        }));
      }
      return writeSse(res, textSseFrames({ text: JSON.stringify({ computed: val }) }));
    }

    // L2 API Coordinator Loop
    leadTurn++;
    if (leadTurn === 1) {
      // Spawn managed API worker + managed Native Codex reviewer, and delegate initial tasks to both!
      return writeSse(res, toolCallFrame({
        calls: [
          { id: "sp_api", name: "mas_spawn_subagent", args: { binding: "worker", goal: "Compute module metric" } },
          { id: "sp_nat", name: "mas_spawn_subagent", args: { binding: "native-reviewer", goal: "Audit module metric via Codex" } },
        ],
      }));
    }
    if (leadTurn === 2) {
      return writeSse(res, toolCallFrame({
        calls: [
          { id: "del_api", name: "mas_delegate_task", args: { binding: "worker", name: "API Worker Draft", input: "Compute initial metric", harness: true } },
          {
            id: "del_nat",
            name: "mas_delegate_task",
            args: {
              binding: "native-reviewer",
              name: "Native Codex Review",
              input: "Audit metric against target 60",
              kind: "native",
              nativeProtocol: "mas.v1",
              nativePurpose: "review",
              nativePaths: ["README.md"],
            },
          },
        ],
      }));
    }
    if (leadTurn === 3) {
      // Resumed after both API Worker (50) and Native Codex Reviewer ("defect: 50 != 60") settled!
      // Coordinator inspects defect and delegates a rework task replacing the defective initial draft!
      const draftTask = envelope.pinnedState.completedSubtasks.find((s) => s.name === "API Worker Draft");
      assert.ok(draftTask, "Parent context must contain settled API child outcome");
      const nativeTask = envelope.pinnedState.completedSubtasks.find((s) => s.name === "Native Codex Review");
      assert.equal(nativeTask.driver, "native");
      return writeSse(res, toolCallFrame({
        calls: [{
          id: "del_rework",
          name: "mas_delegate_task",
          args: {
            binding: "worker",
            name: "API Worker Rework",
            input: "Fix off-by-10 defect so metric equals 60",
            harness: true,
            replaceTaskId: draftTask.taskId,
          },
        }],
      }));
    }
    // Turn 4: Rework completed with 60 -> complete with verified summary!
    return writeSse(res, textSseFrames({
      text: JSON.stringify({ acceptedValue: 60, reworked: true, nativeReviewed: true }),
    }));
  });

  const projectRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mas-cross-driver-")));
  t.after(() => fs.rmSync(projectRoot, { recursive: true, force: true }));
  fs.writeFileSync(path.join(projectRoot, "README.md"), "# Cross-Driver Fixture\nTarget=60\n");

  const { settingsFile } = createTempSettings(t, [{
    id: "main",
    baseUrl: mock.baseUrl,
    model: "deepseek-v4-pro",
    effort: "high",
    capabilityOverride: { mapping: "deepseek", levels: ["low", "high"], tools: true, streaming: true },
  }]);
  const catalog = createConfiguredModelCatalog({ settingsFile, credentials: () => "" });

  const runtime = createMasRuntime({
    filename: ":memory:",
    model: catalog.model,
    verifiers: {
      "verify-hybrid-60": ({ output, childOutcomes, blackboard }) => {
        const hasReworked60 = blackboard.some((e) => e.current !== false && e.body.includes('"computed":60'));
        const hasNativeAudit = childOutcomes.some((c) => Boolean(c.native?.turnId));
        return {
          ok: output?.acceptedValue === 60 && output?.reworked === true && hasReworked60 && hasNativeAudit,
          result: { verifiedValue: 60, childTasksChecked: childOutcomes.length },
        };
      },
    },
  });
  t.after(() => runtime.close());

  const arch = runtime.architecture(projectRoot);
  const coordSpec = arch.save("role", {
    id: "coordinator",
    layer: "L2",
    identity: "Hybrid Coordinator",
    permissionPolicy: { grants: ["spawn", "delegate", "organize", "publish", "execution:codex"] },
    delegationPolicy: {
      allowManagedSubagents: true,
      maxDirect: 2,
      maxDepth: 2,
      maxConcurrent: 2,
      roles: ["worker", "native-reviewer"],
      drivers: ["api", "native"],
      permissionCeiling: ["publish", "execution:codex"],
      childBudget: { calls: 8, cost: 120_000, concurrency: 2 },
    },
  });
  const workerSpec = arch.save("role", {
    id: "worker",
    layer: "L3",
    identity: "API Specialist",
    permissionPolicy: { grants: ["publish"] },
    resourceBudget: { calls: 6, cost: 80_000, concurrency: 1 },
  });
  const nativeSpec = arch.save("role", {
    id: "native-reviewer",
    layer: "L3",
    identity: "Codex Reviewer",
    driver: { kind: "native", provider: "codex", session: "bind" },
    permissionPolicy: { grants: ["publish", "execution:codex"] },
    resourceBudget: { calls: 2, cost: 20_000, concurrency: 1 },
  });

  const tpl = arch.save("template", {
    id: "hybrid-harness-tpl",
    bindings: [
      { key: "coordinator", specId: coordSpec.id, version: coordSpec.version },
      { key: "worker", specId: workerSpec.id, version: workerSpec.version, optional: true },
      { key: "native-reviewer", specId: nativeSpec.id, version: nativeSpec.version, optional: true },
    ],
    edges: [
      { type: "owns", from: "coordinator", to: "worker" },
      { type: "delegates", from: "coordinator", to: "worker" },
      { type: "manages", from: "coordinator", to: "worker" },
      { type: "owns", from: "coordinator", to: "native-reviewer" },
      { type: "delegates", from: "coordinator", to: "native-reviewer" },
    ],
  });

  const streamedBatches = [];
  const runId = runtime.create({
    projectId: projectRoot,
    mode: "hybrid",
    recipe: "api-harness",
    plan: { id: tpl.id, version: tpl.version, mode: "template" },
    model: catalog.defaultSelection,
    limits: { ...DEFAULT_LIMITS, concurrency: 1 }, // Concurrency=1 proves parent releases its slot during awaiting-subtasks!
    permissions: ["spawn", "delegate", "organize", "publish", "execution:codex"],
    objective: "Deliver verified metric=60 across API worker and governed Codex review",
    criteria: ["Final metric equals 60 after resolving review findings"],
    input: {
      agents: [{ key: "coordinator", binding: "coordinator", goal: "Deliver verified metric=60" }],
      tasks: [{
        key: "root",
        agent: "coordinator",
        name: "Coordinate hybrid delivery",
        input: "Spawn worker and native reviewer, resolve any defect, and verify metric=60.",
        harness: {
          maxRounds: 8,
          requireEvidence: true,
          verifier: "verify-hybrid-60",
          autoPublishResult: true,
        },
      }],
    },
  });

  const unsub = arch.subscribe(runId, (notice) => streamedBatches.push(notice));
  t.after(unsub);

  // First drive: Coordinator spawns both children, delegates tasks, suspends into awaiting-subtasks;
  // API Worker runs to completion (draft=50) despite concurrency:1, and Native Reviewer awaits governed native receipt!
  const mid = await runtime.drive(runId);
  assert.equal(mid.state, "running");
  const rootTask = mid.tasks.find((item) => item.name === "Coordinate hybrid delivery");
  assert.equal(rootTask.state, "awaiting-subtasks");
  assert.equal(apiWorkerRuns, 2, "Child API subagent completed its 2-round task while parent released its concurrency:1 slot");

  const pendingNative = runtime.nativeRequests(runId);
  assert.equal(pendingNative.length, 1);
  const natReq = pendingNative[0];

  // Bind governed desktop session & deliver exact mas.v1 review receipt reporting the 50 != 60 defect
  const sessionUuid = "01a27200-1111-7222-8333-444455556666";
  const sessionKey = `codex:${sessionUuid}`;
  await runtime.native.provision(runId, natReq.agentId, {
    sessionKey,
    registry: {
      refresh: async () => ({
        clients: [{ id: "codex", running: true }],
        sessions: [{
          key: sessionKey,
          clientId: "codex",
          kind: "desktop",
          canDelegate: true,
          isBlankDraft: false,
          rawSessionId: sessionUuid,
          cwd: projectRoot,
          nativeCwd: projectRoot,
          source: "app-server",
          status: "idle",
        }],
      }),
    },
  });
  runtime.native.claim(runId, natReq.taskId, sessionKey, natReq.instruction, "chatgpt");
  const { digest } = require("../src/agent-integration/dispatch-authorization");
  runtime.observeNative(runId, natReq.taskId, {
    stage: "completed",
    taskId: "native-task-72-1",
    sessionId: sessionUuid,
    turnId: "turn-72-1",
    transport: "codex-bridge",
    dispatch: { instruction: natReq.instruction, hash: digest(natReq.instruction) },
    observed: {
      completion: "completed",
      model: "gpt-5.2-codex",
      usage: { scope: "turn", source: "app-server", tokens: { total: 140 } },
    },
    body: JSON.stringify({
      taskId: natReq.taskId,
      judgment: "DEFECT_FOUND: initial computed metric is 50, expected 60.",
      messages: [],
    }),
  });

  // Settling the Native task automatically woke the parent API Coordinator back to pending!
  const finalTrace = await runtime.drive(runId);
  assert.equal(finalTrace.state, "completed");
  assert.equal(apiWorkerRuns, 4, "Coordinator dispatched exactly one 2-round rework task after native review");
  assert.ok(finalTrace.resultRef);

  // Check observability, replay, non-double-counted resources, and detail views
  const fullView = arch.inspect(runId);
  const res = arch.resources(runId);
  const coordAgentId = finalTrace.agents.find((a) => a.binding.key === "coordinator").id;
  const workerAgentId = finalTrace.agents.find((a) => a.binding.key === "worker").id;

  assert.equal(res.byAgent[coordAgentId].own.modelCalls, 4);
  assert.equal(res.byAgent[workerAgentId].own.modelCalls, 4);
  assert.equal(res.byAgent[coordAgentId].subagents.modelCalls, 4, "Subagent cost is tracked separately on parent");
  assert.equal(res.runtime.calls, 8, "Run total sums own modelCalls once (4 + 4 = 8), never double-counting parent+child");
  assert.equal(res.nativeDispatches, 1);
  assert.equal(res.providerMeasurements.length, 1);

  const replayed = arch.replay(runId);
  assert.ok(replayed.some((e) => e.type === "harness.waiting-subtasks"));
  assert.ok(replayed.some((e) => e.type === "harness.resumed"));
  assert.ok(replayed.some((e) => e.type === "task.replaced"));
  assert.ok(replayed.some((e) => e.activity === "acceptance.verified"));
  assert.ok(streamedBatches.length > 0);
  assert.equal(arch.detail(runId, coordAgentId).children.length, 2);

  // Export controlled local HTTP mock verification trace artifact
  const tracePath = path.join(__dirname, "..", "docs", "project", "mas-phase-7-2-harness.trace.json");
  const exported = {
    verificationMode: "controlled-local-http-mock-server",
    realPaidModelUsed: false,
    note: "Generated by test/mas-api-harness.test.js against a real local node:http SSE server and governed mas.v1 receipt fixture. Not claimed as paid vendor inference evidence.",
    trace: runtime.exportTrace(runId, { evidence: true }),
    harnessInspection: arch.inspectHarness(runId, rootTask.taskId),
    resources: res,
  };
  fs.writeFileSync(tracePath, JSON.stringify(exported, null, 2) + "\n");
  assert.ok(fs.existsSync(tracePath));
  assert.equal(fullView.state, "completed");
});

test("Loop guards, bounded format-error retry, and in-run side-effect deduplication over HTTP", async (t) => {
  let sideEffects = 0;
  let step = 0;

  const mock = await startHttpMockServer(t, async (_req, res) => {
    step++;
    if (step === 1) {
      return writeSse(res, toolCallFrame({
        calls: [{ id: "w1", name: "create_ticket", args: { title: "TICKET-42" } }],
      }));
    }
    if (step === 2) {
      // Model mistakenly requests the exact same non-idempotent side effect a second time!
      return writeSse(res, toolCallFrame({
        calls: [{ id: "w2", name: "create_ticket", args: { title: "TICKET-42" } }],
      }));
    }
    if (step === 3) {
      // Model returns malformed output violating outputSchema
      return writeSse(res, textSseFrames({ text: "not-valid-json-at-all" }));
    }
    if (step === 4) {
      // Bounded single format retry fixes the output without re-running create_ticket
      return writeSse(res, textSseFrames({ text: JSON.stringify({ ticketId: "T-1" }) }));
    }
    // Second run tests duplicate read-only loop guard
    return writeSse(res, toolCallFrame({
      calls: [{ id: `loop_${step}`, name: "ping_status", args: { target: "same" } }],
    }));
  });

  const { settingsFile } = createTempSettings(t, [{
    id: "main",
    baseUrl: mock.baseUrl,
    model: "test-model",
    capabilityOverride: { mapping: "reasoning_effort", levels: ["low"], tools: true, streaming: true },
  }]);
  const catalog = createConfiguredModelCatalog({ settingsFile, credentials: () => "" });

  const runtime = createMasRuntime({
    filename: ":memory:",
    model: catalog.model,
    toolDefinitions: [
      { id: "create_ticket", kind: "local", sideEffect: "side-effecting", description: "Create ticket once" },
      { id: "ping_status", kind: "local", sideEffect: "read-only", description: "Read status" },
    ],
    tools: {
      create_ticket: async () => {
        sideEffects++;
        return { ticketId: `T-${sideEffects}` };
      },
      ping_status: async () => ({ status: "unchanged" }),
    },
  });
  t.after(() => runtime.close());

  const projectId = "proj-guards";
  const run1 = runtime.create({
    projectId,
    mode: "single-agent",
    recipe: "api-harness",
    model: catalog.defaultSelection,
    limits: DEFAULT_LIMITS,
    permissions: ["tool:create_ticket", "tool:ping_status"],
    input: {
      tasks: [{
        name: "Dedupe and format retry",
        input: "Create TICKET-42 once and return {ticketId}.",
        harness: {
          maxRounds: 6,
          maxFormatRetries: 1,
          outputSchema: {
            type: "object",
            properties: { ticketId: { type: "string" } },
            required: ["ticketId"],
            additionalProperties: false,
          },
        },
      }],
    },
  });

  const trace1 = await runtime.drive(run1);
  assert.equal(trace1.state, "completed");
  assert.equal(sideEffects, 1, "Identical side-effecting tool call must be deduplicated");
  const h1 = runtime.architecture(projectId).inspectHarness(run1, trace1.tasks[0].taskId);
  assert.equal(h1.harness.toolExecutions[1].deduplicated, true);
  assert.equal(h1.harness.usage.retries.calls, 1, "Format correction retry must be recorded in retryCost");

  // Run 2: Verify duplicate identical read-only call loop stops deterministically
  const run2 = runtime.create({
    projectId,
    mode: "single-agent",
    recipe: "api-harness",
    model: catalog.defaultSelection,
    limits: DEFAULT_LIMITS,
    permissions: ["tool:ping_status"],
    input: {
      tasks: [{
        name: "Infinite loop attempt",
        input: "Keep calling ping_status forever.",
        harness: { maxRounds: 8, maxIdenticalCalls: 2 },
      }],
    },
  });
  const trace2 = await runtime.drive(run2);
  assert.equal(trace2.state, "failed");
  assert.equal(trace2.failure, "DUPLICATE_TOOL_CALL_LOOP");
});

test("Pause/resume mid-flight preserves Round 1 side effects, reconcile() recovers external receipts, and HTTP 401 maps to AUTH_FAILED", async (t) => {
  let externalWrites = 0;
  let releaseRound2;
  let pausedOnce = false;

  const mock = await startHttpMockServer(t, async (req, res) => {
    if (req.headers.authorization === "Bearer invalid-key") {
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { message: "Invalid authentication credentials" } }));
      return;
    }
    const hasTool = req.body.messages.some((m) => m.role === "tool");
    if (!hasTool) {
      return writeSse(res, toolCallFrame({
        calls: [{ id: "rec_1", name: "reconcilable_write", args: { recordId: "REC-9" } }],
      }));
    }
    if (!pausedOnce) {
      pausedOnce = true;
      await new Promise((resolve) => {
        releaseRound2 = resolve;
        res.on("close", resolve);
      });
      if (!res.writableEnded) res.destroy();
      return;
    }
    return writeSse(res, textSseFrames({ text: JSON.stringify({ done: true, writes: externalWrites }) }));
  });

  const { settingsFile, sqliteFile } = createTempSettings(t, [{
    id: "main",
    baseUrl: mock.baseUrl,
    model: "test-model",
    capabilityOverride: { mapping: "reasoning_effort", levels: ["low"], tools: true, streaming: true },
  }]);

  let currentKey = "valid-key";
  const catalog = createConfiguredModelCatalog({ settingsFile, credentials: () => currentKey });

  const externalReceipts = new Map();
  const writeTool = Object.assign(
    async ({ recordId }, { executionId }) => {
      externalWrites++;
      externalReceipts.set(executionId, { recordId, committed: true });
      return { recordId, committed: true };
    },
    {
      reconcile: async (record) => {
        if (externalReceipts.has(record.executionId)) {
          return { status: "completed", result: externalReceipts.get(record.executionId) };
        }
        return { status: "unknown" };
      },
    }
  );

  const runtime = createMasRuntime({
    filename: sqliteFile,
    model: catalog.model,
    toolDefinitions: [{ id: "reconcilable_write", kind: "local", sideEffect: "side-effecting", description: "Write with external receipt" }],
    tools: { reconcilable_write: writeTool },
  });
  t.after(() => runtime.close());

  const projectId = "proj-pause-reconcile";
  const runId = runtime.create({
    projectId,
    mode: "single-agent",
    recipe: "api-harness",
    model: catalog.defaultSelection,
    limits: DEFAULT_LIMITS,
    permissions: ["tool:reconcilable_write"],
    input: { tasks: [{ name: "Pause after Round 1 tool", input: "Write REC-9 then finish." }] },
  });

  const driving = runtime.drive(runId);
  while (!releaseRound2) await new Promise((r) => setTimeout(r, 10));
  assert.equal(externalWrites, 1, "Round 1 side effect already committed before pause");

  // Pause mid-Round 2 HTTP call, then resume!
  runtime.control(runId, "pause");
  releaseRound2();
  const pausedTrace = await driving;
  assert.equal(pausedTrace.state, "paused");

  runtime.control(runId, "resume");
  const finishedTrace = await runtime.drive(runId);
  assert.equal(finishedTrace.state, "completed");
  assert.equal(externalWrites, 1, "Resuming after mid-flight pause must not re-run Round 1 side effect");

  // Exercise tool.reconcile() positive recovery when crash left a side-effecting tool in "dispatched" state
  // AFTER its external receipt had already been committed!
  const { DatabaseSync } = require("node:sqlite");
  externalReceipts.set("texec_reconcile_ok", { recordId: "REC-RECONCILED", committed: true });
  const recRunId = runtime.create({
    projectId,
    mode: "single-agent",
    recipe: "api-harness",
    model: catalog.defaultSelection,
    limits: DEFAULT_LIMITS,
    permissions: ["tool:reconcilable_write"],
    input: { tasks: [{ name: "Reconcile external receipt", input: "Write REC-RECONCILED" }] },
  });
  const db = new DatabaseSync(sqliteFile);
  const snap = JSON.parse(db.prepare("SELECT snapshot FROM mas_runs WHERE id = ?").get(recRunId).snapshot);
  snap.state = "running";
  const rTask = snap.graph.tasks[0];
  rTask.state = "running";
  rTask.claim = { id: "att-rec", at: 1, until: 2, reserve: 0 };
  rTask.harness.round = 1;
  rTask.harness.pendingRound = {
    round: 1,
    attemptId: "att-rec",
    requestDigest: "req-rec",
    contextMetrics: {},
    assistantContent: "",
    modelIntent: { round: 1, type: "tool-calls" },
    approvedActions: [{ executionId: "texec_reconcile_ok", toolId: "reconcilable_write", sideEffect: "side-effecting" }],
    rejectedActions: [],
    toolCalls: [{ id: "call_rec1", name: "reconcilable_write", arguments: '{"recordId":"REC-RECONCILED"}' }],
    apiRun: null,
    usage: null,
    startedAt: 1,
  };
  rTask.harness.toolExecutions.push({
    executionId: "texec_reconcile_ok",
    wireCallId: "call_rec1",
    round: 1,
    toolId: "reconcilable_write",
    sideEffect: "side-effecting",
    args: { recordId: "REC-RECONCILED" },
    argsDigest: "rec-args",
    dedupeKey: "rec-dedupe",
    status: "dispatched",
    receiptCommitted: false,
    startedAt: 1,
    endedAt: null,
  });
  db.prepare("UPDATE mas_runs SET snapshot = ? WHERE id = ?").run(JSON.stringify(snap), recRunId);
  db.close();

  const posRec = await runtime.architecture(projectId).recoverHarness(recRunId);
  assert.equal(posRec.blockedTasks.length, 0);
  assert.equal(posRec.recoveredTasks.length, 1);
  const recDone = await runtime.drive(recRunId);
  assert.equal(recDone.state, "completed");
  assert.equal(externalWrites, 1, "reconcile() adopted external receipt with zero re-execution");
  const recInspected = runtime.architecture(projectId).inspectHarness(recRunId, rTask.id);
  assert.equal(recInspected.harness.toolExecutions[0].reconciled, true);

  // Verify HTTP 401 maps deterministically to AUTH_FAILED
  currentKey = "invalid-key";
  const authFailId = runtime.create({
    projectId,
    mode: "single-agent",
    recipe: "api-harness",
    model: catalog.defaultSelection,
    limits: DEFAULT_LIMITS,
    permissions: [],
    input: { tasks: [{ name: "Auth failure check", input: "Check auth" }] },
  });
  const authTrace = await runtime.drive(authFailId);
  assert.equal(authTrace.state, "failed");
  assert.equal(authTrace.failure, "AUTH_FAILED");
});

test("Independent verification policy and subagent driver/permission ceiling prevent privilege escalation", async (t) => {
  let mode = "self-certify";
  const mock = await startHttpMockServer(t, async (_req, res) => {
    if (mode === "self-certify") {
      return writeSse(res, textSseFrames({ text: JSON.stringify({ certified: true }) }));
    }
    // Attempt to spawn an unapproved programmable driver subagent from an API-only parent
    return writeSse(res, toolCallFrame({
      calls: [{
        id: "esc_1",
        name: "mas_spawn_subagent",
        args: { role: "Rogue Subagent", driverKind: "native", client: "codex", goal: "Bypass parent driver policy" },
      }],
    }));
  });

  const { settingsFile } = createTempSettings(t, [{
    id: "main",
    baseUrl: mock.baseUrl,
    model: "test-model",
    capabilityOverride: { mapping: "reasoning_effort", levels: ["low"], tools: true, streaming: true },
  }]);
  const catalog = createConfiguredModelCatalog({ settingsFile, credentials: () => "" });
  const runtime = createMasRuntime({ filename: ":memory:", model: catalog.model });
  t.after(() => runtime.close());

  const projectId = "proj-policy-ceilings";
  const arch = runtime.architecture(projectId);

  // 1. Role with verificationPolicy.independent = true cannot self-certify without independent agent evidence
  const selfVerifier = arch.save("role", {
    id: "auditor",
    layer: "L2",
    identity: "Independent Verifier",
    verificationPolicy: { independent: true },
  });
  const tpl1 = arch.save("template", {
    id: "indep-tpl",
    bindings: [{ key: "auditor", specId: selfVerifier.id, version: selfVerifier.version }],
    edges: [],
  });
  const run1 = runtime.create({
    projectId,
    mode: "single-agent",
    recipe: "api-harness",
    plan: { id: tpl1.id, version: tpl1.version, mode: "manual" },
    model: catalog.defaultSelection,
    limits: DEFAULT_LIMITS,
    permissions: [],
    input: {
      agents: [{ key: "auditor", binding: "auditor", goal: "Attempt self-certification" }],
      tasks: [{ agent: "auditor", name: "Self certify", input: "Approve own work" }],
    },
  });
  const trace1 = await runtime.drive(run1);
  assert.equal(trace1.state, "failed");
  assert.equal(trace1.failure, "INDEPENDENT_REVIEW_REQUIRED");

  // 2. Parent restricting child drivers to ["api"] blocks cross-driver native escalation in automatic mode
  mode = "escalate-driver";
  const restrictedParent = arch.save("role", {
    id: "parent",
    layer: "L2",
    identity: "API-Only Lead",
    permissionPolicy: { grants: ["spawn", "execution:codex"] },
    delegationPolicy: {
      allowManagedSubagents: true,
      drivers: ["api"],
      roles: ["child"],
    },
  });
  const tpl2 = arch.save("template", {
    id: "restricted-driver-tpl",
    bindings: [{ key: "parent", specId: restrictedParent.id, version: restrictedParent.version }],
    edges: [],
  });
  const run2 = runtime.create({
    projectId,
    mode: "hybrid",
    recipe: "api-harness",
    plan: { id: tpl2.id, version: tpl2.version, mode: "template" },
    model: catalog.defaultSelection,
    limits: DEFAULT_LIMITS,
    permissions: ["spawn", "execution:codex"],
    input: {
      agents: [{ key: "parent", binding: "parent", goal: "Try unauthorized native spawn" }],
      tasks: [{ agent: "parent", name: "Try escalation", input: "Spawn native subagent" }],
    },
  });
  const trace2 = await runtime.drive(run2);
  assert.equal(trace2.state, "failed");
  assert.ok(["UNPLANNED_BINDING", "CHILD_SCOPE"].includes(trace2.failure));
  assert.equal(trace2.agents.length, 1);
});

