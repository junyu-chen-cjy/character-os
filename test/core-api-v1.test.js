"use strict";

const assert = require("node:assert/strict");
const { once } = require("node:events");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { createCoreApi } = require("../src/core-api");
const { createIdempotency, provisionCredential } = require("../src/core-api-access");
const { createChatService } = require("../src/chat-service");
const { createDelegatedTasks } = require("../src/agent-integration/delegated-tasks");
const { createCoreClient } = require("../scripts/core-api-client");

test("durable Core API reservations replay completed receipts and fence uncertain operations", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "character-api-ledger-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const first = createIdempotency(root);
  const request = { operation: "send", body: { text: "private request", other: "data" } };
  let calls = 0;
  const run = () => { calls++; return { status: 202, data: { id: "message" } }; };
  const pair = await Promise.all([first.run("client", "stable-request-0001", request, run),
    first.run("client", "stable-request-0001", { ...request, body: { other: "data", text: "private request" } }, run)]);
  assert.equal(calls, 1);
  assert.deepEqual(pair.map(row => row.replayed), [false, true]);
  assert.doesNotMatch(fs.readFileSync(path.join(root, "operations.json"), "utf8"), /private request/);
  await assert.rejects(first.run("client", "stable-request-0001", { ...request, body: {} }, run), { code: "IDEMPOTENCY_CONFLICT" });
  await assert.rejects(first.run("client", "stable-request-0002", request, () => { throw Error("interrupted"); }), /interrupted/);
  const restarted = createIdempotency(root);
  assert.equal((await restarted.run("client", "stable-request-0001", request, run)).replayed, true);
  await assert.rejects(restarted.run("client", "stable-request-0002", request, run), { code: "OUTCOME_UNKNOWN" });
  assert.equal(calls, 1);
});

test("Core API and Studio services share chat and confirmation state over the local transport", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "character-api-http-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const directory = path.join(root, "core-api-v1");
  provisionCredential(directory, ["read", "chat", "prepare", "approve"]);
  let api;
  const tasks = createDelegatedTasks({ file: path.join(root, "tasks.json"), onChange: (task, previous) => api.taskChanged(task, previous) });
  const tools = {
    prepare_autonomous_goal: {
      persistedConfirmation: true,
      prepareConfirmation: (args, ctx) => {
        assert.equal(ctx.autonomousRequested, true);
        assert.equal(args.local_checks, false);
        return { confirm: { action: "autonomous_goal", message: "Review in scope", goalScope: { budget: { minutes: 5 } } } };
      },
      execute(_args, { chatOrigin }) {
        assert.equal(tasks.getApproval(chatOrigin.planId).source, "core_api_confirmation");
        tasks.append({ kind: "goal", taskId: "goal:" + chatOrigin.planId, chatOrigin, stage: "completed", artifacts: [] });
        return { status: "ok", message: "Observed result" };
      },
    },
  };
  const chat = createChatService({
    app: { getPath: () => root }, toolsRegistry: tools, approvalStore: tasks,
    safeStorage: { isEncryptionAvailable: () => true, encryptString: () => Buffer.from("credential"), decryptString: () => "model-secret" },
  });
  chat.saveModel({ name: "Fixture", baseUrl: "https://fixture.test", model: "fixture", systemPrompt: "hidden system prompt",
    apiKey: "credential", clearKey: false, effort: "low",
    capabilityOverride: { mapping: "reasoning_effort", levels: ["low", "high", "max"] } });
  const realFetch = globalThis.fetch;
  let modelCalls = 0;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    if (!String(url).startsWith("https://fixture.test/")) return realFetch(url, options);
    modelCalls++;
    if (modelCalls === 1) assert.equal(JSON.parse(options.body).reasoning_effort, "max");
    assert.equal(options.headers.Authorization, "Bearer model-secret");
    const line = text => "data: " + JSON.stringify({ choices: [{ delta: { content: text } }] }) + "\n\n";
    return new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(Buffer.from(line("first")));
        setTimeout(() => {
          controller.enqueue(Buffer.from(line(" reply") + "data: [DONE]\n\n"));
          controller.close();
        }, 10);
      },
    }));
  });
  api = createCoreApi({
    directory, chat, tasks, tools, telemetry: { subscribe: () => () => {} },
    registry: { refresh: async () => ({ sessions: [] }) },
    getHookSessions: () => [
      { id: "local-session", agentId: "codex", displayTitle: "Local session", profileId: "local" },
      { id: "remote-session", agentId: "codex", displayTitle: "Remote session", profileId: "remote-test" },
    ],
  });
  const server = http.createServer(api.handle);
  t.after(() => { api.close(); server.closeAllConnections(); server.close(); });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = server.address().port;
  const client = createCoreClient({ port, userData: root });
  const rootUrl = "http://127.0.0.1:" + port + "/api/v1/";
  assert.equal((await fetch(rootUrl)).status, 401);
  assert.equal((await fetch(rootUrl, { headers: { Origin: "https://fixture.test" } })).status, 403);
  await assert.rejects(client.request("GET", "/memory"), { status: 403, code: "SCOPE_REQUIRED" });
  const sessions = (await client.request("GET", "/agents/sessions")).data.items;
  assert.deepEqual(sessions, [{ id: "local-session", agentId: "codex", title: "Local session", kind: "hook" }]);
  const model = (await client.request("GET", "/models")).data.profiles[0];
  assert.equal(model.model, "fixture");
  assert.equal(model.systemPrompt, undefined);
  assert.equal(model.baseUrl, undefined);
  assert.equal(model.encryptedKey, undefined);
  const chatId = (await client.request("POST", "/chats", { body: { title: "Transport test" } })).data.chatId;
  assert.equal(chat.findSession(chatId).title, "Transport test");
  const messageRoute = "/chats/" + chatId + "/messages";
  assert.deepEqual(model.supportedEfforts, ["low", "high", "max"]);
  const chatRoute = "/chats/" + chatId;
  await client.request("PATCH", chatRoute + "/model", { body: { profileId: model.id, effort: "high" } });
  assert.deepEqual((await client.request("GET", chatRoute)).data.model.supportedEfforts, model.supportedEfforts);
  await assert.rejects(client.request("POST", messageRoute, { body: { text: "invalid", effort: "xhigh" } }),
    { code: "UNSUPPORTED_EFFORT" });
  const body = { text: "Say something short.", effort: "max" };
  const key = "stream-acceptance-01";
  const cursor = (await client.request("GET", "/chats/" + chatId)).cursor;
  const [sent, retry] = await Promise.all([client.request("POST", messageRoute, { body, key }), client.request("POST", messageRoute, { body, key })]);
  assert.equal(sent.data.userMessageId, retry.data.userMessageId);
  assert.equal(Number(sent.replayed) + Number(retry.replayed), 1);
  let text = "";
  for await (const frame of client.events({ cursor, signal: AbortSignal.timeout(3000) })) {
    if (frame.event === "chat.stream") text = frame.data.data.text;
    if (frame.data.data?.reason === "stream-finished") break;
  }
  assert.match(text, /^first/);
  assert.equal(modelCalls, 1);
  assert.equal((await client.request("GET", messageRoute)).data.items[0].text, "first reply");
  assert.equal((await client.request("GET", chatRoute)).data.model.sessionEffort, "high");
  assert.equal((await client.request("GET", "/models")).data.profiles[0].effort, "low");

  const project = { chatId, goal: "Read just the fixture", project: root, success: "Report one line", client: "codex",
    session_key: "codex:fixture", verify_paths: ["README.md"] };
  const route = "/chats/" + chatId + "/plan";
  const decide = (plan, approve, key) => client.request("POST", "/chats/" + chatId + "/plans/" + plan.id + "/decision",
    { body: { version: plan.version, approved: approve }, key });
  await client.request("POST", "/projects", { body: project });
  const cancelled = (await client.request("GET", route)).data;
  assert.equal(chat.findSession(chatId).pendingPlan.id, cancelled.id);
  await assert.rejects(client.request("POST", messageRoute, { body: { text: "approve" } }), { code: "PLAN_REQUIRED" });
  await assert.rejects(decide({ ...cancelled, version: "0".repeat(64) }, true), { code: "PLAN_STALE" });
  assert.equal((await decide(cancelled, false)).data.decision, "cancelled");
  assert.equal(tasks.listGoals().length, 0);
  await client.request("POST", "/projects", { body: project });
  const current = await client.request("GET", route);
  const accepted = await decide(current.data, true, "approve-once-fixture");
  assert.equal((await decide(current.data, true, "approve-once-fixture")).replayed, true);
  await assert.rejects(decide(current.data, true), { code: "PLAN_DECIDED" });
  for await (const frame of client.events({ cursor: current.cursor, signal: AbortSignal.timeout(3000) })) {
    if (frame.event === "project.completed") {
      assert.equal(frame.data.object.id, accepted.data.projectId);
      break;
    }
  }
  assert.equal(tasks.listGoals().length, 1);
  assert.equal((await client.request("GET", "/projects/" + encodeURIComponent(accepted.data.projectId))).data.stage, "completed");
});
