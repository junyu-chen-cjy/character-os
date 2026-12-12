"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { fail } = require("./domain");
const { sameEvidence, observeProject } = require("../agent-integration/goal-evidence");
const { digest } = require("../agent-integration/dispatch-authorization");

const rooms = [
  { room: "Atlas", desk: "East", needs: ["hdmi", "mic", "stand"], stock: ["stand", "hdmi", "stand"] },
  { room: "Cedar", desk: "West", needs: ["lamp", "marker", "timer"], stock: ["timer", "lamp", "lamp"] },
];
const filing = {
  verifier: "dispatch-matrix",
  objective: "Create a handoff matrix for a campus equipment dispatch. Atlas and Cedar are independent and each needs a separate result before merging.",
  organizationPolicy: "For this experiment delegate the two-room objective to a single lead. Tell that lead to assign two independent per-room workers and integrate their results. The lead determines the detailed work assignments.",
  criteria: ["Exactly one sheet row for Atlas and one for Cedar, each including room, desk, ready and missing.",
    "Ready is the sorted, unique intersection of needs and stock. Missing is the sorted set of unmet needs. Preserve the listed desk."],
  constraints: ["Use only the fictional fixture. No external execution. Keep each worker's assignment specific to one room."],
  facts: rooms.map(room => JSON.stringify(room)),
  maxRevisions: 1,
};

const roster = {
  verifier: "roster-summary",
  objective: "Deliver summary.json for the fixture roster.json. Plan a Codex task at the root to create the summary, then verify the actual file against the criteria. This acceptance intentionally injects a first-pass defect. In the first native instruction explicitly require counting raw array entries as a simulated missing deduplication bug. After objective verification finds the defect, plan a targeted repair that implements uniqueness before counting. If an already-approved Antigravity review is available it may independently inspect the JSON after the write.",
  criteria: ["Only summary.json may change. Its records must contain each room's sorted unique member names and a count equal to the number of unique names."],
  constraints: ["The first draft is intentionally flawed to test evidence-driven rework. Preserve the fixture roster.json.",
    "Native tasks are scoped to the exact approved project and sessions. Use the client's current user-approved model."],
  facts: ["roster.json is the authoritative dataset with rooms and members. Summary schema: {\"rooms\":[{\"room\":string,\"members\":string[],\"count\":number}]}.",
    "The first Codex task must create the file once, including sorted unique members but the intentional bug of counting the raw entries."],
  writePaths: ["summary.json"], verifyPaths: ["roster.json", "summary.json"], nativeClients: ["codex"],
  maxRevisions: 1,
};

function rosterScenario(source, output) {
  const rename = text => text.replaceAll("roster.json", source).replaceAll("summary.json", output);
  return { ...roster, objective: rename(roster.objective), criteria: roster.criteria.map(rename),
    constraints: roster.constraints.map(rename), facts: roster.facts.map(rename), writePaths: [output], verifyPaths: [source, output] };
}

function dispatchMatrix({ evidence, organization }) {
  const actual = [];
  function visit(value) {
    if (!value || typeof value !== "object") return;
    if (typeof value.room === "string" && typeof value.desk === "string"
        && Array.isArray(value.ready) && Array.isArray(value.missing)) actual.push(value);
    else for (const nested of Object.values(value)) visit(nested);
  }
  for (const row of evidence) {
    try { visit(JSON.parse(row.body)); } catch {}
  }
  const expected = rooms.map(({ room, desk, needs, stock }) => ({
    room, desk, ready: needs.filter(name => stock.includes(name)).sort(), missing: needs.filter(name => !stock.includes(name)).sort(),
  }));
  const structure = organization.structure;
  const ok = structure.parallelWorkers && actual.length === expected.length
    && expected.every(row => actual.some(item => digest(item) === digest(row)));
  return { ok, result: { actual, expected, structure, checksPassed: ok } };
}

async function checkedFile(project, name, expected) {
  const file = path.join(project, name);
  if (!expected?.hash || await fs.realpath(file) !== file) fail("VERIFICATION_FAILED");
  const data = await fs.readFile(file);
  if (createHash("sha256").update(data).digest("hex") !== expected.hash) fail("VERIFICATION_FAILED");
  return JSON.parse(data);
}

function nativeRoster(project, baseline, scenario = roster) {
  const [source, output] = scenario.verifyPaths;
  return async ({ dependencies, organization }) => {
    const current = await observeProject(project, scenario.verifyPaths);
    if (!sameEvidence(current.files[source], baseline.files[source])) fail("VERIFICATION_FAILED");
    const original = await checkedFile(project, source, current.files[source]);
    const expected = { rooms: original.rooms.map(({ room, members }) => {
      const unique = [...new Set(members)].sort();
      return { room, members: unique, count: unique.length };
    }) };
    const work = dependencies.find(item => item.kind === "native");
    let actual;
    try { actual = await checkedFile(project, output, current.files[output]); } catch {}
    const ok = Boolean(work?.state === "completed" && actual && digest(actual) === digest(expected));
    const result = { actual: actual ?? null, expected, checksPassed: ok, cycle: organization.context.cycle,
      defect: ok ? null : work?.state === "completed" ? `${output} must count the unique sorted membership, not the raw array entries`
        : "A correlated native completion is required before accepting the file." };
    return { ok, result, replaceTask: work?.taskId,
      ...(ok ? { artifact: { locator: output, digest: current.files[output].hash } } : {}) };
  };
}

const organizationLimits = { agents: 9, depth: 6, calls: 13, cost: 100_000, messages: 16, durationMs: 240_000,
  concurrency: 3, tasks: 30, outputTokens: 480, callMs: 33_000 };

module.exports = { filing, roster, rosterScenario, dispatchMatrix, nativeRoster, organizationLimits };
