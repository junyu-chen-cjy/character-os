"use strict";

const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const path = require("node:path");
const { runAgentTurn } = require("../../../src/personal-agent-core");
const { streamReply } = require("../../../src/chat-provider");

async function main() {
  const mock = spawn(process.execPath, [path.join(__dirname, "mock-openai-sse.js")], {
    env: { ...process.env, MOCK_SSE_PORT: "0" },
    stdio: ["ignore", "pipe", "inherit"],
  });
  const exited = once(mock, "exit");
  const deadline = AbortSignal.timeout(15000);
  try {
    const [ready] = await once(mock.stdout, "data", { signal: deadline });
    const baseUrl = ready.toString().match(/MOCK_SSE_READY (http:\/\/127\.0\.0\.1:\d+\/v1)/)?.[1];
    assert.ok(baseUrl);
    const endpoint = baseUrl + "/chat/completions";
    const models = await fetch(baseUrl + "/models", { signal: deadline });
    assert.equal((await models.json()).data.length, 2);

    let sideEffects = 0;
    let confirmations = 0;
    let rounds = 0;
    let chunks = 0;
    const model = "gpt-5.2";
    const turn = await runAgentTurn({
      endpoint, model, signal: deadline,
      messages: [{ role: "user", content: "Render a sample [CONFIRM-DEMO]" }],
      registry: {
        get_quota: { execute: async () => ({ status: "ok", services: [] }) },
        create_project: {
          prepareConfirmation: async () => ({ confirm: { action: "create_project" } }),
          execute: async () => { sideEffects += 1; return { status: "ok" }; },
        },
      },
      requestConfirmation: async () => { confirmations += 1; return false; },
      streamReplyFn: async (options) => { rounds += 1; return streamReply(options); },
      onDelta: () => { chunks += 1; },
    });
    assert.equal(confirmations, 1);
    assert.equal(sideEffects, 0);
    assert.equal(rounds, 2);
    assert.ok(chunks > 1);
    assert.match(turn.text, /\$\$[\s\S]+?```typescript[\s\S]+?\|/);

    const cancel = new AbortController();
    await assert.rejects(streamReply({
      endpoint, model,
      messages: [{ role: "user", content: "Stream an example" }],
      signal: AbortSignal.any([deadline, cancel.signal]),
      onDelta: () => cancel.abort(),
    }));
    assert.ok(cancel.signal.aborted);
    console.log("PASS: model listing, streaming, tool cancellation, round count and abort");
  } finally {
    mock.kill("SIGTERM");
    await exited;
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
