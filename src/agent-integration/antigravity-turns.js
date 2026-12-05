"use strict";

const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { CODEX_THREAD_ID_RE: uuid } = require("../codex-thread-id");

async function readAntigravityTurns(id, limit = 3, root = path.join(os.homedir(), ".gemini", "antigravity", "brain")) {
  if (!uuid.test(id)) throw new Error("Invalid desktop conversation ID.");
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
        modelSteps = new Map();
        const content = typeof step.content === "string" ? step.content : "";
        const request = /<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/.exec(content);
        turns.push({
          turnId: String(step.step_index), startedAt: Date.parse(step.created_at),
          prompt: (request ? request[1] : content).trim(), answer: "", status: "inProgress",
        });
      }
      const turn = turns.at(-1);
      if (turn && step.type === "PLANNER_RESPONSE" && step.source === "MODEL" && step.status === "DONE") {
        modelSteps.set(step.step_index, step);
        const steps = [...modelSteps.values()];
        const models = new Set(steps.map(row => row.model).filter(value => typeof value === "string" && value));
        turn.model = models.size === 1 && steps.every(row => row.model) ? [...models][0] : null;
        turn.modelAmbiguous = models.size > 1;
        if (steps.every(row => Number.isInteger(row.step_index)
            && Number.isSafeInteger(row.input_tokens) && row.input_tokens >= 0
            && Number.isSafeInteger(row.output_tokens) && row.output_tokens >= 0)) {
          turn.usage = { scope: "observed_model_steps", source: "antigravity-transcript", steps: steps.length,
            input: steps.reduce((sum, row) => sum + row.input_tokens, 0),
            output: steps.reduce((sum, row) => sum + row.output_tokens, 0) };
        } else turn.usage = null;
      }
      if (turn && step.type === "PLANNER_RESPONSE" && step.source === "MODEL"
          && step.status === "DONE" && !step.tool_calls?.length && typeof step.content === "string") {
        turn.answer = step.content;
        turn.answerAt = Date.parse(step.created_at);
        turn.status = "reply_observed";
      }
    }
    return turns.slice(-limit).reverse();
  } finally {
    await handle.close();
  }
}

module.exports = { readAntigravityTurns };
