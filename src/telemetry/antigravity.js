"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { fileURLToPath } = require("node:url");
const { CODEX_THREAD_ID_RE } = require("../codex-thread-id");
const { HISTORY_DAYS, RECENT_STEP_ACTIVE_MS, count, stamp, label, fingerprint, projectFromPath, tokenCounts, sourceMetric } = require("./core");
const { directories } = require("./jsonl-reader");

const SOURCE = "antigravity-transcript";
const LOG_PARTS = [".system_generated", "logs", "transcript.jsonl"];

function antigravityStepTokens(step) {
  const uncached = count(step.input_tokens);
  const cached = count(step.cache_read_tokens);
  const output = count(step.output_tokens);
  if (uncached === null && cached === null && output === null) return null;

  const input = uncached !== null && cached !== null ? uncached + cached : null;
  const tokens = tokenCounts({ input, cached, output, reasoning: step.thinking_tokens,
    total: input !== null && output !== null ? input + output : null });
  // A partial step may supply a native uncached count without a cache field.
  tokens.uncached = uncached;
  return tokens;
}

function ingestAntigravity(telemetry, rawId, client, step) {
  if (step?.type !== "PLANNER_RESPONSE" || step.source !== "MODEL" || step.status !== "DONE") return;
  const { step_index: index, created_at: timestamp } = step;
  const at = stamp(timestamp);
  if (at === null || count(index) === null) return;
  const tokens = antigravityStepTokens(step);
  if (!tokens) return;

  const sessionId = fingerprint("antigravity", rawId.toLowerCase());
  const model = label(step.model);
  let project = {};
  if (typeof step.workspace_uri === "string" && step.workspace_uri.startsWith("file:")) {
    try { project = projectFromPath(fileURLToPath(step.workspace_uri)); } catch {}
  }
  const meta = { sessionId, agent: "antigravity", client, model, ...project,
    effort: label(step.reasoning_effort) || model?.match(/-(minimal|low|medium|high|xhigh|max|ultra)$/i)?.[1] };
  telemetry.record({ ...meta, id: fingerprint(sessionId, index, at), at, tokens, source: SOURCE, scope: "step" });
  telemetry.session(meta, at, {
    usage: sourceMetric(tokens, SOURCE, at, "step"),
    context: sourceMetric(tokens.input === null ? null : { used: tokens.input, window: null, fraction: null }, SOURCE, at, "step-input"),
    recentActiveUntil: at + RECENT_STEP_ACTIVE_MS,
  });
}

function antigravitySources(telemetry, home = os.homedir(), now = Date.now) {
  return ["antigravity", "antigravity-ide", "antigravity-cli"].map(directory => {
    const root = path.join(home, ".gemini", directory, "brain");
    const client = directory === "antigravity" ? "antigravity-desktop" : directory;
    function extract(relative) {
      const [id, ...parts] = relative.split(path.sep);
      return CODEX_THREAD_ID_RE.test(id) && parts.join("/") === LOG_PARTS.join("/") ? id : null;
    }
    return {
      root, matches: extract,
      key: file => fingerprint("antigravity-file", file),
      async discover() {
        const results = [];
        for (const entry of await directories(root)) {
          if (!entry.isDirectory() || !CODEX_THREAD_ID_RE.test(entry.name)) continue;
          const file = path.join(root, entry.name, ...LOG_PARTS);
          const stat = await fs.promises.lstat(file).catch(() => null);
          if (stat?.isFile() && stat.mtimeMs >= now() - (HISTORY_DAYS + 2) * 86_400_000) results.push(file);
        }
        return results;
      },
      onLine(file, state, line) {
        if (!/"type"\s*:\s*"PLANNER_RESPONSE"/.test(line.slice(0, 512))) return state;
        let step;
        try { step = JSON.parse(line); } catch { return state; }
        ingestAntigravity(telemetry, extract(path.relative(root, file)), client, step);
        return state;
      },
    };
  });
}

module.exports = { antigravitySources, ingestAntigravity, antigravityStepTokens };
