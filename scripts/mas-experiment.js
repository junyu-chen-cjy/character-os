"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { createMasRuntime } = require("../src/mas/runtime");
const { bindConfiguredModel } = require("../src/mas/configured-model");
const { experiment, recipes, tools, limits } = require("../src/mas/experiments");
const { createTelemetry } = require("../src/telemetry/core");
const { createOrganization, organizationRecipe, organizationTool } = require("../src/mas/organization");
const { filing, dispatchMatrix, organizationLimits } = require("../src/mas/organization-experiments");

async function main() {
  const [command, subject, filename, settingsFile] = process.argv.slice(2);
  if (!filename || (!["trace", "pause", "cancel", "continue", "resume", "start"].includes(command))
    || (command === "start" && subject !== "hierarchical" && !Object.hasOwn(experiment, subject))
    || (["start", "continue", "resume"].includes(command) && !settingsFile)) {
    throw new Error("Usage: mas-experiment.js start <single|centralized|society|hierarchical> <db> <chat/model.json> | <continue|resume> <run-id> <db> <chat/model.json> | <pause|cancel|trace> <run-id> <db>");
  }

  if (command !== "start" && !fs.existsSync(filename)) throw new Error("MAS database does not exist.");
  let provider;
  const runtime = createMasRuntime({ filename: path.resolve(filename), model: request => provider.model(request),
    recipes: { ...recipes, organization: organizationRecipe },
    tools: { ...tools, "organization-check": organizationTool({ "dispatch-matrix": dispatchMatrix }) } });
  try {
    if (settingsFile && ["start", "continue", "resume"].includes(command)) {
      const profileId = command === "start" ? process.env.CHARACTER_MAS_PROFILE_ID : runtime.exportTrace(subject).model.profileId;
      provider = bindConfiguredModel({ settingsFile: path.resolve(settingsFile), profileId, telemetry: createTelemetry(),
        credentials: endpoint => process.env.CHARACTER_MAS_API_KEY
          || (endpoint.origin === "https://api.deepseek.com" ? process.env.DEEPSEEK_API_KEY : undefined) });
    }
    let id = subject;
    if (command === "start") {
      id = subject === "hierarchical"
        ? createOrganization(runtime, { model: provider.selection, projectId: "mas-phase-2-experiment",
          input: filing, limits: organizationLimits, caseId: "equipment-dispatch-v1" })
        : runtime.create({ ...experiment[subject], projectId: "mas-phase-1-experiments", model: provider.selection, limits });
    }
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
