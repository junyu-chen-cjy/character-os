"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { loadProfiles, publicProfile, validateModelProfile, discoverCompatibleModels, testCompatibleConnection } = require("../src/chat-model-profiles");

test("migrates a legacy model without leaking its encrypted key to the renderer", () => {
  const saved = { baseUrl: "https://example.org/v1", model: "model-a", systemPrompt: "", encryptedKey: "opaque" };
  const data = loadProfiles(saved);
  const [profile] = data.profiles;
  assert.equal(data.selectedId, profile.id);
  assert.equal(profile.encryptedKey, "opaque");
  assert.equal(publicProfile(profile).hasKey, true);
  assert.equal(publicProfile({ ...profile, apiKey: "unexpected" }).apiKey, undefined);
  assert.equal(Object.hasOwn(publicProfile(profile), "encryptedKey"), false);

  const same = validateModelProfile({ ...profile, apiKey: "", clearKey: false }, profile, assert.fail);
  assert.equal(same.encryptedKey, "opaque");
  const changed = validateModelProfile({ ...profile, baseUrl: "https://other.example/v1", apiKey: "", clearKey: false }, profile, assert.fail);
  assert.equal(changed.encryptedKey, "");
});

test("discovers compatible models on the same API base and refuses redirects", async () => {
  const result = await discoverCompatibleModels({
    baseUrl: "https://example.org/prefix/v1/chat/completions",
    apiKey: "fixture",
    fetchFn: async (url, options) => {
      assert.equal(url.href, "https://example.org/prefix/v1/models");
      assert.equal(options.redirect, "error");
      assert.equal(options.headers.Authorization, "Bearer fixture");
      return Response.json({ data: [{ id: "a" }, { id: "a" }, { id: "b" }] });
    },
  });
  assert.deepEqual(result, ["a", "b"]);
});


test("tests the entered Model ID with a capped request and leaves vendor effort opt-in", async () => {
  const model = await testCompatibleConnection({
    baseUrl: "http://127.0.0.1:24741/v1", model: "local-test",
    apiKey: "", effort: "", fetchFn: async (url, options) => {
      assert.equal(url, "http://127.0.0.1:24741/v1/chat/completions");
      const body = JSON.parse(options.body);
      assert.equal(body.model, "local-test");
      assert.equal(body.stream, false);
      assert.equal(body.max_tokens, 16);
      assert.equal(Object.hasOwn(body, "reasoning_effort"), false);
      assert.equal(Object.hasOwn(options.headers, "Authorization"), false);
      return Response.json({ model: "local-test", choices: [{ message: { content: "OK" } }] });
    },
  });
  assert.equal(model, "local-test");
});
