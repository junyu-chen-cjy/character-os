/* ============================================================
   MOCK DATA — prototype only. Never import into production code.
   The shape of `base` is the proposed view-model contract (see DESIGN.md §9).
   Production: build the same shape from Core API and pass to render().
   ============================================================ */
window.MOCK = (() => {
  // synthetic "remaining %" history, ending at `to`
  const trend = (from, to) => Array.from({ length: 24 }, (_, i) => Math.max(0, Math.min(100, Math.round(from + (to - from) * i / 23 + Math.sin(i * 1.7) * 2))));
  const win = (key, remaining, resetsInMin, updatedAgoMin, capTotal, usedApi, from) =>
    ({ key, remaining, resetsInMin, updatedAgoMin, capTotal, usedApi, trend: trend(from, remaining ?? from) });

  const base = {
    device: {
      id: "mba", name: "MacBook Air", status: "online",   // online | degraded | offline
      link: "connected",                                   // connected | reconnecting | disconnected
      syncedAgoSec: 8,
      blockers: []                                         // {id, kind: approval|quota|auth, title, detail, agent, project}
    },
    // Quota POOLS are shared resources. `clients` = who draws on it (may include non-agent apps).
    quota: [
      { id: "codex", name: "Codex", short: "Codex", sub: "ChatGPT Pro", clients: ["Codex"], updatedAgoMin: 1, windows: [
          win("5h", 64, 142, 1, 22, 9.8, 96), win("wk", 81, 4 * 1440 + 200, 1, 70, 41.2, 100) ] },
      { id: "gchat", name: "Gemini Chat", short: "Gemini Chat", sub: "AI Pro", clients: ["Gemini app & web"], updatedAgoMin: 3, windows: [
          win("day", 72, 6 * 60 + 15, 3, 60, 3.1, 100) ] },
      { id: "agy-gem", name: "Antigravity · Gemini", short: "Gemini", sub: "Gemini models in Antigravity", clients: ["Antigravity"], updatedAgoMin: 2, windows: [
          win("5h", 38, 95, 2, 30, 6.4, 90), win("wk", 57, 3 * 1440 + 60, 2, 100, 19.7, 88) ] },
      { id: "agy-cg", name: "Antigravity · Claude/GPT", short: "Claude/GPT", sub: "Third-party models in Antigravity", clients: ["Antigravity"], updatedAgoMin: 2, windows: [
          win("5h", 46, 188, 2, 18, 11.5, 100), win("wk", 29, 3 * 1440 + 60, 2, 60, 32.0, 80) ] }
    ],
    // Agents are CLIENTS. They draw on pools; `active` marks the pool used by the current model.
    // Optional (future): role, parentId, device
    agents: [
      { id: "codex", name: "Codex", glyph: "Cx", state: "working", // working|idle|waiting|offline|unknown
        model: "gpt-5.5", effort: "high", task: "Refactor relay reconnect logic and add backoff tests", project: "Relay hardening",
        waitingReason: null, pools: [{ id: "codex", active: true }],
        activity: [
          { agoMin: 1, text: "Ran test suite", sub: "relay/test — 48 passed, 2 failing" },
          { agoMin: 4, text: "Edited relay/reconnect.js", sub: "+86 −31" },
          { agoMin: 9, text: "Read 6 files", sub: "relay/, src/server.js" },
          { agoMin: 17, text: "Started task", sub: "Assigned by Character OS" } ] },
      { id: "agy", name: "Antigravity", glyph: "Ag", state: "working",
        model: "Claude Sonnet 4.6", effort: "medium", task: "Design review of onboarding flow, produce annotated report", project: "Onboarding redesign",
        waitingReason: null, pools: [{ id: "agy-cg", active: true }, { id: "agy-gem" }],
        activity: [
          { agoMin: 2, text: "Captured 12 screens", sub: "Browser session, mobile viewport" },
          { agoMin: 8, text: "Wrote findings draft", sub: "7 issues, 3 high severity" },
          { agoMin: 22, text: "Started task", sub: "Assigned by Character OS" } ] }
    ],
    projects: {
      active: [
        { id: "p1", name: "Relay hardening", agent: "Codex", status: "running", phase: 1,
          phases: ["Plan", "Build", "Review", "Deliver"], summary: "Reconnect backoff implemented; fixing 2 failing tests", updatedAgoMin: 1,
          steps: [
            { name: "Plan", state: "done", note: "Scope agreed · 6 tasks" },
            { name: "Build", state: "now", note: "4 of 6 tasks done" },
            { name: "Review", state: "todo", note: "Antigravity will review diff" },
            { name: "Deliver", state: "todo", note: "Report + PR summary" } ] },
        { id: "p2", name: "Onboarding redesign", agent: "Antigravity", status: "running", phase: 2, waitingOn: null,
          phases: ["Plan", "Build", "Review", "Deliver"], summary: "Drafting review findings from 12 captured screens", updatedAgoMin: 2,
          steps: [
            { name: "Plan", state: "done", note: "Goals and heuristics set" },
            { name: "Build", state: "done", note: "Prototype v3 produced by Codex" },
            { name: "Review", state: "now", note: "7 findings · 3 high" },
            { name: "Deliver", state: "todo", note: "Annotated PDF report" } ] },
        { id: "p3", name: "Quarterly cost audit", agent: "Codex", status: "queued", phase: 0,
          phases: ["Plan", "Build", "Review", "Deliver"], summary: "Starts when Codex finishes Relay hardening", updatedAgoMin: 41,
          steps: [
            { name: "Plan", state: "todo", note: "Data sources already mapped" },
            { name: "Build", state: "todo", note: "" },
            { name: "Review", state: "todo", note: "" },
            { name: "Deliver", state: "todo", note: "" } ] }
      ],
      done: [
        { id: "d1", name: "Mobile sync protocol", doneAgo: "Yesterday", summary: "Encrypted relay protocol, 14 tests, reviewed twice.",
          files: [ { name: "delivery-report.pdf", kind: "PDF", size: "412 KB" }, { name: "protocol-notes.md", kind: "MD", size: "18 KB" } ] },
        { id: "d2", name: "Pricing page copy", doneAgo: "Mon", summary: "Three variants with rationale and A/B plan.",
          files: [ { name: "copy-variants.md", kind: "MD", size: "9 KB" } ] },
        { id: "d3", name: "VPS deploy runbook", doneAgo: "Sun", summary: "Step-by-step runbook and rollback checklist.",
          files: [ { name: "runbook.pdf", kind: "PDF", size: "230 KB" }, { name: "rollback.md", kind: "MD", size: "6 KB" } ] }
      ]
    },
    telemetry: {
      tokensToday: 4820000, tokensDeltaPct: 12, apiValue: 38.4, cacheHit: 91, speed: 78,
      speedSeries: [52, 61, 58, 70, 66, 74, 81, 77, 69, 78, 84, 78],
      history: [ { d: "Tue", v: 3.1 }, { d: "Wed", v: 5.4 }, { d: "Thu", v: 2.2 }, { d: "Fri", v: 6.8 }, { d: "Sat", v: 1.9 }, { d: "Sun", v: 4.3 }, { d: "Today", v: 4.82 } ],
      byAgent: [ { name: "Codex", pct: 68 }, { name: "Antigravity", pct: 32 } ]
    }
  };

  const setRem = (w, v) => { w.remaining = v; if (v != null) w.trend[w.trend.length - 1] = v; };

  const scenarios = {
    normal: { label: "Normal", apply: d => d },
    blocked: { label: "Needs approval", apply: d => {
      d.agents[1].state = "waiting"; d.agents[1].waitingReason = "Approval needed: run shell command";
      d.projects.active[1].status = "waiting_approval"; d.projects.active[1].steps[2].state = "hold";
      d.device.blockers = [{ id: "b1", kind: "approval", title: "Antigravity needs approval", detail: "Run `npm run build` in onboarding-app", agent: "Antigravity", project: "Onboarding redesign" }];
      return d; } },
    low: { label: "Quota running low", apply: d => {
      setRem(d.quota[0].windows[0], 17); setRem(d.quota[2].windows[0], 4); setRem(d.quota[3].windows[1], 9);
      return d; } },
    exhausted: { label: "Quota exhausted", apply: d => {
      setRem(d.quota[3].windows[1], 0); setRem(d.quota[3].windows[0], 22);
      d.agents[1].state = "waiting"; d.agents[1].waitingReason = "Waiting for Claude/GPT quota";
      d.projects.active[1].status = "waiting_quota"; d.projects.active[1].waitingOn = "agy-cg";
      d.projects.active[1].steps[2].state = "hold"; d.projects.active[1].steps[2].note = "Paused until weekly quota resets";
      d.device.blockers = [{ id: "b2", kind: "quota", title: "Claude/GPT weekly quota exhausted", detail: "Resets in 3d 1h · Antigravity work is paused", agent: "Antigravity", project: "" }];
      return d; } },
    stale: { label: "Stale / unknown data", apply: d => {
      d.quota[2].updatedAgoMin = 64; d.quota[2].windows.forEach(w => w.updatedAgoMin = 64);
      setRem(d.quota[1].windows[0], null); d.quota[1].updatedAgoMin = null; d.quota[1].windows[0].updatedAgoMin = null;
      d.agents[1].state = "unknown";
      return d; } },
    offline: { label: "Device offline", apply: d => {
      d.device.status = "offline"; d.device.link = "disconnected"; d.device.syncedAgoSec = 18 * 60;
      d.agents.forEach(a => { a.state = "offline"; });
      d.projects.active.forEach(p => { p.status = "paused"; });
      d.quota.forEach(q => { q.updatedAgoMin = 18; q.windows.forEach(w => w.updatedAgoMin = 18); });
      d.device.blockers = [{ id: "b3", kind: "auth", title: "MacBook Air is unreachable", detail: "Last seen 18 min ago · check that it is awake and online", agent: "", project: "" }];
      return d; } }
  };

  return { base, scenarios, build: key => scenarios[key].apply(structuredClone(base)) };
})();
