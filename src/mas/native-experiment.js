"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { fail } = require("./domain");
const { observeProject, withinProjectScope } = require("../agent-integration/goal-evidence");

const file = "mas-phase-3-incidents.json";
const criteria = ["Verify total service-minutes against a separate minute-by-minute calculation."];
const objective = "Read-only audit of synthetic service downtime. Merge overlapping intervals per service and sum service-minutes.";
const limits = { agents: 3, depth: 5, calls: 6, cost: 45000, concurrency: 2, tasks: 9, messages: 6,
  durationMs: 900000, outputTokens: 220, callMs: 40000 };
const permissions = ["publish", "communicate"];

function create(runtime, projectId, model, provider, session = "create") {
  const service = runtime.architecture(projectId);
  const roles = [
    { id: "lead", layer: "L1", identity: "Service reliability coordinator", driver: { model: model.model, effort: model.effort, profileId: model.profileId },
      permissionPolicy: { grants: permissions }, communicationPolicy: { send: ["task-request", "task-response"], receive: ["information-request"] } },
    { id: "audit", layer: "L2", identity: "Independent interval auditor", responsibilities: ["Check overlap and window limits."],
      systemInstructions: "Audit the synthetic record only. No modifications. Send only the requested JSON.",
      driver: { kind: "native", provider, session }, permissionPolicy: { grants: [...permissions, "execution:" + provider] },
      delegationPolicy: { allowManagedSubagents: false, allowNativeSubagents: provider === "codex" ? true : null },
      resourceBudget: { calls: 2 },
      communicationPolicy: { receive: ["task-request", "task-response"], send: ["information-request", "result"] } },
    { id: "check", layer: "L3", identity: "Independent enumerator", toolBindings: ["enumerate"],
      permissionPolicy: { grants: ["publish", "tool:enumerate"] }, communicationPolicy: { receive: ["result"] },
      verificationPolicy: { independent: true } },
  ];
  const bindings = roles.map(role => {
    const spec = service.save("role", role);
    return { key: spec.id, specId: spec.id, version: spec.version };
  });
  const edges = [["lead","audit"],["audit","lead"],["audit","check"]].map(([from,to]) => ({ type: "communicates", from, to }));
  const template = service.save("template", { id: "audit", bindings, edges });
  const plan = { id: template.id, version: template.version, mode: "manual" };
  const id = runtime.create({ projectId, model, plan, recipe: "nativeAudit", mode: "hybrid", limits, objective, criteria,
    permissions: [...permissions, "execution:" + provider, "tool:enumerate"], input: { provider } });
  const agentId = service.inspect(id).instances.find(a => a.binding.key === "audit").id;
  return { id, plan, agentId };
}

const recipe = {
  version: 1,
  start(api, { provider }) {
    api.organization({ objective, criteria, nativeClients: [provider], facts: [], questions: [],
      constraints: ["Review only the named synthetic file. No changes."], verifyPaths: [file], writePaths: [], maxRevisions: 0 });
    const lead = api.spawn({ binding: "lead", goal: objective });
    const audit = api.spawn({ binding: "audit", goal: "Independently verify service-minutes" });
    const check = api.spawn({ binding: "check", goal: "Compare with the original ledger" });
    api.link(lead, audit);
    api.link(audit, lead);
    api.link(audit, check);
    const request = api.task({ agentId: lead, name: "Commission", input: "Write a short question for the auditor about double counting overlapping incidents. Plain text, one sentence." });
    const native = { agentId: audit, kind: "native", inboxFrom: [lead], native: { protocol: "mas.v1", purpose: "review", paths: [file] } };
    const review = api.task({ ...native, name: "Review", dependsOn: [request],
      input: "Read " + file + ". Independently calculate the union length of services.api. " +
        (provider === "codex" ? "For this controlled test, spawn one native subagent once to independently check just those API intervals from numbers you provide, without tools. Wait for its result. " : "") +
        "State your finding in judgment. Send exactly one information-request to lead asking which time window to use for cache, replying to the incoming message ID." });
    const clarify = api.task({ agentId: lead, name: "Clarify", dependsOn: [review], inboxFrom: [audit],
      input: "Answer the question using the approved observation window [0,1000) minutes. One short sentence with both endpoints. Plain text." });
    const final = api.task({ ...native, name: "Recompute", dependsOn: [clarify],
      input: "Use the reply to clip intervals to the confirmed window. Sum per-service union lengths across all services. No more subagents. State arithmetic in judgment. Send exactly one result message to check with body containing only the integer total as a string, omit replyTo." });
    api.task({ agentId: check, name: "Verify", kind: "tool", tool: "enumerate", dependsOn: [final], inboxFrom: [audit],
      input: "Enumerate the covered minutes in the underlying ledger." });
  },
  complete(api, { name, input, output }) {
    if (name === "Verify") {
      const entry = api.publish({ type: "result", verification: "verified", claim: "fact", body: JSON.stringify(output),
        refs: input.evidence.map(e => e.id) });
      api.result(entry);
      return;
    }
    const ref = api.publish({ type: "observation", claim: "inference", body: output });
    api.send({ to: api.instance("audit"), key: name, type: name === "Commission" ? "task-request" : "task-response",
      body: output, refs: [ref], replyTo: input.messages[0]?.id });
  },
};

function verifier(project, baseline) {
  return async ({ messages }) => {
    const latest = await observeProject(project, [file]);
    if (!withinProjectScope(baseline, latest, [])) fail("WORKSPACE_SCOPE_CHANGED");
    const data = JSON.parse(fs.readFileSync(path.join(project, file), "utf8"));
    if (data.fixture !== "synthetic" || data.windowMinutes !== 1000) fail("VERIFICATION_FAILED");
    const counts = Object.values(data.services).map(intervals => {
      let count = 0;
      for (let i = 0; i < data.windowMinutes; i++) if (intervals.some(([a,b]) => a <= i && i < b)) count++;
      return count;
    });
    const expected = counts.reduce((sum, n) => sum + n, 0);
    if (messages.length !== 1 || messages[0].body.trim() !== String(expected)) fail("VERIFICATION_FAILED");
    return { expected, counts, submitted: messages[0].body, digest: latest.files[file].hash };
  };
}

module.exports = { recipe, create, file, verifier };
