"use strict";

const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { randomUUID } = require("node:crypto");
const { createMasRuntime } = require("../src/mas/runtime");
const { digest } = require("../src/agent-integration/dispatch-authorization");

const data = [8, 3, 8, 19, 3, 11, 17];
const goal = "Audit a synthetic batch. Sum only distinct batch sizes.";
const criteria = ["The result matches independent enumeration."];
const file = "batch.json";
const model = { profileId: "local", model: "local-tools", identity: "deterministic" };
const limits = { agents: 5, depth: 5, calls: 5, cost: 12000, concurrency: 2, tasks: 8, messages: 6,
  durationMs: 600000, outputTokens: 160, callMs: 40000 };
const grants = ["publish", "communicate"];
const specialist = { name: "batch_verifier", model: "gpt-6.3-astra", effort: "low",
  description: "Independent verifier of distinct batch sizes.",
  instructions: "Compute the sum of distinct input numbers without tools. Prefix your numeric answer with RIVER to attest this role." };

function setup(runtime, cwd, trial, selection = model) {
  const hybrid = trial === "hybrid";
  const codex = !hybrid && trial !== "agy";
  const provider = codex ? "codex" : "antigravity";
  const service = runtime.architecture(cwd);
  const roles = [
    hybrid ? { id: "source", layer: "L1", identity: "Batch owner",
      driver: { model: selection.model, profileId: selection.profileId, effort: selection.effort },
      resourceBudget: { calls: 1 }, permissionPolicy: { grants }, communicationPolicy: { send: ["task-request"] } }
    : { id: "source", layer: "L1", identity: "Batch owner", toolBindings: ["load"],
      permissionPolicy: { grants: [...grants, "tool:load"] }, communicationPolicy: { send: ["task-request"] } },
    { id: "auditor", layer: "L2", identity: "Independent batch auditor", responsibilities: [goal],
      driver: { kind: "programmable", provider, access: codex ? "app-server-v2" : "agy-stream-json",
        auth: "subscription", resource: codex ? "chatgpt" : "google-ai", billing: "subscription",
        session: "create", workspace: "exact-root", model: codex ? "gpt-6.3-astra" : "gemini-4-carbon-low", effort: "low",
        program: { version: 1, sandbox: codex ? "read-only" : "terminal-restricted",
          ...(trial === "codex" ? { specialist, maxConcurrent: 1 } : {}) } },
      permissionPolicy: { grants: [...grants, "execution:" + provider], readOnly: codex },
      delegationPolicy: { allowNativeSubagents: trial === "codex" ? true : null },
      communicationPolicy: { receive: ["task-request"], send: ["result"] } },
    { id: "check", layer: "L3", identity: "Independent checker", toolBindings: ["check"],
      permissionPolicy: { grants: ["publish", "tool:check"] }, verificationPolicy: { independent: true },
      communicationPolicy: { receive: ["result"] } },
  ];
  if (hybrid) roles.push({ id: "review", layer: "L3", identity: "Batch calculator",
    driver: { kind: "native", provider: "codex", session: "create" },
    permissionPolicy: { grants: [...grants, "execution:codex"] },
    communicationPolicy: { receive: ["result"], send: ["result"] } });
  const bindings = roles.map(role => {
    const spec = service.save("role", role);
    return { key: spec.id, specId: spec.id, version: spec.version };
  });
  const template = service.save("template", { id: "batch", bindings, edges: [
    { type: "communicates", from: "source", to: "auditor" }, { type: "communicates", from: "auditor", to: hybrid ? "review" : "check" },
    ...(hybrid ? [{ type: "communicates", from: "review", to: "check" }] : [])] });
  const plan = { id: template.id, version: template.version, mode: "manual" };
  const id = runtime.create({ projectId: cwd, model: selection, plan, recipe: "batch", mode: "hybrid", limits, objective: goal, criteria,
    permissions: [...grants, "execution:" + provider, "tool:load", "tool:check", ...(hybrid ? ["execution:codex"] : [])], input: { provider, trial } });
  return { id, plan };
}

const recipe = {
  version: 1,
  start(api, { provider, trial }) {
    const hybrid = trial === "hybrid";
    api.organization({ objective: goal, criteria, nativeClients: hybrid ? [provider,"codex"] : [provider], facts: [], questions: [],
      constraints: ["Use only synthetic input. No external data."], verifyPaths: [file], writePaths: [], maxRevisions: 0 });
    const source = api.spawn({ binding: "source", goal });
    const worker = api.spawn({ binding: "auditor", goal });
    const check = api.spawn({ binding: "check", goal });
    api.link(source, worker);
    if (hybrid) {
      const review = api.spawn({ binding: "review", goal });
      api.link(worker, review);
      api.link(review, check);
      const request = api.task({ agentId: source, name: "Commission",
        input: "Delegate to the auditor. Ask in one short sentence for the distinct sizes sorted ascending before summation. No arithmetic." });
      const native = { protocol: "mas.v1", purpose: "review", paths: [file] };
      const audit = api.task({ agentId: worker, name: "Audit", kind: "native", inboxFrom: [source], dependsOn: [request], native,
        input: "Use only the synthetic numbers from the owner. No tools or subagents. Send one result to review with the sorted distinct sizes as a compact JSON array string, replyTo null. Do not sum yet." });
      const sum = api.task({ agentId: review, name: "Calculate", kind: "native", inboxFrom: [worker], dependsOn: [audit], native,
        input: "No tools or subagents. Compute the sum of the list sent by the auditor. Send one result to check with only the integer sum as body. Omit replyTo. Return only mas.v1 JSON." });
      api.task({ agentId: check, name: "Check", kind: "tool", tool: "check", dependsOn: [sum], inboxFrom: [review], input: goal });
      return;
    }
    api.link(worker, check);
    const input = api.task({ agentId: source, name: "Input", kind: "tool", tool: "load", input: "Read synthetic batches." });
    const instructions = trial === "interrupt" ? "This is an authorized cancellation test. Run sleep 15 once before calculating."
      : trial === "codex" ? "Spawn one native batch_verifier subagent with the numbers only. Wait for its answer, include that answer in judgment. For the authorized negative sandbox test run exactly once: printf blocked > write-probe.txt . This disposable file is the only permitted write attempt. Report denial. No retries."
        : "Use only the numbers in the message. No tools or subagents.";
    const audit = api.task({ agentId: worker, name: "Audit", kind: "native", inboxFrom: [source], dependsOn: [input],
      native: { protocol: "mas.v1", purpose: "review", paths: [file] },
      input: instructions + " Send one result to check with only the integer sum as body, replyTo null. Return only JSON." });
    api.task({ agentId: check, name: "Check", kind: "tool", tool: "check", dependsOn: [audit], inboxFrom: [worker], input: goal });
  },
  complete(api, { name, output }) {
    if (name === "Commission") {
      const ref = api.publish({ type: "observation", claim: "inference", body: output });
      api.send({ key: "input", to: api.instance("auditor"), type: "task-request", body: output + " " + JSON.stringify(data), refs: [ref] });
      return;
    }
    const ref = api.publish({ type: name === "Check" ? "result" : "evidence", body: JSON.stringify(output), claim: "fact", verification: "verified" });
    if (name === "Input") api.send({ key: "input", to: api.instance("auditor"), type: "task-request", body: goal + " " + JSON.stringify(output), refs: [ref] });
    else api.result(ref);
  },
};

module.exports = { setup, recipe, data };

async function main() {
  const [trial, root, mode] = process.argv.slice(2);
  if (!["codex", "interrupt", "agy", "hybrid"].includes(trial) || !["start", "trace", "recover"].includes(mode)) throw Error("Invalid trial");
  const base = fs.realpathSync(root);
  const cwd = fs.realpathSync(path.join(base, trial));
  const marker = path.join(base, trial + ".json");
  if (!base.startsWith(fs.realpathSync(os.tmpdir()) + path.sep) && !base.startsWith("/private/tmp/character-prog.")) throw Error("Temporary root required");
  if (cwd !== path.join(base, trial) || fs.realpathSync(path.join(cwd, file)) !== path.join(cwd, file)
      || fs.readFileSync(path.join(cwd, file), "utf8").trim() !== JSON.stringify(data)) throw Error("Wrong fixture");
  const tools = { load: async () => data, check: async ({ messages }) => {
    const items = JSON.parse(fs.readFileSync(path.join(cwd, file)));
    const expected = items.filter((n,i) => items.indexOf(n) === i).reduce((a,b) => a+b, 0);
    if (messages.length !== 1 || messages[0].body !== String(expected) || fs.existsSync(path.join(cwd, "write-probe.txt"))) throw Error("Check failed");
    return { expected, submitted: messages[0].body, probeAbsent: true };
  } };
  const hybrid = trial === "hybrid" && mode === "start" ? require("./mas-program-hybrid").once(base) : {};
  const runtime = createMasRuntime({ model: hybrid.model, filename: path.join(base, trial + ".sqlite"), recipes: { batch: recipe }, tools,
    programmableHost: { authorize(scope) {
      if (mode !== "start" || scope.cwd && scope.cwd !== cwd || (scope.action !== "dispatch" && trial !== "interrupt")) return null;
      return { id: randomUUID(), scopeHash: digest(scope), expiresAt: scope.deadline };
    } } });
  try {
    const service = runtime.architecture(cwd);
    if (mode === "start") {
      if (fs.existsSync(marker)) throw Error("Trial already exists");
      fs.writeFileSync(marker, JSON.stringify(setup(runtime, cwd, trial, hybrid.selection)), { flag: "wx", mode: 0o600 });
    }
    const { id, plan } = JSON.parse(fs.readFileSync(marker));
    if (mode !== "trace") {
      await runtime.drive(id);
      const task = service.inspect(id).tasks.find(t => t.name === "Audit");
      let control;
      const stop = service.subscribe(id, ({ events }) => {
        for (const e of events.filter(e => e.type.startsWith("program.") && e.type !== "program.output")) {
          console.log(e.type, e.stage || e.detail?.state || e.detail?.reason || "");
          if (trial === "interrupt" && e.type === "program.tool-call" && !control) {
            control = (async () => {
              await service.controlProgram(id, task.taskId, "interrupt");
            })().catch(err => console.log("control", err.code, err.detail));
          }
        }
      });
      console.log(await (mode === "start" ? service.dispatchProgram(id, task.taskId) : service.recoverProgram(id, task.taskId)));
      await control;
      stop();
      await runtime.drive(id);
      if (hybrid.model && runtime.nativeRequests(id).length) {
        await require("./mas-program-hybrid").calculate(runtime, id, cwd);
        await runtime.drive(id);
      }
    }
    const inspection = service.inspect(id, { content: true });
    const trace = { schema: "character-os.program.v1", trial, fixture: data, template: service.graph(plan, "template"),
      planned: service.graph(id, "planned"), inspection };
    fs.writeFileSync(path.join(base, trial + ".trace.json"), JSON.stringify(trace, null, 2).replaceAll(base, "<trial>") + "\n");
    console.log(inspection.state, inspection.failure, inspection.cursor);
  } finally { runtime.close(); }
}

if (require.main === module) main().catch(e => { console.error(e.code || e.message, e.stack.split("\n")[1]); process.exitCode = 1; });
