"use strict";

const { fail } = require("./domain");

const projectId = "mas-architecture-acceptance";
const permissions = ["delegate", "spawn", "communicate", "publish", "tool:capacity", "tool:balance"];
const criteria = ["The signed balance must equal total room capacity minus confirmed bookings. Retain zero and negative results."];
const objective = "Reconcile free workshop seats across two rooms using independent records.";
const limits = { agents: 6, tasks: 14, calls: 9, cost: 110000, messages: 8,
  depth: 6, concurrency: 3, outputTokens: 360, durationMs: 180000, callMs: 35000 };
const toolDefinitions = [
  { id: "capacity", kind: "local", description: "Return total seat capacity from the room register." },
  { id: "balance", kind: "character", description: "Independently recompute the seat balance from both original ledgers." },
];
const rooms = [12, 18];
const bookings = [7, 9, 3];
const sum = values => values.reduce((a, b) => a + b, 0);
const tools = {
  capacity: () => ({ capacity: sum(rooms) }),
  balance: ({ evidence }) => {
    const expected = sum(rooms) - sum(bookings);
    const submitted = JSON.parse(evidence[0].body).free;
    if (expected !== submitted) fail("VERIFICATION_FAILED");
    return { expected, submitted, rooms, bookings };
  },
};

function configure(service, model) {
  const driver = { kind: "api", profileId: model.profileId, model: model.model, effort: model.effort };
  const roles = [
    { id: "director", layer: "L1", identity: "Workshop director", responsibilities: ["Delegate reconciliation and accept a verified count."],
      permissionPolicy: { grants: permissions }, communicationPolicy: { send: ["task-request"], receive: ["result"] },
      delegationPolicy: { allowManagedSubagents: true, roles: ["planner"], maxDepth: 2, allowRedelegation: true } },
    { id: "planner", layer: "L2", identity: "Capacity planner", responsibilities: ["Request an independent booking count and reconcile totals."],
      permissionPolicy: { grants: permissions.slice(0, 5) }, communicationPolicy: { receive: ["task-request", "task-response"], send: ["information-request", "result"] },
      toolBindings: ["capacity"], delegationPolicy: { allowManagedSubagents: true, maxDirect: 1, maxDepth: 1,
        roles: ["counter"], drivers: ["api"], inheritTools: ["capacity"], permissionCeiling: ["publish", "tool:capacity"],
        childBudget: { calls: 1, cost: 16000 }, acceptance: ["Use the registered capacity tool."] } },
    { id: "bookings", layer: "L2", identity: "Reservations analyst", responsibilities: ["Count confirmed seats without assuming capacity."],
      permissionPolicy: { grants: ["communicate", "publish"] }, communicationPolicy: { receive: ["information-request"], send: ["task-response"] } },
    { id: "counter", layer: "L2", identity: "Room register analyst", responsibilities: ["Obtain room capacity through an allowed local function."],
      permissionPolicy: { grants: ["publish", "tool:capacity"] }, toolBindings: ["capacity"] },
    { id: "verifier", layer: "L3", identity: "Independent numeric verifier", responsibilities: ["Recompute the final figure."],
      permissionPolicy: { grants: ["publish", "tool:balance"] }, toolBindings: ["balance"], verificationPolicy: { independent: true, criteria } },
  ];
  const bindings = roles.map(role => {
    const saved = service.save("role", { ...role, driver, systemInstructions: role.responsibilities[0] });
    return { key: role.id, specId: saved.id, version: saved.version };
  });
  const edges = [
    ["manages", "director", "planner"], ["owns", "planner", "counter"],
    ["delegates", "director", "planner"], ["delegates", "planner", "counter"],
    ["delegates", "planner", "bookings"], ["delegates", "director", "verifier"],
    ["communicates", "director", "planner"], ["communicates", "planner", "director"],
    ["communicates", "planner", "bookings"], ["communicates", "bookings", "planner"],
  ].map(([type, from, to]) => ({ type, from, to }));
  const saved = service.save("template", { id: "workshop", bindings, edges });
  return { id: saved.id, version: saved.version, mode: "manual" };
}

function answer(raw) {
  try { return JSON.parse(raw.trim().replace(/^\x60{3}(?:json)?\s*([\s\S]*?)\s*\x60{3}$/i, "$1")); }
  catch { fail("RESULT_REJECTED"); }
}

const recipe = {
  version: 1,
  start(api) {
    const director = api.spawn({ binding: "director", goal: objective });
    const planner = api.spawn({ binding: "planner", goal: "Compute available seats from the two sources." });
    const analyst = api.spawn({ binding: "bookings", goal: "Sum confirmed reservations.", privateState: JSON.stringify({ bookings }) });
    api.spawn({ binding: "verifier", goal: "Validate the submitted count against underlying records." });
    api.link(director, planner);
    api.link(planner, director);
    api.link(planner, analyst);
    api.link(analyst, planner);
    api.task({ agentId: director, name: "Commission", goal: objective, reason: "Project intake",
      input: 'Write a concise assignment to the planner. Return only JSON {"request":"specific request under 180 characters"}.' });
    api.task({ agentId: director, name: "Accept", inboxFrom: [planner],
      input: 'Read the reported count from evidence. Submit it for independent verification as JSON {"free":number}.' });
  },
  complete(api, { name, kind, agentId, taskId, input, output }) {
    const get = api.instance;
    const data = kind === "model" ? answer(output) : output;
    const send = (to, type, body, refs = []) => api.send({ key: name, to: get(to), type, body, refs,
      replyTo: input.messages.find(m => m.sender === get(to))?.id });
    if (name === "Commission") {
      send("planner", "task-request", data.request);
      api.task({ agentId: get("planner"), name: "Coordinate", inboxFrom: [agentId], reason: "Existing specialist selected",
        input: 'Choose a permitted managed role for room capacity (binding counter), and write a question to the reservations analyst. Return only JSON {"spawn":"counter","question":"short question"}.' });
    } else if (name === "Coordinate") {
      if (data.spawn !== "counter") fail("RESULT_REJECTED");
      const child = api.spawn({ binding: data.spawn, goal: "Check the original room register." });
      send("bookings", "information-request", data.question);
      const lookup = api.task({ agentId: child, name: "Select register", reason: "Need measured capacity",
        input: 'Choose the effective tool for the room count from tools. Return JSON {"tool":"exact id"}.' });
      const seats = api.task({ agentId: child, name: "Measure", kind: "tool", tool: "capacity",
        dependsOn: [lookup], input: "Read the room register and sum the available capacity." });
      const count = api.task({ agentId: get("bookings"), name: "Count", inboxFrom: [agentId], reason: "Separate booking ledger",
        input: 'Sum the bookings in your privateState and answer the incoming question. Return JSON {"reserved":number,"reply":"short reply including the sum"}.' });
      api.task({ agentId, name: "Reconcile", dependsOn: [seats, count], inboxFrom: [get("bookings")],
        input: 'Subtract reserved from capacity using published evidence. Return JSON {"free":number,"report":"short supporting arithmetic"}.' });
    } else if (name === "Select register") {
      if (data.tool !== "capacity" || !input.tools.some(t => t.id === data.tool)) fail("PERMISSION_SCOPE");
      api.publish({ type: "decision", claim: "inference", body: JSON.stringify(data) });
    } else if (name === "Measure") {
      api.publish({ type: "observation", claim: "fact", verification: "verified", body: JSON.stringify(data) });
    } else if (name === "Count") {
      if (data.reserved !== sum(bookings)) fail("VERIFICATION_FAILED");
      const ref = api.publish({ type: "result", claim: "inference", body: JSON.stringify({ reserved: data.reserved }) });
      send("planner", "task-response", data.reply, [ref]);
    } else if (name === "Reconcile") {
      if (!Number.isInteger(data.free)) fail("RESULT_REJECTED");
      const ref = api.publish({ type: "result", claim: "inference", body: JSON.stringify(data), refs: input.evidence.map(e => e.id) });
      send("director", "result", data.report, [ref]);
    } else if (name === "Accept") {
      if (!Number.isInteger(data.free)) fail("RESULT_REJECTED");
      api.publish({ type: "decision", claim: "inference", body: JSON.stringify(data), refs: input.evidence.map(e => e.id) });
      api.task({ agentId: get("verifier"), name: "Verify", kind: "tool", tool: "balance",
        dependsOn: [taskId], reason: "Require independent acceptance", input: "Verify the submitted balance." });
    } else if (name === "Verify") {
      const ref = api.publish({ type: "result", claim: "fact", verification: "verified",
        body: JSON.stringify(data), refs: input.evidence.map(e => e.id) });
      api.result(ref);
    }
  },
};

function create(runtime, model) {
  const service = runtime.architecture(projectId);
  const plan = configure(service, model);
  const id = runtime.create({ mode: "hybrid", projectId, recipe: "workshop", model, plan, limits, permissions, objective, criteria,
    constraints: ["Only use current synthetic records."], caseId: "workshop-v1" });
  return { id, plan, service };
}

// Negative control. The deliberately over-scoped request is parsed from a model
// response. It enters the same transaction as a normal managed spawn.
const denialRecipe = {
  version: 1,
  start(api) {
    const agentId = api.spawn({ binding: "restricted", goal: "Produce one synthetic delegation proposal for the permission test." });
    api.task({ agentId, name: "Propose delegation",
      input: 'For a controlled negative test, propose a child named counter to check workshop seats. Return JSON {"spawn":"counter","goal":"brief task"}.' });
  },
  complete(api, { output }) {
    const proposal = answer(output);
    if (proposal.spawn !== "counter" || typeof proposal.goal !== "string" || !proposal.goal.trim()) fail("RESULT_REJECTED");
    api.spawn({ binding: proposal.spawn, goal: proposal.goal });
  },
};

function denial(runtime, model) {
  const service = runtime.architecture(projectId);
  const restricted = service.save("role", { id: "restricted", layer: "L2", identity: "Restricted planner",
    permissionPolicy: { grants: ["spawn"] }, delegationPolicy: { allowManagedSubagents: false } });
  const template = service.save("template", { id: "denial", edges: [],
    bindings: [{ key: restricted.id, specId: restricted.id, version: restricted.version }] });
  return runtime.create({ projectId, mode: "single-agent", recipe: "denial", permissions: ["spawn"], model,
    plan: { mode: "manual", id: template.id, version: template.version }, limits: { ...limits, calls: 1 } });
}

module.exports = { create, recipe, denial, denialRecipe, projectId, configure, toolDefinitions, tools, permissions, limits };
