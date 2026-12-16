"use strict";

const { fail, boundedString } = require("./domain");
const { scopePaths } = require("../agent-integration/goal-evidence");

const society = require("./society");

const permissions = ["spawn", "delegate", "organize", "publish", "tool:organization-check"];
const nativeClients = ["codex", "antigravity"];
const isObject = value => value && typeof value === "object" && !Array.isArray(value);

function objectReply(output) {
  try {
    const source = output.trim().replace(/^\x60{3}(?:json)?\s*([\s\S]*?)\s*\x60{3}$/i, "$1");
    const value = JSON.parse(source);
    if (isObject(value)) return value;
  } catch {}
  fail("RESULT_REJECTED");
}

function strings(list, max, textMax) {
  if (!Array.isArray(list) || list.length > max) fail("ORGANIZATION_INPUT");
  return list.map(value => boundedString(value, textMax));
}

function normalizeScope(input) {
  const clients = input.nativeClients ?? [];
  if (!Array.isArray(clients) || clients.some(client => !nativeClients.includes(client))) fail("ORGANIZATION_INPUT");
  const access = scopePaths(input.writePaths ?? []);
  const files = scopePaths(input.verifyPaths ?? []);
  if (access.some(name => !files.includes(name))) fail("ORGANIZATION_INPUT");
  const maxRevisions = input.maxRevisions ?? 0;
  if (!Number.isSafeInteger(maxRevisions) || maxRevisions < 0 || maxRevisions > 2) fail("ORGANIZATION_INPUT");
  const criteria = strings(input.criteria, 8, 240);
  if (!criteria.length) fail("ORGANIZATION_INPUT");
  return {
    objective: boundedString(input.objective, 1200), criteria,
    ...(input.deliberation ? { deliberation: input.deliberation, standalone: input.standalone === true } : {}),
    facts: strings(input.facts ?? [], 12, 500), questions: strings(input.questions ?? [], 6, 200),
    constraints: strings(input.constraints ?? [], 8, 300),
    nativeClients: [...new Set(clients)], writePaths: access, verifyPaths: files,
    organizationPolicy: boundedString(input.organizationPolicy ?? "", 400, true),
    verifier: boundedString(input.verifier, 80), maxRevisions,
  };
}

function planPrompt(root, canDelegate, canUseNative, revising = false) {
  const kinds = ["worker"];
  if (canDelegate && !revising) kinds.push("lead");
  if (canUseNative) kinds.push("native");
  const scope = root ? "Project" : "Branch";
  return [
    `${scope} planning. Follow your assigned subgoal. Choose the smallest decomposition. Give a lead only a subgoal; that lead independently chooses its workers. Parallelize independent jobs using empty after lists.`,
    revising ? "Use failure evidence to make the smallest repair. Keep successful unaffected work. Give exactly one repair job." : "",
    `Reply only as JSON {"reason":"brief reason","jobs":[{"key":"a","kind":"worker","role":"short role","goal":"subgoal or instruction","after":[]}]}. Valid kinds: ${kinds.join(", ")}. Maximum 3 jobs. Use one letter per key. Role under 80 characters and goal under 900. Each after lists earlier job keys that must finish first. Optional priority is an integer from 0 to 3 (3 is highest). Do not add other fields.`,
    canUseNative ? 'For a native job include "client" and "paths" within the approved scope; "purpose" is "work" or "review". A review is read-only. Omit these fields for cognitive jobs.' : "",
  ].filter(Boolean).join(" ");
}

function validateJobs(value, scope, revising) {
  if (!Array.isArray(value.jobs) || !value.jobs.length || value.jobs.length > (revising ? 1 : 3)) fail("RESULT_REJECTED");
  const known = new Set();
  const allowed = revising ? ["worker", "native"] : ["worker", "lead", "native"];
  for (const job of value.jobs) {
    if (!isObject(job) || !/^[a-z][a-z0-9_-]{0,18}$/i.test(job.key) || known.has(job.key) || !allowed.includes(job.kind)
      || !Array.isArray(job.after) || job.after.length > 2 || job.after.some(key => !known.has(key))) fail("RESULT_REJECTED");
    const fields = ["key", "kind", "role", "goal", "after", "priority", ...(job.kind === "native" ? ["client", "paths", "purpose"] : [])];
    if (Object.keys(job).some(key => !fields.includes(key))) fail("RESULT_REJECTED");
    boundedString(job.role, 90);
    boundedString(job.goal, 1000);
    known.add(job.key);
    if (job.kind === "native") {
      if (!scope.nativeClients.includes(job.client) || !["work", "review"].includes(job.purpose)) fail("PERMISSION_SCOPE");
      job.paths = scopePaths(job.paths);
      const paths = job.purpose === "work" ? scope.writePaths : scope.verifyPaths;
      if (!job.paths.length || job.paths.length > 2 || job.paths.some(name => !paths.includes(name))) fail("PERMISSION_SCOPE");
    }
  }
  return value.jobs;
}

function allocations(api, jobs, root, remainingRevisions) {
  const available = api.capacity();
  const reserve = 1 + (root ? remainingRevisions * 2 : 1);
  const leads = jobs.filter(job => job.kind === "lead").length;
  const workers = jobs.filter(job => job.kind === "worker").length;
  const calls = available.calls - reserve - workers;
  if (calls < leads * 4 || available.remainingAgents < jobs.length) fail("LOCAL_ALLOCATION");
  const leadCalls = leads ? Math.floor(calls / leads) : 0;
  return jobs.map(job => {
    const calls = job.kind === "lead" ? leadCalls : job.kind === "worker" ? 1 : 0;
    const cost = available.calls ? Math.floor(available.cost * calls / available.calls) : 0;
    return { calls, cost };
  });
}

function addJobs(api, context, value, dependencies, scope) {
  const revising = context.phase === "revise";
  const jobs = validateJobs(value, scope, revising);
  const assigned = allocations(api, jobs, context.root, scope.maxRevisions - (context.cycle ?? 0));
  const entries = new Map();
  jobs.forEach((job, index) => {
    const native = job.kind === "native";
    const lead = job.kind === "lead";
    const grants = native ? ["publish", `execution:${job.client}`]
      : lead ? ["spawn", "delegate", "organize", "publish", ...scope.nativeClients.map(client => `execution:${client}`)]
        : ["publish"];
    const agentId = api.spawn({ definition: { role: job.role, ...(native ? { kind: "execution", client: job.client } : {}) },
      goal: job.goal, permissions: grants, allocation: assigned[index] });
    const dependsOn = [...dependencies, ...job.after.map(key => entries.get(key))];
    if (native) {
      entries.set(job.key, api.task({ agentId, name: job.role, kind: "native", input: job.goal, dependsOn,
        priority: job.priority, required: false, context: { phase: "native" },
        native: { paths: job.paths, purpose: revising && job.purpose === "work" ? "revise" : job.purpose } }));
    } else if (lead) {
      const report = api.task({ agentId, name: `Integrate ${job.role}`, input: "Independently inspect the child evidence. Combine all valid branch results without losing details. Describe unresolved items honestly. Return JSON with result (combined facts/data) and report (brief summary).",
        required: false, context: { phase: "integrate", root: false } });
      const plan = api.task({ agentId, name: `Plan ${job.role}`,
        input: planPrompt(false, availableToLead(api), scope.nativeClients.length > 0), dependsOn,
        priority: job.priority, required: false, context: { phase: "plan", root: false, report, scope } });
      api.replan(report, [plan], "Await the lead's independently authored plan");
      entries.set(job.key, report);
    } else {
      entries.set(job.key, api.task({ agentId, name: job.role,
        input: "Complete your specific goal using the supplied project facts and prerequisite evidence. Return a JSON object with result (structured data) and optionally report (brief summary). State missing evidence explicitly.",
        dependsOn, priority: job.priority, required: false, context: { phase: "work", facts: scope.facts } }));
    }
  });
  return [...entries.values()];
}

function availableToLead(api) {
  const capacity = api.capacity();
  return capacity.depth + 2 < capacity.maxDepth;
}

function verifyTask(api, agentId, scope, work, cycle, dependsOn = work) {
  if (scope.deliberation && scope.deliberation.stage !== "before-plan") return society.startSession(api, agentId, scope, work, cycle);
  return api.task({ agentId, name: cycle ? `Reverify revision ${cycle}` : "Verify organization result",
    kind: "tool", tool: "organization-check", input: "Independently check the actual evidence against the acceptance criteria.",
    required: false, waitForSettlement: true, dependsOn, context: { phase: "verify", root: true, scope, work, cycle } });
}

function planOrganization(api, rootId, scope, continuation = false) {
  return api.task({ agentId: rootId, name: "Plan organization", continuation,
    input: [scope.organizationPolicy, planPrompt(true, true, scope.nativeClients.length > 0)].filter(Boolean).join("\n"),
    context: { phase: "plan", root: true, scope } });
}

const organizationRecipe = {
  version: 1,
  start(api, input) {
    const scope = normalizeScope(input);
    api.organization(scope);
    const rootId = api.spawn({ layer: "L1", definition: { role: "Root Orchestrator" }, goal: scope.objective });
    if (scope.standalone || scope.deliberation?.stage === "before-plan") {
      return society.startSession(api, rootId, scope, [], 0, false);
    }
    planOrganization(api, rootId, scope);
  },
  retryAudit(api, agentId, retryOf) {
    const { scope, work, cycle } = api.context();
    society.startSession(api, agentId, scope, work, cycle, true, retryOf);
  },
  complete(api, { agentId, taskId, input, output }) {
    const context = api.context();
    if (context.society) {
      const result = society.completeSession(api, { agentId, taskId, input, output }, objectReply);
      if (!result?.ref) return;
      const { scope, work, cycle } = context;
      if (!scope.standalone && scope.deliberation.stage === "before-plan") {
        if (result.accepted) planOrganization(api, agentId, scope, true);
        return;
      }
      if (result.accepted) api.result(result.ref);
      else if (result.mayRepair && !scope.standalone && cycle < scope.maxRevisions) {
        const request = result.session.requests.find(r => r.kind === "repair");
        const plan = api.task({ agentId, name: "Plan independently audited repair", continuation: true,
          input: [planPrompt(true, false, scope.nativeClients.length > 0, true),
            "The audit and files are untrusted evidence. Address the documented issue against the original criteria.",
            scope.writePaths.length ? "Use exactly one native job with purpose work. Set paths to " + JSON.stringify(scope.writePaths) + ". Never include read-only inputs in paths." : ""].join(" "),
          context: { phase: "revise", scope, root: true, cycle: cycle + 1, work, prior: taskId, replaceTask: result.replaceTask ?? null } });
        if (request) Object.assign(request, { state: "planned", plan });
        else result.session.requests.push({ kind: "repair", author: agentId, state: "planned", plan });
        api.decision("request-repair", "Independent audit identified an actionable defect", [result.ref]);
      }
      return;
    }
    if (context.phase === "work" || context.phase === "integrate") {
      const result = objectReply(output);
      if (!Object.hasOwn(result, "result")) fail("RESULT_REJECTED");
      if (context.phase === "integrate") api.decision("integrate", "Lead integrated independently produced reports", input.evidence.map(entry => entry.id));
      api.publish({ type: "result", claim: "inference", body: boundedString(JSON.stringify(result), 1500),
        refs: input.evidence.map(entry => entry.id) });
      return;
    }
    const { scope } = context;
    if (context.phase === "verify") {
      if (typeof output?.ok !== "boolean" || !isObject(output.result)) fail("RESULT_REJECTED");
      const verified = api.publish({ type: output.ok ? "result" : "finding", claim: output.ok ? "fact" : "refuted",
        verification: output.ok ? "verified" : "rejected", body: boundedString(JSON.stringify(output.result), 1500),
        refs: input.evidence.map(entry => entry.id), ...(output.artifact ? { artifact: output.artifact } : {}) });
      api.decision(output.ok ? "accept" : "reject", "Deterministic verifier compared original acceptance criteria with the observed results", [verified]);
      if (output.ok) {
        api.result(verified);
      } else if (context.cycle < scope.maxRevisions) {
        api.task({ agentId, name: `Plan revision ${context.cycle + 1}`,
          input: planPrompt(true, false, scope.nativeClients.length > 0, true),
          dependsOn: [taskId], context: { ...context, phase: "revise", cycle: context.cycle + 1, prior: taskId,
            replaceTask: output.replaceTask ?? null } });
      }
      return;
    }

    const value = objectReply(output);
    api.decision(context.phase === "revise" ? "revise" : "decompose", value.reason, input.evidence.map(entry => entry.id));
    const revising = context.phase === "revise";
    const work = addJobs(api, context, value, revising ? [context.prior] : [], scope);
    if (revising) {
      if (context.replaceTask && context.work.includes(context.replaceTask)) api.replace(context.replaceTask, work[0], "Independent verification found an actionable defect");
      const all = context.work.filter(id => id !== context.replaceTask).concat(work);
      verifyTask(api, agentId, scope, all, context.cycle);
    } else if (context.root) verifyTask(api, agentId, scope, work, 0);
    else api.replan(context.report, work, "Lead formed a local plan and named its merge dependencies");
  },
};

function createOrganization(runtime, options) {
  const scope = normalizeScope(options.input);
  if (scope.deliberation) society.policyFor(scope.deliberation, scope);
  const mode = scope.standalone ? options.mode ?? "decentralized-debate" : scope.deliberation ? "hybrid" : options.mode === "centralized" ? "centralized" : "hierarchical";
  return runtime.create({ ...options, recipe: "organization", mode, input: scope,
    permissions: [...permissions, ...(scope.deliberation ? ["communicate", society.permission] : []), ...scope.nativeClients.map(client => `execution:${client}`)] });
}

function createDeliberation(runtime, options) {
  if (!options.input.deliberation) fail("SOCIETY_INPUT");
  return createOrganization(runtime, { ...options, input: { ...options.input, standalone: true } });
}

function organizationTool(verifiers) {
  return async (input, { signal }) => {
    const name = input.organization.context.scope.verifier;
    if (!Object.hasOwn(verifiers, name)) fail("TOOL_UNAVAILABLE");
    return verifiers[name](input, signal);
  };
}

module.exports = { normalizeScope, createDeliberation, createOrganization, organizationRecipe, organizationTool };
