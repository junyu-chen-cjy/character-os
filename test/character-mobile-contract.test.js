"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { openRelay } = require("../relay/server");
const { readVerifiedArtifact } = require("../src/core-api-artifact");
const { verifyOutputs } = require("../src/agent-integration/task-deliverables");

test("mobile CORS is limited to exact origin and two transport preflights", async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "character-mobile-relay-"));
  const webOrigin = "https://character.invalid";
  const relay = openRelay({ directory, localTest: true, webOrigin });
  t.after(async () => { await relay.close(); await fs.rm(directory, { recursive: true, force: true }); });
  const { port } = await relay.listen(0);
  const origin = "http://127.0.0.1:" + port;
  const send = (route, method, headers) => fetch(origin + route, { method, headers });
  for (const [route, method, header] of [["/v1/token", "POST", "content-type"], ["/v1/devices", "GET", "authorization"]]) {
    const headers = { Origin: webOrigin, "Access-Control-Request-Method": method, "Access-Control-Request-Headers": header };
    const preflight = await send(route, "OPTIONS", headers);
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get("access-control-allow-origin"), webOrigin);
    assert.equal(preflight.headers.get("access-control-allow-methods"), method);
    assert.equal(preflight.headers.get("access-control-allow-headers"), header);
    assert.equal((await send(route, "OPTIONS", { ...headers, Origin: webOrigin + ".wrong" })).status, 403);
    assert.equal((await send(route, "OPTIONS", { ...headers, "Access-Control-Request-Headers": header + ",cookie" })).status, 403);
  }
  const denied = await send("/v1/devices", "GET", { Origin: webOrigin });
  assert.equal(denied.status, 401);
  assert.equal(denied.headers.get("access-control-allow-origin"), webOrigin);
  const unrelated = await send("/api/v1", "GET", { Origin: webOrigin });
  assert.equal(unrelated.headers.get("access-control-allow-origin"), null);
});

test("only an unchanged verified project artifact can be downloaded", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "character-mobile-artifact-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const file = path.join(root, "summary.md");
  await fs.writeFile(file, "Verified result");
  const project = { cwd: root, stage: "completed", scope: { openablePaths: ["summary.md"] }, artifacts: await verifyOutputs(root, ["summary.md"]) };
  const download = await readVerifiedArtifact(project, "summary.md");
  assert.equal(Buffer.from(download.base64, "base64").toString(), "Verified result");
  await assert.rejects(readVerifiedArtifact(project, "../secret.md"), { code: "ARTIFACT_UNAVAILABLE" });
  await assert.rejects(readVerifiedArtifact({ ...project, stage: "running" }, "summary.md"), { code: "ARTIFACT_UNAVAILABLE" });
  await fs.writeFile(file, "Changed");
  await assert.rejects(readVerifiedArtifact(project, "summary.md"), { code: "ARTIFACT_UNAVAILABLE" });
  const moved = path.join(root, "other.md");
  await fs.rename(file, moved);
  await fs.symlink(moved, file);
  await assert.rejects(readVerifiedArtifact(project, "summary.md"), { code: "ARTIFACT_UNAVAILABLE" });
});
