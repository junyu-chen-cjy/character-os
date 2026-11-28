"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { matchesModel, splitModelLabel } = require("../src/agent-integration/model-selection");

test("matches exact model IDs and native Codex/Antigravity effort labels", () => {
  assert.deepEqual(splitModelLabel("GPT-5.6 Luna 轻度"), { model: "GPT-5.6 Luna", effort: "low" });
  assert.deepEqual(splitModelLabel("Gemini 4 Neon Extra High"), { model: "Gemini 4 Neon", effort: "xhigh" });
  assert.deepEqual(splitModelLabel("Claude Sonnet 5.5 (Thinking)"), { model: "Claude Sonnet 5.5", effort: "thinking" });
  const wanted = { model: "gpt-5.6-luna", effort: "low" };
  assert.equal(matchesModel(wanted, splitModelLabel("GPT-5.6 Luna 轻度")), true);
  assert.equal(matchesModel(wanted, splitModelLabel("GPT-6 Luna 轻度")), false);
  assert.equal(matchesModel(wanted, splitModelLabel("GPT-5.6 Luna 中度")), false);
  assert.equal(matchesModel({ effort: "typo" }, splitModelLabel("GPT-5.6 Luna")), false);
});
