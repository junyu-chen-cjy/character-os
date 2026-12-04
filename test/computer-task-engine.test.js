"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createComputerTaskEngine } = require("../src/computer-use/task-engine");

function harness({ decline = false, controller = new AbortController(), fail = "" } = {}) {
  const actions = [];
  const approved = [];
  const requests = [];
  const stages = [];
  const driver = {
    async begin({ bundleId }) {
      return {
        async run(action, args) {
          actions.push([bundleId, action, args]);
          if (action === fail) {
            controller.abort();
            const error = new Error("stopped");
            error.name = "AbortError";
            throw error;
          }
          if (action === "calculator_read") return { value: args.preflight ? "0" : "8192", verification: "display" };
          return { value: args.text, verification: "confirmed" };
        },
        async close() {},
      };
    },
  };
  const engine = createComputerTaskEngine({
    driver, isEnabled: () => true, permission: () => ({ accessibility: true }),
    async stream(options) {
      requests.push(options);
      // A model's guess can never introduce another app or its own text.
      return { toolCalls: [{ function: { name: "plan_desktop_task", arguments: '{"text":"not the goal"}' } }] };
    },
  });
  return {
    actions, requests, approved, stages,
    run(goal) {
      return engine.run({
        intent: engine.resolve(goal), goal, language: "zh", signal: controller.signal,
        endpoint: "https://api.deepseek.com/v1/chat/completions", model: "fake",
        requestConfirmation: (card) => { approved.push(card); return !decline; },
        onProgress: (state) => stages.push(state),
      });
    },
  };
}

test("Calculator acts in one approved scope, reads the display and reports the measured result", async () => {
  const h = harness();
  const goal = "打开计算器，依次点击 128、乘号、64、等号，并读取最终结果。";
  const result = await h.run(goal);
  assert.equal(result.stage, "verified");
  assert.match(result.text, /8192/);
  assert.equal(result.task.modelRequests, 1);
  assert.equal(result.task.observations, 2);
  assert.equal(h.approved.length, 1);
  assert.equal(h.actions.filter(([, name]) => name === "calculator_key").map(([, , arg]) => arg.key).join(""), "128*64=");
  assert.deepEqual(h.requests[0].messages.map((m) => m.role), ["system", "user"]);
  assert.equal(h.requests[0].messages[1].content, goal);
});

test("a fresh QQ goal has its own driver scope and sends neither old tasks nor draft state to the model", async () => {
  const h = harness();
  const calc = await h.run("打开计算器，点击 128 × 64，读取结果。");
  const qq = await h.run("在 QQ 测试会话中输入 hello，不发送。");
  assert.equal(qq.stage, "verified");
  assert.notEqual(calc.task.id, qq.task.id);
  assert.equal(h.requests.length, 2);
  assert.doesNotMatch(JSON.stringify(h.requests[1].messages), /128|8192|not the goal/);
  const final = h.actions.slice(-3);
  assert.deepEqual(final.map((entry) => entry.slice(0, 2)), [
    ["com.tencent.qq", "open"], ["com.tencent.qq", "qq_draft"], ["com.tencent.qq", "qq_read"],
  ]);
  assert.equal(final[1][2].text, "hello");
});

test("decline skips the driver, and stop fences the remainder of a batch", async () => {
  const goal = "打开 TextEdit，新建空白文档，输入 Hello, Character OS!，读取并验证内容，不保存文件。";
  const denied = harness({ decline: true });
  assert.equal((await denied.run(goal)).stage, "cancelled");
  assert.equal(denied.actions.length, 0);
  const stopped = harness({ fail: "new_document" });
  assert.equal((await stopped.run(goal)).stage, "cancelled");
  assert.deepEqual(stopped.actions.map(([, name]) => name), ["open", "new_document"]);
});
