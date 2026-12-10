"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { Readable } = require("node:stream");

const { ChatError, streamReply } = require("../src/chat-provider");
const { runAgentTurn } = require("../src/personal-agent-core");

describe("Phase B1: chat-provider tool_calls streaming & Agent Core loop", () => {
  it("parses streamed OpenAI tool_calls deltas across chunks", async () => {
    let seenBody = null;
    const origFetch = global.fetch;
    global.fetch = async (_url, opts) => {
      seenBody = JSON.parse(opts.body);
      const chunks = [
        'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","type":"function","function":{"name":"search_files","arguments":"{\\"query\\":"}}]}}]}\n\n',
        'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"\\"AlphaZero\\"}"}}]}}]}\n\n',
        'data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}]}\n\n',
        "data: [DONE]\n\n",
      ];
      return {
        ok: true,
        status: 200,
        headers: new Headers({ "content-type": "text/event-stream" }),
        body: Readable.from(chunks.map((c) => Buffer.from(c, "utf8"))),
      };
    };
    try {
      const result = await streamReply({
        endpoint: "http://127.0.0.1:11434/v1/chat/completions",
        model: "gpt-4.1-mini",
        apiKey: "",
        messages: [{ role: "user", content: "find AlphaZero" }],
        tools: [{ type: "function", function: { name: "search_files", parameters: { type: "object" } } }],
        onDelta: () => {},
      });
      assert.equal(seenBody.tools.length, 1);
      assert.equal(result.toolCalls.length, 1);
      assert.equal(result.toolCalls[0].id, "call_1");
      assert.equal(result.toolCalls[0].function.name, "search_files");
      assert.equal(result.toolCalls[0].function.arguments, '{"query":"AlphaZero"}');
    } finally {
      global.fetch = origFetch;
    }
  });

  it("executes registered tools, returns results to model, and completes final reply", async () => {
    const calls = [];
    const stepsLog = [];
    let turn = 0;
    const fakeStream = async ({ messages, tools, onDelta }) => {
      turn += 1;
      assert.ok(Array.isArray(tools) && tools.length === 1);
      if (turn === 1) {
        return {
          content: "",
          toolCalls: [{
            id: "tc-1",
            type: "function",
            function: { name: "get_quota", arguments: '{"service":"codex"}' },
          }],
        };
      }
      const toolMsg = messages.find((m) => m.role === "tool" && m.tool_call_id === "tc-1");
      assert.ok(toolMsg && toolMsg.content.includes('"remaining":72'));
      onDelta("Codex 剩余 72%。");
      return { content: "Codex 剩余 72%。", toolCalls: [] };
    };

    const res = await runAgentTurn({
      endpoint: "http://127.0.0.1/v1/chat/completions",
      model: "test-model",
      apiKey: "",
      messages: [{ role: "user", content: "Codex quota?" }],
      registry: {
        get_quota: {
          name: "get_quota",
          description: "Read quota",
          parameters: { type: "object" },
          execute: async (args) => {
            calls.push(args);
            return { status: "ok", remaining: 72 };
          },
        },
      },
      onStep: (s) => stepsLog.push(s),
      streamReplyFn: fakeStream,
    });

    assert.equal(calls.length, 1);
    assert.equal(calls[0].service, "codex");
    assert.equal(res.text, "Codex 剩余 72%。");
    assert.equal(stepsLog[stepsLog.length - 1][0].status, "done");
  });

  it("lets a failed required lookup recover with a distinct read and skips exact invalid repeats", async () => {
    let rounds = 0;
    let invalidCalls = 0;
    const call = (id, name) => ({ id, type: "function", function: { name, arguments: "{}" } });
    const answer = await runAgentTurn({
      messages: [{ role: "user", content: "Find the actual range" }],
      requiredReadTool: "range",
      registry: {
        range: { name: "range", retryRead: true, execute: async () => {
          invalidCalls++;
          return { status: "error", code: "invalid_time_range", error: "Supply exact bounds." };
        } },
        fallback: { name: "fallback", retryRead: true, execute: async () => ({ status: "ok", observedRange: true }) },
      },
      streamReplyFn: async ({ messages, toolChoice, onDelta }) => {
        if (++rounds === 1) {
          assert.equal(toolChoice.function.name, "range");
          return { toolCalls: [call("a", "range")] };
        }
        assert.equal(toolChoice, undefined);
        if (rounds === 2) return { toolCalls: [call("b", "range"), call("c", "fallback")] };
        assert.equal(JSON.parse(messages.at(-1).content).observedRange, true);
        onDelta("Verified range");
        return { content: "Verified range" };
      },
    });
    assert.equal(invalidCalls, 1);
    assert.equal(answer.text, "Verified range");
    assert.equal(answer.readEvidenceMissing, undefined);
  });

  it("resumes an excerpt lookup with an explicit grant and discards pending approval narration", async () => {
    let round = 0;
    let visible = "";
    let approvals = 0;
    const result = await runAgentTurn({
      messages: [{ role: "user", content: "Read their answer" }],
      registry: { read_session_history: { name: "read_session_history", description: "Read an excerpt",
        prepareConfirmation: () => ({ confirm: { action: "share_excerpt", message: "Native reply" } }),
        execute: (_args, ctx) => ({ status: "ok", excerpt: ctx.confirmation.message }) } },
      onDelta: text => { visible += text; },
      onDiscardDelta: text => { visible = text; },
      requestConfirmation: () => { approvals++; return true; },
      streamReplyFn: async ({ messages, onDelta }) => {
        if (++round === 1) {
          onDelta("Waiting for approval.");
          return { content: "Waiting for approval.", toolCalls: [{ id: "excerpt", function: { name: "read_session_history" } }] };
        }
        assert.equal(messages.at(-2).content, null);
        assert.equal(messages.at(-1).tool_call_id, "excerpt");
        assert.deepEqual(JSON.parse(messages.at(-1).content), { status: "ok", excerpt: "Native reply", excerptApproval: "granted" });
        onDelta("Native reply");
        return { content: "Native reply" };
      },
    });
    assert.equal(approvals, 1);
    assert.equal(visible, "Native reply");
    assert.equal(result.text, "Native reply");
  });

  it("falls back gracefully and flags toolsUnsupported when endpoint rejects tools", async () => {
    let calls = 0;
    const res = await runAgentTurn({
      endpoint: "http://127.0.0.1/v1/chat/completions",
      model: "no-tools-model",
      apiKey: "",
      messages: [{ role: "user", content: "hi" }],
      registry: {
        get_quota: { name: "get_quota", description: "q", execute: async () => ({}) },
      },
      streamReplyFn: async ({ tools, onDelta }) => {
        calls += 1;
        if (tools) throw new ChatError("400", { code: "TOOLS_UNSUPPORTED", httpStatus: 400 });
        onDelta("Plain reply");
        return { content: "Plain reply", toolCalls: [] };
      },
    });
    assert.equal(calls, 2);
    assert.equal(res.toolsUnsupported, true);
    assert.equal(res.text, "Plain reply");
  });

  it("stops subsequent tool execution immediately when aborted and respects confirmation gates", async () => {
    const controller = new AbortController();
    let executedSecond = false;
    await assert.rejects(
      runAgentTurn({
        endpoint: "http://127.0.0.1/v1/chat/completions",
        model: "m",
        apiKey: "",
        messages: [{ role: "user", content: "run two" }],
        signal: controller.signal,
        registry: {
          t1: {
            name: "t1",
            description: "t1",
            execute: async () => {
              controller.abort();
              return { status: "ok" };
            },
          },
          t2: {
            name: "t2",
            description: "t2",
            execute: async () => {
              executedSecond = true;
              return { status: "ok" };
            },
          },
        },
        streamReplyFn: async () => ({
          content: "",
          toolCalls: [
            { id: "c1", type: "function", function: { name: "t1", arguments: "{}" } },
            { id: "c2", type: "function", function: { name: "t2", arguments: "{}" } },
          ],
        }),
      }),
      (err) => err instanceof ChatError && err.code === "ABORTED"
    );
    assert.equal(executedSecond, false);

    // Confirmation decline prevents execution
    let mutated = false;
    const declinedRes = await runAgentTurn({
      endpoint: "http://127.0.0.1/v1/chat/completions",
      model: "m",
      apiKey: "",
      messages: [{ role: "user", content: "send" }],
      requestConfirmation: async () => false,
      registry: {
        send_agent_message: {
          name: "send_agent_message",
          description: "send",
          prepareConfirmation: async () => ({ confirm: { title: "Confirm send" } }),
          execute: async () => { mutated = true; return { status: "sent" }; },
        },
      },
      streamReplyFn: async ({ messages, onDelta }) => {
        if (messages.some((m) => m.role === "tool")) {
          onDelta("Cancelled as requested.");
          return { content: "Cancelled as requested.", toolCalls: [] };
        }
        return {
          content: "",
          toolCalls: [{ id: "s1", type: "function", function: { name: "send_agent_message", arguments: "{}" } }],
        };
      },
    });
    assert.equal(mutated, false);
    assert.equal(declinedRes.text, "Cancelled as requested.");
  });

  it("executes only the selected target and edited prompt confirmed by the user", async () => {
    let execution;
    await runAgentTurn({
      endpoint: "http://127.0.0.1/v1/chat/completions",
      model: "m",
      apiKey: "",
      messages: [{ role: "user", content: "Original request" }],
      requestConfirmation: async () => ({ sessionKey: "test-b", message: "  approved edit  " }),
      registry: {
        send_agent_message: {
          name: "send_agent_message",
          description: "send",
          prepareConfirmation: () => ({ confirm: {
            action: "send_agent_message", message: "draft",
            choices: [{ sessionKey: "test-a" }, { sessionKey: "test-b", client: "antigravity" }],
          } }),
          execute: async (_args, ctx) => { execution = ctx; return { status: "ok" }; },
        },
      },
      streamReplyFn: async ({ messages }) => ({
        content: "",
        toolCalls: messages.some(m => m.role === "tool") ? [] : [
          { id: "send-1", function: { name: "send_agent_message", arguments: "{}" } },
        ],
      }),
    });
    assert.equal(execution.originalRequest, "Original request");
    assert.equal(execution.confirmation.sessionKey, "test-b");
    assert.equal(execution.confirmation.client, "antigravity");
    assert.equal(execution.confirmation.message, "  approved edit  ");
  });

});

it("passes the selected profile's optional reasoning effort to the model request", async () => {
  let payload;
  await runAgentTurn({
    endpoint: "http://127.0.0.1/v1/chat/completions",
    model: "local-model",
    reasoningEffort: "medium",
    apiKey: "",
    messages: [{ role: "user", content: "test" }],
    streamReplyFn: async request => {
      payload = request;
      return { toolCalls: [] };
    },
  });
  assert.equal(payload.model, "local-model");
  assert.equal(payload.reasoningEffort, "medium");
});

it("shows one delegation confirmation per request and scopes the next request to its own client", async () => {
  const sent = [];
  const confirmations = [];
  const registry = {
    send_agent_message: {
      name: "send_agent_message",
      description: "Send a message",
      parameters: { type: "object" },
      prepareConfirmation: async args => ({ confirm: { action: "send_agent_message", client: args.client, message: args.message } }),
      execute: async (_args, ctx) => { sent.push(ctx.confirmation); return { status: "ok" }; },
    },
  };
  async function turn(client, approve) {
    let round = 0;
    const args = JSON.stringify({ client, message: "only " + client });
    await runAgentTurn({
      endpoint: "http://127.0.0.1/v1/chat/completions", model: "test", apiKey: "", registry,
      messages: [{ role: "user", content: "Send to " + client }],
      requestConfirmation: async (_id, confirmation) => { confirmations.push(confirmation.client); return approve; },
      streamReplyFn: async () => round++ ? { content: "Done.", toolCalls: [] } : { content: "", toolCalls:
        ["first", "duplicate"].map(id => ({ id, function: { name: "send_agent_message", arguments: args } })) },
    });
  }
  await turn("codex", false);
  await turn("antigravity", true);
  assert.deepEqual(confirmations, ["codex", "antigravity"]);
  assert.deepEqual(sent.map(({ client, message }) => ({ client, message })),
    [{ client: "antigravity", message: "only antigravity" }]);
});
