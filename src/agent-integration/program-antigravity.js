"use strict";

const { command, stream, error } = require("./program-process");
const { parseCliUsage } = require("../antigravity-cli-quota");
const { digest } = require("./dispatch-authorization");

const { readAntigravityCliTurns } = require("./antigravity-turns");

const settings = JSON.stringify({ useG1Credits: false, permissions: {
  deny: ["command(*)", "write_file(*)", "read_url(*)", "execute_url(*)", "download_url(*)", "mcp(*)"],
} });

const editSettings=JSON.stringify({useG1Credits:false,permissions:{
  deny:JSON.parse(settings).permissions.deny.filter(v=>v!=="write_file(*)")
}});
async function discover(cwd, signal) {
  const run = args => command("antigravity", args, cwd, signal);
  const [version, models, help] = await Promise.all([run(["--version"]), run(["models"]), run(["--help"])]);
  if (!["--settings", "--json-schema", "--sandbox", "--output-format", "--conversation", "--effort"]
      .every(key => help.includes(key))) throw error("INTERFACE_UNAVAILABLE");
  const usage = JSON.parse(await run(["-p", "/usage", "--settings", settings, "--output-format", "json", "--print-timeout", "15s"]));
  const quota = parseCliUsage(usage);
  return { interface: "agy-stream-json", version, resource: "antigravity-cli-quota", quota,
    models: models.split("\n").flatMap(line => {
      const match = /^(gemini-[\w-]+-(low|medium|high|xhigh|max))\s/.exec(line);
      return match ? [{ model: match[1], efforts: [match[2]] }] : [];
    }) };
}

function receiver({ cwd, driver, sessionId, emit, requestId, workspace }, args, meta, pools, pid) {
  let id, receipt;
  const tools = new Map();
  function receive(msg) {
    if (msg.event === "init") {
      if (id) throw error("TURN_MISMATCH");
      const init = msg.init;
      id = msg.conversation_id || init?.conversation_id;
      if (!id || (msg.conversation_id && init?.conversation_id && msg.conversation_id !== init.conversation_id)
          || (sessionId && id !== sessionId) || init?.cwd !== cwd || !(workspace ? ["accept-edits","request-review"] : ["request-review"]).includes(init.permission_mode)
          || init.model !== driver.model || (driver.program.agent && init.agent !== driver.program.agent)) throw error("EFFECTIVE_CONFIG_MISMATCH");
      emit("session", { sessionId: id, pid: pid(), effective: { args, model: init.model, agent: init.agent,
        version: meta.version, permission: init.permission_mode, resource: meta.resource, quota: pools,
        tools: init.tools?.filter(v => typeof v === "string" && /^[\w.-]{1,80}$/.test(v)).slice(0,64) } });
      // agy identifies the conversation, but exposes no per-turn UUID.
      emit("started", { turnId: requestId, identitySource: "local-invocation" });
    } else if (msg.event === "step_update") {
      const step = msg.step_update;
      if (!id || step.conversation_id !== id) throw error("TURN_MISMATCH");
      if (step.step_type === "tool") {
        const tool = { id: String(step.step_index), type: "tool", status: step.state };
        if (tools.get(tool.id)?.status === tool.status) return;
        tools.set(tool.id, tool);
        emit(step.state === "DONE" ? "tool-result" : "tool-call", tool);
      } else if (step.step_type === "agent_response" && step.text_delta) {
        emit("output", { itemId: String(step.step_index), chars: step.text_delta.length, delta: step.text_delta });
      }
    } else if (msg.event === "result") {
      if (!id || msg.result?.conversation_id !== id || receipt) throw error("TURN_MISMATCH");
      receipt = msg.result;
      emit("terminal", { state: receipt.status, turnId: requestId });
    }
  }
  function finish(exit) {
    if (exit.failure || !receipt) throw error(exit.failure || "NO_TERMINAL_RECEIPT");
    const stage = exit.code === 0 && receipt.status === "SUCCESS" ? "completed" : "failed";
    return { id, stage, receipt, tools };
  }
  return { receive, finish };
}

async function execute(ctx) {
  const { cwd, driver, emit, signal, sessionId, instruction, requestId, schema } = ctx;
  if (ctx.workspace && (sessionId || driver.program.sandbox!=="accept-edits" || ctx.workspace.cwd!==cwd)) throw error("WRITE_SCOPE");
  const meta = await discover(cwd, signal);
  const pools = Object.values(meta.quota ?? {}).filter(q => /gemini/i.test(q.groupLabel));
  if (!pools.length || pools.some(q => q.disabled || q.usedPercent >= 100)) throw error("QUOTA_UNAVAILABLE");
  if (!meta.models.some(m => m.model === driver.model && m.efforts.includes(driver.effort))) throw error("MODEL_UNAVAILABLE");
  // --conversation selects an existing CLI context. Do not import a new
  // user turn, even if it happens to belong to the same local account.
  if (sessionId) {
    const [last] = await readAntigravityCliTurns(sessionId, 1);
    if (!ctx.priorInputId || last?.inputIdentity !== ctx.priorInputId) throw error("SESSION_CHANGED");
  }
  const args = ["--input-format", "stream-json", "--model", driver.model, "--effort", driver.effort, "--mode", ctx.workspace ? "accept-edits" : "plan",
    "--sandbox", "--settings", ctx.workspace ? editSettings : settings, "--disable-slash-commands", "--output-format", "stream-json",
    "--print-timeout", Math.ceil(driver.program.timeoutMs / 1000) + "s",
    ...(driver.program.agent ? ["--agent", driver.program.agent] : []),
    ...(sessionId ? ["--conversation", sessionId] : [])];
  const startedAt = Date.now();
  signal.throwIfAborted();
  emit("submitting", { method: "agy", requestHash: digest([args, schema, instruction]) });
  const events = receiver(ctx, args, meta, pools, () => proc.pid);
  const proc = stream("antigravity", [...args, "--json-schema", JSON.stringify(schema)], cwd, events.receive);
  signal.addEventListener("abort", proc.close, { once: true });
  proc.end(JSON.stringify({ event: "user", message: { content: instruction } }) + "\n");
  const exit = await proc.exited;
  signal.removeEventListener("abort", proc.close);
  emit("process-exit", { code: exit.code, signal: exit.signal });
  const { id, stage, receipt, tools } = events.finish(exit);
  const [input] = await readAntigravityCliTurns(id, 1).catch(() => []);
  const correlated = input?.prompt === instruction && input.startedAt >= Math.floor(startedAt / 1000) * 1000;
  return { stage, sessionId: id, turnId: requestId,
    body: typeof receipt.response === "string" ? receipt.response : JSON.stringify(receipt.response),
    observed: { completion: stage, inputIdentity: correlated ? input.inputIdentity : null,
      inputStep: correlated ? input.turnId : null, providerStatus: receipt.status, model: driver.model, effort: null,
      tools: [...tools.values()], startedAt, endedAt: Date.now(),
      usage: receipt.usage ? { scope: "invocation", source: "agy-result", tokens: receipt.usage } : null } };
}

module.exports = { execute, discover, receiver };
