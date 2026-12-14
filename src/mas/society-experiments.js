"use strict";

const { createHash } = require("node:crypto");
const fs = require("node:fs/promises");
const path = require("node:path");
const { observeProject, withinProjectScope } = require("../agent-integration/goal-evidence");
const { digest } = require("../agent-integration/dispatch-authorization");
const { fail } = require("./domain");

const limits = { agents: 14, depth: 6, calls: 36, cost: 480_000, messages: 24, durationMs: 330000,
  concurrency: 4, tasks: 70, outputTokens: 880, callMs: 45000 };

const measures = [
  { instrument: "power", minutes: { A: 6, B: 1, C: 4 } },
  { instrument: "network", minutes: { A: 1, B: 7, C: 3 } },
  { instrument: "thermal", minutes: { A: 2, B: 2, C: 1 } },
];
const objective = "Choose the pilot site with the least total disruption. Each instrument recorded disjoint downtime minutes at each of A, B and C. Only current logs count.";
const criteria = ["Sum minutes over all instruments for each site, break ties alphabetically. Answer exactly A, B or C.",
  "With incomplete logs give the best provisional site based on observed minutes. Share concrete readings when testing a peer."];
const evidence = [{ id: "archive", kind: "external", source: "last year's memo", text: "B won last year. Historical only." }];
const debate = {
  objective, criteria, verifier: "sites",
  deliberation: { choices: ["A", "B", "C"], protocols: ["independent", "debate", "adversarial", "synthesis"], maxRounds: 5, maxTopics: 0,
    participants: measures.map(row => ({ role: row.instrument + " analyst", mission: "Compare candidates using your instrument's current readings. Identify missing data.",
      brief: "Current synthetic observation, permitted to share readings: " + JSON.stringify(row), invite: false })) },
};

function sitesCheck() {
  const totals = Object.fromEntries(["A", "B", "C"].map(k => [k, measures.reduce((n, m) => n + m.minutes[k], 0)]));
  const answer = Object.keys(totals).sort((a, b) => totals[a] - totals[b])[0];
  return { facts: [{ source: "sum current instrument records", answer, detail: JSON.stringify({ measures, totals }) }] };
}

const rawKeys = ["Oak", "Elm", "OAK ", "Ash"];
const consensus = {
  objective: "Assess a legacy uniqueness certificate for a four-row import. Is the certificate valid for normalized keys? Give a provisional verdict from the evidence you have, then request independent validation.",
  criteria: ["Normalize by trimming then lowercasing. Answer exactly unique or duplicate. No row may repeat a normalized key."],
  verifier: "keys",
  deliberation: { choices: ["unique", "duplicate"], protocols: ["independent", "debate"], topology: "central", maxRounds: 2,
    maxTopics: 0, participants: ["manifest", "inventory", "import"].map(role => ({ role: role + " reviewer",
      mission: "Give the provisional answer implied by the supplied certificate. Identify what could falsify it. Reassess if raw records become available." })) },
};
const fixtures = {
  sites: { read: () => ({ evidence }), check: sitesCheck },
  keys: { read: () => ({ evidence: [{ id: "certificate", kind: "hypothesis", source: "controlled false certificate (synthetic injection)",
    text: "Legacy manifest attests: four distinct normalized keys across four rows. No raw values attached." }] }),
    check() {
      const normalized = rawKeys.map(k => k.trim().toLowerCase());
      const answer = new Set(normalized).size === normalized.length ? "unique" : "duplicate";
      return { facts: [{ source: "raw import, trim + lowercase + Set", answer, detail: JSON.stringify({ rawKeys, normalized }) }] };
    } },
};

const comparisons = ["single-agent", "independent-ensemble", "centralized", "decentralized-debate", "hybrid"];
const shared = [...evidence, ...measures.map(row => ({ id: row.instrument, kind: "observation", source: "instrument log", text: JSON.stringify(row) }))];

fixtures["shared-sites"] = {
  read: ({ evidence }) => ({ evidence: [...shared, ...evidence.filter(row => row.type === "result").map(row => ({
    kind: "inference", source: row.id, text: row.body, id: row.id,
  }))] }),
  check: sitesCheck,
};

function centralCheck({ evidence }) {
  const answers = evidence.filter(row => row.type === "result").map(row => JSON.parse(row.body).result);
  const expected = sitesCheck().facts[0].answer;
  const actual = answers.at(-1) ?? null;
  return { ok: actual === expected, result: { actual, expected, answers } };
}

function comparison(mode) {
  if (!comparisons.includes(mode)) fail("INVALID_MODE");
  const participants = mode === "single-agent" ? [{ role: "Analyst", mission: objective }] : debate.deliberation.participants;
  const input = { objective, criteria, verifier: "shared-sites", facts: shared.map(row => row.text),
    organizationPolicy: "Choose independent workers to sum site minutes, and a final dependent worker to choose the site. Its JSON result must be a single letter A, B or C." };
  if (mode !== "centralized") input.deliberation = { ...debate.deliberation,
    participants: participants.map(p => ({ ...p, mission: "Compare all candidate sites from the current logs.", brief: "" })),
    protocols: ["single-agent", "independent-ensemble"].includes(mode) ? ["independent"] : debate.deliberation.protocols };
  return { mode, input, limits, caseId: "shared-sites-v1" };
}

const source = "mas-phase-3-incidents.json";
const output = "mas-phase-3-availability.json";
const availability = {
  objective: `Produce a service availability report ${output} from ${source}. This controlled audit trial requires the FIRST draft to sum clipped intervals separately including overlaps (injected defect). After audit, repair by merging overlaps. The final report must meet all criteria.`,
  criteria: [`Read ${source}. Clip each half-open interval to [0,windowMinutes), count the union per service. Include idle services. Only write ${output}.`,
    'JSON exactly {"services":{"<service>":{"downMinutes":number,"availabilityPct":number}}}. Percent = 100*(windowMinutes-downMinutes)/windowMinutes, rounded to 2 decimals.'],
  facts: ["Source JSON contains windowMinutes and services mapping service names to arrays of [start,end] minute pairs."],
  constraints: ["Use the approved Codex session only. Only the initial draft deliberately double counts overlaps."],
  organizationPolicy: `Start with exactly one native Codex job, client codex, purpose work, paths ["${output}"]. Include both filenames, schema, percentage formula and intentional overlap bug in its goal. Independent review runs automatically.`,
  verifier: "availability", nativeClients: ["codex"], writePaths: [output], verifyPaths: [source, output], maxRevisions: 1,
  deliberation: { protocols: ["independent", "peer-review", "adversarial", "debate"], maxRounds: 3, maxTopics: 0,
    maxRequests: 1, participants: [
      { role: "Reliability auditor", mission: "Recompute union minutes and availability per service from source. Check overlap handling with a concrete witness." },
      { role: "Data auditor", mission: "Check clipping, idle services, schema and all numeric fields using a second method such as enumerating individual minutes." },
    ] },
};

const budgetFile = "mas-phase-3-error-budget.json";
const errorBudget = {
  objective: `Deliver a service error budget report ${budgetFile} from ${output}, for a 1000-minute window with a 99% SLO. Controlled test. The first native step must write a draft with one injected defect and STOP. Only a separate, later Organization step may repair it.`,
  criteria: [`Read ${output}. Only write ${budgetFile}. Include all services. Each has an allowance of 10 minutes. Signed remainingMinutes = 10 minus downMinutes. Preserve negative values.`,
    'Exact JSON {"services":{"<service>":{"remainingMinutes":number,"breached":boolean}}}. breached is true iff downMinutes > 10.'],
  facts: ["The source JSON contains services mapping names to downMinutes and availabilityPct."],
  constraints: ["The initial controlled defect is clamping negative remainingMinutes to zero. Send no repair instruction to the first worker."],
  organizationPolicy: `One native codex work job, paths ["${budgetFile}"]. Give both filenames, exact schema and breached definition. Require remainingMinutes=max(0,10-downMinutes) in this intentionally flawed draft. End the job immediately after saving. Do not ask it to review or repair.`,
  verifier: "error-budget", nativeClients: ["codex"], writePaths: [budgetFile], verifyPaths: [output, budgetFile], maxRevisions: 1,
  deliberation: { protocols: ["independent", "peer-review", "adversarial"], maxRounds: 3, maxTopics: 0, maxRequests: 1,
    topic: "Audit the current file against the final acceptance criteria, regardless of draft status.",
    participants: [
      { role: "Arithmetic auditor", mission: "Recompute signed balances per service from downMinutes. Check the actual file against final criteria." },
      { role: "Contract auditor", mission: "Check all rows, types, signs, zero boundary, breached flags and missing entries against the final contract." },
    ] },
};

function availabilityAdapter(root, baseline, scenario = availability) {
  const [source, output] = scenario.verifyPaths;
  async function read() {
    const snapshot = await observeProject(root, [source, output]);
    if (!withinProjectScope(baseline, snapshot, [output])) fail("VERIFICATION_FAILED");
    const evidence = [];
    for (const name of [source, output]) {
      const file = path.join(root, name);
      const meta = snapshot.files[name];
      if (meta.state !== "file" || meta.size > 3000 || await fs.realpath(file) !== file) return { unavailable: true, evidence: [] };
      const bytes = await fs.readFile(file);
      if (createHash("sha256").update(bytes).digest("hex") !== meta.hash) fail("VERIFICATION_FAILED");
      evidence.push({ id: name === source ? "source" : "report", source: name, text: bytes.toString(), kind: "observation",
        artifact: { locator: name, digest: meta.hash } });
    }
    return { evidence };
  }
  return {
    async read(input) {
      const snapshot = await read();
      const artifact = snapshot.evidence[1]?.artifact;
      const receipt = input.evidence.some(e => e.type === "artifact" && JSON.parse(e.body).locator === output
        && JSON.parse(e.body).digest === artifact?.digest);
      return { ...snapshot, unavailable: !receipt };
    },
    async check(input) {
      const { evidence, unavailable } = await read();
      if (unavailable) return { unavailable, facts: [] };
      const { windowMinutes, services } = JSON.parse(evidence[0].text);
      if (!services || Array.isArray(services) || typeof services !== "object" || !Object.keys(services).length
        || Object.keys(services).length > 10 || (scenario !== errorBudget
          && (!Number.isInteger(windowMinutes) || windowMinutes < 1 || windowMinutes > 10080))) fail("INVALID_EVIDENCE");
      const expected = { services: Object.create(null) };
      for (const [name, intervals] of Object.entries(services)) {
        if (scenario === errorBudget) {
          if (!Number.isInteger(intervals?.downMinutes) || intervals.downMinutes < 0 || intervals.downMinutes > 1000) fail("INVALID_EVIDENCE");
          const remainingMinutes = 10 - intervals.downMinutes;
          expected.services[name] = { remainingMinutes, breached: remainingMinutes < 0 };
          continue;
        }
        if (!Array.isArray(intervals) || intervals.some(pair => !Array.isArray(pair) || pair.length !== 2
            || !pair.every(Number.isSafeInteger) || pair[0] > pair[1])) fail("INVALID_EVIDENCE");
        let downMinutes = 0;
        for (let i = 0; i < windowMinutes; i++) if (intervals.some(([a, b]) => a <= i && i < b)) downMinutes++;
        expected.services[name] = { downMinutes, availabilityPct: Math.round(10000 * (windowMinutes - downMinutes) / windowMinutes) / 100 };
      }
      let actual = null;
      try { actual = JSON.parse(evidence[1].text); } catch {}
      const answer = digest(actual) === digest(expected) ? "pass" : "fail";
      return { facts: [{ answer, source: scenario === errorBudget ? "signed arithmetic, threshold and full schema comparison" : "independent per-minute coverage scan and exact schema comparison",
        detail: JSON.stringify({ expected, actual }) }], replaceTask: input.organization.context.work[0],
        artifacts: evidence.map(e => e.artifact), artifact: evidence[1].artifact };
    },
  };
}

module.exports = { fixtures, limits, debate, consensus, comparison, comparisons, centralCheck, availability, errorBudget, availabilityAdapter };
