"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { createMasRuntime } = require("../src/mas/runtime");
const { bindConfiguredModel } = require("../src/mas/configured-model");
const { experiment, recipes, tools, limits } = require("../src/mas/experiments");
const { createTelemetry } = require("../src/telemetry/core");

async function main() {
  const [command, subject, filename, settingsFile] = process.argv.slice(2);
  if (!filename || (!["trace", "pause", "cancel", "continue", "resume", "start"].includes(command))
    || (command === "start" && !Object.hasOwn(experiment, subject))
    || (["start", "continue", "resume"].includes(command) && !settingsFile)) {
    throw new Error("Usage: mas-experiment.js start <single|centralized|society> <db> <chat/model.json> | <continue|resume> <run-id> <db> <chat/model.json> | <pause|cancel|trace> <run-id> <db>");
  }

  if (command !== "start" && !fs.existsSync(filename)) throw new Error("MAS database does not exist.");
  let provider;
  const runtime = createMasRuntime({ filename: path.resolve(filename), model: request => provider.model(request), recipes, tools });
  try {
    if (settingsFile && ["start", "continue", "resume"].includes(command)) {
      const profileId = command === "start" ? process.env.CHARACTER_MAS_PROFILE_ID : runtime.exportTrace(subject).model.profileId;
      provider = bindConfiguredModel({ settingsFile: path.resolve(settingsFile), profileId, telemetry: createTelemetry(),
        credentials: endpoint => process.env.CHARACTER_MAS_API_KEY
          || (endpoint.origin === "https://api.deepseek.com" ? process.env.DEEPSEEK_API_KEY : undefined) });
    }
    const id = command === "start"
      ? runtime.create({ ...experiment[subject], projectId: "mas-phase-1-experiments", model: provider.selection, limits })
      : subject;
    if (command === "start") process.stderr.write(`MAS run ${id}\n`);
    if (["pause", "cancel", "resume"].includes(command)) runtime.control(id, command);
    if (["start", "resume", "continue"].includes(command)) await runtime.drive(id);
    const trace = runtime.exportTrace(id, { evidence: true });
    process.stdout.write(JSON.stringify(trace, null, 2) + "\n");
    if (["start", "resume", "continue"].includes(command) && trace.state !== "completed") process.exitCode = 1;
  } finally {
    runtime.close();
  }
}

main().catch(error => {
  process.stderr.write(`${error.code || error.message}\n`);
  process.exitCode = 1;
});
