"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { bindConfiguredModel } = require("../src/mas/configured-model");
const { digest } = require("../src/agent-integration/dispatch-authorization");
const { rpc } = require("../src/agent-integration/program-process");
const { base, options, status } = require("../src/agent-integration/program-codex");

function once(root) {
  if (process.env.CHARACTER_MAS_APPROVE_SINGLE_API !== "deepseek-chat") throw Error("Explicit cost approval required");
  const provider = bindConfiguredModel({
    settingsFile: path.join(os.homedir(), "Library/Application Support/Character OS/chat/model.json"),
    credentials(url) {
      if (url.origin !== "https://api.deepseek.com" || !process.env.DEEPSEEK_API_KEY) throw Error("Profile unavailable");
      return process.env.DEEPSEEK_API_KEY;
    },
    telemetry: require("../src/telemetry/core").createTelemetry(),
  });
  return { selection: provider.selection, async model(req) {
    if (provider.selection.model !== "deepseek-chat" || req.maxOutputTokens !== 160 ||
        Buffer.byteLength(JSON.stringify(req.messages)) > 2800) throw Error("Outside single-call allowance");
    fs.writeFileSync(path.join(root, "api.once"), "claimed", { flag: "wx", mode: 0o600 });
    return provider.model(req);
  } };
}

// A single ordinary native delegation. Keep the installed account's selection,
// no specialist, developer instructions, steering or structured generation.
async function calculate(runtime, id, cwd) {
  const [q] = runtime.nativeRequests(id);
  if (!q || q.client !== "codex" || q.bindingId || runtime.organizationScope(id).projectId !== cwd) throw Error("Invalid assignment");
  const probe = rpc(base, cwd, () => {});
  let config;
  try { ({ config } = await status(probe, cwd)); }
  finally { probe.close(); }
  const args = options({ program: { shell: "disabled" } }, false, Object.keys(config.mcp_servers ?? {}));
  let session, turnId, body, tokens, finish;
  const done = new Promise(resolve => { finish = resolve; });
  const client = rpc(args, cwd, (method, p) => {
    if (!session || p.threadId !== session.sessionId) return;
    if (method === "turn/started") turnId = p.turn.id;
    if (!turnId || (p.turnId ?? p.turn?.id) !== turnId) return;
    if (method === "item/completed" && p.item.type === "agentMessage" && p.item.phase !== "commentary") body = p.item.text;
    if (method === "thread/tokenUsage/updated") tokens = p.tokenUsage?.total;
    if (method === "turn/completed") finish(p.turn);
  });
  const timer = setTimeout(client.close, 120000);
  try {
    const { config: c, discovery } = await status(client, cwd);
    if (!discovery.quota || Object.values(discovery.quota).some(q => q.usedPercent >= 100) ||
        c.agents?.enabled !== false || c.features?.shell_tool !== false ||
        Object.values(c.mcp_servers ?? {}).some(m => m.enabled !== false)) throw Error("Native preflight failed");
    const ticket = runtime.native.reserve(id, q.agentId, "create");
    const res = await client.call("thread/start", { cwd, modelProvider: "openai", approvalPolicy: "never",
      sandbox: "read-only", allowProviderModelFallback: false, ephemeral: false });
    session = runtime.native.bindEmptyThread(id, ticket.id, res);
    const instruction = q.instruction;
    runtime.native.claim(id, q.taskId, session.sessionKey, instruction, discovery.resource);
    const request = { threadId: session.sessionId, input: [{ type: "text", text: instruction }] };
    const start = await client.call("turn/start", request);
    const turn = await Promise.race([done, client.exited.then(() => { throw Error("Native terminal unknown"); })]);
    if (start.turn.id !== turnId || turn.id !== turnId) throw Error("Turn mismatch");
    runtime.observeNative(id, q.taskId, { taskId: randomUUID(), sessionId: session.sessionId, turnId,
      transport: "codex-app-server-native", stage: turn.status, body, dispatch: { instruction, hash: digest(instruction) },
      observed: { completion: turn.status, model: res.model, effort: res.reasoningEffort, plan: discovery.plan,
        startedAt: turn.startedAt * 1000, endedAt: turn.completedAt * 1000,
        usage: tokens ? { scope: "thread", source: "thread/tokenUsage/updated", tokens } : null } });
  } finally { clearTimeout(timer); client.close(); }
}

module.exports = { once, calculate };
