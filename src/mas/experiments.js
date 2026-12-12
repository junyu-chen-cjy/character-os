"use strict";

const { fail } = require("./domain");

const shardValues = { cedar: [11, 7, -2, 19], willow: [4, 13, 8, -5] };
const sum = values => values.reduce((total, value) => total + value, 0);

function parse(output) {
  try {
    const text = output.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, "$1");
    const value = JSON.parse(text);
    if (value && typeof value === "object" && !Array.isArray(value)) return value;
  } catch {}
  fail("RESULT_REJECTED");
}

function report(api, type, body, refs = []) {
  return api.publish({ type, claim: "inference", body: JSON.stringify(body), refs });
}

function verified(api, output) {
  const entry = api.publish({ type: "result", claim: "fact", verification: "verified",
    body: JSON.stringify(output.result), refs: output.refs });
  api.result(entry);
}

function cognitive(api, role, goal, privateState, permissions) {
  return api.spawn({ definition: { role }, goal, privateState, permissions });
}

const centralized = {
  version: 1,
  start(api) {
    const organizer = cognitive(api, "Coordinator", "Calculate and independently verify the sum of the two ledger shards.");
    api.task({ agentId: organizer, name: "decompose",
      input: 'Assign one distinct worker to each of the two independent ledger shards cedar and willow. Return JSON {"assignments":[{"shard":"cedar","role":"short distinct role label"},{"shard":"willow","role":"short distinct role label"}]}. You have shard names only.' });
  },
  complete(api, { name, agentId, input, output }) {
    if (name === "verify-sum") return verified(api, output);
    const value = parse(output);
    if (name === "decompose") {
      const { assignments } = value;
      if (!Array.isArray(assignments) || assignments.length !== 2
        || !Object.keys(shardValues).every(shard => assignments.some(item => item?.shard === shard))
        || assignments[0].role === assignments[1].role) fail("RESULT_REJECTED");
      report(api, "decision", { assignments });
      const children = assignments.map(({ shard, role }) => {
        const worker = cognitive(api, role, `Calculate the subtotal for ${shard}.`,
          `Authorized dataset for ${shard}: ${JSON.stringify(shardValues[shard])}.`, ["publish"]);
        return api.task({ agentId: worker, name: shard, input: 'Sum the integers in privateState. Return JSON {"subtotal":number}.' });
      });
      const merge = api.task({ agentId, name: "merge", dependsOn: children,
        input: 'Merge the two subtotals in evidence by addition. Return JSON {"total":number}.' });
      api.task({ agentId, name: "verify-sum", kind: "tool", tool: "verify-sum", dependsOn: [...children, merge],
        input: "Recompute shard subtotals from the dataset and verify the merged result." });
    } else if (name === "merge") {
      if (!Number.isSafeInteger(value.total)) fail("RESULT_REJECTED");
      report(api, "result", { total: value.total }, input.evidence.map(entry => entry.id));
    } else {
      if (!Object.hasOwn(shardValues, name) || !Number.isSafeInteger(value.subtotal)) fail("RESULT_REJECTED");
      report(api, "result", { shard: name, subtotal: value.subtotal });
    }
  },
};

const single = {
  version: 1,
  start(api) {
    const agentId = cognitive(api, "Ledger analyst", "Calculate and verify the sum of the two ledger shards.");
    api.task({ agentId, name: "sum", input: `Calculate both subtotals and their sum from ${JSON.stringify(shardValues)}. Return JSON {"cedar":number,"willow":number,"total":number}.` });
  },
  complete(api, { name, agentId, taskId, output }) {
    if (name === "verify-sum") return verified(api, output);
    const value = parse(output);
    if (!["cedar", "willow", "total"].every(key => Number.isSafeInteger(value[key]))) fail("RESULT_REJECTED");
    for (const shard of Object.keys(shardValues)) report(api, "result", { shard, subtotal: value[shard] });
    report(api, "result", { total: value.total });
    api.task({ agentId, name: "verify-sum", kind: "tool", tool: "verify-sum", dependsOn: [taskId],
      input: "Recompute shard subtotals from the dataset and verify the total." });
  },
};

const rule = "Choose a slot only if the speaker is available and the room is accessible. Prefer A when both slots qualify. Choose neither if both are ruled out.";
const voters = {
  facilities: { vote: "A", observation: "Slot A room is accessible. Slot B room is inaccessible." },
  speaker: { vote: "B", observation: "The speaker is unavailable in slot A and available in slot B." },
};

const society = {
  version: 2,
  start(api) {
    const agents = {};
    for (const [name, item] of Object.entries(voters)) {
      agents[name] = cognitive(api, name, rule, item.observation);
    }
    api.link(agents.facilities, agents.speaker);
    api.link(agents.speaker, agents.facilities);
    const updates = Object.entries(agents).map(([name, agentId]) => {
      const peer = agents[name === "facilities" ? "speaker" : "facilities"];
      const initial = api.task({ agentId, name: `initial-${name}`,
        input: 'Report ONLY the constraint you observed in privateState as booleans for slots A and B, with field constraint set to "accessible" or "speakerAvailable". Privately assume the other constraint holds for both slots to choose a provisional vote. Ask your peer a concrete question about an unknown constraint. Return JSON {"vote":"A or B","observation":{"constraint":"string","A":true,"B":false},"challenge":"string"}. The booleans in the example are placeholders.' });
      return api.task({ agentId, name: `update-${name}`, dependsOn: [initial], inboxFrom: [peer],
        input: 'Reconsider the provisional vote. Read your own observation in privateState and the peer evidence message containing their measured constraint and booleans for A and B. Use the peer booleans in place of your earlier assumptions. A slot qualifies only when both constraints are true for it. Answer the critique. Return JSON with keys vote (one of "A", "B", "neither") and reason (one sentence under 200 characters mentioning both constraints).' });
    });
    const reviewer = cognitive(api, "Evidence checker", "Compare the final positions without forcing agreement.", "", ["publish", "tool:verify-debate"]);
    api.task({ agentId: reviewer, name: "verify-debate", kind: "tool", tool: "verify-debate", dependsOn: updates,
      input: "Compare independent positions and report how they relate to the original observations." });
  },
  complete(api, { name, input, output }) {
    if (name === "verify-debate") return verified(api, output);
    const value = parse(output);
    const [stage, voter] = name.split("-");
    if (stage === "initial") {
      const { observation } = value;
      const constraint = voter === "facilities" ? "accessible" : "speakerAvailable";
      if (!["A", "B"].includes(value.vote) || observation?.constraint !== constraint
        || typeof observation.A !== "boolean" || typeof observation.B !== "boolean" || !shortText(value.challenge)) fail("RESULT_REJECTED");
      const refs = [report(api, "observation", { voter, vote: value.vote, observation: value.observation })];
      const [peer] = api.peers();
      api.send({ to: peer, key: `${name}-position`, type: "evidence", refs, body: JSON.stringify(observation) });
      api.send({ to: peer, key: `${name}-question`, type: "critique", refs, body: value.challenge });
    } else {
      const votes = new Map([["a", "A"], ["b", "B"], ["neither", "neither"]]);
      const vote = typeof value.vote === "string" && votes.get(value.vote.trim().toLowerCase());
      if (!vote || !shortText(value.reason, 850)) fail("RESULT_REJECTED");
      const question = input.messages.find(message => message.type === "critique");
      const initial = input.evidence.find(entry => JSON.parse(entry.body).voter === voter);
      if (!question || !initial) fail("RESULT_REJECTED");
      const refs = input.evidence.map(entry => entry.id);
      const result = { voter, initial: JSON.parse(initial.body).vote, updated: vote, reason: value.reason };
      const update = report(api, "decision", result, refs);
      api.send({ to: question.sender, key: `${name}-response`, type: "task-response", body: value.reason, refs: [update], replyTo: question.id });
    }
  },
};

function shortText(value, max = 450) {
  return typeof value === "string" && value.trim().length > 0 && value.length <= max;
}

const tools = {
  "verify-sum": ({ evidence }) => {
    const rows = evidence.map(entry => JSON.parse(entry.body));
    const subtotals = Object.entries(shardValues).map(([shard, values]) => ({ shard, subtotal: sum(values) }));
    const total = sum(subtotals.map(row => row.subtotal));
    if (rows.length !== 3 || !subtotals.every(row => rows.some(item => item.shard === row.shard && item.subtotal === row.subtotal))
      || !rows.some(row => row.total === total)) fail("VERIFICATION_FAILED");
    return { result: { total, subtotals }, refs: evidence.map(entry => entry.id) };
  },
  "verify-debate": ({ evidence }) => {
    const positions = evidence.map(entry => JSON.parse(entry.body));
    if (positions.length !== 2 || !Object.keys(voters).every(voter => positions.some(row => row.voter === voter))) fail("VERIFICATION_FAILED");
    return { result: { positions, consensus: positions[0].updated === positions[1].updated ? positions[0].updated : null,
      independentlyExpected: "neither", positionsMatchingEvidence: positions.filter(row => row.updated === "neither").length },
    refs: evidence.map(entry => entry.id) };
  },
};

const recipes = { "centralized-ledger": centralized, "single-ledger": single, "society-scheduling": society };
const experiment = {
  centralized: { recipe: "centralized-ledger", mode: "centralized", caseId: "ledger-v1",
    permissions: ["spawn", "delegate", "publish", "tool:verify-sum"] },
  single: { recipe: "single-ledger", mode: "single-agent", caseId: "ledger-v1",
    permissions: ["delegate", "publish", "tool:verify-sum"] },
  society: { recipe: "society-scheduling", mode: "decentralized-debate", caseId: "scheduling-v1",
    permissions: ["communicate", "publish", "tool:verify-debate"] },
};

const limits = { agents: 4, depth: 3, calls: 4, cost: 18_000, messages: 8, durationMs: 65_000,
  concurrency: 2, tasks: 8, outputTokens: 300, callMs: 22_000 };

module.exports = { experiment, recipes, tools, limits };
