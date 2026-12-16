"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { execFileSync, spawnSync } = require("node:child_process");
const { createStudioControl } = require("../src/mas/studio-control");
const { digest } = require("../src/agent-integration/dispatch-authorization");
const { verify, check } = require("../src/mas/source-acceptance");

const SOURCE_FILES = [
  "src/main.mjs",
  "src/model.mjs",
  "src/store.mjs",
  "src/query.mjs",
  "src/ui.mjs",
];

const ALL_PROJECT_FILES = [
  ...SOURCE_FILES,
  "acceptance.json",
  "app.mjs",
];

// Deterministic reference implementation used strictly to generate the immutable
// acceptance.json test oracle and independent held-out verification cases.
const VALID_STATUSES = ["todo", "in_progress", "done"];
const VALID_PRIORITIES = ["low", "medium", "high"];
const PRIORITY_RANK = { high: 3, medium: 2, low: 1 };

function refEscapeHtml(text) {
  return String(text ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function refNormalizeTags(tags) {
  if (!Array.isArray(tags)) return [];
  return [...new Set(tags.map(v => String(v ?? "").trim().toLowerCase()).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b));
}

function refCreateTask(id, input) {
  const title = String(input?.title ?? "").trim();
  if (!title) throw new Error("TITLE_REQUIRED");
  const notes = String(input?.notes ?? "").trim();
  const status = VALID_STATUSES.includes(input?.status) ? input.status : "todo";
  const priority = VALID_PRIORITIES.includes(input?.priority) ? input.priority : "medium";
  const tags = refNormalizeTags(input?.tags);
  const due = typeof input?.due === "string" && /^\d{4}-\d{2}-\d{2}$/.test(input.due.trim()) ? input.due.trim() : null;
  return { id, title, notes, status, priority, tags, due };
}

function refQuery(state, filter = {}) {
  let list = state.tasks.slice();
  if (filter.status) list = list.filter(t => t.status === filter.status);
  if (filter.priority) list = list.filter(t => t.priority === filter.priority);
  if (filter.tag) {
    const tag = String(filter.tag).trim().toLowerCase();
    list = list.filter(t => t.tags.includes(tag));
  }
  if (filter.q) {
    const q = String(filter.q).trim().toLowerCase();
    list = list.filter(t =>
      t.title.toLowerCase().includes(q)
      || t.notes.toLowerCase().includes(q)
      || t.tags.some(x => x.includes(q)));
  }
  const sort = filter.sort || "id";
  if (sort === "priority") {
    list.sort((a, b) => (PRIORITY_RANK[b.priority] - PRIORITY_RANK[a.priority]) || a.id.localeCompare(b.id));
  } else if (sort === "due") {
    list.sort((a, b) => {
      if (a.due && b.due) return a.due.localeCompare(b.due) || a.id.localeCompare(b.id);
      if (a.due) return -1;
      if (b.due) return 1;
      return a.id.localeCompare(b.id);
    });
  } else {
    list.sort((a, b) => Number(a.id.slice(1)) - Number(b.id.slice(1)));
  }
  return list;
}

function refSummarize(state) {
  const counts = { total: state.tasks.length, todo: 0, in_progress: 0, done: 0, high: 0, medium: 0, low: 0 };
  for (const t of state.tasks) {
    counts[t.status] += 1;
    counts[t.priority] += 1;
  }
  return counts;
}

function refRenderHtml(state, filter = {}) {
  const matched = refQuery(state, filter);
  const s = refSummarize(state);
  const items = matched.length
    ? `<ul>${matched.map(t => `<li data-id="${refEscapeHtml(t.id)}" data-status="${t.status}" data-priority="${t.priority}">${refEscapeHtml(t.title)}</li>`).join("")}</ul>`
    : `<p class="empty">No tasks</p>`;
  return `<section class="taskdesk" data-total="${s.total}" data-shown="${matched.length}"><header>Total:${s.total} Todo:${s.todo} Active:${s.in_progress} Done:${s.done}</header>${items}</section>`;
}

function refRenderText(state, filter = {}) {
  const matched = refQuery(state, filter);
  if (!matched.length) return "No tasks";
  return matched.map(t => {
    const mark = t.status === "done" ? "[x]" : t.status === "in_progress" ? "[~]" : "[ ]";
    return `${mark} ${t.id} (${t.priority}) ${t.title}`;
  }).join("\n");
}

function referenceSolve(commands) {
  let state = { nextId: 1, tasks: [] };
  let out = null;
  let hasRead = false;
  for (const cmd of commands) {
    if (cmd.op === "add") {
      const task = refCreateTask("t" + state.nextId, cmd);
      state = { nextId: state.nextId + 1, tasks: [...state.tasks, task] };
      hasRead = false;
    } else if (cmd.op === "update") {
      const existing = state.tasks.find(t => t.id === cmd.id);
      if (!existing) throw new Error("TASK_NOT_FOUND");
      const updated = refCreateTask(existing.id, { ...existing, ...(cmd.patch || {}) });
      state = { ...state, tasks: state.tasks.map(t => (t.id === cmd.id ? updated : t)) };
      hasRead = false;
    } else if (cmd.op === "toggle") {
      const existing = state.tasks.find(t => t.id === cmd.id);
      if (!existing) throw new Error("TASK_NOT_FOUND");
      const nextStatus = existing.status === "done" ? "todo" : "done";
      state = { ...state, tasks: state.tasks.map(t => (t.id === cmd.id ? { ...t, status: nextStatus } : t)) };
      hasRead = false;
    } else if (cmd.op === "delete") {
      state = { ...state, tasks: state.tasks.filter(t => t.id !== cmd.id) };
      hasRead = false;
    } else if (cmd.op === "roundtrip") {
      const raw = JSON.parse(JSON.stringify(state));
      state = { nextId: Number(raw.nextId), tasks: raw.tasks.map(t => refCreateTask(t.id, t)) };
      hasRead = false;
    } else if (cmd.op === "query") {
      out = refQuery(state, cmd.filter || {});
      hasRead = true;
    } else if (cmd.op === "summary") {
      out = refSummarize(state);
      hasRead = true;
    } else if (cmd.op === "render_html") {
      out = refRenderHtml(state, cmd.filter || {});
      hasRead = true;
    } else if (cmd.op === "render_text") {
      out = refRenderText(state, cmd.filter || {});
      hasRead = true;
    } else if (cmd.op === "snapshot") {
      out = state;
      hasRead = true;
    }
  }
  return hasRead ? out : state;
}

const mkCases = (stage, list) => list.map(input => ({ stage, input, expected: referenceSolve(input) }));

const STAGE1_INPUTS = [
  [],
  [
    { op: "add", title: "  Ship Auth  ", notes: "JWT check", priority: "high", tags: ["Backend", "auth", "AUTH"], due: "2026-12-20" },
    { op: "add", title: "Write Docs", status: "in_progress", tags: ["docs"] },
    { op: "snapshot" },
  ],
  [
    { op: "add", title: "Draft API", priority: "low", tags: ["api"] },
    { op: "add", title: "Fix DB", priority: "high", tags: ["db"] },
    { op: "update", id: "t1", patch: { title: "Finalize API", priority: "medium", status: "in_progress", due: "2026-12-18" } },
    { op: "toggle", id: "t2" },
    { op: "delete", id: "t1" },
    { op: "snapshot" },
  ],
  [
    { op: "add", title: "Backup SQLite", notes: "Nightly", priority: "high", tags: ["Ops", "db"], due: "2026-12-25" },
    { op: "toggle", id: "t1" },
    { op: "roundtrip" },
    { op: "snapshot" },
  ],
];

const STAGE2_INPUTS = [
  [
    { op: "add", title: "Audit Ledger", notes: "SQLite lock review", priority: "high", tags: ["security", "db"], due: "2026-12-19" },
    { op: "add", title: "Polish CSS", notes: "Monochrome rail", priority: "low", tags: ["ui"] },
    { op: "add", title: "Lock Tests", notes: "Check concurrency", priority: "medium", status: "in_progress", tags: ["db"] },
    { op: "query", filter: { tag: "DB", q: "lock" } },
  ],
  [
    { op: "add", title: "Low task", priority: "low" },
    { op: "add", title: "High task", priority: "high" },
    { op: "add", title: "Medium task", priority: "medium" },
    { op: "add", title: "Second high", priority: "high" },
    { op: "query", filter: { sort: "priority" } },
  ],
  [
    { op: "add", title: "No due", priority: "high" },
    { op: "add", title: "Later due", due: "2026-12-30" },
    { op: "add", title: "Earlier due", due: "2026-12-18" },
    { op: "query", filter: { sort: "due" } },
  ],
  [
    { op: "add", title: "A", priority: "high", status: "todo" },
    { op: "add", title: "B", priority: "medium", status: "in_progress" },
    { op: "add", title: "C", priority: "low", status: "done" },
    { op: "add", title: "D", priority: "high", status: "done" },
    { op: "summary" },
  ],
  [
    { op: "add", title: "<script>alert('x')</script> & Notes", priority: "high", status: "in_progress" },
    { op: "add", title: "Done item", priority: "low", status: "done" },
    { op: "render_html", filter: { status: "in_progress" } },
  ],
];

const ACCEPTANCE_TESTS = [
  ...mkCases(1, STAGE1_INPUTS),
  ...mkCases(2, STAGE2_INPUTS),
];

const HELD_OUT_TESTS = mkCases(2, [
  [{ op: "render_html", filter: { status: "done" } }],
  [{ op: "render_text" }],
  [
    { op: "add", title: "Alpha", priority: "low", status: "todo" },
    { op: "add", title: "Beta", priority: "high", status: "in_progress" },
    { op: "add", title: "Gamma", priority: "medium", status: "done" },
    { op: "render_text", filter: { sort: "priority" } },
  ],
  [
    { op: "add", title: "T1", priority: "medium", tags: ["Core", "core", "  "] },
    { op: "add", title: "T2", priority: "high", tags: ["core"] },
    { op: "toggle", id: "t2" },
    { op: "toggle", id: "t2" },
    { op: "roundtrip" },
    { op: "query", filter: { status: "todo", sort: "priority" } },
  ],
  [
    { op: "add", title: "Release", notes: "Sign Mac App", priority: "high", due: "2026-12-17", tags: ["mac", "release"] },
    { op: "add", title: "Docs", notes: "Learning guide", priority: "medium", due: "2026-12-17", tags: ["docs"] },
    { op: "add", title: "Cleanup", notes: "Old logs", priority: "low", tags: ["ops"] },
    { op: "query", filter: { sort: "due" } },
  ],
  [
    { op: "add", title: "Search Note", notes: "Contains UNIQUE_TOKEN_42", priority: "low", tags: ["misc"] },
    { op: "query", filter: { q: "unique_token_42" } },
  ],
  [
    { op: "add", title: "Quote \"Test\" <tag>", priority: "medium" },
    { op: "render_html" },
  ],
  [
    { op: "add", title: "Keep me", priority: "high" },
    { op: "add", title: "Remove me", priority: "low" },
    { op: "delete", id: "t2" },
    { op: "roundtrip" },
    { op: "summary" },
  ],
  [
    { op: "add", title: "Invalid due ignored", due: "not-a-date", status: "bogus", priority: "urgent" },
    { op: "snapshot" },
  ],
  [
    { op: "add", title: "One", priority: "low" },
    { op: "add", title: "Two", priority: "medium" },
    { op: "add", title: "Three", priority: "high" },
    { op: "update", id: "t1", patch: { priority: "high", tags: ["p0"] } },
    { op: "query", filter: { priority: "high", sort: "priority" } },
  ],
  [
    { op: "add", title: "Item 1" },
    { op: "add", title: "Item 2" },
    { op: "add", title: "Item 3" },
    { op: "add", title: "Item 4" },
    { op: "add", title: "Item 5" },
    { op: "add", title: "Item 6" },
    { op: "add", title: "Item 7" },
    { op: "add", title: "Item 8" },
    { op: "add", title: "Item 9" },
    { op: "add", title: "Item 10" },
    { op: "query", filter: { sort: "id" } },
  ],
  [
    { op: "add", title: "Tag search", tags: ["Hybrid-MAS"] },
    { op: "query", filter: { q: "hybrid-mas" } },
  ],
  [
    { op: "add", title: "A", priority: "low", due: "2026-12-22" },
    { op: "add", title: "B", priority: "high", due: "2026-12-21" },
    { op: "add", title: "C", priority: "medium", due: "2026-12-21" },
    { op: "query", filter: { sort: "due" } },
  ],
  [
    { op: "add", title: "Filter miss", priority: "low", tags: ["a"] },
    { op: "render_text", filter: { tag: "missing" } },
  ],
  [
    { op: "add", title: "Update notes", notes: "v1", priority: "medium" },
    { op: "update", id: "t1", patch: { notes: "v2", status: "done" } },
    { op: "roundtrip" },
    { op: "render_text" },
  ],
  [
    { op: "add", title: "P-Low", priority: "low" },
    { op: "add", title: "P-Med", priority: "medium" },
    { op: "add", title: "P-High", priority: "high" },
    { op: "roundtrip" },
    { op: "render_html", filter: { sort: "priority" } },
  ],
]);

const ACCEPTANCE_JSON = JSON.stringify({ version: 1, tests: ACCEPTANCE_TESTS }, null, 2) + "\n";

const INITIAL_SOURCES = {
  "src/main.mjs": "export function solve() { throw new Error('not implemented'); }\n",
  "src/model.mjs": "// Placeholder for TaskDesk data model.\nexport const VALID_STATUSES = ['todo', 'in_progress', 'done'];\n",
};

// Committed runnable TaskDesk CLI + local HTTP UI host app using the agent-built src/*.mjs modules.
const RUNNABLE_APP_MJS = `import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import {
  createState,
  serializeState,
  deserializeState,
  addTask,
  toggleTask,
  deleteTask,
  queryTasks,
  summarize,
  renderHtml,
  renderText,
} from "./src/main.mjs";

export function loadStore(filePath) {
  if (!fs.existsSync(filePath)) return createState();
  return deserializeState(fs.readFileSync(filePath, "utf8"));
}

export function saveStore(filePath, state) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, serializeState(state) + "\\n", "utf8");
}

export function startServer(filePath, port = 0) {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    if (req.method === "GET" && url.pathname === "/") {
      const state = loadStore(filePath);
      const filter = {
        q: url.searchParams.get("q") || undefined,
        status: url.searchParams.get("status") || undefined,
        priority: url.searchParams.get("priority") || undefined,
        tag: url.searchParams.get("tag") || undefined,
        sort: url.searchParams.get("sort") || "priority",
      };
      const fragment = renderHtml(state, filter);
      const html = \`<!doctype html><html><head><meta charset="utf-8"><title>TaskDesk</title></head><body><h1>TaskDesk</h1>\${fragment}</body></html>\`;
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(html);
      return;
    }
    if (req.method === "POST" && url.pathname === "/api/action") {
      let raw = "";
      req.setEncoding("utf8");
      req.on("data", chunk => { raw += chunk; });
      req.on("end", () => {
        try {
          const cmd = JSON.parse(raw || "{}");
          let state = loadStore(filePath);
          if (cmd.op === "add") state = addTask(state, cmd).state;
          else if (cmd.op === "toggle") state = toggleTask(state, cmd.id);
          else if (cmd.op === "delete") state = deleteTask(state, cmd.id);
          saveStore(filePath, state);
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ ok: true, summary: summarize(state), tasks: queryTasks(state, { sort: "priority" }) }));
        } catch (err) {
          res.writeHead(400, { "content-type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: err.message }));
        }
      });
      return;
    }
    res.writeHead(404);
    res.end("Not Found");
  });
  return new Promise(resolve => server.listen(port, "127.0.0.1", () => resolve(server)));
}

if (import.meta.url === "file://" + process.argv[1]) {
  const [cmd, ...rest] = process.argv.slice(2);
  const storePath = process.env.TASKDESK_DATA || path.join(process.cwd(), ".taskdesk.json");
  if (cmd === "add") {
    const title = rest[0] || "Untitled";
    const priority = rest[1] || "medium";
    const next = addTask(loadStore(storePath), { title, priority });
    saveStore(storePath, next.state);
    console.log(renderText(next.state, { sort: "priority" }));
  } else if (cmd === "toggle") {
    const next = toggleTask(loadStore(storePath), rest[0]);
    saveStore(storePath, next);
    console.log(renderText(next, { sort: "priority" }));
  } else if (cmd === "list") {
    console.log(renderText(loadStore(storePath), { sort: rest[0] || "priority" }));
  } else if (cmd === "serve") {
    const port = Number(rest[0] || 0);
    startServer(storePath, port).then(srv => {
      console.log("TaskDesk listening on http://127.0.0.1:" + srv.address().port);
    });
  } else {
    console.log(renderText(loadStore(storePath), { sort: "priority" }));
  }
}
`;

const OBJECTIVE = "Build TaskDesk, a zero-dependency local task management application in ES modules (src/model.mjs, src/store.mjs, src/query.mjs, src/ui.mjs, src/main.mjs) with data model, CRUD business logic, JSON persistence, search/filter/sort, interactive HTML/text UI rendering, and full deterministic verification.";

const STAGE1_WORK = [
  "Stage 1 (Initial Developer): Implement TaskDesk core data model, business logic, and JSON persistence using ONLY src/model.mjs, src/store.mjs, and src/main.mjs. Do not create query.mjs or ui.mjs yet.",
  "1) src/model.mjs: export VALID_STATUSES=['todo','in_progress','done'], VALID_PRIORITIES=['low','medium','high'], normalizeTags(tags) (trim, lowercase, unique, non-empty, localeCompare sorted), createTask(id, input) -> {id, title, notes, status, priority, tags, due} where empty title throws Error('TITLE_REQUIRED'), invalid status defaults to 'todo', invalid priority defaults to 'medium', due matches /^\\d{4}-\\d{2}-\\d{2}$/ else null.",
  "2) src/store.mjs: immutable state {nextId:1, tasks:[]}. Export createState(), serializeState(state), deserializeState(json) (re-normalizes via createTask preserving exact id and nextId), addTask(state, input) returning {state, task} with id 't'+state.nextId, updateTask(state, id, patch), toggleTask(state, id) flipping 'done'<->'todo', deleteTask(state, id).",
  "3) src/main.mjs: re-export store helpers and export synchronous solve(commands) handling ops 'add','update','toggle','delete','roundtrip' (deserializeState(serializeState(state))),'snapshot' without mutating input.",
  "Use built-in file tools now; no terminal commands.",
].join(" ");

// Explicitly documented fault injection DEFECT-INJ-1 for Stage 2 candidate so real L2 Independent Audit
// catches an objective deterministic failure and triggers autonomous rework.
const STAGE2_WORK = [
  "Stage 2 (Cross-Provider Takeover): Read src/model.mjs, src/store.mjs, src/main.mjs and keep all Stage 1 behavior. Create src/query.mjs and src/ui.mjs; update src/main.mjs.",
  "1) src/query.mjs: export queryTasks(state, filter={}) filtering status, priority, lowercase tag, case-insensitive q in title/notes/tags. Sort 'id' by Number(id.slice(1)); sort 'due' ascending non-null first (tie-break id.localeCompare). DOCUMENTED FAULT INJECTION DEFECT-INJ-1: for sort==='priority', intentionally sort alphabetically a.priority.localeCompare(b.priority)||a.id.localeCompare(b.id) instead of urgency rank. Export summarize(state) -> {total,todo,in_progress,done,high,medium,low}.",
  "2) src/ui.mjs: export escapeHtml(s) (& < > \" '); renderHtml(state, filter={}) -> '<section class=\"taskdesk\" data-total=\"'+s.total+'\" data-shown=\"'+m.length+'\"><header>Total:'+s.total+' Todo:'+s.todo+' Active:'+s.in_progress+' Done:'+s.done+'</header>'+(m.length?'<ul>'+m.map(t=>'<li data-id=\"'+escapeHtml(t.id)+'\" data-status=\"'+t.status+'\" data-priority=\"'+t.priority+'\">'+escapeHtml(t.title)+'</li>').join('')+'</ul>':'<p class=\"empty\">No tasks</p>')+'</section>'; renderText(state, filter={}) -> 'No tasks' or lines '[x]|[~]|[ ] '+t.id+' ('+t.priority+') '+t.title.",
  "3) src/main.mjs: re-export store/query/ui and add solve ops 'query','summary','render_html','render_text'. Use apply_patch.",
].join(" ");

const REWORK_WORK_PREFIX = "Autonomous Rework: Inspect src/query.mjs and fix the objectively verified defect reported by the Independent Quality Auditor. For sort==='priority', sort by urgency rank {high:3, medium:2, low:1} descending (b rank - a rank, tie-break a.id.localeCompare(b.id)) instead of alphabetical order. Preserve every other module and behavior.";

const git = (root, ...args) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8" });

function initProject(root) {
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  fs.mkdirSync(path.join(root, "src"), { recursive: true });
  for (const [k, v] of Object.entries({
    ...INITIAL_SOURCES,
    "acceptance.json": ACCEPTANCE_JSON,
    "app.mjs": RUNNABLE_APP_MJS,
  })) {
    fs.writeFileSync(path.join(root, k), v, { flag: "wx" });
  }
  git(root, "init", "-q");
  git(root, "add", "--", "src", "acceptance.json", "app.mjs");
  git(root, "-c", "user.name=Acceptance", "-c", "user.email=acceptance@example.invalid", "-c", "commit.gpgsign=false", "commit", "-qm", "TaskDesk baseline contract");
  fs.writeFileSync(path.join(root, "user-note.txt"), "Uncommitted user note. Must remain untouched.\n", { flag: "wx" });
}

function readSources(root) {
  const dir = path.join(root, "src");
  return Object.fromEntries(
    fs.readdirSync(dir).sort().map(name => ["src/" + name, fs.readFileSync(path.join(dir, name), "utf8")])
  );
}

// Controlled local loopback HTTP OpenAI-compatible model server for L1 Coordinator,
// L2 Engineering Planner, L2 Peer Spec Verifier, and L2 Independent Quality Auditor.
// Zero external paid API calls. Explicitly labeled as controlled-local-http-model.
function startControlledModelServer(eventsLog) {
  let reqCount = 0;
  const server = http.createServer((req, res) => {
    let raw = "";
    req.setEncoding("utf8");
    req.on("data", c => { raw += c; });
    req.on("end", () => {
      reqCount += 1;
      const body = JSON.parse(raw || "{}");
      const messages = Array.isArray(body.messages) ? body.messages : [];
      const sys = String(messages.find(m => m.role === "system")?.content || "");
      const hasToolResult = messages.some(m => m.role === "tool");
      const lastToolMsg = [...messages].reverse().find(m => m.role === "tool");
      eventsLog.push({ seq: reqCount, roleHeader: sys.split("\n")[0], hasToolResult });

      let assistantMsg;
      if (sys.includes("Independent Quality Auditor")) {
        if (!hasToolResult) {
          assistantMsg = {
            role: "assistant",
            content: "",
            tool_calls: [
              { id: "call_audit_digest_" + reqCount, type: "function", function: { name: "file_digest", arguments: JSON.stringify({ file: "acceptance.json" }) } },
              { id: "call_audit_verify_" + reqCount, type: "function", function: { name: "source_verify", arguments: JSON.stringify({ stage: 2 }) } },
            ],
          };
        } else {
          assistantMsg = {
            role: "assistant",
            content: "Independent audit completed using deterministic source_verify(stage=2) and file_digest(acceptance.json). Observed result: " + String(lastToolMsg?.content || "").slice(0, 320),
          };
        }
      } else if (sys.includes("Spec & Baseline Verifier")) {
        if (!hasToolResult) {
          assistantMsg = {
            role: "assistant",
            content: "",
            tool_calls: [
              { id: "call_peer_digest_" + reqCount, type: "function", function: { name: "file_digest", arguments: JSON.stringify({ file: "acceptance.json" }) } },
              { id: "call_peer_app_" + reqCount, type: "function", function: { name: "file_digest", arguments: JSON.stringify({ file: "app.mjs" }) } },
            ],
          };
        } else {
          assistantMsg = {
            role: "assistant",
            content: "Baseline spec verification complete: acceptance.json and app.mjs digests confirmed without blocking on external coding pool.",
          };
        }
      } else if (sys.includes("Engineering Planner")) {
        assistantMsg = {
          role: "assistant",
          content: "Engineering Plan: Stage 1 builds data model (src/model.mjs), immutable CRUD & JSON persistence (src/store.mjs), and entry solve (src/main.mjs). Stage 2 adds search/filter/sort/summary (src/query.mjs) and escaped HTML/text UI (src/ui.mjs). Independent Quality Auditor runs deterministic stage 2 checks and triggers rework on any verified failure.",
        };
      } else {
        assistantMsg = {
          role: "assistant",
          content: "Overall Coordinator final sign-off: verified planning, parallel baseline check, cross-provider Stage 1 -> Stage 2 engineering handoff, independent audit defect detection, autonomous rework fix, and deterministic 9/9 build & test re-verification.",
        };
      }

      const payload = {
        id: "ctrl-" + reqCount,
        model: body.model || "controlled-local-orchestrator",
        choices: [{ index: 0, message: assistantMsg, finish_reason: assistantMsg.tool_calls ? "tool_calls" : "stop" }],
        usage: { prompt_tokens: 180, completion_tokens: 60, total_tokens: 240 },
      };
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(payload));
    });
  });

  return new Promise(resolve => {
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({
        server,
        url: `http://127.0.0.1:${addr.port}/v1/chat/completions`,
        origin: `http://127.0.0.1:${addr.port}`,
        close: () => new Promise(done => server.close(() => done())),
      });
    });
  });
}

function makeControlledCatalog(serverInfo) {
  const profile = {
    profileId: "controlled-local",
    identity: "controlled-local-http",
    name: "Controlled Local Orchestrator (Non-Paid)",
    model: "controlled-local-orchestrator",
    provider: "controlled-local-http",
    endpointOrigin: serverInfo.origin,
    defaultEffort: "low",
    supportedEfforts: ["low"],
    effort: "low",
    hasKey: false,
    capabilities: { tools: true, contextWindow: 32768 },
  };
  return () => ({
    listProfiles: () => [profile],
    resolveRoleBinding: () => profile,
    defaultSelection: profile,
    capabilitiesFor: () => profile.capabilities,
    async model(ctx) {
      const res = await fetch(serverInfo.url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ model: profile.model, messages: ctx.messages }),
        signal: ctx.signal,
      });
      const json = await res.json();
      const msg = json.choices[0].message;
      return {
        content: msg.content || "",
        toolCalls: (msg.tool_calls || []).map(tc => ({
          id: tc.id,
          name: tc.function.name,
          arguments: tc.function.arguments,
        })),
        reportedModel: json.model,
        usage: {
          inputTokens: json.usage.prompt_tokens,
          outputTokens: json.usage.completion_tokens,
          totalTokens: json.usage.total_tokens,
        },
      };
    },
  });
}

// Controlled deterministic source implementations used ONLY by automated tests
// (test/mas-hybrid-production.test.js), never by --live real subscription runs.
function createControlledDevAdapters({ onStage1Done, onStage2Done, onReworkDone } = {}) {
  const calls = [];
  const write = (cwd, rel, body) => fs.writeFileSync(path.join(cwd, rel), body, "utf8");
  const modelCode = [
    "export const VALID_STATUSES = ['todo', 'in_progress', 'done'];",
    "export const VALID_PRIORITIES = ['low', 'medium', 'high'];",
    "export function normalizeTags(tags) {",
    "  if (!Array.isArray(tags)) return [];",
    "  return [...new Set(tags.map(v => String(v ?? '').trim().toLowerCase()).filter(Boolean))].sort((a, b) => a.localeCompare(b));",
    "}",
    "export function createTask(id, input) {",
    "  const title = String(input?.title ?? '').trim();",
    "  if (!title) throw new Error('TITLE_REQUIRED');",
    "  const notes = String(input?.notes ?? '').trim();",
    "  const status = VALID_STATUSES.includes(input?.status) ? input.status : 'todo';",
    "  const priority = VALID_PRIORITIES.includes(input?.priority) ? input.priority : 'medium';",
    "  const tags = normalizeTags(input?.tags);",
    "  const due = typeof input?.due === 'string' && /^\\d{4}-\\d{2}-\\d{2}$/.test(input.due.trim()) ? input.due.trim() : null;",
    "  return { id, title, notes, status, priority, tags, due };",
    "}",
  ].join("\n") + "\n";

  const storeCode = [
    "import { createTask } from './model.mjs';",
    "export function createState() { return { nextId: 1, tasks: [] }; }",
    "export function serializeState(state) { return JSON.stringify({ nextId: state.nextId, tasks: state.tasks }); }",
    "export function deserializeState(json) {",
    "  const raw = JSON.parse(json);",
    "  const tasks = (raw.tasks || []).map(t => createTask(t.id, t));",
    "  return { nextId: Number(raw.nextId) || (tasks.length + 1), tasks };",
    "}",
    "export function addTask(state, input) {",
    "  const task = createTask('t' + state.nextId, input);",
    "  return { state: { nextId: state.nextId + 1, tasks: [...state.tasks, task] }, task };",
    "}",
    "export function updateTask(state, id, patch) {",
    "  const existing = state.tasks.find(t => t.id === id);",
    "  if (!existing) throw new Error('TASK_NOT_FOUND');",
    "  const updated = createTask(id, { ...existing, ...(patch || {}) });",
    "  return { ...state, tasks: state.tasks.map(t => (t.id === id ? updated : t)) };",
    "}",
    "export function toggleTask(state, id) {",
    "  const existing = state.tasks.find(t => t.id === id);",
    "  if (!existing) throw new Error('TASK_NOT_FOUND');",
    "  const status = existing.status === 'done' ? 'todo' : 'done';",
    "  return { ...state, tasks: state.tasks.map(t => (t.id === id ? { ...t, status } : t)) };",
    "}",
    "export function deleteTask(state, id) {",
    "  return { ...state, tasks: state.tasks.filter(t => t.id !== id) };",
    "}",
  ].join("\n") + "\n";

  const mainStage1Code = [
    "import { createState, serializeState, deserializeState, addTask, updateTask, toggleTask, deleteTask } from './store.mjs';",
    "export { createState, serializeState, deserializeState, addTask, updateTask, toggleTask, deleteTask };",
    "export function solve(commands) {",
    "  let state = createState(), out = null, hasRead = false;",
    "  for (const cmd of commands) {",
    "    if (cmd.op === 'add') { state = addTask(state, cmd).state; hasRead = false; }",
    "    else if (cmd.op === 'update') { state = updateTask(state, cmd.id, cmd.patch); hasRead = false; }",
    "    else if (cmd.op === 'toggle') { state = toggleTask(state, cmd.id); hasRead = false; }",
    "    else if (cmd.op === 'delete') { state = deleteTask(state, cmd.id); hasRead = false; }",
    "    else if (cmd.op === 'roundtrip') { state = deserializeState(serializeState(state)); hasRead = false; }",
    "    else if (cmd.op === 'snapshot') { out = state; hasRead = true; }",
    "  }",
    "  return hasRead ? out : state;",
    "}",
  ].join("\n") + "\n";

  const queryCode = (defective) => [
    "const PRIORITY_RANK = { high: 3, medium: 2, low: 1 };",
    "export function queryTasks(state, filter = {}) {",
    "  let list = state.tasks.slice();",
    "  if (filter.status) list = list.filter(t => t.status === filter.status);",
    "  if (filter.priority) list = list.filter(t => t.priority === filter.priority);",
    "  if (filter.tag) { const tag = String(filter.tag).trim().toLowerCase(); list = list.filter(t => t.tags.includes(tag)); }",
    "  if (filter.q) { const q = String(filter.q).trim().toLowerCase(); list = list.filter(t => t.title.toLowerCase().includes(q) || t.notes.toLowerCase().includes(q) || t.tags.some(x => x.includes(q))); }",
    "  const sort = filter.sort || 'id';",
    defective
      ? "  if (sort === 'priority') list.sort((a, b) => a.priority.localeCompare(b.priority) || a.id.localeCompare(b.id));"
      : "  if (sort === 'priority') list.sort((a, b) => (PRIORITY_RANK[b.priority] - PRIORITY_RANK[a.priority]) || a.id.localeCompare(b.id));",
    "  else if (sort === 'due') list.sort((a, b) => a.due && b.due ? (a.due.localeCompare(b.due) || a.id.localeCompare(b.id)) : a.due ? -1 : b.due ? 1 : a.id.localeCompare(b.id));",
    "  else list.sort((a, b) => Number(a.id.slice(1)) - Number(b.id.slice(1)));",
    "  return list;",
    "}",
    "export function summarize(state) {",
    "  const c = { total: state.tasks.length, todo: 0, in_progress: 0, done: 0, high: 0, medium: 0, low: 0 };",
    "  for (const t of state.tasks) { c[t.status] += 1; c[t.priority] += 1; }",
    "  return c;",
    "}",
  ].join("\n") + "\n";

  const uiCode = [
    "import { queryTasks, summarize } from './query.mjs';",
    "export function escapeHtml(text) {",
    "  return String(text ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('\"', '&quot;').replaceAll(\"'\", '&#39;');",
    "}",
    "export function renderHtml(state, filter = {}) {",
    "  const matched = queryTasks(state, filter), s = summarize(state);",
    "  const items = matched.length ? '<ul>' + matched.map(t => `<li data-id=\"${escapeHtml(t.id)}\" data-status=\"${t.status}\" data-priority=\"${t.priority}\">${escapeHtml(t.title)}</li>`).join('') + '</ul>' : '<p class=\"empty\">No tasks</p>';",
    "  return `<section class=\"taskdesk\" data-total=\"${s.total}\" data-shown=\"${matched.length}\"><header>Total:${s.total} Todo:${s.todo} Active:${s.in_progress} Done:${s.done}</header>${items}</section>`;",
    "}",
    "export function renderText(state, filter = {}) {",
    "  const matched = queryTasks(state, filter);",
    "  if (!matched.length) return 'No tasks';",
    "  return matched.map(t => `${t.status === 'done' ? '[x]' : t.status === 'in_progress' ? '[~]' : '[ ]'} ${t.id} (${t.priority}) ${t.title}`).join('\\n');",
    "}",
  ].join("\n") + "\n";

  const mainStage2Code = [
    "import { createState, serializeState, deserializeState, addTask, updateTask, toggleTask, deleteTask } from './store.mjs';",
    "import { queryTasks, summarize } from './query.mjs';",
    "import { escapeHtml, renderHtml, renderText } from './ui.mjs';",
    "export { createState, serializeState, deserializeState, addTask, updateTask, toggleTask, deleteTask, queryTasks, summarize, escapeHtml, renderHtml, renderText };",
    "export function solve(commands) {",
    "  let state = createState(), out = null, hasRead = false;",
    "  for (const cmd of commands) {",
    "    if (cmd.op === 'add') { state = addTask(state, cmd).state; hasRead = false; }",
    "    else if (cmd.op === 'update') { state = updateTask(state, cmd.id, cmd.patch); hasRead = false; }",
    "    else if (cmd.op === 'toggle') { state = toggleTask(state, cmd.id); hasRead = false; }",
    "    else if (cmd.op === 'delete') { state = deleteTask(state, cmd.id); hasRead = false; }",
    "    else if (cmd.op === 'roundtrip') { state = deserializeState(serializeState(state)); hasRead = false; }",
    "    else if (cmd.op === 'query') { out = queryTasks(state, cmd.filter || {}); hasRead = true; }",
    "    else if (cmd.op === 'summary') { out = summarize(state); hasRead = true; }",
    "    else if (cmd.op === 'render_html') { out = renderHtml(state, cmd.filter || {}); hasRead = true; }",
    "    else if (cmd.op === 'render_text') { out = renderText(state, cmd.filter || {}); hasRead = true; }",
    "    else if (cmd.op === 'snapshot') { out = state; hasRead = true; }",
    "  }",
    "  return hasRead ? out : state;",
    "}",
  ].join("\n") + "\n";

  function makeAdapter(provider) {
    return {
      async execute(ctx) {
        const sessionId = require("node:crypto").randomUUID();
        const turnId = require("node:crypto").randomUUID();
        ctx.emit("session", { sessionId, effective: { model: ctx.driver.model } });
        ctx.emit("submitting", { requestHash: "ctrl" });
        ctx.emit("started", { turnId });
        const payload = JSON.parse(ctx.instruction.split("\n").find(line => line.startsWith('{"protocol":"mas.source.v1"')));
        calls.push({ provider, stage: payload.stage, rework: payload.rework || 0, cwd: ctx.cwd, existing: payload.existing });
        if (payload.stage === 1) {
          write(ctx.cwd, "src/model.mjs", modelCode);
          write(ctx.cwd, "src/store.mjs", storeCode);
          write(ctx.cwd, "src/main.mjs", mainStage1Code);
          onStage1Done?.();
        } else if (!payload.rework) {
          assert.ok(fs.existsSync(path.join(ctx.cwd, "src/store.mjs")), "Successor must receive actual Stage 1 files");
          write(ctx.cwd, "src/query.mjs", queryCode(true));
          write(ctx.cwd, "src/ui.mjs", uiCode);
          write(ctx.cwd, "src/main.mjs", mainStage2Code);
          onStage2Done?.();
        } else {
          assert.ok(fs.existsSync(path.join(ctx.cwd, "src/query.mjs")), "Rework must receive actual Stage 2 files");
          write(ctx.cwd, "src/query.mjs", queryCode(false));
          onReworkDone?.();
        }
        const terminalState = provider === "antigravity" ? "SUCCESS" : "completed";
        ctx.emit("terminal", { turnId, state: terminalState });
        return {
          sessionId,
          turnId,
          stage: "completed",
          observed: {
            completion: "completed",
            tools: [provider === "codex" ? { type: "fileChange", status: "completed" } : { type: "tool", status: "DONE" }],
          },
          body: JSON.stringify({ summary: `Updated workspace for stage ${payload.stage} rework ${payload.rework || 0}` }),
        };
      },
    };
  }

  return {
    calls,
    adapters: {
      antigravity: makeAdapter("antigravity"),
      codex: makeAdapter("codex"),
    },
  };
}

async function setupOrganization({ dir, adapters, controlledModelServer, onStage1Completed, onStage2Completed }) {
  const root = path.join(dir, "taskdesk");
  const filename = path.join(dir, "studio.sqlite");
  initProject(root);

  const pools = [];
  let stage1FaultInjected = false;
  let stageDoneCount = 0;

  // Observe Stage 1 commit to inject controlled POOL_EMPTY on antigravity-gemini
  // right at the safe turn boundary (after Stage 1 is verified, before Stage 2 dispatches).
  const scheduling = {
    interval: 0,
    observations: () => pools,
    writeCheckpoint: (phase) => {
      if (phase === "installed") {
        stageDoneCount += 1;
        if (stageDoneCount === 1 && !stage1FaultInjected) {
          stage1FaultInjected = true;
          pools.push({
            pool: "antigravity-gemini",
            remaining: 0,
            minutes: 300,
            at: Date.now() - 100,
            resetAt: Date.now() + 3600_000,
          });
          onStage1Completed?.(root);
        } else if (stageDoneCount === 2) {
          onStage2Completed?.(root);
        }
      }
    },
  };

  const service = createStudioControl({
    filename,
    adapters,
    catalog: makeControlledCatalog(controlledModelServer),
    scheduling,
  });

  let p = await service.command("create", { root, name: "TaskDesk · Hybrid Production" });
  const call = (op, q = {}) => service.command(op, { id: p.id, version: p.version, ...q });
  const edit = async (change) => {
    const prev = await call("preview", { change });
    p = await call("apply", { change, hash: prev.hash });
  };

  await edit({
    action: "project",
    mode: "manual",
    allowed: ["text_digest", "file_digest", "source_verify"],
    defaults: [],
    toolBudget: 24,
    share: true,
  });

  const addRole = async (spec) => {
    await edit({ action: "role", value: spec });
    return p.roles.at(-1).id;
  };

  // Three-layer hybrid organization (7 roles):
  // L1: Overall Coordinator (API - controlled local HTTP)
  // L2: Engineering Planner (API - controlled local HTTP)
  // L2: Spec & Baseline Verifier (API - controlled local HTTP, independent non-dependent peer branch)
  // L2: Independent Quality Auditor (API - controlled local HTTP + governed source_verify/file_digest)
  // L3: Initial Developer (Programmable - Antigravity gemini-4-neon-low, sourceWrite)
  // L3: Successor Developer (Programmable - Codex gpt-6.3-astra, sourceWrite, standby successor)
  // L3: Independent Test Verifier (API deterministic tool role - source_verify, zero LLM calls)
  const l1Coord = await addRole({
    name: "Overall Coordinator",
    layer: "L1",
    driver: "api",
    profileId: "controlled-local",
    readOnly: false,
    allow: ["file_digest", "source_verify"],
    inherit: false,
    toolBudget: 12,
    files: ALL_PROJECT_FILES,
    responsibility: "Receive project objective, govern L2 delegation, and sign off only on verified delivery evidence.",
  });
  const l2Plan = await addRole({
    name: "Engineering Planner",
    layer: "L2",
    driver: "api",
    profileId: "controlled-local",
    readOnly: false,
    allow: ["source_verify"],
    inherit: false,
    toolBudget: 8,
    files: ALL_PROJECT_FILES,
    responsibility: "Produce staged implementation plan and acceptance criteria for L3 developers.",
  });
  const l2Peer = await addRole({
    name: "Spec & Baseline Verifier",
    layer: "L2",
    driver: "api",
    profileId: "controlled-local",
    readOnly: true,
    allow: ["file_digest"],
    inherit: false,
    toolBudget: 6,
    files: ALL_PROJECT_FILES,
    responsibility: "Independently verify acceptance.json and app.mjs baseline hashes in parallel without blocking on coding pools.",
  });
  const l2Audit = await addRole({
    name: "Independent Quality Auditor",
    layer: "L2",
    driver: "api",
    profileId: "controlled-local",
    readOnly: true,
    allow: ["file_digest", "source_verify"],
    inherit: false,
    toolBudget: 6,
    files: ALL_PROJECT_FILES,
    responsibility: "Independently inspect published deliverables with deterministic source_verify and report objective defects.",
  });
  const l3Init = await addRole({
    name: "Initial Developer (Antigravity)",
    layer: "L3",
    driver: "programmable",
    provider: "antigravity",
    model: "gemini-4-neon-low",
    effort: "low",
    readOnly: false,
    sourceWrite: true,
    inherit: false,
    toolBudget: 4,
    files: SOURCE_FILES,
    responsibility: "Build initial TaskDesk data model, store, and JSON persistence.",
  });
  const l3Succ = await addRole({
    name: "Successor Developer (Codex)",
    layer: "L3",
    driver: "programmable",
    provider: "codex",
    model: "gpt-6.3-astra",
    effort: "low",
    readOnly: true,
    sourceWrite: true,
    inherit: false,
    toolBudget: 4,
    files: SOURCE_FILES,
    responsibility: "Take over TaskDesk development on resource handoff and fix verified audit defects.",
  });
  const l3Verify = await addRole({
    name: "Independent Test Verifier",
    layer: "L3",
    driver: "api",
    profileId: "controlled-local",
    readOnly: true,
    allow: ["source_verify"],
    inherit: false,
    toolBudget: 4,
    files: ALL_PROJECT_FILES,
    responsibility: "Run deterministic node-esm.v1 build and full regression verification after rework.",
  });

  // Explicit directed communication edges across layers and drivers
  for (const [from, to] of [
    [l2Plan, l3Init],
    [l2Plan, l3Succ],
    [l2Plan, l2Peer],
    [l2Plan, l2Audit],
    [l2Plan, l1Coord],
    [l2Peer, l1Coord],
    [l3Init, l2Audit],
    [l3Succ, l2Audit],
    [l2Audit, l3Succ],
    [l2Audit, l1Coord],
    [l3Verify, l1Coord],
  ]) {
    await edit({ action: "link", from, to });
  }

  // Resource scheduling policy: authorize cross-provider takeover from Antigravity -> Codex
  await edit({
    action: "resources",
    value: {
      takeover: "order",
      successors: [l3Succ],
      apiCalls: 6,
      totalCalls: 12,
      concurrency: 3,
      paidFallback: false,
      waitFirst: false,
    },
  });

  const jobs = [
    {
      role: l1Coord,
      after: [l2Peer, l2Audit],
      work: "Coordinate TaskDesk production and sign off once baseline check, independent audit, and any required rework + deterministic verification succeed.",
    },
    {
      role: l2Plan,
      parent: l1Coord,
      work: "Define TaskDesk staged engineering plan and acceptance criteria for L3 developers and L2 verifiers.",
    },
    {
      role: l2Peer,
      parent: l1Coord,
      after: [l2Plan],
      work: "Verify acceptance.json and app.mjs baseline digests using file_digest independently of coding provider pools.",
    },
    {
      role: l3Init,
      parent: l2Plan,
      after: [l2Plan],
      kind: "source",
      stage: 1,
      verifyStage: 1,
      work: STAGE1_WORK,
      continuation: {
        name: "TaskDesk Stage 2 · Query & UI",
        stage: 2,
        verifyStage: 1,
        work: STAGE2_WORK,
      },
    },
    {
      role: l3Succ,
      parent: l2Plan,
      standby: true,
      work: STAGE2_WORK,
    },
    {
      role: l3Verify,
      parent: l2Plan,
      standby: true,
      purpose: "verify",
      work: "Run deterministic source_verify(stage=2).",
    },
    {
      role: l2Audit,
      parent: l1Coord,
      after: [l3Init],
      work: "Inspect actual published src/ modules using file_digest(acceptance.json) and source_verify(stage=2), and report any objectively verified defect.",
      audit: {
        reworkTarget: l3Init,
        verifyRole: l3Verify,
        coordinatorRole: l1Coord,
        stage: 2,
        maxRework: 1,
        reworkWork: REWORK_WORK_PREFIX,
      },
    },
  ];

  return {
    root,
    filename,
    service,
    call,
    pools,
    roles: { l1Coord, l2Plan, l2Peer, l2Audit, l3Init, l3Succ, l3Verify },
    startPayload: {
      type: "hybrid",
      confirm: true,
      allowWrite: true,
      goal: OBJECTIVE,
      criteria: [
        "All 5 ES modules link cleanly under node-esm.v1 without dependencies.",
        "Stage 1 CRUD and JSON persistence pass all 4 baseline cases.",
        "Stage 2 search, filter, priority/due sort, summary, and XSS-safe HTML/text UI pass all 9 acceptance cases.",
        "Uncommitted user-note.txt and committed acceptance.json / app.mjs remain untouched.",
      ],
      jobs,
    },
  };
}

async function verifyRunnableApp(root) {
  const dataFile = path.join(root, ".verify-taskdesk.json");
  try { fs.rmSync(dataFile, { force: true }); } catch {}
  try {
    // 1. CLI execution test: add, toggle, list with real JSON persistence on disk
    const cli = (...args) => execFileSync(process.execPath, [path.join(root, "app.mjs"), ...args], {
      cwd: root,
      env: { ...process.env, TASKDESK_DATA: dataFile },
      encoding: "utf8",
      timeout: 5000,
    });
    cli("add", "Low backlog", "low");
    cli("add", "Critical bug", "high");
    const listOut = cli("list", "priority");
    const lines = listOut.trim().split("\n");
    assert.equal(lines.length, 2);
    assert.match(lines[0], /t2 \(high\) Critical bug/);
    assert.match(lines[1], /t1 \(low\) Low backlog/);
    const toggledOut = cli("toggle", "t2");
    assert.match(toggledOut, /\[x\] t2 \(high\) Critical bug/);
    assert.ok(fs.existsSync(dataFile), "Real JSON persistence file created on disk");

    // 2. Real local HTTP UI server verification
    const appMod = await import("file://" + path.join(root, "app.mjs"));
    const srv = await appMod.startServer(dataFile, 0);
    try {
      const base = `http://127.0.0.1:${srv.address().port}`;
      const postRes = await fetch(base + "/api/action", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ op: "add", title: "Medium <XSS> Check", priority: "medium", tags: ["qa"] }),
      });
      assert.equal(postRes.status, 200);
      const postJson = await postRes.json();
      assert.equal(postJson.ok, true);
      assert.equal(postJson.summary.total, 3);
      assert.equal(postJson.tasks[0].priority, "high");
      assert.equal(postJson.tasks[1].priority, "medium");
      assert.equal(postJson.tasks[2].priority, "low");

      const htmlRes = await fetch(base + "/?sort=priority");
      assert.equal(htmlRes.status, 200);
      const html = await htmlRes.text();
      assert.match(html, /data-total="3" data-shown="3"/);
      assert.match(html, /Medium &lt;XSS&gt; Check/);
      assert.ok(!html.includes("<XSS>"), "HTML UI escapes untrusted characters");
      return { cliVerified: true, httpUiVerified: true, persistedTasks: 3 };
    } finally {
      await new Promise(done => srv.close(() => done()));
    }
  } finally {
    try { fs.rmSync(dataFile, { force: true }); } catch {}
  }
}

function assertProductionSnapshot(root, snap) {
  const { run, hybrid, handoffs, writes } = snap;
  assert.equal(run.state, "completed", JSON.stringify([snap.error, run.failure, hybrid?.branches?.map(b => [b.name, b.state, b.reason])]));
  assert.equal(writes.length, 3, "Must record Stage 1 (initial), Stage 2 (takeover), and Rework #1 writes");
  assert.equal(writes[0].provider, "antigravity");
  assert.equal(writes[0].receipt?.state, "verified");
  assert.equal(writes[0].receipt?.verification?.passed, 4);

  assert.equal(handoffs.length, 1, "Must record 1 cross-provider handoff package");
  assert.equal(handoffs[0].state, "succeeded");
  assert.equal(handoffs[0].auto, true);
  assert.equal(handoffs[0].source.provider, "antigravity");
  assert.equal(handoffs[0].target.provider, "codex");
  assert.equal(digest(handoffs[0].packet.data), handoffs[0].packet.sha256);

  assert.equal(writes[1].provider, "codex");
  assert.equal(writes[1].receipt?.state, "verified");
  assert.notEqual(writes[0].session, writes[1].session);

  assert.equal(hybrid.reworks.length, 1, "Independent audit must trigger 1 autonomous rework");
  assert.ok(hybrid.reworks[0].failedCases.some(c => c.case === 6), "Audit must objectively catch Case 6 priority defect");

  assert.equal(writes[2].provider, "codex");
  assert.equal(writes[2].receipt?.state, "verified");
  assert.equal(writes[2].receipt?.verification?.passed, 9);
  assert.notEqual(writes[1].session, writes[2].session, "Rework turn must execute in its own isolated session");

  const verifyBranch = hybrid.branches.find(b => b.provider === "character" && b.state === "completed");
  assert.ok(verifyBranch, "Independent deterministic test verifier branch must complete");
  assert.ok(hybrid.receipt, "Organization must emit final verified receipt");

  // Workspace integrity checks
  assert.equal(fs.readFileSync(path.join(root, "acceptance.json"), "utf8"), ACCEPTANCE_JSON);
  assert.equal(fs.readFileSync(path.join(root, "app.mjs"), "utf8"), RUNNABLE_APP_MJS);
  assert.equal(fs.readFileSync(path.join(root, "user-note.txt"), "utf8"), "Uncommitted user note. Must remain untouched.\n");

  const finalSources = readSources(root);
  assert.equal(digest(finalSources), writes[2].receipt.verification.sourceHash);
  const fullCheck = verify(finalSources, ACCEPTANCE_TESTS, 2);
  assert.equal(fullCheck.passed, 9);
  const heldCheck = verify(finalSources, HELD_OUT_TESTS, 2);
  assert.equal(heldCheck.passed, HELD_OUT_TESTS.length);

  return { fullCheck, heldCheck, finalSources };
}

function copyTree(srcDir, dstDir, files) {
  fs.mkdirSync(path.join(dstDir, "src"), { recursive: true });
  for (const rel of files) {
    const src = path.join(srcDir, rel);
    if (fs.existsSync(src)) fs.copyFileSync(src, path.join(dstDir, rel));
  }
}

async function runLive(dir, exportDir) {
  assert.match(dir, /^\/private\/tmp\/character-hybrid-prod\.[\w-]+$/);
  assert.equal(fs.readdirSync(dir).length, 0);
  const modelEvents = [];
  const modelServer = await startControlledModelServer(modelEvents);
  const stageSnapshots = { initial: null, candidate: null };
  let stageHookCount = 0;

  // Capture initial Stage 1 and Stage 2 defective candidate trees for archival/replay
  const { root, filename, service, call, roles, startPayload } = await setupOrganization({
    dir,
    adapters: undefined, // REAL program-codex & program-antigravity adapters!
    controlledModelServer: modelServer,
    onStage1Completed: (projRoot) => {
      stageSnapshots.initial = readSources(projRoot);
    },
    onStage2Completed: (projRoot) => {
      stageSnapshots.candidate = readSources(projRoot);
    },
  });

  // Also capture Stage 2 candidate right when it gets installed (before rework) by reading snapshot after completion
  // Wait: let's wrap writeCheckpoint cleanly via observing run events after settle or save initial/final + candidate check!
  try {
    const runId = await call("start", startPayload);
    await service.settled(runId);
    const snap = await call("snapshot", { runId });
    console.log(JSON.stringify({
      state: snap.run.state,
      error: snap.error,
      failure: snap.run.failure,
      branches: snap.hybrid?.branches?.map(b => [b.name, b.executor, b.provider, b.state, b.reason]),
      writes: snap.writes?.map(w => [w.stage, w.provider, w.failure, w.receipt?.state, w.receipt?.verification?.passed]),
      handoffs: snap.handoffs?.map(h => [h.state, h.source.provider, h.target?.provider, h.reason]),
      reworks: snap.hybrid?.reworks?.map(r => [r.rework, r.failedCases.map(c => c.case)]),
    }, null, 2));

    const { fullCheck, heldCheck, finalSources } = assertProductionSnapshot(root, snap);
    const appCheck = await verifyRunnableApp(root);
    console.log("Runnable TaskDesk App verified:", appCheck);

    if (exportDir) {
      fs.mkdirSync(exportDir, { recursive: true });
      if (stageSnapshots.initial) {
        fs.mkdirSync(path.join(exportDir, "initial", "src"), { recursive: true });
        for (const [k, v] of Object.entries(stageSnapshots.initial)) {
          fs.writeFileSync(path.join(exportDir, "initial", k), v, "utf8");
        }
      }
      if (stageSnapshots.candidate) {
        fs.mkdirSync(path.join(exportDir, "candidate", "src"), { recursive: true });
        for (const [k, v] of Object.entries(stageSnapshots.candidate)) {
          fs.writeFileSync(path.join(exportDir, "candidate", k), v, "utf8");
        }
      }
      copyTree(root, path.join(exportDir, "final"), [...Object.keys(finalSources), "acceptance.json", "app.mjs"]);

      const hashId = v => (v ? digest(String(v)).slice(0, 16) : null);
      const roleName = id => snap.revision.roles.find(r => r.id === id)?.name || id;
      const sanitizedTrace = {
        schema: "character-os.phase-9-5-2.trace.v1",
        recordedAt: new Date().toISOString(),
        verificationBoundary: {
          realSubscriptions: [
            { role: "Initial Developer (Antigravity)", provider: "antigravity", model: "gemini-4-neon-low", effort: "low", turns: 1 },
            { role: "Successor Developer (Codex)", provider: "codex", model: "gpt-6.3-astra", effort: "low", turns: 2 },
          ],
          controlledModelService: {
            kind: "controlled-local-http-model",
            endpoint: "127.0.0.1 (loopback)",
            paidApiCalls: 0,
            roles: ["Overall Coordinator", "Engineering Planner", "Spec & Baseline Verifier", "Independent Quality Auditor"],
            modelCalls: snap.run.usage.modelCalls,
          },
          deterministicTools: [
            "source_verify (node-esm.v1 isolated --permission verifier)",
            "file_digest (read-only SHA-256 project file verifier)",
            "app.mjs CLI + local HTTP UI verification",
          ],
          documentedFaultInjections: [
            {
              id: "POOL-INJ-1",
              description: "Injected controlled POOL_EMPTY on antigravity-gemini at safe turn boundary right after Stage 1 verified installation (zero real quota depleted).",
            },
            {
              id: "DEFECT-INJ-1",
              description: "Stage 2 prompt instructed alphabetical priority sorting in src/query.mjs to verify objective detection by Independent Quality Auditor and autonomous rework by Codex.",
            },
          ],
        },
        runHash: hashId(snap.run.runId),
        state: snap.run.state,
        usage: snap.run.usage,
        roles: snap.revision.roles.map(r => ({
          idHash: hashId(r.id),
          name: r.name,
          layer: r.layer,
          driver: r.driver,
          provider: r.provider,
          model: r.model,
          effort: r.effort,
          readOnly: r.readOnly,
          sourceWrite: !!r.sourceWrite,
          tools: snap.effective[r.id],
        })),
        branches: snap.hybrid.branches.map(b => ({
          idHash: hashId(b.id),
          name: b.name,
          role: roleName(b.role),
          executor: roleName(b.executor),
          provider: b.provider,
          pool: b.pool,
          state: b.state,
          exclusive: b.exclusive,
          transfers: b.history.length,
          startedAt: b.startedAt,
          endedAt: b.endedAt,
        })),
        handoffs: snap.handoffs.map(h => ({
          idHash: hashId(h.id),
          state: h.state,
          auto: h.auto,
          reason: h.reason,
          source: { role: roleName(h.source.role), provider: h.source.provider, model: h.source.model },
          target: { role: roleName(h.target?.role), provider: h.target?.provider, driver: h.target?.driver },
          packetSha256: h.packet.sha256,
          basis: h.basis ? {
            ...h.basis,
            ...(Array.isArray(h.basis.eligible) ? { eligible: h.basis.eligible.map(roleName) } : {}),
          } : null,
        })),
        writes: snap.writes.map(w => ({
          stage: w.stage,
          provider: w.provider,
          role: roleName(w.role),
          sessionHash: hashId(w.session),
          turnHash: hashId(w.turn),
          state: w.receipt?.state,
          changes: w.receipt?.changes,
          verification: w.receipt?.verification,
        })),
        reworks: snap.hybrid.reworks.map(r => ({
          rework: r.rework,
          auditTaskHash: hashId(r.auditTaskId),
          reworkTaskHash: hashId(r.reworkTaskId),
          verifyTaskHash: hashId(r.verifyTaskId),
          reworkRole: roleName(r.reworkRole),
          verifyRole: roleName(r.verifyRole),
          candidateSourceHash: r.sourceHash,
          failedCases: r.failedCases,
        })),
        messages: snap.run.messages.map(m => ({
          type: m.type,
          status: m.status,
          refsCount: m.refs?.length || 0,
        })),
        nativeSessions: snap.run.nativeSessions.map(s => ({
          provider: s.provider,
          interface: s.interface,
          sessionHash: hashId(s.sessionId),
          turnHash: hashId(s.turnId),
          status: s.status,
        })),
        independentVerification: {
          stage1Initial: stageSnapshots.initial ? verify(stageSnapshots.initial, ACCEPTANCE_TESTS, 1) : null,
          stage2CandidateAudit: stageSnapshots.candidate ? check(stageSnapshots.candidate, ACCEPTANCE_TESTS, 2) : null,
          finalAcceptance: fullCheck,
          heldOut: heldCheck,
          runnableApp: appCheck,
          gitStatusAfter: git(root, "status", "--porcelain", "-uall"),
        },
        events: snap.run.events
          .filter(e => /^(run|organization|branch|task|handoff|workspace|program|tool|message)\./.test(e.type))
          .map(({ sequence, type, at, reason }) => ({ sequence, type, at, ...(reason ? { reason } : {}) })),
      };
      fs.writeFileSync(path.join(exportDir, "trace.json"), JSON.stringify(sanitizedTrace, null, 2) + "\n", "utf8");
      // Also preserve a copy of the completed SQLite DB path for isolated Electron UI verification if requested
      console.log("Exported sanitized trace and artifacts to:", exportDir);
    }
    return { root, filename, snap, fullCheck, heldCheck, appCheck };
  } finally {
    await service.close();
    await modelServer.close();
  }
}

async function replay(exportDir) {
  const trace = JSON.parse(fs.readFileSync(path.join(exportDir, "trace.json"), "utf8"));
  assert.equal(fs.readFileSync(path.join(exportDir, "final", "acceptance.json"), "utf8"), ACCEPTANCE_JSON);
  assert.equal(fs.readFileSync(path.join(exportDir, "final", "app.mjs"), "utf8"), RUNNABLE_APP_MJS);
  const initial = readSources(path.join(exportDir, "initial"));
  const candidate = readSources(path.join(exportDir, "candidate"));
  const final = readSources(path.join(exportDir, "final"));
  assert.deepEqual(verify(initial, ACCEPTANCE_TESTS, 1), trace.independentVerification.stage1Initial);
  const candCheck = check(candidate, ACCEPTANCE_TESTS, 2);
  assert.equal(candCheck.passed, false, "Defective Stage 2 candidate must fail deterministic Stage 2 audit");
  assert.ok(candCheck.failedCases.some(c => c.case === 6), "Candidate must fail Case 6 priority order");
  assert.deepEqual(verify(final, ACCEPTANCE_TESTS, 2), trace.independentVerification.finalAcceptance);
  assert.deepEqual(verify(final, HELD_OUT_TESTS, 2), trace.independentVerification.heldOut);
  const appCheck = await verifyRunnableApp(path.join(exportDir, "final"));
  console.log("Offline replay passed:", {
    initialPassed: trace.independentVerification.stage1Initial.passed,
    candidateAuditFailedCases: candCheck.failedCases.map(c => c.case),
    finalPassed: trace.independentVerification.finalAcceptance.passed,
    heldOutPassed: trace.independentVerification.heldOut.passed,
    appCheck,
  });
}

module.exports = {
  SOURCE_FILES,
  ALL_PROJECT_FILES,
  ACCEPTANCE_TESTS,
  HELD_OUT_TESTS,
  ACCEPTANCE_JSON,
  INITIAL_SOURCES,
  RUNNABLE_APP_MJS,
  referenceSolve,
  initProject,
  readSources,
  startControlledModelServer,
  makeControlledCatalog,
  createControlledDevAdapters,
  setupOrganization,
  verifyRunnableApp,
  assertProductionSnapshot,
};

if (require.main === module) {
  const mode = process.argv[2];
  const defaultExport = path.join(__dirname, "../docs/project/mas-phase-9-5-2");
  if (mode === "--replay") {
    replay(process.argv[3] || defaultExport).catch(e => { console.error(e); process.exitCode = 1; });
  } else if (mode === "--live") {
    const dir = fs.realpathSync(process.argv[3]);
    const out = process.argv[4] || defaultExport;
    runLive(dir, out).catch(e => { console.error(e); process.exitCode = 1; });
  } else {
    console.error("Usage: node scripts/verify-hybrid-production.cjs --replay | --live <empty-tmp-dir> [export-dir]");
    process.exitCode = 2;
  }
}
