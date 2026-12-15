"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const { createChatService } = require("../src/chat-service");
const { resolveCapabilities, requestParameters } = require("../src/model-capabilities");
const { sessionProfile, testCompatibleConnection } = require("../src/chat-model-profiles");
const { runAgentTurn } = require("../src/personal-agent-core");
const { streamReply } = require("../src/chat-provider");
const { bindConfiguredModel, createChatGPTPlanProvider } = require("../src/mas/configured-model");
const { createMasRuntime } = require("../src/mas/runtime");
const { experiment, recipes, tools, limits } = require("../src/mas/experiments");

const flash = { baseUrl: "https://api.deepseek.com", model: "deepseek-flash", systemPrompt: "", apiKey: "", clearKey: false };
const messages = [{ role: "user", content: "test" }];
const endpoint = flash.baseUrl + "/chat/completions";
const sse = rows => new Response(rows.map(row => "data: " + JSON.stringify(row) + "\n\n").join(""));
const completion = (content = "OK") => Response.json({ choices: [{ message: { content } }],
  model: "reported-model", usage: { prompt_tokens: 9, completion_tokens: 3, total_tokens: 12 } });

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "effort-test-"));
  t.after(() => fs.rmSync(root, { force: true, recursive: true }));
  const open = () => createChatService({ app: { getPath: () => root } });
  const bind = effort => bindConfiguredModel({ settingsFile: path.join(root, "chat/model.json"), credentials: () => "", effort });
  return { open, bind };
}

test("official mappings distinguish disabled, enabled and omitted, with no implicit compatible aliases", () => {
  for (const model of ["deepseek-flash", "deepseek-v4-flash", "deepseek-v4-pro"]) {
    const cap = resolveCapabilities({ ...flash, model });
    assert.equal(cap.defaultLevel, "high");
    assert.deepEqual(cap.levels, ["none", "low", "high", "max"]);
    assert.equal(cap.vision, model !== "deepseek-v4-pro");
    assert.deepEqual(requestParameters(cap, ""), {});
    assert.deepEqual(requestParameters(cap, "none"), { thinking: { type: "disabled" } });
    for (const level of ["low", "high", "max"]) assert.deepEqual(requestParameters(cap, level),
      { thinking: { type: "enabled" }, reasoning_effort: level });
    assert.throws(() => requestParameters(cap, "medium"));
  }
  const official = resolveCapabilities({ baseUrl: "https://api.openai.com/v1", model: "gpt-5.2" });
  assert.deepEqual(requestParameters(official, "none", 30), { reasoning_effort: "none", max_completion_tokens: 30 });
  for (const profile of [{ ...flash, baseUrl: "https://api.deepseek.com.example" }, { ...flash, model: "deepseek-chat" },
    { baseUrl: "https://gateway.example/v1", model: "gpt-5.2" }]) {
    assert.deepEqual(resolveCapabilities(profile).levels, []);
    assert.throws(() => sessionProfile(profile, "", "high"), { code: "UNSUPPORTED_EFFORT" });
  }
});

test("a compatible endpoint accepts only explicit overrides and the same connection-test mapping", async t => {
  const service = fixture(t).open();
  const input = { ...flash, baseUrl: "https://custom.example/v1", capabilityOverride: {
    levels: ["none", "max"], mapping: "deepseek", tools: false, streaming: false, structuredOutput: true } };
  const profile = service.saveModel(input);
  assert.equal(profile.capabilities.source, "manual");
  assert.equal(profile.capabilities.vision, null);
  assert.throws(() => service.saveModel({ ...input, effort: "low" }));
  assert.throws(() => service.saveModel({ ...input, baseUrl: flash.baseUrl }));
  const bodies = [];
  t.mock.method(globalThis, "fetch", async (_, req) => { bodies.push(JSON.parse(req.body)); return completion(); });
  await testCompatibleConnection({ ...input, effort: "max" });
  await streamReply({ ...profile, endpoint: input.baseUrl + "/chat/completions", messages, reasoningEffort: "max" });
  assert.deepEqual(bodies.map(b => [b.stream, b.reasoning_effort, b.thinking.type]), [[false,"max","enabled"],[false,"max","enabled"]]);
  await assert.rejects(streamReply({ ...profile, endpoint, messages, tools: [{}] }), { code: "TOOLS_UNSUPPORTED" });
  assert.equal(bodies.length, 2);
});

test("metadata narrows capabilities, survives restart and invalidates a stale MAS binding", async t => {
  const { open, bind } = fixture(t);
  const service = open();
  const { id } = service.saveModel({ ...flash, effort: "low" });
  const old = bind();
  const key = "sk-mock-hidden";
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    assert.equal(url.href, flash.baseUrl + "/models");
    assert.equal(opts.body, undefined);
    return Response.json({ data: [{ id: flash.model, input_modalities: ["text"], context_window: 900,
      effort: { supported_levels: ["high", "max"], default_level: "max" }, other: key }, { id: key }] });
  });
  assert.deepEqual(await service.listModels({ id, baseUrl: flash.baseUrl, apiKey: key }), [flash.model]);
  const profile = open().coreModels().profiles[0];
  assert.deepEqual(profile.supportedEfforts, ["none", "high", "max"]);
  assert.equal(profile.effort, "");
  assert.equal(profile.capabilities.vision, false);
  assert.equal(profile.capabilities.defaultLevel, "max");
  assert.equal(profile.capabilities.source, "provider-metadata");
  assert.deepEqual(bind().capabilities, profile.capabilities);
  assert.equal(JSON.stringify(profile).includes(key), false);
  await assert.rejects(old.model({ selection: old.selection, messages }), { code: "PROFILE_CHANGED" });
});

test("single request > chat > profile > vendor across reload and profile replacement", async t => {
  const { open } = fixture(t);
  let service = open();
  const { id } = service.saveModel({ ...flash, effort: "low" });
  const sessionId = service.create().id;
  const bodies = [];
  t.mock.method(globalThis, "fetch", async (_, req) => { bodies.push(JSON.parse(req.body)); return completion(); });
  async function send(effort) {
    service.send("test", { sessionId, effort });
    for (let i = 0; i < 100 && service.isGenerating(); i++) await new Promise(resolve => setImmediate(resolve));
    const message = service.coreSession(sessionId).messages.at(-1);
    assert.equal(message.role, "assistant");
    return message.apiRuns[0];
  }
  service.setModelEffort({ id, sessionId, effort: "max" });
  const run = await send("none");
  assert.equal(run.sentEffort, "none");
  assert.equal(run.effortSource, "request");
  assert.equal(run.confirmedEffort, null);
  assert.equal(run.reportedModel, "reported-model");
  assert.equal(run.usage.total, 12);
  service = open();
  assert.equal(service.coreSession(sessionId).messages.at(-1).apiRuns[0].requestedModel, flash.model);
  assert.equal((await send()).effortSource, "session");
  assert.equal(service.coreModels().profiles[0].effort, "low");
  service.setCoreModel(sessionId, id, "");
  assert.equal((await send()).effortSource, "profile");
  service.saveModel({ ...flash, id, effort: "" });
  assert.equal((await send()).effortSource, "provider");
  assert.deepEqual(bodies.map(b => [b.thinking?.type, b.reasoning_effort]),
    [["disabled", undefined], ["enabled", "max"], ["enabled", "low"], [undefined, undefined]]);
  service.setCoreModel(sessionId, id, "max");
  service.saveModel({ ...flash, id, model: "deepseek-v4-pro", effort: "high" });
  assert.equal(service.activeProfile(service.coreSession(sessionId)).effort, "high");
  assert.throws(() => service.send("bad", { sessionId, effort: "xhigh" }), { code: "UNSUPPORTED_EFFORT" });
  assert.equal(bodies.length, 4);
});

test("streamed reasoning fragments survive two tool continuations only in the wire history", async t => {
  const bodies = [], runs = [];
  t.mock.method(globalThis, "fetch", async (_, req) => {
    bodies.push(JSON.parse(req.body));
    const n = bodies.length;
    if (n === 3) return sse([{ model: "flash-version", reasoning_effort: "high", choices: [{ delta: { content: "OK" }, finish_reason: "stop" }] },
      { choices: [], usage: { total_tokens: 66 } }]);
    return sse([{ choices: [{ delta: { reasoning_content: "private-" } }] },
      { choices: [{ delta: { reasoning_content: String(n), tool_calls: [{ index: 0, id: "call" + n,
        function: { name: "inspect", arguments: JSON.stringify({ n }) } }] }, finish_reason: "tool_calls" }] }]);
  });
  const result = await runAgentTurn({ endpoint, model: flash.model, reasoningEffort: "max", messages, onRun: r => runs.push(r),
    registry: { inspect: { name: "inspect", parameters: { type: "object" }, description: "read", execute: async ({ n }) => ({ n }) } } });
  assert.equal(result.text, "OK");
  assert.equal(bodies.length, 3);
  assert.ok(bodies.every(b => b.thinking.type === "enabled" && b.reasoning_effort === "max"));
  assert.deepEqual(bodies[2].messages.filter(m => m.role === "assistant").map(m => m.reasoning_content), ["private-1", "private-2"]);
  assert.equal(runs[2].confirmedEffort, "high");
  assert.equal(runs[2].sentEffort, "max");
  assert.equal(runs[2].usage.total, 66);
  assert.doesNotMatch(JSON.stringify({ result, runs }), /private-/);
});

test("cancellation stores one sanitized attempt even when stop finishes before fetch rejects", async t => {
  const { open } = fixture(t);
  const service = open();
  service.saveModel({ ...flash, effort: "high" });
  t.mock.method(globalThis, "fetch", (_, { signal }) => new Promise((_, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  }));
  const { id } = service.send("abort");
  assert.throws(() => service.setModelEffort({ sessionId: id, effort: "none" }), { code: "CHAT_BUSY" });
  service.stop({ sessionId: id });
  await new Promise(resolve => setImmediate(resolve));
  const reply = open().coreSession(id).messages.at(-1);
  assert.equal(reply.status, "stopped");
  assert.equal(reply.apiRuns.length, 1);
  assert.equal(reply.apiRuns[0].error, "CANCELLED");
});

test("MAS uses the same model profile, records one usage and keeps errors free of secrets", async t => {
  const { open, bind } = fixture(t);
  open().saveModel({ ...flash, effort: "high" });
  const binding = bind("none");
  const bodies = [];
  t.mock.method(globalThis, "fetch", async (_, req) => {
    bodies.push(JSON.parse(req.body));
    return bodies.length === 1 ? completion('{"cedar":35,"willow":20,"total":55}') : new Response("sk-secret", { status: 403 });
  });
  const runtime = createMasRuntime({ filename: ":memory:", recipes, tools, model: binding.model });
  t.after(() => runtime.close());
  const architecture = runtime.architecture(os.tmpdir());
  const driver = { kind: "api", profileId: binding.selection.profileId, model: flash.model };
  assert.deepEqual(architecture.capabilities(driver).modelCapabilities, binding.capabilities);
  assert.equal(architecture.capabilities(driver).features.selectEffort.status, "declared");
  assert.equal(architecture.capabilities({ ...driver, profileId: "other" }).features.selectEffort.status, "unknown");
  for (const expected of [null, "HTTP_403"]) {
    const id = runtime.create({ projectId: os.tmpdir(), ...experiment.single, limits, model: binding.selection });
    await runtime.drive(id);
    const trace = runtime.exportTrace(id);
    const records = trace.events.filter(e => e.apiRun);
    assert.equal(records.length, 1);
    const { apiRun } = records[0];
    assert.equal(apiRun.error, expected);
    assert.equal(apiRun.sentEffort, "none");
    assert.equal(apiRun.confirmedEffort, null);
    assert.doesNotMatch(JSON.stringify(trace), /sk-secret/);
    if (!expected) {
      assert.equal(trace.state, "completed");
      assert.equal(trace.usage.knownTokens, 12);
      assert.equal(apiRun.reportedModel, "reported-model");
    } else assert.equal(trace.state, "failed");
  }
  assert.ok(bodies.every(b => b.thinking.type === "disabled" && !b.reasoning_effort && b.max_tokens === limits.outputTokens));
});

test("plan preview rejects missing consent, changed workspace and hard caps, with no key fallback", async t => {
  t.mock.method(globalThis, "fetch", () => assert.fail("no network"));
  assert.deepEqual(await createChatGPTPlanProvider().status(), { connected: false, reason: "PLAN_NOT_CONNECTED" });
  const calls = [];
  const grant = { clientId: "test", hostId: "host", subject: "user", workspaceId: "one", idTokenVerified: true,
    scopes: ["openid"], expiresAt: Date.now() + 60000, fetch: async (url, options) => {
      calls.push([url, options]);
      if (options.method === "GET") return Response.json({ models: [{ slug: "hidden" }, { slug: "visible", visibility: "list" }] });
      return sse([{ type: "response.output_text.delta", delta: "ok" },
        { type: "response.completed", response: { status: "completed", model: "observed", usage: { total_tokens: 8 } } }]);
    } };
  const provider = createChatGPTPlanProvider({ getVerifiedGrant: () => grant });
  await assert.rejects(provider.listModels(), { code: "PLAN_PERMISSION_REQUIRED" });
  grant.scopes.push("chatgpt.tokens.use.direct");
  const models = await provider.listModels();
  assert.deepEqual(models.map(m => m.model), ["visible"]);
  const { selection } = models[0];
  await assert.rejects(provider.model({ selection, messages, maxOutputTokens: 64 }), { code: "PLAN_HARD_LIMIT_UNSUPPORTED" });
  const result = await provider.model({ selection, messages: [{ role: "system", content: "task" }, ...messages] });
  assert.equal(result.content, "ok");
  assert.equal(result.apiRun.usage.total, 8);
  assert.deepEqual(calls.map(c => c[0]), ["https://api.openai.com/v1/models", "https://api.openai.com/v1/responses"]);
  assert.deepEqual(JSON.parse(calls[1][1].body), { model: "visible", input: [{ role: "developer", content: "task" }, ...messages],
    stream: true, store: false });
  grant.workspaceId = "two";
  await assert.rejects(provider.model({ selection, messages }), { code: "PLAN_SELECTION_CHANGED" });
  assert.equal(calls.length, 2);
});
