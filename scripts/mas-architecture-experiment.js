"use strict";

const fs = require("node:fs");
const { createMasRuntime } = require("../src/mas/runtime");
const { bindConfiguredModel } = require("../src/mas/configured-model");
const { createTelemetry } = require("../src/telemetry/core");
const workshop = require("../src/mas/architecture-experiment");

async function main() {
  const [filename, settingsFile] = process.argv.slice(2);
  if (!settingsFile || !filename || fs.existsSync(filename)) throw new Error("Supply a new database path and the configured chat/model.json");
  const provider = bindConfiguredModel({ settingsFile, profileId: process.env.CHARACTER_MAS_PROFILE_ID, telemetry: createTelemetry(),
    credentials: url => process.env.CHARACTER_MAS_API_KEY || (url.origin === "https://api.deepseek.com" ? process.env.DEEPSEEK_API_KEY : undefined) });
  const runtime = createMasRuntime({ filename, recipes: { workshop: workshop.recipe, denial: workshop.denialRecipe }, tools: workshop.tools,
    toolDefinitions: workshop.toolDefinitions, model: provider.model });
  try {
    const { id, service, plan } = workshop.create(runtime, provider.selection);
    const template = service.graph(plan, "template");
    const planned = service.graph(plan, "planned");
    const trace = await runtime.drive(id);
    const inspection = service.inspect(id, { content: true });
    const apiReport = service.capabilities({ kind: "api" });
    const codexReport = service.capabilities({ kind: "native", provider: "codex" });
    const negativeId = workshop.denial(runtime, provider.selection);
    await runtime.drive(negativeId);
    const negativeControl = service.inspect(negativeId, { content: true });
    const result = { schema: "character-os.architecture.acceptance.v1", template, planned, inspection,
      providers: [apiReport, codexReport], trace, negativeControl };
    process.stdout.write(JSON.stringify(result, null, 2) + "\n");
    if (trace.state !== "completed" || !trace.resultRef || negativeControl.failure !== "MANAGED_DENIED"
        || negativeControl.instances.length !== 1) process.exitCode = 1;
  } finally { runtime.close(); }
}
main().catch(error => {
  process.stderr.write((error.code || error.message) + "\n");
  process.exitCode = 1;
});
