"use strict";

const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { CODEX_THREAD_ID_RE: uuid } = require("../codex-thread-id");
const { antigravityStepTokens } = require("../telemetry/antigravity");
const { INPUTS } = require("../telemetry/core");

function matchesClippedReview(expected, observed, challenge) {
  if (!uuid.test(challenge || "") || !expected.includes(challenge) || !observed.includes(challenge)) return false;
  const clips = [...observed.matchAll(/\n<truncated ([1-9]\d{0,4}) bytes>\n/g)];
  if (clips.length !== 1) return false;
  const [marker, missingBytes] = clips[0];
  const before = observed.slice(0, clips[0].index);
  const after = observed.slice(before.length + marker.length);
  if (before.length < 100 || after.length < 100 || before.length + after.length >= expected.length
      || !expected.startsWith(before) || !expected.endsWith(after)) return false;
  return Buffer.byteLength(expected.slice(before.length, expected.length - after.length)) === Number(missingBytes);
}

async function readAntigravityTurns(id, limit = 3, root = path.join(os.homedir(), ".gemini", "antigravity", "brain"),
  { excerptScope = "both", turnId, cliReview = false, observeTools = false } = {}) {
  if (!uuid.test(id)) throw new Error("Invalid desktop conversation ID.");
  const includePrompt = excerptScope === "prompt" || excerptScope === "both";
  const includeAnswer = excerptScope === "answer" || excerptScope === "both";
  const selected = turn => !turnId || turn.turnId === turnId;
  const file = path.join(root, id, ".system_generated", "logs", "transcript.jsonl");
  if (await fs.realpath(file) !== path.join(await fs.realpath(root), path.relative(root, file))) {
    throw new Error("Unexpected transcript location.");
  }
  const handle = await fs.open(file, "r");
  try {
    const { size } = await handle.stat();
    const length = Math.min(size, 1024 * 1024);
    const buffer = Buffer.alloc(length);
    const { bytesRead } = await handle.read(buffer, 0, length, size - length);
    const lines = buffer.toString("utf8", 0, bytesRead).split("\n");
    if (size > length) lines.shift();
    const turns = [];
    let modelSteps = new Map();
    for (const line of lines) {
      let step;
      try { step = JSON.parse(line); } catch { continue; }
      if (step.type === "USER_INPUT" && step.source === "USER_EXPLICIT") {
        if (!Number.isSafeInteger(step.step_index) || step.step_index < 0 || !Number.isFinite(Date.parse(step.created_at))) continue;
        modelSteps = new Map();
        const turn = {
          turnId: String(step.step_index), startedAt: Date.parse(step.created_at),
          inputIdentity: createHash("sha256").update(JSON.stringify([id, step.step_index, step.created_at])).digest("hex"),
          prompt: "", answer: "", status: "inProgress",
        };
        if (includePrompt && selected(turn)) {
          const content = typeof step.content === "string" ? step.content : "";
          const request = /<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/.exec(content);
          turn.prompt = (request ? request[1] : content).trim();
        }
        turns.push(turn);
      }
      const turn = turns.at(-1);
      const stepAt = Date.parse(step.created_at);
      if (turn && Number.isFinite(stepAt) && stepAt >= turn.startedAt) {
        turn.lastObservedAt = Math.max(turn.lastObservedAt ?? turn.startedAt, stepAt);
      }
      if (cliReview && turn && step.type === "GENERIC" && step.status === "ERROR"
          && Number.isSafeInteger(step.step_index) && step.step_index > Number(turn.turnId)
          && stepAt >= turn.startedAt && /permission check failed|denied permission/i.test(String(step.content || "").slice(0, 1200))) {
        turn.permissionBlocked = true;
      }
      if (turn && step.type === "PLANNER_RESPONSE" && ((Number.isSafeInteger(step.step_index) && step.step_index <= Number(turn.turnId))
          || Date.parse(step.created_at) < turn.startedAt)) continue;
      if (turn && step.type === "PLANNER_RESPONSE" && step.source === "MODEL" && step.status === "DONE") {
        if (observeTools && selected(turn) && Number.isSafeInteger(step.step_index) && Array.isArray(step.tool_calls)) {
          for (const [index, tool] of step.tool_calls.entries()) {
            if (!/^[\w.:-]{1,100}$/.test(tool?.name || "")) continue;
            const id = step.step_index + ":" + index;
            turn.tools ??= [];
            if (turn.tools.length < 64 && !turn.tools.some(t => t.id === id)) turn.tools.push({
              source: "antigravity-transcript", id, type: "toolCall", name: tool.name,
              startedAt: stepAt, status: "requested", endedAt: null });
          }
        }
        modelSteps.set(step.step_index, step);
        const steps = [...modelSteps.values()];
        const models = new Set(steps.map(row => row.model).filter(value => typeof value === "string" && value));
        turn.model = models.size === 1 && steps.every(row => row.model) ? [...models][0] : null;
        turn.modelAmbiguous = models.size > 1;
        if (steps.every(row => Number.isInteger(row.step_index)
            && Number.isSafeInteger(row.input_tokens) && row.input_tokens >= 0
            && Number.isSafeInteger(row.output_tokens) && row.output_tokens >= 0)) {
          const counts = steps.map(antigravityStepTokens);
          const tokens = Object.fromEntries(INPUTS.map(key => [key, counts.every(row => Number.isFinite(row?.[key]))
            ? counts.reduce((sum, row) => sum + row[key], 0) : null]));
          turn.usage = { scope: "observed_model_steps", source: "antigravity-transcript", steps: steps.length, at: turn.lastObservedAt, tokens,
            input: steps.reduce((sum, row) => sum + row.input_tokens, 0),
            output: steps.reduce((sum, row) => sum + row.output_tokens, 0) };
        } else turn.usage = null;
      }
      if (turn && step.type === "PLANNER_RESPONSE" && step.source === "MODEL"
          && step.status === "DONE" && !step.tool_calls?.length && typeof step.content === "string") {
        if (includeAnswer && selected(turn)) turn.answer = step.content;
        turn.answerAt = Date.parse(step.created_at);
        turn.status = "reply_observed";
      }
    }
    return turns.filter(selected).slice(-limit).reverse();
  } finally {
    await handle.close();
  }
}

function matchesReviewReceipt(task, turn, action, sessionId) {
  const marker = action?.correlationMarker;
  if (!marker || marker !== `Character OS review receipt ${action.challenge}`
      || !uuid.test(action.challenge) || sessionId !== task.sessionId || !Array.isArray(task.priorTurnIds)
      || !task.dispatchReceipt || task.deliveryStatus !== "delivered" || !task.submissionAcknowledgedAt
      || turn.startedAt < Math.floor(task.sentAt / 1000) * 1000
      || turn.startedAt > task.submissionAcknowledgedAt + 5000 || !turn.inputIdentity) return false;
  const lines = turn.prompt.split("\n");
  const firstRequestLine = lines[0].trim() === "<USER_REQUEST>" ? lines[1]?.trim() : lines[0].trim();
  return lines[0].trim() === marker || lines.at(-1).trim() === marker
    || (task.deliveryTransport === "antigravity-cli-review" && firstRequestLine === `/plan ${marker}`);
}

const readAntigravityCliTurns = (id, limit) =>
  readAntigravityTurns(id, limit, path.join(os.homedir(), ".gemini", "antigravity-cli", "brain"), { cliReview: true });

module.exports = { readAntigravityTurns, readAntigravityCliTurns, matchesClippedReview, matchesReviewReceipt };
