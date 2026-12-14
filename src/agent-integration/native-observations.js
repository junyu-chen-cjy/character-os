"use strict";

const { queryCodexMetadata } = require("./codex-adapter");
const { CODEX_THREAD_ID_RE: uuid } = require("../codex-thread-id");
const { digest, quoteReport } = require("./dispatch-authorization");

const name = v => typeof v === "string" && /^[\w .:-]{1,100}$/.test(v) && quoteReport("", v) ? v : null;
const excerpt = value => typeof value === "string" && quoteReport("", value) ? value.slice(0, 320) : null;

// Scope before projection. Never ingest unrelated turns, reasoning, tool
// arguments, MCP configuration, filesystem locations or child transcripts.
async function observeCodexActivity(sessionId, turnId, query = queryCodexMetadata) {
  if (!uuid.test(sessionId) || !uuid.test(turnId)) return { children: [], tools: [] };
  const reply = await query("thread/items/list", { threadId: sessionId, turnId, limit: 100, sortDirection: "asc" },
    { experimentalApi: true, timeoutMs: 4500 });
  const children = new Map();
  const tools = [];
  for (const { item, turnId: turn, startedAtMs, completedAtMs } of reply.result?.data ?? []) {
    if (turn !== turnId) continue;
    if (["commandExecution", "mcpToolCall", "dynamicToolCall", "fileChange", "webSearch"].includes(item?.type)) {
      tools.push({ source: "codex:thread/items/list", id: name(item.id), type: item.type, name: name(item.tool),
        startedAt: startedAtMs ?? null, endedAt: completedAtMs ?? null, status: name(item.status),
        exitCode: Number.isInteger(item.exitCode) ? item.exitCode : null });
    }
    if (item?.type === "subAgentActivity" && uuid.test(item.agentThreadId) && item.agentThreadId !== sessionId) {
      const id = item.agentThreadId;
      if (item.kind === "started" && !children.has(id)) {
        children.set(id, { sessionId: id, parentSessionId: sessionId, parentTurnId: turn,
          source: "codex:thread/items/list", model: name(item.model), effort: name(item.reasoningEffort),
          createdAt: startedAtMs ?? null, status: "started", usage: null, events: [] });
      }
      const child = children.get(id);
      if (!child) continue;
      child.events.push({ id: name(item.id), type: item.type, status: name(item.kind), at: completedAtMs ?? null });
      child.status = name(item.kind);
      if (item.kind === "completed") child.completionObservedAt = completedAtMs ?? null;
      continue;
    }
    if (item?.type !== "collabAgentToolCall" || item.senderThreadId !== sessionId
        || !Array.isArray(item.receiverThreadIds) || item.status !== "completed") continue;
    for (const id of item.receiverThreadIds) {
      if (!uuid.test(id) || id === sessionId) continue;
      if (item.tool === "spawnAgent" && !children.has(id)) {
        children.set(id, { sessionId: id, parentSessionId: sessionId, parentTurnId: turn,
          source: "codex:thread/items/list", requestedModel: name(item.model), effort: name(item.reasoningEffort),
          instruction: excerpt(item.prompt), createdAt: startedAtMs ?? null, status: "observed", usage: null, events: [] });
      }
      const child = children.get(id);
      if (!child) continue;
      const state = item.agentsStates?.[id];
      child.events.push({ id: name(item.id), type: name(item.tool), status: name(state?.status), at: completedAtMs ?? null,
        ...(item.prompt ? { messageHash: digest(item.prompt) } : {}) });
      if (state?.status) child.status = name(state.status);
      if (state?.status === "completed") {
        child.result = excerpt(state.message);
        child.completionObservedAt = completedAtMs ?? null;
      }
    }
  }
  // Query at most two observed children, only the first public request and final answer.
  for (const child of [...children.values()].slice(0, 2)) {
    if (child.status !== "completed" || child.result) continue;
    const first = await query("thread/turns/list", { threadId: child.sessionId, limit: 1, sortDirection: "asc", itemsView: "full" },
      { experimentalApi: true, timeoutMs: 3000 });
    const turn = first.result?.data?.[0];
    if (turn?.status !== "completed" || !Array.isArray(turn.items)) continue;
    child.turnId = turn.id;
    child.instruction = excerpt(turn.items.find(i => i.type === "userMessage")?.content?.find(c => c.type === "text")?.text);
    child.result = excerpt(turn.items.findLast(i => i.type === "agentMessage" && i.phase === "final_answer")?.text);
  }
  return { children: [...children.values()], tools };
}

async function codexInventory(cwd, query = queryCodexMetadata) {
  const options = { experimentalApi: true, timeoutMs: 4000 };
  const [skills, mcp] = await Promise.all([
    query("skills/list", { cwds: [cwd] }, options),
    query("mcpServerStatus/list", { limit: 30 }, options),
  ]);
  const entries = skills.result?.data?.find(row => row.cwd === cwd)?.skills;
  return { control: "discovery-only", source: "codex-app-server",
    skills: entries?.filter(s => s.enabled !== false).map(s => name(s.name)).filter(Boolean).slice(0, 60) ?? null,
    servers: mcp.result?.data?.flatMap(s => name(s.name) ? [{ name: s.name,
      tools: Object.keys(s.tools ?? {}).map(name).filter(Boolean).slice(0, 60) }] : []) ?? null };
}

module.exports = { observeCodexActivity, codexInventory };
