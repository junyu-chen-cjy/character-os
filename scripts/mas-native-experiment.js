"use strict";

const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { setTimeout: delay } = require("node:timers/promises");
const audit = require("../src/mas/native-experiment");
const { createMasRuntime } = require("../src/mas/runtime");
const { bindConfiguredModel } = require("../src/mas/configured-model");
const { createOrganization, organizationRecipe, organizationTool } = require("../src/mas/organization");
const { roster, rosterScenario, nativeRoster, organizationLimits } = require("../src/mas/organization-experiments");
const { societyTool } = require("../src/mas/society");
const { availability, errorBudget, availabilityAdapter, limits } = require("../src/mas/society-experiments");
const { createOrganizationNativeDriver } = require("../src/mas/organization-native");
const { createTelemetry } = require("../src/telemetry/core");
const { observeProject, sameEvidence } = require("../src/agent-integration/goal-evidence");
const { createDelegatedTasks } = require("../src/agent-integration/delegated-tasks");
const { createAgentRegistry } = require("../src/agent-integration/agent-registry");
const { createPlatformAdapter } = require("../src/agent-integration/platform-adapter");
const { createCodexAdapter, hasSharedCodexDaemon, queryCodexAppServerThreads } = require("../src/agent-integration/codex-adapter");
const { createAntigravityAdapter, readAntigravityLocalConversationIds } = require("../src/agent-integration/antigravity-adapter");
const { createAutonomousGoals } = require("../src/agent-integration/autonomous-goals");
const { createDecisionContext } = require("../src/decision-context");
const { createChatService } = require("../src/chat-service");
const { createOrchestratorTools } = require("../src/orchestrator-tools");
const { createAgentTools } = require("../src/personal-agent-tools");
const { createCharacterRuntime } = require("../src/character-runtime");
const { queryCodexAppServerRateLimits } = require("../src/codex-app-server-quota");
const { createCliQuotaRefresh } = require("../src/antigravity-cli-quota");
const { loadProfiles } = require("../src/chat-model-profiles");
const { atomicWriteJson } = require("../src/quota-credential-store");
const { sameProject } = require("../src/agent-integration/task-deliverables");

async function main() {
  const [command, scratchPath, settingsFile, ...extra] = process.argv.slice(2);
  if (!["probe", "start", "prepare", "approve", "resume", "trace", "bind", "desktop", "observations"].includes(command) || !scratchPath || !settingsFile) {
    throw new Error("Usage: mas-native-experiment.js <probe|start|prepare|approve|resume|trace|bind|desktop|observations> <scratch-dir> <chat/model.json> [session-keys or plan-id]");
  }
  const scratch = fs.realpathSync(scratchPath);
  const stateFile = path.join(scratch, "native-trial.json");
  const state = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, "utf8")) : {};
  const externalProject = process.env.CHARACTER_MAS_FIXTURE_PROJECT || state.externalProject;
  const fixture = fs.realpathSync(externalProject || path.join(scratch, "fixture-roster"));
  if (state.externalProject && state.externalProject !== fixture) throw new Error("The approved fixture project changed.");
  const tempRoots = [os.tmpdir(), ...(process.platform === "win32" ? [] : ["/tmp"])].map(root => fs.realpathSync(root));
  if (!tempRoots.some(root => scratch.startsWith(root + path.sep)) || (!externalProject && fixture !== path.join(scratch, "fixture-roster"))) {
    throw new Error("Use a dedicated temporary fixture-roster Git directory.");
  }
  const trial = state.trial ?? process.env.CHARACTER_MAS_TRIAL;
  const nativeRole = ["codex", "antigravity"].includes(trial);
  const hybrid = state.hybrid ?? ["availability", "error-budget"].includes(trial);
  const scenario = nativeRole ? { verifyPaths: [audit.file] } : hybrid ? (trial === "error-budget" ? errorBudget : availability) : externalProject ? rosterScenario("mas-phase-2-roster.json", "mas-phase-2-summary.json") : roster;
  const [source, output] = scenario.verifyPaths;
  const baseline = await observeProject(fixture, scenario.verifyPaths);
  if (state.baseline && (!sameEvidence(state.baseline.files[source], baseline.files[source])
    || state.baseline.identity !== baseline.identity || state.baseline.head !== baseline.head)) {
    throw new Error("The original fixture changed.");
  }
  if (!state.runId && ((output && baseline.files[output]?.state !== "absent") || baseline.files[source]?.state !== "file")) {
    throw new Error("Start with the seeded synthetic fixture only.");
  }
  const save = fields => {
    Object.assign(state, fields);
    atomicWriteJson(stateFile, state);
  };
  const telemetry = createTelemetry();
  const provider = bindConfiguredModel({ settingsFile, profileId: state.profileId || process.env.CHARACTER_MAS_PROFILE_ID, telemetry,
    credentials: url => process.env.CHARACTER_MAS_API_KEY || (url.origin === "https://api.deepseek.com" ? process.env.DEEPSEEK_API_KEY : undefined) });
  const runtime = createMasRuntime({ filename: path.join(scratch, "native-trial.sqlite"), model: provider.model,
    recipes: { organization: organizationRecipe, nativeAudit: audit.recipe },
    tools: nativeRole ? { enumerate: audit.verifier(fixture, state.baseline || baseline) } : { society: societyTool({ [scenario.verifier]: availabilityAdapter(fixture, state.baseline || baseline, scenario) }),
      "organization-check": organizationTool({ "roster-summary": nativeRoster(fixture, state.baseline || baseline, scenario) }) } });

  let scheduler;
  try {
    // Node host has no Electron systemPreferences. Sample the same OS trust
    // function used by the existing macOS worker, without requesting access.
    const systemPreferences = command === "desktop" && process.platform === "darwin"
      ? { isTrustedAccessibilityClient: require("koffi").load("/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices")
        .func("bool AXIsProcessTrusted()") } : null;
    const platform = createPlatformAdapter({ systemPreferences });
    const adapters = { codex: createCodexAdapter({ platformAdapter: platform }), antigravity: createAntigravityAdapter({ platformAdapter: platform }) };
    const store = createDelegatedTasks({ file: path.join(scratch, "native-task-ledger.json"), requireAuthorization: true,
      onChange: (task, previous) => {
        scheduler?.taskChanged(task, previous);
        if (task.organizationRunId === state.runId && task.stage !== previous?.stage) scheduler?.nudge({ delegation: true });
      } });
    if (!["observations", "trace", "probe"].includes(command)) store.recoverInterruptedDispatches();
    let codexQuota;
    let antigravityCliQuota;
    let nativeQuotaStatus = "unqueried";
    const refreshAntigravityQuota = createCliQuotaRefresh({ publish: group => { antigravityCliQuota = { group }; }, minIntervalMs: 60_000 });
    const quota = createAgentTools({ getSessionSnapshot: () => ({ accountQuota: [{ codexQuota, antigravityCliQuota }] }) }).get_quota.execute;
    const foreground = command === "desktop" && trial === "antigravity" && extra[0] === "--foreground-approved"
      && path.basename(fixture) === "character-os-acceptance-test";
    const registry = createAgentRegistry({ platformAdapter: platform, adapters: foreground ? [adapters.antigravity] : Object.values(adapters), taskStore: store,
      ...(foreground ? { getExecutionMode: () => "background-first" } : {}),
      getDispatchQuota: quota, onDispatch: () => scheduler?.nudge({ delegation: true }),
      getAntigravityConversationIds: () => readAntigravityLocalConversationIds(undefined, Infinity) });
    const observeTasks = async ({ signal } = {}) => {
      const snap = registry.getSnapshot();
      await store.refresh(snap.sessions, readAntigravityLocalConversationIds(undefined, 12), { signal });
    };
    const orchestratorTools = createOrchestratorTools({ registry, platform, adapters, taskStore: store, getQuota: quota });
    const context = createDecisionContext({ registry, store,
      capabilities: async () => (await orchestratorTools.list_agents.execute({})).clients,
      models: orchestratorTools.list_agent_models.execute });
    const goals = createAutonomousGoals({ store, registry, context, planRound: request => chat.planBackgroundGoal(request),
      quotaPoolFor: (client, model) => adapters[client]?.quotaPoolForModel(model) });
    const userData = path.join(scratch, "native-chat-host");
    const localProfile = loadProfiles(JSON.parse(fs.readFileSync(settingsFile, "utf8"))).profiles.find(item => item.id === provider.selection.profileId);
    fs.mkdirSync(path.join(userData, "chat"), { recursive: true, mode: 0o700 });
    atomicWriteJson(path.join(userData, "chat", "model.json"), { version: 2, defaultId: localProfile.id, selectedId: localProfile.id,
      profiles: [{ ...localProfile, encryptedKey: "", systemPrompt: "" }] });
    const chat = createChatService({ app: { getPath: () => userData }, toolsRegistry: goals.tools, approvalStore: store });
    const driver = createOrganizationNativeDriver({ runtime, store, registry,
      getQuota: async pool => (await quota({ service: pool })).services.find(item => item.id === pool) });

    async function probe() {
      const [snapshot, limits, threads] = await Promise.all([registry.refresh({ project: fixture, force: true }),
        queryCodexAppServerRateLimits(), queryCodexAppServerThreads({ cwd: fixture, limit: 20, useStateDbOnly: true })]);
      if (limits.status === "ok") codexQuota = { group: limits.group };
      nativeQuotaStatus = limits.status;
      return { observedAt: new Date().toISOString(),
        clients: snapshot.clients.map(({ id, installed, running, status }) => ({ id, installed, running, status })),
        exactTargets: snapshot.sessions.filter(session => sameProject(session.cwd, fixture) && session.canDelegate)
          .map(({ key, kind, status, currentModel }) => ({ key, kind, status, currentModel })),
        codexThreadLookup: { status: threads.status, exactCount: threads.threads.filter(thread => sameProject(thread.cwd, fixture)).length,
          sharedDaemon: hasSharedCodexDaemon() },
        quota: { codex: (await quota({ service: "codex" })).services, providerStatus: nativeQuotaStatus },
      };
    }

    if (command === "probe") {
      process.stdout.write(JSON.stringify(await probe(), null, 2) + "\n");
      return;
    }
    if (nativeRole && command === "start") {
      if (state.runId || !externalProject) throw new Error("Use a fresh scratch directory and the exact synthetic project.");
      const { id, agentId, plan } = audit.create(runtime, fixture, provider.selection, trial, extra.includes("--bind") ? "bind" : "create");
      const ticket = runtime.native.reserve(id, agentId, extra.includes("--bind") ? "bind" : "create");
      save({ runId: id, trial, agentId, ticket: ticket.id, plan, baseline, profileId: provider.selection.profileId, externalProject: fixture });
      await runtime.drive(id);
      console.log(JSON.stringify({ runId: id, ticket: ticket.id, status: runtime.organizationScope(id).state, requests: runtime.nativeRequests(id).length }));
      return;
    }
    if (command === "bind" && nativeRole) {
      const session = await runtime.native.attach(state.runId, state.ticket, extra[0], registry);
      save({ sessionKey: session.sessionKey });
      console.log(JSON.stringify(session));
      return;
    }
    if (command === "start") {
      if (state.runId) throw new Error("This trial already exists.");
      if (extra.some(arg => arg !== "--with-antigravity")) throw new Error("Unknown trial option.");
      const input = extra.includes("--with-antigravity") ? { ...scenario, nativeClients: ["codex", "antigravity"] } : scenario;
      const runId = createOrganization(runtime, { model: provider.selection, projectId: fixture, input,
        limits: { ...(hybrid ? limits : organizationLimits), durationMs: 540_000 }, caseId: hybrid ? trial + "-v1" : "native-roster-v1" });
      save({ runId, trial, hybrid, baseline, profileId: provider.selection.profileId, ...(externalProject ? { externalProject: fixture } : {}) });
      await runtime.drive(runId);
      const preflight = await probe();
      save({ preflight });
      if (!preflight.exactTargets.some(target => target.key.startsWith("codex:"))) {
        for (const request of runtime.nativeRequests(runId)) {
          if (request.client === "codex") runtime.observeNative(runId, request.taskId, {
            stage: "awaiting-authorization", reason: "NO_EXACT_CODEX_SESSION",
          });
        }
      }
    }
    if (!state.runId) throw new Error("Start the native experiment first.");
    if (command === "desktop") {
      if (!foreground || !state.ticket || !state.baseline) throw new Error("Explicit test-only foreground grant required.");
      const { digest, planOperations } = require("../src/agent-integration/dispatch-authorization");
      const { createDesktopBridge } = require("../src/mas/native-desktop");
      const bridge = createDesktopBridge({ registry, store, runtime });
      const { runId, ticket } = state;
      const deadline = runtime.organizationScope(runId).deadline;
      for (let i = 0; i < 3; i++) {
        if (state.steps?.[i]?.receipt) {
          if (runtime.organizationScope(runId).state === "running") await runtime.drive(runId);
          continue;
        }
        const previous = state.steps?.[i - 1]?.receipt?.taskId;
        const taskId = i ? runtime.nativeRequests(runId)[0]?.taskId : null;
        if (i && !taskId && !store.getApproval(ticket + "-" + i)?.consumed.initial) throw new Error("No eligible continuation.");
        let planId = ticket + "-" + i;
        const first = store.getApproval(planId)?.consumed.initial;
        if (!i && first) {
          const attempt = store.get(first.taskId);
          // Only a proven pre-keyboard activation failure permits a second creation attempt.
          if (attempt?.stage === "failed" && attempt.deliveryStatus === "activation_failed"
              && attempt.nativeTicket === ticket && !attempt.turnId) planId += "-activation";
        }
        if (!store.getApproval(planId)?.consumed.initial) {
          const card = await bridge.prepare(runId, ticket, taskId);
          if (card.nativeProjectId !== extra[1]) throw new Error("Different native project.");
          card.foregroundGrant = "confirmed";
          card.continuesTaskId = previous;
          const operations = planOperations(card);
          const origin = { planId, sessionId: ticket, branchId: runId, userMessageId: "phase5-isolated-desktop-grant", approvedVersion: digest(operations) };
          store.recordPlanDecision({ ...origin, source: "explicit-local-test-consent", operations, at: Date.now(), expiresAt: deadline, decision: "approved" });
          const sent = await bridge.dispatch(runId, ticket, taskId, card, origin, previous);
          console.error(JSON.stringify({ i, status: sent.deliveryStatus, taskId: sent.taskId, error: sent.error }));
          if (!sent.taskId) throw new Error("Blocked before delivery.");
        }
        const stopAt = Math.min(deadline, Date.now() + 85000);
        let receipt;
        while (Date.now() < stopAt) {
          receipt = await bridge.observe(runId, ticket, planId, state.baseline);
          if (receipt.state === "reply-verified" || ["failed", "blocked", "cancelled"].includes(receipt.state)) break;
          await delay(1800);
        }
        console.error(JSON.stringify(receipt));
        if (receipt?.state !== "reply-verified") throw new Error("No verified desktop reply. Do not resubmit.");
        save({ steps: [...(state.steps ?? []), { planId, taskId, receipt }] });
        await runtime.drive(runId);
      }
    }
    if (command === "prepare") {
      if (nativeRole && (extra.length !== 1 || extra[0] !== state.sessionKey)) throw new Error("Use only the bound session.");
      if (state.planId || !extra.some(key => key.startsWith("codex:"))) throw new Error("Supply the verified fixture Codex session key once.");
      await probe();
      if (extra.some(key => key.startsWith("antigravity:"))) await refreshAntigravityQuota();
      const sessionId = chat.createCoreChat({ title: "MAS native fixture", memoryDisabled: true }).id;
      const plan = await driver.prepare(state.runId, { chat, sessionId, sessionKeys: extra, shareReport: true });
      save({ planId: plan.id, sessionId, planVersion: plan.version });
      process.stderr.write(plan.confirmation.message + "\n");
    }
    if (command === "approve" || command === "resume") {
      if (!state.planId || command === "approve" && extra[0] !== state.planId) throw new Error("Use the exact reviewed plan ID when approving.");
      const goalId = `goal:${state.planId}`;
      if (command === "approve") {
        if (!store.getApproval(state.planId)) chat.decideCorePlan(state.sessionId, { planId: state.planId, version: state.planVersion, approved: true }, "local-mas-fixture");
        for (let tries = 0; !store.get(goalId) && tries < 40; tries++) await delay(100);
      }
      if (!store.get(goalId)) throw new Error("The project authorization could not be established.");
      if (command === "resume") driver.recoverPlanning(state.runId, goalId);
      await probe();
      if (store.get(goalId).scope.targets.some(target => target.client === "antigravity")) await refreshAntigravityQuota();
      let advancing = false;
      let failure;
      const tick = async options => {
        if (advancing) return runtime.organizationScope(state.runId).deadline;
        advancing = true;
        try {
          await driver.advance(state.runId, goalId, options);
          await runtime.drive(state.runId);
          if (hybrid && runtime.organizationScope(state.runId).state === "failed" && driver.recoverPlanning(state.runId, goalId)) {
            await runtime.drive(state.runId);
          }
          if (runtime.organizationScope(state.runId).state === "running") await driver.advance(state.runId, goalId, options);
        } catch (error) { failure = error; }
        finally { advancing = false; }
        return runtime.organizationScope(state.runId).deadline;
      };
      scheduler = createCharacterRuntime({ store, observe: observeTasks, getQuota: quota, advanceGoals: options => {
        void tick(options);
        return Math.min(runtime.organizationScope(state.runId).deadline, Date.now() + 5000);
      } });
      scheduler.start();
      const stopAt = Date.now() + (nativeRole ? 145000 : 900000);
      while (!failure && Date.now() < stopAt && ["queued", "running"].includes(runtime.organizationScope(state.runId).state)) {
        if (nativeRole && runtime.native.sessions(state.runId).some(s => s.state === "unknown")) break;
        await delay(500);
      }
      while (advancing) await delay(100);
      if (failure) throw failure;
      await driver.advance(state.runId, goalId);
    }
    if (nativeRole && command === "observations") {
      await runtime.native.refresh(state.runId, state.ticket, { registry, taskStore: store });
    }
    if (nativeRole) {
      const service = runtime.architecture(fixture);
      const inspection = service.inspect(state.runId, { content: true });
      const receipt = state.planId && store.getApproval(state.planId);
      const claims = Object.values(receipt?.consumed ?? (state.steps ?? []).map(step => store.getApproval(step.planId).consumed.initial)).map(({ taskId, messageHash, at }) => {
        const task = store.get(taskId);
        return { taskId, messageHash, at, sessionId: task.sessionId, turnId: task.turnId, transport: task.deliveryTransport,
          stage: task.stage, nativeEvidence: task.nativeEvidence, preflight: task.preflight };
      });
      console.log(JSON.stringify({ schema: "character-os.native.v1", template: service.graph(state.plan, "template"),
        planned: service.graph(state.runId, "planned"), inspection, claims }, null, 2));
      if (["approve", "resume"].includes(command) && inspection.state !== "completed") process.exitCode = 1;
      return;
    }
    const trace = runtime.exportTrace(state.runId, { evidence: true });
    process.stdout.write(JSON.stringify({ ...trace, ...(state.preflight ? { nativePreflight: state.preflight } : {}),
      ...(state.planId ? { approvalPlanId: state.planId } : {}) }, null, 2) + "\n");
    if (["approve", "resume"].includes(command) && trace.state !== "completed") process.exitCode = 1;
  } finally {
    scheduler?.stop();
    runtime.close();
  }
}

main().catch(error => {
  process.stderr.write(`${error.code || error.message}\n`);
  process.exitCode = 1;
});
