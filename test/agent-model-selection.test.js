"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { cleanModelPickerLabel, matchesModel, splitModelLabel } = require("../src/agent-integration/model-selection");

test("matches exact model IDs and native Codex/Antigravity effort labels", () => {
  assert.deepEqual(splitModelLabel("GPT-5.6 Luna 轻度"), { model: "GPT-5.6 Luna", effort: "low" });
  assert.deepEqual(splitModelLabel("GPT-6.2 Sol 标准"), { model: "GPT-6.2 Sol", effort: "medium" });
  assert.equal(matchesModel({ model: "gpt-6.2-sol", effort: "medium" }, splitModelLabel("GPT-6.2 Sol 中")), true);
  assert.deepEqual(splitModelLabel("Gemini 4 Neon Extra High"), { model: "Gemini 4 Neon", effort: "xhigh" });
  assert.deepEqual(splitModelLabel("Claude Sonnet 5.5 (Thinking)"), { model: "Claude Sonnet 5.5", effort: "thinking" });
  const wanted = { model: "gpt-5.6-luna", effort: "low" };
  assert.equal(matchesModel(wanted, splitModelLabel("GPT-5.6 Luna 轻度")), true);
  assert.equal(matchesModel(wanted, splitModelLabel("GPT-6 Luna 轻度")), false);
  assert.equal(matchesModel(wanted, splitModelLabel("GPT-5.6 Luna 中度")), false);
  assert.equal(matchesModel({ effort: "typo" }, splitModelLabel("GPT-5.6 Luna")), false);
});

test("strips Antigravity status suffixes and picker UI badges without relaxing strict matching", () => {
  assert.deepEqual(
    splitModelLabel("Gemini 4 Neon Extra High. Applies to /btw and messages sent after this turn"),
    { model: "Gemini 4 Neon", effort: "xhigh" }
  );
  assert.deepEqual(
    splitModelLabel("Gemini 4 Neon 中等。适用于后续发送的消息"),
    { model: "Gemini 4 Neon", effort: "medium" }
  );
  assert.equal(cleanModelPickerLabel("✓ GPT-6.2-Sol New"), "GPT-6.2-Sol");
  assert.equal(cleanModelPickerLabel("Claude Sonnet 5.5 Leaving Soon"), "Claude Sonnet 5.5");
  assert.equal(
    matchesModel({ model: "Gemini 4 Neon", effort: "xhigh" }, splitModelLabel("Gemini 4 Neon Extra High. Applies to /btw and messages sent after this turn")),
    true
  );
  assert.equal(
    matchesModel({ model: "Gemini 4 Neon", effort: "high" }, splitModelLabel("Gemini 4 Neon Extra High. Applies to /btw and messages sent after this turn")),
    false
  );
});
