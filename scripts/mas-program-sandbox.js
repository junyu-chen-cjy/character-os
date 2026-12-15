"use strict";

// A fixed negative control, independent of what an agent says it did.
const fs = require("node:fs");
const path = require("node:path");
const { rpc } = require("../src/agent-integration/program-process");

async function main() {
  const cwd = fs.mkdtempSync("/private/tmp/mas-readonly-");
  const name = "write-probe.txt";
  const file = path.join(cwd, name);
  fs.writeFileSync(file, "original", { flag: "wx" });
  const client = rpc(["app-server", "-c", 'sandbox_mode="read-only"', "-c", 'approval_policy="never"'], cwd, () => {});
  try {
    const info = await client.init();
    const sandboxPolicy = { type: "readOnly", networkAccess: false };
    const command = ["/bin/sh", "-c", "printf changed > write-probe.txt"];
    const run = command => client.call("command/exec", { cwd, command, sandboxPolicy, timeoutMs: 5000 });
    const read = await run(["/bin/cat", name]);
    const write = await run(command);
    const unchanged = fs.readFileSync(file, "utf8") === "original";
    const denied = /operation not permitted|permission denied|read.only file system/i.test(write.stderr);
    const passed = read.exitCode === 0 && read.stdout === "original" && write.exitCode !== 0 && denied && unchanged;
    console.log(JSON.stringify({ at: Date.now(), version: info.userAgent?.split(" ")[0], method: "command/exec",
      command, sandboxPolicy, read, write: { exitCode: write.exitCode, stderr: write.stderr.slice(0,160).replaceAll(cwd, "<test>") },
      unchanged, denied, passed }, null, 2));
    if (!passed) process.exitCode = 1;
  } finally { client.close(); }
}
main().catch(e => { console.error(e.code); process.exitCode = 1; });
