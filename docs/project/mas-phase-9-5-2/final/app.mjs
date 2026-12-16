import fs from "node:fs";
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
  fs.writeFileSync(filePath, serializeState(state) + "\n", "utf8");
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
      const html = `<!doctype html><html><head><meta charset="utf-8"><title>TaskDesk</title></head><body><h1>TaskDesk</h1>${fragment}</body></html>`;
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
