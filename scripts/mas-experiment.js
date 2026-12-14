"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { createMasRuntime } = require("../src/mas/runtime");
const { bindConfiguredModel } = require("../src/mas/configured-model");
const { experiment, recipes, tools, limits } = require("../src/mas/experiments");
const { createTelemetry } = require("../src/telemetry/core");
const { societyTool } = require("../src/mas/society");
const society = require("../src/mas/society-experiments");
const { createDeliberation, createOrganization, organizationRecipe, organizationTool } = require("../src/mas/organization");
const { filing, dispatchMatrix, organizationLimits } = require("../src/mas/organization-experiments");

async function main() {
  const [command, subject, filename, settingsFile] = process.argv.slice(2);
  const compare = subject?.startsWith("compare-") && society.comparisons.includes(subject.slice(8));
  if (!filename || (!["trace", "pause", "cancel", "continue", "resume", "start"].includes(command))
    || (command === "start" && !compare && !["hierarchical", "debate", "consensus"].includes(subject) && !Object.hasOwn(experiment, subject))
    || (["start", "continue", "resume"].includes(command) && !settingsFile)) {
    throw new Error("Usage: mas-experiment.js start <single|centralized|society|hierarchical|debate|consensus|compare-MODE> <db> <chat/model.json> | <continue|resume> <run-id> <db> <chat/model.json> | <pause|cancel|trace> <run-id> <db>");
  }

  if (command !== "start" && !fs.existsSync(filename)) throw new Error("MAS database does not exist.");
  let provider;
  const runtime = createMasRuntime({ filename: path.resolve(filename), model: request => provider.model(request),
    recipes: { ...recipes, organization: organizationRecipe },
    tools: { ...tools, society: societyTool(society.fixtures), "organization-check": organizationTool({ "dispatch-matrix": dispatchMatrix, "shared-sites": society.centralCheck }) } });
  try {
    if (settingsFile && ["start", "continue", "resume"].includes(command)) {
      const profileId = command === "start" ? process.env.CHARACTER_MAS_PROFILE_ID : runtime.exportTrace(subject).model.profileId;
      provider = bindConfiguredModel({ settingsFile: path.resolve(settingsFile), profileId, telemetry: createTelemetry(),
        credentials: endpoint => process.env.CHARACTER_MAS_API_KEY
          || (endpoint.origin === "https://api.deepseek.com" ? process.env.DEEPSEEK_API_KEY : undefined) });
    }
    let id = subject;
    if (command === "start") {
      if (compare) {
        const options = society.comparison(subject.slice(8));
        const create = ["centralized", "hybrid"].includes(options.mode) ? createOrganization : createDeliberation;
        id = create(runtime, { ...options, model: provider.selection, projectId: "mas-phase-3-experiments" });
      } else if (["debate", "consensus"].includes(subject)) {
        id = createDeliberation(runtime, { model: provider.selection, projectId: "mas-phase-3-experiments",
          input: society[subject], limits: society.limits, caseId: subject === "debate" ? "site-disruption-v1" : "controlled-certificate-v1" });
      } else id = subject === "hierarchical"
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
