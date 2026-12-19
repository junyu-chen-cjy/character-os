"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { rpc, error } = require("./program-process");
const { digest } = require("./dispatch-authorization");
const { parseCodexAppServerRateLimits } = require("../codex-app-server-quota");
const { CODEX_SPARK_LIMIT_ID } = require("../../hooks/codex-rate-limits");
const { codexPool } = require("../telemetry/usage-dimensions");
const { observeCodexActivity } = require("./native-observations");

function specialistFile(cwd, specialist) {
  if (!specialist) return;
  const dir = path.join(cwd, ".codex", "agents");
  for (const p of [path.dirname(dir), dir]) {
    try { fs.mkdirSync(p, { mode: 0o700 }); } catch (e) { if (e.code !== "EEXIST") throw e; }
    if (fs.realpathSync(p) !== p) throw error("AGENT_PATH");
  }
  const content = Object.entries({ name: specialist.name, description: specialist.description,
    developer_instructions: specialist.instructions, model: specialist.model, model_reasoning_effort: specialist.effort })
    .map(([k, v]) => k + " = " + JSON.stringify(v)).join("\n") + "\n[features]\nshell_tool = false\n";
  const file = path.join(dir, specialist.name + ".toml");
  fs.writeFileSync(file, content, { flag: "wx", mode: 0o600 });
  if (fs.realpathSync(file) !== file || fs.readFileSync(file, "utf8") !== content) throw error("AGENT_FILE_UNVERIFIED");
  return { hash: digest(content), remove() {
    if (fs.realpathSync(file) === file && fs.readFileSync(file, "utf8") === content) fs.unlinkSync(file);
  } };
}

const base = ["app-server", ...["features.hooks=false", "features.plugins=false", "features.apps=false",
  "features.memories=false", "features.request_permissions_tool=false", "skills.include_instructions=false",
  "skills.bundled.enabled=false", 'web_search="disabled"', 'sandbox_mode="read-only"', 'approval_policy="never"',
  'shell_environment_policy.inherit="none"'].flatMap(v => ["-c", v])];

async function status(client, cwd, model) {
  const info = await client.init();
  const { account } = await client.call("account/read", { refreshToken: false });
  if (account?.type !== "chatgpt") throw error("SUBSCRIPTION_REQUIRED");
  const { config } = await client.call("config/read", { cwd });
  const { data } = await client.call("model/list", {});
  const quota = parseCodexAppServerRateLimits(await client.call("account/rateLimits/read", {}), Date.now(),
    codexPool(model) === "codex-spark" ? CODEX_SPARK_LIMIT_ID : "codex");
  return { config, discovery: { interface: "app-server-v2", version: info.userAgent?.split(" ")[0],
    resource: "chatgpt", plan: account.planType, quota, models: data.map(m => ({ model: m.model,
      efforts: m.supportedReasoningEfforts.map(e => e.reasoningEffort) })) } };
}

async function discover(cwd, signal, restricted = false) {
  const client = rpc(restricted ? studioOptions(cwd, {program:{shell:"disabled"}}) : base, cwd, () => {});
  signal?.addEventListener?.("abort", client.close, {once:true});
  try { return (await status(client, cwd)).discovery; }
  finally { signal?.removeEventListener?.("abort", client.close); client.close(); }
}

function options(driver, enabled, servers) {
  const { program } = driver;
  if (servers.some(name => !/^[a-zA-Z0-9_-]+$/.test(name))) throw error("MCP_CONFIG_UNVERIFIED");
  return base.concat(["agents.enabled=" + enabled, "features.shell_tool=" + (program.shell === "sandboxed"),
    ...(program.specialist ? ["agents.default_subagent_model=" + JSON.stringify(program.specialist.model),
      "agents.default_subagent_reasoning_effort=" + JSON.stringify(program.specialist.effort)] : []),
    ...(program.maxConcurrent ? ["agents.max_concurrent_threads_per_session=" + program.maxConcurrent] : []),
    ...servers.map(name => "mcp_servers." + name + ".enabled=false")].flatMap(v => ["-c", v]));
}

// The Studio launch must suppress configured stdio servers even on the very
// first config probe. Unsupported TOML shapes require explicit host review.
function studioOptions(cwd, driver) {
  const names = new Set();
  const dirs = new Set([require("node:os").homedir(), "/etc"]);
  for (let dir = cwd; ; dir = path.dirname(dir)) {
    dirs.add(dir);
    if (dir === path.dirname(dir)) break;
  }
  for (const dir of dirs) {
    const file = path.join(dir, dir === "/etc" ? "codex" : ".codex", "config.toml");
    if (!fs.existsSync(file)) continue;
    if (fs.realpathSync(file) !== file || fs.statSync(file).size > 1024 * 1024) throw error("MCP_CONFIG_UNVERIFIED");
    for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
      if (!line.includes("mcp_servers") || /^\s*#/.test(line)) continue;
      const match = /^\s*\[mcp_servers\.([\w-]+)(?:\.[\w-]+)*\]\s*(?:#.*)?$/.exec(line);
      if (!match) throw error("MCP_CONFIG_UNVERIFIED");
      names.add(match[1]);
    }
  }
  return options(driver, false, [...names]);
}

async function execute(ctx) {
  const { cwd, driver, emit, signal, instruction, requestId, schema, sessionId, specialist, enabled } = ctx;
  const writing=!!ctx.workspace;
  if (writing && (sessionId || enabled || specialist || ctx.workspace.cwd!==cwd || driver.program.sandbox!=="workspace-write")) throw error("WRITE_SCOPE");
  const probe = rpc(ctx.beforeTurn ? studioOptions(cwd, driver) : base, cwd, () => {});
  let names;
  try {
    await probe.init();
    names = Object.keys((await probe.call("config/read", { cwd })).config.mcp_servers ?? {});
  } finally { probe.close(); }
  signal.throwIfAborted();
  const args = options(driver, enabled, names);
  if (writing) args.push(...["sandbox_workspace_write.exclude_tmpdir_env_var=true","sandbox_workspace_write.exclude_slash_tmp=true",
    "sandbox_workspace_write.writable_roots=[]","sandbox_workspace_write.network_access=false"].flatMap(v=>["-c",v]));
  const file = specialistFile(cwd, specialist);
  let threadId, turnId, final, usage, finish, active = false;
  const done = new Promise(resolve => { finish = resolve; });
  const toolEvents = new Map();
  const seen = new Set();
  function notify(method, p) {
    if (!threadId || p.threadId !== threadId) return;
    if (method === "turn/started" && !turnId) {
      turnId = p.turn.id;
      active = true;
      emit("started", { turnId });
    }
    if (!turnId || (p.turnId ?? p.turn?.id) !== turnId) return;
    if (method === "turn/completed") {
      active = false;
      finish(p.turn);
    } else if (method === "thread/tokenUsage/updated") {
      // These are cumulative snapshots, never sum notifications or add child tokens.
      if (p.tokenUsage?.total) usage = { scope: "thread", source: method, tokens: p.tokenUsage.total };
    } else if (method === "permission.denied") emit("denied", {});
    else if (method === "item/agentMessage/delta") emit("output", { chars: p.delta?.length || 0, itemId: p.itemId, delta: p.delta });
    else if (["item/started", "item/completed"].includes(method)) {
      const item = p.item;
      if (item.type === "agentMessage" && method === "item/completed" && item.phase !== "commentary") final = item.text;
      if (item.type === "subAgentActivity" && item.id && !seen.has(item.id)) {
        seen.add(item.id);
        emit("child", { childId: item.agentThreadId, state: item.kind, itemId: item.id });
      }
      if (!["commandExecution", "fileChange", "mcpToolCall", "dynamicToolCall", "collabAgentToolCall"].includes(item.type)) return;
      const observation = { id: item.id, type: item.type, status: item.status, exitCode: item.exitCode ?? null,
        ...(item.command ? { commandHash: digest(item.command) } : {}),
        ...(item.aggregatedOutput ? { resultHash: digest(item.aggregatedOutput),
          denied: /operation not permitted|permission denied|read.only file system/i.test(item.aggregatedOutput) } : {}) };
      toolEvents.set(item.id, observation);
      emit(method === "item/started" ? "tool-call" : "tool-result", observation);
    }
  }
  let client;
  const abort = () => client?.close();
  try {
    client = rpc(args, cwd, notify);
    signal.addEventListener("abort", abort, { once: true });
    const { config: c, discovery } = await status(client, cwd, driver.model);
    const servers = await client.call("mcpServerStatus/list", {});
    if (Object.values(c.mcp_servers ?? {}).some(m => m.enabled !== false) || servers.nextCursor
        || servers.data.some(m => Object.keys(m.tools ?? {}).length) || c.features?.plugins !== false
        || c.features?.hooks !== false || c.features?.apps !== false || c.agents?.enabled !== enabled
        || c.features?.shell_tool !== (driver.program.shell === "sandboxed")
        || (specialist && (c.agents.default_subagent_model !== specialist.model
          || c.agents.default_subagent_reasoning_effort !== specialist.effort))
        || (driver.program.maxConcurrent && c.agents.max_concurrent_threads_per_session !== driver.program.maxConcurrent)) {
      throw error("TOOLS_UNVERIFIED");
    }
    if (![driver, specialist].filter(Boolean).every(d => discovery.models.some(m =>
      m.model === d.model && m.efforts.includes(d.effort)))) throw error("MODEL_UNAVAILABLE");
    if (!discovery.quota || !Object.keys(discovery.quota).length || Object.values(discovery.quota).some(q => q.usedPercent >= 100)) throw error("QUOTA_UNAVAILABLE");
    signal.throwIfAborted();
    const params = { cwd, model: driver.model, modelProvider: "openai", approvalPolicy: "never", sandbox: writing ? "workspace-write" : "read-only",
      config: { model_reasoning_effort: driver.effort }, developerInstructions: ctx.identity,
      ...(sessionId ? { threadId: sessionId } : { allowProviderModelFallback: false, ephemeral: false }) };
    const method = sessionId ? "thread/resume" : "thread/start";
    const res = await client.call(method, params);
    if (res.cwd !== cwd || res.thread.cwd !== cwd || res.model !== driver.model || res.modelProvider !== "openai"
        || res.reasoningEffort !== driver.effort || res.approvalPolicy !== "never" || res.sandbox?.type !== (writing ? "workspaceWrite" : "readOnly")
        || (writing && (res.sandbox.writableRoots?.some(root=>root!==cwd) || !res.sandbox.excludeSlashTmp || !res.sandbox.excludeTmpdirEnvVar))
        || res.sandbox.networkAccess || (sessionId && (res.thread.id !== sessionId || !Array.isArray(res.thread.turns) || (res.thread.turns.at(-1)?.id ?? null) !== ctx.priorTurn))) {
      throw error("EFFECTIVE_CONFIG_MISMATCH");
    }
    ctx.onEmptyThread?.(res);
    threadId = res.thread.id;
    emit("session", { sessionId: threadId, projectId: res.thread.projectId, pid: client.pid,
      effective: { method, params, version: discovery.version, resource: discovery.resource, plan: discovery.plan,
        model: res.model, effort: res.reasoningEffort, approval: res.approvalPolicy, sandbox: res.sandbox,
        mcpTools: 0, shell: c.features.shell_tool, agents: c.agents.enabled, concurrent: c.agents.max_concurrent_threads_per_session,
        specialistHash: file?.hash, childDefaults: specialist ? { model: c.agents.default_subagent_model,
          effort: c.agents.default_subagent_reasoning_effort } : undefined,
        command: "codex", args: args.map(arg => arg.startsWith("mcp_servers.") ? "mcp_servers.<redacted>.enabled=false" : arg),
        configHash: digest(args), quota: discovery.quota } });
    ctx.controls(async (action, message) => {
      if (!active) throw error("NO_ACTIVE_TURN");
      if (action === "interrupt") return client.call("turn/interrupt", { threadId, turnId });
      const reply = await client.call("turn/steer", { threadId, expectedTurnId: turnId, input: [{ type: "text", text: message }] });
      if (reply.turnId !== turnId) throw error("CONTROL_UNCONFIRMED");
    });
    // Studio can prepare an empty thread without starting a paid/subscription turn.
    const text = ctx.beforeTurn ? await ctx.beforeTurn(threadId) : instruction;
    signal.throwIfAborted();
    const request = { threadId, clientUserMessageId: requestId, input: [{ type: "text", text }],
      effort: driver.effort, model: driver.model, outputSchema: schema };
    emit("submitting", { method: "turn/start", requestHash: digest(request) });
    const started = await client.call("turn/start", request);
    if (turnId && turnId !== started.turn.id) throw error("TURN_MISMATCH");
    if (!turnId) notify("turn/started", { threadId, turn: started.turn });
    const turn = await Promise.race([done, client.exited.then(r => { throw error(r.failure || "PROVIDER_EXIT"); })]);
    emit("terminal", { state: turn.status, turnId });
    let children = [];
    if (turn.status === "completed" && enabled) {
      const data = await observeCodexActivity(threadId, turnId, async (method, args) =>
        ({ result: await client.call(method, args) })).catch(() => null);
      children = data?.children ?? [];
      for (const child of children) {
        const detail = await client.call("thread/read", { threadId: child.sessionId, includeTurns: false }).catch(() => null);
        if (detail?.thread?.id === child.sessionId) {
          const spawn = detail.thread.source?.subAgent?.thread_spawn;
          child.role = detail.thread.agentRole ?? null;
          if (spawn?.parent_thread_id === threadId) child.agentPath = spawn.agent_path;
        }
      }
    }
    const info = turn.error?.codexErrorInfo;
    const resourceCode = info === "usageLimitExceeded" ? "QUOTA_EXHAUSTED" :
      info === "unauthorized" ? "AUTH_FAILED" : info === "rateLimitExceeded" ? "RATE_LIMITED" : null;
    return { stage: turn.status, sessionId: threadId, turnId, body: final, children,
      ...(resourceCode && turn.status === "failed" ? { resourceCode } : {}),
      observed: { completion: turn.status, model: res.model, effort: res.reasoningEffort,
        tools: [...toolEvents.values()], startedAt: turn.startedAt * 1000, endedAt: turn.completedAt * 1000,
        usage: usage ?? null } };
  } finally {
    signal.removeEventListener("abort", abort);
    client?.close();
    if (client) {
      const exit = await client.exited;
      emit("process-exit", { code: exit.code, signal: exit.signal });
    }
    file?.remove();
  }
}

async function recover({ cwd, sessionId, turnId, instruction }) {
  if (!turnId) return null;
  const { readCodexTurns, queryCodexMetadata } = require("./codex-adapter");
  const { result } = await queryCodexMetadata("thread/read", { threadId: sessionId, includeTurns: false }, { experimentalApi: true });
  if (result?.thread?.id !== sessionId || result.thread.cwd !== cwd) return null;
  const turns = await readCodexTurns(sessionId, 8, { observeExecution: true });
  const turn = turns.find(t => t.turnId === turnId && t.prompt === instruction);
  if (turn && ["inProgress","running"].includes(turn.status) && !turn.completedAt) return { sessionId, turnId, stage:"running" };
  if (!turn || !["completed", "failed", "interrupted","quota_exhausted"].includes(turn.status) || !turn.completedAt) return null;
  const stage = turn.status === "quota_exhausted" ? "failed" : turn.status;
  const activity = await observeCodexActivity(sessionId, turnId).catch(() => null);
  return { sessionId, turnId, stage, body: turn.answer, children: activity?.children ?? [],
    ...(turn.status === "quota_exhausted" ? {resourceCode:"QUOTA_EXHAUSTED"} : {}),
    observed: { completion: stage, model: turn.model, effort: turn.effort, usage: turn.usage,
      tools: activity?.tools ?? [], startedAt: turn.startedAt, endedAt: turn.completedAt } };
}

module.exports = { discover, execute, recover, specialistFile, base, status, options };
